import dns from "node:dns"
import http from "node:http"
import https from "node:https"
import { isIP } from "node:net"
import fetch, { RequestInit, Response } from "node-fetch"

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const DEFAULT_TIMEOUT_MS = 5_000
const DEFAULT_MAX_REDIRECTS = 3
const URI_TEMPLATE_PLACEHOLDER = "placeholder"

export type SafeOutboundFetchOptions = {
    method?: string
    headers?: Record<string, string>
    rejectUnauthorized?: boolean
    timeoutMs?: number
    maxRedirects?: number
}

export type SafeOutboundFetchResult = {
    status: number
    ok: boolean
}

export class SafeOutboundFetchError extends Error {
    constructor(message: string) {
        super(message)
        this.name = "SafeOutboundFetchError"
    }
}

const blockedHostnames = new Set([
    "metadata.google.internal",
    "metadata.goog",
])

const parseIPv4Octets = (ip: string): number[] | null => {
    const parts = ip.split(".")
    if (parts.length !== 4) return null
    const octets = parts.map(p => (/^\d+$/.test(p) ? Number(p) : NaN))
    if (octets.some(o => Number.isNaN(o) || o < 0 || o > 255)) return null
    return octets
}

const hextetsToIPv4 = (high: number, low: number): string =>
    `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`

const parseIPv6Group = (group: string): number[] | null => {
    if (group === "") return []
    const out: number[] = []
    for (const token of group.split(":")) {
        if (token.includes(".")) {
            const octets = parseIPv4Octets(token)
            if (!octets) return null
            out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
        } else {
            if (!/^[0-9a-f]{1,4}$/.test(token)) return null
            out.push(parseInt(token, 16))
        }
    }
    return out
}

const parseIPv6Hextets = (ip: string): number[] | null => {
    const bare = ip.toLowerCase().split("%")[0]
    if (isIP(bare) !== 6) return null
    const halves = bare.split("::")
    if (halves.length > 2) return null
    const left = parseIPv6Group(halves[0])
    if (!left) return null
    if (halves.length === 1) {
        return left.length === 8 ? left : null
    }
    const right = parseIPv6Group(halves[1])
    if (!right) return null
    const missing = 8 - left.length - right.length
    if (missing < 1) return null
    return [...left, ...new Array<number>(missing).fill(0), ...right]
}

const isZeroSlice = (hextets: number[], start: number, end: number): boolean => {
    for (let i = start; i < end; i++) {
        if (hextets[i] !== 0) return false
    }
    return true
}

const extractMappedIPv4 = (hextets: number[]): string | null => {
    if (isZeroSlice(hextets, 0, 5) && hextets[5] === 0xffff) {
        return hextetsToIPv4(hextets[6], hextets[7])
    }
    return null
}

const extractEmbeddedIPv4 = (hextets: number[]): string | null => {
    const mapped = extractMappedIPv4(hextets)
    if (mapped) return mapped
    if (isZeroSlice(hextets, 0, 6) && (hextets[6] !== 0 || hextets[7] > 1)) {
        return hextetsToIPv4(hextets[6], hextets[7])
    }
    if (isZeroSlice(hextets, 0, 4) && hextets[4] === 0xffff && hextets[5] === 0) {
        return hextetsToIPv4(hextets[6], hextets[7])
    }
    if (hextets[0] === 0x0064 && hextets[1] === 0xff9b && isZeroSlice(hextets, 2, 6)) {
        return hextetsToIPv4(hextets[6], hextets[7])
    }
    if (hextets[0] === 0x2002) {
        return hextetsToIPv4(hextets[1], hextets[2])
    }
    return null
}

export const isMetadataIPv4 = (ip: string): boolean => {
    const octets = parseIPv4Octets(ip)
    if (!octets) return false
    const [a, b, c, d] = octets
    if (a === 169 && b === 254 && c === 169 && d === 254) return true
    if (a === 169 && b === 254 && c === 170 && d === 2) return true
    return false
}

export const isMetadataIPv6 = (ip: string): boolean => {
    const hextets = parseIPv6Hextets(ip)
    if (!hextets) return false
    if (hextets[0] === 0xfd00 && hextets[1] === 0x0ec2 && isZeroSlice(hextets, 2, 7) && hextets[7] === 0x0254) {
        return true
    }
    const embedded = extractEmbeddedIPv4(hextets)
    return embedded !== null && isMetadataIPv4(embedded)
}

export const isMetadataIp = (ip: string): boolean => {
    const version = isIP(ip)
    if (version === 4) return isMetadataIPv4(ip)
    if (version === 6) return isMetadataIPv6(ip)
    return false
}

export const isLoopbackIPv4 = (ip: string): boolean => {
    const octets = parseIPv4Octets(ip)
    return octets !== null && octets[0] === 127
}

export const isPrivateIPv4 = (ip: string): boolean => {
    const octets = parseIPv4Octets(ip)
    if (!octets) return false
    const [a, b] = octets
    if (a === 10) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return false
}

export const isLoopbackIPv6 = (ip: string): boolean => {
    const hextets = parseIPv6Hextets(ip)
    if (!hextets) return false
    if (isZeroSlice(hextets, 0, 7) && hextets[7] === 1) return true
    const mapped = extractMappedIPv4(hextets)
    return mapped !== null && isLoopbackIPv4(mapped)
}

export const isPrivateIPv6 = (ip: string): boolean => {
    const hextets = parseIPv6Hextets(ip)
    if (!hextets) return false
    const embedded = extractEmbeddedIPv4(hextets)
    if (embedded !== null) return isPrivateIPv4(embedded)
    if (hextets[0] === 0x0064 && hextets[1] === 0xff9b && hextets[2] === 0x0001) return true
    if ((hextets[0] & 0xfe00) === 0xfc00) return true
    if ((hextets[0] & 0xffc0) === 0xfe80) return true
    if ((hextets[0] & 0xffc0) === 0xfec0) return true
    return false
}

export const isBlockedCallbackIp = (ip: string): boolean => {
    const version = isIP(ip)
    if (version === 4) {
        if (isLoopbackIPv4(ip)) return false
        return isPrivateIPv4(ip) || isMetadataIPv4(ip)
    }
    if (version === 6) {
        if (isLoopbackIPv6(ip)) return false
        return isPrivateIPv6(ip) || isMetadataIPv6(ip)
    }
    return false
}

export const validateCallbackUrlForEgress = (url: URL): void => {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new SafeOutboundFetchError("callback url protocol must be http or https")
    }
    if (url.username || url.password) {
        throw new SafeOutboundFetchError("callback url must not include credentials")
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
    const normalizedHostname = host.replace(/\.+$/, "")
    if (blockedHostnames.has(normalizedHostname)) {
        throw new SafeOutboundFetchError("callback url hostname is not allowed")
    }
    if (isIP(host) !== 0 && isBlockedCallbackIp(host)) {
        throw new SafeOutboundFetchError("callback url resolves to a blocked address")
    }
}

export const assertCallbackUrlAllowed = (url: string): void => {
    if (!url) {
        return
    }
    const forParse = url.replace(/\{[^}]+\}/g, URI_TEMPLATE_PLACEHOLDER)
    let parsed: URL
    try {
        parsed = new URL(forParse)
    } catch {
        throw new SafeOutboundFetchError("callback url is invalid")
    }
    validateCallbackUrlForEgress(parsed)
}

const safeLookup = (
    hostname: string,
    options: dns.LookupOptions,
    callback: (...args: unknown[]) => void,
) => {
    const returnAll = (options as dns.LookupAllOptions).all === true
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) {
            if (returnAll) {
                callback(err, [])
            } else {
                callback(err, "", 4)
            }
            return
        }
        const records = (addresses as dns.LookupAddress[]).filter(
            record => !isBlockedCallbackIp(record.address)
        )
        if (records.length === 0) {
            const blocked = new SafeOutboundFetchError("callback url resolves to a blocked address")
            if (returnAll) {
                callback(blocked, [])
            } else {
                callback(blocked, "", 4)
            }
            return
        }
        if (returnAll) {
            callback(null, records)
            return
        }
        const first = records[0]
        callback(null, first.address, first.family)
    })
}

const createAgent = (protocol: string, rejectUnauthorized: boolean): http.Agent | https.Agent => {
    if (protocol === "https:") {
        return new https.Agent({ rejectUnauthorized, lookup: safeLookup as typeof dns.lookup })
    }
    return new http.Agent({ lookup: safeLookup as typeof dns.lookup })
}

const drainResponseBody = (response: Response): void => {
    response.body?.resume()
}

const fetchWithTimeout = async (url: string, init: RequestInit, timeoutMs: number): Promise<Response> => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
        return await fetch(url, { ...init, signal: controller.signal as RequestInit["signal"] })
    } catch (err: any) {
        if (err?.name === "AbortError") {
            throw new SafeOutboundFetchError(`callback request timed out after ${timeoutMs}ms`)
        }
        throw err
    } finally {
        clearTimeout(timeout)
    }
}

export const safeOutboundFetch = async (
    url: string,
    options: SafeOutboundFetchOptions = {}
): Promise<SafeOutboundFetchResult> => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    const rejectUnauthorized = options.rejectUnauthorized ?? true
    let currentUrl = url
    let redirectCount = 0

    while (true) {
        let parsedUrl: URL
        try {
            parsedUrl = new URL(currentUrl)
        } catch {
            throw new SafeOutboundFetchError("callback url is invalid")
        }
        validateCallbackUrlForEgress(parsedUrl)

        const response = await fetchWithTimeout(currentUrl, {
            method: options.method ?? "GET",
            headers: options.headers,
            agent: createAgent(parsedUrl.protocol, rejectUnauthorized),
            redirect: "manual",
        }, timeoutMs)

        if (REDIRECT_STATUSES.has(response.status)) {
            const location = response.headers.get("location")
            drainResponseBody(response)
            if (!location) {
                throw new SafeOutboundFetchError("callback redirect response missing location header")
            }
            redirectCount++
            if (redirectCount > maxRedirects) {
                throw new SafeOutboundFetchError(`callback exceeded max redirects (${maxRedirects})`)
            }
            currentUrl = new URL(location, currentUrl).toString()
            continue
        }

        drainResponseBody(response)
        return { status: response.status, ok: response.ok }
    }
}
