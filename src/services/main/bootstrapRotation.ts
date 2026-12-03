import { nip19 } from "nostr-tools"
import type Storage from "../storage/index.js"

const RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY = "76ed45f00cea7bac59d8d0b7d204848f5319d7b96c140ffb6fcbaaab0a13d44e"
const RELEASE_BOOTSTRAP_MIGRATION = "npub1wmk5tuqvafa6ckwc6zmaypyy3af3n4aeds2ql7m0ew42kzsn638q750vrm=nprofile1qyd8wumn8ghj7um5wfn8y7fwwd5x7cmt9ehx2arhdaexkqpqtdthkra4gxe6t4ts9v5cmcqyr38nythcaf2tx3jtru3therj2euq0q85v2"

type BootstrapMigration = { nprofile: string, pubkey: string, relayUrl: string }

const getConfiguredDeprecatedBootstrapPubkey = () => {
    const npub = process.env.DEPRECATED_BOOTSTRAP_NPUB?.trim()
    if (!npub) return RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY
    const decoded = nip19.decode(npub)
    if (decoded.type !== "npub") throw new Error("DEPRECATED_BOOTSTRAP_NPUB must be an npub")
    return decoded.data
}

export const getDeprecatedBootstrapPubkeys = (): ReadonlySet<string> =>
    new Set([RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY, getConfiguredDeprecatedBootstrapPubkey()])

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

const parseBootstrapMigration = (
    migration: string | undefined,
    expectedSource: string,
    setting: string,
    sourceSetting: string,
): BootstrapMigration | undefined => {
    migration = migration?.trim()
    if (!migration) return
    const [from, nprofile, extra] = migration.split("=").map(value => value.trim())
    if (!from || !nprofile || extra !== undefined) {
        throw new Error(`${setting} must have the form old_npub=new_nprofile`)
    }
    const source = nip19.decode(from)
    const target = nip19.decode(nprofile)
    if (source.type !== "npub" || source.data !== expectedSource) {
        throw new Error(`${setting} must start with ${sourceSetting}`)
    }
    if (target.type !== "nprofile" || isDeprecatedBootstrapPubkey(target.data.pubkey) ||
        !target.data.relays?.length || target.data.relays.some(relay => !URL.canParse(relay) || !/^wss?:\/\//.test(relay))) {
        throw new Error(`${setting} must point to a different nprofile with valid relay URLs`)
    }
    return { nprofile, pubkey: target.data.pubkey, relayUrl: target.data.relays[0] }
}

export const getBootstrapMigrations = (releaseMigration = RELEASE_BOOTSTRAP_MIGRATION): ReadonlyMap<string, BootstrapMigration> => {
    const configuredSource = getConfiguredDeprecatedBootstrapPubkey()
    const release = parseBootstrapMigration(
        releaseMigration, RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY, "RELEASE_BOOTSTRAP_MIGRATION", "the deprecated release npub",
    )
    const configured = parseBootstrapMigration(
        process.env.BOOTSTRAP_MIGRATION, configuredSource, "BOOTSTRAP_MIGRATION", "DEPRECATED_BOOTSTRAP_NPUB",
    )
    const migrations = new Map<string, BootstrapMigration>()
    if (release) migrations.set(RELEASE_DEPRECATED_BOOTSTRAP_PUBKEY, release)
    if (configured) migrations.set(configuredSource, configured)
    return migrations
}

export const applyBootstrapMigration = async (storage: Storage, providerPubkey: string) => {
    const migrations = getBootstrapMigrations()

    await storage.StartTransaction(async tx => {
        const apps = await storage.applicationStorage.GetApplications(tx)
        assertNoDeprecatedServiceKey(apps)
        for (const [source, migration] of migrations) {
            if (providerPubkey === migration.pubkey) {
                await storage.liquidityStorage.RotateTrackedPubProvider(source, migration.pubkey, tx)
            }
        }
    }, "apply bootstrap migration")
}

export const isMatchingBootstrapProvider = (recordedProviderPubkey: string | null | undefined, activeProviderPubkey: string | null | undefined): boolean => {
    if (!recordedProviderPubkey || !activeProviderPubkey) return false
    if (recordedProviderPubkey === activeProviderPubkey) return true
    return getBootstrapMigrations().get(recordedProviderPubkey)?.pubkey === activeProviderPubkey
}
