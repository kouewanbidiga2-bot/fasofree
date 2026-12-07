import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDashboardWorkspace1795900000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TYPE "users_role_enum" ADD VALUE IF NOT EXISTS 'staff'`,
    );
    await q.query(`
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS "assignedAt" timestamptz;
      CREATE TABLE IF NOT EXISTS dashboard_staff (
        "userId" uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        "team" varchar(20) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dashboard_invites (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email varchar(150) NOT NULL,
        team varchar(20) NOT NULL,
        "tokenHash" char(64) NOT NULL UNIQUE,
        "createdBy" uuid NOT NULL,
        "expiresAt" timestamptz NOT NULL,
        "usedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS dashboard_invites_one_pending
        ON dashboard_invites(email) WHERE "usedAt" IS NULL;
      CREATE TABLE IF NOT EXISTS dashboard_cases (
        "orderId" uuid PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
        "ownerId" uuid REFERENCES users(id) ON DELETE SET NULL,
        reason varchar(100),
        details text,
        "reportedAt" timestamptz,
        "resolvedAt" timestamptz,
        "escalatedAt" timestamptz
      );
      CREATE TABLE IF NOT EXISTS dashboard_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        scope varchar(100) NOT NULL,
        "authorId" uuid NOT NULL REFERENCES users(id),
        body varchar(2000) NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS dashboard_messages_scope_time ON dashboard_messages(scope, "createdAt" DESC);
      CREATE TABLE IF NOT EXISTS dashboard_broadcasts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "authorId" uuid NOT NULL REFERENCES users(id),
        app varchar(10) NOT NULL,
        audience varchar(12) NOT NULL,
        target varchar(36),
        title varchar(160) NOT NULL,
        body varchar(1000) NOT NULL,
        path varchar(100),
        "scheduledAt" timestamptz NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "sentAt" timestamptz,
        "cancelledAt" timestamptz,
        recipients integer
      );
      CREATE INDEX IF NOT EXISTS dashboard_broadcasts_due ON dashboard_broadcasts("scheduledAt")
        WHERE "sentAt" IS NULL AND "cancelledAt" IS NULL;
      CREATE TABLE IF NOT EXISTS dashboard_actions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "actorId" uuid NOT NULL,
        action varchar(30) NOT NULL,
        subject varchar(150) NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async down(q: QueryRunner) {
    await q.query(
      'DROP TABLE IF EXISTS dashboard_actions, dashboard_broadcasts, dashboard_messages, dashboard_cases, dashboard_invites, dashboard_staff',
    );
    await q.query('ALTER TABLE orders DROP COLUMN IF EXISTS "assignedAt"');
  }
}
