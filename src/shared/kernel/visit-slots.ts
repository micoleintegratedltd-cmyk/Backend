// Free times for a site visit, worked out from someone's weekly hours and the visits they already have.
// Times are Lagos time (UTC+1, no daylight saving).

export interface WeeklyHours {
  day: string;
  opens: string;
  closes: string;
}

export interface TimeRange {
  startsAt: Date;
  endsAt: Date;
}

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const MINUTE = 60_000;

export const VISIT_SLOT_MINUTES = 120;
export const VISIT_SLOT_DAYS = 7;
// A visit can't be booked for less than two hours from now, so there is time to get there.
export const VISIT_LEAD_MINUTES = 120;

// The same opening hours on each of the given days.
export const sameHours = (days: string[], opens: string, closes: string): WeeklyHours[] =>
  days.map((day) => ({ day, opens, closes }));

const minutesOf = (time: string) => {
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return hh * 60 + mm;
};

const overlaps = (a: TimeRange, b: TimeRange) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;

export function visitSlots(hours: WeeklyHours[], booked: TimeRange[], now: Date): TimeRange[] {
  const earliest = now.getTime() + VISIT_LEAD_MINUTES * MINUTE;
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  const slots: TimeRange[] = [];
  for (let offset = 0; offset < VISIT_SLOT_DAYS; offset += 1) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + offset));
    const open = hours.find((h) => h.day === DAYS[day.getUTCDay()]);
    if (!open) continue;
    const midnight = day.getTime() - LAGOS_OFFSET_MS;
    const closes = minutesOf(open.closes);
    for (
      let start = minutesOf(open.opens);
      start + VISIT_SLOT_MINUTES <= closes;
      start += VISIT_SLOT_MINUTES
    ) {
      const slot = {
        startsAt: new Date(midnight + start * MINUTE),
        endsAt: new Date(midnight + (start + VISIT_SLOT_MINUTES) * MINUTE),
      };
      if (slot.startsAt.getTime() < earliest) continue;
      if (booked.some((visit) => overlaps(slot, visit))) continue;
      slots.push(slot);
    }
  }
  return slots;
}
