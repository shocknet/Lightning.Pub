import assert from "node:assert/strict"
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools"
import { applyBootstrapMigration, assertNoDeprecatedServiceKey, isDeprecatedBootstrapPubkey } from "../services/main/bootstrapRotation.js"
import { LiquidityProvider } from "../services/main/liquidityProvider.js"
import PaymentManager from "../services/main/paymentManager.js"
import { LoadLiquiditySettingsFromEnv } from "../services/main/settings.js"
import SettingsManager from "../services/main/settingsManager.js"
import { InvoiceAlreadyPaidError } from "../services/main/invoicePaymentErrors.js"
import type { StorageTestBase } from "./testBase.js"

export const requires = "storage" as const

const RELEASE_DEPRECATED_PUBKEY = "76ed45f00cea7bac59d8d0b7d204848f5319d7b96c140ffb6fcbaaab0a13d44e"

const testReleaseMigrationWithPreservedEnv = () => {
    const releaseOldNpub = nip19.npubEncode(RELEASE_DEPRECATED_PUBKEY)
    const releaseOldProfile = nip19.nprofileEncode({ pubkey: RELEASE_DEPRECATED_PUBKEY, relays: ["wss://old-release.example"] })
    const releasePubkey = getPublicKey(generateSecretKey())
    const releaseProfile = nip19.nprofileEncode({ pubkey: releasePubkey, relays: ["wss://release.example"] })
    const opts = {
        releaseBootstrapMigration: `${releaseOldNpub}=${releaseProfile}`,
        defaultProviderNprofile: releaseProfile,
        trackedPubProviders: [RELEASE_DEPRECATED_PUBKEY],
    }
    const customOldPubkey = getPublicKey(generateSecretKey())
    const customOldNpub = nip19.npubEncode(customOldPubkey)
    const customOldProfile = nip19.nprofileEncode({ pubkey: customOldPubkey, relays: ["wss://old-custom.example"] })
    const customPubkey = getPublicKey(generateSecretKey())
    const customProfile = nip19.nprofileEncode({ pubkey: customPubkey, relays: ["wss://custom.example"] })

    process.env.DEPRECATED_BOOTSTRAP_NPUB = customOldNpub
    process.env.BOOTSTRAP_MIGRATION = "  "
    process.env.PROVIDER_NPROFILE = releaseOldProfile
    const persisted: Record<string, string> = {}
    const cache = (key: string, value: string) => { persisted[key] = value }
    assert.equal(LoadLiquiditySettingsFromEnv({}, cache, opts).liquidityProviderPub, releasePubkey)
    assert.equal(persisted.PROVIDER_NPROFILE, releaseProfile)

    delete process.env.PROVIDER_NPROFILE
    delete process.env.BOOTSTRAP_MIGRATION
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: releaseOldProfile }, undefined, opts).liquidityProviderPub, releasePubkey)
    assert.equal(LoadLiquiditySettingsFromEnv({}, undefined, opts).liquidityProviderPub, releasePubkey)
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: customProfile }, undefined, opts).liquidityProviderPub, customPubkey)
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: customOldProfile }, undefined, opts).providerRelayUrl, "")

    process.env.BOOTSTRAP_MIGRATION = `${customOldNpub}=${customProfile}`
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: customOldProfile }, undefined, opts).liquidityProviderPub, customPubkey)
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: releaseOldProfile }, undefined, opts).liquidityProviderPub, releasePubkey)

    process.env.BOOTSTRAP_MIGRATION = `${customOldNpub}=${releaseOldProfile}`
    assert.throws(() => LoadLiquiditySettingsFromEnv({}, undefined, opts), /must point to a different nprofile/)
    process.env.BOOTSTRAP_MIGRATION = ""
    assert.throws(() => LoadLiquiditySettingsFromEnv({}, undefined, {
        ...opts, releaseBootstrapMigration: `${releaseOldNpub}=${customOldProfile}`,
    }), /must point to a different nprofile/)

    delete process.env.DEPRECATED_BOOTSTRAP_NPUB
    process.env.BOOTSTRAP_MIGRATION = `${releaseOldNpub}=${customProfile}`
    assert.equal(LoadLiquiditySettingsFromEnv({ PROVIDER_NPROFILE: releaseOldProfile }, undefined, opts).liquidityProviderPub, customPubkey)
}

export default async ({ storage, d }: StorageTestBase) => {
    const env = ["PROVIDER_NPROFILE", "DEPRECATED_BOOTSTRAP_NPUB", "BOOTSTRAP_MIGRATION"] as const
    const before = env.map(key => process.env[key])
    const oldPubkey = getPublicKey(generateSecretKey())
    const oldNpub = nip19.npubEncode(oldPubkey)
    const oldProfile = nip19.nprofileEncode({ pubkey: oldPubkey, relays: ["wss://old.example"] })
    const secret = generateSecretKey()
    const pubkey = getPublicKey(secret)
    const relay = "wss://replacement.example"
    const profile = nip19.nprofileEncode({ pubkey, relays: [relay] })
    const migration = `${oldNpub}=${profile}`
    const settings = new SettingsManager(storage)
    const apps = storage.applicationStorage
    const peers = storage.liquidityStorage

    try {
        testReleaseMigrationWithPreservedEnv()
        d("preserved env files keep the release migration and white-label migrations match only their own source")

        process.env.PROVIDER_NPROFILE = oldProfile
        process.env.DEPRECATED_BOOTSTRAP_NPUB = oldNpub
        process.env.BOOTSTRAP_MIGRATION = ""
        await settings.InitSettings()
        assert.equal(settings.getSettings().liquiditySettings.providerRelayUrl, "")
        const inactiveProvider = new LiquidityProvider(
            () => settings.getSettings().liquiditySettings, storage.utils, async () => {}, async () => {},
        )
        assert.equal(inactiveProvider.usesExternalProvider(), false)
        assert.equal(isDeprecatedBootstrapPubkey(RELEASE_DEPRECATED_PUBKEY), true)
        assert.equal(isDeprecatedBootstrapPubkey(oldPubkey), true)
        assert.throws(() => assertNoDeprecatedServiceKey([{ publicKey: RELEASE_DEPRECATED_PUBKEY }]), /rotate-service-key/)
        assert.throws(() => assertNoDeprecatedServiceKey([{ nostr_public_key: oldPubkey }]), /rotate-service-key/)

        process.env.BOOTSTRAP_MIGRATION = `${nip19.npubEncode(getPublicKey(generateSecretKey()))}=${profile}`
        await assert.rejects(settings.InitSettings(), /must start with DEPRECATED_BOOTSTRAP_NPUB/)
        process.env.BOOTSTRAP_MIGRATION = migration
        delete process.env.PROVIDER_NPROFILE
        assert.equal((await settings.InitSettings()).liquiditySettings.providerRelayUrl, relay)
        assert.equal(await storage.settingsStorage.getDbEnv("PROVIDER_NPROFILE"), profile)
        process.env.PROVIDER_NPROFILE = oldProfile
        assert.equal((await settings.InitSettings()).liquiditySettings.liquidityProviderPub, pubkey)
        assert.equal(await storage.settingsStorage.getDbEnv("PROVIDER_NPROFILE"), profile)
        d("deprecation blocks the old provider and a matching migration repoints saved and explicit references")

        // Existing default-config node with tracked deprecated provider must NOT move to a new default without BOOTSTRAP_MIGRATION
        delete process.env.PROVIDER_NPROFILE
        process.env.BOOTSTRAP_MIGRATION = ""
        const pinnedToDeprecated = LoadLiquiditySettingsFromEnv({}, undefined, {
            trackedPubProviders: [oldPubkey],
            defaultProviderNprofile: profile,
        })
        assert.equal(pinnedToDeprecated.liquidityProviderPub, oldPubkey)
        assert.equal(pinnedToDeprecated.providerRelayUrl, "")

        // Fresh node without tracked deprecated provider uses the new default and persists it
        const addedFresh: Record<string, string> = {}
        const freshDefault = LoadLiquiditySettingsFromEnv({}, (k, v) => { addedFresh[k] = v }, {
            trackedPubProviders: [],
            defaultProviderNprofile: profile,
        })
        assert.equal(freshDefault.liquidityProviderPub, pubkey)
        assert.equal(freshDefault.providerRelayUrl, relay)
        assert.equal(addedFresh.PROVIDER_NPROFILE, profile)

        // With explicit BOOTSTRAP_MIGRATION, the existing default-config node DOES repoint and persist
        process.env.BOOTSTRAP_MIGRATION = migration
        const addedMigrated: Record<string, string> = {}
        const migratedDefault = LoadLiquiditySettingsFromEnv({}, (k, v) => { addedMigrated[k] = v }, {
            trackedPubProviders: [oldPubkey],
            defaultProviderNprofile: profile,
        })
        assert.equal(migratedDefault.liquidityProviderPub, pubkey)
        assert.equal(migratedDefault.providerRelayUrl, relay)
        assert.equal(addedMigrated.PROVIDER_NPROFILE, profile)
        d("a new default PROVIDER_NPROFILE cannot move an existing tracked account without BOOTSTRAP_MIGRATION")

        const wallet = await apps.AddApplication("bootstrap-rotation-wallet", true)
        const fixtureKey = Buffer.from(generateSecretKey()).toString("hex")
        await apps.UpdateApplication(wallet, { nostr_public_key: oldPubkey, nostr_private_key: fixtureKey })
        const tracker = await peers.CreateTrackedProvider("lnPub", oldPubkey, 421)
        await peers.UpdateLatestCheckedHeight("lnPub", oldPubkey, 900_001)
        await peers.CreateTrackedProvider("lnd", oldPubkey, 63)

        process.env.PROVIDER_NPROFILE = profile
        process.env.BOOTSTRAP_MIGRATION = ""
        assert.equal((await settings.InitSettings()).liquiditySettings.liquidityProviderPub, pubkey)
        await assert.rejects(applyBootstrapMigration(storage, pubkey), /rotate-service-key/)
        process.env.BOOTSTRAP_MIGRATION = migration
        await assert.rejects(applyBootstrapMigration(storage, pubkey), /rotate-service-key/)
        assert.equal((await apps.GetApplication(wallet.app_id)).nostr_public_key, oldPubkey)
        assert.equal((await peers.GetTrackedProvider("lnPub", oldPubkey))?.serial_id, tracker.serial_id)
        d("startup refuses to serve a deprecated local key even if a migration is configured")

        await apps.UpdateApplication(wallet, { nostr_public_key: pubkey, nostr_private_key: Buffer.from(secret).toString("hex") })
        await applyBootstrapMigration(storage, pubkey)
        await applyBootstrapMigration(storage, pubkey)
        const migrated = await peers.GetTrackedProvider("lnPub", pubkey)
        assert.equal(migrated?.serial_id, tracker.serial_id)
        assert.equal(migrated?.latest_balance, 421)
        assert.equal(migrated?.latest_checked_height, 900_001)
        assert.equal(await peers.GetTrackedProvider("lnPub", oldPubkey), null)
        assert.equal((await peers.GetTrackedProvider("lnd", oldPubkey))?.latest_balance, 63)
        d("provider tracking survives the key swap and restart")

        await peers.CreateTrackedProvider("lnPub", oldPubkey, 421)
        const custom = getPublicKey(generateSecretKey())
        process.env.PROVIDER_NPROFILE = nip19.nprofileEncode({ pubkey: custom, relays: [relay] })
        const customSettings = await settings.InitSettings()
        assert.equal(customSettings.liquiditySettings.liquidityProviderPub, custom)
        await applyBootstrapMigration(storage, custom)
        assert.equal((await peers.GetTrackedProvider("lnPub", oldPubkey))?.latest_balance, 421)
        process.env.BOOTSTRAP_MIGRATION = ""
        await applyBootstrapMigration(storage, pubkey)
        assert.equal((await peers.GetTrackedProvider("lnPub", oldPubkey))?.latest_balance, 421)
        process.env.BOOTSTRAP_MIGRATION = migration
        await applyBootstrapMigration(storage, pubkey)
        assert.equal(await peers.GetTrackedProvider("lnPub", oldPubkey), null)
        assert.equal((await peers.GetTrackedProvider("lnPub", pubkey))?.latest_balance, 421)
        d("custom providers stay selected and a duplicate tracker does not double-count assets")

        // Deferred pending provider payment reconciliation waits until provider is ready,
        // reconciles only startup rows (never post-boot live rows), and retries/finalizes
        // payments that were still pending on first check.
        const readyProvider = new LiquidityProvider(
            () => ({ liquidityProviderPub: pubkey, providerRelayUrl: relay, disableLiquidityProvider: false, useOnlyLiquidityProvider: false }),
            storage.utils,
            async () => {},
            async () => {},
        )
        const pendingUser = await storage.StartTransaction(tx => storage.userStorage.AddUser(0, tx))
        await storage.StartTransaction(tx => storage.userStorage.IncrementUserBalance(pendingUser.user_id, 500, "seed", tx))
        const startupRow = await storage.StartTransaction(tx =>
            storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1pendingstartup", { payAmount: 100, serviceFee: 10, networkFee: 0 }, wallet, pubkey, tx),
        )
        const postBootRow = await storage.StartTransaction(tx =>
            storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1postbootlive", { payAmount: 200, serviceFee: 20, networkFee: 0 }, wallet, pubkey, tx),
        )
        const originalGetPending = storage.paymentStorage.GetPendingPayments.bind(storage.paymentStorage)
        let getPendingCalls = 0
        storage.paymentStorage.GetPendingPayments = async () => {
            getPendingCalls++
            // First call is startup: only startupRow existed at boot; postBootRow started later.
            return getPendingCalls === 1 ? [startupRow] : [startupRow, postBootRow]
        }
        const checkedInvoices: string[] = []
        let startupProviderPaidAt = 0
        readyProvider.GetPaymentState = async (invoice: string) => {
            checkedInvoices.push(invoice)
            return {
                status: 'OK',
                amount: 100,
                service_fee: 5,
                paid_at_unix: startupProviderPaidAt,
                payment_preimage: '',
            } as any
        }
        const paymentManager = new PaymentManager(
            storage,
            {} as any,
            { liquidProvider: readyProvider } as any,
            { Stop() {} } as any,
            settings,
            { rugPullTracker: {} } as any,
            {} as any,
            storage.utils,
            async () => {},
            async () => {},
            { notifyBackupTable() {} } as any,
            async () => {},
        )
        paymentManager.providerRecoveryPollMs = 20
        try {
            await paymentManager.checkPaymentStatus()
            assert.equal(checkedInvoices.length, 0)

            // Provider comes ready: only startupRow is checked (not postBootRow).
            // First response says still pending (paid_at_unix: 0), so it enters recoveredPendingPayments.
            readyProvider.markProviderReady(1000)
            await new Promise(resolve => setTimeout(resolve, 10))
            assert.ok(checkedInvoices.includes("lnbc1pendingstartup"))
            assert.ok(!checkedInvoices.includes("lnbc1postbootlive"))
            assert.ok(readyProvider.recoveredPendingPayments["lnbc1pendingstartup"])

            // Provider then reports terminal failure; retry loop finalizes the DB row and refunds once.
            startupProviderPaidAt = -1
            await new Promise(resolve => setTimeout(resolve, 60))
            assert.equal(readyProvider.recoveredPendingPayments["lnbc1pendingstartup"], undefined)
            assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 610)

            // Re-running checkPendingProviderPayment on the already-refunded row must NOT double-refund.
            await paymentManager.checkPendingProviderPayment(() => {}, startupRow)
            assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 610)

            // Concurrent refund calls on a fresh pending row must also refund at most once.
            const raceRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1racerefund", { payAmount: 50, serviceFee: 5, networkFee: 0 }, wallet, pubkey, tx),
            )
            await Promise.all([
                paymentManager.checkPendingProviderPayment(() => {}, raceRow),
                paymentManager.checkPendingProviderPayment(() => {}, raceRow),
            ])
            assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 665)

            // Recorded provider mismatch is skipped (never queries wrong ledger); explicit migration matches oldPubkey -> pubkey.
            const unrelatedPub = getPublicKey(generateSecretKey())
            const unrelatedRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1otherprovider", { payAmount: 40, serviceFee: 4, networkFee: 0 }, wallet, unrelatedPub, tx),
            )
            const migratedProviderRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1migratedprovider", { payAmount: 30, serviceFee: 3, networkFee: 0 }, wallet, oldPubkey, tx),
            )
            checkedInvoices.length = 0
            process.env.BOOTSTRAP_MIGRATION = migration
            await paymentManager.checkPendingProviderPayment(() => {}, unrelatedRow)
            assert.ok(!checkedInvoices.includes("lnbc1otherprovider"))
            assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 665)
            await paymentManager.checkPendingProviderPayment(() => {}, migratedProviderRow)
            assert.ok(checkedInvoices.includes("lnbc1migratedprovider"))
            assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 698)

            // Dropped provider reply times out GetPaymentState and removes the callback from clientCbs.
            const timeoutProvider = new LiquidityProvider(
                () => ({ liquidityProviderPub: pubkey, providerRelayUrl: relay, disableLiquidityProvider: false, useOnlyLiquidityProvider: false }),
                { ...storage.utils, nostrSender: { Send() {}, OnReady() {}, IsReady: () => true } } as any,
                async () => {},
                async () => {},
            )
            timeoutProvider.paymentStateTimeoutMs = 25
            timeoutProvider.localId = "client_test"
            timeoutProvider.localPubkey = getPublicKey(generateSecretKey())
            timeoutProvider.client = {
                GetPaymentState: (req: any) => timeoutProvider.clientSend(pubkey, { rpcName: "GetPaymentState", ...req } as any),
            } as any
            timeoutProvider.markProviderReady(1000)
            await assert.rejects(() => timeoutProvider.GetPaymentState("lnbc1droppedreply"), /timeout/)
            assert.equal(Object.keys(timeoutProvider.clientCbs).length, 0)
            timeoutProvider.Stop()

            // A DB write failure during recovery does not escape as an unhandledRejection,
            // keeps that row queued for retry, and still processes the remaining rows.
            const failThenRecoverRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1dbfailrow", { payAmount: 20, serviceFee: 2, networkFee: 0 }, wallet, pubkey, tx),
            )
            const siblingRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1siblingrow", { payAmount: 25, serviceFee: 2, networkFee: 0 }, wallet, pubkey, tx),
            )
            const unhandled: unknown[] = []
            const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
            process.on("unhandledRejection", onUnhandled)
            const originalStartTx = storage.StartTransaction.bind(storage)
            let failFirstRefund = true
            storage.StartTransaction = async (fn, desc) => {
                if (failFirstRefund && desc === "refund failed provider payment") {
                    failFirstRefund = false
                    throw new Error("simulated sqlite busy")
                }
                return originalStartTx(fn, desc)
            }
            storage.paymentStorage.GetPendingPayments = async () => [failThenRecoverRow, siblingRow]
            try {
                await paymentManager.checkPaymentStatus()
                // siblingRow refunded immediately (+27), failThenRecoverRow stayed queued and retries on poll (+22).
                assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 725)
                await new Promise(resolve => setTimeout(resolve, 60))
                assert.equal((await storage.userStorage.GetUser(pendingUser.user_id)).balance_sats, 747)
                assert.deepEqual(unhandled, [])
            } finally {
                storage.StartTransaction = originalStartTx
                process.off("unhandledRejection", onUnhandled)
            }

            // A rolled-back settlement must not mark settledProviderPayments before commit,
            // so the retry still debits the tracked provider balance (1000 -> 895) once.
            const settleProviderPub = getPublicKey(generateSecretKey())
            await peers.CreateTrackedProvider("lnPub", settleProviderPub, 1000)
            const settleProvider = new LiquidityProvider(
                () => ({ liquidityProviderPub: settleProviderPub, providerRelayUrl: relay, disableLiquidityProvider: false, useOnlyLiquidityProvider: false }),
                storage.utils,
                async () => {},
                async (delta: number, tx?: string) => {
                    await peers.IncrementTrackedProviderBalance("lnPub", settleProviderPub, delta, tx)
                },
            )
            settleProvider.markProviderReady(1000)
            settleProvider.GetPaymentState = async () => ({
                status: 'OK',
                amount: 100,
                service_fee: 5,
                paid_at_unix: Math.floor(Date.now() / 1000),
                payment_preimage: '',
            } as any)
            const settlePaymentManager = new PaymentManager(
                storage,
                {} as any,
                { liquidProvider: settleProvider } as any,
                { Stop() {} } as any,
                settings,
                { rugPullTracker: {} } as any,
                {} as any,
                storage.utils,
                async () => {},
                async () => {},
                { notifyBackupTable() {} } as any,
                async () => {},
            )
            const rollbackRow = await storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(pendingUser.user_id, "lnbc1rollbacksettle", { payAmount: 100, serviceFee: 10, networkFee: 0 }, wallet, settleProviderPub, tx),
            )
            let forceRollbackOnce = true
            storage.StartTransaction = async (fn, desc) => {
                if (forceRollbackOnce) {
                    forceRollbackOnce = false
                    return originalStartTx(async tx => {
                        await fn(tx)
                        throw new Error("simulated post-settle rollback")
                    }, desc)
                }
                return originalStartTx(fn, desc)
            }
            try {
                await assert.rejects(() => settlePaymentManager.checkPendingProviderPayment(() => {}, rollbackRow), /simulated post-settle rollback/)
                assert.equal(settleProvider.settledProviderPayments["lnbc1rollbacksettle"], undefined)
                assert.equal((await peers.GetTrackedProvider("lnPub", settleProviderPub))?.latest_balance, 1000)

                await settlePaymentManager.checkPendingProviderPayment(() => {}, rollbackRow)
                assert.equal((await peers.GetTrackedProvider("lnPub", settleProviderPub))?.latest_balance, 895)
                assert.equal(settleProvider.settledProviderPayments["lnbc1rollbacksettle"], true)

                // A third check must not debit again.
                await settlePaymentManager.checkPendingProviderPayment(() => {}, rollbackRow)
                assert.equal((await peers.GetTrackedProvider("lnPub", settleProviderPub))?.latest_balance, 895)
            } finally {
                storage.StartTransaction = originalStartTx
                settleProvider.Stop()
                settlePaymentManager.Stop()
            }

            // A rejected or non-timeout error from GetUserState() in Connect() still arms the retry loop
            // without escaping as an unhandled rejection, and resolves AwaitProviderReady() once recovered.
            const transientProvider = new LiquidityProvider(
                () => ({ liquidityProviderPub: pubkey, providerRelayUrl: relay, disableLiquidityProvider: false, useOnlyLiquidityProvider: false }),
                storage.utils,
                async () => {},
                async () => {},
            )
            transientProvider.connectDelayMs = 0
            transientProvider.providerInfoRetryMs = 20
            let infoCalls = 0
            let liveSubs = 0
            transientProvider.client = {
                GetLiveUserOperations: () => { liveSubs++ },
            } as any
            transientProvider.GetUserState = async () => {
                infoCalls++
                if (infoCalls === 1) {
                    throw new Error("relay socket closed")
                }
                if (infoCalls === 2) {
                    return { status: 'ERROR', reason: 'provider starting up' } as any
                }
                return { status: 'OK', balance: 1000, network_max_fee_fixed: 1, service_fee_bps: 10, max_withdrawable: 999 } as any
            }
            const connectUnhandled: unknown[] = []
            const onConnectUnhandled = (reason: unknown) => { connectUnhandled.push(reason) }
            process.on("unhandledRejection", onConnectUnhandled)
            try {
                const readyWaiter = transientProvider.AwaitProviderReady()
                void transientProvider.Connect()
                const readyState = await Promise.race([
                    readyWaiter,
                    new Promise<string>(resolve => setTimeout(() => resolve("hung"), 250)),
                ])
                assert.equal(readyState, "ready")
                assert.equal(infoCalls, 3)
                assert.equal(liveSubs, 1)
                assert.deepEqual(connectUnhandled, [])
            } finally {
                process.off("unhandledRejection", onConnectUnhandled)
                transientProvider.Stop()
            }

            await testProviderInvoiceNotFoundHandling(storage, settings, wallet, pubkey, relay, pendingUser.user_id)
        } finally {
            storage.paymentStorage.GetPendingPayments = originalGetPending
            readyProvider.Stop()
            paymentManager.Stop()
        }
        d("deferred provider reconciliation scopes to startup rows, enforces recorded provider, times out dropped replies, survives write/rollback/startup errors, and refunds atomically once")
    } finally {
        env.forEach((key, index) => {
            const value = before[index]
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        })
    }
}

const testProviderInvoiceNotFoundHandling = async (
    storage: StorageTestBase["storage"],
    settings: SettingsManager,
    wallet: Awaited<ReturnType<StorageTestBase["storage"]["applicationStorage"]["AddApplication"]>>,
    providerPubkey: string,
    relay: string,
    userId: string,
) => {
    const provider = new LiquidityProvider(
        () => ({ liquidityProviderPub: providerPubkey, providerRelayUrl: relay, disableLiquidityProvider: false, useOnlyLiquidityProvider: false }),
        storage.utils,
        async () => {},
        async () => {},
    )
    provider.markProviderReady(1000)

    const replies = new Map<string, Array<() => Promise<any>>>()
    const callCounts = new Map<string, number>()
    provider.GetPaymentState = async (invoice: string) => {
        callCounts.set(invoice, (callCounts.get(invoice) || 0) + 1)
        const queue = replies.get(invoice)
        if (!queue || queue.length === 0) {
            throw new Error("invoice not found")
        }
        const next = queue.length > 1 ? queue.shift()! : queue[0]
        return next()
    }

    const pm = new PaymentManager(
        storage,
        {} as any,
        {
            liquidProvider: provider,
            async PayInvoice(invoice: string) {
                if (invoice === "lnbc1liveproviderpaid") {
                    return { feeSat: 1, valueSat: 10, paymentPreimage: "", providerPubkey }
                }
                throw new Error("simulated provider payment error")
            },
        } as any,
        { Stop() {} } as any,
        settings,
        { rugPullTracker: {}, beforeOutInvoicePayment: async () => 'provider' } as any,
        {} as any,
        storage.utils,
        async () => {},
        async () => {},
        { notifyBackupTable() {} } as any,
        async () => {},
    )
    pm.providerRecoveryPollMs = 20

    const originalGetPending = storage.paymentStorage.GetPendingPayments.bind(storage.paymentStorage)
    try {
        // 1. Two consecutive "invoice not found" responses stop polling without refunding
        //    (provider backups omit payment history, so not-found does not prove non-settlement).
        const missingRow = await storage.StartTransaction(tx =>
            storage.paymentStorage.AddPendingExternalPayment(userId, "lnbc1missingonprovider", { payAmount: 35, serviceFee: 5, networkFee: 0 }, wallet, providerPubkey, tx),
        )
        const startBal = (await storage.userStorage.GetUser(userId)).balance_sats
        storage.paymentStorage.GetPendingPayments = async () => [missingRow]
        await pm.checkPaymentStatus()
        assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal)
        assert.equal(provider.recoveredPendingPayments[missingRow.invoice], undefined)

        await new Promise(resolve => setTimeout(resolve, 60))
        assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal)
        const updatedMissing = await storage.paymentStorage.GetPaymentOwner(missingRow.invoice)
        assert.equal(updatedMissing?.paid_at_unix, 0)
        const callsAfterResolve = callCounts.get(missingRow.invoice) || 0
        assert.equal(callsAfterResolve, 2)
        await new Promise(resolve => setTimeout(resolve, 60))
        assert.equal(callCounts.get(missingRow.invoice), callsAfterResolve)

        // 2. A transient timeout between not-found responses resets the consecutive counter and keeps retrying.
        const flakyRow = await storage.StartTransaction(tx =>
            storage.paymentStorage.AddPendingExternalPayment(userId, "lnbc1flakyprovider", { payAmount: 15, serviceFee: 2, networkFee: 0 }, wallet, providerPubkey, tx),
        )
        replies.set(flakyRow.invoice, [
            async () => { throw new Error("invoice not found") },
            async () => { throw new Error("timeout") },
            async () => { throw new Error("invoice not found") },
            async () => ({ status: "OK", amount: 15, service_fee: 1, paid_at_unix: 0, payment_preimage: "" }),
        ])
        assert.equal(await pm.checkPendingProviderPayment(() => {}, flakyRow), "retry")
        assert.equal(await pm.checkPendingProviderPayment(() => {}, flakyRow), "retry")
        assert.equal(await pm.checkPendingProviderPayment(() => {}, flakyRow), "retry")
        assert.equal(await pm.checkPendingProviderPayment(() => {}, flakyRow), "pending")
        assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal)
        provider.ClearRecoveredPendingPayment(flakyRow.invoice)

        // 3. Client makes a single GetPaymentState call per check (casing is resolved server-side);
        //    malformed status from provider is retried rather than acted on.
        const upperRow = await storage.StartTransaction(tx =>
            storage.paymentStorage.AddPendingExternalPayment(userId, "LNBC1LEGACYUPPER", { payAmount: 10, serviceFee: 1, networkFee: 0 }, wallet, providerPubkey, tx),
        )
        const pendingState = { status: "OK", amount: 10, service_fee: 1, paid_at_unix: 0, payment_preimage: "" }
        replies.set(upperRow.invoice, [async () => pendingState])
        assert.equal(await pm.checkPendingProviderPayment(() => {}, upperRow), "pending")
        assert.equal(callCounts.has(upperRow.invoice.toLowerCase()), false)

        replies.set(upperRow.invoice, [async () => { throw new Error("invoice not found") }])
        assert.equal(await pm.checkPendingProviderPayment(() => {}, upperRow), "retry")
        assert.equal(callCounts.has(upperRow.invoice.toLowerCase()), false)

        replies.set(upperRow.invoice, [async () => ({ ...pendingState, paid_at_unix: undefined })])
        assert.equal(await pm.checkPendingProviderPayment(() => {}, upperRow), "retry")
        assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal)
        provider.ClearRecoveredPendingPayment(upperRow.invoice)

        // 4. Live PayExternalInvoice confirmation keeps "invoice not found" and timeout ambiguous,
        //    confirms failure on paid_at_unix < 0 in a single RPC (no second uppercase lookup).
        replies.set("lnbc1liveconfirmmissing", [async () => { throw new Error("invoice not found") }])
        replies.set("lnbc1liveconfirmtimeout", [async () => { throw new Error("timeout") }])
        replies.set("lnbc1liveconfirmfailed", [async () => ({ status: "OK", amount: 10, service_fee: 1, paid_at_unix: -1, payment_preimage: "" })])
        replies.set("lnbc1liveconfirmpending", [async () => ({ status: "OK", amount: 10, service_fee: 1, paid_at_unix: 0, payment_preimage: "" })])
        assert.deepEqual(await pm.isOutgoingPaymentConfirmedFailed("lnbc1liveconfirmmissing", true), { found: false, failed: false })
        assert.deepEqual(await pm.isOutgoingPaymentConfirmedFailed("lnbc1liveconfirmtimeout", true), { found: false, failed: false })
        assert.deepEqual(await pm.isOutgoingPaymentConfirmedFailed("lnbc1liveconfirmfailed", true), { found: true, failed: true })
        assert.equal(callCounts.has("LNBC1LIVECONFIRMFAILED"), false)
        assert.deepEqual(await pm.isOutgoingPaymentConfirmedFailed("lnbc1liveconfirmpending", true), { found: true, failed: false })

        const liveAmounts = { payAmount: 10, serviceFee: 1, amountForLnd: 0 }
        for (const invoice of ["lnbc1liveconfirmmissing", "lnbc1liveconfirmfailed"]) {
            await assert.rejects(
                () => pm.PayExternalInvoice(userId, invoice, liveAmounts, wallet),
                /simulated provider payment error/,
            )
            const payment = await storage.paymentStorage.GetPaymentOwner(invoice)
            assert.equal(payment?.paid_at_unix, invoice === "lnbc1liveconfirmfailed" ? -1 : 0)
        }
        assert.equal(callCounts.has("LNBC1LIVECONFIRMFAILED"), false)
        assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal - 11)

        // A successfully sent payment must stay debited if local finalization fails.
        const startTransaction = storage.StartTransaction.bind(storage)
        storage.StartTransaction = async (fn, label) => {
            if (label === "finalize provider payment") {
                throw new Error("simulated finalization error")
            }
            return startTransaction(fn, label)
        }
        try {
            replies.set("lnbc1liveproviderpaid", [async () => ({ ...pendingState, paid_at_unix: -1 })])
            await assert.rejects(
                () => pm.PayExternalInvoice(userId, "lnbc1liveproviderpaid", liveAmounts, wallet),
                /simulated finalization error/,
            )
            assert.equal(callCounts.has("lnbc1liveproviderpaid"), false)
            assert.equal((await storage.paymentStorage.GetPaymentOwner("lnbc1liveproviderpaid"))?.paid_at_unix, 0)
            assert.equal((await storage.userStorage.GetUser(userId)).balance_sats, startBal - 22)
        } finally {
            storage.StartTransaction = startTransaction
        }

        // 5. The storage lookup uses the same case-insensitive equality as the write guard.
        const serverState = await pm.GetPaymentState(userId, { invoice: "LNBC1MISSINGONPROVIDER" })
        assert.equal(serverState.paid_at_unix, 0)

        const otherUser = await storage.StartTransaction(tx => storage.userStorage.AddUser(0, tx))
        const legacyPaid = await storage.StartTransaction(async tx => {
            const row = await storage.paymentStorage.AddPendingExternalPayment(userId, "LnBc1CaseCollision", { payAmount: 12, serviceFee: 1, networkFee: 0 }, wallet, providerPubkey, tx)
            await storage.paymentStorage.UpdateExternalPayment(row.serial_id, 0, 1, true, {}, tx)
            return row
        })
        const lowercase = legacyPaid.invoice.toLowerCase()
        assert.ok((await pm.GetPaymentState(userId, { invoice: lowercase })).paid_at_unix > 0)
        assert.ok((await pm.GetPaymentState(userId, { invoice: legacyPaid.invoice })).paid_at_unix > 0)
        assert.ok((await pm.GetPaymentState(userId, { invoice: legacyPaid.invoice.toUpperCase() })).paid_at_unix > 0)
        await assert.rejects(() => pm.GetPaymentState(otherUser.user_id, { invoice: lowercase }), /invoice not found/)
        await assert.rejects(() => pm.GetPaymentState(userId, { invoice: "lnbc1%collision" }), /invoice not found/)
        await assert.rejects(() => pm.assertInvoiceDbConflict("LnBc1CaseCollision"), InvoiceAlreadyPaidError)
        await assert.rejects(
            () => storage.StartTransaction(tx =>
                storage.paymentStorage.AddPendingExternalPayment(userId, lowercase, { payAmount: 99, serviceFee: 1, networkFee: 0 }, wallet, providerPubkey, tx)),
            /invoice already has a payment/,
        )
        await assert.rejects(
            () => storage.StartTransaction(tx =>
                storage.paymentStorage.AddInternalPayment(otherUser.user_id, lowercase, 99, 1, wallet, undefined, tx)),
            /invoice already has a payment/,
        )
    } finally {
        storage.paymentStorage.GetPendingPayments = originalGetPending
        provider.Stop()
        pm.Stop()
    }
}
