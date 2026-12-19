import { StorageTestBase } from "./testBase.js"
import { AddInvoiceReq, sanitizeBoltText } from "../services/lnd/addInvoiceReq.js"
import { invoiceCollectedSats } from "../services/lnd/lnd.js"
import { Invoice_InvoiceState } from "../../proto/lnd/lightning.js"

export const requires = 'storage'

export default async (T: StorageTestBase) => {
    T.d("sanitizeBoltText strips newlines, control chars, and ZWJ/bidi format chars")
    T.expect(sanitizeBoltText("coffee\nwith\r\nfriends\t!")).to.equal("coffee with friends !")
    T.expect(sanitizeBoltText("hi \uD83D\uDC68\u200D\uD83D\uDCBB\uFEFF\u0007")).to.equal("hi \uD83D\uDC68\uD83D\uDCBB")
    T.expect(sanitizeBoltText(undefined)).to.equal("")
    const req = AddInvoiceReq(1000, 3600, false, "line1\nline2")
    T.expect(req.memo).to.equal("line1 line2")

    T.d("invoiceCollectedSats credits SETTLED and partial-MPP CANCELED with amtPaidSat > 0")
    T.expect(invoiceCollectedSats({ state: Invoice_InvoiceState.SETTLED, amtPaidSat: 500n })).to.equal(500)
    T.expect(invoiceCollectedSats({ state: Invoice_InvoiceState.CANCELED, amtPaidSat: 250n })).to.equal(250)
    T.expect(invoiceCollectedSats({ state: Invoice_InvoiceState.CANCELED, amtPaidSat: 0n })).to.equal(null)
    T.expect(invoiceCollectedSats({ state: Invoice_InvoiceState.OPEN, amtPaidSat: 0n })).to.equal(null)
    T.expect(invoiceCollectedSats({ state: Invoice_InvoiceState.ACCEPTED, amtPaidSat: 100n })).to.equal(null)
}
