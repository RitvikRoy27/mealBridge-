import { BadRequestException } from '@nestjs/common';
import { ValueTransformer } from 'typeorm';

/**
 * Round a finite number cleanly to 2 decimal places without -0.
 */
export function roundToTwoDecimals(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Parse a numeric or string database/input value into a validated finite number.
 */
export function parseFiniteNumber(value: unknown, fieldName = 'value'): number {
  if (value === null || value === undefined || value === '') {
    throw new BadRequestException(`Invalid numeric ${fieldName}`);
  }
  const parsed =
    typeof value === 'string' ? Number(value.trim()) : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new BadRequestException(`Invalid numeric ${fieldName}`);
  }
  return parsed;
}

/**
 * Convert a decimal value into integer hundredths for exact 2-decimal math.
 */
export function toScaledHundredths(
  value: unknown,
  fieldName = 'value',
): number {
  const parsed = parseFiniteNumber(value, fieldName);
  return Math.round((parsed + Number.EPSILON) * 100);
}

export function addDecimalValues(
  a: unknown,
  b: unknown,
  fieldA = 'first value',
  fieldB = 'second value',
): number {
  const totalHundredths =
    toScaledHundredths(a, fieldA) + toScaledHundredths(b, fieldB);
  return roundToTwoDecimals(totalHundredths / 100);
}

export function subtractDecimalValues(
  a: unknown,
  b: unknown,
  floorAtZero = true,
  fieldA = 'first value',
  fieldB = 'second value',
): number {
  const diffHundredths =
    toScaledHundredths(a, fieldA) - toScaledHundredths(b, fieldB);
  const adjusted = floorAtZero ? Math.max(0, diffHundredths) : diffHundredths;
  return roundToTwoDecimals(adjusted / 100);
}

/**
 * TypeORM ValueTransformer for PostgreSQL decimal/numeric/float columns.
 * Ensures values read from `pg` (often returned as strings for `decimal`)
 * are hydrated as finite JavaScript numbers rounded to 2 decimal places.
 */
export const decimalNumericTransformer: ValueTransformer = {
  to(value: number | string | null | undefined): number | null | undefined {
    if (value === null) return null;
    if (value === undefined) return undefined;
    const parsed =
      typeof value === 'string' ? Number(value.trim()) : Number(value);
    if (!Number.isFinite(parsed)) {
      throw new BadRequestException('Invalid numeric column value');
    }
    return roundToTwoDecimals(parsed);
  },
  from(value: string | number | null | undefined): number | null | undefined {
    if (value === null) return null;
    if (value === undefined) return undefined;
    const parsed =
      typeof value === 'string' ? Number(value.trim()) : Number(value);
    if (!Number.isFinite(parsed)) {
      return 0;
    }
    return roundToTwoDecimals(parsed);
  },
};
