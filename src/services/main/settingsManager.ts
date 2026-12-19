import Storage, { StorageSettings } from "../storage/index.js"
import { EnvCacher } from "../helpers/envParser.js"
import { getLogger, PubLogger } from "../helpers/logger.js"
import {
    LiquiditySettings, LndNodeSettings, LndSettings, LoadLiquiditySettingsFromEnv,
    LoadLSPSettingsFromEnv, LSPSettings, ServiceFeeSettings, ServiceSettings, LoadServiceFeeSettingsFromEnv,
    LoadNostrRelaySettingsFromEnv, LoadServiceSettingsFromEnv, LoadWatchdogSettingsFromEnv,
    LoadLndNodeSettingsFromEnv, LoadLndSettingsFromEnv, NostrRelaySettings, WatchdogSettings, SwapsSettings, LoadSwapsSettingsFromEnv,
    BackupSettings,
    LoadBackupSettingsFromEnv

} from "./settings.js"
import { BackupManager } from "../backup/backupManager.js"
import {
    ADMIN_RELAY_ENV,
    assertOnchainConfSettings, assertRemoteBackup, backupSettingsFromRemote, changedRemoteBackupSettings,
    isEnvLocked, isRemoteBackupEnvLocked, OnchainConfTiers, RemoteBackupConfig,
} from "./adminNodeSettings.js"
export type SettingOverrideFunction = (s: FullSettings) => FullSettings
export default class SettingsManager {
    storage: Storage
    private settings: FullSettings | null = null
    private backupManager: BackupManager | null = null

    log: PubLogger
    constructor(storage: Storage) {
        this.storage = storage
        this.log = getLogger({ component: "SettingsManager" })
    }

    setBackupManager(backupManager: BackupManager) {
        this.backupManager = backupManager
    }

    loadEnvs(dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher, trackedPubProviders?: string[],
        backupSettings = LoadBackupSettingsFromEnv(dbEnv, addToDb)): FullSettings {
        return {
            lndNodeSettings: LoadLndNodeSettingsFromEnv(dbEnv, addToDb),
            lndSettings: LoadLndSettingsFromEnv(dbEnv, addToDb),
            liquiditySettings: LoadLiquiditySettingsFromEnv(dbEnv, addToDb, { trackedPubProviders }),
            lspSettings: LoadLSPSettingsFromEnv(dbEnv, addToDb),
            nostrRelaySettings: LoadNostrRelaySettingsFromEnv(dbEnv, addToDb),
            serviceFeeSettings: LoadServiceFeeSettingsFromEnv(dbEnv, addToDb),
            serviceSettings: LoadServiceSettingsFromEnv(dbEnv, addToDb),
            watchDogSettings: LoadWatchdogSettingsFromEnv(dbEnv, addToDb),
            swapsSettings: LoadSwapsSettingsFromEnv(dbEnv, addToDb),
            backupSettings,
        }
    }

    OverrideTestSettings(f: SettingOverrideFunction) {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        this.settings = f(this.settings)
    }

    async InitSettings(opts?: { publishInvalid?: boolean }): Promise<FullSettings> {
        const dbSettings = await this.storage.settingsStorage.getAllDbEnvs()
        const trackedProviders = this.storage.liquidityStorage
            ? await this.storage.liquidityStorage.GetTrackedProviders()
            : []
        const trackedPubProviders = trackedProviders
            .filter(p => p.provider_type === 'lnPub')
            .map(p => p.provider_pubkey)
        const toAdd: Record<string, string> = {}
        const addToDb = (key: string, value: string) => {
            toAdd[key] = value
        }
        let next: FullSettings | undefined
        // Validate before publishing or persisting so a failed restore reload cannot
        // expose invalid settings or write dest env overrides into the restored DB.
        // Recovery boot is the exception: the process has to publish the loaded values
        // so the wizard can start, and it still must not write them back.
        try {
            next = this.loadEnvs(dbSettings, addToDb, trackedPubProviders)
            this.validateFeeSettings(next)
            this.validateOnchainConfTiers(next)
        } catch (err) {
            if (!opts?.publishInvalid) {
                throw err
            }
            const message = err instanceof Error ? err.message : String(err)
            this.log("settings failed validation during recovery; publishing them without writing to the database:", message)
            // A malformed restored backup mode must not prevent retrying channel recovery.
            // The normal reload after recovery still validates it before starting the publisher.
            this.settings = next ?? this.loadEnvs(dbSettings, undefined, trackedPubProviders, {
                remote: "disabled", sftpHost: "", sftpPort: 22, sftpUser: "", sftpPass: "",
                sftpHostFingerprint: "", localPath: "",
            })
            return this.settings
        }
        this.log("adding", Object.keys(toAdd).length, "settings to db")
        if (Object.keys(toAdd).length) {
            await this.storage.StartTransaction(async tx => {
                for (const key in toAdd) {
                    await this.storage.settingsStorage.setDbEnvIFNeeded(key, toAdd[key], tx)
                }
            }, "persist environment settings")
            this.backupManager?.notifyBackupTable('admin_settings')
        }
        this.settings = next
        return this.settings
    }

    private validateOnchainConfTiers(settings: FullSettings): void {
        assertOnchainConfSettings(settings.lndSettings)
    }

    private validateFeeSettings(settings: FullSettings): void {
        const { serviceFeeSettings, lndSettings } = settings
        const serviceFeeBps = serviceFeeSettings.serviceFeeBps
        const routingFeeLimitBps = lndSettings.routingFeeLimitBps
        const serviceFeeFloor = serviceFeeSettings.serviceFeeFloor
        const routingFeeFloor = lndSettings.routingFeeFloor

        if (routingFeeLimitBps > serviceFeeBps) {
            throw new Error(`ROUTING_FEE_LIMIT_BPS (${routingFeeLimitBps}) must be <= SERVICE_FEE_BPS (${serviceFeeBps}) to ensure Pub keeps a spread`)
        }
        if (routingFeeFloor > serviceFeeFloor) {
            throw new Error(`ROUTING_FEE_FLOOR_SATS (${routingFeeFloor}) must be <= SERVICE_FEE_FLOOR_SATS (${serviceFeeFloor}) to ensure Pub keeps a spread`)
        }
    }

    getStorageSettings(): StorageSettings {
        return this.storage.getStorageSettings()
    }

    getSettings(): FullSettings {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        return this.settings
    }

    async updateDefaultAppName(name: string, txId?: string): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (name === this.settings.serviceSettings.defaultAppName) {
            return false
        }
        if (!!process.env.DEFAULT_APP_NAME) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("DEFAULT_APP_NAME", name, txId)
        if (!txId) {
            this.settings.serviceSettings.defaultAppName = name
        }
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateRelayUrl(url: string): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (url === this.settings.nostrRelaySettings.relays[0]) {
            return false
        }
        if (isEnvLocked(ADMIN_RELAY_ENV)) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("NOSTR_RELAYS", url)
        this.settings.nostrRelaySettings.relays = [url]
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateDisableLiquidityProvider(disable: boolean): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (disable === this.settings.liquiditySettings.disableLiquidityProvider) {
            return false
        }
        if (!!process.env.DISABLE_LIQUIDITY_PROVIDER) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("DISABLE_LIQUIDITY_PROVIDER", disable ? "true" : "false")
        this.settings.liquiditySettings.disableLiquidityProvider = disable
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateDisableNewAccounts(disable: boolean): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (disable === this.settings.serviceSettings.disableNewAccounts) {
            return false
        }
        if (!!process.env.DISABLE_NEW_ACCOUNTS) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("DISABLE_NEW_ACCOUNTS", disable ? "true" : "false")
        this.settings.serviceSettings.disableNewAccounts = disable
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateLspChannelThreshold(threshold: number): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (threshold === this.settings.lspSettings.channelThreshold) {
            return false
        }
        if (!!process.env.LSP_CHANNEL_THRESHOLD) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("LSP_CHANNEL_THRESHOLD", String(threshold))
        this.settings.lspSettings.channelThreshold = threshold
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }



    async updateRemoteBackup(remote: RemoteBackupConfig): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        assertRemoteBackup(remote)
        if (isRemoteBackupEnvLocked()) {
            return false
        }
        const current = this.settings.backupSettings
        const next = backupSettingsFromRemote(current, remote)
        const changed = changedRemoteBackupSettings(current, next)
        if (changed.length === 0) {
            return false
        }
        // Persist the mode and its credentials together, including on a switch from cloud.
        await this.storage.StartTransaction(async tx => {
            for (const { env, field } of changed) {
                await this.storage.settingsStorage.setDbEnvIFNeeded(env, String(next[field]), tx)
            }
        }, "update remote backup")
        this.settings.backupSettings = next
        if (next.remote !== "disabled" || next.localPath.trim()) {
            void this.backupManager?.uploadAllTables()
        }
        return true
    }

    async markWizardConfigured(): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (this.settings.serviceSettings.wizardConfigured) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("WIZARD_CONFIGURED", "true")
        this.settings.serviceSettings.wizardConfigured = true
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateSkipSanityCheck(skip: boolean): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        if (skip === this.settings.serviceSettings.skipSanityCheck) {
            return false
        }
        if (!!process.env.SKIP_SANITY_CHECK) {
            return false
        }
        await this.storage.settingsStorage.setDbEnvIFNeeded("SKIP_SANITY_CHECK", skip ? "true" : "false")
        this.settings.serviceSettings.skipSanityCheck = skip
        void this.backupManager?.notifyBackupTable('admin_settings')
        return true
    }

    async updateOnchainConfTiers(tiers: OnchainConfTiers): Promise<boolean> {
        if (!this.settings) {
            throw new Error("Settings not initialized")
        }
        assertOnchainConfSettings(tiers)
        const current = this.settings.lndSettings
        const updates: { envKey: string, field: keyof OnchainConfTiers, value: number }[] = [
            { envKey: "ONCHAIN_TIER1_LIMIT_SATS", field: "tier1LimitSats", value: tiers.tier1LimitSats },
            { envKey: "ONCHAIN_TIER1_CONFS", field: "tier1Confs", value: tiers.tier1Confs },
            { envKey: "ONCHAIN_TIER2_LIMIT_SATS", field: "tier2LimitSats", value: tiers.tier2LimitSats },
            { envKey: "ONCHAIN_TIER2_CONFS", field: "tier2Confs", value: tiers.tier2Confs },
            { envKey: "ONCHAIN_TIER3_CONFS", field: "tier3Confs", value: tiers.tier3Confs },
        ]
        let changed = false
        for (const { envKey, field, value } of updates) {
            if (value === current[field]) {
                continue
            }
            if (!!process.env[envKey]) {
                continue
            }
            await this.storage.settingsStorage.setDbEnvIFNeeded(envKey, String(value))
            current[field] = value
            changed = true
        }
        if (changed) {
            void this.backupManager?.notifyBackupTable('admin_settings')
        }
        return changed
    }
}

type FullSettings = {
    lndNodeSettings: LndNodeSettings
    lndSettings: LndSettings
    liquiditySettings: LiquiditySettings
    watchDogSettings: WatchdogSettings,
    nostrRelaySettings: NostrRelaySettings,
    serviceFeeSettings: ServiceFeeSettings,
    serviceSettings: ServiceSettings,
    lspSettings: LSPSettings,
    swapsSettings: SwapsSettings,
    backupSettings: BackupSettings
}