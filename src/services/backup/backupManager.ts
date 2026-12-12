// BACKUP: Orchestrates per-table encrypted uploads and debounced hot paths
//
// One versioned shard per exported table (see backupTables.ts), published by an
// atomically replaced manifest.json. Live notifies upload the tables that changed
// plus their restore parents, so a snapshot cannot name a child shard whose join
// targets are still the previous generation. Parent-row deletions take the same
// publish lock, then push every shard, so a live parent snapshot cannot drop rows
// that retained child shards still name. A destination that missed that full
// refresh keeps the obligation until a later batch exports every table: a queued
// partial must not mix post-delete parents with retained pre-delete children.
// Startup and newly enabled destinations use the same obligation until a complete
// snapshot has landed, so a new manager cannot publish a partial first.
// Unchanged filenames are copied from that destination's current manifest.
// Startup, newly enabled destinations, bulk deletes, and shutdown still push
// every shard so restore has a complete file set.
// Shards are written once to unique names. Local shard bytes and the directory entry
// are fsynced before the manifest is published. Only the manifest uses staging-and-rename
// (local `.part`, SFTP `manifest.json.tmp` + posix-rename). A failed shard is never
// referenced by the published manifest.
// Every publish re-reads that destination's manifest and copies unchanged names from
// that read, so a commit the client missed is not rolled back by a later batch.
// Shard files the manifest does not name are removed by listing the directory, which
// still works after a restart. After a successful manifest replace, superseded shards
// are deleted immediately. A failed attempt deletes the shards it uploaded only after a
// re-read shows the published manifest does not name them.
// High-churn tables coalesce into one batch; a max-wait caps continuous resets.
// Destinations: managed cloud SFTP (seed-derived ed25519 key), custom SFTP
// (BACKUP_SFTP_USER/PASS override phrase-derived password when set), optional local dir.
// Local is written first so a stalled remote cannot
// block the on-disk copy. Shutdown stops waiting on a remote already in flight so the final
// local snapshot can run, and bounds every remote, including remote-only and a failed local
// write. Destinations that share host, port, and username are one physical destination: env
// can enable managed cloud and custom SFTP against the same account, and cleanup must not
// treat another active publication's shards as abandoned. Remotes to distinct identities run
// in parallel and keep one SSH session for the whole publish (read, list, uploads, rename,
// deletes). Failed batches retry with backoff.

import fs from 'fs'
import path from 'path'
import { getLogger } from '../helpers/logger.js'
import { deriveBackupKeys, LATEST_DERIVATION_VERSION, type DerivedKeys } from './derivation.js'
import { sftpAtomicReplace, sftpDownload, sftpList, sftpUnlink, sftpUpload, withSftpSession, cloudSftpConfig, customHostFingerprint, SftpAuthError, SftpIncompatibleError, type SftpConfig, type SftpSession } from './sftpClient.js'
import { provisionCloudAccount } from './cloudProvision.js'
import { atomicWriteFile, fsyncDirectory, writeNewDurableFile } from './atomicWrite.js'
import Storage from '../storage/index.js'
import {
    encodeApplicationRow,
    encodeApplicationUserRow,
    encodeAdminSettingRow,
    encodeAppUserDeviceRow,
    encodeUserOfferRow,
    encodeProductRow,
    encodeManagementGrantRow,
    encodeDebitAccessRow,
    encodeInviteTokenRow,
    encodeBalanceRow,
    encodeTrackedProviderRow,
    encodeInvoiceSwapRow,
    encodeTransactionSwapRow,
    encryptTableRows,
    IndexesRow,
    encodeIndexesRow,
} from './segments.js'
import {
    BACKUP_MANIFEST_FILENAME,
    BACKUP_MANIFEST_VERSION,
    BACKUP_RESTORE_ORDER,
    backupTableVersionedFilename,
    expandBackupTableDependencies,
    isOptionalBackupTableId,
    manifestShardNames,
    newBackupGeneration,
    parseBackupManifest,
    parseShardFilename,
    serializeBackupManifest,
    type BackupManifest,
    type BackupTableId,
} from './backupTables.js'
import SettingsManager from '../main/settingsManager.js'

export type { BackupTableId } from './backupTables.js'


const TABLE_DEBOUNCE_MS = 30_000
/** Upper bound on how long uploads can be deferred while the same table keeps notifying. */
const TABLE_DEBOUNCE_MAX_MS = 5 * 60_000
export const WAIT_IN_FLIGHT_MS = 10_000
/** Hard cap on remote pushes after local snapshots. Remotes must not block exit. */
export const SHUTDOWN_FLUSH_MS = 15_000
export const RETRY_BASE_MS = 30_000
const RETRY_MAX_MS = 5 * 60_000

type BackupDest =
    | { type: 'cloud'; config: SftpConfig }
    | { type: 'sftp'; config: SftpConfig }
    | { type: 'local'; dir: string }

type DestPubState = {
    /** Uploads we could not delete, or could not prove were unreferenced. */
    orphans: Set<string>
}

type PushResult = { anyOk: boolean, failures: string[], retryable: boolean }

export class BackupManager {
    log = getLogger({ component: 'backupManager' })
    storage: Storage
    settings: SettingsManager
    keys: DerivedKeys
    private dirty = new Set<BackupTableId>()
    private debounceTimer: ReturnType<typeof setTimeout> | undefined
    /** Start of the current coalescing window for max-wait (first notify since last flush). */
    private debounceWindowStart: number | null = null
    private batchInProgress = false
    /**
     * A notify arrived while a batch was still running. Without this, the timer that
     * fires mid-upload returns early and the newer state is never pushed.
     */
    private pendingAfterInFlight = false
    /** Serializes publication so two batches cannot read-modify-write the same manifest. */
    private publishTail: Promise<void> = Promise.resolve()
    private retryTimer: ReturnType<typeof setTimeout> | undefined
    private retryAttempt = 0
    /** Remotes already running or started during shutdown; awaited with a deadline after local snapshots. */
    private shutdownRemotePushes: Promise<void>[] = []
    /**
     * Remote publishes stay in order so a detached upload cannot read-modify-write the same
     * manifest as the next one. This chain is not the publish lock: local snapshots do not wait on it.
     */
    private remoteTail: Promise<void> = Promise.resolve()
    /** One in-flight publish per physical destination so alias cleanup cannot delete live shards. */
    private destPublishTail = new Map<string, Promise<void>>()
    /** Resolved from shutdown() so a live `await` of a remote publish releases the publish lock. */
    private releaseShutdownWait: () => void = () => {}
    private shutdownWait: Promise<void> = new Promise(resolve => {
        this.releaseShutdownWait = resolve
    })
    /** In-flight cloud sign-up, shared by shard uploads that hit a rejected login together. */
    private cloudSignUp: Promise<void> | null = null
    private destState = new Map<string, DestPubState>()
    /**
     * No destination may take a partial until a full snapshot has landed. Set on
     * parent-row deletes, startup, and newly enabled destinations. Queued batches
     * check this when they execute; capturing every table into `dirty` is not
     * enough if a narrow list is already waiting on the publish lock.
     * `clearAllDebounce` must not clear this.
     */
    private fullRefreshRequired = true
    shuttingDown = false
    /** Overridable in tests so retries do not wait the production 30s. */
    retryBaseMs = RETRY_BASE_MS
    waitInFlightMs = WAIT_IN_FLIGHT_MS
    shutdownFlushMs = SHUTDOWN_FLUSH_MS
    /** Null until the address count has been snapshotted from LND. */
    private addressesCount: number | null = null
    /**
     * undefined: channel state not reported yet. null: the node has no channels.
     * Otherwise the LND multi-channel backup.
     */
    private scb: Uint8Array | null | undefined = undefined
    constructor(storage: Storage, settings: SettingsManager, private readonly snapshots?: {
        loadSeed?: () => Promise<string[]>
        countAddresses: () => Promise<number>
        syncChannels: () => Promise<void>
    }) {
        this.storage = storage
        this.settings = settings
    }

    InitKeys = async (seed: string[]) => {
        if (!seed || seed.length === 0) {
            this.log("no seed provided, skipping backup initialization")
            return
        }
        const j = seed.join(' ')
        if (j.length === 0) {
            this.log("no seed provided, skipping backup initialization")
            return
        }
        this.keys = await deriveBackupKeys(j, LATEST_DERIVATION_VERSION)
    }

    private isBackupConfigured(): boolean {
        return this.hasDestination() && (!!this.keys || !!this.snapshots?.loadSeed)
    }

    private hasDestination(): boolean {
        const bs = this.settings.getSettings().backupSettings
        const hasDest =
            bs.cloudEnabled ||
            bs.sftpEnabled ||
            !!bs.localPath?.trim()
        return hasDest
    }

    /**
     * Immediate upload of every backup shard (startup, newly enabled destination).
     * Empty tables are still written so restore has a complete file set. Cancels pending
     * debounce so this flush is not followed by a duplicate timer fire. Sets
     * `fullRefreshRequired` first so a failed attempt cannot be followed by a
     * queued partial. Bulk deletes use `runExclusiveFullBackup` so they cannot
     * interleave with a live parent snapshot.
     */
    async uploadAllTables(): Promise<void> {
        this.fullRefreshRequired = true
        this.clearAllDebounce()
        await this.waitUntilUploadsIdle(this.waitInFlightMs)
        try {
            await this.publishBatch(BACKUP_RESTORE_ORDER)
        } catch (err: any) {
            this.log(`WARNING: backup upload failed (no destination succeeded): ${err.message}`)
        }
    }

    /**
     * Run `work` with no concurrent backup snapshot, then upload every table.
     * In-flight live batches finish first (they still see the pre-delete rows).
     * Later live batches wait until the full snapshot is published, so a parent
     * removal cannot land in a new parent shard while retained child shards
     * still name the removed rows. If that full publish fails, `fullRefreshRequired`
     * stays set so a queued partial cannot commit first.
     */
    async runExclusiveFullBackup(work: () => Promise<void>): Promise<void> {
        if (!this.isBackupConfigured()) {
            await work()
            return
        }
        this.clearAllDebounce()
        const prev = this.publishTail
        const run = prev.then(() => this.runExclusiveLocked(work), () => this.runExclusiveLocked(work))
        this.publishTail = run.then(() => undefined, () => undefined)
        await run
    }

    private async runExclusiveLocked(work: () => Promise<void>): Promise<void> {
        try {
            await work()
        } finally {
            this.fullRefreshRequired = true
            try {
                await this.replaceBatch(BACKUP_RESTORE_ORDER)
            } catch (err: any) {
                this.log(`WARNING: backup upload failed (no destination succeeded): ${err.message}`)
            }
        }
    }

    async AddressUpdate(count: number) {
        this.addressesCount = count
        this.notifyBackupTableDebounced('indexes')
    }

    /** Latest LND channel backup, or null when the node has no channels. Stored in the indexes shard. */
    ChannelBackupUpdate(scb: Uint8Array | null) {
        this.scb = scb
        this.notifyBackupTableDebounced('indexes')
    }

    /** The indexes row, only once both halves are known. A half-known row would overwrite a good one. */
    private indexesRow(): IndexesRow | null {
        if (this.addressesCount === null || this.scb === undefined) {
            return null
        }
        return { addressesCount: this.addressesCount, scb: this.scb }
    }

    /** Schedule an upload of only the tables that changed. */
    async notifyBackupTable(...ids: BackupTableId[]): Promise<void> {
        if (!this.isBackupConfigured() || ids.length === 0) return
        for (const id of ids) {
            this.notifyBackupTableDebounced(id)
        }
    }

    /**
     * Publish these tables immediately so recovery material is on the backup
     * destination before a subsequent funding or claim broadcast. No-op when
     * backups are not configured.
     */
    async flushTablesNow(...ids: BackupTableId[]): Promise<void> {
        if (!this.hasDestination() || ids.length === 0) return
        if (!await this.publishBatch(ids)) throw new Error("Backup did not commit")
    }

    private clearAllDebounce() {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer)
            this.debounceTimer = undefined
        }
        this.debounceWindowStart = null
        this.pendingAfterInFlight = false
        this.dirty.clear()
        this.clearRetry()
        // Keep `fullRefreshRequired`: a later exclusive or live batch still owes a full snapshot.
    }

    private clearRetry() {
        if (this.retryTimer) {
            clearTimeout(this.retryTimer)
            this.retryTimer = undefined
        }
        this.retryAttempt = 0
    }

    private scheduleRetry() {
        if (this.shuttingDown || this.retryTimer || this.debounceTimer) return
        const delay = Math.min(RETRY_MAX_MS, this.retryBaseMs * 2 ** this.retryAttempt)
        this.retryAttempt += 1
        this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined
            this.flushDebounced().catch(err => {
                this.log(`Retry backup upload failed: ${err.message}`)
            })
        }, delay)
    }

    /** Debounced upload for any backup table (coalesces rapid writes into one batch). */
    private notifyBackupTableDebounced(id: BackupTableId) {
        if (this.shuttingDown) {
            this.log("shutting down, skipping backup table debounced: " + id)
            return
        }
        const isBackupConfigured = this.isBackupConfigured()
        this.log("notifying backup table debounced: " + id + " isBackupConfigured: " + isBackupConfigured)
        if (!isBackupConfigured) return
        this.dirty.add(id)
        if (this.retryTimer) {
            clearTimeout(this.retryTimer)
            this.retryTimer = undefined
        }
        if (this.batchInProgress) {
            this.pendingAfterInFlight = true
        }
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer)
        }

        if (this.debounceWindowStart === null) {
            this.debounceWindowStart = Date.now()
        }
        const debounceAt = Date.now() + TABLE_DEBOUNCE_MS
        const maxAt = this.debounceWindowStart + TABLE_DEBOUNCE_MAX_MS
        const nextFire = Math.min(debounceAt, maxAt)
        const delayMs = Math.max(0, Math.ceil(nextFire - Date.now()))

        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = undefined
            this.flushDebounced().catch(err => {
                this.log(`Debounced backup upload failed: ${err.message}`)
            })
        }, delayMs)
    }

    private async flushDebounced() {
        if (this.batchInProgress) {
            this.pendingAfterInFlight = true
            return
        }
        this.debounceWindowStart = null
        this.batchInProgress = true
        try {
            do {
                this.pendingAfterInFlight = false
                const ids = [...this.dirty]
                this.dirty.clear()
                if (ids.length === 0) {
                    continue
                }
                await this.publishBatch(ids)
            } while (this.pendingAfterInFlight && !this.shuttingDown)
        } finally {
            this.batchInProgress = false
            if (!this.shuttingDown && this.dirty.size > 0 && !this.debounceTimer && !this.retryTimer) {
                this.debounceTimer = setTimeout(() => {
                    this.debounceTimer = undefined
                    this.flushDebounced().catch(err => {
                        this.log(`Debounced backup upload failed: ${err.message}`)
                    })
                }, 0)
            }
        }
    }

    private async uploadTable(id: BackupTableId): Promise<boolean> {
        return this.publishBatch([id])
    }

    private async publishBatch(ids: readonly BackupTableId[]): Promise<boolean> {
        if (!this.isBackupConfigured() || ids.length === 0) return false
        const prev = this.publishTail
        const run = prev.then(() => this.replaceBatch(ids), () => this.replaceBatch(ids))
        this.publishTail = run.then(() => undefined, () => undefined)
        return run
    }

    private async replaceBatch(ids: readonly BackupTableId[]): Promise<boolean> {
        const forceFull = this.fullRefreshRequired
        const toExport = forceFull ? [...BACKUP_RESTORE_ORDER] : expandBackupTableDependencies(ids)
        this.log("uploading backup batch: " + toExport.join(','))
        let shards: Map<BackupTableId, Buffer>
        try {
            // A transient seed read failure at startup must not disable all
            // uploads for the lifetime of the process. Retry on the publish queue.
            if (!this.keys && this.snapshots?.loadSeed && !this.shuttingDown) {
                await this.InitKeys(await this.snapshots.loadSeed())
            }
            if (!this.keys) throw new Error("Wallet backup keys unavailable")
            // Retry failed boot RPCs before opening the export transaction. Avoid
            // overwriting a newer address notification while listAddresses runs.
            if (toExport.includes('indexes') && this.snapshots && !this.shuttingDown) {
                if (this.addressesCount === null) {
                    const count = await this.snapshots.countAddresses()
                    if (this.addressesCount === null) this.addressesCount = count
                }
                if (this.scb === undefined) await this.snapshots.syncChannels()
            }
            shards = await this.exportTables(toExport)
        } catch (err) {
            this.requeueForRetry(forceFull ? BACKUP_RESTORE_ORDER : toExport)
            throw err
        }
        if (shards.size === 0) {
            if (forceFull) this.requeueForRetry(BACKUP_RESTORE_ORDER)
            return false
        }
        const generation = newBackupGeneration()
        const result = await this.pushBatch(generation, shards)
        if (result.retryable) {
            this.requeueForRetry(forceFull ? BACKUP_RESTORE_ORDER : [...shards.keys()])
        } else {
            this.clearRetry()
            if (forceFull && result.anyOk) {
                this.fullRefreshRequired = false
            }
        }
        if (!result.anyOk) {
            throw new Error(result.failures.length > 0
                ? result.failures.join('; ')
                : 'backup interrupted before any destination committed')
        }
        if (result.failures.length > 0) {
            this.log(`backup batch ${generation} partial: ${result.failures.join('; ')}`)
        }
        this.log("backup batch published: " + generation)
        return true
    }

    private requeueForRetry(ids: readonly BackupTableId[]) {
        for (const id of ids) this.dirty.add(id)
        this.scheduleRetry()
    }

    private async exportTables(ids: readonly BackupTableId[]): Promise<Map<BackupTableId, Buffer>> {
        const out = new Map<BackupTableId, Buffer>()
        await this.storage.StartTransaction(async tx => {
            for (const id of ids) {
                const encrypted = await this.exportTable(id, tx)
                out.set(id, encrypted)
            }
        }, 'backup-export')
        return out
    }

    private async exportTable(id: BackupTableId, txId?: string): Promise<Buffer> {
        const encKey = this.keys.encKey
        const encrypt = (rows: Uint8Array[]) => encryptTableRows(rows, encKey)
        switch (id) {
            case 'indexes': {
                const row = this.indexesRow()
                if (!row) {
                    throw new Error("Backup incomplete: waiting for LND address count and channel backup")
                }
                return encrypt([encodeIndexesRow(row)])
            }
            case 'applications':
                return encrypt((await this.storage.applicationStorage.ExportApplications(txId)).map(encodeApplicationRow))
            case 'application_users':
                return encrypt((await this.storage.applicationStorage.ExportApplicationUsers(txId)).map(encodeApplicationUserRow))
            case 'admin_settings':
                return encrypt((await this.storage.settingsStorage.ExportSettings(txId)).map(encodeAdminSettingRow))
            case 'app_user_devices':
                return encrypt((await this.storage.applicationStorage.ExportAppUserDevices(txId)).map(encodeAppUserDeviceRow))
            case 'user_offers':
                return encrypt((await this.storage.offerStorage.ExportUserOffers(txId)).map(encodeUserOfferRow))
            case 'products':
                return encrypt((await this.storage.productStorage.ExportProducts(txId)).map(encodeProductRow))
            case 'management_grants':
                return encrypt((await this.storage.managementStorage.ExportManagementGrants(txId)).map(encodeManagementGrantRow))
            case 'debit_accesses':
                return encrypt((await this.storage.debitStorage.ExportDebitAccess(txId)).map(encodeDebitAccessRow))
            case 'invite_tokens':
                return encrypt((await this.storage.applicationStorage.ExportInviteTokens(txId)).map(encodeInviteTokenRow))
            case 'user_balances':
                return encrypt((await this.storage.userStorage.ExportBalances(txId)).map(encodeBalanceRow))
            case 'tracked_providers':
                return encrypt((await this.storage.liquidityStorage.ExportTrackedProviders(txId)).map(encodeTrackedProviderRow))
            case 'invoice_swaps':
                return encrypt((await this.storage.paymentStorage.ExportInvoiceSwaps(txId)).map(encodeInvoiceSwapRow))
            case 'transaction_swaps':
                return encrypt((await this.storage.paymentStorage.ExportTransactionSwaps(txId)).map(encodeTransactionSwapRow))
            default: {
                const _exhaustive: never = id
                throw new Error(`Unhandled backup table: ${_exhaustive}`)
            }
        }
    }

    private configuredDests(): BackupDest[] {
        const bs = this.settings.getSettings().backupSettings
        const dests: BackupDest[] = []
        if (bs.cloudEnabled) {
            dests.push({ type: 'cloud', config: cloudSftpConfig(this.keys.sftpUser, this.keys.sftpPrivateKey) })
        }
        if (bs.sftpEnabled) {
            dests.push({
                type: 'sftp',
                config: {
                    host: bs.sftpHost,
                    port: bs.sftpPort,
                    username: bs.sftpUser || this.keys.sftpUser,
                    password: bs.sftpPass || this.keys.sftpPass,
                    hostFingerprint: customHostFingerprint(bs.sftpHost, bs.sftpPort, bs.sftpHostFingerprint),
                },
            })
        }
        const localDir = bs.localPath?.trim()
        if (localDir) {
            dests.push({ type: 'local', dir: localDir })
        }
        // Keep the first of each physical identity. Cloud is pushed before custom SFTP so
        // an alias still uses cloud sign-up rather than a second writer to the same account.
        return this.uniqueDests(dests)
    }

    /**
     * Identity of the storage this dest writes. Cloud and custom SFTP that share host,
     * port, and username are the same account; dest.type is not. DNS hostnames are
     * compared case-insensitively so BACKUP.LIGHTNING.PUB and backup.lightning.pub
     * cannot take two locks on the same storage.
     */
    private destKey(dest: BackupDest): string {
        switch (dest.type) {
            case 'local':
                return `local:${dest.dir}`
            case 'cloud':
            case 'sftp':
                return `sftp:${dest.config.host.toLowerCase()}:${dest.config.port ?? 22}:${dest.config.username}`
            default: {
                const _exhaustive: never = dest
                throw new Error(`Unhandled backup dest: ${_exhaustive}`)
            }
        }
    }

    private uniqueDests(dests: BackupDest[]): BackupDest[] {
        const seen = new Set<string>()
        const unique: BackupDest[] = []
        for (const dest of dests) {
            const key = this.destKey(dest)
            if (seen.has(key)) continue
            seen.add(key)
            unique.push(dest)
        }
        return unique
    }

    private enqueueDest(dest: BackupDest, work: () => Promise<void>): Promise<void> {
        const key = this.destKey(dest)
        const prev = this.destPublishTail.get(key) ?? Promise.resolve()
        const run = prev.then(work, work)
        this.destPublishTail.set(key, run.then(() => undefined, () => undefined))
        return run
    }

    private stateFor(dest: BackupDest): DestPubState {
        const key = this.destKey(dest)
        let state = this.destState.get(key)
        if (!state) {
            state = { orphans: new Set() }
            this.destState.set(key, state)
        }
        return state
    }

    private destFailure(dest: BackupDest, err: unknown): { message: string, retryable: boolean } {
        const message = `${dest.type}: ${err instanceof Error ? err.message : String(err)}`
        return { message, retryable: !(err instanceof SftpIncompatibleError) }
    }

    private async pushBatch(generation: string, shards: Map<BackupTableId, Buffer>): Promise<PushResult> {
        const dests = this.configuredDests()
        const locals = dests.filter(d => d.type === 'local')
        const remotes = dests.filter(d => d.type !== 'local')
        const failures: string[] = []
        let anyOk = false
        let retryable = false

        for (const dest of locals) {
            try {
                await this.publishDest(dest, generation, shards)
                anyOk = true
            } catch (err: unknown) {
                const f = this.destFailure(dest, err)
                failures.push(f.message)
                if (f.retryable) retryable = true
            }
        }

        if (remotes.length === 0) {
            return { anyOk, failures, retryable }
        }
        const remoteP = this.enqueueRemote(() => this.publishRemotes(remotes, generation, shards))
        // A failed local write leaves anyOk false. Remote-only configs never set it.
        // Both still have to take the bounded path, and so does a remote that started
        // before shutdown flipped the flag. The waiter must still fail if nothing
        // committed; shutdown tracks the remote separately on a deadline.
        if (!this.shuttingDown) {
            const outcome = await this.remoteResultOrShutdown(remoteP)
            if (outcome !== 'shutdown') {
                if (outcome.anyOk) anyOk = true
                failures.push(...outcome.failures)
                if (outcome.retryable) retryable = true
                return { anyOk, failures, retryable }
            }
        }
        this.trackShutdownRemote(generation, remoteP)
        if (!anyOk) {
            failures.push('backup interrupted before any destination committed')
        }
        return { anyOk, failures, retryable }
    }

    private enqueueRemote(work: () => Promise<PushResult>): Promise<PushResult> {
        const run = this.remoteTail.then(work, work)
        this.remoteTail = run.then(() => undefined, () => undefined)
        return run
    }

    private trackShutdownRemote(generation: string, remoteP: Promise<PushResult>) {
        this.shutdownRemotePushes.push(remoteP.then(remote => {
            if (remote.failures.length > 0) {
                this.log(`backup batch ${generation} remote ${remote.anyOk ? 'partial' : 'failed'}: ${remote.failures.join('; ')}`)
            }
        }, err => {
            const message = err instanceof Error ? err.message : String(err)
            this.log(`backup batch ${generation} remote failed: ${message}`)
        }))
    }

    /** Resolves to 'shutdown' once exit has been requested, without cancelling `remoteP`. */
    private async remoteResultOrShutdown(remoteP: Promise<PushResult>): Promise<PushResult | 'shutdown'> {
        const observed = remoteP.then(
            remote => remote,
            (err: unknown): PushResult => ({
                anyOk: false,
                failures: [err instanceof Error ? err.message : String(err)],
                retryable: true,
            }),
        )
        return Promise.race([
            observed,
            this.shutdownWait.then(() => 'shutdown' as const),
        ])
    }

    private async publishRemotes(remotes: BackupDest[], generation: string, shards: Map<BackupTableId, Buffer>): Promise<PushResult> {
        remotes = this.uniqueDests(remotes)
        if (remotes.length === 0) {
            return { anyOk: false, failures: [], retryable: false }
        }
        const results = await Promise.allSettled(remotes.map(dest => this.publishDest(dest, generation, shards)))
        const failures: string[] = []
        let anyOk = false
        let retryable = false
        for (let i = 0; i < results.length; i++) {
            const r = results[i]
            if (r.status === 'fulfilled') {
                anyOk = true
                continue
            }
            const f = this.destFailure(remotes[i], r.reason)
            failures.push(f.message)
            if (f.retryable) retryable = true
        }
        return { anyOk, failures, retryable }
    }

    private async publishDest(dest: BackupDest, generation: string, shards: Map<BackupTableId, Buffer>) {
        if (dest.type === 'local') {
            await this.publishToDest(dest, generation, shards)
            return
        }
        await this.withCloudAuth(dest, () =>
            withSftpSession(dest.config, session => this.publishToDest(dest, generation, shards, session)),
        )
    }

    private async publishToDest(dest: BackupDest, generation: string, shards: Map<BackupTableId, Buffer>, session?: SftpSession) {
        await this.enqueueDest(dest, () => this.replaceDestSnapshot(dest, generation, shards, session))
    }

    private async replaceDestSnapshot(dest: BackupDest, generation: string, shards: Map<BackupTableId, Buffer>, session?: SftpSession) {
        // Always re-read. A cached manifest can lag a commit whose acknowledgement was lost,
        // and the next batch would then mix that stale copy with newer shards.
        const previous = await this.readDestManifest(dest, session)
        // A destination may have been emptied or replaced since the last full upload.
        const missing = BACKUP_RESTORE_ORDER.filter(id =>
            !isOptionalBackupTableId(id) && !shards.has(id) && !previous?.tables[id])
        if (missing.length) {
            this.fullRefreshRequired = true
            throw new Error("Backup needs a full refresh, missing " + missing.join(', '))
        }
        await this.gcUnreferenced(dest, this.shardNameSet(previous), session)
        const tables: Partial<Record<BackupTableId, string>> = { ...(previous?.tables ?? {}) }
        const uploaded: string[] = []
        try {
            for (const [id, encrypted] of shards) {
                const filename = backupTableVersionedFilename(id, generation)
                await this.replaceDest(dest, filename, encrypted, session)
                uploaded.push(filename)
                tables[id] = filename
            }
            // Shard directory entries must be durable before the manifest names them.
            if (dest.type === 'local') fsyncDirectory(dest.dir)
            const manifest: BackupManifest = { version: BACKUP_MANIFEST_VERSION, generation, tables }
            await this.replaceDest(dest, BACKUP_MANIFEST_FILENAME, serializeBackupManifest(manifest), session)
            await this.gcUnreferenced(dest, this.shardNameSet(manifest), session)
        } catch (err) {
            await this.discardUnreferencedUploads(dest, uploaded, session)
            throw err
        }
    }

    private shardNameSet(manifest: BackupManifest | null): Set<string> {
        return new Set(manifest ? manifestShardNames(manifest) : [])
    }

    /**
     * Delete shard files outside `keep`. Listing the directory finds leftovers from
     * a crashed process; `orphans` covers a destination whose listing failed.
     * Names that fail to delete stay in `orphans` for the next attempt.
     */
    private async gcUnreferenced(dest: BackupDest, keep: Set<string>, session?: SftpSession) {
        const state = this.stateFor(dest)
        const listed = await this.listDestShards(dest, session)
        const names = new Set<string>()
        if (listed !== null) {
            for (const name of listed) names.add(name)
        }
        for (const name of state.orphans) names.add(name)
        for (const name of names) {
            if (keep.has(name)) {
                state.orphans.delete(name)
                continue
            }
            if (!parseShardFilename(name)) continue
            if (listed === null && !state.orphans.has(name)) continue
            try {
                await this.deleteDestFile(dest, name, session)
                state.orphans.delete(name)
            } catch (err: any) {
                state.orphans.add(name)
                this.log(`failed to remove unreferenced shard ${name}: ${err.message || err}`)
            }
        }
    }

    /**
     * Drop shards from a failed attempt when the published manifest does not name them.
     * A manifest replace that landed and then threw is left alone; the re-read shows
     * those names are live.
     */
    private async discardUnreferencedUploads(dest: BackupDest, uploaded: string[], session?: SftpSession) {
        if (uploaded.length === 0) return
        const state = this.stateFor(dest)
        let live: Set<string>
        try {
            live = this.shardNameSet(await this.readDestManifest(dest, session))
        } catch (err: any) {
            this.log(`failed to re-read manifest after a failed publish: ${err.message || err}`)
            for (const name of uploaded) state.orphans.add(name)
            return
        }
        for (const name of uploaded) {
            if (live.has(name)) continue
            try {
                await this.deleteDestFile(dest, name, session)
                state.orphans.delete(name)
            } catch (err: any) {
                state.orphans.add(name)
                this.log(`failed to remove unreferenced shard ${name}: ${err.message || err}`)
            }
        }
    }

    private async readDestManifest(dest: BackupDest, session?: SftpSession): Promise<BackupManifest | null> {
        switch (dest.type) {
            case 'local': {
                const file = path.join(dest.dir, BACKUP_MANIFEST_FILENAME)
                if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
                    return null
                }
                return parseBackupManifest(fs.readFileSync(file))
            }
            case 'cloud':
            case 'sftp': {
                const chunk = session
                    ? await session.download(BACKUP_MANIFEST_FILENAME)
                    : await this.withCloudAuth(dest, () => sftpDownload(dest.config, BACKUP_MANIFEST_FILENAME))
                if (!chunk.found) return null
                return parseBackupManifest(chunk.data)
            }
            default: {
                const _exhaustive: never = dest
                throw new Error(`Unhandled backup dest: ${_exhaustive}`)
            }
        }
    }

    private async listDestShards(dest: BackupDest, session?: SftpSession): Promise<string[] | null> {
        try {
            switch (dest.type) {
                case 'local': {
                    if (!fs.existsSync(dest.dir)) return []
                    return fs.readdirSync(dest.dir)
                }
                case 'cloud':
                case 'sftp':
                    return session
                        ? await session.list('.')
                        : await this.withCloudAuth(dest, () => sftpList(dest.config, '.'))
                default: {
                    const _exhaustive: never = dest
                    throw new Error(`Unhandled backup dest: ${_exhaustive}`)
                }
            }
        } catch (err: any) {
            this.log(`failed to list backup files on ${dest.type}: ${err.message || err}`)
            return null
        }
    }

    private async deleteDestFile(dest: BackupDest, filename: string, session?: SftpSession) {
        switch (dest.type) {
            case 'local': {
                const file = path.join(dest.dir, filename)
                if (fs.existsSync(file)) {
                    fs.unlinkSync(file)
                    this.log(`removed ${file}`)
                }
                return
            }
            case 'cloud':
            case 'sftp':
                if (session) {
                    await session.unlink(filename)
                } else {
                    await this.withCloudAuth(dest, () => sftpUnlink(dest.config, filename))
                }
                return
            default: {
                const _exhaustive: never = dest
                throw new Error(`Unhandled backup dest: ${_exhaustive}`)
            }
        }
    }

    private async replaceDest(dest: BackupDest, filename: string, encrypted: Buffer, session?: SftpSession) {
        switch (dest.type) {
            case 'local': {
                const destPath = path.join(dest.dir, filename)
                if (filename === BACKUP_MANIFEST_FILENAME) {
                    atomicWriteFile(destPath, encrypted)
                } else {
                    writeNewDurableFile(destPath, encrypted)
                }
                this.log(`${filename} written to ${destPath} (${encrypted.length} bytes)`)
                return
            }
            case 'cloud':
            case 'sftp': {
                if (session) {
                    if (filename === BACKUP_MANIFEST_FILENAME) {
                        await session.atomicReplace(filename, encrypted)
                    } else {
                        await session.upload(filename, encrypted)
                    }
                } else if (dest.type === 'cloud') {
                    await this.putOnCloud(filename, encrypted)
                } else {
                    await this.putOnSftp(dest.config, filename, encrypted)
                }
                const where = dest.type === 'cloud'
                    ? 'cloud'
                    : `SFTP ${dest.config.host}:${dest.config.port ?? 22}`
                this.log(`${filename} uploaded to ${where} (${encrypted.length} bytes)`)
                return
            }
            default: {
                const _exhaustive: never = dest
                throw new Error(`Unhandled backup dest: ${_exhaustive}`)
            }
        }
    }

    private async putOnSftp(config: SftpConfig, filename: string, encrypted: Buffer) {
        if (filename === BACKUP_MANIFEST_FILENAME) {
            await sftpAtomicReplace(config, filename, encrypted)
            return
        }
        await sftpUpload(config, filename, encrypted)
    }

    /** A rejected login means this seed has no cloud account yet: sign up once, then retry. */
    private async putOnCloud(filename: string, encrypted: Buffer) {
        const config = cloudSftpConfig(this.keys.sftpUser, this.keys.sftpPrivateKey)
        await this.withCloudAuth({ type: 'cloud', config }, () => this.putOnSftp(config, filename, encrypted))
    }

    private async withCloudAuth<T>(dest: BackupDest, fn: () => Promise<T>): Promise<T> {
        try {
            return await fn()
        } catch (err) {
            if (dest.type !== 'cloud' || !(err instanceof SftpAuthError)) throw err
            await this.signUpForCloud()
            return await fn()
        }
    }

    private signUpForCloud(): Promise<void> {
        if (!this.cloudSignUp) {
            this.log("no cloud backup account for this seed yet, signing up")
            this.cloudSignUp = provisionCloudAccount(this.keys.sftpUser, this.keys.sftpPublicKey)
                .then(() => { this.log("cloud backup account ready") })
                .finally(() => { this.cloudSignUp = null })
        }
        return this.cloudSignUp
    }

    private async waitUntilUploadsIdle(timeoutMs: number): Promise<void> {
        const start = Date.now()
        while (this.batchInProgress) {
            if (Date.now() - start > timeoutMs) {
                return
            }
            await new Promise<void>(resolve => setTimeout(resolve, 25))
        }
    }

    private async withTimeout(work: Promise<void>, timeoutMs: number, msg: string): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
            await Promise.race([
                work,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error(msg)), timeoutMs)
                }),
            ])
        } finally {
            if (timer) clearTimeout(timer)
        }
    }

    /**
     * Run before DB/storage teardown: clear debounce timers, release any in-flight remote
     * wait, then snapshot every table locally. Remotes already running and remotes started
     * for this flush are bounded by shutdownFlushMs.
     */
    async shutdown(): Promise<void> {
        this.shuttingDown = true
        this.releaseShutdownWait()
        this.clearAllDebounce()
        await this.waitUntilUploadsIdle(this.waitInFlightMs)
        try {
            await this.publishBatch(BACKUP_RESTORE_ORDER)
        } catch (err: any) {
            this.log(`Shutdown backup failed: ${err.message}`)
        }
        if (this.shutdownRemotePushes.length === 0) return
        try {
            await this.withTimeout(
                Promise.allSettled(this.shutdownRemotePushes).then(() => undefined),
                this.shutdownFlushMs,
                `Shutdown backup flush timed out after ${this.shutdownFlushMs}ms`,
            )
        } catch (err: any) {
            this.log(`Shutdown backup failed: ${err.message}`)
        }
    }
}
