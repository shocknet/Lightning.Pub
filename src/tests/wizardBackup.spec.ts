import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import SettingsManager from '../services/main/settingsManager.js'
import { Unlocker } from '../services/main/unlocker.js'
import { validateWizardBackup } from '../services/wizard/index.js'
import { REMOTE_BACKUP_SETTINGS } from '../services/main/adminNodeSettings.js'
import type { StorageTestBase } from './testBase.js'

export const requires = 'storage' as const

export default async (T: StorageTestBase) => {
    const settings = new SettingsManager(T.storage)
    await settings.InitSettings()
    settings.OverrideTestSettings(s => {
        s.backupSettings.cloudEnabled = false
        s.backupSettings.sftpEnabled = false
        s.liquiditySettings.useOnlyLiquidityProvider = false
        return s
    })
    const remote = { enabled: true, host: '', port: 22, user: '', pass: '', host_fingerprint: '' }
    const saved = REMOTE_BACKUP_SETTINGS.map(({ env }) => [env, process.env[env]] as const)
    try {
        for (const [key] of saved) delete process.env[key]
        const absent = { HasSeedForNode: async () => false }
        const present = { HasSeedForNode: async () => true }
        await assert.rejects(validateWizardBackup(settings, absent, remote), /recovery phrase/)
        assert.equal(remote.enabled, true)
        await validateWizardBackup(settings, present, remote)
        process.env.BACKUP_CLOUD_ENABLED = 'false'
        await assert.rejects(validateWizardBackup(settings, present, remote), /environment/)
        await validateWizardBackup(settings, absent, { ...remote, enabled: false })
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
    T.d('wizard refuses unavailable backup choices before changing setup')

    const unlocker = new Unlocker(settings, T.storage, T.storage.NostrSender())
    const snapshots: Array<Uint8Array | null> = []
    unlocker.SetChannelBackupSink(scb => snapshots.push(scb))
    let finish!: () => void
    let message!: (snapshot: unknown) => void
    let completeExport!: (snapshot: unknown) => void
    const ln = {
        subscribeChannelBackups: () => ({ responses: {
            onMessage: (cb: typeof message) => { message = cb },
            onError: () => {},
            onComplete: (cb: typeof finish) => { finish = cb },
        } }),
        exportAllChannelBackups: () => new Promise(resolve => { completeExport = resolve }),
    }
    Object.assign(unlocker, { getCreds: () => ({}), GetLightningClient: () => ln })
    const snapshot = { response: { multiChanBackup: { chanPoints: [{}], multiChanBackup: Buffer.from([1]) } } }
    const stream = () => (unlocker as any).streamChannelBackups(ln, 'test')
    const first = stream()
    completeExport(snapshot)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(snapshots, [Buffer.from([1])])
    finish()
    await first
    const second = stream()
    message({ multiChanBackup: { chanPoints: [] } })
    completeExport(snapshot)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(snapshots, [Buffer.from([1]), null])
    finish()
    await second
    unlocker.Stop()
    T.d('each subscription refreshes channel state and a newer stream update beats a slow export')

    const savedFlags = new Map<string, string>()
    const window = { history: { pushState() {} }, scrollTo() {} }
    const wizard = vm.runInNewContext(fs.readFileSync('static/js/app.js', 'utf8') + '\nwindow.wizard()', {
        window, localStorage: { setItem: savedFlags.set.bind(savedFlags) }, fetch: async () => ({ json: async () => ({ success: true }) }),
    })
    wizard.restorePhrase = 'dummy '.repeat(24)
    wizard.restoreSftpPass = 'dummy'
    wizard.restoreSftpUser = 'dummy'
    wizard.refreshServiceState = async () => { throw new Error('offline') }
    await wizard.executeRestore()
    assert.match(wizard.restoreError, /Restore succeeded/)
    assert.equal(wizard.restorePhrase, '')
    assert.equal(wizard.restoreSftpPass, '')
    assert.equal(wizard.restoreSftpUser, '')
    wizard.step = 'backup'
    wizard.serviceState = { has_seed: true }
    wizard.submitWizardConfig = async () => remote
    wizard.refreshServiceState = async () => ({ remote_backup: { ...remote, enabled: false } })
    await wizard.finishBackup()
    assert.equal(wizard.step, 'backup')
    assert.match(wizard.error, /did not take effect/)
    wizard.refreshServiceState = async () => ({ remote_backup: remote })
    await wizard.finishBackup()
    assert.equal(wizard.step, 'connect')
    wizard.serviceState.app_id = 'test'
    wizard.confirmSeedSaved()
    assert.equal(savedFlags.get('pub-seed-confirmed:test'), '1')
    T.d('restore secrets clear before a failed reload and setup checks the saved backup choice')
}
