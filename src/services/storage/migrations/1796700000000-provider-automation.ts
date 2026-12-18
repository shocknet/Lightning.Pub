import { MigrationInterface, QueryRunner } from "typeorm"

export class ProviderAutomation1796700000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner) {
        await queryRunner.query(`ALTER TABLE "lsp_order" ADD COLUMN "funding_deadline" integer NOT NULL DEFAULT 0`)
        await queryRunner.query(`ALTER TABLE "lsp_order" ADD COLUMN "provider_pubkey" varchar NOT NULL DEFAULT ''`)
        await queryRunner.query(`ALTER TABLE "tracked_provider" ADD COLUMN "pending_drain_invoice" varchar NOT NULL DEFAULT ''`)
    }

    async down(queryRunner: QueryRunner) {
        await queryRunner.query(`ALTER TABLE "tracked_provider" DROP COLUMN "pending_drain_invoice"`)
        await queryRunner.query(`ALTER TABLE "lsp_order" DROP COLUMN "provider_pubkey"`)
        await queryRunner.query(`ALTER TABLE "lsp_order" DROP COLUMN "funding_deadline"`)
    }
}
