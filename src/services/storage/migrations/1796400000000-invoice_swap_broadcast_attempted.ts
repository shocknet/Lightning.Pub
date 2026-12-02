import { MigrationInterface, QueryRunner } from "typeorm";

export class InvoiceSwapBroadcastAttempted1796400000000 implements MigrationInterface {
    name = 'InvoiceSwapBroadcastAttempted1796400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "invoice_swap" ADD COLUMN "lockup_broadcast_attempted" boolean NOT NULL DEFAULT (0)`)
        await queryRunner.query(`UPDATE "invoice_swap" SET "lockup_broadcast_attempted" = 1 WHERE "tx_id" != ''`)
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
    }
}
