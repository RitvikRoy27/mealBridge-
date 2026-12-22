import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdminAuditLog1766250000000 implements MigrationInterface {
  name = 'AddAdminAuditLog1766250000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "admin_audit_log" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "adminId" uuid NOT NULL,
        "donationId" uuid NOT NULL,
        "previousStatus" "public"."donation_status_enum" NOT NULL,
        "newStatus" "public"."donation_status_enum" NOT NULL,
        "reason" text NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_admin_audit_log_id" PRIMARY KEY ("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_audit_log"`);
  }
}
