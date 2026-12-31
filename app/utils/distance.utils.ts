import { Prisma, DistanceUnit } from '@prisma/client';

const KM_PER_MILE = new Prisma.Decimal('1.609344');

/** Convert a reading without rounding away precision. Persist as MySQL DECIMAL. */
export function convertDistance(value: Prisma.Decimal | number | string, from: DistanceUnit, to: DistanceUnit): Prisma.Decimal {
  const amount = new Prisma.Decimal(value);
  if (from === to) return amount;
  return from === DistanceUnit.MILES ? amount.mul(KM_PER_MILE) : amount.div(KM_PER_MILE);
}
