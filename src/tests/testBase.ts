import 'dotenv/config' // TODO - test env
import chai from 'chai'
import { AppData, initMainHandler, initSettings } from '../services/main/init.js'
import Main from '../services/main/index.js'
import Storage, { GetTestStorageSettings, LoadStorageSettingsFromEnv } from '../services/storage/index.js'
import { User } from '../services/storage/entity/User.js'
import chaiString from 'chai-string'
import { defaultInvoiceExpiry } from '../services/storage/paymentStorage.js'
import SanityChecker from '../services/main/sanityChecker.js'
import LND, { LndHooks } from '../services/lnd/lnd.js'
import { getLogger, resetDisabledLoggers } from '../services/helpers/logger.js'
import { LiquidityProvider } from '../services/main/liquidityProvider.js'
import { Utils } from '../services/helpers/utilsWrapper.js'
import { AdminManager } from '../services/main/adminManager.js'
import { TlvStorageFactory } from '../services/storage/tlv/tlvFilesStorageFactory.js'
import { ChainTools } from './networkSetup.js'
import { LiquiditySettings, LoadLndSettingsFromEnv, LoadBobLndSettingsFromEnv, LoadCarolLndSettingsFromEnv } from '../services/main/settings.js'
import { NostrSender } from '../services/nostr/sender.js'
import { SettingOverrideFunction } from '../services/main/settingsManager.js'
import { getPublicKey } from 'nostr-tools'
chai.use(chaiString)

const pubFromByte = (n: number) => {
    const priv = new Uint8Array(32)
    priv[31] = n
    return getPublicKey(priv)
}
export const expect = chai.expect
export type Describe = (message: string, failure?: boolean) => void
export type TestUserData = {
    userId: string;
    appUserIdentifier: string;
    appId: string;

}
export type TestBase = {
    expect: Chai.ExpectStatic;
    main: Main
    app: AppData
    user1: TestUserData
    user2: TestUserData
    //externalAccessToMainLnd: LND
    externalAccessToOtherLnd: LND
    externalAccessToThirdLnd: LND
    adminManager: AdminManager
    d: Describe
    chainTools: ChainTools
}

export type StorageTestBase = {
    expect: Chai.ExpectStatic;
    storage: Storage
    d: Describe
}

export const setupStorageTest = async (d: Describe): Promise<StorageTestBase> => {
    const settings = GetTestStorageSettings(LoadStorageSettingsFromEnv())
    const nostrSender = new NostrSender()
    const utils = new Utils({ dataDir: settings.dataDir, allowResetMetricsStorages: true }, nostrSender)
    const storageManager = new Storage(settings, utils)
    await storageManager.Connect(console.log)
    return {
        expect,
        storage: storageManager,
        d
    }
}

export const teardownStorageTest = async (T: StorageTestBase) => {
    T.storage.Stop()
}

export const SetupTest = async (d: Describe, chainTools: ChainTools, overrideFunction: SettingOverrideFunction): Promise<TestBase> => {
    const storageSettings = GetTestStorageSettings(LoadStorageSettingsFromEnv())
    const initOk = await initSettings(getLogger({ component: "mainForTest" }), storageSettings)
    if (!initOk) {
        throw new Error("failed to initialize settings manager")
    }
    const { settingsManager, restore, unlocker } = initOk
    settingsManager.OverrideTestSettings(s => {
        s.liquiditySettings.disableLiquidityProvider = true
        s.liquiditySettings.liquidityProviderPub = ""
        s.liquiditySettings.useOnlyLiquidityProvider = false
        return overrideFunction(s)
    })
    const initialized = await initMainHandler(getLogger({ component: "mainForTest" }), settingsManager, restore, unlocker)
    if (!initialized) {
        throw new Error("failed to initialize main handler")
    }
    const main = initialized.mainHandler
    const app = initialized.apps[0]
    const u1 = await main.applicationManager.AddAppUser(app.appId, { identifier: "user1", balance: 0, fail_if_exists: true })
    const u2 = await main.applicationManager.AddAppUser(app.appId, { identifier: "user2", balance: 0, fail_if_exists: true })
    const appEntity = await main.storage.applicationStorage.GetApplication(app.appId)
    const linkTestUserNpub = async (identifier: string, npub: string) => {
        const appUser = await main.storage.applicationStorage.GetApplicationUser(appEntity, identifier)
        await main.storage.applicationStorage.AddNPubToApplicationUser(appUser.serial_id, npub)
    }
    await linkTestUserNpub(u1.identifier, pubFromByte(1))
    await linkTestUserNpub(u2.identifier, pubFromByte(2))
    const user1 = { userId: u1.info.userId, appUserIdentifier: u1.identifier, appId: app.appId }
    const user2 = { userId: u2.info.userId, appUserIdentifier: u2.identifier, appId: app.appId }
    const nostrSender = new NostrSender()
    const extermnalUtils = new Utils({ dataDir: storageSettings.dataDir, allowResetMetricsStorages: storageSettings.allowResetMetricsStorages }, nostrSender)
    /*     const externalAccessToMainLnd = new LND(settings.lndSettings, new LiquidityProvider("", extermnalUtils, async () => { }, async () => { }), extermnalUtils, async () => { }, async () => { }, () => { }, () => { })
        await externalAccessToMainLnd.Warmup() */
    const liquiditySettings: LiquiditySettings = { disableLiquidityProvider: true, liquidityProviderPub: "", useOnlyLiquidityProvider: false, providerRelayUrl: "" }
    const lndSettings = LoadLndSettingsFromEnv({})
    const secondLndNodeSettings = LoadBobLndSettingsFromEnv()
    const otherLndSetting = () => ({ lndSettings, lndNodeSettings: secondLndNodeSettings })
    const hooks: LndHooks = {
        unlockLnd: async () => 'unlocked',
        addressPaidCb: async () => { },
        invoicePaidCb: async () => { },
        newBlockCb: async () => { },
        htlcCb: async () => { },
        channelEventCb: async () => { },
        newAddressCb: async () => { },
    }
    const externalAccessToOtherLnd = new LND(otherLndSetting, new LiquidityProvider(() => liquiditySettings, extermnalUtils, async () => { }, async () => { }), extermnalUtils, hooks)
    await externalAccessToOtherLnd.Warmup()

    const thirdLndNodeSettings = LoadCarolLndSettingsFromEnv()
    const thirdLndSetting = () => ({ lndSettings, lndNodeSettings: thirdLndNodeSettings })
    const externalAccessToThirdLnd = new LND(thirdLndSetting, new LiquidityProvider(() => liquiditySettings, extermnalUtils, async () => { }, async () => { }), extermnalUtils, hooks)
    await externalAccessToThirdLnd.Warmup()


    return {
        expect, main, app,
        user1, user2,
        /* externalAccessToMainLnd, */ externalAccessToOtherLnd, externalAccessToThirdLnd,
        d,
        adminManager: initialized.adminManager,
        chainTools
    }
}

export const teardown = async (T: TestBase) => {
    T.main.Stop()
    /* T.externalAccessToMainLnd.Stop() */
    T.externalAccessToOtherLnd.Stop()
    T.externalAccessToThirdLnd.Stop()
    T.adminManager.Stop()
    resetDisabledLoggers()
    console.log("teardown")
}

export const safelySetUserBalance = async (T: TestBase, user: TestUserData, amount: number) => {
    const app = await T.main.storage.applicationStorage.GetApplication(user.appId)
    const invoice = await T.main.paymentManager.NewInvoice(user.userId, { amountSats: amount, memo: "test" }, { linkedApplication: app, expiry: defaultInvoiceExpiry })
    await T.externalAccessToOtherLnd.PayInvoice(invoice.invoice, 0, { routingFeeLimit: 100, serviceFee: 100 }, amount, { from: 'system', useProvider: false })
    // Credit is async via SubscribeInvoices; do not assume PayInvoice SUCCESS implies local balance yet.
    await waitForUserBalance(T, user.userId, amount)
    T.d(`user ${user.appUserIdentifier} balance is now ${amount}`)
}

/** Credit sats on top of the user's current balance (safe after prior test debits). */
export const creditUserBalance = async (T: TestBase, user: TestUserData, creditSats: number) => {
    const current = (await T.main.storage.userStorage.GetUser(user.userId)).balance_sats
    const app = await T.main.storage.applicationStorage.GetApplication(user.appId)
    const invoice = await T.main.paymentManager.NewInvoice(user.userId, { amountSats: creditSats, memo: "test credit" }, { linkedApplication: app, expiry: defaultInvoiceExpiry })
    await T.externalAccessToOtherLnd.PayInvoice(invoice.invoice, 0, { routingFeeLimit: 100, serviceFee: 100 }, creditSats, { from: 'system', useProvider: false })
    await waitForUserBalance(T, user.userId, current + creditSats)
    T.d(`user ${user.appUserIdentifier} balance credited by ${creditSats} to ${current + creditSats}`)
}

/** Credit only when needed so the user's balance equals `exactBalanceSats` (never lowers balance). */
export const setUserBalanceExact = async (T: TestBase, user: TestUserData, exactBalanceSats: number) => {
    const current = (await T.main.storage.userStorage.GetUser(user.userId)).balance_sats
    if (current === exactBalanceSats) {
        T.d(`user ${user.appUserIdentifier} balance is already ${exactBalanceSats}`)
        return
    }
    if (current > exactBalanceSats) {
        throw new Error(`setUserBalanceExact: balance ${current} exceeds target ${exactBalanceSats}`)
    }
    await creditUserBalance(T, user, exactBalanceSats - current)
}

export const runSanityCheck = async (T: TestBase) => {
    const maxEntries = T.main.settings.getSettings().serviceSettings.eventLogMaxEntries
    const sanityChecker = new SanityChecker(T.main.storage, T.main.lnd, maxEntries)
    await sanityChecker.VerifyEventsLog()
}

export const waitForUserBalance = async (T: TestBase, userId: string, expectedBalance: number, timeoutMs = 30000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        const { blockHeight } = await T.main.lnd.GetInfo()
        await T.main.newBlockCb(blockHeight, true)
        const user = await T.main.storage.userStorage.GetUser(userId)
        if (user.balance_sats === expectedBalance) {
            return user
        }
        await new Promise(resolve => setTimeout(resolve, 200))
    }
    const user = await T.main.storage.userStorage.GetUser(userId)
    expect(user.balance_sats).to.equal(expectedBalance)
    return user
}

export const mineAndWaitForUserBalance = async (T: TestBase, userId: string, expectedBalance: number, blocks = 1) => {
    await T.chainTools.mine(blocks)
    return waitForUserBalance(T, userId, expectedBalance)
}

/** Wait until LND reports healthy (synced to chain + graph), and optionally past a min height. */
export const waitForLndSynced = async (lnd: LND, timeoutMs = 30000, minBlockHeight = 0) => {
    const deadline = Date.now() + timeoutMs
    let lastError: Error | null = null
    while (Date.now() < deadline) {
        try {
            await lnd.Health()
            const info = await lnd.GetInfo()
            if (info.blockHeight < minBlockHeight) {
                throw new Error(`lnd height ${info.blockHeight} < ${minBlockHeight}`)
            }
            return info
        } catch (err: any) {
            lastError = err
            await new Promise(resolve => setTimeout(resolve, 200))
        }
    }
    throw lastError ?? new Error("timed out waiting for lnd to sync")
}

export const expectThrowsAsync = async (promise: Promise<any>, errorMessage?: string) => {
    let error: Error | null = null
    try {
        await promise
    }
    catch (err: any) {
        error = err as Error
    }
    expect(error).to.be.an('Error')
    console.log(error!.message)
    if (errorMessage) {
        expect(error!.message).to.equal(errorMessage)
    }
}