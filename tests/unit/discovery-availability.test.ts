import { describe, expect, it } from 'vitest';
import { lagosClock, nextAvailable } from '../../src/modules/discovery/index.js';

const HOURS = [
  { day: 'mon', opens: '08:00', closes: '18:00' },
  { day: 'sat', opens: '09:00', closes: '15:00' },
];

describe('provider availability in Lagos time', () => {
  it('reads the Lagos weekday and time, UTC+1 all year', () => {
    expect(lagosClock(new Date('2026-12-07T23:30:00Z'))).toEqual({ day: 'tue', time: '00:30' });
  });

  it('is open now inside working hours', () => {
    const now = new Date('2026-12-07T09:00:00Z');
    expect(nextAvailable(HOURS, now)).toEqual({ at: now, openNow: true });
  });

  it('points to the next opening when closed', () => {
    expect(nextAvailable(HOURS, new Date('2026-12-07T06:00:00Z'))).toEqual({
      at: new Date('2026-12-07T07:00:00Z'),
      openNow: false,
    });
    expect(nextAvailable(HOURS, new Date('2026-12-07T18:00:00Z'))).toEqual({
      at: new Date('2026-12-12T08:00:00Z'),
      openNow: false,
    });
  });

  it('has no next opening without working hours', () => {
    expect(nextAvailable([], new Date())).toBeNull();
  });
});
