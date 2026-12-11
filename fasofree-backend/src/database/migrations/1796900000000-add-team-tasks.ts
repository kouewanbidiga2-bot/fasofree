import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTeamTasks1796900000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS team_tasks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "createdBy" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "assigneeId" uuid REFERENCES users(id) ON DELETE SET NULL,
        title varchar(160) NOT NULL,
        notes text,
        "dueAt" timestamptz NOT NULL,
        status varchar(10) NOT NULL DEFAULT 'todo',
        priority varchar(10) NOT NULL DEFAULT 'normal',
        "reminderSentAt" timestamptz,
        "doneAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS team_tasks_due ON team_tasks ("dueAt");
      CREATE INDEX IF NOT EXISTS team_tasks_assignee ON team_tasks ("assigneeId");
      CREATE INDEX IF NOT EXISTS team_tasks_creator ON team_tasks ("createdBy");
      CREATE INDEX IF NOT EXISTS team_tasks_reminder ON team_tasks ("reminderSentAt")
        WHERE "reminderSentAt" IS NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS team_tasks');
  }
}
