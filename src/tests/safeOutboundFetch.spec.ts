import http from "node:http"
import {
    isMetadataIPv4,
    isMetadataIPv6,
    isBlockedCallbackIp,
    validateCallbackUrlForEgress,
    assertCallbackUrlAllowed,
    safeOutboundFetch,
    SafeOutboundFetchError,
} from "../services/helpers/safeOutboundFetch.js"
import { TestBase } from "./testBase.js"

export const ignore = false
export const dev = false

export default async (T: TestBase) => {
    T.d("Starting safeOutboundFetch egress policy tests")

    T.expect(isMetadataIPv4("169.254.169.254")).to.equal(true)
    T.expect(isMetadataIPv4("169.254.170.2")).to.equal(true)
    T.expect(isMetadataIPv4("127.0.0.1")).to.equal(false)
    T.expect(isMetadataIPv4("10.0.0.1")).to.equal(false)
    T.expect(isMetadataIPv4("192.168.1.1")).to.equal(false)
    T.expect(isMetadataIPv4("8.8.8.8")).to.equal(false)

    T.expect(isMetadataIPv6("::ffff:169.254.169.254")).to.equal(true)
    T.expect(isMetadataIPv6("::ffff:a9fe:a9fe")).to.equal(true)
    T.expect(isMetadataIPv6("0:0:0:0:0:ffff:169.254.169.254")).to.equal(true)
    T.expect(isMetadataIPv6("fd00:ec2::254")).to.equal(true)
    T.expect(isMetadataIPv6("64:ff9b::169.254.169.254")).to.equal(true)
    T.expect(isMetadataIPv6("::1")).to.equal(false)

    T.expect(isBlockedCallbackIp("127.0.0.1")).to.equal(false)
    T.expect(isBlockedCallbackIp("::1")).to.equal(false)
    T.expect(isBlockedCallbackIp("0:0:0:0:0:0:0:1")).to.equal(false)
    T.expect(isBlockedCallbackIp("10.0.0.1")).to.equal(true)
    T.expect(isBlockedCallbackIp("172.16.0.1")).to.equal(true)
    T.expect(isBlockedCallbackIp("192.168.1.10")).to.equal(true)
    T.expect(isBlockedCallbackIp("100.64.0.1")).to.equal(true)
    T.expect(isBlockedCallbackIp("169.254.169.254")).to.equal(true)
    T.expect(isBlockedCallbackIp("8.8.8.8")).to.equal(false)
    T.expect(isBlockedCallbackIp("::ffff:192.168.1.1")).to.equal(true)
    T.expect(isBlockedCallbackIp("::ffff:ac17:7")).to.equal(true)
    T.expect(isBlockedCallbackIp("0:0:0:0:0:ffff:10.0.0.1")).to.equal(true)
    T.expect(isBlockedCallbackIp("::ffff:127.0.0.1")).to.equal(false)
    T.expect(isBlockedCallbackIp("::ffff:7f00:1")).to.equal(false)
    T.expect(isBlockedCallbackIp("fe80::1%eth0")).to.equal(true)
    T.expect(isBlockedCallbackIp("fc::1")).to.equal(false)

    const assertBlocked = (url: string) => {
        try {
            validateCallbackUrlForEgress(new URL(url))
            T.expect.fail(`expected blocked url: ${url}`)
        } catch (err) {
            T.expect(err).to.be.instanceOf(SafeOutboundFetchError)
        }
    }

    assertBlocked("http://169.254.169.254/latest/meta-data/")
    assertBlocked("http://metadata.google.internal/computeMetadata/v1/")
    assertBlocked("http://metadata.google.internal./computeMetadata/v1/")
    assertBlocked("http://user:pass@example.com/callback")
    assertBlocked("file:///etc/passwd")
    assertBlocked("http://10.0.0.1/callback")
    assertBlocked("http://172.16.0.1/callback")
    assertBlocked("http://192.168.1.10/webhook")
    assertBlocked("http://[::ffff:192.168.1.10]/webhook")
    assertBlocked("http://[::ffff:172.23.0.7]:8081/e2e-mapped")
    assertBlocked("http://[::ffff:10.0.0.5]:8080/path")
    assertBlocked("http://[::ffff:169.254.169.254]/latest/meta-data/")
    assertBlocked("http://[0:0:0:0:0:ffff:10.0.0.1]/webhook")
    assertBlocked("http://[fd00::1]/webhook")
    assertBlocked("http://[fd00:ec2::254]/latest/meta-data/")
    assertBlocked("http://[fe80::1]/webhook")
    assertBlocked("http://[fec0::1]/webhook")
    assertBlocked("http://[64:ff9b::10.0.0.1]/webhook")
    assertBlocked("http://[64:ff9b::169.254.169.254]/latest/meta-data/")
    assertBlocked("http://[64:ff9b:1::1]/webhook")
    assertBlocked("http://[::ffff:0:10.0.0.1]/webhook")
    assertBlocked("http://[::10.0.0.1]/webhook")
    assertBlocked("http://[2002:0a00:0001::1]/webhook")

    try {
        assertCallbackUrlAllowed("http://[::ffff:172.23.0.7]:8081/e2e-mapped?invoice={invoice}")
        T.expect.fail("expected blocked template url")
    } catch (err) {
        T.expect(err).to.be.instanceOf(SafeOutboundFetchError)
    }

    validateCallbackUrlForEgress(new URL("http://127.0.0.1/callback"))
    validateCallbackUrlForEgress(new URL("http://localhost/callback"))
    validateCallbackUrlForEgress(new URL("http://[::1]/callback"))
    validateCallbackUrlForEgress(new URL("http://[::ffff:127.0.0.1]/callback"))
    validateCallbackUrlForEgress(new URL("http://[2606:4700:4700::1111]/callback"))
    validateCallbackUrlForEgress(new URL("http://[2002:0808:0808::1]/callback"))
    validateCallbackUrlForEgress(new URL("https://example.com/callback?invoice={invoice}"))
    assertCallbackUrlAllowed("http://127.0.0.1/callback?invoice={invoice}")
    assertCallbackUrlAllowed("http://[::1]/callback?invoice={invoice}")

    try {
        await safeOutboundFetch("http://[::ffff:172.23.0.7]:8081/e2e-mapped")
        T.expect.fail("expected safeOutboundFetch to block IPv4-mapped IPv6 private address")
    } catch (err) {
        T.expect(err).to.be.instanceOf(SafeOutboundFetchError)
    }

    const redirectServer = http.createServer((_req, res) => {
        res.writeHead(302, { Location: "http://[::ffff:10.0.0.5]:8080/secret" })
        res.end()
    })
    await new Promise<void>(resolve => redirectServer.listen(0, "127.0.0.1", resolve))
    try {
        const addr = redirectServer.address()
        if (!addr || typeof addr === "string") throw new Error("redirect server failed to bind")
        try {
            await safeOutboundFetch(`http://127.0.0.1:${addr.port}/start`)
            T.expect.fail("expected safeOutboundFetch to block redirect to IPv4-mapped IPv6 private address")
        } catch (err) {
            T.expect(err).to.be.instanceOf(SafeOutboundFetchError)
        }
    } finally {
        await new Promise<void>(resolve => redirectServer.close(() => resolve()))
    }

    T.d("Finished safeOutboundFetch egress policy tests")
}
