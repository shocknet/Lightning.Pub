import assert from "node:assert/strict"
import test from "node:test"
import { AddInvoiceReq, sanitizeBoltText } from "../services/lnd/addInvoiceReq.js"
import { invoiceCollectedSats } from "../services/lnd/lnd.js"
import { Invoice_InvoiceState } from "../../proto/lnd/lightning.js"

test("sanitizeBoltText strips newlines, control chars, and ZWJ/bidi format chars", () => {
    assert.equal(sanitizeBoltText("coffee\nwith\r\nfriends\t!"), "coffee with friends !")
    assert.equal(sanitizeBoltText("hi \uD83D\uDC68\u200D\uD83D\uDCBB\uFEFF\u0007"), "hi \uD83D\uDC68\uD83D\uDCBB")
    assert.equal(sanitizeBoltText(undefined), "")
    const req = AddInvoiceReq(1000, 3600, false, "line1\nline2")
    assert.equal(req.memo, "line1 line2")
})

test("invoiceCollectedSats credits SETTLED and partial-MPP CANCELED with amtPaidSat > 0", () => {
    assert.equal(invoiceCollectedSats({ state: Invoice_InvoiceState.SETTLED, amtPaidSat: 500n }), 500)
    assert.equal(invoiceCollectedSats({ state: Invoice_InvoiceState.CANCELED, amtPaidSat: 250n }), 250)
    assert.equal(invoiceCollectedSats({ state: Invoice_InvoiceState.CANCELED, amtPaidSat: 0n }), null)
    assert.equal(invoiceCollectedSats({ state: Invoice_InvoiceState.OPEN, amtPaidSat: 0n }), null)
    assert.equal(invoiceCollectedSats({ state: Invoice_InvoiceState.ACCEPTED, amtPaidSat: 100n }), null)
})
