import { v7 } from 'uuid';

// Makes a UUIDv7. These sort by creation time, which keeps primary-key indexes compact.
export const newId = (): string => v7();
