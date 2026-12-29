import { isIP } from "node:net"
import fetch from "node-fetch"
import { getLogger, PubLogger } from "../helpers/logger.js"
import { isBlockedCallbackIp, isLoopbackIPv4, isLoopbackIPv6 } from "../helpers/safeOutboundFetch.js"
import SettingsManager from "../main/settingsManager.js"
import LND from "./lnd.js"

export const FUNDING_BLOCKS = 6
export const MAX_CHANNEL_CONFIRMATIONS = 6
export const LEASE_BLOCKS = 13_140 // Approximately three months.

// Known floors let us skip a service without even contacting it. Its current
// channel AND initial LSP balance limits can further restrict the request.
const services = {
    olympus: { url: "olympusServiceUrl", minimum: 100_000 },
    flashsats: { url: "flashsatsServiceUrl", minimum: 1_000_000 },
    megalith: { url: "megalithServiceUrl", minimum: 150_000 }
} as const

type ServiceInfo = {
    min_channel_balance_sat: string
    max_channel_balance_sat: string
    min_initial_lsp_balance_sat: string
    max_initial_lsp_balance_sat: string
    min_initial_client_balance_sat: string
    min_required_channel_confirmations: number
    min_funding_confirms_within_blocks: number
    min_channel_expiry_blocks?: number
    max_channel_expiry_blocks: number
    uris: string[]
}

type LeaseTerms = {
    lsp_balance_sat: string
    client_balance_sat: string
    required_channel_confirmations: number
    funding_confirms_within_blocks: number
    channel_expiry_blocks: number
    announce_channel: boolean
}

type OrderRequest = LeaseTerms & ({ public_key: string } | { node_connection_info: string })
type Order = LeaseTerms & {
    order_id: string
    order_state: string
    payment: {
        bolt11: {
            state: string
            invoice: string
            fee_total_sat: string
            order_total_sat: string
            expires_at: string
        }
    }
}

export type ChannelQuote = {
    orderId: string
    invoice: string
    paymentHash: string
    expiresAt: number
    totalSats: number
}

const sats = (value: string) => {
    if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return NaN
    return Number(value)
}

const blocks = (value: number) => Number.isSafeInteger(value) && value >= 0

const supportsLease = (info: ServiceInfo, size: number) =>
    sats(info.min_initial_client_balance_sat) === 0 &&
    sats(info.min_channel_balance_sat) <= size && size <= sats(info.max_channel_balance_sat) &&
    sats(info.min_initial_lsp_balance_sat) <= size && size <= sats(info.max_initial_lsp_balance_sat) &&
    blocks(info.min_required_channel_confirmations) && info.min_required_channel_confirmations <= MAX_CHANNEL_CONFIRMATIONS &&
    blocks(info.min_funding_confirms_within_blocks) && info.min_funding_confirms_within_blocks <= FUNDING_BLOCKS &&
    (info.min_channel_expiry_blocks === undefined ||
        (blocks(info.min_channel_expiry_blocks) && info.min_channel_expiry_blocks <= LEASE_BLOCKS)) &&
    blocks(info.max_channel_expiry_blocks) && info.max_channel_expiry_blocks >= LEASE_BLOCKS

const nodeKey = /^(02|03)[a-f0-9]{64}$/i

// Some services advertise a mix of public, private and Tor addresses. Never
// ask LND to dial a LAN address from get_info or send our LAN address to an LSP.
const publicPeerHost = (uri: string, pubkey: string) => {
    if (typeof uri !== "string" || !uri.toLowerCase().startsWith(pubkey.toLowerCase() + "@")) return
    const host = uri.slice(pubkey.length + 1)
    const match = /^(?:\[([\da-f:]+)\]|([\d.]+|[a-z2-7]{56}\.onion)):(\d{1,5})$/i.exec(host)
    if (!match || +match[3] < 1 || +match[3] > 65535) return
    const ip = match[1] || match[2]
    if (ip.toLowerCase().endsWith(".onion")) return host
    if (!isIP(ip) || isLoopbackIPv4(ip) || isLoopbackIPv6(ip) || isBlockedCallbackIp(ip)) return
    if (isIP(ip) === 4 ? +ip.split(".")[0] === 0 || +ip.split(".")[0] >= 224 : !/^[23][\da-f]{3}:/i.test(ip)) return
    return host
}

class LSP {
    private log: PubLogger
    constructor(readonly service: keyof typeof services, private settings: SettingsManager, private lnd: LND) {
        this.log = getLogger({ component: service + "LSP" })
    }

    private get url() {
        return this.settings.getSettings().lspSettings[services[this.service].url]?.replace(/\/+$/, "")
    }

    private async request<T>(path: string, order?: OrderRequest): Promise<T> {
        const res = await fetch(this.url + path, {
            signal: AbortSignal.timeout(15_000),
            size: 64 * 1024,
            ...(order && { method: "POST", body: JSON.stringify(order), headers: { "Content-Type": "application/json" } })
        })
        if (!res.ok) throw new Error(`LSP returned HTTP ${res.status}`)
        return await res.json() as T
    }

    getInfo = () => this.request<ServiceInfo>(this.service === "flashsats" ? "/info" : "/get_info")
    createOrder = (order: OrderRequest) => this.request<Order>(this.service === "flashsats" ? "" : "/create_order", order)
    getOrder = (orderId: string) => {
        const id = encodeURIComponent(orderId)
        return this.request<Order>(this.service === "flashsats" ? `/order/${id}` : `/get_order?order_id=${id}`)
    }

    private async connect(pubkey: string, uris: string[]) {
        const { peers } = await this.lnd.ListPeers()
        if (peers.some(peer => peer.pubKey.toLowerCase() === pubkey)) return
        const hosts = uris.map(uri => publicPeerHost(uri, pubkey))
        const host = hosts.find(h => h && !h.includes(".onion:")) || hosts.find(Boolean)
        if (!host) throw new Error("No usable LSP peer address")
        await this.lnd.ConnectPeer({ pubkey, host }, false)
    }

    quoteChannel = async (maxSpendable: number, channelSize: number): Promise<ChannelQuote | null> => {
        if (!this.url || !Number.isSafeInteger(channelSize) || channelSize < services[this.service].minimum ||
            !Number.isSafeInteger(maxSpendable) || maxSpendable <= 0 ||
            !(this.settings.getSettings().lspSettings.maxRelativeFee > 0)) return null

        const info = await this.getInfo()
        if (!supportsLease(info, channelSize)) return null
        if (!Array.isArray(info.uris) || typeof info.uris[0] !== "string") return null
        const peer = info.uris[0].split("@")[0].toLowerCase()
        const { identityPubkey, uris } = await this.lnd.GetInfo()
        if (!nodeKey.test(peer) || !nodeKey.test(identityPubkey) || peer === identityPubkey.toLowerCase()) return null

        // Flashsats can connect to an advertised URI. Otherwise the LSP needs
        // to see our node connected before it will issue an invoice.
        const uri = this.service === "flashsats" && uris.find(u => publicPeerHost(u, identityPubkey))
        if (!uri) await this.connect(peer, info.uris)
        const terms: LeaseTerms = {
            lsp_balance_sat: String(channelSize),
            client_balance_sat: "0",
            announce_channel: false,
            channel_expiry_blocks: LEASE_BLOCKS,
            funding_confirms_within_blocks: FUNDING_BLOCKS,
            required_channel_confirmations: Math.max(1, info.min_required_channel_confirmations)
        }
        const order = await this.createOrder({ ...terms, ...(uri ? { node_connection_info: uri } : { public_key: identityPubkey }) })
        const payment = order.payment?.bolt11
        if (typeof order.order_id !== "string" || !order.order_id || order.order_state !== "CREATED" ||
            !Object.entries(terms).every(([key, value]) => order[key as keyof LeaseTerms] === value) ||
            payment?.state !== "EXPECT_PAYMENT" ||
            typeof payment.invoice !== "string" || !payment.invoice) return null
        const expiresAt = Date.parse(payment.expires_at)
        if (!(expiresAt > Date.now())) {
            this.log("LSP returned an expired or invalid payment deadline")
            return null
        }

        // Client balance is zero, so the entire invoice must be a lease fee.
        const totalSats = sats(payment.order_total_sat)
        const limit = this.settings.getSettings().lspSettings.maxRelativeFee
        if (!(totalSats > 0 && totalSats <= maxSpendable) || sats(payment.fee_total_sat) !== totalSats ||
            !Number.isFinite(limit) || totalSats / channelSize > limit) {
            this.log("invalid or excessive LSP quote", totalSats, channelSize)
            return null
        }
        const decoded = await this.lnd.DecodeInvoice(payment.invoice)
        if (decoded.numSatoshis !== totalSats || decoded.destination?.toLowerCase() !== peer) {
            this.log("invoice amount or destination does not match LSP quote")
            return null
        }
        return { orderId: order.order_id, invoice: payment.invoice, paymentHash: decoded.paymentHash, expiresAt, totalSats }
    }
}

export class OlympusLSP extends LSP {
    constructor(settings: SettingsManager, lnd: LND) { super("olympus", settings, lnd) }
}

export class FlashsatsLSP extends LSP {
    constructor(settings: SettingsManager, lnd: LND) { super("flashsats", settings, lnd) }
}

export class MegalithLSP extends LSP {
    constructor(settings: SettingsManager, lnd: LND) { super("megalith", settings, lnd) }
}
