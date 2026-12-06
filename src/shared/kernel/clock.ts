export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Returns a date shifted from `from` by the given number of seconds. */
export const addSeconds = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);
