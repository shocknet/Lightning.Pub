// The npm lockfile covers the package, but its native addon ships separately.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import checksums from './sqlite-sha256.json' with { type: 'json' }

export function archiveName(version, abi, platform, arch, musl) {
    const target = platform === 'linux' && musl ? 'linuxmusl' : platform
    return `better-sqlite3-v${version}-node-v${abi}-${target}-${arch}.tar.gz`
}

function checksum(name) {
    const expected = checksums[name]
    if (!expected) throw new Error(`No pinned checksum for ${name}. Use Node 24 on a supported platform.`)
    return expected
}

export function verifyArchive(name, bytes, source = name) {
    const expected = checksum(name)
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
        throw new Error(`SHA-256 mismatch for ${source}. Refusing to unpack SQLite.`)
    }
}

async function getArchive(version, name) {
    checksum(name)
    const url = `https://github.com/WiseLibs/better-sqlite3/releases/download/v${version}/${name}`
    // Reuse prebuild-install's cache, but authenticate every cache hit.
    const prefix = createHash('sha512').update(url).digest('hex').slice(0, 6)
    const cache = join(process.env.npm_config_cache || join(homedir(), '.npm'), '_prebuilds')
    const path = join(cache, `${prefix}-${name}`)
    let bytes
    try {
        bytes = await readFile(path)
    } catch (err) {
        if (err.code !== 'ENOENT') throw err
    }
    if (bytes) {
        verifyArchive(name, bytes, path)
        return bytes
    }
    if (process.env.npm_config_offline === 'true') throw new Error(`SQLite archive missing in offline mode: ${path}`)
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
    if (!response.ok) throw new Error(`Failed to download ${name}: HTTP ${response.status}`)
    // Published archives are under 2 MiB. Bound the response before hashing it.
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
        size += chunk.length
        if (size > 4 * 1024 * 1024) throw new Error(`Oversized SQLite archive: ${name}`)
        chunks.push(chunk)
    }
    bytes = Buffer.concat(chunks)
    verifyArchive(name, bytes)
    try {
        await mkdir(cache, { recursive: true })
        await writeFile(path, bytes, { flag: 'wx' })
    } catch (err) {
        if (err.code !== 'EEXIST') console.warn('Could not cache SQLite archive:', err.message)
    }
    return bytes
}

async function install() {
    const manifest = fileURLToPath(import.meta.resolve('better-sqlite3/package.json'))
    const { version } = JSON.parse(await readFile(manifest, 'utf8'))
    const musl = process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime
    const name = archiveName(version, process.versions.modules, process.platform, process.arch, musl)
    const archive = await getArchive(version, name)
    const binding = 'build/Release/better_sqlite3.node'
    const tar = spawn('tar', ['-xzf', '-', binding], {
        cwd: dirname(manifest), stdio: ['pipe', 'inherit', 'inherit']
    })
    const [[code]] = await Promise.all([once(tar, 'close'), pipeline([archive], tar.stdin)])
    if (code !== 0) throw new Error(`Could not extract ${name}`)
    // Check dynamic linking before the installer replaces an existing installation.
    const { default: Database } = await import('better-sqlite3')
    const db = new Database(':memory:')
    db.prepare('SELECT 1').get()
    db.close()
    console.log(`Verified and loaded ${name}`)
}

if (import.meta.main) await install()
