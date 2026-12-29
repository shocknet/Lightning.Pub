import { EnvCacher, EnvMustBeNonEmptyString, EnvMustBeInteger, chooseEnv, chooseEnvBool, chooseEnvInt } from '../helpers/envParser.js'
import { DEFAULT_ENROLL_POW_BITS, ENROLL_MAX_DELTA_MS } from '../CLINK/clinkConstants.js'
import { DEFAULT_LSP_CHANNEL_THRESHOLD } from "./adminNodeSettings.js"
import os from 'os'
import path from 'path'
import { nip19 } from '@shocknet/clink-sdk'
import { getBootstrapMigrations, getDeprecatedBootstrapPubkeys } from './bootstrapRotation.js'

export type ServiceFeeSettings = {
    serviceFee: number
    serviceFeeBps: number
    serviceFeeFloor: number
    userToUserFee: number
    rootToUserFee: number
}

export const LoadServiceFeeSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): ServiceFeeSettings => {
    const oldServiceFeeBps = chooseEnvInt("OUTGOING_INVOICE_FEE_USER_BPS", dbEnv, 60, addToDb)
    const serviceFeeBps = chooseEnvInt("SERVICE_FEE_BPS", dbEnv, oldServiceFeeBps, addToDb)
    const oldRoutingFeeFloor = chooseEnvInt('OUTBOUND_MAX_FEE_EXTRA_SATS', dbEnv, 10, addToDb)
    const serviceFeeFloor = chooseEnvInt("SERVICE_FEE_FLOOR_SATS", dbEnv, oldRoutingFeeFloor, addToDb)
    return {
        serviceFeeBps,
        serviceFee: serviceFeeBps / 10000,
        serviceFeeFloor,
        userToUserFee: chooseEnvInt("TX_FEE_INTERNAL_USER_BPS", dbEnv, 0, addToDb) / 10000,
        rootToUserFee: chooseEnvInt("TX_FEE_INTERNAL_ROOT_BPS", dbEnv, 0, addToDb) / 10000,
    }
}

export type ServiceSettings = {
    servicePort: number
    recordPerformance: boolean
    skipSanityCheck: boolean
    eventLogMaxEntries: number
    wizard: boolean
    wizardNonBlocking: boolean
    wizardConfigured: boolean
    bridgeUrl: string,
    shockPushBaseUrl: string

    serviceUrl: string
    disableExternalPayments: boolean
    defaultAppName: string
    lnurlMetaText: string,
    allowHttpUpgrade: boolean
    disableNewAccounts: boolean
    requireInviteToReceive: boolean


}

export const LoadServiceSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): ServiceSettings => {
    const port = chooseEnvInt("PORT", dbEnv, 1776, addToDb)
    const eventLogMaxEntries = chooseEnvInt("EVENT_LOG_MAX_ENTRIES", dbEnv, 10000, addToDb)
    if (eventLogMaxEntries < 0) {
        throw new Error("EVENT_LOG_MAX_ENTRIES must be >= 0 (0 = unlimited)")
    }
    return {
        serviceUrl: chooseEnv("SERVICE_URL", dbEnv, `http://localhost:${port}`, addToDb),
        servicePort: port,
        recordPerformance: chooseEnvBool("RECORD_PERFORMANCE", dbEnv, false, addToDb),
        skipSanityCheck: chooseEnvBool("SKIP_SANITY_CHECK", dbEnv, false, addToDb),
        eventLogMaxEntries,
        disableExternalPayments: chooseEnvBool("DISABLE_EXTERNAL_PAYMENTS", dbEnv, false, addToDb),
        wizard: chooseEnvBool("WIZARD", dbEnv, false, addToDb),
        wizardNonBlocking: chooseEnvBool("WIZARD_NON_BLOCKING", dbEnv, false, addToDb),
        wizardConfigured: chooseEnvBool("WIZARD_CONFIGURED", dbEnv, false, addToDb),
        defaultAppName: chooseEnv("DEFAULT_APP_NAME", dbEnv, "wallet", addToDb),
        lnurlMetaText: chooseEnv("LNURL_META_TEXT", dbEnv, "LNURL via Lightning.pub", addToDb),
        bridgeUrl: chooseEnv("BRIDGE_URL", dbEnv, "https://shockwallet.app", addToDb),
        allowHttpUpgrade: chooseEnvBool("ALLOW_HTTP_UPGRADE", dbEnv, false, addToDb),
        shockPushBaseUrl: chooseEnv("SHOCK_PUSH_URL", dbEnv, "", addToDb),
        disableNewAccounts: chooseEnvBool("DISABLE_NEW_ACCOUNTS", dbEnv, false, addToDb),
        requireInviteToReceive: chooseEnvBool("REQUIRE_INVITE_TO_RECEIVE", dbEnv, false, addToDb),
    }
}

export type BitcoinCoreSettings = {
    port: number
    user: string
    pass: string
}

export type LndNodeSettings = {
    lndAddr: string // cold setting
    lndCertPath: string // cold setting
    lndMacaroonPath: string // cold setting
}
const networks = ['mainnet', 'testnet', 'regtest'] as const
export type BTCNetwork = (typeof networks)[number]
export type LndSettings = {

    routingFeeLimitBps: number
    routingFeeFloor: number
    tier1LimitSats: number
    tier1Confs: number
    tier2LimitSats: number
    tier2Confs: number
    tier3Confs: number
    mockLnd: boolean
    network: BTCNetwork
}

const resolveHome = (filepath: string) => {
    let homeDir;
    if (process.env.SUDO_USER) {
        homeDir = path.join('/home', process.env.SUDO_USER);
    } else {
        homeDir = os.homedir();
    }
    return path.join(homeDir, filepath);
}

const lndDir = () => {
    if (os.platform() === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'Lnd');
    }
    return resolveHome('/.lnd');
}

export const LoadLndNodeSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): LndNodeSettings => {
    return {
        lndAddr: chooseEnv('LND_ADDRESS', dbEnv, "127.0.0.1:10009", addToDb),
        lndCertPath: chooseEnv('LND_CERT_PATH', dbEnv, path.join(lndDir(), "tls.cert"), addToDb),
        lndMacaroonPath: chooseEnv('LND_MACAROON_PATH', dbEnv, path.join(lndDir(), "data", "chain", "bitcoin", "mainnet", "admin.macaroon"), addToDb),
    }
}

export const LoadLndSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): LndSettings => {
    const network = chooseEnv('BTC_NETWORK', dbEnv, 'mainnet', addToDb) as BTCNetwork
    const oldRoutingFeeFloor = chooseEnvInt('OUTBOUND_MAX_FEE_EXTRA_SATS', dbEnv, 5, addToDb)
    const routingFeeFloor = chooseEnvInt('ROUTING_FEE_FLOOR_SATS', dbEnv, oldRoutingFeeFloor, addToDb)
    const routingFeeLimitBps = chooseEnvInt('ROUTING_FEE_LIMIT_BPS', dbEnv, 50, addToDb)
    return {
        routingFeeLimitBps,
        routingFeeFloor,
        tier1LimitSats: chooseEnvInt('ONCHAIN_TIER1_LIMIT_SATS', dbEnv, 1_000_000, addToDb),
        tier1Confs: chooseEnvInt('ONCHAIN_TIER1_CONFS', dbEnv, 1, addToDb),
        tier2LimitSats: chooseEnvInt('ONCHAIN_TIER2_LIMIT_SATS', dbEnv, 100_000_000, addToDb),
        tier2Confs: chooseEnvInt('ONCHAIN_TIER2_CONFS', dbEnv, 2, addToDb),
        tier3Confs: chooseEnvInt('ONCHAIN_TIER3_CONFS', dbEnv, 3, addToDb),
        mockLnd: false,
        network: networks.includes(network) ? network : 'mainnet'
    }
}

export type NostrRelaySettings = {
    relays: string[],
    maxEventContentLength: number
    enrollPowBits: number
    enrollMaxDeltaMs: number
    beaconWebsite: string
    beaconDescription: string
    operatorNpub: string
}

export const LoadNostrRelaySettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): NostrRelaySettings => {
    const relaysEnv = chooseEnv("NOSTR_RELAYS", dbEnv, "wss://relay.lightning.pub", addToDb);
    const maxEventContentLength = chooseEnvInt("NOSTR_MAX_EVENT_CONTENT_LENGTH", dbEnv, 40000, addToDb)
    const enrollPowBits = chooseEnvInt("ENROLL_POW_BITS", dbEnv, DEFAULT_ENROLL_POW_BITS, addToDb)
    const enrollMaxDeltaMs = chooseEnvInt("ENROLL_MAX_DELTA_MS", dbEnv, ENROLL_MAX_DELTA_MS, addToDb)
    return {
        relays: relaysEnv.split(' '),
        maxEventContentLength,
        enrollPowBits: Math.min(32, Math.max(0, enrollPowBits)),
        enrollMaxDeltaMs: Math.min(300_000, Math.max(1_000, enrollMaxDeltaMs)),
        beaconWebsite: chooseEnv("BEACON_WEBSITE", dbEnv, "", addToDb).trim(),
        beaconDescription: chooseEnv("BEACON_DESCRIPTION", dbEnv, "", addToDb).trim(),
        operatorNpub: chooseEnv("OPERATOR_NPUB", dbEnv, "", addToDb).trim(),
    }
}

export type WatchdogSettings = {
    maxDiffSats: number // hot setting
    disabled: boolean // hot setting
}
export const LoadWatchdogSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): WatchdogSettings => {
    return {
        maxDiffSats: chooseEnvInt("WATCHDOG_MAX_DIFF_SATS", dbEnv, 0, addToDb),
        disabled: chooseEnvBool("DISABLE_WATCHDOG", dbEnv, false, addToDb)
    }
}

export type LSPSettings = {
    olympusServiceUrl: string // hot setting
    voltageServiceUrl: string // unused?
    flashsatsServiceUrl: string // hot setting
    megalithServiceUrl: string // hot setting
    bootstrapPeer: string
    channelThreshold: number // hot setting
    maxRelativeFee: number // hot setting
}

export const LoadLSPSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): LSPSettings => {
    const olympusServiceUrl = chooseEnv("OLYMPUS_LSP_URL", dbEnv, "https://lsps1.zeuslsp.com/api/v1", addToDb)
    const voltageServiceUrl = chooseEnv("VOLTAGE_LSP_URL", dbEnv, "https://lsp.voltageapi.com/api/v1", addToDb)
    const flashsatsServiceUrl = chooseEnv("FLASHSATS_LSP_URL", dbEnv, "https://lsp.flashsats.xyz/lsp/channel", addToDb)
    const megalithServiceUrl = chooseEnv("MEGALITH_LSP_URL", dbEnv, "https://megalithic.me/api/lsps1/v1", addToDb)
    // An explicitly empty value disables on-chain bootstrap while keeping local leases available.
    const bootstrapPeer = process.env.LSP_BOOTSTRAP_PEER?.trim() ?? "0301c3924df01f1a376ab20ce9273ee2c4a1f2354c3400e6357d3d4144981ae728@5.161.58.236:9735"
    const channelThreshold = chooseEnvInt("LSP_CHANNEL_THRESHOLD", dbEnv, DEFAULT_LSP_CHANNEL_THRESHOLD, addToDb)
    const maxRelativeFee = chooseEnvInt("LSP_MAX_FEE_BPS", dbEnv, 350, addToDb) / 10000
    return { olympusServiceUrl, voltageServiceUrl, channelThreshold, maxRelativeFee, flashsatsServiceUrl, megalithServiceUrl, bootstrapPeer }

}

export type LiquiditySettings = {

    liquidityProviderPub: string // cold setting
    useOnlyLiquidityProvider: boolean // hot setting
    disableLiquidityProvider: boolean // hot setting
    providerRelayUrl: string
}

export type LiquiditySettingsOptions = {
    trackedPubProviders?: string[]
    defaultProviderNprofile?: string
    releaseBootstrapMigration?: string
}

const resolveDeprecatedTrackedProvider = (
    trackedDeprecatedPub: string,
    migrations: ReturnType<typeof getBootstrapMigrations>,
    dbEnv: Record<string, string | undefined>,
    addToDb?: EnvCacher,
) => {
    const repoint = migrations.get(trackedDeprecatedPub)
    if (repoint && dbEnv.PROVIDER_NPROFILE !== repoint.nprofile) {
        addToDb?.("PROVIDER_NPROFILE", repoint.nprofile)
    }
    return {
        liquidityProviderPub: repoint?.pubkey ?? trackedDeprecatedPub,
        providerRelayUrl: repoint?.relayUrl ?? "",
    }
}

export const LoadLiquiditySettingsFromEnv = (
    dbEnv: Record<string, string | undefined>,
    addToDb?: EnvCacher,
    opts?: LiquiditySettingsOptions,
): LiquiditySettings => {
    const deprecatedPubkeys = getDeprecatedBootstrapPubkeys()
    const migrations = getBootstrapMigrations(opts?.releaseBootstrapMigration)
    const explicitEnv = process.env.PROVIDER_NPROFILE?.trim()
    const savedProfile = dbEnv.PROVIDER_NPROFILE?.trim()
    const trackedDeprecatedPub = opts?.trackedPubProviders?.find(pub => deprecatedPubkeys.has(pub))
    const configuredNprofile = explicitEnv || savedProfile || opts?.defaultProviderNprofile

    const resolved = (!explicitEnv && !savedProfile && trackedDeprecatedPub)
        ? resolveDeprecatedTrackedProvider(trackedDeprecatedPub, migrations, dbEnv, addToDb)
        : configuredNprofile
            ? resolveConfiguredProvider(
                configuredNprofile,
                { explicitEnv, savedProfile, deprecatedPubkeys, migrations, dbEnv, addToDb },
            )
            : { liquidityProviderPub: "", providerRelayUrl: "" }

    const disableLiquidityProvider = chooseEnvBool("DISABLE_LIQUIDITY_PROVIDER", dbEnv, false, addToDb)
        || resolved.liquidityProviderPub === "null"
    const useOnlyLiquidityProvider = chooseEnvBool("USE_ONLY_LIQUIDITY_PROVIDER", dbEnv, false, addToDb)

    return {
        liquidityProviderPub: resolved.liquidityProviderPub,
        useOnlyLiquidityProvider,
        disableLiquidityProvider,
        providerRelayUrl: resolved.providerRelayUrl,
    }
}

const resolveConfiguredProvider = (
    providerNprofile: string,
    ctx: {
        explicitEnv?: string
        savedProfile?: string
        deprecatedPubkeys: ReadonlySet<string>
        migrations: ReturnType<typeof getBootstrapMigrations>
        dbEnv: Record<string, string | undefined>
        addToDb?: EnvCacher
    },
) => {
    const configuredProvider = decodeNprofile(providerNprofile)
    const deprecatedProvider = ctx.deprecatedPubkeys.has(configuredProvider.liquidityProviderPub)
    const repoint = ctx.migrations.get(configuredProvider.liquidityProviderPub)
    const effectiveProfile = repoint?.nprofile ?? providerNprofile
    const shouldPersistDefault = !ctx.savedProfile && !deprecatedProvider
    if ((repoint || ctx.explicitEnv || shouldPersistDefault) && ctx.dbEnv.PROVIDER_NPROFILE !== effectiveProfile) {
        ctx.addToDb?.("PROVIDER_NPROFILE", effectiveProfile)
    }
    return {
        liquidityProviderPub: repoint?.pubkey ?? configuredProvider.liquidityProviderPub,
        providerRelayUrl: deprecatedProvider ? repoint?.relayUrl ?? "" : configuredProvider.providerRelayUrl,
    }
}

const decodeNprofile = (nprofile: string) => {
    const decoded = nip19.decode(nprofile)
    if (decoded.type !== 'nprofile') {
        throw new Error("PROVIDER_NPROFILE must be a valid nprofile")
    }
    if (!decoded.data.pubkey) {
        throw new Error("PROVIDER_NPROFILE must contain a pubkey")
    }
    if (!decoded.data.relays || decoded.data.relays.length === 0) {
        throw new Error("PROVIDER_NPROFILE must contain at least one relay")
    }
    return { liquidityProviderPub: decoded.data.pubkey, providerRelayUrl: decoded.data.relays[0] }
}

export type SwapsSettings = {
    boltzHttpUrl: string
    boltzWebSocketUrl: string
    boltsHttpUrlAlt: string
    boltsWebSocketUrlAlt: string
    enableSwaps: boolean
}

export const LoadSwapsSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): SwapsSettings => {
    return {
        boltzHttpUrl: chooseEnv("BOLTZ_HTTP_URL", dbEnv, "https://satsrouting.exchange", addToDb),
        boltzWebSocketUrl: chooseEnv("BOLTZ_WEBSOCKET_URL", dbEnv, "wss://satsrouting.exchange", addToDb),
        boltsHttpUrlAlt: chooseEnv("BOLTZ_HTTP_URL_ALT", dbEnv, "", addToDb),
        boltsWebSocketUrlAlt: chooseEnv("BOLTZ_WEBSOCKET_URL_ALT", dbEnv, "", addToDb),
        enableSwaps: chooseEnvBool("ENABLE_SWAPS", dbEnv, true, addToDb),
    }
}

export type BackupSettings = {
    remote: "cloud" | "sftp" | "disabled"
    sftpHost: string
    sftpUser: string
    sftpPass: string
    sftpPort: number
    sftpHostFingerprint: string
    localPath: string
}

export const LoadBackupSettingsFromEnv = (dbEnv: Record<string, string | undefined>, addToDb?: EnvCacher): BackupSettings => {
    const remote = chooseEnv("BACKUP_REMOTE", dbEnv, "disabled", addToDb).trim().toLowerCase()
    if (remote !== "cloud" && remote !== "sftp" && remote !== "disabled") {
        throw new Error("BACKUP_REMOTE must be cloud, sftp, or disabled")
    }
    const sftpHost = chooseEnv("BACKUP_SFTP_HOST", dbEnv, "", addToDb).trim()
    const sftpPort = remote === "sftp"
        ? Number(chooseEnv("BACKUP_SFTP_PORT", dbEnv, "22", addToDb))
        : chooseEnvInt("BACKUP_SFTP_PORT", dbEnv, 22, addToDb)
    if (remote === "sftp") {
        if (!sftpHost || /\s/.test(sftpHost)) throw new Error("BACKUP_REMOTE=sftp requires BACKUP_SFTP_HOST without spaces")
        if (!Number.isSafeInteger(sftpPort) || sftpPort < 1 || sftpPort > 65535) {
            throw new Error("BACKUP_SFTP_PORT must be between 1 and 65535")
        }
    }
    return {
        remote,
        sftpHost,
        sftpUser: chooseEnv("BACKUP_SFTP_USER", dbEnv, "", addToDb),
        sftpPass: chooseEnv("BACKUP_SFTP_PASS", dbEnv, "", addToDb),
        sftpPort,
        sftpHostFingerprint: chooseEnv("BACKUP_SFTP_HOST_FINGERPRINT", dbEnv, "", addToDb),
        localPath: chooseEnv("BACKUP_LOCAL_PATH", dbEnv, "", addToDb),
    }
}




export const LoadBobLndSettingsFromEnv = (): LndNodeSettings => {
    return {
        lndAddr: EnvMustBeNonEmptyString("LND_BOB_ADDR"),
        lndCertPath: EnvMustBeNonEmptyString("LND_BOB_CERT_PATH"),
        lndMacaroonPath: EnvMustBeNonEmptyString("LND_BOB_MACAROON_PATH"),
    }
}

export const LoadCarolLndSettingsFromEnv = (): LndNodeSettings => {

    return {
        lndAddr: EnvMustBeNonEmptyString("LND_CAROL_ADDR"),
        lndCertPath: EnvMustBeNonEmptyString("LND_CAROL_CERT_PATH"),
        lndMacaroonPath: EnvMustBeNonEmptyString("LND_CAROL_MACAROON_PATH"),
    }
}

export const LoadDaveLndSettingsFromEnv = (): LndNodeSettings => {

    return {
        lndAddr: EnvMustBeNonEmptyString("LND_DAVE_ADDR"),
        lndCertPath: EnvMustBeNonEmptyString("LND_DAVE_CERT_PATH"),
        lndMacaroonPath: EnvMustBeNonEmptyString("LND_DAVE_MACAROON_PATH"),
    }
}

export const LoadEliotLndSettingsFromEnv = (): [LndNodeSettings, LndNodeSettings] => {
    return [
        {
            lndAddr: EnvMustBeNonEmptyString("LND_ELIOT_ADDR"),
            lndCertPath: EnvMustBeNonEmptyString("LND_ELIOT_CERT_PATH"),
            lndMacaroonPath: EnvMustBeNonEmptyString("LND_ELIOT_MACAROON_PATH"),
        },
        {
            lndAddr: EnvMustBeNonEmptyString("LND_ELIOT2_ADDR"),
            lndCertPath: EnvMustBeNonEmptyString("LND_ELIOT2_CERT_PATH"),
            lndMacaroonPath: EnvMustBeNonEmptyString("LND_ELIOT2_MACAROON_PATH"),
        }
    ]
}

export const LoadBitcoinCoreSettingsFromEnv = (): BitcoinCoreSettings => {
    return {
        port: EnvMustBeInteger("BITCOIN_CORE_PORT"),
        user: EnvMustBeNonEmptyString("BITCOIN_CORE_USER"),
        pass: EnvMustBeNonEmptyString("BITCOIN_CORE_PASS")
    }
}
