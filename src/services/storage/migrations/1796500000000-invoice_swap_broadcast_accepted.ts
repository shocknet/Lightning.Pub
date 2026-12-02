import { MigrationInterface, QueryRunner } from "typeorm";

export class InvoiceSwapBroadcastAccepted1796500000000 implements MigrationInterface {
    name = 'InvoiceSwapBroadcastAccepted1796500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "invoice_swap" ADD COLUMN "lockup_broadcast_accepted" boolean NOT NULL DEFAULT (0)`)
        await queryRunner.query(`UPDATE "invoice_swap" SET "lockup_broadcast_accepted" = 1 WHERE "tx_id" != '' AND "lockup_broadcast_attempted" = 1`)
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "invoice_swap" DROP COLUMN "lockup_broadcast_accepted"`)
    }
}
