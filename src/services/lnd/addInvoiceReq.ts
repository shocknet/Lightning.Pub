import { Invoice } from "../../../proto/lnd/lightning";

// LND v0.22 (PR #11632) rejects control chars (including newlines) and ZWJ/bidi
// format characters in BOLT 11 descriptions.
export function sanitizeBoltText(input?: string): string {
    if (!input) {
        return "";
    }
    return input
        .replace(/[\r\n\t]+/g, " ")
        .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
        .trim();
}

export const AddInvoiceReq = (value: number, expiry = 60 * 60, privateHints = false, memo?: string, blind = false, descriptionHash?: Buffer): Invoice => ({
    expiry: BigInt(expiry),
    memo: descriptionHash ? "" : sanitizeBoltText(memo),
    private: blind ? false : privateHints,
    value: BigInt(value),

    fallbackAddr: "",
    cltvExpiry: 0n,
    descriptionHash: descriptionHash || Buffer.alloc(0),
    features: {},
    isAmp: false,
    rPreimage: Buffer.alloc(0),
    routeHints: [],
    valueMsat: 0n,

    addIndex: 0n,
    ampInvoiceState: {},
    amtPaidMsat: 0n,
    amtPaidSat: 0n,
    creationDate: 0n,
    htlcs: [],
    isKeysend: false,
    paymentAddr: Buffer.alloc(0),
    paymentRequest: "",
    rHash: Buffer.alloc(0),
    settleDate: 0n,
    settleIndex: 0n,
    state: 0,
    isBlinded: blind,
    amtPaid: 0n,
    settled: false,
})
