import ProductManager from "../services/main/productManager.js"
import PaymentManager from "../services/main/paymentManager.js"
import Main from "../services/main/index.js"
import LND from "../services/lnd/lnd.js"
import { Invoice_InvoiceState } from "../../proto/lnd/lightning.js"
import { defaultInvoiceExpiry, InboundOptionals } from "../services/storage/paymentStorage.js"
import { expect, expectThrowsAsync, StorageTestBase } from "./testBase.js"

export const ignore = false
export const dev = false
export const requires = "storage" as const

let invoiceCounter = 0

const makeProductManager = (T: StorageTestBase) => {
    const fakePaymentManager = {
        NewInvoice: async (userId: string, _req: { amountSats: number; memo: string }, options: InboundOptionals) => {
            const user = await T.storage.userStorage.GetUser(userId)
            const payReq = `lnbcrt_product_test_${++invoiceCounter}`
            await T.storage.paymentStorage.AddUserInvoice(user, payReq, options)
            return { invoice: payReq }
        },
    } as unknown as PaymentManager
    return new ProductManager(
        T.storage,
        fakePaymentManager,
        {} as any,
        { notifyBackupTable: () => { } } as any,
    )
}

const makePaymentManagerForCredit = (T: StorageTestBase) =>
    Object.assign(Object.create(PaymentManager.prototype), {
        storage: T.storage,
        getReceiveServiceFee: () => 0,
    }) as PaymentManager

export default async (T: StorageTestBase) => {
    await testProductInvoiceLinksOwnerApplication(T)
    await testInvoicePaidCbHandlesMissingLinkedApplication(T)
    await testLndStreamCallbackRejectionIsCaught(T)
    await testRolledBackTxDropsEventLogEntries(T)
    await testCommittedCreditLogsEvents(T)
}

const testProductInvoiceLinksOwnerApplication = async (T: StorageTestBase) => {
    T.d("ProductManager.NewProductInvoice attaches linkedApplication for app users and app owners")
    const app = await T.storage.applicationStorage.AddApplication("product-invoice-app", true)
    const managedUser = await T.storage.applicationStorage.AddApplicationUser(app, "product-seller", 0)
    const orphanUser = await T.storage.StartTransaction(tx => T.storage.userStorage.AddUser(0, tx))
    const pm = makeProductManager(T)

    const managedProduct = await pm.AddProduct(managedUser.user.user_id, { name: "widget", price_sats: 100 })
    const managedRes = await pm.NewProductInvoice(managedProduct.id)
    const managedInvoice = await T.storage.paymentStorage.GetInvoiceOwner(managedRes.invoice)
    expect(managedInvoice?.linkedApplication?.app_id).to.equal(app.app_id)

    const ownerProduct = await pm.AddProduct(app.owner.user_id, { name: "owner-widget", price_sats: 250 })
    const ownerRes = await pm.NewProductInvoice(ownerProduct.id)
    const ownerInvoice = await T.storage.paymentStorage.GetInvoiceOwner(ownerRes.invoice)
    expect(ownerInvoice?.linkedApplication?.app_id).to.equal(app.app_id)

    const orphanProduct = await pm.AddProduct(orphanUser.user_id, { name: "orphan-widget", price_sats: 50 })
    await expectThrowsAsync(pm.NewProductInvoice(orphanProduct.id), "product owner has no linked application")
}

const testInvoicePaidCbHandlesMissingLinkedApplication = async (T: StorageTestBase) => {
    T.d("handlePaidInvoice does not throw TypeError when an invoice has no linkedApplication")
    const user = await T.storage.StartTransaction(tx => T.storage.userStorage.AddUser(0, tx))
    const orphanInvoice = "lnbcrt_orphan_no_app"
    await T.storage.paymentStorage.AddUserInvoice(user, orphanInvoice, { expiry: defaultInvoiceExpiry })

    const failedPoints: { action: string; appId: string | undefined }[] = []
    const main = Object.assign(Object.create(Main.prototype), {
        storage: T.storage,
        paymentManager: makePaymentManagerForCredit(T),
        utils: {
            stateBundler: {
                AddTxPointFailed: (action: string, _amt: number, _opts: unknown, appId?: string) => {
                    failedPoints.push({ action, appId })
                },
            },
        },
        backupManager: { notifyBackupTable: () => { } },
        liquidityManager: { afterInInvoicePaid: () => { } },
        paymentSideEffects: { TriggerPaidInvoiceSideEffects: async () => { } },
    }) as Main

    await main.handlePaidInvoice(orphanInvoice, 100, "lnd")
    expect(failedPoints).to.deep.equal([{ action: "invoiceWasPaid", appId: undefined }])
    const after = await T.storage.paymentStorage.GetInvoiceOwner(orphanInvoice)
    expect(after?.paid_at_unix).to.equal(0)
}

const testLndStreamCallbackRejectionIsCaught = async (T: StorageTestBase) => {
    T.d("LND.SubscribeInvoicePaid catches async invoicePaidCb rejections")
    let onMessageHandler: ((invoice: any) => void) | undefined
    const loggedErrors: string[] = []
    const fakeLnd = Object.assign(Object.create(LND.prototype), {
        latestKnownSettleIndex: 0,
        abortController: new AbortController(),
        log: (...args: any[]) => {
            loggedErrors.push(args.map(String).join(" "))
        },
        lightning: {
            subscribeInvoices: () => ({
                responses: {
                    onMessage: (cb: (invoice: any) => void) => { onMessageHandler = cb },
                    onError: () => { },
                    onComplete: () => { },
                },
            }),
        },
        invoicePaidCb: async () => {
            throw new Error("boom from invoicePaidCb")
        },
    }) as LND

    let unhandled: unknown = null
    const onUnhandled = (reason: unknown) => { unhandled = reason }
    process.once("unhandledRejection", onUnhandled)
    try {
        fakeLnd.SubscribeInvoicePaid()
        expect(onMessageHandler).to.not.equal(undefined)
        onMessageHandler!({
            state: Invoice_InvoiceState.SETTLED,
            amtPaidSat: 42n,
            settleIndex: 1n,
            paymentRequest: "lnbcrt_settled_cb_fail",
        })
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(unhandled).to.equal(null)
        expect(loggedErrors.some(line => line.includes("boom from invoicePaidCb"))).to.equal(true)
    } finally {
        process.removeListener("unhandledRejection", onUnhandled)
    }
}

const testRolledBackTxDropsEventLogEntries = async (T: StorageTestBase) => {
    T.d("Rolled-back transactions leave no balance or payment entries in the event log")
    const user1 = await T.storage.StartTransaction(tx => T.storage.userStorage.AddUser(0, tx))
    const user2 = await T.storage.StartTransaction(tx => T.storage.userStorage.AddUser(0, tx))
    await T.storage.userStorage.IncrementUserBalance(user1.user_id, 1000, "initial_seed")

    const orphanInvoice = "lnbcrt_rollback_internal"
    await T.storage.paymentStorage.AddUserInvoice(user2, orphanInvoice, { expiry: defaultInvoiceExpiry })
    const paymentManager = makePaymentManagerForCredit(T)

    await expectThrowsAsync(
        T.storage.StartTransaction(async tx => {
            await T.storage.userStorage.DecrementUserBalance(user1.user_id, 60, orphanInvoice, tx)
            await paymentManager.CreditIncomingInvoice(orphanInvoice, 50, true, tx)
        }),
        "an invoice was paid, that has no linked application",
    )

    await expectThrowsAsync(
        T.storage.StartTransaction(async tx => {
            await T.storage.userStorage.IncrementUserBalance(user2.user_id, 77, "rollback_inc", tx)
            await T.storage.userStorage.BanUser(user1.user_id, tx)
            T.storage.LogEventAfterCommit(tx, {
                type: "address_paid",
                userId: user2.user_id,
                appId: "app",
                appUserId: "",
                balance: 0,
                data: "bcrt1_rollback:txhash",
                amount: 77,
            })
            throw new Error("force rollback")
        }),
        "force rollback",
    )

    const user1After = await T.storage.userStorage.GetUser(user1.user_id)
    const user2After = await T.storage.userStorage.GetUser(user2.user_id)
    expect(user1After.balance_sats).to.equal(1000)
    expect(user1After.locked).to.equal(false)
    expect(user2After.balance_sats).to.equal(0)

    await T.storage.eventsLog.Flush()
    const events = await T.storage.eventsLog.GetAllLogs()
    expect(events.filter(e => e.type === "balance_decrement" && e.data === orphanInvoice).length).to.equal(0)
    expect(events.filter(e => e.type === "balance_increment" && e.data === "rollback_inc").length).to.equal(0)
    expect(events.filter(e => e.type === "balance_decrement" && e.data === "ban" && e.userId === user1.user_id).length).to.equal(0)
    expect(events.filter(e => e.type === "address_paid" && e.data === "bcrt1_rollback:txhash").length).to.equal(0)
    expect(events.filter(e => e.type === "balance_increment" && e.data === "initial_seed" && e.userId === user1.user_id).length).to.equal(1)
}

const testCommittedCreditLogsEvents = async (T: StorageTestBase) => {
    T.d("Committed CreditIncomingInvoice writes invoice_paid and balance_increment to the event log")
    const app = await T.storage.applicationStorage.AddApplication("product-credit-app", true)
    const seller = await T.storage.applicationStorage.AddApplicationUser(app, "credit-seller", 0)
    const pm = makeProductManager(T)
    const product = await pm.AddProduct(seller.user.user_id, { name: "credited-item", price_sats: 125 })
    const { invoice } = await pm.NewProductInvoice(product.id)

    const paymentManager = makePaymentManagerForCredit(T)
    await T.storage.StartTransaction(tx => paymentManager.CreditIncomingInvoice(invoice, 125, false, tx))

    const sellerAfter = await T.storage.userStorage.GetUser(seller.user.user_id)
    expect(sellerAfter.balance_sats).to.equal(125)

    await T.storage.eventsLog.Flush()
    const events = await T.storage.eventsLog.GetAllLogs()
    expect(events.filter(e => e.type === "invoice_paid" && e.data === invoice).length).to.equal(1)
    expect(events.filter(e => e.type === "balance_increment" && e.data === invoice && e.userId === seller.user.user_id).length).to.equal(1)
}
