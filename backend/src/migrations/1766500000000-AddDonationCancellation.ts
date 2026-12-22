import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDonationCancellation1766500000000 implements MigrationInterface {
  name = 'AddDonationCancellation1766500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public'
            AND t.typname = 'donation_status_enum'
            AND e.enumlabel = 'CANCELLED'
        ) THEN
          ALTER TYPE "public"."donation_status_enum" RENAME TO "donation_status_enum_old";
          CREATE TYPE "public"."donation_status_enum" AS ENUM(
            'AVAILABLE',
            'PARTIALLY_CLAIMED',
            'FULLY_CLAIMED',
            'PARTIALLY_DELIVERED',
            'DELIVERED',
            'EXPIRED',
            'CANCELLED',
            'CLAIMED',
            'PICKED_UP'
          );
          ALTER TABLE "donation" ALTER COLUMN "status" DROP DEFAULT;
          ALTER TABLE "donation"
            ALTER COLUMN "status" TYPE "public"."donation_status_enum"
            USING "status"::text::"public"."donation_status_enum";
          ALTER TABLE "donation" ALTER COLUMN "status" SET DEFAULT 'AVAILABLE';
          ALTER TABLE "admin_audit_log"
            ALTER COLUMN "previousStatus" TYPE "public"."donation_status_enum"
            USING "previousStatus"::text::"public"."donation_status_enum";
          ALTER TABLE "admin_audit_log"
            ALTER COLUMN "newStatus" TYPE "public"."donation_status_enum"
            USING "newStatus"::text::"public"."donation_status_enum";
          DROP TYPE "public"."donation_status_enum_old";
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "cancelledAt"`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public'
            AND t.typname = 'donation_status_enum'
            AND e.enumlabel = 'CANCELLED'
        ) THEN
          UPDATE "donation" SET "status" = 'EXPIRED' WHERE "status"::text = 'CANCELLED';
          UPDATE "admin_audit_log" SET "previousStatus" = 'EXPIRED' WHERE "previousStatus"::text = 'CANCELLED';
          UPDATE "admin_audit_log" SET "newStatus" = 'EXPIRED' WHERE "newStatus"::text = 'CANCELLED';

          ALTER TYPE "public"."donation_status_enum" RENAME TO "donation_status_enum_old";
          CREATE TYPE "public"."donation_status_enum" AS ENUM(
            'AVAILABLE',
            'PARTIALLY_CLAIMED',
            'FULLY_CLAIMED',
            'PARTIALLY_DELIVERED',
            'DELIVERED',
            'EXPIRED',
            'CLAIMED',
            'PICKED_UP'
          );
          ALTER TABLE "donation" ALTER COLUMN "status" DROP DEFAULT;
          ALTER TABLE "donation"
            ALTER COLUMN "status" TYPE "public"."donation_status_enum"
            USING "status"::text::"public"."donation_status_enum";
          ALTER TABLE "donation" ALTER COLUMN "status" SET DEFAULT 'AVAILABLE';
          ALTER TABLE "admin_audit_log"
            ALTER COLUMN "previousStatus" TYPE "public"."donation_status_enum"
            USING "previousStatus"::text::"public"."donation_status_enum";
          ALTER TABLE "admin_audit_log"
            ALTER COLUMN "newStatus" TYPE "public"."donation_status_enum"
            USING "newStatus"::text::"public"."donation_status_enum";
          DROP TYPE "public"."donation_status_enum_old";
        END IF;
      END $$;
    `);
  }
}
