import { describe, expect, it } from 'vitest';
import { distanceKm, pickOfficer, type FieldOfficer } from '../../src/modules/verification/index.js';

const LEKKI = { latitude: 6.4405, longitude: 3.4651 };
const VI = { latitude: 6.4281, longitude: 3.4219 };
const IKEJA = { latitude: 6.6018, longitude: 3.3515 };
const ABUJA = { latitude: 9.0765, longitude: 7.3986 };

const officer = (userId: string, overrides: Partial<FieldOfficer> = {}): FieldOfficer => ({
  userId,
  areas: [],
  baseState: 'Lagos',
  basePoint: LEKKI,
  capacity: 5,
  active: true,
  createdAt: new Date('2026-12-01T09:00:00Z'),
  ...overrides,
});

describe('pickOfficer', () => {
  it('measures distance in kilometres', () => {
    expect(distanceKm(LEKKI, LEKKI)).toBe(0);
    expect(distanceKm(LEKKI, ABUJA)).toBeGreaterThan(450);
    expect(distanceKm(LEKKI, ABUJA)).toBeLessThan(550);
  });

  it('picks the least busy officer nearby, then the nearest', () => {
    const place = { point: LEKKI, area: 'Lekki' };
    const near = officer('near', { basePoint: LEKKI });
    const close = officer('close', { basePoint: VI });
    expect(
      pickOfficer(
        [
          { officer: close, activeCases: 0 },
          { officer: near, activeCases: 0 },
        ],
        place,
      )?.officer.userId,
    ).toBe('near');
    expect(
      pickOfficer(
        [
          { officer: close, activeCases: 0 },
          { officer: near, activeCases: 2 },
        ],
        place,
      )?.officer.userId,
    ).toBe('close');
  });

  it('skips officers who are switched off, full or too far away', () => {
    const place = { point: LEKKI, area: 'Lekki' };
    expect(pickOfficer([{ officer: officer('off', { active: false }), activeCases: 0 }], place)).toBeNull();
    expect(pickOfficer([{ officer: officer('full', { capacity: 2 }), activeCases: 2 }], place)).toBeNull();
    expect(
      pickOfficer([{ officer: officer('far', { basePoint: ABUJA }), activeCases: 0 }], place),
    ).toBeNull();
    // Ikeja is about 20 km from Lekki, inside the radius.
    expect(
      pickOfficer([{ officer: officer('ikeja', { basePoint: IKEJA }), activeCases: 0 }], place)?.distanceKm,
    ).toBeLessThan(30);
  });

  it('takes an officer who covers the area by name even without a base point', () => {
    const named = officer('named', { basePoint: null, areas: ['LEKKI'] });
    const picked = pickOfficer([{ officer: named, activeCases: 0 }], { point: null, area: 'lekki' });
    expect(picked).toEqual({ officer: named, distanceKm: null });
    expect(pickOfficer([{ officer: named, activeCases: 0 }], { point: null, area: 'Yaba' })).toBeNull();
  });
});
