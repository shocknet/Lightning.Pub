import type { BackupSettings } from "./settings.js"

export const ADMIN_NODE_NAME_ENV = "DEFAULT_APP_NAME"
export const ADMIN_AUTOMATION_ENV = "DISABLE_LIQUIDITY_PROVIDER"
export const ADMIN_DISABLE_NEW_ACCOUNTS_ENV = "DISABLE_NEW_ACCOUNTS"
export const ADMIN_RELAY_ENV = "NOSTR_RELAYS"
export const ADMIN_LSP_THRESHOLD_ENV = "LSP_CHANNEL_THRESHOLD"
export const ADMIN_TIER1_LIMIT_ENV = "ONCHAIN_TIER1_LIMIT_SATS"
export const ADMIN_TIER1_CONFS_ENV = "ONCHAIN_TIER1_CONFS"
export const ADMIN_TIER2_LIMIT_ENV = "ONCHAIN_TIER2_LIMIT_SATS"
export const ADMIN_TIER2_CONFS_ENV = "ONCHAIN_TIER2_CONFS"
export const ADMIN_TIER3_CONFS_ENV = "ONCHAIN_TIER3_CONFS"
export const MAX_NODE_NAME_LEN = 64
export const DEFAULT_LSP_CHANNEL_THRESHOLD = 500_000
export const MAX_LSP_CHANNEL_THRESHOLD = 100_000_000_000

export const isEnvLocked = (key: string) => !!process.env[key]

export const DEFAULT_SFTP_PORT = 22
const MAX_PORT = 65535

/** Shared shape of the wizard and admin RemoteBackup messages. */
export type RemoteBackupConfig = {
    enabled: boolean
    host: string
    port: number
    user: string
    pass: string
    host_fingerprint: string
}

type RemoteBackupField = Exclude<keyof BackupSettings, 'localPath'>
export const REMOTE_BACKUP_SETTINGS: { env: string, field: RemoteBackupField }[] = [
    { env: "BACKUP_REMOTE", field: "remote" },
    { env: "BACKUP_SFTP_HOST", field: "sftpHost" },
    { env: "BACKUP_SFTP_PORT", field: "sftpPort" },
    { env: "BACKUP_SFTP_USER", field: "sftpUser" },
    { env: "BACKUP_SFTP_PASS", field: "sftpPass" },
    { env: "BACKUP_SFTP_HOST_FINGERPRINT", field: "sftpHostFingerprint" },
]

export const isRemoteBackupEnvLocked = () => REMOTE_BACKUP_SETTINGS.some(s => isEnvLocked(s.env))

export const changedRemoteBackupSettings = (current: BackupSettings, next: BackupSettings) =>
    REMOTE_BACKUP_SETTINGS.filter(s => current[s.field] !== next[s.field])

export const remoteBackupFromSettings = (bs: BackupSettings): RemoteBackupConfig => {
    const custom = bs.remote === "sftp"
    return {
        enabled: bs.remote !== "disabled",
        host: custom ? bs.sftpHost : "",
        port: custom ? bs.sftpPort : DEFAULT_SFTP_PORT,
        user: custom ? bs.sftpUser : "",
        pass: "",
        host_fingerprint: custom ? bs.sftpHostFingerprint : "",
    }
}

/** An empty host selects the Lightning.Pub server; stored custom SFTP values are kept for switching back. */
export const backupSettingsFromRemote = (current: BackupSettings, remote: RemoteBackupConfig): BackupSettings => {
    const host = remote.host.trim()
    const user = remote.user.trim()
    const custom = remote.enabled && host !== ""
    if (!custom) {
        return { ...current, remote: remote.enabled ? "cloud" : "disabled" }
    }
    const sameLogin = current.remote === "sftp" && current.sftpHost === host && current.sftpUser === user
    return {
        ...current,
        remote: "sftp",
        sftpHost: host,
        sftpPort: remote.port || DEFAULT_SFTP_PORT,
        sftpUser: user,
        sftpPass: remote.pass === "" && sameLogin ? current.sftpPass : remote.pass,
        sftpHostFingerprint: remote.host_fingerprint.trim(),
    }
}

export const isValidRemoteBackup = (remote: RemoteBackupConfig) => {
    const host = remote.host.trim()
    if (!remote.enabled || host === "") return true
    if (/\s/.test(host)) return false
    return Number.isSafeInteger(remote.port) && remote.port >= 0 && remote.port <= MAX_PORT
}

export const assertRemoteBackup = (remote: RemoteBackupConfig) => {
    if (!isValidRemoteBackup(remote)) {
        throw new Error("remote backup needs a host without spaces and a port between 1 and 65535")
    }
}

export type OnchainConfTiers = {
    tier1LimitSats: number
    tier1Confs: number
    tier2LimitSats: number
    tier2Confs: number
    tier3Confs: number
}

export const isValidOnchainConfSettings = (tiers: OnchainConfTiers) => {
    const { tier1LimitSats, tier1Confs, tier2LimitSats, tier2Confs, tier3Confs } = tiers
    if (![tier1LimitSats, tier1Confs, tier2LimitSats, tier2Confs, tier3Confs].every(Number.isSafeInteger)) {
        return false
    }
    if (tier1LimitSats < 0 || tier2LimitSats < 0) {
        return false
    }
    if (tier1LimitSats > tier2LimitSats) {
        return false
    }
    if (tier1Confs < 1 || tier1Confs > tier2Confs || tier2Confs > tier3Confs) {
        return false
    }
    return true
}

export const assertOnchainConfSettings = (tiers: OnchainConfTiers) => {
    if (!isValidOnchainConfSettings(tiers)) {
        throw new Error("onchain conf tiers must have non-negative limits with tier1 <= tier2, and confs >= 1 non-decreasing across tiers")
    }
}

/** User-facing "use automation" is the inverse of DISABLE_LIQUIDITY_PROVIDER. Default (no env): on. */
export const automationEnabled = (disableLiquidityProvider: boolean) => !disableLiquidityProvider

export const disableLiquidityFromAutomation = (automate: boolean) => !automate

/** 0 skips auto LSP channel buys in shouldOpenChannel. */
export const lspAutoBuyEnabled = (threshold: number) => threshold > 0

export const persistLspThreshold = (autoBuy: boolean, threshold: number) => {
    if (!autoBuy) return 0
    return threshold > 0 ? threshold : DEFAULT_LSP_CHANNEL_THRESHOLD
}

export const isValidLspThreshold = (threshold: number) =>
    Number.isSafeInteger(threshold) && threshold >= 0 && threshold <= MAX_LSP_CHANNEL_THRESHOLD

export const assertLspThreshold = (threshold: number) => {
    if (!isValidLspThreshold(threshold)) {
        throw new Error("LSP channel threshold must be 0 or a sat amount")
    }
}

export const defaultAppCandidates = (defaultAppName: string) => {
    const fallbacks = ["wallet", "wallet-test"].filter(name => name !== defaultAppName)
    return [defaultAppName, ...fallbacks]
}

export const pickDefaultApp = <T extends { name: string }>(apps: T[], defaultAppName: string): T | undefined => {
    for (const name of defaultAppCandidates(defaultAppName)) {
        const match = apps.find(app => app.name === name)
        if (match) return match
    }
}

/** First-run UI defaults apply until wizard config is submitted.
 * Non-blocking startup creates a default app (and owner user), so IsDbClean() is false. */
export const wizardFirstRun = (opts: {
    hasOngoingRecovery: boolean
    wizardConfigured: boolean
    dbClean: boolean
    wizardNonBlocking: boolean
}): boolean => {
    if (opts.hasOngoingRecovery || opts.wizardConfigured) return false
    return opts.dbClean || opts.wizardNonBlocking
}

export { assertAvatarUrl, isHttpsAvatarUrl, trimAvatarUrl } from "../helpers/httpsAvatarUrl.js"

export const trimNodeName = (name: string) => name.trim()

export const isValidNodeName = (name: string) => {
    const trimmed = trimNodeName(name)
    return trimmed.length > 0 && trimmed.length <= MAX_NODE_NAME_LEN
}

export const assertNodeName = (name: string) => {
    if (!isValidNodeName(name)) {
        throw new Error("node name must be 1-64 characters")
    }
}

export type EnrollState = 'open' | 'invite_only' | 'closed'

export const isValidEnrollState = (value: unknown): value is EnrollState =>
    value === 'open' || value === 'invite_only' || value === 'closed'

export const assertEnrollState = (value: string): EnrollState => {
    if (!isValidEnrollState(value)) {
        throw new Error("enroll_state must be 'open', 'invite_only', or 'closed'")
    }
    return value
}

export const enrollStateFromFlags = (disableNewAccounts: boolean, allowUserCreation: boolean): EnrollState =>
    disableNewAccounts ? 'closed' : allowUserCreation ? 'open' : 'invite_only'
