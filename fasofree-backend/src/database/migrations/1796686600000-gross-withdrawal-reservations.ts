import { MigrationInterface, QueryRunner } from 'typeorm';

export class GrossWithdrawalReservations1796686600000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS "reservedAmount" decimal(12,2)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE payout_requests DROP COLUMN IF EXISTS "reservedAmount"`);
  }
}
