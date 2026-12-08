export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

// Returns the date that is the given number of seconds after `from`.
export const addSeconds = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);
