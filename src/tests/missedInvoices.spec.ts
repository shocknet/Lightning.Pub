import assert from "node:assert/strict"
import { bech32 } from "@scure/base"
import LND from "../services/lnd/lnd.js"
import Main from "../services/main/index.js"
import PaymentManager from "../services/main/paymentManager.js"
import { Invoice_InvoiceState } from "../../proto/lnd/lightning.js"
import { defaultInvoiceExpiry } from "../services/storage/paymentStorage.js"
import { expect, StorageTestBase } from "./testBase.js"

export const ignore = false
export const dev = false
export const requires = "storage" as const

const SAMPLE_BOLT11 =
    "lnbc10n1pj48ugqpp54w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4sdq0v3jhxapdw3jhxaqnp4qvdcf32k0vfxgsyet5ldt246q4jaw8scx3sysx0lnstlt6w4m5rc72x6m7sqprhr5nu3977q5yuj78g7jckdq7f59xl49c4p9pupm8tmz6ddhexanqsj4qywvxqmmff4wnjwyqlxjd7y7fnrf55y0ygcwf7sqts06ap"

const encodeTaggedBolt11 = (tags: Array<{ code: number, words: number[] }>): string => {
    const decoded = bech32.decode(SAMPLE_BOLT11 as `${string}1${string}`, Number.MAX_SAFE_INTEGER)
    const timestamp = decoded.words.slice(0, 7)
    const sig = decoded.words.slice(-104)
    const tagWords = tags.flatMap(({ code, words }) => [code, Math.floor(words.length / 32), words.length % 32, ...words])
    return bech32.encode(decoded.prefix, [...timestamp, ...tagWords, ...sig], Number.MAX_SAFE_INTEGER)
}

const paymentHashWords = (fillByte: number, byteLen = 32): number[] =>
    bech32.toWords(Uint8Array.from({ length: byteLen }, () => fillByte))

export default async (T: StorageTestBase) => {
    await testLookupInvoiceCollectedSats(T)
    await testDecodeInvoiceRejectsDuplicateOrInvalidPaymentHash(T)
    await testCheckMissedInvoicesRecovery(T)
    await testCheckMissedInvoicesPreservesFailedAndCountsOnlyCredited(T)
    await testCheckMissedInvoicesSkipsWhenProviderOnly(T)
}

const makeFakeLnd = (lookupImpl: (req: { rHash: Uint8Array }) => Promise<{ response: any }>, useOnlyLiquidityProvider = false) =>
    Object.assign(Object.create(LND.prototype), {
        log: () => { },
        liquidProvider: {
            getSettings: () => ({ useOnlyLiquidityProvider }),
        },
        lightning: {
            lookupInvoice: lookupImpl,
        },
    }) as LND

const testLookupInvoiceCollectedSats = async (T: StorageTestBase) => {
    T.d("LND.LookupInvoiceCollectedSats decodes payment hash and handles settled, partial-MPP, open, and missing invoices")
    let capturedHashHex = ""

    const settledLnd = makeFakeLnd(async ({ rHash }) => {
        capturedHashHex = Buffer.from(rHash).toString("hex")
        return { response: { state: Invoice_InvoiceState.SETTLED, amtPaidSat: 50_000n } }
    })
    expect(await settledLnd.LookupInvoiceCollectedSats(SAMPLE_BOLT11)).to.equal(50_000)
    expect(capturedHashHex.length).to.equal(64)

    const partialMppLnd = makeFakeLnd(async () => ({
        response: { state: Invoice_InvoiceState.CANCELED, amtPaidSat: 12_345n },
    }))
    expect(await partialMppLnd.LookupInvoiceCollectedSats(SAMPLE_BOLT11)).to.equal(12_345)

    const openLnd = makeFakeLnd(async () => ({
        response: { state: Invoice_InvoiceState.OPEN, amtPaidSat: 0n },
    }))
    expect(await openLnd.LookupInvoiceCollectedSats(SAMPLE_BOLT11)).to.equal(null)

    const missingLnd = makeFakeLnd(async () => {
        throw new Error("2 UNKNOWN: unable to locate invoice")
    })
    expect(await missingLnd.LookupInvoiceCollectedSats(SAMPLE_BOLT11)).to.equal(null)

    const malformedLnd = makeFakeLnd(async () => {
        throw new Error("should not be called for malformed bolt11")
    })
    expect(await malformedLnd.LookupInvoiceCollectedSats("not-a-bolt11")).to.equal(null)
}

const testDecodeInvoiceRejectsDuplicateOrInvalidPaymentHash = async (T: StorageTestBase) => {
    T.d("provider-only DecodeInvoice, isMalformedBolt11, and LookupInvoiceCollectedSats reject duplicate, missing, or short payment hashes")
    const providerLnd = makeFakeLnd(async () => {
        throw new Error("should not call LND lookupInvoice")
    }, true)
    const localLnd = makeFakeLnd(async () => {
        throw new Error("should not call LND lookupInvoice for invalid payment hash")
    }, false)

    const validDecoded = await providerLnd.DecodeInvoice(SAMPLE_BOLT11)
    expect(validDecoded.numSatoshis).to.equal(1)
    expect(validDecoded.paymentHash).to.match(/^[0-9a-f]{64}$/)
    expect(providerLnd.isMalformedBolt11(SAMPLE_BOLT11)).to.equal(false)

    const duplicateHash = encodeTaggedBolt11([
        { code: 1, words: paymentHashWords(0x11) },
        { code: 1, words: paymentHashWords(0x22) },
    ])
    const missingHash = encodeTaggedBolt11([])
    const shortHash = encodeTaggedBolt11([{ code: 1, words: paymentHashWords(0x33, 16) }])

    await assert.rejects(() => providerLnd.DecodeInvoice(duplicateHash), /Duplicate payment hash in invoice/)
    await assert.rejects(() => providerLnd.DecodeInvoice(missingHash), /Payment hash not found in invoice/)
    await assert.rejects(() => providerLnd.DecodeInvoice(shortHash), /Invalid payment hash in invoice/)

    for (const bad of [duplicateHash, missingHash, shortHash]) {
        expect(providerLnd.isMalformedBolt11(bad)).to.equal(true)
        expect(await localLnd.LookupInvoiceCollectedSats(bad)).to.equal(null)
    }
}

const testCheckMissedInvoicesRecovery = async (T: StorageTestBase) => {
    T.d("checkMissedInvoices credits settled invoices (including expired ones), skips provider/open/errored rows, and is idempotent")
    const app = await T.storage.applicationStorage.AddApplication("missed-invoice-app", true)
    const user = await T.storage.applicationStorage.AddApplicationUser(app, "missed-receiver", 0)

    const settledFresh = "lnbcrt_missed_settled_fresh"
    const settledExpired = "lnbcrt_missed_settled_expired"
    const stillOpen = "lnbcrt_missed_still_open"
    const rpcErrored = "lnbcrt_missed_rpc_error"
    const providerInv = "lnbcrt_missed_provider"

    await T.storage.paymentStorage.AddUserInvoice(user.user, settledFresh, { expiry: defaultInvoiceExpiry, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, settledExpired, { expiry: -60, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, stillOpen, { expiry: -60, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, rpcErrored, { expiry: defaultInvoiceExpiry, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, providerInv, { expiry: defaultInvoiceExpiry, linkedApplication: app }, "provider_pub_hex")

    const lookedUp: string[] = []
    const sideEffectInvoices: string[] = []

    const pm = Object.assign(Object.create(PaymentManager.prototype), {
        storage: T.storage,
        log: () => { },
        getReceiveServiceFee: () => 0,
        liquidityManager: {
            settings: {
                getSettings: () => ({ liquiditySettings: { useOnlyLiquidityProvider: false } }),
            },
        },
        lnd: {
            LookupInvoiceCollectedSats: async (inv: string): Promise<number | null> => {
                lookedUp.push(inv)
                if (inv === settledFresh) return 50_000
                if (inv === settledExpired) return 1_500
                if (inv === rpcErrored) throw new Error("transient LND timeout")
                return null
            },
        },
    }) as PaymentManager

    const main = Object.assign(Object.create(Main.prototype), {
        storage: T.storage,
        paymentManager: pm,
        utils: {
            stateBundler: {
                AddTxPoint: () => { },
                AddTxPointFailed: () => { },
            },
        },
        backupManager: { notifyBackupTable: () => { } },
        liquidityManager: { afterInInvoicePaid: () => { } },
        paymentSideEffects: {
            TriggerPaidInvoiceSideEffects: async (_log: unknown, paid: { invoice: string }) => {
                sideEffectInvoices.push(paid.invoice)
            },
        },
    }) as Main

    pm.invoicePaidCb = (paymentRequest, amount, used) => main.handlePaidInvoice(paymentRequest, amount, used)

    const recovered = await pm.checkMissedInvoices()
    expect(recovered).to.equal(2)
    expect(lookedUp).to.not.include(providerInv)
    expect(sideEffectInvoices).to.deep.equal([settledFresh, settledExpired])

    const afterBalance = (await T.storage.userStorage.GetUser(user.user.user_id)).balance_sats
    expect(afterBalance).to.equal(51_500)

    const freshRow = await T.storage.paymentStorage.GetInvoiceOwner(settledFresh)
    const expiredRow = await T.storage.paymentStorage.GetInvoiceOwner(settledExpired)
    expect(freshRow?.paidByLnd).to.equal(true)
    expect(freshRow?.paid_amount).to.equal(50_000)
    expect(expiredRow?.paidByLnd).to.equal(true)
    expect(expiredRow?.paid_amount).to.equal(1_500)

    // CleanupOldUnpaidInvoices runs after checkMissedInvoices and must keep the recovered expired invoice while removing the unpaid expired one
    await pm.CleanupOldUnpaidInvoices()
    expect(await T.storage.paymentStorage.GetInvoiceOwner(settledExpired)).to.not.equal(null)
    expect(await T.storage.paymentStorage.GetInvoiceOwner(stillOpen)).to.equal(null)

    // Running checkMissedInvoices again must not double-credit
    const recoveredAgain = await pm.checkMissedInvoices()
    expect(recoveredAgain).to.equal(0)
    expect((await T.storage.userStorage.GetUser(user.user.user_id)).balance_sats).to.equal(51_500)

    await T.storage.eventsLog.Flush()
    const events = await T.storage.eventsLog.GetAllLogs()
    expect(events.filter(e => e.type === "invoice_paid" && e.data === settledFresh).length).to.equal(1)
    expect(events.filter(e => e.type === "invoice_paid" && e.data === settledExpired).length).to.equal(1)
}

const testCheckMissedInvoicesPreservesFailedAndCountsOnlyCredited = async (T: StorageTestBase) => {
    T.d("checkMissedInvoices protects timed-out and failed-credit expired invoices from cleanup and counts only credited ones")
    const app = await T.storage.applicationStorage.AddApplication("missed-invoice-guard-app", true)
    const user = await T.storage.applicationStorage.AddApplicationUser(app, "missed-guard-receiver", 0)

    const goodExpired = "lnbcrt_guard_good_expired"
    const timedOutExpired = "lnbcrt_guard_timeout_expired"
    const unlinkedExpired = "lnbcrt_guard_unlinked_expired"
    const openExpired = "lnbcrt_guard_open_expired"

    await T.storage.paymentStorage.AddUserInvoice(user.user, goodExpired, { expiry: -60, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, timedOutExpired, { expiry: -60, linkedApplication: app })
    await T.storage.paymentStorage.AddUserInvoice(user.user, unlinkedExpired, { expiry: -60 })
    await T.storage.paymentStorage.AddUserInvoice(user.user, openExpired, { expiry: -60, linkedApplication: app })

    let lndTimeoutActive = true
    const pm = Object.assign(Object.create(PaymentManager.prototype), {
        storage: T.storage,
        log: () => { },
        getReceiveServiceFee: () => 0,
        liquidityManager: {
            settings: {
                getSettings: () => ({ liquiditySettings: { useOnlyLiquidityProvider: false } }),
            },
        },
        lnd: {
            LookupInvoiceCollectedSats: async (inv: string): Promise<number | null> => {
                if (inv === goodExpired) return 1_000
                if (inv === unlinkedExpired) return 2_000
                if (inv === timedOutExpired) {
                    if (lndTimeoutActive) throw new Error("transient LND timeout")
                    return 3_000
                }
                return null
            },
        },
    }) as PaymentManager

    const main = Object.assign(Object.create(Main.prototype), {
        storage: T.storage,
        paymentManager: pm,
        utils: {
            stateBundler: {
                AddTxPoint: () => { },
                AddTxPointFailed: () => { },
            },
        },
        backupManager: { notifyBackupTable: () => { } },
        liquidityManager: { afterInInvoicePaid: () => { } },
        paymentSideEffects: { TriggerPaidInvoiceSideEffects: async () => { } },
    }) as Main

    pm.invoicePaidCb = (paymentRequest, amount, used) => main.handlePaidInvoice(paymentRequest, amount, used)

    // Only goodExpired actually credits; unlinkedExpired fails inside handlePaidInvoice and must NOT be counted
    const firstRecovered = await pm.checkMissedInvoices()
    expect(firstRecovered).to.equal(1)
    expect((await T.storage.userStorage.GetUser(user.user.user_id)).balance_sats).to.equal(1_000)

    // Startup cleanup deletes confirmed-open expired row, but MUST preserve timedOutExpired and unlinkedExpired
    await pm.CleanupOldUnpaidInvoices()
    expect(await T.storage.paymentStorage.GetInvoiceOwner(openExpired)).to.equal(null)
    expect(await T.storage.paymentStorage.GetInvoiceOwner(timedOutExpired)).to.not.equal(null)
    expect(await T.storage.paymentStorage.GetInvoiceOwner(unlinkedExpired)).to.not.equal(null)

    // Once LND recovers on next boot/reconcile, the preserved timedOutExpired invoice is credited
    lndTimeoutActive = false
    const secondRecovered = await pm.checkMissedInvoices()
    expect(secondRecovered).to.equal(1)
    expect((await T.storage.userStorage.GetUser(user.user.user_id)).balance_sats).to.equal(4_000)
}

const testCheckMissedInvoicesSkipsWhenProviderOnly = async (T: StorageTestBase) => {
    T.d("checkMissedInvoices skips when useOnlyLiquidityProvider is enabled")
    let lookupCalled = false
    const pm = Object.assign(Object.create(PaymentManager.prototype), {
        storage: T.storage,
        liquidityManager: {
            settings: {
                getSettings: () => ({ liquiditySettings: { useOnlyLiquidityProvider: true } }),
            },
        },
        lnd: {
            LookupInvoiceCollectedSats: async () => {
                lookupCalled = true
                return 100
            },
        },
    }) as PaymentManager

    expect(await pm.checkMissedInvoices()).to.equal(0)
    expect(lookupCalled).to.equal(false)
}
