import { describe, expect, it } from 'vitest';
import { DistanceUnit } from '@prisma/client';
import { convertDistance } from '../../app/utils/distance.utils';

describe('convertDistance', () => {
  it('converts miles to kilometres using the exact assignment factor', () => {
    expect(convertDistance('1', DistanceUnit.MILES, DistanceUnit.KM).toString()).toBe('1.609344');
  });

  it('leaves values unchanged when units match', () => {
    expect(convertDistance('125.5', DistanceUnit.KM, DistanceUnit.KM).toString()).toBe('125.5');
  });
});
