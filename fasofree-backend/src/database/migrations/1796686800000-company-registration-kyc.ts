import { MigrationInterface, QueryRunner } from 'typeorm';

export class CompanyRegistrationKyc1796686800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE kyc_documents_type_enum ADD VALUE IF NOT EXISTS 'COMPANY_REGISTRATION'`);
  }

  async down(): Promise<void> {
    // Les justificatifs enregistrés doivent rester lisibles après un retour applicatif.
  }
}
