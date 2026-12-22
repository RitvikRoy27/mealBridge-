import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddClaimTrackingToDonation1766200000000 implements MigrationInterface {
  name = 'AddClaimTrackingToDonation1766200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "claimedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" ADD COLUMN IF NOT EXISTS "estimatedPickupTime" TIMESTAMP`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "estimatedPickupTime"`,
    );
    await queryRunner.query(
      `ALTER TABLE "donation" DROP COLUMN IF EXISTS "claimedAt"`,
    );
  }
}
