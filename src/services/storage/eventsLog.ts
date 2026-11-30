import fs from 'fs'
import { parse, stringify } from 'csv'
import { getLogger } from '../helpers/logger.js'
//const eventLogPath = "logs/eventLogV3.csv"
type LoggedEventType = 'new_invoice' | 'new_address' | 'address_paid' | 'invoice_paid' | 'invoice_payment' | 'address_payment' | 'u2u_receiver' | 'u2u_sender' | 'balance_increment' | 'balance_decrement'
export type LoggedEvent = {
    timestampMs: number
    userId: string
    appUserId: string
    appId: string
    balance: number
    type: LoggedEventType
    data: string
    amount: number
}
type TimeEntry = {
    timestamp: number
    amount: number
    balance: number
    userId: string
}
const columns = ["timestampMs", "userId", "appUserId", "appId", "balance", "type", "data", "amount"]
type StringerWrite = (chunk: any, cb: (error: Error | null | undefined) => void) => boolean
const eventToRow = (e: LoggedEvent): (string | number)[] =>
    [e.timestampMs, e.userId, e.appUserId, e.appId, e.balance, e.type, e.data, e.amount]
export default class EventsLogManager {
    eventLogPath: string
    log = getLogger({ component: "EventsLogManager" })
    private stringerWrite: StringerWrite
    private appendStringer: { end: () => void } | null = null
    private appendOut: fs.WriteStream | null = null
    private writeQueue: Promise<void> = Promise.resolve()
    constructor(eventLogPath: string) {
        this.eventLogPath = eventLogPath
        this.openAppendStream(!fs.existsSync(eventLogPath))
    }

    private openAppendStream = (withHeader: boolean) => {
        const stringer = withHeader ? stringify({ header: true, columns }) : stringify({})
        const out = fs.createWriteStream(this.eventLogPath, { flags: 'a' })
        stringer.pipe(out)
        this.appendStringer = stringer
        this.appendOut = out
        this.stringerWrite = (chunk, cb) => stringer.write(chunk, cb)
    }

    private closeAppendStream = (): Promise<void> => {
        const stringer = this.appendStringer
        const out = this.appendOut
        this.appendStringer = null
        this.appendOut = null
        if (!stringer || !out) {
            return Promise.resolve()
        }
        return new Promise<void>((res, rej) => {
            if (out.writableFinished) {
                try { stringer.end() } catch { /* already closed */ }
                return res()
            }
            out.once('finish', () => res())
            out.once('error', rej)
            stringer.end()
        })
    }

    LogEvent = (e: Omit<LoggedEvent, 'timestampMs'>) => {
        //this.log(e.type, "->", e.userId, "->", e.appId, "->", e.appUserId, "->", e.balance, "->", e.data, "->", e.amount)
        const timestampMs = Date.now()
        void this.enqueueWrite(() => this.writeRow([timestampMs, e.userId, e.appUserId, e.appId, e.balance, e.type, e.data, e.amount]))
    }

    /** Wait until queued writes are on disk (closes and reopens the appender). */
    Flush = () => this.enqueueWrite(async () => {
        await this.closeAppendStream()
        this.openAppendStream(false)
    })

    GetAllLogs = async (path?: string): Promise<LoggedEvent[]> => {
        const logs = await this.Read(path)
        this.log("found", logs.length, "event logs")
        return logs
    }

    Read = async (path?: string): Promise<LoggedEvent[]> => {
        const filePath = path ? path : this.eventLogPath
        const exists = fs.existsSync(filePath)
        if (!exists) {
            return []
        }
        return new Promise<LoggedEvent[]>((res, rej) => {
            const result: LoggedEvent[] = []
            fs.createReadStream(filePath)
                .pipe(parse({ delimiter: ",", from_line: 2 }))
                .on('data', data => { result.push(this.parseEvent(data)) })
                .on('error', err => { rej(err) })
                .on('end', () => { res(result) })
        })
    }

    parseEvent = (args: string[]): LoggedEvent => {
        const [timestampMs, userId, appUserId, appId, balance, type, data, amount] = args
        return { timestampMs: +timestampMs, userId, appUserId, appId, balance: +balance, type: type as LoggedEventType, data, amount: +amount }
    }

    private enqueueWrite = (op: () => Promise<void>): Promise<void> => {
        const next = this.writeQueue.then(op, op)
        this.writeQueue = next.catch(() => { })
        return next
    }

    private writeRow = async (args: (string | number)[]) => {
        return new Promise<void>((res, rej) => {
            this.stringerWrite(args, err => {
                if (err) {
                    rej(err)
                } else { res() }
            })
        })
    }

    /**
     * Atomically replace the CSV with the given events (header + rows), then reopen append.
     * If `originalCount` is set, events appended after that snapshot (e.g. during the sanity
     * check) are preserved on the tail so they are not dropped by the rewrite.
     */
    ReplaceLogs = async (events: LoggedEvent[], originalCount?: number): Promise<void> => {
        await this.enqueueWrite(async () => {
            await this.closeAppendStream()
            let toWrite = events
            if (originalCount !== undefined) {
                const current = await this.Read()
                if (current.length > originalCount) {
                    toWrite = events.concat(current.slice(originalCount))
                }
            }
            const tmpPath = this.eventLogPath + '.tmp'
            try {
                await new Promise<void>((res, rej) => {
                    const stringer = stringify({ header: true, columns })
                    const out = fs.createWriteStream(tmpPath, { flags: 'w' })
                    stringer.pipe(out)
                    out.on('error', rej)
                    stringer.on('error', rej)
                    out.on('finish', () => res())
                    for (const e of toWrite) {
                        stringer.write(eventToRow(e))
                    }
                    stringer.end()
                })
                fs.renameSync(tmpPath, this.eventLogPath)
            } catch (err) {
                try { fs.unlinkSync(tmpPath) } catch { /* tmp may not exist */ }
                this.openAppendStream(false)
                throw err
            }
            this.openAppendStream(false)
            this.log("replaced event log with", toWrite.length, "entries")
        })
    }

    ignoredKeys = ['fees', "bc1qkafgye62h2zhzlwtrga6jytz2p7af4lg8fwqt6", "6eb1d279f95377b8514aad3b79ff1cddbe9f5d3b95653b55719850df9df63821", "b11585413bfa7bf65a5f1263e3100e53b4c9afe6b5d8c94c6b85017dfcbf3d49"]
    createTimeSeries = (events: LoggedEvent[]) => {
        const dataAppIds: Record<string, string> = {}
        const order: { timestamp: number, data: string, type: 'inc' | 'dec' }[] = []
        const incrementEntries: Record<string, TimeEntry> = {}
        const decrementEntries: Record<string, TimeEntry> = {}
        events.forEach(e => {
            if (this.ignoredKeys.includes(e.data)) {
                return
            }
            if (e.type === 'balance_increment') {
                if (incrementEntries[e.data]) {
                    throw new Error("increment duplicate! " + e.data)
                }
                incrementEntries[e.data] = { timestamp: e.timestampMs, balance: e.balance, amount: e.amount, userId: e.userId }
                order.push({ timestamp: e.timestampMs, data: e.data, type: 'inc' })
            } else if (e.type === 'balance_decrement') {
                if (decrementEntries[e.data]) {
                    throw new Error("decrement duplicate! " + e.data)
                }
                decrementEntries[e.data] = { timestamp: e.timestampMs, balance: e.balance, amount: e.amount, userId: e.userId }
                order.push({ timestamp: e.timestampMs, data: e.data, type: 'dec' })
            } else if (e.appId) {
                dataAppIds[e.data] = e.appId
            }
        })
        const full = order.map(o => {
            const { type } = o
            if (type === 'inc') {
                const entry = incrementEntries[o.data]
                return { timestamp: entry.timestamp, amount: entry.amount, balance: entry.balance, userId: entry.userId, appId: dataAppIds[o.data], internal: !!decrementEntries[o.data] }
            } else {
                const entry = decrementEntries[o.data]
                return { timestamp: entry.timestamp, amount: -entry.amount, balance: entry.balance, userId: entry.userId, appId: dataAppIds[o.data], internal: !!incrementEntries[o.data] }
            }
        })
        full.sort((a, b) => a.timestamp - b.timestamp)
        fs.writeFileSync("timeSeries.json", JSON.stringify(full, null, 2))
    }
}
