import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { decodeBech32 } from "@shocknet/clink-sdk"
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools"
import { DataSource } from "typeorm"
import { encodeDefaultClinkPointers } from "../services/CLINK/clinkPointers.js"
import { restoreCheckpointPath } from "../services/backup/restoreManager.js"
import { MainDbEntities } from "../services/storage/db/db.js"
import { acquirePubInstanceLock, releasePubInstanceLock } from "../services/storage/instanceLock.js"
import { allMigrations } from "../services/storage/migrations/runner.js"
import type { Describe } from "./testBase.js"

export const ignore = false
export const dev = false
export const requires = "storage" as const

export default async ({ d }: { d: Describe }) => {
    const root = mkdtempSync(join(tmpdir(), "pub-rotate-key-test-"))
    const databaseFile = join(root, "db.sqlite")
    const relays = ["wss://relay.one.example", "wss://relay.two.example"]
    const run = (args: string[], input?: string) => spawnSync(
        process.execPath,
        ["build/src/scripts/rotateServiceKey.js", ...args],
        {
            cwd: process.cwd(),
            encoding: "utf-8",
            input,
            env: {
                ...process.env,
                DATABASE_FILE: databaseFile,
                DATA_DIR: root,
                NOSTR_RELAYS: "",
                RELAY_URL: "",
                DEFAULT_APP_NAME: "",
            },
        },
    )
    let db: DataSource | undefined
    try {
        db = await new DataSource({
            type: "better-sqlite3",
            database: databaseFile,
            entities: Object.values(MainDbEntities),
            migrations: allMigrations,
            migrationsRun: true,
        }).initialize()
        const { Application, ApplicationUser, AdminSettings, User, UserOffer } = MainDbEntities
        const oldSecret = generateSecretKey()
        const oldPrivateHex = Buffer.from(oldSecret).toString("hex")
        const oldPubkey = getPublicKey(oldSecret)
        const oldNpub = nip19.npubEncode(oldPubkey)
        const otherSecret = generateSecretKey()
        const otherPubkey = getPublicKey(otherSecret)
        const owner = await db.manager.save(User, { user_id: "owner-user", balance_sats: 0, locked: false })
        const alice = await db.manager.save(User, { user_id: "alice-user", balance_sats: 421, locked: false })
        const app = await db.manager.save(Application, {
            app_id: "bootstrap-app", name: "wallet", owner, allow_user_creation: true,
            nostr_private_key: oldPrivateHex, nostr_public_key: oldPubkey,
        })
        await db.manager.save(Application, {
            app_id: "other-app", name: "OtherApp", owner, allow_user_creation: false,
            nostr_private_key: Buffer.from(otherSecret).toString("hex"), nostr_public_key: otherPubkey,
        })
        const alicePubkey = getPublicKey(generateSecretKey())
        const account = await db.manager.save(ApplicationUser, {
            identifier: "alice-offer", topic_id: "alice-topic", application: app, user: alice, nostr_public_key: alicePubkey,
        })
        const offer = await db.manager.save(UserOffer, {
            app_user_id: account.identifier, offer_id: account.identifier, label: "Default",
        })
        await db.manager.save(AdminSettings, { env_name: "NOSTR_RELAYS", env_value: relays.join(" ") })

        // Argument-less interactive run declined with "n" shows current + candidate new nprofile and makes zero changes.
        const declined = run([], "n\n")
        assert.equal(declined.status, 0, declined.stderr)
        assert.match(declined.stdout, new RegExp(`Current npub ${oldNpub}`))
        assert.match(declined.stdout, /Current nprofile nprofile1/)
        assert.match(declined.stdout, /New npub npub1/)
        assert.match(declined.stdout, /New nprofile nprofile1/)
        assert.match(declined.stdout, /Rotate this service key now\? \[y\/N\]/)
        assert.match(declined.stdout, /Aborted\. No changes were made\./)
        assert.doesNotMatch(declined.stdout, /Pre-rotation backup/)
        assert.equal((await db.manager.findOneByOrFail(Application, { app_id: app.app_id })).nostr_public_key, oldPubkey)

        const printBeforeRotate = run(["--print"])
        assert.equal(printBeforeRotate.status, 1)
        assert.match(printBeforeRotate.stderr, /No recorded service key rotation/)

        const invalidCombo = run(["--print", "--apply"])
        assert.equal(invalidCombo.status, 1)
        assert.match(invalidCombo.stderr, /cannot be combined/)

        acquirePubInstanceLock(databaseFile)
        try {
            const locked = run([], "y\n")
            assert.equal(locked.status, 1)
            assert.match(locked.stderr, /Pub already running/)
        } finally {
            releasePubInstanceLock()
        }

        const checkpoint = restoreCheckpointPath(root)
        writeFileSync(checkpoint, "DB_COMMITTED")
        const restoring = run([], "y\n")
        assert.equal(restoring.status, 1)
        assert.match(restoring.stderr, /Finish the Pub restore/)
        unlinkSync(checkpoint)

        const unknown = run(["--from", nip19.npubEncode(alicePubkey), "--apply"])
        assert.equal(unknown.status, 1)
        assert.match(unknown.stderr, /not a service key/)
        d("declined interactive run is read-only and rotation refuses running Pub, ongoing restore, unrecorded --print, and a user npub")

        // Argument-less interactive run confirmed with "y" installs the exact previewed keypair.
        const applied = run([], "y\n")
        assert.equal(applied.status, 0, applied.stderr)
        const previewedNprofile = applied.stdout.match(/^New nprofile (nprofile1\S+)$/m)?.[1]
        assert.ok(previewedNprofile)

        const newApp = await db.manager.findOneByOrFail(Application, { app_id: app.app_id })
        assert.equal(newApp.serial_id, app.serial_id)
        assert.equal(newApp.owner.user_id, owner.user_id)
        const newPrivateHex = newApp.nostr_private_key!
        const newPubkey = getPublicKey(Buffer.from(newPrivateHex, "hex"))
        assert.notEqual(newPubkey, oldPubkey)
        assert.equal(newApp.nostr_public_key, newPubkey)
        assert.equal((await db.manager.findOneByOrFail(Application, { app_id: "other-app" })).nostr_public_key, otherPubkey)
        const existing = await db.manager.findOneByOrFail(ApplicationUser, { nostr_public_key: alicePubkey })
        assert.equal(existing.serial_id, account.serial_id)
        assert.equal(existing.application.app_id, app.app_id)
        assert.equal(existing.user.user_id, alice.user_id)
        assert.equal(existing.user.balance_sats, 421)
        assert.equal((await db.manager.findOneByOrFail(UserOffer, { offer_id: account.identifier })).serial_id, offer.serial_id)
        const pointer = decodeBech32(encodeDefaultClinkPointers(newPubkey, relays[0], existing.identifier).noffer)
        assert.equal(pointer.type, "noffer")
        if (pointer.type === "noffer" && "offer" in pointer.data) {
            assert.equal(pointer.data.pubkey, newPubkey)
            assert.equal(pointer.data.offer, offer.offer_id)
        } else {
            assert.fail("expected decoded noffer pointer")
        }
        const nprofile = nip19.nprofileEncode({ pubkey: newPubkey, relays })
        assert.equal(previewedNprofile, nprofile)
        assert.ok(applied.stdout.includes(`PROVIDER_NPROFILE=${nprofile}`))
        assert.ok(applied.stdout.includes(`VITE_NOSTR_PUB_DESTINATION=${newPubkey}`))
        assert.ok(applied.stdout.includes(`BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
        assert.ok(applied.stdout.includes(`VITE_BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
        const allSecrets = [oldPrivateHex, newPrivateHex, nip19.nsecEncode(oldSecret), nip19.nsecEncode(Buffer.from(newPrivateHex, "hex"))]
        for (const secret of allSecrets) {
            assert.ok(!applied.stdout.includes(secret) && !applied.stderr.includes(secret))
        }

        const releaseValuesPath = applied.stdout.match(/^Release values (.+)$/m)?.[1]
        assert.ok(releaseValuesPath)
        assert.equal(statSync(releaseValuesPath).mode & 0o777, 0o600)
        const savedReleaseValues = readFileSync(releaseValuesPath, "utf-8")
        assert.ok(savedReleaseValues.includes(`PROVIDER_NPROFILE=${nprofile}`))
        assert.ok(savedReleaseValues.includes(`BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
        assert.ok(savedReleaseValues.includes(`VITE_BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
        for (const secret of allSecrets) {
            assert.ok(!savedReleaseValues.includes(secret))
        }

        // Change NOSTR_RELAYS after rotation: argument-less --print still reproduces the original
        // recorded relays, --from rejects a never-rotated key, and works read-only under Pub's lock.
        await db.manager.update(AdminSettings, { env_name: "NOSTR_RELAYS" }, { env_value: "wss://changed-later.example" })
        acquirePubInstanceLock(databaseFile)
        try {
            const forged = run(["--from", nip19.npubEncode(getPublicKey(generateSecretKey())), "--print"])
            assert.equal(forged.status, 1)
            assert.match(forged.stderr, /No recorded service key rotation/)

            const reprinted = run(["--print"])
            assert.equal(reprinted.status, 0, reprinted.stderr)
            assert.ok(reprinted.stdout.includes(`PROVIDER_NPROFILE=${nprofile}`))
            assert.ok(reprinted.stdout.includes(`BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
            assert.ok(reprinted.stdout.includes(`VITE_NOSTR_PUB_DESTINATION=${newPubkey}`))
            assert.ok(reprinted.stdout.includes(`VITE_BOOTSTRAP_MIGRATION=${oldNpub}=${nprofile}`))
            assert.ok(!reprinted.stdout.includes("changed-later.example"))
            for (const secret of allSecrets) {
                assert.ok(!reprinted.stdout.includes(secret) && !reprinted.stderr.includes(secret))
            }
        } finally {
            releasePubInstanceLock()
        }

        const backupPath = applied.stdout.match(/^Pre-rotation backup (.+)$/m)?.[1]
        assert.ok(backupPath)
        assert.equal(statSync(backupPath).mode & 0o777, 0o600)
        const backup = await new DataSource({
            type: "better-sqlite3", database: backupPath, readonly: true, entities: Object.values(MainDbEntities),
        }).initialize()
        try {
            const original = await backup.manager.findOneByOrFail(Application, { app_id: app.app_id })
            assert.equal(original.nostr_public_key, oldPubkey)
            assert.equal(original.nostr_private_key, oldPrivateHex)
            assert.equal((await backup.manager.findOneByOrFail(User, { user_id: alice.user_id })).balance_sats, 421)
        } finally {
            await backup.destroy()
        }
        const repeat = run(["--from", oldNpub, "--apply"])
        assert.equal(repeat.status, 1)
        assert.match(repeat.stderr, /not a service key/)
        assert.equal((await db.manager.findOneByOrFail(Application, { app_id: app.app_id })).nostr_public_key, newPubkey)
        d("argument-less interactive rotation installs previewed key, preserves accounts/offers, writes protected backup and release values, and supports argument-less --print")
    } finally {
        await db?.destroy()
        rmSync(root, { recursive: true, force: true })
    }
}
