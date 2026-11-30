import Storage from '../storage/index.js'
import LND from "../lnd/lnd.js"
import { LoggedEvent } from '../storage/eventsLog.js'
import { Invoice, Payment } from '../../../proto/lnd/lightning';
import { DEBUG, INFO, getLogger } from '../helpers/logger.js';
const LN_INVOICE_REGEX = /^(lightning:)?(lnbc|lntb)[0-9a-zA-Z]+$/;
const BITCOIN_ADDRESS_REGEX = /^(bitcoin:)?([13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[a-zA-HJ-NP-Z0-9]{39,59})$/;
type UniqueDecrementReasons = 'ban'
type UniqueIncrementReasons = 'fees' | 'routing_fee_refund' | 'payment_refund'
type CommonReasons = 'invoice' | 'address' | 'u2u'
type Reason = UniqueDecrementReasons | UniqueIncrementReasons | CommonReasons
const incrementTwiceAllowed = ['fees', 'ban']

const refundInvoiceFromData = (data: string): string | null => {
    if (data.startsWith('payment_refund:')) {
        return data.slice('payment_refund:'.length)
    }
    if (data.startsWith('routing_fee_refund:')) {
        return data.slice('routing_fee_refund:'.length)
    }
    return null
}

const lndTimestampMs = (creationDateSec?: bigint, creationTimeNs?: bigint): number | undefined => {
    if (creationTimeNs != null && creationTimeNs > 0n) {
        return Number(creationTimeNs / 1_000_000n)
    }
    if (creationDateSec != null && creationDateSec > 0n) {
        return Number(creationDateSec) * 1000
    }
    return undefined
}

/** True when the kept log starts at/after LND's oldest fetched entry, so every remaining event is inside the 1000-item window. */
export const lndFetchCoversLogStart = (firstEventTimestampMs: number | undefined, lndOldestTimestampMs: number | undefined): boolean => {
    if (firstEventTimestampMs == null || lndOldestTimestampMs == null || lndOldestTimestampMs <= 0) {
        return false
    }
    return firstEventTimestampMs >= lndOldestTimestampMs
}

/**
 * Index of the first event to keep when capping the log to `maxEntries` newest rows.
 * 0 means keep everything. Cut is pulled earlier when a kept refund or pending
 * invoice payment needs its matching balance_decrement in the contiguous suffix.
 */
export const eventLogCutIndex = (events: LoggedEvent[], maxEntries: number, pendingInvoices: string[]): number => {
    if (maxEntries === 0 || events.length <= maxEntries) {
        return 0
    }
    let cut = events.length - maxEntries

    const decrementIndexByData = new Map<string, number>()
    for (let i = 0; i < events.length; i++) {
        const e = events[i]
        if (e.type === 'balance_decrement' && !decrementIndexByData.has(e.data)) {
            decrementIndexByData.set(e.data, i)
        }
    }

    const pullCutToDecrement = (invoice: string): boolean => {
        const idx = decrementIndexByData.get(invoice)
        if (idx !== undefined && idx < cut) {
            cut = idx
            return true
        }
        return false
    }

    for (const invoice of pendingInvoices) {
        pullCutToDecrement(invoice)
    }

    let changed = true
    while (changed) {
        changed = false
        for (let i = cut; i < events.length; i++) {
            const e = events[i]
            if (e.type !== 'balance_increment') {
                continue
            }
            const invoice = refundInvoiceFromData(e.data)
            if (invoice && pullCutToDecrement(invoice)) {
                changed = true
            }
        }
    }

    return cut
}

export default class SanityChecker {
    storage: Storage
    lnd: LND
    maxEntries: number

    events: LoggedEvent[] = []
    invoices: Invoice[] = []
    payments: Payment[] = []
    oldestPaymentRequest: string | null = null
    oldestInvoiceRequest: string | null = null
    requireLndPayments = false
    requireLndInvoices = false
    incrementSources: Record<string, boolean> = {}
    decrementSources: Record<string, boolean> = {}
    decrementEvents: Record<string, { userId: string, refund: number, failure: boolean, pending: boolean }> = {}
    liveUsers: Record<string, boolean> = {}
    log = getLogger({ component: "SanityChecker" })
    users: Record<string, { ts: number, updatedBalance: number }> = {}
    constructor(storage: Storage, lnd: LND, maxEntries = 10000) {
        this.storage = storage
        this.lnd = lnd
        this.maxEntries = maxEntries
    }

    private oldestInvoice = (): Invoice | null => {
        const withRequest = this.invoices.filter(i => i.paymentRequest)
        if (withRequest.length === 0) {
            return null
        }
        return withRequest.reduce((oldest, invoice) => invoice.addIndex < oldest.addIndex ? invoice : oldest)
    }

    private oldestPayment = (): Payment | null => {
        const withRequest = this.payments.filter(p => p.paymentRequest)
        if (withRequest.length === 0) {
            return null
        }
        return withRequest.reduce((oldest, payment) => payment.paymentIndex < oldest.paymentIndex ? payment : oldest)
    }

    private shouldCheckLndPayment = (invoice: string) => {
        if (this.requireLndPayments) {
            return true
        }
        if (!this.oldestPaymentRequest) {
            throw new Error("oldest payment request not set")
        }
        if (invoice === this.oldestPaymentRequest) {
            this.requireLndPayments = true
        }
        return this.requireLndPayments
    }

    private shouldCheckLndInvoice = (invoice: string) => {
        if (this.requireLndInvoices) {
            return true
        }
        if (!this.oldestInvoiceRequest) {
            throw new Error("oldest invoice request not set")
        }
        if (invoice === this.oldestInvoiceRequest) {
            this.requireLndInvoices = true
        }
        return this.requireLndInvoices
    }

    parseDataField(data: string): { type: Reason, data: string, txHash?: string, serialId?: number } {
        const parts = data.split(":")
        if (parts.length === 1) {
            const [fullData] = parts
            if (fullData === 'fees' || fullData === 'ban') {
                return { type: fullData, data: fullData }
            } else if (LN_INVOICE_REGEX.test(fullData)) {
                return { type: 'invoice', data: fullData }
            } else if (BITCOIN_ADDRESS_REGEX.test(fullData) || fullData.startsWith("bcrt1")) {
                return { type: 'address', data: fullData }
            } else {
                return { type: 'u2u', data: fullData }
            }
        } else if (parts.length === 2) {
            const [prefix, data] = parts
            if (prefix === 'routing_fee_refund' || prefix === 'payment_refund') {
                return { type: prefix, data }
            } else if (BITCOIN_ADDRESS_REGEX.test(prefix) || prefix.startsWith("bcrt1")) {
                return { type: 'address', data: prefix, txHash: data }
            } else {
                return { type: 'u2u', data: prefix, serialId: +data }
            }
        }
        throw new Error("unknown data format")
    }

    async verifyDecrementEvent(e: LoggedEvent) {
        if (this.decrementSources[e.data]) {
            throw new Error("entry decremented more that once " + e.data)
        }
        this.decrementSources[e.data] = !incrementTwiceAllowed.includes(e.data)
        this.users[e.userId] = this.checkUserEntry(e, this.users[e.userId])
        const parsed = this.parseDataField(e.data)
        switch (parsed.type) {
            case 'ban':
                return
            case 'address':
                return this.validateUserTransactionPayment({ address: parsed.data, txHash: parsed.txHash, userId: e.userId })
            case 'invoice':
                return this.validateUserInvoicePayment({ invoice: parsed.data, userId: e.userId, amt: e.amount })
            case 'u2u':
                return this.validateUser2UserPayment({ fromUser: e.userId, toUser: parsed.data, serialId: parsed.serialId })
            default:
                throw new Error("unknown decrement type " + parsed.type)
        }
    }

    async validateUserTransactionPayment({ address, txHash, userId }: { userId: string, address: string, txHash?: string }) {
        if (!txHash) {
            throw new Error("no tx hash provided to payment for address " + address)
        }
        const entry = await this.storage.paymentStorage.GetUserTransactionPaymentOwner(address, txHash)
        if (!entry) {
            throw new Error("no payment found for tx hash " + txHash)
        }
        if (entry.user.user_id !== userId) {
            throw new Error("payment user id mismatch for tx hash " + txHash)
        }
        if (entry.paid_at_unix <= 0) {
            throw new Error("payment not paid for tx hash " + txHash)
        }
    }

    async validateUserInvoicePayment({ invoice, userId, amt }: { userId: string, invoice: string, amt: number }) {
        const entry = await this.storage.paymentStorage.GetPaymentOwner(invoice)
        if (!entry) {
            throw new Error("no payment found for invoice " + invoice)
        }
        if (entry.user.user_id !== userId) {
            throw new Error("payment user id mismatch for invoice " + invoice)
        }
        if (entry.paid_at_unix === 0) {
            this.log(DEBUG, "payment still not settled for invoice " + invoice)
            this.decrementEvents[invoice] = { userId, refund: amt, failure: false, pending: true }
            return
        }
        if (entry.paid_at_unix === -1) {
            this.decrementEvents[invoice] = { userId, refund: amt, failure: true, pending: false }
            return
        }
        const refund = amt - (entry.paid_amount + entry.routing_fees + entry.service_fees)
        this.decrementEvents[invoice] = { userId, refund, failure: false, pending: false }
        if (!entry.internal && !entry.liquidityProvider && this.shouldCheckLndPayment(invoice)) {
            const lndEntry = this.payments.find(i => i.paymentRequest === invoice)
            if (!lndEntry) {
                throw new Error("payment not found in lnd for invoice " + invoice)
            }
        }
    }

    async validateUser2UserPayment({ fromUser, toUser, serialId }: { fromUser: string, toUser: string, serialId?: number }) {
        if (!serialId) {
            throw new Error("no serial id provided to u2u payment")
        }
        const entry = await this.storage.paymentStorage.GetUser2UserPayment(serialId)
        if (!entry) {
            throw new Error("no payment u2u found for serial id " + serialId)
        }
        if (entry.from_user.user_id !== fromUser || entry.to_user.user_id !== toUser) {
            throw new Error("u2u payment user id mismatch for serial id " + serialId)
        }
        if (entry.paid_at_unix <= 0) {
            throw new Error("payment not paid for serial id " + serialId)
        }
    }

    async verifyIncrementEvent(e: LoggedEvent) {
        if (this.incrementSources[e.data]) {
            throw new Error("entry incremented more that once " + e.data)
        }
        this.incrementSources[e.data] = !incrementTwiceAllowed.includes(e.data)
        this.users[e.userId] = this.checkUserEntry(e, this.users[e.userId])
        const parsed = this.parseDataField(e.data)
        switch (parsed.type) {
            case 'fees':
                return
            case 'address':
                return this.validateAddressReceivingTransaction({ address: parsed.data, txHash: parsed.txHash, userId: e.userId })
            case 'invoice':
                return this.validateReceivingInvoice({ invoice: parsed.data, userId: e.userId })
            case 'u2u':
                return this.validateUser2UserPayment({ fromUser: parsed.data, toUser: e.userId, serialId: parsed.serialId })
            case 'routing_fee_refund':
                return this.validateRoutingFeeRefund({ amt: e.amount, invoice: parsed.data, userId: e.userId })
            case 'payment_refund':
                return this.validatePaymentRefund({ amt: e.amount, invoice: parsed.data, userId: e.userId })
            default:
                throw new Error("unknown increment type " + parsed.type)
        }
    }

    async validateAddressReceivingTransaction({ userId, address, txHash }: { userId: string, address: string, txHash?: string }) {
        if (!txHash) {
            throw new Error("no tx hash provided to address " + address)
        }
        const entries = await this.storage.paymentStorage.GetAddressReceivingTransactionsByTxHash(address, txHash)
        const entry = entries.find(e => e.user_address.user.user_id === userId && e.paid_at_unix > 0)
        if (!entry) {
            throw new Error("no tx found for tx hash " + txHash)
        }
    }

    async validateReceivingInvoice({ userId, invoice }: { userId: string, invoice: string }) {
        const entry = await this.storage.paymentStorage.GetInvoiceOwner(invoice)
        if (!entry) {
            throw new Error("no invoice found for invoice " + invoice)
        }
        if (entry.user.user_id !== userId) {
            throw new Error("invoice user id mismatch for invoice " + invoice)
        }
        if (entry.paid_at_unix <= 0) {
            throw new Error("invoice not paid for invoice " + invoice)
        }
        if (!entry.internal && !entry.liquidityProvider && this.shouldCheckLndInvoice(invoice)) {
            const lndInvoice = this.invoices.find(i => i.paymentRequest === invoice)
            if (!lndInvoice) {
                throw new Error("invoice not found in lnd " + invoice)
            }
        }
    }

    async validateRoutingFeeRefund({ amt, invoice, userId }: { userId: string, invoice: string, amt: number }) {
        const entry = this.decrementEvents[invoice]
        if (!entry) {
            throw new Error("no decrement event found for invoice routing fee refound " + invoice)
        }
        if (entry.userId !== userId) {
            throw new Error("user id mismatch for routing fee refund " + invoice)
        }
        if (entry.pending) {
            throw new Error("payment still pending, should not refund routing fees " + invoice)
        }

        if (entry.failure) {
            throw new Error("payment failled, should not refund routing fees " + invoice)
        }
        if (entry.refund !== amt) {
            throw new Error("refund amount mismatch for routing fee refund " + invoice)
        }
    }

    async validatePaymentRefund({ amt, invoice, userId }: { userId: string, invoice: string, amt: number }) {
        const entry = this.decrementEvents[invoice]
        if (!entry) {
            throw new Error("no decrement event found for invoice payment refund " + invoice)
        }
        if (entry.userId !== userId) {
            throw new Error("user id mismatch for payment refund " + invoice)
        }
        if (entry.pending) {
            throw new Error("payment still pending, should not refund payment " + invoice)
        }
        if (!entry.failure) {
            throw new Error("payment did not fail, should not refund payment " + invoice)
        }
        if (entry.refund !== amt) {
            throw new Error("refund amount mismatch for payment refund " + invoice)
        }
    }

    async VerifyEventsLog() {
        const allEvents = await this.storage.eventsLog.GetAllLogs()
        let pendingInvoices: string[] = []
        if (this.maxEntries > 0 && allEvents.length > this.maxEntries) {
            const pending = await this.storage.paymentStorage.GetPendingPayments()
            pendingInvoices = pending.map(p => p.invoice)
        }
        const cut = eventLogCutIndex(allEvents, this.maxEntries, pendingInvoices)
        this.events = cut > 0 ? allEvents.slice(cut) : allEvents
        if (this.maxEntries > 0 && allEvents.length > this.maxEntries) {
            if (cut === 0) {
                this.log(INFO, "retaining full event log,", allEvents.length, "events (above cap", this.maxEntries, ") to keep refunds/pending payments contiguous")
            } else if (this.events.length > this.maxEntries) {
                this.log(INFO, "retaining", this.events.length, "events (above cap", this.maxEntries, ") to keep refunds/pending payments contiguous")
            } else {
                this.log(INFO, "truncating event log from", allEvents.length, "to", this.events.length, "entries")
            }
        }

        this.invoices = (await this.lnd.GetAllInvoices(1000)).invoices
        this.payments = (await this.lnd.GetAllPayments(1000)).payments

        const oldestPayment = this.oldestPayment()
        const oldestInvoice = this.oldestInvoice()
        // Full LND history fits in the fetch: enforce from the start. Otherwise wait until the oldest fetched entry appears in the log.
        this.requireLndPayments = this.payments.length < 1000
        this.requireLndInvoices = this.invoices.length < 1000
        this.oldestPaymentRequest = oldestPayment?.paymentRequest || null
        this.oldestInvoiceRequest = oldestInvoice?.paymentRequest || null
        // Truncation (or a log that only covers recent activity) can start after LND's
        // oldest fetched item. Require LND checks from the first kept event in that case.
        // Do not key off "oldest paymentRequest missing from the log": that invoice may
        // be a rebalance/swap/manual LND entry Pub never recorded, and flipping early
        // would fail events that are still older than LND's 1000-item window.
        const firstEventTs = this.events[0]?.timestampMs
        if (lndFetchCoversLogStart(firstEventTs, lndTimestampMs(oldestPayment?.creationDate, oldestPayment?.creationTimeNs))) {
            this.requireLndPayments = true
        }
        if (lndFetchCoversLogStart(firstEventTs, lndTimestampMs(oldestInvoice?.creationDate))) {
            this.requireLndInvoices = true
        }
        this.log(INFO, "checking", this.events.length, "events; lnd window payments=", this.payments.length, "invoices=", this.invoices.length)

        this.incrementSources = {}
        this.decrementSources = {}
        this.users = {}
        this.decrementEvents = {}
        this.liveUsers = {}
        for (let i = 0; i < this.events.length; i++) {
            const e = this.events[i]
            this.log(DEBUG, "checking event", e.type, e.data)
            if (e.type === 'balance_decrement') {
                await this.verifyDecrementEvent(e)
            } else if (e.type === 'balance_increment') {
                await this.verifyIncrementEvent(e)
            } else {
                await this.verifyTrackedEvent(e)
            }
        }
        await this.verifyReconstructedBalances()
        this.log(INFO, "events log ok,", this.events.length, "events,", Object.keys(this.users).length, "users")

        if (cut > 0) {
            await this.storage.eventsLog.ReplaceLogs(this.events, allEvents.length)
        }
    }

    private async userIsLive(userId: string) {
        if (this.liveUsers[userId] === undefined) {
            const user = await this.storage.userStorage.FindUser(userId)
            this.liveUsers[userId] = !!user
        }
        return this.liveUsers[userId]
    }

    private async verifyTrackedEvent(e: LoggedEvent) {
        switch (e.type) {
            case 'new_invoice':
                return this.verifyNewInvoice(e)
            case 'new_address':
                return this.verifyNewAddress(e)
            default:
                return this.storage.paymentStorage.VerifyDbEvent(e)
        }
    }

    private async verifyNewInvoice(e: LoggedEvent) {
        const entry = await this.storage.paymentStorage.GetInvoiceOwner(e.data)
        if (!entry) {
            return
        }
        if (entry.user.user_id !== e.userId) {
            throw new Error("invoice user id mismatch for " + e.data)
        }
    }

    private async verifyNewAddress(e: LoggedEvent) {
        const entry = await this.storage.paymentStorage.GetAddressOwner(e.data)
        if (entry) {
            if (entry.user.user_id !== e.userId) {
                throw new Error("address user id mismatch for " + e.data)
            }
            return
        }
        if (!await this.userIsLive(e.userId)) {
            this.log(DEBUG, "new_address skipped, user deleted", e.userId, e.data)
            return
        }
        throw new Error("address not found for live user " + e.userId + " " + e.data)
    }

    private async verifyReconstructedBalances() {
        await Promise.all(Object.entries(this.users).map(async ([userId, u]) => {
            const user = await this.storage.userStorage.FindUser(userId)
            if (!user) {
                throw new Error("sanity check on balance failed, user " + userId + " was deleted but event log reconstructs " + u.updatedBalance + " sats")
            }
            if (user.balance_sats !== u.updatedBalance) {
                throw new Error("sanity check on balance failed, expected: " + u.updatedBalance + " found: " + user.balance_sats)
            }
        }))
    }

    checkUserEntry(e: LoggedEvent, u: { ts: number, updatedBalance: number } | undefined) {
        const newEntry = { ts: e.timestampMs, updatedBalance: e.balance + e.amount * (e.type === 'balance_decrement' ? -1 : 1) }
        if (!u) {
            this.log(DEBUG, e.userId, "balance starts at", e.balance, "sats and moves by", e.amount * (e.type === 'balance_decrement' ? -1 : 1), "sats, resulting in", newEntry.updatedBalance, "sats")
            return newEntry
        }
        if (e.timestampMs < u.ts) {
            throw new Error("entry out of order " + e.timestampMs + " " + u.ts)
        }
        if (e.balance !== u.updatedBalance) {
            throw new Error("inconsistent balance update got: " + e.balance + " expected " + u.updatedBalance)
        }
        this.log(DEBUG, e.userId, "balance updates from", e.balance, "sats and moves by", e.amount * (e.type === 'balance_decrement' ? -1 : 1), "sats, resulting in", newEntry.updatedBalance, "sats")
        return newEntry
    }
}