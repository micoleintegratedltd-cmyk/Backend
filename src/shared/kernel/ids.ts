import { v7 } from 'uuid';

/** Generates a time-ordered UUIDv7, which keeps primary-key indexes compact. */
export const newId = (): string => v7();
