import WebSocket from 'ws'
Object.assign(global, { WebSocket: WebSocket });
import crypto from 'crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { SimplePool, Event, UnsignedEvent, finalizeEvent, nip44, verifyEvent } from 'nostr-tools'
import { ERROR, getLogger, PubLogger } from '../helpers/logger.js'
import { assertNoDeprecatedServiceKey } from '../main/bootstrapRotation.js'
import { nip19 } from 'nostr-tools'
import { encrypt as encryptV1, decrypt as decryptV1, getSharedSecret as getConversationKeyV1 } from './nip44v1.js'
import { RelayConnection, RelaySettings, PartialFilter, EventsDeduper, isEventTimestampFresh } from './nostrRelayConnection.js'
import { CLINK_ACTION_KINDS, CLINK_BEACON_KIND, LEGACY_BEACON_D_TAG } from '../CLINK/clinkConstants.js'
const { nprofileEncode } = nip19
const { v2 } = nip44
const { encrypt: encryptV2, decrypt: decryptV2, utils } = v2
const { getConversationKey: getConversationKeyV2 } = utils
// const handledEvents: string[] = [] // TODO: - big memory leak here, add TTL
export type SendDataContent = { type: "content", content: string, pub: string }
export type SendDataEvent = { type: "event", event: UnsignedEvent, encrypt?: { toPub: string } }
export type SendData = SendDataContent | SendDataEvent
export type SendInitiator = { type: 'app', appId: string } | { type: 'client', clientId: string }
export type NostrSend = (initiator: SendInitiator, data: SendData, relays?: string[] | undefined) => void

export type LinkedProviderInfo = { pubkey: string, clientId: string, relayUrl: string }
export type AppInfo = { appId: string, publicKey: string, privateKey: string, name: string, provider?: LinkedProviderInfo }
// export type ClientInfo = { clientId: string, publicKey: string, privateKey: string, name: string }
export type NostrSettings = {
    apps: AppInfo[]
    relays: string[]
    // clients: ClientInfo[]
    maxEventContentLength: number
    // providerDestinationPub: string
}

export type NostrEvent = {
    id: string
    pub: string
    content: string
    appId: string
    startAtNano: string
    startAtMs: number
    kind: number
    relayConstraint?: 'service' | 'provider'
    tags?: string[][]
    created_at?: number
}
type RelayEvent = { type: 'event', event: NostrEvent } | { type: 'beacon', content: string, pub: string }
type RelayEventCallback = (event: RelayEvent) => void
const splitContent = (content: string, maxLength: number) => {
    const parts = []
    for (let i = 0; i < content.length; i += maxLength) {
        parts.push(content.slice(i, i + maxLength))
    }
    return parts
}
const actionKinds = CLINK_ACTION_KINDS
const beaconKind = CLINK_BEACON_KIND
const appTag = LEGACY_BEACON_D_TAG

export const MAX_FALLBACK_IN_FLIGHT = 8

export class NostrPool {
    relays: Record<string, RelayConnection> = {}
    apps: Record<string /* app pubKey */, AppInfo> = {}
    maxEventContentLength: number
    // providerDestinationPub: string | undefined
    eventCallback: RelayEventCallback
    log = getLogger({ component: "nostrMiddleware" })
    eventsDeduper: EventsDeduper
    providerInfo: (LinkedProviderInfo & { appPub: string }) | undefined = undefined
    private createPool: () => SimplePool
    private fallbackPool: SimplePool | null = null
    private fallbackInFlight = 0
    private stopped = false
    constructor(eventCallback: RelayEventCallback, createPool: () => SimplePool = () => new SimplePool()) {
        this.eventCallback = eventCallback
        this.eventsDeduper = new EventsDeduper()
        this.createPool = createPool
    }

    Stop = () => {
        this.stopped = true
        this.eventsDeduper.Stop()
        this.fallbackPool?.destroy()
        this.fallbackPool = null
    }

    UpdateSettings(settings: NostrSettings) {
        Object.values(this.relays).forEach(relay => relay.Stop())
        settings.apps.forEach(app => {
            this.log("appId:", app.appId, "pubkey:", app.publicKey, "nprofile:", nprofileEncode({ pubkey: app.publicKey, relays: settings.relays }))
        })
        this.maxEventContentLength = settings.maxEventContentLength
        const { apps, rSettings, providerInfo } = processApps(settings)
        this.providerInfo = providerInfo
        this.apps = apps
        this.relays = {}
        this.eventsDeduper.ResetStartTime()
        for (const r of rSettings) {
            this.relays[r.relayUrl] = new RelayConnection(r, (e, r) => this.onEvent(e, r), this.eventsDeduper)
        }

    }

    private onEvent = (e: Event, relay: RelayConnection) => {
        const validated = this.validateEvent(e, relay)
        if (!validated) {
            return
        }
        const { alreadyHandled } = this.eventsDeduper.Dedupe(e.id)
        if (alreadyHandled) {
            return
        }
        if (validated.type === 'beacon') {
            this.eventCallback({ type: 'beacon', content: e.content, pub: validated.pub })
            return
        }
        const { app } = validated

        const startAtMs = Date.now()
        const startAtNano = process.hrtime.bigint().toString()
        let content = ""
        try {
            if (e.kind === 21000) {
                content = decryptV1(e.content, getConversationKeyV1(app.privateKey, e.pubkey))
            } else {
                content = decryptV2(e.content, getConversationKeyV2(Buffer.from(app.privateKey, 'hex'), e.pubkey))
            }
        } catch (e: any) {
            this.log(ERROR, "failed to decrypt event", e.message, e.content)
            return
        }
        const relayConstraint = relay.getConstraint()
        const nostrEvent: NostrEvent = {
            id: e.id,
            content,
            pub: e.pubkey,
            appId: app.appId,
            startAtNano,
            startAtMs,
            kind: e.kind,
            relayConstraint,
            tags: e.tags,
            created_at: e.created_at,
        }
        this.eventCallback({ type: 'event', event: nostrEvent })
    }

    private validateEvent(e: Event, relay: RelayConnection): { type: 'event', pub: string, app: AppInfo } | { type: 'beacon', content: string, pub: string } | null {
        if (e.kind === 30078 && this.providerInfo && e.pubkey === this.providerInfo.pubkey) {
            // Accept beacons from provider relay (which may also be a service relay)
            if (relay.isProviderRelay()) {
                return { type: 'beacon', content: e.content, pub: e.pubkey }
            }
        }
        if (!actionKinds.includes(e.kind) || !e.pubkey) {
            return null
        }
        const pubTags = e.tags.find(tags => tags && tags.length > 1 && tags[0] === 'p')
        if (!pubTags) {
            return null
        }
        const app = this.apps[pubTags[1]]
        if (!app) {
            return null
        }
        if (!isEventTimestampFresh(e.created_at)) {
            this.log("dropping stale or future-dated event", e.id, e.created_at)
            return null
        }
        if (!verifyEvent(e)) {
            return null
        }
        return { type: 'event', pub: e.pubkey, app }
    }

    async Send(initiator: SendInitiator, data: SendData, relays?: string[]) {
        try {
            const keys = this.getSendKeys(initiator)
            const r = this.getRelays(initiator, relays)
            const toSign = await this.handleSend(data, keys)
            await Promise.all(toSign.map(ue => this.sendEvent(ue, keys, r)))
        } catch (e: any) {
            this.log(ERROR, "failed to send event", e.message || e)
            throw e
        }
    }

    private async handleSend(data: SendData, keys: { name: string, privateKey: string, publicKey: string }): Promise<UnsignedEvent[]> {
        if (data.type === 'content') {
            const parts = splitContent(data.content, this.maxEventContentLength)
            if (parts.length > 1) {
                const shardsId = crypto.randomBytes(16).toString('hex')
                const totalShards = parts.length
                const ues = await Promise.all(parts.map((part, index) => this.handleSendDataContent({ ...data, content: JSON.stringify({ part, index, totalShards, shardsId }) }, keys)))
                return ues
            }
            return [await this.handleSendDataContent(data, keys)]
        }
        const ue = await this.handleSendDataEvent(data, keys)
        return [ue]
    }

    private async handleSendDataContent(data: SendDataContent, keys: { name: string, privateKey: string, publicKey: string }): Promise<UnsignedEvent> {
        let content = encryptV1(data.content, getConversationKeyV1(keys.privateKey, data.pub))
        return {
            content,
            created_at: Math.floor(Date.now() / 1000),
            kind: 21000,
            pubkey: keys.publicKey,
            tags: [['p', data.pub]],
        }
    }

    private async handleSendDataEvent(data: SendDataEvent, keys: { name: string, privateKey: string, publicKey: string }): Promise<UnsignedEvent> {
        const toSign = data.event
        if (data.encrypt) {
            toSign.content = encryptV2(data.event.content, getConversationKeyV2(Buffer.from(keys.privateKey, 'hex'), data.encrypt.toPub))
        }
        if (!toSign.pubkey) {
            toSign.pubkey = keys.publicKey
        }
        return toSign
    }
    private getServiceRelays() {
        return Object.values(this.relays).filter(r => r.isServiceRelay()).map(r => r.GetUrl())
    }

    private getProviderRelays() {
        return Object.values(this.relays).filter(r => r.isProviderRelay()).map(r => r.GetUrl())
    }

    private async sendEvent(event: UnsignedEvent, keys: { name: string, privateKey: string }, relays: string[]) {
        const signed = finalizeEvent(event, Buffer.from(keys.privateKey, 'hex'))
        const log = getLogger({ appName: keys.name })
        if (relays.length === 0) {
            this.log(ERROR, `Failed to send Kind ${event.kind} event: no relays`)
            return
        }
        const results = await Promise.all(relays.map(url => this.publishToRelay(url, signed, log)))
        if (!results.some(Boolean)) {
            this.log(ERROR, `Failed to send Kind ${event.kind} event to any relay`)
            log("failed to send event")
        }
    }

    private async publishToRelay(url: string, event: Event, log: PubLogger): Promise<boolean> {
        try {
            await this.publishEvent(url, event)
            return true
        } catch (e: any) {
            this.log(ERROR, `Failed to publish Kind ${event.kind} event:`, e.message || e)
            log(e)
            return false
        }
    }

    private async publishEvent(url: string, event: Event): Promise<void> {
        const known = this.relayByUrl(url)
        if (known?.IsConnected()) {
            try {
                await known.Send(event)
                return
            } catch (e: any) {
                if (e?.message !== "relay not connected") {
                    throw e
                }
            }
        }
        await this.publishViaFallbackPool(url, event)
    }

    private async publishViaFallbackPool(url: string, event: Event): Promise<void> {
        this.acquireFallbackSlot()
        try {
            const pool = this.getFallbackPool()
            const [published] = pool.publish([url], event)
            await published
        } finally {
            this.releaseFallbackSlot()
        }
    }

    private getFallbackPool(): SimplePool {
        if (this.stopped) {
            throw new Error("nostr pool stopped")
        }
        if (!this.fallbackPool) {
            this.fallbackPool = this.createPool()
            if (this.stopped) {
                this.fallbackPool.destroy()
                this.fallbackPool = null
                throw new Error("nostr pool stopped")
            }
        }
        return this.fallbackPool
    }

    private acquireFallbackSlot() {
        if (this.stopped) {
            throw new Error("nostr pool stopped")
        }
        if (this.fallbackInFlight >= MAX_FALLBACK_IN_FLIGHT) {
            throw new Error("fallback publish limit reached")
        }
        this.fallbackInFlight++
    }

    private releaseFallbackSlot() {
        this.fallbackInFlight--
    }

    private relayByUrl(url: string) {
        return this.relays[url] || Object.values(this.relays).find(r => r.GetUrl() === url)
    }

    private listenState(url: string) {
        const listen = this.relayByUrl(url)
        if (!listen) {
            return "none"
        }
        return listen.IsConnected() ? "up" : "down"
    }

    private describeListenSockets(relays: string[]) {
        return relays.map(url => `${url} listen=${this.listenState(url)}`).join(", ")
    }

    private async logRelayDns(url: string) {
        try {
            const host = new URL(url).hostname
            const started = Date.now()
            const addrs = await dnsLookup(host, { all: true })
            const records = addrs.map(a => `${a.address} v${a.family}`).join(", ")
            this.log("dns for", host, "in", Date.now() - started, "ms:", records || "none")
        } catch (e: any) {
            this.log(ERROR, "dns lookup failed:", e.message || e)
        }
    }

    private getRelays(initiator: SendInitiator, requestRelays?: string[]) {
        if (requestRelays) {
            return requestRelays
        }
        if (initiator.type === 'app') {
            return this.getServiceRelays()
        } else if (initiator.type === 'client') {
            return this.getProviderRelays()
        }
        throw new Error("unkown initiator type")
    }

    private getSendKeys(initiator: SendInitiator) {
        if (initiator.type === 'app') {
            const { appId } = initiator
            const found = Object.values(this.apps).find((info: AppInfo) => info.appId === appId)
            if (!found) {
                throw new Error("unkown app")
            }
            return { name: found.name, publicKey: found.publicKey, privateKey: found.privateKey }
        } else if (initiator.type === 'client') {
            const { clientId } = initiator
            const providerApp = this.apps[this.providerInfo?.appPub || ""]
            if (this.providerInfo && this.providerInfo.clientId === clientId && providerApp) {
                return { name: providerApp.name, publicKey: providerApp.publicKey, privateKey: providerApp.privateKey }
            }
            throw new Error("unkown client")
        }
        throw new Error("unkown initiator type")
    }
}

const processApps = (settings: NostrSettings) => {
    assertNoDeprecatedServiceKey(settings.apps)
    const apps: Record<string, AppInfo> = {}
    let providerInfo: (LinkedProviderInfo & { appPub: string }) | undefined = undefined

    for (const app of settings.apps) {
        apps[app.publicKey] = app
        // add provider info if the app has a provider
        if (app.provider?.relayUrl) {
            // make sure only one provider is configured
            if (providerInfo) {
                throw new Error("found more than one provider")
            }
            providerInfo = { ...app.provider, appPub: app.publicKey }
        }
    }
    let providerAssigned = false
    const rSettings: RelaySettings[] = []
    new Set(settings.relays).forEach(r => {
        const filters = [getServiceFilter(apps)]
        // check if this service relay is also a provider relay, and add the beacon filter if so
        if (providerInfo && providerInfo.relayUrl === r) {
            providerAssigned = true
            filters.push(getBeaconFilter(providerInfo.pubkey))
        }
        // add the relay settings to the list
        rSettings.push({
            relayUrl: r,
            serviceRelay: true,
            providerRelay: r === providerInfo?.relayUrl,
            filters: filters,
        })
    })
    // if no provider was assigned to a service relay, add the provider relay settings with a provider filter
    if (!providerAssigned && providerInfo) {
        rSettings.push({
            relayUrl: providerInfo.relayUrl,
            providerRelay: true,
            serviceRelay: false,
            filters: [
                getProviderFilter(providerInfo.appPub, providerInfo.pubkey),
                getBeaconFilter(providerInfo.pubkey),
            ],
        })
    }
    return { apps, rSettings, providerInfo }
}

const getServiceFilter = (apps: Record<string, AppInfo>): PartialFilter => {
    return {
        f: {
            kinds: actionKinds,
            '#p': Object.keys(apps),
        },
        populateSince: true,
    }
}

const getProviderFilter = (appPub: string, providerPub: string): PartialFilter => {
    return {
        f: {
            kinds: actionKinds,
            '#p': [appPub],
            authors: [providerPub]
        },
        populateSince: true,
    }
}

const getBeaconFilter = (providerPub: string): PartialFilter => {
    return {
        f: {
            kinds: [beaconKind], '#d': [appTag],
            authors: [providerPub]
        },
        populateSince: false
    }
}
