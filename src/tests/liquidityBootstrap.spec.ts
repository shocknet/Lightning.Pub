import assert from 'node:assert/strict'
import { Initiator, Payment_PaymentStatus } from '../../proto/lnd/lightning.js'
import { Watchdog } from '../services/main/watchdog.js'
import LND from '../services/lnd/lnd.js'
import { LiquidityBootstrap, parseBootstrapPeer } from '../services/main/liquidityBootstrap.js'
import { LiquidityManager } from '../services/main/liquidityManager.js'
import SettingsManager from '../services/main/settingsManager.js'
import type { StorageTestBase } from './testBase.js'

export const requires = 'storage' as const

export default async (T: StorageTestBase) => {
    const settings = new SettingsManager(T.storage)
    const initial = await settings.InitSettings()
    assert.equal(initial.liquiditySettings.liquidityProviderPub, '')
    assert.equal(initial.liquiditySettings.disableLiquidityProvider, false)
    await settings.updateDisableLiquidityProvider(true)
    assert.equal((await settings.InitSettings()).liquiditySettings.disableLiquidityProvider, true)
    await settings.updateDisableLiquidityProvider(false)
    const { liquiditySettings, serviceSettings, lspSettings, lndSettings } = await settings.InitSettings()
    assert.equal(liquiditySettings.disableLiquidityProvider, false)
    assert.equal(liquiditySettings.liquidityProviderPub, '')
    lndSettings.network = 'mainnet'
    lndSettings.routingFeeLimitBps = 50
    lndSettings.routingFeeFloor = 5
    const peer = '03' + 'c'.repeat(64)
    const identityPubkey = '02' + 'a'.repeat(64)
    const paymentHash = 'b'.repeat(64)
    const host = 'peer.example.org:9735'
    const outpoint = { txidStr: 'confirmed', outputIndex: 1 }
    const pending = { pendingOpenChannels: [] as object[], pendingClosingChannels: [], pendingForceClosingChannels: [], waitingCloseChannels: [] }
    const state = { identityPubkey, blockHeight: 100, syncedToGraph: true, syncedToChain: true }
    const channels: any[] = []
    const closed: object[] = []
    const opens: any[] = []
    const payments: any[] = []
    const quotes: number[] = []
    const connections: object[] = []
    let feeRate = 2
    let reserveFor = 0
    let confirmed = 300_000n
    let users = 300_000
    let paymentState: any = null
    let invalidate = false
    let rejectQuotes = false
    const utils = { stateBundler: { AddBalancePoint() {} } } as any
    const upstream = { IsReady: () => false } as any
    const storage = Object.create(T.storage)
    storage.paymentStorage = {
        GetTotalUsersBalance: async () => users
    }
    const db = T.storage.liquidityStorage
    const lnd = {
        GetInfo: async () => ({ ...state }),
        ListChannels: async () => ({ channels }),
        ListClosedChannels: async () => ({ channels: closed }),
        ListPendingChannels: async () => pending,
        ListUnspent: async () => [
            { confirmations: 0n, amountSat: 1_000_000n, outpoint: { txidStr: 'unconfirmed', outputIndex: 2 } },
            { confirmations: 2n, amountSat: confirmed, outpoint }
        ],
        ListPeers: async () => ({ peers: connections.length ? [{ pubKey: peer }] : [] }),
        RequiredReserve: async (additional: number) => { reserveFor = additional; return 10_000 },
        EstimateSatPerVbyte: async () => ({ satPerVbyte: feeRate, minRelaySatPerVbyte: 1 }),
        GetWalletBalance: async () => ({ confirmedBalance: confirmed }),
        ConnectPeer: async (p: any) => { connections.push(p) },
        NewAddress: async () => ({ address: 'close-address' }),
        OpenChannel: async (...args: any[]) => {
            opens.push(args)
            pending.pendingOpenChannels.push({})
            return { update: { oneofKind: 'chanPending', chanPending: { txid: Buffer.from([1, 2]) } } }
        },
        GetTx: async (id: string) => ({ totalFees: id === '0201' ? 329n : 0n }),
        PayInvoice: async (...args: any[]) => {
            payments.push({ args, order: await db.GetLatestLspOrder() })
            throw new Error('lost payment response')
        },
        GetPaymentFromHash: async (hash: string) => hash === paymentHash ? paymentState : null,
        DecodeInvoice: async () => ({ paymentHash, numSatoshis: 8_250 }),
        outgoingOpsLocked: false
    } as any
    const createManager = () => {
        const manager = new LiquidityManager(settings, storage, utils, upstream, lnd, {} as any)
        manager.olympusLSP.quoteChannel = async (_, size) => {
            quotes.push(size)
            if (rejectQuotes) return null
            if (invalidate) liquiditySettings.disableLiquidityProvider = true
            return { paymentHash: 'e'.repeat(64), invoice: 'expensive-lease', totalSats: 8_500, orderId: 'olympus', expiresAt: Date.now() + 3_600_000 }
        }
        manager.flashsatsLSP.quoteChannel = async () => null
        manager.megalithLSP.quoteChannel = async () => rejectQuotes ? null : ({
            paymentHash, invoice: 'lease', totalSats: 8_250, orderId: 'test', expiresAt: Date.now() + 3_600_000
        })
        return manager
    }
    const manager = createManager()
    const block = async (m = manager) => { state.blockHeight++; await m.onNewBlock() }

    const firstChannel = async (override: string | undefined, failures: string[], blocks = 1) => {
        lspSettings.bootstrapPeer = override
        const probes: string[] = []
        const connected: string[] = []
        const connectPerms: (boolean | undefined)[] = []
        const attempted: string[] = []
        let addressCalls = 0
        const latency = new Map([
            ['213.174.156.79', 20], ['213.174.156.72', 20], ['146.190.169.210', 10],
            ['46.229.165.147', 30], ['52.5.194.83', 40], ['161.35.9.253', 50]
        ])
        const lostTxid = 'ab'.repeat(32)
        let deferTxLookup = false
        const testLnd = {
            ...lnd,
            GetTx: async (id: string) => {
                if (id === lostTxid) {
                    if (deferTxLookup) {
                        deferTxLookup = false
                        throw new Error('tx not indexed yet')
                    }
                    return { totalFees: 329n }
                }
                return lnd.GetTx(id)
            },
            ConnectPeer: async ({ host }: { host: string }, perm?: boolean) => {
                connected.push(host)
                connectPerms.push(perm)
                if (failures[0] === 'connect') {
                    failures.shift()
                    throw new Error('connection refused')
                }
            },
            NewAddress: async () => {
                addressCalls++
                return { address: 'close-address' }
            },
            OpenChannel: async (...args: any[]) => {
                attempted.push(args[0])
                assert.deepEqual(args.slice(1), ['close-address', 250_000, 0, 2, [outpoint]])
                const failure = failures.shift()
                if (failure === 'pending') {
                    deferTxLookup = true
                    pending.pendingOpenChannels.push({
                        channel: { remoteNodePub: args[0], channelPoint: `${lostTxid}:0`, initiator: Initiator.LOCAL }
                    })
                }
                if (failure === 'open') {
                    channels.push({ remotePubkey: args[0], channelPoint: `${lostTxid}:1`, initiator: true })
                }
                if (failure) throw new Error(failure === 'reject' ? 'channel too small' : 'lost response')
                return lnd.OpenChannel(...args)
            }
        }
        const bootstrap = new LiquidityBootstrap(settings, storage, testLnd, async (ip, port) => {
            probes.push(ip)
            assert.equal(port, 9735)
            if (failures[0] === 'timeout' && ip === '146.190.169.210') {
                failures.shift()
                throw new Error('timeout')
            }
            return latency.get(ip)!
        })
        for (let i = 0; i < blocks; i++) {
            state.blockHeight++
            await bootstrap.onNewBlock(async () => null)
        }
        const funded = bootstrap.feesPaid
        pending.pendingOpenChannels.length = channels.length = opens.length = 0
        return { probes, connected, connectPerms, attempted, addressCalls, funded }
    }
    assert.deepEqual(parseBootstrapPeer(`${peer}@[2001:db8::1]:9735`), {
        pubkey: peer, host: '[2001:db8::1]:9735', probeHost: '2001:db8::1', port: 9735
    })
    assert.equal(parseBootstrapPeer(`${peer}@[2001:db8::1]:0`), undefined)
    assert.equal(parseBootstrapPeer(`${peer}@213.174.156.79:65536`), undefined)
    const fastest = '146.190.169.210:9735'
    const hub1 = '213.174.156.79:9735'
    const hub2 = '213.174.156.72:9735'
    const fallback = await firstChannel(undefined, ['connect', 'reject'])
    assert.equal(fallback.probes.length, 6)
    assert.deepEqual(fallback.connected, [fastest, hub1, hub2])
    assert.deepEqual(fallback.connectPerms, [false, false, false])
    assert.equal(fallback.addressCalls, 1)
    assert.deepEqual(fallback.attempted, [
        '034ea80f8b148c750463546bd999bf7321a0e6dfc60aaf84bd0400a2e8d376c0d5',
        '033e9ce4e8f0e68f7db49ffb6b9eecc10605f3f3fcb3c630545887749ab515b9c7'
    ])
    assert.equal(fallback.funded, 329)
    const exhausted = await firstChannel(undefined, Array(12).fill('reject'), 2)
    assert.deepEqual(exhausted.connected.slice(0, 6), [fastest, hub1, hub2, '46.229.165.147:9735', '52.5.194.83:9735', '161.35.9.253:9735'])
    assert.equal(exhausted.attempted.length, 12)
    assert.equal(exhausted.addressCalls, 1)
    assert.equal(exhausted.funded, 0)
    for (const [outcome, blocks] of [['pending', 2], ['open', 1]] as const) {
        const lost = await firstChannel(undefined, [outcome], blocks)
        assert.deepEqual(lost.connected, [fastest])
        assert.equal(lost.attempted.length, 1)
        assert.equal(lost.funded, 329)
    }
    const timeout = await firstChannel(undefined, ['timeout'])
    assert.deepEqual(timeout.connected, [hub1])
    assert.deepEqual(await firstChannel(peer + '@' + host, ['reject']), {
        probes: [], connected: [host], connectPerms: [false], attempted: [peer], addressCalls: 1, funded: 0
    })
    assert.deepEqual(await firstChannel('', []), {
        probes: [], connected: [], connectPerms: [], attempted: [], addressCalls: 0, funded: 0
    })

    lspSettings.bootstrapPeer = ''
    await block()
    lspSettings.bootstrapPeer = identityPubkey + '@' + host
    await block()
    lspSettings.bootstrapPeer = peer + '@' + host
    liquiditySettings.disableLiquidityProvider = true
    await block()
    liquiditySettings.disableLiquidityProvider = false
    liquiditySettings.liquidityProviderPub = 'd'.repeat(64)
    await block() // An unavailable configured provider must never trigger a local spend.
    liquiditySettings.liquidityProviderPub = ''
    liquiditySettings.useOnlyLiquidityProvider = true
    await block()
    liquiditySettings.useOnlyLiquidityProvider = false
    const defaultTarget = lspSettings.channelThreshold
    assert.equal(defaultTarget, 250_000)
    lspSettings.channelThreshold = 0
    await block()
    lspSettings.channelThreshold = 19_999
    await block()
    lspSettings.channelThreshold = defaultTarget
    serviceSettings.disableExternalPayments = true
    await block()
    serviceSettings.disableExternalPayments = false
    state.syncedToChain = false
    await block()
    state.syncedToChain = true
    lnd.outgoingOpsLocked = true
    await block()
    lnd.outgoingOpsLocked = false
    closed.push({})
    await block()
    closed.pop()
    confirmed = 260_000n
    await block()
    confirmed = 300_000n
    feeRate = 50
    await block()
    feeRate = 2
    await manager.afterInInvoicePaid()
    assert.deepEqual(opens, [])
    assert.deepEqual(connections, [])

    state.syncedToGraph = false
    await block()
    assert.deepEqual(connections, [{ pubkey: peer, host }])
    assert.equal(opens.length, 0)
    state.syncedToGraph = true
    state.blockHeight++
    await Promise.all([manager.onNewBlock(), manager.onNewBlock()])
    assert.equal(reserveFor, 1)
    assert.equal(manager.GetPaidFees(), 329)
    assert.deepEqual(connections, [{ pubkey: peer, host }])
    assert.deepEqual(opens, [[peer, 'close-address', 250_000, 0, 2, [outpoint]]])
    await block(createManager())
    assert.equal(opens.length, 1)
    pending.pendingOpenChannels.pop()
    const channel = { initiator: true, active: false, localBalance: 241_000n, localChanReserveSat: 2500n, localConstraints: { chanReserveSat: 0n }, remoteBalance: 0n, pendingHtlcs: [] }
    channels.push(channel)
    await block()
    channel.active = true
    channel.remoteBalance = 1n
    await block()
    channel.remoteBalance = 0n
    rejectQuotes = true
    await block()
    await block() // Backed off: do not spam LSP create_order on every block.
    assert.deepEqual(quotes, [250_000])
    lspSettings.channelThreshold = 150_000 // Settings change clears backoff and overrides 250k.
    await block()
    assert.deepEqual(quotes, [250_000, 150_000])
    lspSettings.channelThreshold = defaultTarget
    rejectQuotes = false
    invalidate = true
    await block()
    assert.equal(payments.length, 0)
    assert.equal(await db.GetLatestLspOrder(), null)
    invalidate = false
    liquiditySettings.disableLiquidityProvider = false
    await block()
    assert.deepEqual(quotes, [250_000, 150_000, 250_000, 250_000])
    assert.equal(payments.length, 1)
    assert.deepEqual(payments[0].args, [
        'lease', 0, { routingFeeLimit: 42, serviceFee: 0 }, 8_250, { from: 'system', forceLocalLnd: true, useProvider: false }
    ])
    assert.equal(payments[0].order.service_name, 'megalith')
    assert.equal(payments[0].order.provider_pubkey, identityPubkey)
    assert.equal(payments[0].order.total_paid, 0)
    assert.equal(payments[0].order.funding_deadline, state.blockHeight + 6)
    assert.equal(manager.localLeasePaymentHash, paymentHash)

    const pendingRestart = createManager()
    await block(pendingRestart)
    state.blockHeight += 8
    paymentState = { status: Payment_PaymentStatus.IN_FLIGHT }
    await block(pendingRestart)
    assert.equal(payments.length, 1)
    assert.equal((await db.GetLatestLspOrder())?.total_paid, 0)
    await pendingRestart.restoreLocalLeasePaymentHash(peer)
    assert.equal(pendingRestart.localLeasePaymentHash, undefined)

    // Restart while the lease is still absent from listPayments. It settles
    // before the first block, and the watchdog runs before reconciliation.
    const restarted = createManager()
    paymentState = { status: Payment_PaymentStatus.IN_FLIGHT }
    const history: { paymentIndex: bigint, paymentHash: string }[] = []
    Object.assign(lnd, {
        liquidProvider: { getSettings: () => liquiditySettings },
        log() {},
        GetForwardingHistory: async () => ({ forwardingEvents: [], lastOffsetIndex: 0 }),
        GetLatestPaymentIndex: LND.prototype.GetLatestPaymentIndex,
        LockOutgoingOperations: LND.prototype.LockOutgoingOperations,
        UnlockOutgoingOperations: LND.prototype.UnlockOutgoingOperations,
        lightning: { listPayments: async ({ indexOffset }: { indexOffset: bigint }) => ({
            response: { payments: history.filter(p => p.paymentIndex > indexOffset), lastIndexOffset: 12n }
        }) }
    })
    storage.paymentStorage.GetMaxPaymentIndex = async () => [{ paymentIndex: 10 }]
    storage.paymentStorage.GetUsersWithNegativeBalance = async () => []
    const watchdog = new Watchdog(settings, restarted, lnd, storage, utils, {} as any, { notifyBackupTable() {} } as any)
    watchdog.getAggregatedExternalBalance = async () => ({ totalExternal: 300_000 })
    try {
        await watchdog.StartWatching()
        assert.equal(watchdog.latestPaymentIndexOffset, 10)
        paymentState = { status: Payment_PaymentStatus.SUCCEEDED, valueSat: 8_250n, feeMsat: 11_300n }
        history.push({ paymentIndex: 12n, paymentHash })
        await watchdog.StartCheck()
        assert.equal(lnd.outgoingOpsLocked, false)
        assert.equal(restarted.localLeasePaymentHash, paymentHash)
        // Unrelated payments must still lock outgoing operations.
        history.unshift({ paymentIndex: 11n, paymentHash: 'other' })
        await watchdog.StartCheck()
        assert.equal(lnd.outgoingOpsLocked, true)
    } finally {
        watchdog.Stop()
    }
    // Disabling automation while a local lease is unpaid must still reconcile it.
    liquiditySettings.disableLiquidityProvider = true
    await block(restarted)
    liquiditySettings.disableLiquidityProvider = false
    assert.equal(lnd.outgoingOpsLocked, true)
    assert.equal((await db.GetLatestLspOrder())?.total_paid, 8_250)
    assert.equal((await db.GetLatestLspOrder())?.fees, 8_262)
    assert.equal(restarted.GetPaidFees(), 8_262)
    await block(createManager())
    assert.equal(payments.length, 1)
    assert.equal(quotes.length, 4)

    assert.equal(await lnd.GetLatestPaymentIndex(10), 12)
    assert.equal(await lnd.GetLatestPaymentIndex(10, restarted.localLeasePaymentHash), 11)

    // Custom threshold overrides the 250k default for the initial on-chain open too.
    channels.length = 0
    opens.length = 0
    lnd.outgoingOpsLocked = false
    lspSettings.channelThreshold = 150_000
    const customStorage = Object.create(storage)
    customStorage.liquidityStorage = { GetLatestLspOrder: async () => null }
    const customManager = new LiquidityManager(settings, customStorage, utils, upstream, lnd, {} as any)
    await block(customManager)
    assert.deepEqual(opens, [[peer, 'close-address', 150_000, 0, 2, [outpoint]]])
}
