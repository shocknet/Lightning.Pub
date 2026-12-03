import { Transaction, address } from 'bitcoinjs-lib'
import { randomBytes } from 'crypto'
import * as grpc from '@grpc/grpc-js'
import { GrpcTransport } from '@protobuf-ts/grpc-transport'
import { WalletKitClient } from '../../proto/lnd/walletkit.client.js'
import { GetTransactionRequest } from '../../proto/lnd/walletkit.js'
import { Transaction as LndTransaction } from '../../proto/lnd/lightning.js'
import LND from '../services/lnd/lnd.js'
import { Swaps } from '../services/lnd/swaps/swaps.js'
import { ADMIN_SWAP_ACTOR, ADMIN_SWAP_OWNER_ID } from '../services/lnd/swaps/swapOwnership.js'
import { checkSubmarineTimeout, MIN_SUBMARINE_TIMEOUT_BLOCKS, SubmarineSwaps } from '../services/lnd/swaps/submarineSwaps.js'
import { getNetwork } from '../services/lnd/swaps/swapHelpers.js'
import { decodeInvoiceSwapRow, encodeInvoiceSwapRow, mapInvoiceSwapBackupRow } from '../services/backup/segments.js'
import { PublishRejectedError } from '../services/lnd/publishError.js'
import { StorageTestBase } from './testBase.js'

export const ignore = false
export const dev = false
export const requires = 'storage' as const

const MOCK_URL = 'http://mock-boltz'
const DEST = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const LOCKUP_SATS = 101_000
const LOCKUP_A = dummyTxHex('aa')
const LOCKUP_B = dummyTxHex('bb')
const TX_A = Transaction.fromHex(LOCKUP_A).getId()
const TX_B = Transaction.fromHex(LOCKUP_B).getId()

export default async (T: StorageTestBase) => {
    await testFundingPersistRejectsReplacement(T)
    await testFundingPersistIsIdempotentForSameTx(T)
    await testConcurrentPayIsRejectedWhileInFlight(T)
    await testRetryAfterPersistErrorRepublishesStoredLockup(T)
    await testRetryAfterPersistDoesNotRequireNewFundingWindow(T)
    await testNewFundingStillRequiresTimeoutWindow(T)
    await testDelayedSecondPayDoesNotReplaceStoredFunding(T)
    await testVerifyFailureReleasesGuard(T)
    await testSiblingPersistIsRejectedAfterFirstFunding(T)
    await testSiblingPayIsRejectedAfterFirstFunding(T)
    await testConcurrentSiblingPayIsRejectedWhileFirstInFlight(T)
    await testSiblingPayAllowedAfterVerifyFailureReleasesReservation(T)
    await testPendingListHidesUnfundedSibling(T)
    await testEnsureRootOperationIsIdempotent(T)
    await testEnsureRootOperationSurvivesInsertRace(T)
    await testAddRootOperationRejectsDuplicate(T)
    await testUserPayDoesNotRecordRootOp(T)
    await testAdminFreshPayRecordsRootOp(T)
    await testAdminRetryAfterPersistRecordsRootOpOnce(T)
    await testAdminResumeRecordsRootOpOnce(T)
    await testRetryRejectsMismatchedPersistedLockup(T)
    await testResumeDoesNotBroadcastMismatchedPersistedLockup(T)
    await testExpiredInvoiceQuoteIsRejectedAndPruned(T)
    await testExpiredAbandonedLockReclaimedWhileActivePreserved(T)
    await testRetryRejectsDifferentUtxoSelectionButAllowsMatchingOrOmitted(T)
    await testFreshnessRecheckAndPendingRefundListing(T)
    await testStagedUnbroadcastSwapDoesNotBroadcastAfterExpiryOnResumeOrRetry(T)
    await testClockAdvanceDuringTipLookupIsRejectedBeforeBroadcast(T)
    await testDefinitiveRejectionRequiresFreshQuoteOnRestartAndHidesTxId(T)
    await testAmbiguousRpcFailureReconcilesWithLndBeforeRetry(T)
    await testGetTxEnforcesGrpcDeadline(T)
}

function dummyTxHex(tag: string, amount = LOCKUP_SATS) {
    const tx = new Transaction()
    tx.version = 2
    const prev = Buffer.alloc(32)
    Buffer.from(tag, 'hex').copy(prev)
    tx.addInput(prev, 0)
    tx.addOutput(address.toOutputScript(DEST, getNetwork('regtest')), amount)
    return tx.toHex()
}

const invoiceSwap = (userId: string, extra: Record<string, unknown> = {}) => ({
    app_user_id: userId,
    swap_quote_id: `quote-${randomBytes(8).toString('hex')}`,
    swap_tree: '{}',
    claim_public_key: 'aa'.repeat(33),
    payment_hash: 'bb'.repeat(32),
    timeout_block_height: 920_000 + 144,
    invoice: 'lnbcrt-test',
    invoice_amount: 100_000,
    transaction_amount: LOCKUP_SATS,
    swap_fee_sats: 1_000,
    chain_fee_sats: 200,
    sat_per_v_byte: 2,
    ephemeral_public_key: 'cc'.repeat(33),
    address: DEST,
    ephemeral_private_key: 'dd'.repeat(32),
    service_url: MOCK_URL,
    ...extra,
})

const mockSettings = {
    getSettings: () => ({
        lndSettings: { network: 'regtest' as const },
        swapsSettings: {
            enableSwaps: true,
            boltzHttpUrl: '',
            boltzWebSocketUrl: '',
            boltsHttpUrlAlt: '',
            boltsWebSocketUrlAlt: '',
        },
    }),
}

const deleteOtherUnfinished = async (T: StorageTestBase, keepId: string) => {
    const leftover = await T.storage.paymentStorage.ListUnfinishedInvoiceSwaps()
    for (const swap of leftover) {
        if (swap.swap_operation_id !== keepId) {
            await T.storage.paymentStorage.DeleteInvoiceSwap(swap.swap_operation_id)
        }
    }
}

const makeSwaps = (T: StorageTestBase) => {
    const swapper = new SubmarineSwaps({ httpUrl: MOCK_URL, wsUrl: 'ws://127.0.0.1:1', network: 'regtest' })
    const swaps = new Swaps(mockSettings as any, T.storage)
    swaps.subSwappers[MOCK_URL] = swapper
    const broadcasts: string[] = []
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: 5 }),
        BroadcastTransaction: async (txHex: string) => {
            broadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    swapper.VerifySubmarineQuote = async () => ({ ok: true as const })
    swapper.SubscribeToInvoiceSwap = (_data, _done, waitingTx) => {
        void Promise.resolve().then(() => waitingTx())
        return () => { }
    }
    return { swaps, swapper, broadcasts }
}

const testFundingPersistRejectsReplacement = async (T: StorageTestBase) => {
    T.d('starting invoice swap funding persist rejects a second transaction')
    const userId = `sub-rep-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    const first = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
    const second = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_B, 250, LOCKUP_B)
    T.expect(first).to.equal(1)
    T.expect(second).to.equal(0)
    const row = await T.storage.paymentStorage.GetInvoiceSwap(saved.swap_operation_id, userId)
    T.expect(row?.tx_id).to.equal(TX_A)
    T.expect(row?.lockup_tx_hex).to.equal(LOCKUP_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('a second lockup cannot overwrite a persisted funding transaction')
}

const testFundingPersistIsIdempotentForSameTx = async (T: StorageTestBase) => {
    T.d('starting invoice swap funding persist is idempotent for the same tx')
    const userId = `sub-idemp-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    const first = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
    const again = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
    T.expect(first).to.equal(1)
    T.expect(again).to.equal(1)
    const row = await T.storage.paymentStorage.GetInvoiceSwap(saved.swap_operation_id, userId)
    T.expect(row?.tx_id).to.equal(TX_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('retrying persist of the same lockup is accepted')
}

const testConcurrentPayIsRejectedWhileInFlight = async (T: StorageTestBase) => {
    T.d('starting concurrent invoice swap pay is rejected while the first is in flight')
    const userId = `sub-conc-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper } = makeSwaps(T)
    let releaseVerify!: () => void
    const holdVerify = new Promise<void>(resolve => { releaseVerify = resolve })
    let verifyStarted!: () => void
    const firstVerify = new Promise<void>(resolve => { verifyStarted = resolve })
    let verifyCalls = 0
    swapper.VerifySubmarineQuote = async () => {
        verifyCalls++
        if (verifyCalls === 1) {
            verifyStarted()
            await holdVerify
        }
        return { ok: true as const }
    }
    const pay = () => swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => ({ txId: TX_A }))
    const first = pay()
    await firstVerify
    let secondError = ''
    try {
        await pay()
    } catch (err: any) {
        secondError = err.message || String(err)
    }
    T.expect(secondError).to.equal('swap already in progress')
    releaseVerify()
    T.expect(await first).to.equal(TX_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('the in-memory guard is acquired before quote verification')
}

const testRetryAfterPersistErrorRepublishesStoredLockup = async (T: StorageTestBase) => {
    T.d('starting invoice swap pay retries the stored lockup after a publication error')
    const userId = `sub-retry-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, broadcasts } = makeSwaps(T)
    let payCalls = 0
    const payAddress = async () => {
        payCalls++
        const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
        T.expect(persisted).to.equal(1)
        throw new Error('backup dest down')
    }
    let firstError = ''
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, payAddress)
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('backup dest down')
    T.expect(payCalls).to.equal(1)
    T.expect(broadcasts).to.deep.equal([])

    const retried = await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
        payCalls++
        await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_B, 250, LOCKUP_B)
        return { txId: TX_B }
    })
    T.expect(retried).to.equal(TX_A)
    T.expect(payCalls).to.equal(1)
    T.expect(broadcasts).to.deep.equal([LOCKUP_A])
    const row = await T.storage.paymentStorage.GetInvoiceSwap(saved.swap_operation_id, userId)
    T.expect(row?.tx_id).to.equal(TX_A)
    T.expect(row?.lockup_tx_hex).to.equal(LOCKUP_A)
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', TX_A)).to.equal(false)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('a later pay republished A and did not construct B')
}

const admissionVerify = () => async (params: {
    created: { timeoutBlockHeight: number }
    currentHeight: number
}) => {
    const timeout = checkSubmarineTimeout(params.created.timeoutBlockHeight, params.currentHeight)
    if (!timeout.ok) {
        return timeout
    }
    return { ok: true as const }
}

const testRetryAfterPersistDoesNotRequireNewFundingWindow = async (T: StorageTestBase) => {
    T.d('starting invoice swap pay retries a persisted lockup after the new-funding window elapses')
    const tipHeight = 920_000
    const userId = `sub-retry-win-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS,
    }))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper, broadcasts } = makeSwaps(T)
    const tip = { height: tipHeight }
    const broadcastsFromRetry: string[] = []
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tip.height }),
        BroadcastTransaction: async (txHex: string) => {
            broadcastsFromRetry.push(txHex)
            broadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    let verifyCalls = 0
    const admit = admissionVerify()
    swapper.VerifySubmarineQuote = async (params) => {
        verifyCalls++
        return admit(params)
    }
    let payCalls = 0
    let firstError = ''
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
            payCalls++
            const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
            T.expect(persisted).to.equal(1)
            throw new Error('backup dest down')
        })
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('backup dest down')
    T.expect(payCalls).to.equal(1)
    T.expect(verifyCalls).to.equal(2)
    T.expect(broadcastsFromRetry).to.deep.equal([])

    tip.height = tipHeight + 1
    const stillAdmits = checkSubmarineTimeout(tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS, tip.height)
    T.expect(stillAdmits.ok).to.equal(false)

    const retried = await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
        payCalls++
        await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_B, 250, LOCKUP_B)
        return { txId: TX_B }
    })
    T.expect(retried).to.equal(TX_A)
    T.expect(payCalls).to.equal(1)
    T.expect(verifyCalls).to.equal(2)
    T.expect(broadcastsFromRetry).to.deep.equal([LOCKUP_A])
    const row = await T.storage.paymentStorage.GetInvoiceSwap(saved.swap_operation_id, userId)
    T.expect(row?.tx_id).to.equal(TX_A)
    T.expect(row?.lockup_tx_hex).to.equal(LOCKUP_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('retry republished the persisted lockup after only 143 blocks remained')
}

const testNewFundingStillRequiresTimeoutWindow = async (T: StorageTestBase) => {
    T.d('starting a new invoice swap pay still requires the 144-block funding window')
    const tipHeight = 920_000
    const userId = `sub-admit-win-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS,
    }))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper } = makeSwaps(T)
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight + 1 }),
        BroadcastTransaction: async (txHex: string) => ({ txId: Transaction.fromHex(txHex).getId() }),
    } as any)
    swapper.VerifySubmarineQuote = admissionVerify()
    let payCalls = 0
    let payError = ''
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
            payCalls++
            return { txId: TX_A }
        })
    } catch (err: any) {
        payError = err.message || String(err)
    }
    T.expect(payError).to.equal(
        `swap quote failed verification before pay: timeoutBlockHeight ${tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS} is sooner than ${MIN_SUBMARINE_TIMEOUT_BLOCKS} blocks from tip ${tipHeight + 1}`,
    )
    T.expect(payCalls).to.equal(0)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('an unfunded quote still cannot pay inside the last 143 blocks')
}

const testDelayedSecondPayDoesNotReplaceStoredFunding = async (T: StorageTestBase) => {
    T.d('starting a delayed second invoice swap pay cannot replace persisted funding')
    const userId = `sub-delay-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, broadcasts } = makeSwaps(T)
    let releasePay!: (err?: Error) => void
    const holdPay = new Promise<void>((resolve, reject) => {
        releasePay = (err) => err ? reject(err) : resolve()
    })
    void holdPay.catch(() => { })
    let persisted!: () => void
    const firstPersist = new Promise<void>(resolve => { persisted = resolve })
    let payCalls = 0
    const first = swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
        payCalls++
        await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)
        persisted()
        await holdPay
        return { txId: TX_A }
    })
    await firstPersist
    let secondError = ''
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
            payCalls++
            await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_B, 250, LOCKUP_B)
            return { txId: TX_B }
        })
    } catch (err: any) {
        secondError = err.message || String(err)
    }
    T.expect(secondError).to.equal('swap already in progress')
    T.expect(payCalls).to.equal(1)
    releasePay(new Error('backup dest down'))
    let firstError = ''
    try {
        await first
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('backup dest down')

    const retried = await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
        payCalls++
        await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_B, 250, LOCKUP_B)
        return { txId: TX_B }
    })
    T.expect(retried).to.equal(TX_A)
    T.expect(payCalls).to.equal(1)
    T.expect(broadcasts).to.deep.equal([LOCKUP_A])
    const row = await T.storage.paymentStorage.GetInvoiceSwap(saved.swap_operation_id, userId)
    T.expect(row?.tx_id).to.equal(TX_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('the delayed request did not overwrite A; retry republished A')
}

const testVerifyFailureReleasesGuard = async (T: StorageTestBase) => {
    T.d('starting a quote verification failure releases the invoice swap guard')
    const userId = `sub-guard-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper } = makeSwaps(T)
    swapper.VerifySubmarineQuote = async () => ({ ok: false as const, error: 'bad quote' })
    let firstError = ''
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => ({ txId: TX_A }))
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('swap quote failed verification before pay: bad quote')
    swapper.VerifySubmarineQuote = async () => ({ ok: true as const })
    const paid = await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => ({ txId: TX_A }))
    T.expect(paid).to.equal(TX_A)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('a later pay can proceed after a failed verification')
}

const siblingPair = async (T: StorageTestBase, userId: string) => {
    const paymentHash = randomBytes(32).toString('hex')
    const primary = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: paymentHash,
        address: 'bcrt1qprimary',
    }))
    const alternate = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: paymentHash,
        address: 'bcrt1qalternate',
    }))
    return { paymentHash, primary, alternate }
}

const clearPayGuards = (swaps: Swaps) => {
    for (const key of Object.keys(swaps.waitingSwaps)) {
        delete swaps.waitingSwaps[key]
    }
}

const testSiblingPersistIsRejectedAfterFirstFunding = async (T: StorageTestBase) => {
    T.d('starting sibling invoice swap persist is rejected after the first funding')
    const userId = `sub-sib-persist-${randomBytes(8).toString('hex')}`
    const { primary, alternate } = await siblingPair(T, userId)
    const first = await T.storage.paymentStorage.SetInvoiceSwapTxId(primary.swap_operation_id, TX_A, 200, LOCKUP_A)
    const second = await T.storage.paymentStorage.SetInvoiceSwapTxId(alternate.swap_operation_id, TX_B, 250, LOCKUP_B)
    T.expect(first).to.equal(1)
    T.expect(second).to.equal(0)
    const funded = await T.storage.paymentStorage.GetInvoiceSwap(primary.swap_operation_id, userId)
    const sibling = await T.storage.paymentStorage.GetInvoiceSwap(alternate.swap_operation_id, userId)
    T.expect(funded?.tx_id).to.equal(TX_A)
    T.expect(sibling?.tx_id).to.equal("")
    await T.storage.paymentStorage.DeleteInvoiceSwap(primary.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(alternate.swap_operation_id)
    T.d('funding one quote durably blocks persist of its sibling')
}

const testSiblingPayIsRejectedAfterFirstFunding = async (T: StorageTestBase) => {
    T.d('starting sibling invoice swap pay is rejected after the first funding')
    const userId = `sub-sib-pay-${randomBytes(8).toString('hex')}`
    const { primary, alternate } = await siblingPair(T, userId)
    const leftover = await T.storage.paymentStorage.ListUnfinishedInvoiceSwaps()
    for (const swap of leftover) {
        if (swap.swap_operation_id !== primary.swap_operation_id && swap.swap_operation_id !== alternate.swap_operation_id) {
            await T.storage.paymentStorage.DeleteInvoiceSwap(swap.swap_operation_id)
        }
    }
    const { swaps } = makeSwaps(T)
    const paid = await swaps.PayInvoiceSwap(userId, primary.swap_operation_id, undefined, async () => {
        const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(primary.swap_operation_id, TX_A, 200, LOCKUP_A)
        T.expect(persisted).to.equal(1)
        return { txId: TX_A }
    })
    T.expect(paid).to.equal(TX_A)
    clearPayGuards(swaps)
    let siblingError = ''
    try {
        await swaps.PayInvoiceSwap(userId, alternate.swap_operation_id, undefined, async () => {
            await T.storage.paymentStorage.SetInvoiceSwapTxId(alternate.swap_operation_id, TX_B, 250, LOCKUP_B)
            return { txId: TX_B }
        })
    } catch (err: any) {
        siblingError = err.message || String(err)
    }
    T.expect(siblingError).to.equal('invoice already reserved by a sibling quote')
    const sibling = await T.storage.paymentStorage.GetInvoiceSwap(alternate.swap_operation_id, userId)
    T.expect(sibling?.tx_id).to.equal("")
    await T.storage.paymentStorage.DeleteInvoiceSwap(primary.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(alternate.swap_operation_id)
    T.d('a later pay of the sibling is rejected even after in-memory guards are cleared')
}

const testConcurrentSiblingPayIsRejectedWhileFirstInFlight = async (T: StorageTestBase) => {
    T.d('starting concurrent sibling invoice swap pay is rejected while the first is in flight')
    const userId = `sub-sib-conc-${randomBytes(8).toString('hex')}`
    const { primary, alternate } = await siblingPair(T, userId)
    const leftover = await T.storage.paymentStorage.ListUnfinishedInvoiceSwaps()
    for (const swap of leftover) {
        if (swap.swap_operation_id !== primary.swap_operation_id && swap.swap_operation_id !== alternate.swap_operation_id) {
            await T.storage.paymentStorage.DeleteInvoiceSwap(swap.swap_operation_id)
        }
    }
    const { swaps, swapper } = makeSwaps(T)
    let releaseVerify!: () => void
    const holdVerify = new Promise<void>(resolve => { releaseVerify = resolve })
    let verifyStarted!: () => void
    const firstVerify = new Promise<void>(resolve => { verifyStarted = resolve })
    let verifyCalls = 0
    swapper.VerifySubmarineQuote = async () => {
        verifyCalls++
        if (verifyCalls === 1) {
            verifyStarted()
            await holdVerify
        }
        return { ok: true as const }
    }
    const first = swaps.PayInvoiceSwap(userId, primary.swap_operation_id, undefined, async () => {
        await T.storage.paymentStorage.SetInvoiceSwapTxId(primary.swap_operation_id, TX_A, 200, LOCKUP_A)
        return { txId: TX_A }
    })
    await firstVerify
    let secondError = ''
    try {
        await swaps.PayInvoiceSwap(userId, alternate.swap_operation_id, undefined, async () => {
            await T.storage.paymentStorage.SetInvoiceSwapTxId(alternate.swap_operation_id, TX_B, 250, LOCKUP_B)
            return { txId: TX_B }
        })
    } catch (err: any) {
        secondError = err.message || String(err)
    }
    T.expect(secondError).to.equal('swap already in progress')
    releaseVerify()
    T.expect(await first).to.equal(TX_A)
    const sibling = await T.storage.paymentStorage.GetInvoiceSwap(alternate.swap_operation_id, userId)
    T.expect(sibling?.tx_id).to.equal("")
    await T.storage.paymentStorage.DeleteInvoiceSwap(primary.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(alternate.swap_operation_id)
    T.d('the payment-hash guard is acquired before quote verification')
}

const testSiblingPayAllowedAfterVerifyFailureReleasesReservation = async (T: StorageTestBase) => {
    T.d('starting sibling invoice swap pay is allowed after a verify failure releases the reservation')
    const userId = `sub-sib-rel-${randomBytes(8).toString('hex')}`
    const { primary, alternate } = await siblingPair(T, userId)
    const leftover = await T.storage.paymentStorage.ListUnfinishedInvoiceSwaps()
    for (const swap of leftover) {
        if (swap.swap_operation_id !== primary.swap_operation_id && swap.swap_operation_id !== alternate.swap_operation_id) {
            await T.storage.paymentStorage.DeleteInvoiceSwap(swap.swap_operation_id)
        }
    }
    const { swaps, swapper } = makeSwaps(T)
    swapper.VerifySubmarineQuote = async () => ({ ok: false as const, error: 'bad quote' })
    let firstError = ''
    try {
        await swaps.PayInvoiceSwap(userId, primary.swap_operation_id, undefined, async () => ({ txId: TX_A }))
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('swap quote failed verification before pay: bad quote')
    swapper.VerifySubmarineQuote = async () => ({ ok: true as const })
    const paid = await swaps.PayInvoiceSwap(userId, alternate.swap_operation_id, undefined, async () => {
        const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(alternate.swap_operation_id, TX_B, 250, LOCKUP_B)
        T.expect(persisted).to.equal(1)
        return { txId: TX_B }
    })
    T.expect(paid).to.equal(TX_B)
    const primaryRow = await T.storage.paymentStorage.GetInvoiceSwap(primary.swap_operation_id, userId)
    T.expect(primaryRow?.tx_id).to.equal("")
    await T.storage.paymentStorage.DeleteInvoiceSwap(primary.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(alternate.swap_operation_id)
    T.d('a sibling can be funded after the first quote fails verification')
}

const testPendingListHidesUnfundedSibling = async (T: StorageTestBase) => {
    T.d('starting pending invoice swaps hide an unfunded sibling after one quote is funded')
    const userId = `sub-sib-list-${randomBytes(8).toString('hex')}`
    const { primary, alternate } = await siblingPair(T, userId)
    const before = await T.storage.paymentStorage.ListPendingInvoiceSwaps(userId)
    T.expect(before.map(s => s.swap_operation_id).sort()).to.deep.equal(
        [primary.swap_operation_id, alternate.swap_operation_id].sort()
    )
    const first = await T.storage.paymentStorage.SetInvoiceSwapTxId(primary.swap_operation_id, TX_A, 200, LOCKUP_A)
    T.expect(first).to.equal(1)
    const after = await T.storage.paymentStorage.ListPendingInvoiceSwaps(userId)
    T.expect(after.map(s => s.swap_operation_id)).to.deep.equal([primary.swap_operation_id])
    await T.storage.paymentStorage.DeleteInvoiceSwap(primary.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(alternate.swap_operation_id)
    T.d('the unfunded sibling is not listed as a payable quote')
}

const expectOnePendingChainPayment = async (T: StorageTestBase, txId: string, amount: number) => {
    const ops = await T.storage.metricsStorage.GetRootOperationsByIdentifiers('chain_payment', [txId])
    T.expect(ops.length).to.equal(1)
    T.expect(ops[0].operation_amount).to.equal(amount)
    T.expect(ops[0].pending).to.equal(true)
}

const testEnsureRootOperationIsIdempotent = async (T: StorageTestBase) => {
    T.d('starting EnsureRootOperation does not duplicate a chain payment')
    const txId = randomBytes(32).toString('hex')
    const first = await T.storage.metricsStorage.EnsureRootOperation('chain_payment', txId, 12_345, true)
    const again = await T.storage.metricsStorage.EnsureRootOperation('chain_payment', txId, 99_999, true)
    T.expect(again.serial_id).to.equal(first.serial_id)
    T.expect(again.operation_amount).to.equal(12_345)
    await expectOnePendingChainPayment(T, txId, 12_345)
    T.d('a second ensure kept the original pending chain payment')
}

const testEnsureRootOperationSurvivesInsertRace = async (T: StorageTestBase) => {
    T.d('starting concurrent EnsureRootOperation inserts at most one chain payment')
    const txId = randomBytes(32).toString('hex')
    const [first, second] = await Promise.all([
        T.storage.metricsStorage.EnsureRootOperation('chain_payment', txId, 12_345, true),
        T.storage.metricsStorage.EnsureRootOperation('chain_payment', txId, 99_999, true),
    ])
    T.expect(first.serial_id).to.equal(second.serial_id)
    await expectOnePendingChainPayment(T, txId, first.operation_amount)
    T.d('a unique constraint collision kept a single pending chain payment')
}

const testAddRootOperationRejectsDuplicate = async (T: StorageTestBase) => {
    T.d('starting AddRootOperation refuses a second row for the same chain payment')
    const txId = randomBytes(32).toString('hex')
    await T.storage.metricsStorage.AddRootOperation('chain_payment', txId, 12_345, true)
    let threw = false
    try {
        await T.storage.metricsStorage.AddRootOperation('chain_payment', txId, 99_999, true)
    } catch {
        threw = true
    }
    T.expect(threw).to.equal(true)
    await expectOnePendingChainPayment(T, txId, 12_345)
    T.d('the unique index rejected a duplicate chain payment insert')
}

const testUserPayDoesNotRecordRootOp = async (T: StorageTestBase) => {
    T.d('starting a user invoice swap pay does not record a chain_payment root op')
    const userId = `sub-user-root-${randomBytes(8).toString('hex')}`
    const lockup = dummyTxHex('11')
    const txId = Transaction.fromHex(lockup).getId()
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
    }))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps } = makeSwaps(T)
    const paid = await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => {
        const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, txId, 200, lockup)
        T.expect(persisted).to.equal(1)
        return { txId }
    })
    T.expect(paid).to.equal(txId)
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', txId)).to.equal(false)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('user lockup publication left watchdog root ops untouched')
}

const testAdminFreshPayRecordsRootOp = async (T: StorageTestBase) => {
    T.d('starting an admin invoice swap pay records a pending chain_payment root op')
    const lockup = dummyTxHex('22')
    const txId = Transaction.fromHex(lockup).getId()
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(ADMIN_SWAP_OWNER_ID, {
        payment_hash: randomBytes(32).toString('hex'),
    }))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps } = makeSwaps(T)
    const paid = await swaps.PayInvoiceSwap(ADMIN_SWAP_OWNER_ID, saved.swap_operation_id, undefined, async () => {
        const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, txId, 250, lockup)
        T.expect(persisted).to.equal(1)
        return { txId }
    }, ADMIN_SWAP_ACTOR)
    T.expect(paid).to.equal(txId)
    await expectOnePendingChainPayment(T, txId, saved.transaction_amount + 250)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('fresh admin publication wrote one pending chain_payment')
}

const testAdminRetryAfterPersistRecordsRootOpOnce = async (T: StorageTestBase) => {
    T.d('starting an admin invoice swap retry records the root op after republish')
    const lockupA = dummyTxHex('33')
    const lockupB = dummyTxHex('44')
    const txA = Transaction.fromHex(lockupA).getId()
    const txB = Transaction.fromHex(lockupB).getId()
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(ADMIN_SWAP_OWNER_ID, {
        payment_hash: randomBytes(32).toString('hex'),
    }))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, broadcasts } = makeSwaps(T)
    let payCalls = 0
    let firstError = ''
    try {
        await swaps.PayInvoiceSwap(ADMIN_SWAP_OWNER_ID, saved.swap_operation_id, undefined, async () => {
            payCalls++
            const persisted = await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, txA, 200, lockupA)
            T.expect(persisted).to.equal(1)
            throw new Error('backup dest down')
        }, ADMIN_SWAP_ACTOR)
    } catch (err: any) {
        firstError = err.message || String(err)
    }
    T.expect(firstError).to.equal('backup dest down')
    T.expect(payCalls).to.equal(1)
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', txA)).to.equal(false)

    const retried = await swaps.PayInvoiceSwap(ADMIN_SWAP_OWNER_ID, saved.swap_operation_id, undefined, async () => {
        payCalls++
        await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, txB, 250, lockupB)
        return { txId: txB }
    }, ADMIN_SWAP_ACTOR)
    T.expect(retried).to.equal(txA)
    T.expect(payCalls).to.equal(1)
    T.expect(broadcasts).to.deep.equal([lockupA])
    await expectOnePendingChainPayment(T, txA, saved.transaction_amount + 200)
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', txB)).to.equal(false)
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('retry republished the persisted lockup and wrote one chain_payment')
}

const testAdminResumeRecordsRootOpOnce = async (T: StorageTestBase) => {
    T.d('starting resume of an admin invoice swap records the lockup root op once')
    const lockup = dummyTxHex('55')
    const txId = Transaction.fromHex(lockup).getId()
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(ADMIN_SWAP_OWNER_ID, {
        payment_hash: randomBytes(32).toString('hex'),
    }))
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, txId, 200, lockup)).to.equal(1)
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper, broadcasts } = makeSwaps(T)
    let waitingTxDone: Promise<void> = Promise.resolve()
    swapper.SubscribeToInvoiceSwap = (_data, _done, waitingTx) => {
        waitingTxDone = Promise.resolve().then(() => waitingTx())
        return () => { }
    }
    await swaps.ResumeInvoiceSwaps()
    await waitingTxDone
    T.expect(broadcasts).to.deep.equal([lockup])
    await expectOnePendingChainPayment(T, txId, saved.transaction_amount + 200)

    await swaps.ResumeInvoiceSwaps()
    await waitingTxDone
    T.expect(broadcasts).to.deep.equal([lockup, lockup])
    await expectOnePendingChainPayment(T, txId, saved.transaction_amount + 200)
    swaps.Stop()
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('resume republished the admin lockup and did not duplicate the root op')
}

const testRetryRejectsMismatchedPersistedLockup = async (T: StorageTestBase) => {
    T.d('starting invoice swap pay refuses to republish a lockup that does not match funding')
    const userId = `sub-mismatch-${randomBytes(8).toString('hex')}`
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)).to.equal(1)
    await T.storage.paymentStorage.UpdateInvoiceSwap(saved.swap_operation_id, { lockup_tx_hex: LOCKUP_B })
    const { swaps, broadcasts } = makeSwaps(T)
    let threw = false
    try {
        await swaps.PayInvoiceSwap(userId, saved.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    } catch (err: any) {
        threw = true
        T.expect(err.message).to.equal('lockup transaction does not match stored funding id')
    }
    T.expect(threw).to.equal(true)
    T.expect(broadcasts).to.deep.equal([])
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('a substituted lockup hex was not broadcast on retry')
}

const testResumeDoesNotBroadcastMismatchedPersistedLockup = async (T: StorageTestBase) => {
    T.d('starting resume refuses to republish a lockup that does not match funding')
    const saved = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(ADMIN_SWAP_OWNER_ID, {
        payment_hash: randomBytes(32).toString('hex'),
    }))
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(saved.swap_operation_id, TX_A, 200, LOCKUP_A)).to.equal(1)
    await T.storage.paymentStorage.UpdateInvoiceSwap(saved.swap_operation_id, { lockup_tx_hex: LOCKUP_B })
    await deleteOtherUnfinished(T, saved.swap_operation_id)
    const { swaps, swapper, broadcasts } = makeSwaps(T)
    let waitingTxDone: Promise<void> = Promise.resolve()
    swapper.SubscribeToInvoiceSwap = (_data, _done, waitingTx) => {
        waitingTxDone = Promise.resolve().then(() => waitingTx())
        return () => { }
    }
    await swaps.ResumeInvoiceSwaps()
    await waitingTxDone
    T.expect(broadcasts).to.deep.equal([])
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', TX_A)).to.equal(false)
    T.expect(!!await T.storage.metricsStorage.GetRootOperation('chain_payment', TX_B)).to.equal(false)
    swaps.Stop()
    await T.storage.paymentStorage.DeleteInvoiceSwap(saved.swap_operation_id)
    T.d('resume logged the mismatch and did not broadcast the substituted hex')
}

const EXPIRED_BOLT11 = 'lnbc10n1pj48ugqpp54w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4sdq0v3jhxapdw3jhxaqnp4qvdcf32k0vfxgsyet5ldt246q4jaw8scx3sysx0lnstlt6w4m5rc72x6m7sqprhr5nu3977q5yuj78g7jckdq7f59xl49c4p9pupm8tmz6ddhexanqsj4qywvxqmmff4wnjwyqlxjd7y7fnrf55y0ygcwf7sqts06ap'

const testExpiredInvoiceQuoteIsRejectedAndPruned = async (T: StorageTestBase) => {
    T.d('starting expired submarine quotes are rejected on pay and pruned on list while funded swaps survive')
    const userId = `sub-expired-${randomBytes(8).toString('hex')}`
    const expiredInvoiceQuote = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        invoice: EXPIRED_BOLT11,
        timeout_block_height: 5 + 500,
    }))
    const tooCloseTimeoutQuote = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS - 1,
    }))
    const liveQuote = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS,
    }))
    const fundedSwap = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        invoice: EXPIRED_BOLT11,
        timeout_block_height: 1,
    }))
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(fundedSwap.swap_operation_id, TX_A, 200, LOCKUP_A)).to.equal(1)

    const { swaps } = makeSwaps(T)
    let payCalled = false
    let threw = false
    try {
        await swaps.PayInvoiceSwap(userId, expiredInvoiceQuote.swap_operation_id, undefined, async () => {
            payCalled = true
            return { txId: TX_B }
        })
    } catch (err: any) {
        threw = true
        T.expect(err.message).to.include('expired')
    }
    T.expect(threw).to.equal(true)
    T.expect(payCalled).to.equal(false)

    const listed = await swaps.ListInvoiceSwaps(userId)
    T.expect(listed.swaps.map(s => s.quote.swap_operation_id).sort()).to.deep.equal(
        [fundedSwap.swap_operation_id, liveQuote.swap_operation_id].sort()
    )
    T.expect(await T.storage.paymentStorage.GetInvoiceSwap(expiredInvoiceQuote.swap_operation_id, userId)).to.equal(null)
    T.expect(await T.storage.paymentStorage.GetInvoiceSwap(tooCloseTimeoutQuote.swap_operation_id, userId)).to.equal(null)
    await T.storage.paymentStorage.DeleteInvoiceSwap(liveQuote.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(fundedSwap.swap_operation_id)
    T.d('expired unpaid submarine quotes were rejected and deleted; live quote and funded swap remained')
}

const testExpiredAbandonedLockReclaimedWhileActivePreserved = async (T: StorageTestBase) => {
    T.d('starting abandoned lock on expired quote is reclaimed while active funding is preserved')
    const userId = `sub-lock-reclaim-${randomBytes(8).toString('hex')}`
    const sharedHash = randomBytes(32).toString('hex')
    const expiredQuote = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: sharedHash,
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS - 1,
    }))
    const freshSibling = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: sharedHash,
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS + 50,
    }))
    await T.storage.paymentStorage.ReserveInvoiceSwapFunding(expiredQuote.swap_operation_id, sharedHash)

    // While active in-process, cleanup preserves the row and its lock
    const { swaps } = makeSwaps(T)
    swaps.waitingSwaps[expiredQuote.swap_operation_id] = true
    const duringActive = await swaps.ListInvoiceSwaps(userId)
    T.expect(duringActive.swaps.map(s => s.quote.swap_operation_id)).to.deep.equal([expiredQuote.swap_operation_id])

    // Once no longer active (abandoned after crash), cleanup reclaims lock + row so sibling is visible and reservable
    delete swaps.waitingSwaps[expiredQuote.swap_operation_id]
    const afterReclaim = await swaps.ListInvoiceSwaps(userId)
    T.expect(afterReclaim.swaps.map(s => s.quote.swap_operation_id)).to.deep.equal([freshSibling.swap_operation_id])
    await T.storage.paymentStorage.ReserveInvoiceSwapFunding(freshSibling.swap_operation_id, sharedHash)
    await T.storage.paymentStorage.DeleteInvoiceSwap(freshSibling.swap_operation_id)
    T.d('abandoned lock was reclaimed atomically and sibling quote became reservable')
}

const testRetryRejectsDifferentUtxoSelectionButAllowsMatchingOrOmitted = async (T: StorageTestBase) => {
    T.d('starting retry rejects differing coin selection while allowing matching or omitted selection')
    const userId = `sub-retry-utxo-${randomBytes(8).toString('hex')}`
    const row = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId))
    await T.storage.paymentStorage.SetInvoiceSwapTxId(row.swap_operation_id, TX_A, 1_000, LOCKUP_A)

    const savedOutpoint = `${'00'.repeat(31)}aa:0`
    const differentOutpoint = `${'00'.repeat(31)}bb:0`
    const { swaps, broadcasts } = makeSwaps(T)

    let threw = false
    try {
        await swaps.PayInvoiceSwap(
            userId,
            row.swap_operation_id,
            undefined,
            async () => ({ txId: TX_B }),
            'user',
            [differentOutpoint],
        )
    } catch (err: any) {
        threw = true
        T.expect(err.message).to.include('different UTXOs')
    }
    T.expect(threw).to.equal(true)
    T.expect(broadcasts.length).to.equal(0)

    const matchedTxId = await swaps.PayInvoiceSwap(
        userId,
        row.swap_operation_id,
        undefined,
        async () => ({ txId: TX_B }),
        'user',
        [savedOutpoint.toUpperCase()],
    )
    T.expect(matchedTxId).to.equal(TX_A)
    T.expect(broadcasts).to.deep.equal([LOCKUP_A])

    // Re-test recovery when utxo_selection is omitted (reset in-memory waiting guard via fresh Swaps)
    const { swaps: swaps2, broadcasts: broadcasts2 } = makeSwaps(T)
    const omittedTxId = await swaps2.PayInvoiceSwap(
        userId,
        row.swap_operation_id,
        undefined,
        async () => ({ txId: TX_B }),
        'user',
        undefined,
    )
    T.expect(omittedTxId).to.equal(TX_A)
    T.expect(broadcasts2).to.deep.equal([LOCKUP_A])

    await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    T.d('retry rejected differing UTXO selection and republished on matching or omitted selection')
}

const testFreshnessRecheckAndPendingRefundListing = async (T: StorageTestBase) => {
    T.d('starting freshness recheck and pending swap refund listing')
    const userId = `sub-fresh-ref-${randomBytes(8).toString('hex')}`
    const tooClose = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS - 1,
    }))
    const live = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5 + MIN_SUBMARINE_TIMEOUT_BLOCKS + 50,
    }))
    const pendingRefunded = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5,
    }))
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(pendingRefunded.swap_operation_id, TX_A, 1_000, LOCKUP_A)).to.equal(1)
    await T.storage.paymentStorage.UpdateRefundInvoiceSwap(pendingRefunded.swap_operation_id, DEST, TX_B, LOCKUP_B)

    const { swaps } = makeSwaps(T)
    await swaps.VerifyUnfundedInvoiceSwapFreshness(userId, live.swap_operation_id)
    let threw = false
    try {
        await swaps.VerifyUnfundedInvoiceSwapFreshness(userId, tooClose.swap_operation_id)
    } catch (err: any) {
        threw = true
        T.expect(err.message).to.include('expired while waiting to fund')
    }
    T.expect(threw).to.equal(true)

    // VerifyInvoiceSwapFreshnessForFirstBroadcast still rejects even after tx_id was saved pre-broadcast
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(tooClose.swap_operation_id, TX_A, 1_000, LOCKUP_A, undefined, { broadcastAttempted: false })).to.equal(1)
    let threwAfterSave = false
    try {
        await swaps.VerifyInvoiceSwapFreshnessForFirstBroadcast(userId, tooClose.swap_operation_id)
    } catch (err: any) {
        threwAfterSave = true
        T.expect(err.message).to.include('expired while waiting to fund')
    }
    T.expect(threwAfterSave).to.equal(true)
    const cleared = await T.storage.paymentStorage.ClearUnbroadcastInvoiceSwapFunding(tooClose.swap_operation_id, TX_A)
    T.expect(cleared).to.equal(1)
    const reloaded = await T.storage.paymentStorage.GetInvoiceSwap(tooClose.swap_operation_id, userId)
    T.expect(reloaded?.tx_id).to.equal('')
    T.expect(reloaded?.lockup_tx_hex).to.equal('')

    const listed = await swaps.ListInvoiceSwaps(userId)
    const found = listed.swaps.find(s => s.quote.swap_operation_id === pendingRefunded.swap_operation_id)
    T.expect(found?.refund_tx_id).to.equal(TX_B)
    T.expect(found?.refund_address).to.equal(DEST)
    T.expect(found?.refund_at_unix).to.be.greaterThan(0)
    // Without GetTx or when lookup fails, refund_confirmations is omitted (unavailable, NOT 0)
    T.expect(found?.refund_confirmations).to.equal(undefined)

    // Completed failed swap with a confirmed refund tx vs explicit 0-conf vs lookup error vs shared timeout
    const completedRefunded = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5,
    }))
    const unconfirmedRefund = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: 5,
    }))
    const slowRefundTx = 'cc'.repeat(32)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(completedRefunded.swap_operation_id, TX_A, 1_000, LOCKUP_A)).to.equal(1)
    await T.storage.paymentStorage.FailInvoiceSwap(completedRefunded.swap_operation_id, 'invoice.failedToPay')
    await T.storage.paymentStorage.UpdateRefundInvoiceSwap(completedRefunded.swap_operation_id, DEST, TX_B, LOCKUP_B)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(unconfirmedRefund.swap_operation_id, TX_A, 1_000, LOCKUP_A)).to.equal(1)
    await T.storage.paymentStorage.UpdateRefundInvoiceSwap(unconfirmedRefund.swap_operation_id, DEST, slowRefundTx, LOCKUP_B)

    // Explicit 0 confs vs confirmed confs
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: 5 }),
        GetTx: async (txid: string) => {
            if (txid === TX_B) return { txHash: TX_B, numConfirmations: 12 }
            if (txid === slowRefundTx) return { txHash: slowRefundTx, numConfirmations: 0 }
            throw new Error('not found')
        },
    } as any)
    const listedWithConfs = await swaps.ListInvoiceSwaps(userId)
    const pendingWithConfs = listedWithConfs.swaps.find(s => s.quote.swap_operation_id === pendingRefunded.swap_operation_id)
    const completedWithConfs = listedWithConfs.swaps.find(s => s.quote.swap_operation_id === completedRefunded.swap_operation_id)
    const zeroConfFound = listedWithConfs.swaps.find(s => s.quote.swap_operation_id === unconfirmedRefund.swap_operation_id)
    T.expect(pendingWithConfs?.refund_confirmations).to.equal(12)
    T.expect(completedWithConfs?.refund_confirmations).to.equal(12)
    T.expect(zeroConfFound?.refund_confirmations).to.equal(0)

    // Shared gRPC deadline is passed to every GetTx call; a DEADLINE_EXCEEDED omits confirmations without failing the list
    swaps.refundConfirmationsLookupTimeoutMs = 2_500
    const seenDeadlines: number[] = []
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: 5 }),
        GetTx: async (txid: string, deadlineUnixMs?: number) => {
            if (deadlineUnixMs !== undefined) seenDeadlines.push(deadlineUnixMs)
            if (txid === TX_B) return { txHash: TX_B, numConfirmations: 12 }
            throw new Error('DEADLINE_EXCEEDED: deadline exceeded')
        },
    } as any)
    const beforeCall = Date.now()
    const listedWithDeadline = await swaps.ListInvoiceSwaps(userId)
    T.expect(seenDeadlines.length).to.equal(2)
    T.expect(seenDeadlines[0]).to.equal(seenDeadlines[1])
    T.expect(seenDeadlines[0]).to.be.at.least(beforeCall + 2_400)
    T.expect(seenDeadlines[0]).to.be.at.most(beforeCall + 3_500)
    T.expect(listedWithDeadline.swaps.find(s => s.quote.swap_operation_id === completedRefunded.swap_operation_id)?.refund_confirmations).to.equal(12)
    T.expect(listedWithDeadline.swaps.find(s => s.quote.swap_operation_id === unconfirmedRefund.swap_operation_id)?.refund_confirmations).to.equal(undefined)

    await T.storage.paymentStorage.DeleteInvoiceSwap(live.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(pendingRefunded.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(completedRefunded.swap_operation_id)
    await T.storage.paymentStorage.DeleteInvoiceSwap(unconfirmedRefund.swap_operation_id)
    T.d('freshness recheck rejected too-close quote and ListInvoiceSwaps preserved pending refund metadata and bounded confirmation lookups')
}

const testStagedUnbroadcastSwapDoesNotBroadcastAfterExpiryOnResumeOrRetry = async (T: StorageTestBase) => {
    T.d('starting staged unbroadcast swap refuses to broadcast after expiry on resume, retry, or restore')
    const userId = `sub-staged-exp-${randomBytes(8).toString('hex')}`
    const tipHeight = 920_000
    const row = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS - 1, // 143 blocks left
    }))
    await deleteOtherUnfinished(T, row.swap_operation_id)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(
        row.swap_operation_id,
        TX_A,
        200,
        LOCKUP_A,
        undefined,
        { broadcastAttempted: false },
    )).to.equal(1)

    // Verify backup TLV round-trip AND RestoreInvoiceSwaps preserve lockup_broadcast_attempted=false
    const staged = await T.storage.paymentStorage.GetInvoiceSwap(row.swap_operation_id, userId)
    T.expect(staged?.lockup_broadcast_attempted).to.equal(false)
    const decoded = decodeInvoiceSwapRow(encodeInvoiceSwapRow(mapInvoiceSwapBackupRow(staged!)))
    T.expect(decoded.lockup_broadcast_attempted).to.equal(false)
    await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    await T.storage.StartTransaction(async (restoreTx) => {
        await T.storage.paymentStorage.RestoreInvoiceSwaps([decoded], restoreTx)
    }, 'restore staged invoice swap')
    const restored = await T.storage.paymentStorage.GetInvoiceSwap(row.swap_operation_id, userId)
    T.expect(restored?.lockup_broadcast_attempted).to.equal(false)

    // Fresh Swaps instance after restart/restore must NOT broadcast expired staged lockup
    const { swaps, broadcasts } = makeSwaps(T)
    swaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight }),
        BroadcastTransaction: async (txHex: string) => {
            broadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    await swaps.ResumeInvoiceSwaps()
    await new Promise(resolve => setTimeout(resolve, 25))
    T.expect(broadcasts).to.deep.equal([])
    const afterResume = await T.storage.paymentStorage.GetInvoiceSwap(row.swap_operation_id, userId)
    T.expect(afterResume?.lockup_broadcast_attempted).to.equal(false)
    T.expect(afterResume?.lockup_broadcast_accepted).to.equal(false)

    // ListInvoiceSwaps must NOT expose staged-only tx_id so Wallet2 does not render Paid - Pending
    const listedStaged = await swaps.ListInvoiceSwaps(userId)
    const stagedListed = listedStaged.swaps.find(s => s.quote.swap_operation_id === row.swap_operation_id)
    T.expect(stagedListed?.quote.tx_id).to.equal('')
    T.expect(stagedListed?.quote.paid_at_unix).to.equal(0)

    // Explicit retry via PayInvoiceSwap must also reject without broadcasting
    let retryErr = ''
    try {
        await swaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    } catch (err: any) {
        retryErr = err.message || String(err)
    }
    T.expect(retryErr).to.include('expired while waiting to fund')
    T.expect(broadcasts).to.deep.equal([])

    // Failed backup flush during resume of a live staged swap must keep lockup_broadcast_attempted=false
    const liveRow = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS,
    }))
    await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(
        liveRow.swap_operation_id,
        TX_A,
        200,
        LOCKUP_A,
        undefined,
        { broadcastAttempted: false },
    )).to.equal(1)
    const { swaps: flushSwaps, broadcasts: flushBroadcasts } = makeSwaps(T)
    flushSwaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight }),
        BroadcastTransaction: async (txHex: string) => {
            flushBroadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    flushSwaps.SetBackupManager({
        notifyBackupTable: async () => { },
        flushTablesNow: async () => { throw new Error('backup dest down') },
    } as any)
    await flushSwaps.ResumeInvoiceSwaps()
    await new Promise(resolve => setTimeout(resolve, 25))
    T.expect(flushBroadcasts).to.deep.equal([])
    const afterFailedFlush = await T.storage.paymentStorage.GetInvoiceSwap(liveRow.swap_operation_id, userId)
    T.expect(afterFailedFlush?.lockup_broadcast_attempted).to.equal(false)

    await T.storage.paymentStorage.DeleteInvoiceSwap(liveRow.swap_operation_id)
    T.d('staged unbroadcast swap did not broadcast after expiry on resume, retry, or restore, and failed flush kept staged state')
}

const testClockAdvanceDuringTipLookupIsRejectedBeforeBroadcast = async (T: StorageTestBase) => {
    T.d('starting BOLT11 expiry checked after tip lookup rejects invoice expiring during LND RPC')
    const userId = `sub-clock-race-${randomBytes(8).toString('hex')}`
    const row = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        invoice: 'lnbc10n1pj48ugqpp54w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4sdq0v3jhxapdw3jhxaqnp4qvdcf32k0vfxgsyet5ldt246q4jaw8scx3sysx0lnstlt6w4m5rc72x6m7sqprhr5nu3977q5yuj78g7jckdq7f59xl49c4p9pupm8tmz6ddhexanqsj4qywvxqmmff4wnjwyqlxjd7y7fnrf55y0ygcwf7sqts06ap',
        timeout_block_height: 920_500,
    }))
    const { swaps } = makeSwaps(T)
    const realNow = Date.now
    let fakeNowMs = 1_700_000_000_000 // before invoice timestamp (not yet expired)
    Date.now = () => fakeNowMs
    swaps.SetLnd({
        GetInfo: async () => {
            // Advance clock past invoice expiry DURING the LND GetInfo RPC.
            fakeNowMs = 1_900_000_000_000
            return { syncedToChain: true, blockHeight: 920_000 }
        },
    } as any)
    try {
        let errMsg = ''
        try {
            await swaps.VerifyInvoiceSwapFreshnessForFirstBroadcast(userId, row.swap_operation_id)
        } catch (err: any) {
            errMsg = err.message || String(err)
        }
        T.expect(errMsg).to.equal('swap quote invoice has expired; request a new quote')
    } finally {
        Date.now = realNow
        await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    }
    T.d('BOLT11 expiry advancing during GetInfo was rejected before broadcast')
}

const testDefinitiveRejectionRequiresFreshQuoteOnRestartAndHidesTxId = async (T: StorageTestBase) => {
    T.d('starting definitive LND rejection still requires fresh quote on restart and hides unbroadcast txid')
    const userId = `sub-def-rej-${randomBytes(8).toString('hex')}`
    const tip = { height: 920_000 }
    const row = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: tip.height + MIN_SUBMARINE_TIMEOUT_BLOCKS, // fresh at 920_000, expired at 920_001
    }))
    await deleteOtherUnfinished(T, row.swap_operation_id)
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(
        row.swap_operation_id,
        TX_A,
        200,
        LOCKUP_A,
        undefined,
        { broadcastAttempted: false },
    )).to.equal(1)

    // First submission hits a definitive LND rejection (PublishRejectedError)
    const { swaps: firstSwaps } = makeSwaps(T)
    firstSwaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tip.height }),
        BroadcastTransaction: async () => {
            throw new PublishRejectedError('min relay fee not met')
        },
    } as any)
    let firstErr = ''
    try {
        await firstSwaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    } catch (err: any) {
        firstErr = err.message || String(err)
    }
    T.expect(firstErr).to.equal('min relay fee not met')

    const afterReject = await T.storage.paymentStorage.GetInvoiceSwap(row.swap_operation_id, userId)
    T.expect(afterReject?.lockup_broadcast_attempted).to.equal(false)
    T.expect(afterReject?.lockup_broadcast_accepted).to.equal(false)

    // Advance chain so only 143 blocks remain, then restart with a fresh Swaps instance
    tip.height = 920_001
    const { swaps: restartedSwaps, broadcasts } = makeSwaps(T)
    restartedSwaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tip.height }),
        BroadcastTransaction: async (txHex: string) => {
            broadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    await restartedSwaps.ResumeInvoiceSwaps()
    await new Promise(resolve => setTimeout(resolve, 25))
    T.expect(broadcasts).to.deep.equal([])

    let retryErr = ''
    try {
        await restartedSwaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    } catch (err: any) {
        retryErr = err.message || String(err)
    }
    T.expect(retryErr).to.include('expired while waiting to fund')
    T.expect(broadcasts).to.deep.equal([])

    // ListInvoiceSwaps must NOT display the rejected unbroadcast tx_id as paid
    const listed = await restartedSwaps.ListInvoiceSwaps(userId)
    const found = listed.swaps.find(s => s.quote.swap_operation_id === row.swap_operation_id)
    T.expect(found?.quote.tx_id).to.equal('')
    T.expect(found?.quote.paid_at_unix).to.equal(0)

    await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    T.d('definitive rejection cleared attempted state, refused expired restart/retry, and hid unbroadcast txid')
}

const testAmbiguousRpcFailureReconcilesWithLndBeforeRetry = async (T: StorageTestBase) => {
    T.d('starting ambiguous RPC failure reconciles with LND before retry or restart')
    const userId = `sub-ambig-${randomBytes(8).toString('hex')}`
    const tipHeight = 920_000
    const row = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS - 1, // 143 blocks left
    }))
    await deleteOtherUnfinished(T, row.swap_operation_id)
    // Simulate crash or ambiguous transport failure after marking broadcast_attempted=true, before acceptance
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(
        row.swap_operation_id,
        TX_A,
        200,
        LOCKUP_A,
        undefined,
        { broadcastAttempted: true, broadcastAccepted: false },
    )).to.equal(1)

    // 1. If GetTx fails with a transport or unrelated UNKNOWN error, Pub must NOT broadcast blindly
    for (const lndErr of ['UNAVAILABLE: lnd restarting', 'UNKNOWN: wallet locked']) {
        const { swaps: errSwaps, broadcasts: errBroadcasts } = makeSwaps(T)
        errSwaps.SetLnd({
            GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight - 10 }), // even if fresh!
            GetTx: async () => { throw new Error(lndErr) },
            BroadcastTransaction: async (txHex: string) => {
                errBroadcasts.push(txHex)
                return { txId: Transaction.fromHex(txHex).getId() }
            },
        } as any)
        let reconcileErr = ''
        try {
            await errSwaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
        } catch (err: any) {
            reconcileErr = err.message || String(err)
        }
        T.expect(reconcileErr).to.include('failed to reconcile attempted swap lockup with LND')
        T.expect(errBroadcasts).to.deep.equal([])
    }

    // 2. If GetTx reports LND's missing-tx response or 0-conf while quote is expired (143 blocks left), refuse broadcast and hide txid
    for (const mode of ['lnd_cannot_find', 'not_found', 'zero_conf'] as const) {
        const { swaps: unconfSwaps, broadcasts: unconfBroadcasts } = makeSwaps(T)
        unconfSwaps.SetLnd({
            GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight }),
            GetTx: async () => {
                if (mode === 'lnd_cannot_find') throw new Error(`UNKNOWN: can not find transaction: txid ${TX_A}`)
                if (mode === 'not_found') throw new Error('unable to locate transaction')
                return { txHash: TX_A, numConfirmations: 0 }
            },
            BroadcastTransaction: async (txHex: string) => {
                unconfBroadcasts.push(txHex)
                return { txId: Transaction.fromHex(txHex).getId() }
            },
        } as any)
        await unconfSwaps.ResumeInvoiceSwaps()
        await new Promise(resolve => setTimeout(resolve, 25))
        T.expect(unconfBroadcasts).to.deep.equal([])

        let expErr = ''
        try {
            await unconfSwaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
        } catch (err: any) {
            expErr = err.message || String(err)
        }
        T.expect(expErr).to.include('expired while waiting to fund')
        T.expect(unconfBroadcasts).to.deep.equal([])

        const listed = await unconfSwaps.ListInvoiceSwaps(userId)
        const found = listed.swaps.find(s => s.quote.swap_operation_id === row.swap_operation_id)
        T.expect(found?.quote.tx_id).to.equal('')
        T.expect(found?.quote.paid_at_unix).to.equal(0)
    }

    // 2b. If GetTx reports LND's missing-tx response while quote is STILL FRESH, allow retry of the saved lockup
    const freshRow = await T.storage.paymentStorage.AddInvoiceSwap(invoiceSwap(userId, {
        payment_hash: randomBytes(32).toString('hex'),
        timeout_block_height: tipHeight + MIN_SUBMARINE_TIMEOUT_BLOCKS, // 144 blocks left (fresh)
    }))
    T.expect(await T.storage.paymentStorage.SetInvoiceSwapTxId(
        freshRow.swap_operation_id,
        TX_A,
        200,
        LOCKUP_A,
        undefined,
        { broadcastAttempted: true, broadcastAccepted: false },
    )).to.equal(1)
    const { swaps: freshRetrySwaps, broadcasts: freshRetryBroadcasts } = makeSwaps(T)
    freshRetrySwaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight }),
        GetTx: async () => { throw new Error(`UNKNOWN: can not find transaction: txid ${TX_A}`) },
        BroadcastTransaction: async (txHex: string) => {
            freshRetryBroadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    const retriedFreshTxId = await freshRetrySwaps.PayInvoiceSwap(userId, freshRow.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    T.expect(retriedFreshTxId).to.equal(TX_A)
    T.expect(freshRetryBroadcasts).to.deep.equal([LOCKUP_A])
    const afterFreshRetry = await T.storage.paymentStorage.GetInvoiceSwap(freshRow.swap_operation_id, userId)
    T.expect(afterFreshRetry?.lockup_broadcast_accepted).to.equal(true)
    await T.storage.paymentStorage.DeleteInvoiceSwap(freshRow.swap_operation_id)

    // 3. If GetTx shows the tx confirmed on chain, promote lockup_broadcast_accepted=true, expose tx_id, and recover cleanly
    const { swaps: confSwaps, broadcasts: confBroadcasts } = makeSwaps(T)
    confSwaps.SetLnd({
        GetInfo: async () => ({ syncedToChain: true, blockHeight: tipHeight }),
        GetTx: async () => ({ txHash: TX_A, numConfirmations: 1 }),
        BroadcastTransaction: async (txHex: string) => {
            confBroadcasts.push(txHex)
            return { txId: Transaction.fromHex(txHex).getId() }
        },
    } as any)
    const recoveredTxId = await confSwaps.PayInvoiceSwap(userId, row.swap_operation_id, undefined, async () => ({ txId: TX_B }))
    T.expect(recoveredTxId).to.equal(TX_A)
    const promoted = await T.storage.paymentStorage.GetInvoiceSwap(row.swap_operation_id, userId)
    T.expect(promoted?.lockup_broadcast_accepted).to.equal(true)
    const listedConfirmed = await confSwaps.ListInvoiceSwaps(userId)
    const confirmedFound = listedConfirmed.swaps.find(s => s.quote.swap_operation_id === row.swap_operation_id)
    T.expect(confirmedFound?.quote.tx_id).to.equal(TX_A)

    await T.storage.paymentStorage.DeleteInvoiceSwap(row.swap_operation_id)
    T.d('ambiguous RPC failure reconciled with LND before retry, refused expired unconfirmed broadcast, and promoted confirmed lockup')
}

const testGetTxEnforcesGrpcDeadline = async (T: StorageTestBase) => {
    T.d('starting LND.GetTx enforces absolute gRPC deadline via GrpcTransport timeout option')
    const server = new grpc.Server()
    const pendingTimers: ReturnType<typeof setTimeout>[] = []
    server.addService({
        GetTransaction: {
            path: '/walletrpc.WalletKit/GetTransaction',
            requestStream: false,
            responseStream: false,
            requestSerialize: (req: GetTransactionRequest) => Buffer.from(GetTransactionRequest.toBinary(req)),
            requestDeserialize: (buf: Buffer) => GetTransactionRequest.fromBinary(buf),
            responseSerialize: (res: LndTransaction) => Buffer.from(LndTransaction.toBinary(res)),
            responseDeserialize: (buf: Buffer) => LndTransaction.fromBinary(buf),
        },
    } as any, {
        GetTransaction: (call: grpc.ServerUnaryCall<GetTransactionRequest, LndTransaction>, cb: grpc.sendUnaryData<LndTransaction>) => {
            const txid = call.request.txid
            const reply = () => cb(null, LndTransaction.create({ txHash: txid, numConfirmations: 7 }))
            if (txid === TX_A) {
                reply()
                return
            }
            const t = setTimeout(reply, 350)
            t.unref?.()
            pendingTimers.push(t)
        },
    })
    const port = await new Promise<number>((resolve, reject) => {
        server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
            if (err) reject(err)
            else resolve(boundPort)
        })
    })
    const transport = new GrpcTransport({
        host: `127.0.0.1:${port}`,
        channelCredentials: grpc.credentials.createInsecure(),
    })
    const fakeLnd = Object.create(LND.prototype) as LND
    fakeLnd.walletKit = new WalletKitClient(transport)
    try {
        const fast = await fakeLnd.GetTx(TX_A, Date.now() + 2_000)
        T.expect(fast.txHash).to.equal(TX_A)
        T.expect(fast.numConfirmations).to.equal(7)

        const startedAt = Date.now()
        let errCode = ''
        try {
            await fakeLnd.GetTx(TX_B, Date.now() + 60)
        } catch (err: any) {
            errCode = String(err?.code || err?.message || err)
        }
        const elapsedMs = Date.now() - startedAt
        T.expect(errCode).to.include('DEADLINE_EXCEEDED')
        T.expect(elapsedMs).to.be.lessThan(250)
    } finally {
        for (const t of pendingTimers) clearTimeout(t)
        transport.close()
        server.forceShutdown()
    }
    T.d('LND.GetTx enforced real gRPC DEADLINE_EXCEEDED against delayed WalletKit server')
}
