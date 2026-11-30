import { globSync, rmSync } from 'node:fs'

for (const target of process.argv.slice(2)) {
    const paths = target.endsWith('/*') ? globSync(target) : [target]
    for (const path of paths) {
        rmSync(path, { recursive: true, force: true, maxRetries: 3 })
    }
}
