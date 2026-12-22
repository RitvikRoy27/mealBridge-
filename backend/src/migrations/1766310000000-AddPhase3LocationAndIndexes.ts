import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPhase3LocationAndIndexes1766310000000 implements MigrationInterface {
  name = 'AddPhase3LocationAndIndexes1766310000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "donation" ALTER COLUMN "latitude" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" ALTER COLUMN "longitude" DROP NOT NULL`,
    );

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_status_expiry" ON "donation" ("status", "expiryTime")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_created_at_id" ON "donation" ("createdAt" DESC, "id" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_donor_id" ON "donation" ("donorId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_claimed_by_id" ON "donation" ("claimedById") WHERE "claimedById" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_volunteer_id" ON "donation" ("volunteerId") WHERE "volunteerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_donation_lat_lng" ON "donation" ("latitude", "longitude") WHERE "latitude" IS NOT NULL AND "longitude" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_role_active_verified_avail" ON "user" ("role", "isActive", "isVerified", "isAvailable")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_user_role_active_verified_avail"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_donation_lat_lng"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_donation_volunteer_id"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_claimed_by_id"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_donation_donor_id"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_created_at_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_donation_status_expiry"`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM "donation" WHERE "latitude" IS NULL) THEN
          ALTER TABLE "donation" ALTER COLUMN "latitude" SET NOT NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM "donation" WHERE "longitude" IS NULL) THEN
          ALTER TABLE "donation" ALTER COLUMN "longitude" SET NOT NULL;
        END IF;
      END $$;
    `);
  }
}
