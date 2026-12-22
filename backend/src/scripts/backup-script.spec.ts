import * as fs from 'fs';
import * as path from 'path';

describe('Database backup script', () => {
  const scriptPath = path.resolve(__dirname, '../../../scripts/backup_db.sh');

  it('should exist in scripts folder', () => {
    expect(fs.existsSync(scriptPath)).toBe(true);
  });

  it('should target mealbridge_db and preserve Postgres user/database configuration', () => {
    const script = fs.readFileSync(scriptPath, 'utf8');

    expect(script).toContain('MealBridge - Database Backup Script');
    expect(script).toContain('BACKUP_DIR="./backups"');
    expect(script).toContain(
      'CONTAINER_NAME="${DB_CONTAINER_NAME:-mealbridge_db}"',
    );
    expect(script).toContain('PG_USER="${POSTGRES_USER:-postgres}"');
    expect(script).toContain('PG_DB="${POSTGRES_DB:-surplus_db}"');
    expect(script).toContain(
      'docker exec -i "$CONTAINER_NAME" pg_dump -c -U "$PG_USER" -d "$PG_DB" > "$BACKUP_FILE"',
    );
    expect(script).toContain('if [ $? -eq 0 ]; then');
    expect(script).toContain('tail -n +6');
    expect(script).toContain('exit 1');
  });
});
