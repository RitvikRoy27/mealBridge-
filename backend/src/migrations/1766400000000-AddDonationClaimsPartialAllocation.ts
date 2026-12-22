import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDonationClaimsPartialAllocation1766400000000 implements MigrationInterface {
  name = 'AddDonationClaimsPartialAllocation1766400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Extend donation_status_enum transaction-safely inside TypeORM's default transaction mode
    // by recreating the enum type and casting columns (avoids PostgreSQL "unsafe use of new enum value").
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
            AND e.enumlabel = 'FULLY_CLAIMED'
        ) THEN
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

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public' AND t.typname = 'donation_claim_status_enum'
        ) THEN
          CREATE TYPE "public"."donation_claim_status_enum" AS ENUM(
            'CLAIMED',
            'PICKED_UP',
            'DELIVERED',
            'CANCELLED',
            'EXPIRED'
          );
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "claimedQuantity" numeric(10,2) NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "pickedUpQuantity" numeric(10,2) NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "deliveredQuantity" numeric(10,2) NOT NULL DEFAULT 0`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "donation_claim" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "donationId" uuid NOT NULL,
        "ngoId" uuid NOT NULL,
        "volunteerId" uuid,
        "quantity" numeric(10,2) NOT NULL,
        "status" "public"."donation_claim_status_enum" NOT NULL DEFAULT 'CLAIMED',
        "claimedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "estimatedPickupTime" TIMESTAMP,
        "expiresAt" TIMESTAMP,
        "pickedUpAt" TIMESTAMP,
        "deliveredAt" TIMESTAMP,
        "cancelledAt" TIMESTAMP,
        "expiredAt" TIMESTAMP,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_donation_claim_id" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_donation_claim_quantity_positive" CHECK ("quantity" > 0),
        CONSTRAINT "FK_donation_claim_donation" FOREIGN KEY ("donationId") REFERENCES "donation"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_donation_claim_ngo" FOREIGN KEY ("ngoId") REFERENCES "user"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_donation_claim_volunteer" FOREIGN KEY ("volunteerId") REFERENCES "user"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_donation_quantity_positive'
        ) THEN
          ALTER TABLE "donation" ADD CONSTRAINT "CHK_donation_quantity_positive" CHECK ("quantity" > 0);
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_donation_claimed_within_total'
        ) THEN
          ALTER TABLE "donation" ADD CONSTRAINT "CHK_donation_claimed_within_total"
            CHECK ("claimedQuantity" >= 0 AND "claimedQuantity" <= "quantity");
        END IF;
      END $$;
    `);

    // Idempotent backfill of existing single-claim donations (preserving NGO, volunteer, quantity, status, timestamps)
    await queryRunner.query(`
      INSERT INTO "donation_claim" (
        "donationId",
        "ngoId",
        "volunteerId",
        "quantity",
        "status",
        "claimedAt",
        "estimatedPickupTime",
        "pickedUpAt",
        "deliveredAt",
        "expiredAt",
        "createdAt",
        "updatedAt"
      )
      SELECT
        d."id",
        d."claimedById"::uuid,
        CASE
          WHEN d."volunteerId" IS NOT NULL
            AND d."volunteerId" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND EXISTS (SELECT 1 FROM "user" uv WHERE uv."id" = d."volunteerId"::uuid)
          THEN d."volunteerId"::uuid
          ELSE NULL
        END,
        d."quantity",
        CASE
          WHEN d."status" = 'PICKED_UP' THEN 'PICKED_UP'::"public"."donation_claim_status_enum"
          WHEN d."status" = 'DELIVERED' THEN 'DELIVERED'::"public"."donation_claim_status_enum"
          WHEN d."status" = 'EXPIRED' THEN 'EXPIRED'::"public"."donation_claim_status_enum"
          ELSE 'CLAIMED'::"public"."donation_claim_status_enum"
        END,
        COALESCE(d."claimedAt", d."createdAt"),
        d."estimatedPickupTime",
        CASE
          WHEN d."status" IN ('PICKED_UP', 'DELIVERED') THEN COALESCE(d."pickedUpAt", d."claimedAt", d."createdAt")
          ELSE d."pickedUpAt"
        END,
        CASE
          WHEN d."status" = 'DELIVERED' THEN COALESCE(d."deliveredAt", d."createdAt")
          ELSE d."deliveredAt"
        END,
        CASE
          WHEN d."status" = 'EXPIRED' THEN COALESCE(d."expiryTime", CURRENT_TIMESTAMP)
          ELSE NULL
        END,
        COALESCE(d."claimedAt", d."createdAt"),
        now()
      FROM "donation" d
      WHERE d."claimedById" IS NOT NULL
        AND d."claimedById" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND EXISTS (SELECT 1 FROM "user" un WHERE un."id" = d."claimedById"::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM "donation_claim" dc WHERE dc."donationId" = d."id"
        )
    `);

    // Sync parent donation aggregates & upgrade legacy CLAIMED/PICKED_UP statuses to FULLY_CLAIMED
    await queryRunner.query(`
      UPDATE "donation" d
      SET
        "claimedQuantity" = CASE
          WHEN EXISTS (
            SELECT 1 FROM "donation_claim" dc
            WHERE dc."donationId" = d."id" AND dc."status" IN ('CLAIMED', 'PICKED_UP', 'DELIVERED')
          )
          THEN LEAST(
            d."quantity",
            COALESCE((
              SELECT SUM(dc."quantity") FROM "donation_claim" dc
              WHERE dc."donationId" = d."id" AND dc."status" IN ('CLAIMED', 'PICKED_UP', 'DELIVERED')
            ), 0)
          )
          ELSE 0
        END,
        "pickedUpQuantity" = LEAST(
          d."quantity",
          COALESCE((
            SELECT SUM(dc."quantity") FROM "donation_claim" dc
            WHERE dc."donationId" = d."id" AND dc."status" IN ('PICKED_UP', 'DELIVERED')
          ), 0)
        ),
        "deliveredQuantity" = LEAST(
          d."quantity",
          COALESCE((
            SELECT SUM(dc."quantity") FROM "donation_claim" dc
            WHERE dc."donationId" = d."id" AND dc."status" = 'DELIVERED'
          ), 0)
        ),
        "status" = CASE
          WHEN d."status" IN ('CLAIMED', 'PICKED_UP') THEN 'FULLY_CLAIMED'::"public"."donation_status_enum"
          ELSE d."status"
        END
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_claim_donation_status" ON "donation_claim" ("donationId", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_claim_ngo_created" ON "donation_claim" ("ngoId", "createdAt" DESC, "id" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_claim_volunteer_status" ON "donation_claim" ("volunteerId", "status") WHERE "volunteerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_claim_status_expires" ON "donation_claim" ("status", "expiresAt") WHERE "expiresAt" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "donation" d
      SET
        "claimedById" = COALESCE(
          d."claimedById",
          (
            SELECT dc."ngoId"::text
            FROM "donation_claim" dc
            WHERE dc."donationId" = d."id"
              AND dc."status" IN ('PICKED_UP', 'CLAIMED', 'DELIVERED', 'EXPIRED')
            ORDER BY dc."claimedAt" ASC
            LIMIT 1
          )
        ),
        "volunteerId" = COALESCE(
          d."volunteerId",
          (
            SELECT dc."volunteerId"::text
            FROM "donation_claim" dc
            WHERE dc."donationId" = d."id" AND dc."volunteerId" IS NOT NULL
            ORDER BY dc."claimedAt" ASC
            LIMIT 1
          )
        ),
        "status" = CASE
          WHEN d."status" = 'EXPIRED' THEN 'EXPIRED'::"public"."donation_status_enum"
          WHEN d."status" = 'DELIVERED' THEN 'DELIVERED'::"public"."donation_status_enum"
          WHEN d."status" IN ('PARTIALLY_CLAIMED', 'FULLY_CLAIMED', 'PARTIALLY_DELIVERED') THEN
            CASE
              WHEN EXISTS (
                SELECT 1 FROM "donation_claim" dc
                WHERE dc."donationId" = d."id" AND dc."status" = 'PICKED_UP'
              ) THEN 'PICKED_UP'::"public"."donation_status_enum"
              WHEN EXISTS (
                SELECT 1 FROM "donation_claim" dc
                WHERE dc."donationId" = d."id" AND dc."status" IN ('CLAIMED', 'DELIVERED')
              ) THEN 'CLAIMED'::"public"."donation_status_enum"
              ELSE 'AVAILABLE'::"public"."donation_status_enum"
            END
          ELSE d."status"
        END
    `);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_claim_status_expires"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_claim_volunteer_status"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_claim_ngo_created"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_claim_donation_status"`,
    );

    await queryRunner.query(
      `ALTER TABLE "donation" DROP CONSTRAINT IF EXISTS "CHK_donation_claimed_within_total"`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" DROP CONSTRAINT IF EXISTS "CHK_donation_quantity_positive"`,
    );

    await queryRunner.query(`DROP TABLE IF EXISTS "donation_claim"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."donation_claim_status_enum"`,
    );

    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "deliveredQuantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "pickedUpQuantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "claimedQuantity"`,
    );
  }
}
