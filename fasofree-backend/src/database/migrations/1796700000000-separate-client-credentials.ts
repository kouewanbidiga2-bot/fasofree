import { MigrationInterface, QueryRunner } from 'typeorm';

export class SeparateClientCredentials1796700000000 implements MigrationInterface {
  async up(query: QueryRunner): Promise<void> {
    const users = await query.getTable('users');
    if (!users) throw new Error('Missing users table');
    const credentials = (columns: string[]) =>
      columns.length === 1 && ['email', 'phone'].includes(columns[0]);
    for (const constraint of users.uniques.filter(item => credentials(item.columnNames))) {
      await query.dropUniqueConstraint(users, constraint);
    }
    for (const index of users.indices.filter(item => item.isUnique && credentials(item.columnNames))) {
      await query.dropIndex(users, index);
    }
    for (const [space, predicate] of [['client', "= 'client'"], ['professional', "<> 'client'"]]) {
      await query.query(`CREATE UNIQUE INDEX "UQ_users_${space}_email" ON users (lower(email)) WHERE role ${predicate}`);
      await query.query(`CREATE UNIQUE INDEX "UQ_users_${space}_phone" ON users (phone) WHERE role ${predicate} AND phone IS NOT NULL`);
    }
  }

  async down(query: QueryRunner): Promise<void> {
    // Stop rollback if separate accounts already share credentials.
    await query.query('ALTER TABLE users ADD CONSTRAINT "UQ_users_email" UNIQUE (email), ADD CONSTRAINT "UQ_users_phone" UNIQUE (phone)');
    for (const space of ['client', 'professional']) {
      await query.query(`DROP INDEX "UQ_users_${space}_email", "UQ_users_${space}_phone"`);
    }
  }
}
