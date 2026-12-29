import crypto from 'crypto';
import { User } from './entity/User.js';
import { UserBasicAuth } from './entity/UserBasicAuth.js';
import { getLogger } from '../helpers/logger.js';
import EventsLogManager from './eventsLog.js';
import { StorageInterface } from './db/storageInterface.js';
import { UserAccess } from './entity/UserAccess.js';
import { In, LessThan } from 'typeorm';
import { BalanceRow, mapBalanceBackupRow } from '../backup/segments.js';
import { InsufficientBalanceError } from '../main/invoicePaymentErrors.js';
export default class {
    dbs: StorageInterface
    eventsLog: EventsLogManager
    constructor(dbs: StorageInterface, eventsLog: EventsLogManager) {
        this.dbs = dbs
        this.eventsLog = eventsLog
    }


    async ExportBalances(txId?: string): Promise<BalanceRow[]> {
        const users = await this.dbs.Find<User>('User', {}, txId)
        return users.map(mapBalanceBackupRow)
    }

    async RestoreBalances(balances: BalanceRow[], txId: string): Promise<number> {
        let restoredUsers = 0;
        for (const user of balances) {
            try {
                await this.dbs.CreateAndSave<User>('User', {
                    user_id: user.user_id,
                    balance_sats: user.balance_sats,
                    locked: user.locked,
                }, txId)
                restoredUsers++;
            } catch (error: any) {
                getLogger({ component: "backupRestore" })("error restoring user", error.message)
            }
        }
        return restoredUsers;

    }

    async AddUser(balance: number, txId: string): Promise<User> {
        if (!Number.isSafeInteger(balance) || balance < 0) {
            throw new Error("balance must be a non-negative integer number of sats")
        }
        if (balance && process.env.ALLOW_BALANCE_MIGRATION !== 'true') {
            throw new Error("balance migration is not allowed")
        }
        getLogger({})("Adding user with balance", balance)
        return this.dbs.CreateAndSave<User>('User', {
            user_id: crypto.randomBytes(32).toString('hex'),
            balance_sats: balance
        }, txId)
    }

    async GetUsers(filter: {
        skip?: number
        take?: number
        sortBy?: 'updated_at' | 'balance' | 'user_id' | 'last_seen'
        sortDir?: 'ASC' | 'DESC'
    }): Promise<{ users: User[], total: number }> {
        const take = filter.take || 20
        const dir: 'ASC' | 'DESC' = filter.sortDir === 'ASC' ? 'ASC' : 'DESC'
        if (filter.sortBy === 'last_seen') {
            const [users, total] = await this.dbs.FindUsersByLastSeen<User>(filter.skip, take, dir)
            return { users, total }
        }
        const order = userOrderFor(filter.sortBy, dir)
        const [users, total] = await this.dbs.FindAndCount<User>('User', { skip: filter.skip, take, order })
        return { users, total }
    }

    /*     async AddBasicUser(name: string, secret: string): Promise<UserBasicAuth> {
            return this.DB.transaction(async tx => {
                const user = await this.AddUser(0, tx)
                const newUserAuth = tx.getRepository(UserBasicAuth).create({
                    user: user,
                    name: name,
                    secret_sha256: crypto.createHash('sha256').update(secret).digest('base64')
                })
                return tx.getRepository(UserBasicAuth).save(newUserAuth)
            })
        } */
    FindUser(userId: string, txId?: string) {
        return this.dbs.FindOne<User>('User', { where: { user_id: userId } }, txId)
    }
    async GetUser(userId: string, txId?: string): Promise<User> {
        const user = await this.FindUser(userId, txId)
        if (!user) {
            throw new Error(`user not found`)
        }
        return user
    }

    async UnbanUser(userId: string, txId?: string) {
        const affected = await this.dbs.Update<User>('User', { user_id: userId }, { locked: false }, txId)
        if (!affected) {
            throw new Error("unaffected user unlock")
        }
    }

    async BanUser(userId: string, txId?: string) {
        const user = await this.GetUser(userId, txId)
        const affected = await this.dbs.Update<User>('User', { user_id: userId }, { balance_sats: 0, locked: true }, txId)
        if (!affected) {
            throw new Error("unaffected ban user")
        }
        if (user.balance_sats > 0) {
            this.dbs.AfterCommit(txId, () => this.eventsLog.LogEvent({ type: 'balance_decrement', userId, appId: "", appUserId: "", balance: user.balance_sats, data: 'ban', amount: user.balance_sats }))
        }
        return user
    }
    async IncrementUserBalance(userId: string, increment: number, reason: string, txId?: string) {
        if (txId) {
            return this.IncrementUserBalanceInTx(userId, increment, reason, txId)
        }

        await this.dbs.Tx(async tx => {
            await this.IncrementUserBalanceInTx(userId, increment, reason, tx)
        }, `incrementing user ${userId} balance by ${increment}`)
    }

    async IncrementUserBalanceInTx(userId: string, increment: number, reason: string, txId: string) {
        if (increment < 0) {
            throw new Error("increment cannot be negative")
        }
        if (!Number.isSafeInteger(increment)) {
            throw new Error("increment must be an integer number of sats")
        }
        const user = await this.GetUser(userId, txId)
        const affected = await this.dbs.Increment<User>('User', { user_id: userId, balance_sats: user.balance_sats }, "balance_sats", increment, txId)
        if (!affected) {
            getLogger({ userId: userId, component: "balanceUpdates" })("user unaffected by increment")
            throw new Error("unaffected balance increment")
        }
        getLogger({ userId: userId, component: "balanceUpdates" })("incremented balance from", user.balance_sats, "sats, by", increment, "sats")
        this.dbs.AfterCommit(txId, () => this.eventsLog.LogEvent({ type: 'balance_increment', userId, appId: "", appUserId: "", balance: user.balance_sats, data: reason, amount: increment }))
    }

    async DecrementUserBalance(userId: string, decrement: number, reason: string, txId?: string) {
        if (txId) {
            return this.DecrementUserBalanceInTx(userId, decrement, reason, txId)
        }

        await this.dbs.Tx(async tx => {
            await this.DecrementUserBalanceInTx(userId, decrement, reason, tx)
        }, `decrementing user ${userId} balance by ${decrement}`)
    }

    async DecrementUserBalanceInTx(userId: string, decrement: number, reason: string, txId: string) {
        if (decrement < 0) {
            throw new Error("decrement cannot be negative")
        }
        if (!Number.isSafeInteger(decrement)) {
            throw new Error("decrement must be an integer number of sats")
        }
        const user = await this.GetUser(userId, txId)
        if (!user || user.balance_sats < decrement) {
            getLogger({ userId: userId, component: "balanceUpdates" })("not enough balance to decrement")
            throw new InsufficientBalanceError()
        }
        const affected = await this.dbs.Decrement<User>('User', { user_id: userId, balance_sats: user.balance_sats }, "balance_sats", decrement, txId)
        if (!affected) {
            getLogger({ userId: userId, component: "balanceUpdates" })("user unaffected by decrement")
            throw new Error("unaffected balance decrement")
        }
        getLogger({ userId: userId, component: "balanceUpdates" })("decremented balance from", user.balance_sats, "sats, by", decrement, "sats")
        this.dbs.AfterCommit(txId, () => this.eventsLog.LogEvent({ type: 'balance_decrement', userId, appId: "", appUserId: "", balance: user.balance_sats, data: reason, amount: decrement }))
    }

    async UpdateUser(userId: string, update: Partial<User>, txId?: string) {
        const user = await this.GetUser(userId, txId)
        await this.dbs.Update<User>('User', user.serial_id, update, txId)
    }

    async GetLastSeenForUsers(userIds: string[], txId?: string): Promise<Map<string, number>> {
        const seen = new Map<string, number>()
        if (userIds.length === 0) return seen
        const rows = await this.dbs.Find<UserAccess>('UserAccess', { where: { user_id: In(userIds) } }, txId)
        for (const row of rows) seen.set(row.user_id, row.last_seen_at_unix)
        return seen
    }

    async UpsertUserAccess(userId: string, lastSeenAtUnix: number, txId?: string) {
        return this.dbs.CreateAndSave<UserAccess>('UserAccess', { user_id: userId, last_seen_at_unix: lastSeenAtUnix }, txId)
    }

    async GetInactiveUsers(inactiveForDays: number) {
        const seconds = inactiveForDays * 24 * 60 * 60
        const now = Math.floor(Date.now() / 1000)
        const lastSeenAtUnix = now - seconds
        return this.dbs.Find<UserAccess>('UserAccess', { where: { last_seen_at_unix: LessThan(lastSeenAtUnix) } })
    }

    async DeleteUserAccess(userId: string, txId?: string) {
        return this.dbs.Delete<UserAccess>('UserAccess', { user_id: userId }, txId)
    }
}

function userOrderFor(
    sortBy: 'updated_at' | 'balance' | 'user_id' | undefined,
    dir: 'ASC' | 'DESC'
): Record<string, 'ASC' | 'DESC'> {
    if (sortBy === 'balance') return { balance_sats: dir, serial_id: dir }
    if (sortBy === 'user_id') return { user_id: dir, serial_id: dir }
    return { updated_at: dir, serial_id: dir }
}
