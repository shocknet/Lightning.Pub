// BACKUP: Key derivation from backup phrase
// Each derivation version pins its own parameters, so they can be tightened
// in a new version without invalidating existing backups.

import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { opensshEd25519FromSeed } from './sshKey.js'

if (typeof crypto.argon2 !== 'function') {
    throw new Error(`Lightning.Pub requires Node.js 24.7.0 or newer with built-in Argon2 support. Found Node.js ${process.version} with OpenSSL ${process.versions.openssl}.`)
}

const argon2 = promisify(crypto.argon2)

// --- Derivation v1 ---
// A version fully determines all outputs, including the SFTP login, so a backup's version
// cannot be recorded anywhere readable before deriving it. Keep every version forever;
// once a second exists, restore must try them newest-first until a shard decrypts.

export type DerivedKeys = {
    encKey: Buffer   // 32 bytes — AES-256-GCM key for .enc dialtone files
    sftpUser: string // hex-encoded 32 bytes
    sftpPass: string // hex-encoded 32 bytes — custom SFTP password override / legacy
    /** OpenSSH ed25519 PEM for managed-cloud SFTP. Never sent off-node. */
    sftpPrivateKey: string
    /** OpenSSH one-liner (`ssh-ed25519 AAAA…`) posted at cloud provision. */
    sftpPublicKey: string
}

type DerivationParams = {
    version: number
    normalize: (phrase: string) => string
    argon2Salt: Buffer
    argon2MemoryCost: number
    argon2TimeCost: number
    argon2Parallelism: number
    encLabel: string
    ftpLabel: string
    /** Separate from ftpLabel so a captured password cannot become the SSH key. */
    sshLabel: string
}

const DERIVATION_VERSIONS: Record<number, DerivationParams> = {
    1: {
        version: 1,
        normalize: (phrase: string) => phrase.toLowerCase().trim().replace(/\s+/g, ' '),
        argon2Salt: Buffer.from('lightning-pub-backup/v1', 'utf-8'),
        argon2MemoryCost: 65536,  // 64 MiB
        argon2TimeCost: 3,
        argon2Parallelism: 1,
        encLabel: 'lightning-pub/enc/v1',
        ftpLabel: 'lightning-pub/ftp/v1',
        sshLabel: 'lightning-pub/ssh/v1',
    }
}

export const LATEST_DERIVATION_VERSION = 1

function getDerivationParams(version: number): DerivationParams {
    const params = DERIVATION_VERSIONS[version]
    if (!params) {
        throw new Error(`Unknown derivation version: ${version}`)
    }
    return params
}

async function deriveMaster(phrase: string, params: DerivationParams): Promise<Buffer> {
    return argon2('argon2id', {
        message: params.normalize(phrase),
        nonce: params.argon2Salt,
        memory: params.argon2MemoryCost,
        passes: params.argon2TimeCost,
        parallelism: params.argon2Parallelism,
        tagLength: 32,
    })
}

function hkdfExpand(master: Buffer, info: string, length: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        crypto.hkdf('sha256', master, Buffer.alloc(0), info, length, (err, derivedKey) => {
            if (err) return reject(err)
            resolve(Buffer.from(derivedKey))
        })
    })
}

// Derive enc_key and SFTP credentials from a backup phrase.
// This is the only entry point for key derivation — all consumers use this.
//
// Phrase validation (aezeed wordlist/checksum) is a UX gate only;
// derivation correctness does NOT depend on aezeed validity.
// Future code must NOT couple this function to any aezeed library.
export async function deriveBackupKeys(phrase: string, version: number = LATEST_DERIVATION_VERSION): Promise<DerivedKeys> {
    const params = getDerivationParams(version)
    const master = await deriveMaster(phrase, params)

    const encKey = await hkdfExpand(master, params.encLabel, 32)
    const ftpRaw = await hkdfExpand(master, params.ftpLabel, 64)
    const sshSeed = await hkdfExpand(master, params.sshLabel, 32)
    const ssh = opensshEd25519FromSeed(sshSeed)

    return {
        encKey,
        sftpUser: ftpRaw.subarray(0, 32).toString('hex'),
        sftpPass: ftpRaw.subarray(32, 64).toString('hex'),
        sftpPrivateKey: ssh.privateKey,
        sftpPublicKey: ssh.publicKey,
    }
}
