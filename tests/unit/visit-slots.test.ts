import { describe, expect, it } from 'vitest';
import { visitSlots } from '../../src/shared/kernel/index.js';

// Lagos is UTC+1, so 09:00 Lagos is 08:00Z.
const at = (iso: string) => new Date(iso);
const starts = (slots: { startsAt: Date }[]) => slots.map((slot) => slot.startsAt.toISOString());

describe('site visit slots', () => {
  // Monday 4 January 2027, 06:00 in Lagos.
  const monday = at('2027-01-04T05:00:00Z');

  it('cuts each working day into two-hour slots in Lagos time', () => {
    const slots = visitSlots([{ day: 'mon', opens: '09:00', closes: '15:00' }], [], monday);
    expect(starts(slots)).toEqual([
      '2027-01-04T08:00:00.000Z',
      '2027-01-04T10:00:00.000Z',
      '2027-01-04T12:00:00.000Z',
    ]);
    expect(slots[0]!.endsAt.toISOString()).toBe('2027-01-04T10:00:00.000Z');
  });

  it('leaves out slots that start within two hours, that run past closing, or that clash with a visit', () => {
    const tenAm = at('2027-01-04T09:00:00Z');
    const slots = visitSlots(
      [{ day: 'mon', opens: '09:00', closes: '16:00' }],
      [{ startsAt: at('2027-01-04T13:00:00Z'), endsAt: at('2027-01-04T14:00:00Z') }],
      tenAm,
    );
    // 09:00 and 11:00 are too soon, 13:00 clashes with the 14:00 visit, and 15:00 would run past 16:00.
    expect(starts(slots)).toEqual([]);
    const later = visitSlots([{ day: 'mon', opens: '09:00', closes: '17:00' }], [], tenAm);
    // At 10:00 the earliest start is 12:00, so the 11:00 slot is too soon.
    expect(starts(later)).toEqual(['2027-01-04T12:00:00.000Z', '2027-01-04T14:00:00.000Z']);
  });

  it('covers the next seven days and skips days off', () => {
    const slots = visitSlots(
      [
        { day: 'wed', opens: '10:00', closes: '12:00' },
        { day: 'sun', opens: '10:00', closes: '12:00' },
      ],
      [],
      monday,
    );
    expect(starts(slots)).toEqual(['2027-01-06T09:00:00.000Z', '2027-01-10T09:00:00.000Z']);
    expect(visitSlots([], [], monday)).toEqual([]);
  });
});
