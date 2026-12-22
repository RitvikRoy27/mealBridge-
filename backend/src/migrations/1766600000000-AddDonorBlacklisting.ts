import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDonorBlacklisting1766600000000 implements MigrationInterface {
  name = 'AddDonorBlacklisting1766600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "isBlacklisted" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "blacklistReason" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "blacklistedBy" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "blacklistedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "unblacklistedBy" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "unblacklistedAt" TIMESTAMP`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public' AND t.typname = 'donor_blacklist_action_enum'
        ) THEN
          CREATE TYPE "public"."donor_blacklist_action_enum" AS ENUM(
            'BLACKLISTED',
            'UNBLACKLISTED'
          );
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "donor_blacklist_audit" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "donorId" uuid NOT NULL,
        "adminId" uuid NOT NULL,
        "action" "public"."donor_blacklist_action_enum" NOT NULL,
        "reason" text NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_donor_blacklist_audit_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_donor_blacklist_audit_donor" FOREIGN KEY ("donorId") REFERENCES "user"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_donor_blacklist_audit_admin" FOREIGN KEY ("adminId") REFERENCES "user"("id") ON DELETE RESTRICT
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donor_blacklist_audit_donor_created" ON "donor_blacklist_audit" ("donorId", "createdAt" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_role_blacklisted" ON "user" ("role", "isBlacklisted")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_user_role_blacklisted"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donor_blacklist_audit_donor_created"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "donor_blacklist_audit"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."donor_blacklist_action_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "unblacklistedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "unblacklistedBy"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "blacklistedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "blacklistedBy"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "blacklistReason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN IF EXISTS "isBlacklisted"`,
    );
  }
}
