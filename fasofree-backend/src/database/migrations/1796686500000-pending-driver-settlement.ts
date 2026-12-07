import { MigrationInterface, QueryRunner } from 'typeorm';

export class PendingDriverSettlement1796686500000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE orders ADD COLUMN IF NOT EXISTS "driverSettlementPendingAt" timestamptz`,
    );
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS ix_orders_pending_driver_settlement
      ON orders ("driverSettlementPendingAt") WHERE "driverSettlementPendingAt" IS NOT NULL`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS ix_orders_pending_driver_settlement`,
    );
    await queryRunner.query(
      `ALTER TABLE orders DROP COLUMN IF EXISTS "driverSettlementPendingAt"`,
    );
  }
}
