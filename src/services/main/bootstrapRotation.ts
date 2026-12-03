import { nip19 } from "nostr-tools"
import type Storage from "../storage/index.js"

const RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY = "76ed45f00cea7bac59d8d0b7d204848f5319d7b96c140ffb6fcbaaab0a13d44e"
const RELEASE_DEPRECATED_BOOTSTRAP_NPUB = nip19.npubEncode(RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY)
const RELEASE_BOOTSTRAP_MIGRATION = ""

export const getDeprecatedBootstrapPubkey = () => {
    const npub = process.env.DEPRECATED_BOOTSTRAP_NPUB?.trim() || RELEASE_DEPRECATED_BOOTSTRAP_NPUB
    const decoded = nip19.decode(npub)
    if (decoded.type !== "npub") throw new Error("DEPRECATED_BOOTSTRAP_NPUB must be an npub")
    return decoded.data
}

export const getDeprecatedBootstrapPubkeys = (): ReadonlySet<string> =>
    new Set([RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY, getDeprecatedBootstrapPubkey()])

export const isDeprecatedBootstrapPubkey = (pubkey: string | null | undefined): boolean =>
    !!pubkey && getDeprecatedBootstrapPubkeys().has(pubkey)

export const assertNoDeprecatedServiceKey = (
    apps: ReadonlyArray<{ nostr_public_key?: string | null; publicKey?: string | null }>,
) => {
    const deprecated = getDeprecatedBootstrapPubkeys()
    const hasDeprecated = apps.some(app => {
        const key = app.nostr_public_key ?? app.publicKey
        return !!key && deprecated.has(key)
    })
    if (hasDeprecated) {
        throw new Error("A local service key is deprecated. Run npm run rotate-service-key -- --help before starting Pub.")
    }
}

export const getBootstrapMigration = (deprecatedPubkey: string) => {
    const migration = (process.env.BOOTSTRAP_MIGRATION ?? RELEASE_BOOTSTRAP_MIGRATION).trim()
    if (!migration) return
    const [from, nprofile, extra] = migration.split("=").map(value => value.trim())
    if (!from || !nprofile || extra !== undefined) {
        throw new Error("BOOTSTRAP_MIGRATION must have the form old_npub=new_nprofile")
    }
    const source = nip19.decode(from)
    const target = nip19.decode(nprofile)
    if (source.type !== "npub" || source.data !== deprecatedPubkey) {
        throw new Error("BOOTSTRAP_MIGRATION must start with DEPRECATED_BOOTSTRAP_NPUB")
    }
    if (target.type !== "nprofile" || target.data.pubkey === deprecatedPubkey ||
        isDeprecatedBootstrapPubkey(target.data.pubkey) ||
        !target.data.relays?.length || target.data.relays.some(relay => !URL.canParse(relay) || !/^wss?:\/\//.test(relay))) {
        throw new Error("BOOTSTRAP_MIGRATION must point to a different nprofile with valid relay URLs")
    }
    return { nprofile, pubkey: target.data.pubkey, relayUrl: target.data.relays[0] }
}

export const applyBootstrapMigration = async (storage: Storage, providerPubkey: string) => {
    const deprecatedPubkey = getDeprecatedBootstrapPubkey()
    const migration = getBootstrapMigration(deprecatedPubkey)

    await storage.StartTransaction(async tx => {
        const apps = await storage.applicationStorage.GetApplications(tx)
        assertNoDeprecatedServiceKey(apps)
        if (migration && providerPubkey === migration.pubkey) {
            await storage.liquidityStorage.RotateTrackedPubProvider(deprecatedPubkey, migration.pubkey, tx)
        }
    }, "apply bootstrap migration")
}

export const isMatchingBootstrapProvider = (recordedProviderPubkey: string | null | undefined, activeProviderPubkey: string | null | undefined): boolean => {
    if (!recordedProviderPubkey || !activeProviderPubkey) return false
    if (recordedProviderPubkey === activeProviderPubkey) return true
    const deprecatedPubkey = getDeprecatedBootstrapPubkey()
    const migration = getBootstrapMigration(deprecatedPubkey)
    return !!migration && recordedProviderPubkey === deprecatedPubkey && activeProviderPubkey === migration.pubkey
}
