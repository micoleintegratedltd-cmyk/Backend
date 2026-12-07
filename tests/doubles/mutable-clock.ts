import type { Clock } from '../../src/shared/kernel/index.js';

/** A clock tests can move forward. */
export class MutableClock implements Clock {
  private current = new Date();

  now(): Date {
    return new Date(this.current);
  }

  advance(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }

  set(at: Date): void {
    this.current = new Date(at);
  }

  reset(): void {
    this.current = new Date();
  }
}
