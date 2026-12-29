import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { FlashsatsLSP, MegalithLSP, OlympusLSP } from '../services/lnd/lsp.js'
import { LoadLSPSettingsFromEnv } from '../services/main/settings.js'

export const requires = 'storage' as const

export default async () => {
    const saved = process.env.LSP_BOOTSTRAP_PEER
    try {
        delete process.env.LSP_BOOTSTRAP_PEER
        assert.equal(LoadLSPSettingsFromEnv({}).bootstrapPeer, "0301c3924df01f1a376ab20ce9273ee2c4a1f2354c3400e6357d3d4144981ae728@5.161.58.236:9735")
        process.env.LSP_BOOTSTRAP_PEER = '  custom-peer  '
        assert.equal(LoadLSPSettingsFromEnv({}).bootstrapPeer, 'custom-peer')
        process.env.LSP_BOOTSTRAP_PEER = ''
        assert.equal(LoadLSPSettingsFromEnv({}).bootstrapPeer, '')
    } finally {
        if (saved === undefined) delete process.env.LSP_BOOTSTRAP_PEER
        else process.env.LSP_BOOTSTRAP_PEER = saved
    }
    const lspSettings = LoadLSPSettingsFromEnv({})
    assert.equal(lspSettings.maxRelativeFee, 0.035)
    assert.equal(LoadLSPSettingsFromEnv({ LSP_MAX_FEE_BPS: '100' }).maxRelativeFee, 0.01)
    const settings = { getSettings: () => ({ lspSettings }) } as any
    const peer = '03' + 'a'.repeat(64)
    const node = '02' + '2'.repeat(64)
    const info = {
        min_channel_balance_sat: '100000', max_channel_balance_sat: '10000000',
        min_initial_lsp_balance_sat: '100000', max_initial_lsp_balance_sat: '10000000',
        min_initial_client_balance_sat: '0', max_initial_client_balance_sat: '0',
        min_required_channel_confirmations: 3, min_funding_confirms_within_blocks: 6,
        max_channel_expiry_blocks: 52560, uris: [peer + '@45.79.192.236:9735']
    }
    const uris = [node + '@192.168.1.1:9735']
    const connected: string[] = []
    const connectPerms: (boolean | undefined)[] = []
    let amount = 10_750
    let destination = peer
    const paymentHash = '3'.repeat(64)
    const expiresAt = Date.now() + 3_600_000
    const lnd = {
        GetInfo: async () => ({ identityPubkey: node, uris }),
        ListPeers: async () => ({ peers: [] }),
        ConnectPeer: async ({ pubkey, host }: { pubkey: string, host: string }, perm?: boolean) => {
            connected.push(pubkey + '@' + host)
            connectPerms.push(perm)
        },
        DecodeInvoice: async () => ({ numSatoshis: amount, destination, paymentHash })
    } as any
    const requests: string[] = []
    let limits = { ...info }
    let body: any
    let changeOrder: (order: any) => void = () => {}
    const server = createServer(async (req, res) => {
        requests.push(req.method + ' ' + req.url)
        if (req.url === '/error/get_info') {
            res.writeHead(503).end()
            return
        }
        res.setHeader('Content-Type', 'application/json')
        if (req.method === 'GET') {
            res.end(JSON.stringify(limits))
            return
        }
        let json = ''
        for await (const chunk of req) json += chunk
        body = JSON.parse(json)
        const order = { ...body, order_state: 'CREATED', order_id: 'test', payment: { bolt11: {
            state: 'EXPECT_PAYMENT', invoice: 'test-invoice', order_total_sat: String(amount),
            fee_total_sat: String(amount), expires_at: new Date(expiresAt).toISOString()
        } } }
        changeOrder(order)
        res.end(JSON.stringify(order))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
        const addr = server.address()
        assert.ok(addr && typeof addr === 'object')
        const base = 'http://127.0.0.1:' + addr.port
        lspSettings.olympusServiceUrl = base + '/api/v1/'
        lspSettings.flashsatsServiceUrl = base + '/lsp/channel'
        lspSettings.megalithServiceUrl = base + '/api/lsps1/v1'
        const zeus = new OlympusLSP(settings, lnd)
        const flash = new FlashsatsLSP(settings, lnd)
        const megalith = new MegalithLSP(settings, lnd)

        // Per-LSP minima are inclusive. Never round the user's order up to meet them.
        assert.equal(await zeus.quoteChannel(50_000, 99_999), null)
        assert.equal(await megalith.quoteChannel(50_000, 149_999), null)
        for (const size of [250_000, 500_000, 999_999]) assert.equal(await flash.quoteChannel(50_000, size), null)
        assert.deepEqual(requests, [])
        assert.deepEqual(connected, [])
        assert.deepEqual(await zeus.quoteChannel(50_000, 500_000), {
            invoice: 'test-invoice', totalSats: 10_750, orderId: 'test', paymentHash, expiresAt
        })
        assert.deepEqual(body, {
            public_key: node, lsp_balance_sat: '500000', client_balance_sat: '0', announce_channel: false,
            required_channel_confirmations: 3, funding_confirms_within_blocks: 6, channel_expiry_blocks: 13_140
        })
        assert.deepEqual(connected, info.uris)
        assert.deepEqual(connectPerms, [false])
        await zeus.getOrder('a+b&c')
        assert.deepEqual(requests.splice(0), ['GET /api/v1/get_info', 'POST /api/v1/create_order', 'GET /api/v1/get_order?order_id=a%2Bb%26c'])

        // Sub-250k thresholds work whenever the LSP's own floor allows them.
        amount = 3_500
        assert.equal((await zeus.quoteChannel(50_000, 100_000))?.totalSats, 3_500)
        assert.equal(body.lsp_balance_sat, '100000')
        amount = 5_000
        limits = { ...info, min_channel_balance_sat: '150000', min_initial_lsp_balance_sat: '150000',
            uris: [peer + '@' + 'A'.repeat(56) + '.ONION:9735'] }
        assert.equal((await megalith.quoteChannel(50_000, 150_000))?.totalSats, 5_000)
        assert.equal(connected.at(-1), peer + '@' + 'A'.repeat(56) + '.ONION:9735')
        requests.length = 0

        limits = { ...info, uris: [peer.toUpperCase() + '@[2::1]:9735', peer.toUpperCase() + '@[2001:db8::1]:9735'] }
        amount = 8_250
        assert.equal((await zeus.quoteChannel(50_000, 250_000))?.totalSats, amount)
        assert.equal(body.lsp_balance_sat, '250000')
        assert.equal(connected.at(-1), peer + '@[2001:db8::1]:9735')
        limits = { ...info, uris: undefined as any }
        assert.equal(await zeus.quoteChannel(50_000, 250_000), null)
        limits = { ...info }
        amount = 8_750
        assert.equal((await zeus.quoteChannel(50_000, 250_000))?.totalSats, amount)
        amount = 8_751
        assert.equal(await zeus.quoteChannel(50_000, 250_000), null)
        requests.length = 0
        limits = { ...info, min_channel_balance_sat: '150000', min_initial_lsp_balance_sat: '150000',
            min_required_channel_confirmations: 0, max_channel_expiry_blocks: 13_140 }
        amount = 13_126
        assert.equal((await megalith.quoteChannel(50_000, 500_000))?.totalSats, amount)
        assert.equal(body.required_channel_confirmations, 1)
        amount = 18_507
        assert.equal((await megalith.quoteChannel(50_000, 1_000_000))?.totalSats, amount)
        await megalith.getOrder('test')
        assert.deepEqual(requests.splice(0), [
            'GET /api/lsps1/v1/get_info', 'POST /api/lsps1/v1/create_order',
            'GET /api/lsps1/v1/get_info', 'POST /api/lsps1/v1/create_order', 'GET /api/lsps1/v1/get_order?order_id=test'
        ])

        const publicHost = peer + '@52.24.240.84:9735'
        amount = 10_580
        limits = { ...info, min_channel_balance_sat: '1000000', min_initial_lsp_balance_sat: '10000',
            min_required_channel_confirmations: 4, uris: [peer + '@' + 'a'.repeat(56) + '.onion:9735', peer + '@10.0.0.9:9735', publicHost] }
        assert.ok(await flash.quoteChannel(50_000, 1_000_000))
        assert.equal(connected.at(-1), publicHost)
        assert.equal(body.public_key, node)
        assert.ok(!('node_connection_info' in body))
        uris.push(node + '@8.8.8.8:9735')
        assert.ok(await flash.quoteChannel(50_000, 1_000_000))
        assert.deepEqual(body, {
            node_connection_info: uris[1], lsp_balance_sat: '1000000', client_balance_sat: '0', announce_channel: false,
            required_channel_confirmations: 4, funding_confirms_within_blocks: 6, channel_expiry_blocks: 13_140
        })
        await flash.getOrder('a/b')
        assert.deepEqual(requests.splice(0), [
            'GET /lsp/channel/info', 'POST /lsp/channel', 'GET /lsp/channel/info', 'POST /lsp/channel', 'GET /lsp/channel/order/a%2Fb'
        ])

        connected.length = 0
        for (const restriction of [
            { min_channel_balance_sat: '500001' }, { max_channel_balance_sat: '499999' },
            { min_initial_lsp_balance_sat: '500001' }, { max_initial_lsp_balance_sat: '499999' },
            { min_initial_client_balance_sat: '1' }, { min_channel_balance_sat: '' },
            { min_channel_expiry_blocks: 13_141 }, { max_channel_expiry_blocks: 13_139 },
            { min_funding_confirms_within_blocks: 7 }, { min_required_channel_confirmations: -1 },
            { min_required_channel_confirmations: 7 }
        ]) {
            limits = { ...info, ...restriction }
            assert.equal(await zeus.quoteChannel(50_000, 500_000), null)
        }
        assert.ok(requests.every(r => r === 'GET /api/v1/get_info'))
        assert.deepEqual(connected, [])

        limits = { ...info }
        lspSettings.maxRelativeFee = LoadLSPSettingsFromEnv({ LSP_MAX_FEE_BPS: '250' }).maxRelativeFee
        amount = 8_250
        assert.equal(await zeus.quoteChannel(50_000, 250_000), null)
        amount = 12_501
        assert.equal(await zeus.quoteChannel(50_000, 500_000), null)
        amount = 12_500
        assert.equal(await zeus.quoteChannel(12_499, 500_000), null)
        assert.ok(await zeus.quoteChannel(12_500, 500_000))
        destination = node
        assert.equal(await zeus.quoteChannel(50_000, 500_000), null)
        destination = peer
        for (const change of [
            { order_state: 'COMPLETED' }, { client_balance_sat: '1' }, { lsp_balance_sat: '250000' },
            { channel_expiry_blocks: 52560 }, { announce_channel: true }, { funding_confirms_within_blocks: 7 }
        ]) {
            changeOrder = o => Object.assign(o, change)
            assert.equal(await zeus.quoteChannel(50_000, 500_000), null)
        }
        for (const change of [
            { state: 'PAID' }, { invoice: '' }, { fee_total_sat: '100' }, { order_total_sat: '1e4' },
            { expires_at: 'bad' }, { expires_at: '2001-01-01T00:00:00Z' }
        ]) {
            changeOrder = o => Object.assign(o.payment.bolt11, change)
            assert.equal(await zeus.quoteChannel(50_000, 500_000), null)
        }
        lspSettings.olympusServiceUrl = base + '/error'
        await assert.rejects(zeus.quoteChannel(50_000, 500_000), /HTTP 503/)
    } finally {
        await new Promise<void>(resolve => server.close(() => resolve()))
    }
}
