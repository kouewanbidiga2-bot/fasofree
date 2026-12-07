import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueManualPayoutReference1796686400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS "manualTransferReference" varchar(128)`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_manual_transfer_reference ON payout_requests ("manualTransferReference")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_payout_manual_transfer_reference`);
    await queryRunner.query(`ALTER TABLE payout_requests DROP COLUMN IF EXISTS "manualTransferReference"`);
  }
}
