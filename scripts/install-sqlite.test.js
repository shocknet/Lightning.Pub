import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveName, verifyArchive } from './install-sqlite.js'
import checksums from './sqlite-sha256.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

test('every supported SQLite prebuild has a pinned SHA-256 digest', () => {
    const version = pkg.dependencies['better-sqlite3']
    for (const abi of ['137', '141']) {
        for (const arch of ['x64', 'arm64', 'arm']) {
            for (const musl of [false, true]) {
                const name = archiveName(version, abi, 'linux', arch, musl)
                assert.match(checksums[name], /^[0-9a-f]{64}$/)
            }
            if (arch === 'arm') continue
            for (const platform of ['darwin', 'win32']) {
                const name = archiveName(version, abi, platform, arch, false)
                assert.match(checksums[name], /^[0-9a-f]{64}$/)
            }
        }
    }
})

test('rejects modified archives and unknown versions before extraction', () => {
    const name = archiveName(pkg.dependencies['better-sqlite3'], '137', 'linux', 'x64', false)
    assert.throws(() => verifyArchive(name, Buffer.from('corrupt')), /SHA-256 mismatch/)
    assert.throws(() => verifyArchive('unknown', Buffer.alloc(0)), /No pinned checksum/)
})
