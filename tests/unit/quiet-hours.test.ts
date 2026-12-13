import { describe, expect, it } from 'vitest';
import { inQuietHours } from '../../src/modules/notifications/index.js';

// Lagos is UTC+1, so 22:30 in Lagos is 21:30 UTC.
const at = (utc: string) => new Date(`2026-12-13T${utc}:00Z`);

describe('inQuietHours', () => {
  const overnight = { enabled: true, from: '22:00', to: '07:00' };

  it('covers windows that run past midnight', () => {
    expect(inQuietHours(at('21:30'), overnight)).toBe(true);
    expect(inQuietHours(at('03:00'), overnight)).toBe(true);
    expect(inQuietHours(at('06:30'), overnight)).toBe(false);
    expect(inQuietHours(at('12:00'), overnight)).toBe(false);
  });

  it('covers windows within one day, and nothing when switched off', () => {
    const lunch = { enabled: true, from: '12:00', to: '14:00' };
    expect(inQuietHours(at('11:30'), lunch)).toBe(true);
    expect(inQuietHours(at('13:00'), lunch)).toBe(false);
    expect(inQuietHours(at('11:30'), { ...lunch, enabled: false })).toBe(false);
  });
});
