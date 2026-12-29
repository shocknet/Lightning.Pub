import { getLogger } from "../helpers/logger.js"
import { Utils } from "../helpers/utilsWrapper.js"
import { LiquidityProvider } from "./liquidityProvider.js"
import LND from "../lnd/lnd.js"
import { FlashsatsLSP, FUNDING_BLOCKS, MegalithLSP, OlympusLSP } from "../lnd/lsp.js"
import Storage from '../storage/index.js'
import { defaultInvoiceExpiry } from "../storage/paymentStorage.js"
import { RugPullTracker } from "./rugPullTracker.js"
import SettingsManager from "./settingsManager.js"
import { LiquidityBootstrap } from "./liquidityBootstrap.js"

export class LiquidityManager {
    settings: SettingsManager
    storage: Storage
    liquidityProvider: LiquidityProvider
    rugPullTracker: RugPullTracker
    lnd: LND
    olympusLSP: OlympusLSP
    flashsatsLSP: FlashsatsLSP
    megalithLSP: MegalithLSP
    private bootstrap: LiquidityBootstrap
    log = getLogger({ component: "liquidityManager" })
    private automationRunning = false
    private nextQuoteAt = 0
    feesPaid = 0
    utils: Utils
    private latestDrain = { success: true, amt: 0 }
    constructor(settings: SettingsManager, storage: Storage, utils: Utils, liquidityProvider: LiquidityProvider, lnd: LND, rugPullTracker: RugPullTracker) {
        this.settings = settings
        this.storage = storage
        this.liquidityProvider = liquidityProvider
        this.lnd = lnd
        this.rugPullTracker = rugPullTracker
        this.utils = utils
        this.olympusLSP = new OlympusLSP(settings, lnd)
        this.flashsatsLSP = new FlashsatsLSP(settings, lnd)
        this.megalithLSP = new MegalithLSP(settings, lnd)
        this.bootstrap = new LiquidityBootstrap(settings, storage, lnd)
    }

    get localLeasePaymentHash() { return this.bootstrap.paymentHash }
    restoreLocalLeasePaymentHash = (identity: string) => this.bootstrap.restorePaymentHash(identity)

    GetPaidFees = () => {
        const total = this.feesPaid + this.bootstrap.feesPaid
        this.utils.stateBundler.AddBalancePoint('feesPaidForLiquidity', total)
        return total
    }

    onNewBlock = () => this.runAutomation(true)
    afterInInvoicePaid = () => this.runAutomation(false)

    private async runAutomation(block: boolean) {
        if (this.automationRunning) return
        this.automationRunning = true
        try {
            const { liquiditySettings } = this.settings.getSettings()
            if (liquiditySettings.useOnlyLiquidityProvider) return
            // A configured upstream that is temporarily offline must never
            // cause a switch to spending from the local wallet.
            if (!liquiditySettings.liquidityProviderPub) {
                if (block) await this.bootstrap.onNewBlock(this.findQuote)
                return
            }
            if (liquiditySettings.disableLiquidityProvider || !this.liquidityProvider.IsReady()) return
            if (block) {
                // Catch balances left at startup or missed during a relay outage.
                const state = await this.liquidityProvider.GetUserState()
                if (state.status === 'ERROR') return
                if (await this.drainStillPending()) return
                await this.tryDrainProvider()
            }
            await this.orderChannelIfNeeded(block)
        } catch (err: any) {
            this.log("liquidity automation failed", err.message || err)
        } finally {
            this.automationRunning = false
        }
    }

    canReceiveLightning = async (): Promise<boolean> => {
        if (this.settings.getSettings().liquiditySettings.useOnlyLiquidityProvider) {
            return this.liquidityProvider.IsReady()
        }
        if (!this.rugPullTracker.HasProviderRugPulled() && this.liquidityProvider.IsReady()) {
            return true
        }
        const { remote } = await this.lnd.ChannelBalance()
        return remote > 0
    }

    beforeInvoiceCreation = async (amount: number): Promise<'lnd' | 'provider'> => {
        const providerReady = this.liquidityProvider.IsReady()
        if (this.settings.getSettings().liquiditySettings.useOnlyLiquidityProvider) {
            if (!providerReady) {
                throw new Error("cannot use liquidity provider, it is not ready")
            }
            return 'provider'
        }

        const { remote } = await this.lnd.ChannelBalance()
        if (this.rugPullTracker.HasProviderRugPulled()) {
            if (remote <= 0) {
                throw new Error("no inbound lightning liquidity available")
            }
            return 'lnd'
        }

        if (remote > amount) {
            return 'lnd'
        }
        if (providerReady) {
            return 'provider'
        }
        if (remote <= 0) {
            throw new Error("no inbound lightning liquidity available")
        }
        return 'lnd'
    }

    beforeOutInvoicePayment = async (amount: number, localServiceFee: number): Promise<'lnd' | 'provider'> => {
        const providerReady = this.liquidityProvider.IsReady()
        if (this.settings.getSettings().liquiditySettings.useOnlyLiquidityProvider) {
            if (!providerReady) {
                throw new Error("cannot use liquidity provider, it is not ready")
            }
            return 'provider'
        }
        if (!providerReady) {
            return 'lnd'
        }
        const canHandle = await this.liquidityProvider.CanProviderPay(amount, localServiceFee)
        if (!canHandle) {
            return 'lnd'
        }
        return 'provider'
    }

    afterOutInvoicePaid = async () => { }

    private async paymentState(invoice: string) {
        try {
            return await this.liquidityProvider.GetPaymentState(invoice)
        } catch (err) {
            if (err instanceof Error && err.message.toLowerCase() === "invoice not found") return null
            throw err
        }
    }

    private async drainStillPending() {
        const pub = this.liquidityProvider.GetProviderPubkey()
        const tracker = await this.storage.liquidityStorage.GetTrackedProvider('lnPub', pub)
        if (!tracker) return true // Wait for the watchdog to initialize balance tracking.
        const invoice = tracker.pending_drain_invoice
        if (!invoice) return false
        const state = await this.paymentState(invoice)
        if (state && (!Number.isSafeInteger(state.paid_at_unix) || state.paid_at_unix === 0)) return true
        if (state && state.paid_at_unix > 0) {
            await this.settlePayment(invoice, state.amount, state.service_fee)
            this.latestDrain = { success: true, amt: state.amount }
        } else {
            await this.storage.liquidityStorage.SetPendingDrain(pub, invoice, '')
        }
        return false
    }

    private async tryDrainProvider() {
        const max = this.liquidityProvider.GetMaxWithdrawable()
        if (!Number.isSafeInteger(max) || max < 500) return
        const { remote } = await this.lnd.ChannelBalance()
        const drainable = Math.min(max, remote)
        if (!Number.isSafeInteger(drainable) || drainable < 500) return

        // Retry once per block. Leave routing headroom after a failed full-size payment.
        const last = this.latestDrain
        const target = last.success ? last.amt * 2 : Math.floor(last.amt / 2)
        await this.drainProvider(target < 500 ? drainable : Math.min(drainable, target))
    }

    private async drainProvider(amt: number) {
        try {
            const invoice = await this.lnd.NewInvoice(amt, "liquidity provider drain", defaultInvoiceExpiry, { from: 'system', useProvider: false })
            await this.storage.liquidityStorage.SetPendingDrain(this.liquidityProvider.GetProviderPubkey(), '', invoice.payRequest)
            await this.liquidityProvider.PayInvoice(invoice.payRequest, amt, 'system', undefined,
                (amount, fee) => this.settlePayment(invoice.payRequest, amount, fee))
            this.latestDrain = { success: true, amt }
        } catch (err: any) {
            this.log("error draining provider balance", err.message || err)
            this.latestDrain = { success: false, amt }
        }
    }

    async shouldOpenChannel() {
        const { liquiditySettings, lspSettings: { channelThreshold: threshold } } = this.settings.getSettings()
        const maxSpendable = this.liquidityProvider.GetMaxWithdrawable()
        if (liquiditySettings.useOnlyLiquidityProvider || threshold <= 0 ||
            !Number.isSafeInteger(maxSpendable) || maxSpendable < threshold) return { shouldOpen: false } as const
        const { remote } = await this.lnd.ChannelBalance()
        if (!Number.isSafeInteger(remote) || remote < 0 || remote > threshold || remote >= maxSpendable) return { shouldOpen: false } as const
        const pending = await this.lnd.ListPendingChannels()
        if (pending.pendingOpenChannels.length) return { shouldOpen: false } as const
        return { shouldOpen: true, maxSpendable } as const
    }

    private async settlePayment(invoice: string, amount: number, serviceFee: number, orderId?: number) {
        const total = amount + serviceFee
        if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(serviceFee) || serviceFee < 0 ||
            !Number.isSafeInteger(total)) throw new Error("invalid provider payment amounts")
        await this.storage.StartTransaction(async tx => {
            if (orderId !== undefined) {
                await this.storage.liquidityStorage.MarkLspOrderPaid(orderId, amount, total, tx)
            } else {
                await this.storage.liquidityStorage.SetPendingDrain(this.liquidityProvider.GetProviderPubkey(), invoice, '', tx)
            }
            await this.liquidityProvider.SettleProviderPayment(invoice, total, tx)
        }, "settle automated provider payment")
        this.liquidityProvider.MarkProviderPaymentSettled(invoice)
        this.feesPaid += orderId === undefined ? serviceFee : total
    }

    private async previousOrderBlocksPurchase(eligible: boolean) {
        const order = await this.storage.liquidityStorage.GetLatestLspOrder()
        if (!order) return false
        if (!order.total_paid && order.provider_pubkey.length === 66) {
            // The operator configured an upstream after a local payment attempt.
            return this.bootstrap.reconcile(order)
        }
        if (order.total_paid === 0 && order.provider_pubkey === this.liquidityProvider.GetProviderPubkey()) {
            // A missing invoice may be a delayed request. A pending or unreachable
            // provider is not evidence of failure, even after the funding window.
            const state = await this.paymentState(order.invoice)
            if (state) {
                if (!Number.isSafeInteger(state.paid_at_unix)) return true
                if (state.paid_at_unix < 0) return false
                if (state.paid_at_unix > 0) {
                    await this.settlePayment(order.invoice, state.amount, state.service_fee, order.serial_id)
                }
                return true
            }
        }
        if (!eligible || Date.now() - new Date(order.created_at).getTime() < 20 * 60_000) return true
        if (!order.funding_deadline) return false // Pre-upgrade order
        const { blockHeight } = await this.lnd.GetInfo()
        if (blockHeight <= order.funding_deadline) return true
        if (!order.total_paid) return false

        // Do not keep paying for an undelivered channel. The high 24 bits of
        // a confirmed short channel ID encode its funding block.
        const fundedSinceOrder = ({ chanId }: { chanId: string }) => {
            const height = Number(BigInt(chanId) >> 40n)
            return height > order.funding_deadline - FUNDING_BLOCKS && height <= blockHeight
        }
        if ((await this.lnd.ListChannels()).channels.some(fundedSinceOrder)) return false
        if ((await this.lnd.ListClosedChannels()).channels.some(fundedSinceOrder)) return false
        this.log("waiting for evidence of channel funding after paid LSP order", order.order_id)
        return true
    }

    private findQuote = async (maxSpendable: number, channelSize: number) => {
        const lsps = [this.olympusLSP, this.flashsatsLSP, this.megalithLSP]
        const quotes = await Promise.all(lsps.map(async lsp => {
            try {
                const quote = await lsp.quoteChannel(maxSpendable, channelSize)
                return quote ? { ...quote, service: lsp.service } : null
            } catch (err: any) {
                this.log("LSP quote failed", lsp.service, err.message || err)
                return null
            }
        }))
        let best: (typeof quotes)[number] = null
        for (const quote of quotes) {
            if (quote && (!best || quote.totalSats < best.totalSats)) best = quote
        }
        return best
    }

    private async orderChannelIfNeeded(block: boolean) {
        const eligibility = Date.now() >= this.nextQuoteAt && await this.shouldOpenChannel()
        if (!eligibility || !eligibility.shouldOpen) {
            // An interrupted payment may have taken us below threshold.
            if (block) await this.previousOrderBlocksPurchase(false)
            return
        }
        // Avoid hammering a failing LSP on every incoming invoice.
        this.nextQuoteAt = Date.now() + 60_000
        if (await this.previousOrderBlocksPurchase(true)) return
        const tracker = await this.storage.liquidityStorage.GetTrackedProvider('lnPub', this.liquidityProvider.GetProviderPubkey())
        if (!tracker || tracker.pending_drain_invoice) return
        const balance = this.liquidityProvider.GetLatestBalance()
        const channelSize = Math.ceil(balance * 1.25)
        if (!Number.isSafeInteger(channelSize) || channelSize <= 0) return
        const quote = await this.findQuote(eligibility.maxSpendable, channelSize)
        if (!quote) return
        // Balances, pending channels and admin settings can change during the quote.
        const { blockHeight, syncedToChain } = await this.lnd.GetInfo()
        if (!syncedToChain || !Number.isSafeInteger(blockHeight) || blockHeight <= 0) return
        const current = await this.shouldOpenChannel()
        if (!current.shouldOpen || quote.totalSats > current.maxSpendable || !this.liquidityProvider.IsReady() ||
            this.liquidityProvider.GetLatestBalance() !== balance || quote.expiresAt <= Date.now() ||
            !(quote.totalSats / channelSize <= this.settings.getSettings().lspSettings.maxRelativeFee)) return
        const order = await this.storage.liquidityStorage.SaveLspOrder({
            funding_deadline: blockHeight + FUNDING_BLOCKS, provider_pubkey: this.liquidityProvider.GetProviderPubkey(),
            service_name: quote.service, invoice: quote.invoice, order_id: quote.orderId, total_paid: 0, fees: 0
        })
        // Never fall through to another LSP after a payment attempt.
        await this.liquidityProvider.PayInvoice(quote.invoice, quote.totalSats, 'system', undefined,
            (amount, fee) => this.settlePayment(order.invoice, amount, fee, order.serial_id))
        this.log("requested channel", quote.service, channelSize)
    }
}
