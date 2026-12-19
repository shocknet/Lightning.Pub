import { MigrationInterface, QueryRunner } from "typeorm";

export class ApplicationUserInvited1796800000000 implements MigrationInterface {
    name = 'ApplicationUserInvited1796800000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "application_user" ADD COLUMN "invited" boolean NOT NULL DEFAULT (0)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
    }
}
