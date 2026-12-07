import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddScheduledTours1796600000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS scheduled_tours (
        id uuid PRIMARY KEY,
        "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "providerId" uuid REFERENCES users(id) ON DELETE SET NULL,
        status varchar(12) NOT NULL DEFAULT 'requested',
        "departureAt" timestamptz NOT NULL,
        details jsonb NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS scheduled_tours_owner ON scheduled_tours ("ownerId");
      CREATE INDEX IF NOT EXISTS scheduled_tours_provider ON scheduled_tours ("providerId");
      CREATE TABLE IF NOT EXISTS scheduled_tour_recipients (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tourId" uuid NOT NULL REFERENCES scheduled_tours(id) ON DELETE CASCADE,
        "stopId" uuid NOT NULL,
        "etaAt" timestamptz,
        "positionConfirmedAt" timestamptz,
        sms varchar(12) NOT NULL,
        UNIQUE ("tourId", "stopId")
      );
      CREATE INDEX IF NOT EXISTS scheduled_tour_recipients_sms ON scheduled_tour_recipients (sms);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS scheduled_tour_recipients');
    await queryRunner.query('DROP TABLE IF EXISTS scheduled_tours');
  }
}
