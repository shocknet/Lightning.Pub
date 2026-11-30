import path from 'path'
import fs, { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import EventsLogManager, { LoggedEvent } from '../services/storage/eventsLog.js'
import { eventLogCutIndex, lndFetchCoversLogStart } from '../services/main/sanityChecker.js'
import { StorageTestBase } from './testBase.js'

export const ignore = false
export const dev = false
export const requires = 'storage' as const

const invoiceA = 'lnbc1truncatea'
const invoiceB = 'lnbc1truncateb'
const invoiceC = 'lnbc1truncatec'
const invoicePending = 'lnbc1truncatepending'

const ev = (partial: Partial<LoggedEvent> & Pick<LoggedEvent, 'type' | 'data'>): LoggedEvent => ({
    timestampMs: partial.timestampMs ?? 1,
    userId: partial.userId ?? 'u1',
    appUserId: partial.appUserId ?? '',
    appId: partial.appId ?? '',
    balance: partial.balance ?? 100,
    type: partial.type,
    data: partial.data,
    amount: partial.amount ?? 1,
})

export default async (T: StorageTestBase) => {
    testCutKeepsAllWhenUnderMax(T)
    testCutKeepsAllWhenUnlimited(T)
    testCutDropsSettledPrefix(T)
    testCutPullsBackForRefund(T)
    testCutPullsBackForPending(T)
    testCutStabilizesNestedRefunds(T)
    testLndFetchCoversLogStart(T)
    await testReplaceLogsThenAppend(T)
    await testReplaceLogsKeepsEventsLoggedAfterSnapshot(T)
}

const testCutKeepsAllWhenUnderMax = (T: StorageTestBase) => {
    T.d('starting testCutKeepsAllWhenUnderMax')
    const events = [
        ev({ type: 'balance_increment', data: 'fees', timestampMs: 1 }),
        ev({ type: 'balance_decrement', data: invoiceA, timestampMs: 2 }),
        ev({ type: 'balance_increment', data: invoiceB, timestampMs: 3 }),
    ]
    T.expect(eventLogCutIndex(events, 10, [])).to.equal(0)
    T.d('under-max cut is 0')
}

const testCutKeepsAllWhenUnlimited = (T: StorageTestBase) => {
    T.d('starting testCutKeepsAllWhenUnlimited')
    const many = Array.from({ length: 50 }, (_, i) =>
        ev({ type: 'new_invoice', data: `lnbc1row${i}`, timestampMs: i + 1, amount: 0 })
    )
    T.expect(eventLogCutIndex(many, 0, [])).to.equal(0)
    T.d('unlimited (0) cut is 0')
}

const testCutDropsSettledPrefix = (T: StorageTestBase) => {
    T.d('starting testCutDropsSettledPrefix')
    const events = [
        ev({ type: 'balance_decrement', data: invoiceA, timestampMs: 1 }),
        ev({ type: 'new_invoice', data: invoiceA, timestampMs: 2, amount: 0 }),
        ev({ type: 'balance_increment', data: invoiceB, timestampMs: 3 }),
        ev({ type: 'balance_decrement', data: invoiceC, timestampMs: 4 }),
        ev({ type: 'new_invoice', data: invoiceC, timestampMs: 5, amount: 0 }),
    ]
    // max 3 -> naive cut at index 2; settled A in prefix is dropped
    T.expect(eventLogCutIndex(events, 3, [])).to.equal(2)
    T.d('settled prefix dropped at naive cut')
}

const testCutPullsBackForRefund = (T: StorageTestBase) => {
    T.d('starting testCutPullsBackForRefund')
    const events = [
        ev({ type: 'balance_decrement', data: invoiceA, timestampMs: 1, amount: 50 }),
        ev({ type: 'new_invoice', data: 'lnbc1other1', timestampMs: 2, amount: 0 }),
        ev({ type: 'new_invoice', data: 'lnbc1other2', timestampMs: 3, amount: 0 }),
        ev({ type: 'balance_increment', data: `payment_refund:${invoiceA}`, timestampMs: 4, amount: 50 }),
        ev({ type: 'new_invoice', data: 'lnbc1other3', timestampMs: 5, amount: 0 }),
    ]
    // max 2 -> naive cut at 3 (refund at 3). Must pull cut back to decrement at 0.
    T.expect(eventLogCutIndex(events, 2, [])).to.equal(0)
    T.d('refund pulls cut back to matching decrement')
}

const testCutPullsBackForPending = (T: StorageTestBase) => {
    T.d('starting testCutPullsBackForPending')
    const events = [
        ev({ type: 'balance_decrement', data: invoicePending, timestampMs: 1, amount: 40 }),
        ev({ type: 'new_invoice', data: 'lnbc1other1', timestampMs: 2, amount: 0 }),
        ev({ type: 'new_invoice', data: 'lnbc1other2', timestampMs: 3, amount: 0 }),
        ev({ type: 'new_invoice', data: 'lnbc1other3', timestampMs: 4, amount: 0 }),
        ev({ type: 'new_invoice', data: 'lnbc1other4', timestampMs: 5, amount: 0 }),
    ]
    // max 2 -> naive cut at 3; pending decrement at 0 pulls cut to 0
    T.expect(eventLogCutIndex(events, 2, [invoicePending])).to.equal(0)
    // without pending list, settled-style drop is fine
    T.expect(eventLogCutIndex(events, 2, [])).to.equal(3)
    T.d('pending invoice pulls cut back; settled drop without pending list')
}

const testCutStabilizesNestedRefunds = (T: StorageTestBase) => {
    T.d('starting testCutStabilizesNestedRefunds')
    const events = [
        ev({ type: 'balance_decrement', data: invoiceA, timestampMs: 1, amount: 10 }),
        ev({ type: 'new_invoice', data: 'lnbc1pad1', timestampMs: 2, amount: 0 }),
        ev({ type: 'balance_decrement', data: invoiceB, timestampMs: 3, amount: 20 }),
        ev({ type: 'balance_increment', data: `payment_refund:${invoiceA}`, timestampMs: 4, amount: 10 }),
        ev({ type: 'new_invoice', data: 'lnbc1pad2', timestampMs: 5, amount: 0 }),
        ev({ type: 'balance_increment', data: `routing_fee_refund:${invoiceB}`, timestampMs: 6, amount: 1 }),
        ev({ type: 'new_invoice', data: 'lnbc1pad3', timestampMs: 7, amount: 0 }),
    ]
    // max 2 -> naive cut at 5 (routing_fee_refund for B). Pull to B's decrement (2),
    // which includes A's refund, which then pulls to A's decrement (0).
    T.expect(eventLogCutIndex(events, 2, [])).to.equal(0)
    T.d('nested refunds stabilize cut to earliest needed decrement')
}

const testLndFetchCoversLogStart = (T: StorageTestBase) => {
    T.d('starting testLndFetchCoversLogStart')
    const lndOldestMs = 1_700_000_000_000
    T.expect(lndFetchCoversLogStart(lndOldestMs + 1, lndOldestMs)).to.equal(true)
    T.expect(lndFetchCoversLogStart(lndOldestMs, lndOldestMs)).to.equal(true)
    T.expect(lndFetchCoversLogStart(lndOldestMs - 1, lndOldestMs)).to.equal(false)
    T.expect(lndFetchCoversLogStart(undefined, lndOldestMs)).to.equal(false)
    T.expect(lndFetchCoversLogStart(lndOldestMs, undefined)).to.equal(false)
    T.expect(lndFetchCoversLogStart(lndOldestMs, 0)).to.equal(false)
    T.d('LND window covers log start only when the first kept event is at/after LND oldest')
}

const testReplaceLogsThenAppend = async (T: StorageTestBase) => {
    T.d('starting testReplaceLogsThenAppend')
    const dir = mkdtempSync(path.join(tmpdir(), 'pub-eventlog-'))
    const logPath = path.join(dir, 'eventLog.csv')
    try {
        const manager = new EventsLogManager(logPath)
        for (let i = 0; i < 5; i++) {
            manager.LogEvent({
                userId: 'u1',
                appUserId: '',
                appId: '',
                balance: 100 + i,
                type: 'new_invoice',
                data: `lnbc1seed${i}`,
                amount: 0,
            })
        }
        await manager.Flush()
        await manager.ReplaceLogs([
            ev({ type: 'new_invoice', data: 'lnbc1kept0', timestampMs: 10, amount: 0 }),
            ev({ type: 'new_invoice', data: 'lnbc1kept1', timestampMs: 11, amount: 0 }),
            ev({ type: 'balance_decrement', data: invoiceA, timestampMs: 12, amount: 5 }),
        ])
        const afterReplace = await manager.GetAllLogs()
        T.expect(afterReplace.length).to.equal(3)
        T.expect(afterReplace.map(e => e.data)).to.deep.equal(['lnbc1kept0', 'lnbc1kept1', invoiceA])

        manager.LogEvent({
            userId: 'u1',
            appUserId: '',
            appId: '',
            balance: 95,
            type: 'balance_increment',
            data: `payment_refund:${invoiceA}`,
            amount: 5,
        })
        await manager.Flush()
        const afterAppend = await manager.GetAllLogs()
        T.expect(afterAppend.length).to.equal(4)
        T.expect(afterAppend[3].data).to.equal(`payment_refund:${invoiceA}`)
        T.expect(fs.existsSync(logPath)).to.equal(true)
        T.expect(fs.existsSync(logPath + '.tmp')).to.equal(false)
        T.d('ReplaceLogs rewrites suffix and later LogEvent appends to same file')
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

const testReplaceLogsKeepsEventsLoggedAfterSnapshot = async (T: StorageTestBase) => {
    T.d('starting testReplaceLogsKeepsEventsLoggedAfterSnapshot')
    const dir = mkdtempSync(path.join(tmpdir(), 'pub-eventlog-merge-'))
    const logPath = path.join(dir, 'eventLog.csv')
    try {
        const manager = new EventsLogManager(logPath)
        for (let i = 0; i < 5; i++) {
            manager.LogEvent({
                userId: 'u1',
                appUserId: '',
                appId: '',
                balance: i,
                type: 'new_invoice',
                data: `lnbc1snap${i}`,
                amount: 0,
            })
        }
        await manager.Flush()
        const snapshot = await manager.GetAllLogs()
        T.expect(snapshot.length).to.equal(5)

        manager.LogEvent({
            userId: 'u1',
            appUserId: '',
            appId: '',
            balance: 5,
            type: 'new_invoice',
            data: 'lnbc1duringcheck',
            amount: 0,
        })
        await manager.Flush()

        const kept = snapshot.slice(-2)
        await manager.ReplaceLogs(kept, snapshot.length)
        const after = await manager.GetAllLogs()
        T.expect(after.map(e => e.data)).to.deep.equal(['lnbc1snap3', 'lnbc1snap4', 'lnbc1duringcheck'])
        T.d('ReplaceLogs keeps events appended after the sanity-check snapshot')
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}
