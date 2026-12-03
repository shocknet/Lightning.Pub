import { nip19 } from 'nostr-tools'
import { getLogger, PubLogger } from "../helpers/logger.js"
import Storage from "../storage/index.js"
import { BackupManager } from "../backup/backupManager.js"
import { LiquidityProvider } from "./liquidityProvider.js"
import SettingsManager from "./settingsManager.js"
import { encodeProviderNprofile } from "./settings.js"
import { pickDefaultApp } from "./adminNodeSettings.js"

const { nprofileEncode } = nip19

export type RotateDefaultAppNostrKeysResult = {
    privateKey: string
    publicKey: string
    appId: string
    name: string
    previousPublicKey: string
    nprofile: string
    providerNprofile?: string
}

export type RotateDefaultAppNostrKeysDeps = {
    storage: Storage
    settings: SettingsManager
    backupManager: BackupManager
    liquidityProvider: LiquidityProvider
    log?: PubLogger
}

export const rotateDefaultAppNostrKeys = async (
    deps: RotateDefaultAppNostrKeysDeps,
): Promise<RotateDefaultAppNostrKeysResult> => {
    const log = deps.log || getLogger({ component: "rotateNostrKeys" })
    const defaultAppName = deps.settings.getSettings().serviceSettings.defaultAppName
    const apps = await deps.storage.applicationStorage.GetApplications()
    const app = pickDefaultApp(apps, defaultAppName)
    if (!app) {
        throw new Error(`default application ${defaultAppName} not found`)
    }
    if (!app.nostr_private_key || !app.nostr_public_key) {
        throw new Error(`application ${app.name} has no nostr keys to rotate`)
    }

    const previousPublicKey = app.nostr_public_key
    const isSelfLp = previousPublicKey === deps.settings.getSettings().liquiditySettings.liquidityProviderPub
    if (isSelfLp && !!process.env.PROVIDER_NPROFILE) {
        throw new Error("PROVIDER_NPROFILE is set in the environment; unset it before rotating the bootstrap liquidity provider key")
    }

    const rotated = await deps.storage.applicationStorage.RotateApplicationKeys(app)
    deps.backupManager.notifyBackupTable('applications')

    let providerNprofile: string | undefined
    if (isSelfLp) {
        const providerRelayUrl = deps.settings.getSettings().liquiditySettings.providerRelayUrl
        providerNprofile = encodeProviderNprofile(rotated.publicKey, providerRelayUrl)
        await deps.settings.updateProviderNprofile(providerNprofile)
        const retargeted = await deps.storage.liquidityStorage.RetargetTrackedProviderPubkey(
            'lnPub',
            previousPublicKey,
            rotated.publicKey,
        )
        if (retargeted) {
            deps.backupManager.notifyBackupTable('tracked_providers')
        }
        deps.liquidityProvider.syncAfterSettingsChange()
    }

    const relays = deps.settings.getSettings().nostrRelaySettings.relays
    const nprofile = nprofileEncode({ pubkey: rotated.publicKey, relays })
    log("rotated application nostr keys", {
        appId: rotated.appId,
        name: rotated.name,
        previousPublicKey,
        publicKey: rotated.publicKey,
        nprofile,
        providerNprofile,
        retargetedSelfLp: isSelfLp,
    })
    return {
        appId: rotated.appId,
        name: rotated.name,
        privateKey: rotated.privateKey,
        publicKey: rotated.publicKey,
        previousPublicKey,
        nprofile,
        providerNprofile,
    }
}
