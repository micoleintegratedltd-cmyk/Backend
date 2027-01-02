// Lagos is an hour ahead of UTC all year round.
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

// The first and last moment of a Lagos calendar month, like '2026-12'.
export function lagosMonth(month: string): { from: Date; to: Date } {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return {
    from: new Date(Date.UTC(year, index - 1, 1) - LAGOS_OFFSET_MS),
    to: new Date(Date.UTC(year, index, 1) - LAGOS_OFFSET_MS - 1),
  };
}

// Someone's age in whole years on `now`, from an ISO date of birth (YYYY-MM-DD), counted in UTC.
export function ageOn(dateOfBirth: string, now: Date): number {
  const [year, month, day] = dateOfBirth.split('-').map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// The same moment a number of days later, or earlier when days is negative.
export const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);
