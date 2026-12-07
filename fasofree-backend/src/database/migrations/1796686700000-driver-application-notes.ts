import { MigrationInterface, QueryRunner } from 'typeorm';

export class DriverApplicationNotes1796686700000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS driver_application_notes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "applicationId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      "authorId" uuid NOT NULL,
      text varchar(1200) NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS ix_driver_application_notes ON driver_application_notes ("applicationId", "createdAt")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE driver_application_notes');
  }
}
