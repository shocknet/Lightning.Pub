import "../loadEnv.js"
import { chmodSync, mkdtempSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools"
import { hasOngoingRecoveryCheckpoint } from "../services/backup/restoreManager.js"
import { pickDefaultApp } from "../services/main/adminNodeSettings.js"
import { LoadNostrRelaySettingsFromEnv, LoadServiceSettingsFromEnv } from "../services/main/settings.js"
import { LoadDbSettingsFromEnv } from "../services/storage/db/db.js"
import { acquirePubInstanceLock, releasePubInstanceLock } from "../services/storage/instanceLock.js"

const SERVICE_KEY_ROTATION_RECORDS_KEY = "SERVICE_KEY_ROTATION_RECORDS"

type ApplicationIdentity = { serial_id: number, app_id: string, name: string, nostr_public_key?: string | null }
type ResolvedTarget = { serial_id: number, app_id: string, name: string, oldPubkey: string }
type ServiceKeyRotationRecord = {
    appId: string
    appName: string
    oldPubkey: string
    newPubkey: string
    relays: string[]
    rotatedAt: string
}
type SqliteHandle = {
    prepare(sql: string): {
        get(...params: unknown[]): unknown
        all(...params: unknown[]): unknown[]
        run(...params: unknown[]): { changes: number }
    }
    transaction<T>(fn: () => T): () => T
    backup(path: string): Promise<unknown>
    close(): void
}
const SqliteDatabase = createRequire(import.meta.url)("better-sqlite3") as {
    new (path: string, options: { readonly: boolean, fileMustExist: boolean }): SqliteHandle
}

const checklist = `Cutover checklist

Before rotation
[ ] Stop Pub and run this command from its working directory with the service's environment.
[ ] For a compromised key, pause affected Lightning Addresses and bridge callbacks. Keep the old npub blocked.

After rotation
[ ] Store the pre-rotation database backup securely. It contains private keys and account data.
[ ] For the release bootstrap, set DEFAULT_PROVIDER_NPROFILE in settings.ts and RELEASE_BOOTSTRAP_MIGRATION in bootstrapRotation.ts from the Pub output. Ship the matching VITE_* values in ShockWallet. Keep the built-in deprecated key blocked.
[ ] Repoint verified hosted bridge noffer and ndebit mappings. Keep vanity names and offer IDs. Refresh LNURL and zap metadata, and reissue shared CLINK links and invites.
[ ] Start Pub and verify its new beacon, app.nprofile, admin access, and successful publication of a fresh backup. Keep public payment routes paused during checks.
[ ] Verify an existing wallet and downstream Pub retain their account and balance. Reconcile pending payments and confirm fresh invoices and addresses belong to the expected node.
[ ] Verify an existing Lightning Address settles to the correct account, then reopen payments. Keep the deprecated key blocked during any rollback.`

const usage = `Usage
  npm run rotate-service-key
  npm run rotate-service-key -- --print
  npm run rotate-service-key -- [--from npub1...] [--app <app_id>] [--apply]

Running with no arguments shows the current key and proposed new key/nprofile, then asks for confirmation before changing anything.
--apply skips the confirmation prompt.
--print reads the recorded rotation read-only (safe while Pub is running) and re-prints the public release values.

${checklist}`

const parseOptionalPubkey = (identity: string | undefined): string | undefined => {
    if (identity === undefined) return undefined
    try {
        if (identity.startsWith("npub1") || identity.startsWith("nprofile1")) {
            const decoded = nip19.decode(identity)
            if (decoded.type === "npub") return decoded.data
            if (decoded.type === "nprofile") return decoded.data.pubkey
        }
    } catch {
        // Decoder errors can include the input. Print only the required format.
    }
    throw new Error("Supply a valid service npub or nprofile with --from")
}

const assertValidRelays = (relays: string[], message: string) => {
    if (!relays.length || relays.some(relay => {
        const url = URL.parse(relay)
        return !url || !["ws:", "wss:"].includes(url.protocol) || !!(url.username || url.password)
    })) {
        throw new Error(message)
    }
    return relays
}

const loadValidatedRelays = (db: SqliteHandle) => {
    const savedRelays = db.prepare("SELECT env_value FROM admin_settings WHERE env_name = 'NOSTR_RELAYS'").get() as
        { env_value: string } | undefined
    const relays = LoadNostrRelaySettingsFromEnv({ NOSTR_RELAYS: savedRelays?.env_value }).relays.filter(Boolean)
    return assertValidRelays(relays, "Set NOSTR_RELAYS to valid ws or wss URLs before rotating the service key.")
}

const readRotationRecords = (db: SqliteHandle): ServiceKeyRotationRecord[] => {
    const row = db.prepare("SELECT env_value FROM admin_settings WHERE env_name = ?").get(SERVICE_KEY_ROTATION_RECORDS_KEY) as
        { env_value: string } | undefined
    if (!row?.env_value) return []
    let parsed: unknown
    try {
        parsed = JSON.parse(row.env_value)
    } catch {
        throw new Error("Recorded service key rotation metadata is malformed.")
    }
    if (!Array.isArray(parsed)) {
        throw new Error("Recorded service key rotation metadata is malformed.")
    }
    return parsed as ServiceKeyRotationRecord[]
}

const saveRotationRecord = (db: SqliteHandle, record: ServiceKeyRotationRecord) => {
    const records = readRotationRecords(db)
    records.push(record)
    db.prepare(`
        INSERT INTO admin_settings (env_name, env_value)
        VALUES (?, ?)
        ON CONFLICT(env_name) DO UPDATE SET env_value = excluded.env_value, updated_at = datetime('now')
    `).run(SERVICE_KEY_ROTATION_RECORDS_KEY, JSON.stringify(records))
}

const formatReleaseValues = (oldNpub: string, newPubkey: string, relays: string[]) => {
    const nprofile = nip19.nprofileEncode({ pubkey: newPubkey, relays })
    return `New npub ${nip19.npubEncode(newPubkey)}
New nprofile ${nprofile}

Pub bootstrap release settings
PROVIDER_NPROFILE=${nprofile}
DEPRECATED_BOOTSTRAP_NPUB=${oldNpub}
BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}

ShockWallet bootstrap release settings
VITE_NOSTR_PUB_DESTINATION=${newPubkey}
VITE_NOSTR_RELAYS=${relays[0]}
VITE_DEPRECATED_BOOTSTRAP_NPUB=${oldNpub}
VITE_BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`
}

const resolveDatabasePath = () => {
    const { databaseFile } = LoadDbSettingsFromEnv()
    const databasePath = resolve(databaseFile)
    if (!statSync(databasePath, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Pub database file not found at ${databasePath}. Check DATABASE_FILE.`)
    }
    return { databaseFile, databasePath }
}

const selectTargetApplication = (db: SqliteHandle, opts: { fromPubkey?: string, appId?: string }): ResolvedTarget => {
    let app: ApplicationIdentity | undefined
    if (opts.fromPubkey) {
        app = db.prepare(
            "SELECT serial_id, app_id, name, nostr_public_key FROM application WHERE nostr_public_key = ?",
        ).get(opts.fromPubkey) as ApplicationIdentity | undefined
        if (!app) throw new Error("The supplied npub is not a service key in this database.")
        if (opts.appId && app.app_id !== opts.appId) {
            throw new Error(`Application ${opts.appId} does not match the supplied --from npub.`)
        }
    } else if (opts.appId) {
        app = db.prepare(
            "SELECT serial_id, app_id, name, nostr_public_key FROM application WHERE app_id = ?",
        ).get(opts.appId) as ApplicationIdentity | undefined
        if (!app) throw new Error(`Application ${opts.appId} not found in this database.`)
    } else {
        const apps = db.prepare("SELECT serial_id, app_id, name, nostr_public_key FROM application").all() as ApplicationIdentity[]
        const savedName = db.prepare("SELECT env_value FROM admin_settings WHERE env_name = 'DEFAULT_APP_NAME'").get() as
            { env_value: string } | undefined
        const defaultAppName = LoadServiceSettingsFromEnv({ DEFAULT_APP_NAME: savedName?.env_value }).defaultAppName
        app = pickDefaultApp(apps, defaultAppName)
        if (!app) throw new Error("No default application found in this database. Pass --app <app_id>.")
    }
    if (!app.nostr_public_key) {
        throw new Error(`Application ${app.name} (${app.app_id}) does not have a service key yet.`)
    }
    return { serial_id: app.serial_id, app_id: app.app_id, name: app.name, oldPubkey: app.nostr_public_key }
}

const findRecordedRotation = (db: SqliteHandle, opts: { oldPubkey?: string, appId?: string }): ServiceKeyRotationRecord => {
    const matches = readRotationRecords(db).filter(record =>
        (!opts.oldPubkey || record.oldPubkey === opts.oldPubkey) &&
        (!opts.appId || record.appId === opts.appId),
    )
    if (!matches.length) {
        throw new Error("No recorded service key rotation found in this database.")
    }
    const distinctApps = new Set(matches.map(record => record.appId))
    if (distinctApps.size > 1) {
        throw new Error("Multiple applications have recorded rotations. Pass --app <app_id>.")
    }
    return matches[matches.length - 1]
}

const printExistingReleaseValues = (databasePath: string, opts: { oldPubkey?: string, appId?: string }) => {
    const db = new SqliteDatabase(databasePath, { readonly: true, fileMustExist: true })
    try {
        const record = findRecordedRotation(db, opts)
        const application = db.prepare(
            "SELECT serial_id, app_id, name, nostr_public_key FROM application WHERE app_id = ?",
        ).get(record.appId) as ApplicationIdentity | undefined
        if (!application) {
            throw new Error(`Recorded application ${record.appId} is no longer present in this database.`)
        }
        if (application.nostr_public_key !== record.newPubkey) {
            throw new Error(`Application ${application.name} (${application.app_id}) key no longer matches the recorded rotation.`)
        }
        const relays = assertValidRelays(record.relays, "Recorded rotation relays are invalid.")
        const oldNpub = nip19.npubEncode(record.oldPubkey)
        console.log(`Database ${databasePath}\nApplication ${application.name} (${application.app_id})\nOld npub ${oldNpub}\nRelays ${relays.join(" ")}\n\n${formatReleaseValues(oldNpub, record.newPubkey, relays)}`)
    } finally {
        db.close()
    }
}

const promptForConfirmation = async (question: string): Promise<boolean> => {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
        const answer = await rl.question(question)
        if (!process.stdin.isTTY) console.log("")
        return /^y(es)?$/i.test(answer.trim())
    } catch {
        return false
    } finally {
        rl.close()
    }
}

const loadRotationPreview = (databasePath: string, opts: { fromPubkey?: string, appId?: string }) => {
    const db = new SqliteDatabase(databasePath, { readonly: true, fileMustExist: true })
    try {
        const target = selectTargetApplication(db, opts)
        const relays = loadValidatedRelays(db)
        return { target, relays }
    } finally {
        db.close()
    }
}

const commitRotationToDatabase = async (
    databasePath: string,
    target: ResolvedTarget,
    secret: Uint8Array,
    newPubkey: string,
    relays: string[],
) => {
    const db = new SqliteDatabase(databasePath, { readonly: false, fileMustExist: true })
    try {
        const backupDir = mkdtempSync(join(dirname(databasePath), ".pub-service-key-rotation-"))
        const backupPath = join(backupDir, "before.sqlite")
        await db.backup(backupPath)
        chmodSync(backupPath, 0o600)

        const commitRotation = db.transaction(() => {
            const result = db.prepare(`
                UPDATE application
                SET nostr_private_key = ?, nostr_public_key = ?, updated_at = datetime('now')
                WHERE serial_id = ? AND nostr_public_key = ?
            `).run(Buffer.from(secret).toString("hex"), newPubkey, target.serial_id, target.oldPubkey)
            if (result.changes !== 1) throw new Error("The application's service key changed during the rotation.")
            saveRotationRecord(db, {
                appId: target.app_id,
                appName: target.name,
                oldPubkey: target.oldPubkey,
                newPubkey,
                relays,
                rotatedAt: new Date().toISOString(),
            })
        })
        commitRotation()

        const oldNpub = nip19.npubEncode(target.oldPubkey)
        const releaseValues = formatReleaseValues(oldNpub, newPubkey, relays)
        const releaseValuesPath = join(backupDir, "release-values.txt")
        writeFileSync(releaseValuesPath, `${releaseValues}\n`, { mode: 0o600 })
        chmodSync(releaseValuesPath, 0o600)
        return { backupPath, releaseValuesPath, releaseValues }
    } finally {
        db.close()
    }
}

const rotateServiceKey = async (
    databaseFile: string,
    databasePath: string,
    opts: { fromPubkey?: string, appId?: string, apply: boolean },
) => {
    acquirePubInstanceLock(databaseFile)
    try {
        if (hasOngoingRecoveryCheckpoint(process.env.DATA_DIR || "")) {
            throw new Error("Finish the Pub restore before rotating its service key.")
        }
        const { target, relays } = loadRotationPreview(databasePath, opts)
        const oldNpub = nip19.npubEncode(target.oldPubkey)
        const oldNprofile = nip19.nprofileEncode({ pubkey: target.oldPubkey, relays })
        const secret = generateSecretKey()
        const newPubkey = getPublicKey(secret)
        const newNpub = nip19.npubEncode(newPubkey)
        const newNprofile = nip19.nprofileEncode({ pubkey: newPubkey, relays })

        console.log([
            `Database ${databasePath}`,
            `Application ${target.name} (${target.app_id})`,
            `Relays ${relays.join(" ")}`,
            `Current npub ${oldNpub}`,
            `Current nprofile ${oldNprofile}`,
            `New npub ${newNpub}`,
            `New nprofile ${newNprofile}`,
        ].join("\n"))

        if (!opts.apply) {
            const confirmed = await promptForConfirmation("\nRotate this service key now? [y/N] ")
            if (!confirmed) {
                console.log("Aborted. No changes were made.")
                return
            }
        }

        const { backupPath, releaseValuesPath, releaseValues } = await commitRotationToDatabase(
            databasePath,
            target,
            secret,
            newPubkey,
            relays,
        )
        console.log(`Pre-rotation backup ${backupPath}`)
        console.log(`Release values ${releaseValuesPath}`)
        console.log(`\n${releaseValues}\n\n${checklist}`)
    } finally {
        releasePubInstanceLock()
    }
}

const run = async () => {
    const { values } = parseArgs({
        options: {
            from: { type: "string" },
            app: { type: "string" },
            apply: { type: "boolean" },
            print: { type: "boolean" },
            help: { type: "boolean", short: "h" },
        },
    })
    if (values.help) {
        console.log(usage)
        return
    }
    if (values.print && values.apply) {
        throw new Error("--print cannot be combined with --apply")
    }

    const fromPubkey = parseOptionalPubkey(values.from)
    const { databaseFile, databasePath } = resolveDatabasePath()

    if (values.print) {
        printExistingReleaseValues(databasePath, { oldPubkey: fromPubkey, appId: values.app })
        return
    }
    await rotateServiceKey(databaseFile, databasePath, {
        fromPubkey,
        appId: values.app,
        apply: !!values.apply,
    })
}

run().catch(error => {
    console.error(error.message)
    process.exitCode = 1
})
