import { loadEnvFile } from 'node:process'

try {
    loadEnvFile(process.env.DOTENV_CONFIG_PATH || undefined)
} catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
    }
}
