import type { GeoPoint } from '../../../shared/kernel/index.js';

export const MAX_ADDRESSES = 10;

export interface Address {
  id: string;
  userId: string;
  label: string;
  state: string;
  area: string;
  line: string;
  landmark: string | null;
  coordinates: GeoPoint | null;
  isDefault: boolean;
  createdAt: Date;
}
