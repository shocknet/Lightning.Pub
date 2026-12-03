import { MigrationInterface, QueryRunner } from "typeorm"

export class UserInvoicePaymentCase1796600000000 implements MigrationInterface {
    name = 'UserInvoicePaymentCase1796600000000'

    async up(queryRunner: QueryRunner): Promise<void> {
        // Keep existing ledger rows, including case collisions, while rejecting new duplicates.
        await queryRunner.query(`CREATE INDEX "user_invoice_payment_invoice_nocase" ON "user_invoice_payment" ("invoice" COLLATE NOCASE)`)
        await queryRunner.query(`
            CREATE TRIGGER "user_invoice_payment_invoice_insert"
            BEFORE INSERT ON "user_invoice_payment"
            WHEN EXISTS (
                SELECT 1 FROM "user_invoice_payment" WHERE "invoice" = NEW."invoice" COLLATE NOCASE
            )
            BEGIN
                SELECT RAISE(ABORT, 'invoice already has a payment');
            END
        `)
        await queryRunner.query(`
            CREATE TRIGGER "user_invoice_payment_invoice_update"
            BEFORE UPDATE OF "invoice" ON "user_invoice_payment"
            WHEN NEW."invoice" != OLD."invoice" AND EXISTS (
                SELECT 1 FROM "user_invoice_payment"
                WHERE "invoice" = NEW."invoice" COLLATE NOCASE AND "serial_id" != OLD."serial_id"
            )
            BEGIN
                SELECT RAISE(ABORT, 'invoice already has a payment');
            END
        `)
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TRIGGER "user_invoice_payment_invoice_update"`)
        await queryRunner.query(`DROP TRIGGER "user_invoice_payment_invoice_insert"`)
        await queryRunner.query(`DROP INDEX "user_invoice_payment_invoice_nocase"`)
    }
}
