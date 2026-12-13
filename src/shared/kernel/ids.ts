import { v7 } from 'uuid';

// Makes a UUIDv7. These sort by creation time, which keeps primary-key indexes compact.
export const newId = (): string => v7();

// A short reference people can read out, like "JB-7F3A91C2". It uses the random tail of the id.
export const shortRef = (prefix: string, id: string): string =>
  `${prefix}-${id.replaceAll('-', '').slice(-8).toUpperCase()}`;
