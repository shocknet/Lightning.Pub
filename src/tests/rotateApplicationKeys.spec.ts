import crypto from 'crypto'
import { BackupManager } from '../services/backup/backupManager.js'
import { LiquidityProvider } from '../services/main/liquidityProvider.js'
import { rotateDefaultAppNostrKeys } from '../services/main/rotateApplicationKeys.js'
import { decodeNprofile, encodeProviderNprofile } from '../services/main/settings.js'
import SettingsManager from '../services/main/settingsManager.js'
import { Utils } from '../services/helpers/utilsWrapper.js'
import { NostrSender } from '../services/nostr/sender.js'
import { expectThrowsAsync, StorageTestBase } from './testBase.js'

export const ignore = false
export const dev = false
export const requires = 'storage' as const

type Harness = {
    T: StorageTestBase
    settings: SettingsManager
    lp: LiquidityProvider
    utils: Utils
    backupTables: string[]
    backupManager: BackupManager
    appName: string
}

const uniqueName = (prefix: string) => `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`

const setupHarness = async (T: StorageTestBase): Promise<Harness> => {
    const settings = new SettingsManager(T.storage)
    await settings.InitSettings()
    const appName = uniqueName('wallet')
    settings.OverrideTestSettings(s => {
        s.serviceSettings.defaultAppName = appName
        s.liquiditySettings.disableLiquidityProvider = true
        s.nostrRelaySettings.relays = ['wss://relay.lightning.pub']
        if (!s.liquiditySettings.providerRelayUrl) {
            s.liquiditySettings.providerRelayUrl = 'wss://strfry.shock.network'
        }
        return s
    })
    const utils = new Utils({
        dataDir: T.storage.getStorageSettings().dataDir,
        allowResetMetricsStorages: true,
        noCollector: true,
    }, new NostrSender())
    const lp = new LiquidityProvider(
        () => settings.getSettings().liquiditySettings,
        utils,
        async () => { },
        async () => { },
    )
    const backupTables: string[] = []
    const backupManager = {
        notifyBackupTable: async (...ids: string[]) => {
            backupTables.push(...ids)
        },
    } as unknown as BackupManager
    settings.setBackupManager(backupManager)
    return { T, settings, lp, utils, backupTables, backupManager, appName }
}

const teardownHarness = (h: Harness) => {
    h.utils.Stop()
}

const createDefaultAppWithKeys = async (h: Harness) => {
    const app = await h.T.storage.applicationStorage.AddApplication(h.appName, true)
    return h.T.storage.applicationStorage.GenerateApplicationKeys(app)
}

const loadApp = async (h: Harness) => {
    return h.T.storage.applicationStorage.GetApplicationByName(h.appName)
}

const rotate = (h: Harness) => rotateDefaultAppNostrKeys({
    storage: h.T.storage,
    settings: h.settings,
    backupManager: h.backupManager,
    liquidityProvider: h.lp,
})

const testRotateChangesKeysAndKeepsAppId = async (h: Harness) => {
    h.T.d('starting testRotateChangesKeysAndKeepsAppId')
    const before = await createDefaultAppWithKeys(h)
    const rotated = await rotate(h)
    h.T.expect(rotated.appId).to.equal(before.appId)
    h.T.expect(rotated.previousPublicKey).to.equal(before.publicKey)
    h.T.expect(rotated.publicKey).to.not.equal(before.publicKey)
    h.T.expect(rotated.privateKey).to.not.equal(before.privateKey)
    const stored = await loadApp(h)
    h.T.expect(stored.nostr_public_key).to.equal(rotated.publicKey)
    h.T.expect(stored.nostr_private_key).to.equal(rotated.privateKey)
    h.T.expect(h.backupTables).to.include('applications')
    h.T.d('rotate changed keys and kept app_id')
}

const testRotateTwiceYieldsNewPair = async (h: Harness) => {
    h.T.d('starting testRotateTwiceYieldsNewPair')
    await createDefaultAppWithKeys(h)
    const first = await rotate(h)
    const second = await rotate(h)
    h.T.expect(second.previousPublicKey).to.equal(first.publicKey)
    h.T.expect(second.publicKey).to.not.equal(first.publicKey)
    const stored = await loadApp(h)
    h.T.expect(stored.nostr_public_key).to.equal(second.publicKey)
    h.T.d('second rotate replaced the first new pair')
}

const testMissingKeysThrows = async (h: Harness) => {
    h.T.d('starting testMissingKeysThrows')
    await h.T.storage.applicationStorage.AddApplication(h.appName, true)
    await expectThrowsAsync(rotate(h), `application ${h.appName} has no nostr keys to rotate`)
    h.T.d('rotate without keys failed')
}

const testUsersStayOnAppId = async (h: Harness) => {
    h.T.d('starting testUsersStayOnAppId')
    const keys = await createDefaultAppWithKeys(h)
    const app = await h.T.storage.applicationStorage.GetApplication(keys.appId)
    const user = await h.T.storage.applicationStorage.AddApplicationUser(app, crypto.randomBytes(32).toString('hex'), 123)
    const rotated = await rotate(h)
    const after = await h.T.storage.applicationStorage.GetApplicationUser(app, user.identifier)
    h.T.expect(after.application.app_id).to.equal(rotated.appId)
    h.T.expect(after.user.balance_sats).to.equal(123)
    h.T.d('application user remained on the same app_id after rotate')
}

const testSelfLpRetargetsProvider = async (h: Harness) => {
    h.T.d('starting testSelfLpRetargetsProvider')
    const keys = await createDefaultAppWithKeys(h)
    const relay = h.settings.getSettings().liquiditySettings.providerRelayUrl || 'wss://strfry.shock.network'
    h.settings.OverrideTestSettings(s => {
        s.liquiditySettings.liquidityProviderPub = keys.publicKey
        s.liquiditySettings.providerRelayUrl = relay
        s.liquiditySettings.disableLiquidityProvider = true
        return s
    })
    h.lp.syncAfterSettingsChange()
    await h.T.storage.liquidityStorage.CreateTrackedProvider('lnPub', keys.publicKey, 50)
    const rotated = await rotate(h)
    h.T.expect(h.settings.getSettings().liquiditySettings.liquidityProviderPub).to.equal(rotated.publicKey)
    h.T.expect(h.lp.GetProviderPubkey()).to.equal(rotated.publicKey)
    const persisted = await h.T.storage.settingsStorage.getDbEnv('PROVIDER_NPROFILE')
    h.T.expect(!!persisted).to.equal(true)
    const decoded = decodeNprofile(persisted!)
    h.T.expect(decoded.liquidityProviderPub).to.equal(rotated.publicKey)
    h.T.expect(decoded.providerRelayUrl).to.equal(relay)
    h.T.expect(await h.T.storage.liquidityStorage.GetTrackedProvider('lnPub', keys.publicKey)).to.equal(null)
    const tracked = await h.T.storage.liquidityStorage.GetTrackedProvider('lnPub', rotated.publicKey)
    h.T.expect(tracked?.latest_balance).to.equal(50)
    h.T.expect(h.backupTables).to.include('admin_settings')
    h.T.expect(h.backupTables).to.include('tracked_providers')
    h.T.d('self-LP rotate retargeted provider settings and tracked row')
}

const testNonSelfLpLeavesProvider = async (h: Harness) => {
    h.T.d('starting testNonSelfLpLeavesProvider')
    const keys = await createDefaultAppWithKeys(h)
    const otherPub = crypto.randomBytes(32).toString('hex')
    const relay = 'wss://strfry.shock.network'
    const originalNprofile = encodeProviderNprofile(otherPub, relay)
    await h.T.storage.settingsStorage.setDbEnvIFNeeded('PROVIDER_NPROFILE', originalNprofile)
    h.settings.OverrideTestSettings(s => {
        s.liquiditySettings.liquidityProviderPub = otherPub
        s.liquiditySettings.providerRelayUrl = relay
        return s
    })
    h.lp.syncAfterSettingsChange()
    await rotate(h)
    h.T.expect(h.settings.getSettings().liquiditySettings.liquidityProviderPub).to.equal(otherPub)
    h.T.expect(await h.T.storage.settingsStorage.getDbEnv('PROVIDER_NPROFILE')).to.equal(originalNprofile)
    h.T.expect(h.lp.GetProviderPubkey()).to.equal(otherPub)
    h.T.expect(keys.publicKey).to.not.equal(otherPub)
    h.T.d('non-self-LP rotate left PROVIDER_NPROFILE alone')
}

const testEnvLockedSelfLpFailsBeforeWrite = async (h: Harness) => {
    h.T.d('starting testEnvLockedSelfLpFailsBeforeWrite')
    const keys = await createDefaultAppWithKeys(h)
    h.settings.OverrideTestSettings(s => {
        s.liquiditySettings.liquidityProviderPub = keys.publicKey
        s.liquiditySettings.providerRelayUrl = 'wss://strfry.shock.network'
        return s
    })
    process.env.PROVIDER_NPROFILE = encodeProviderNprofile(keys.publicKey, 'wss://strfry.shock.network')
    try {
        await expectThrowsAsync(
            rotate(h),
            'PROVIDER_NPROFILE is set in the environment; unset it before rotating the bootstrap liquidity provider key',
        )
        const stored = await loadApp(h)
        h.T.expect(stored.nostr_public_key).to.equal(keys.publicKey)
        h.T.expect(stored.nostr_private_key).to.equal(keys.privateKey)
    } finally {
        delete process.env.PROVIDER_NPROFILE
    }
    h.T.d('env-locked self-LP rotate failed without changing keys')
}

export default async (T: StorageTestBase) => {
    const cases = [
        testRotateChangesKeysAndKeepsAppId,
        testRotateTwiceYieldsNewPair,
        testMissingKeysThrows,
        testUsersStayOnAppId,
        testSelfLpRetargetsProvider,
        testNonSelfLpLeavesProvider,
        testEnvLockedSelfLpFailsBeforeWrite,
    ]
    for (const run of cases) {
        const h = await setupHarness(T)
        try {
            await run(h)
        } finally {
            teardownHarness(h)
        }
    }
}
