import type { GeoPoint } from '../../../shared/kernel/index.js';

// Officers further than this from a case aren't picked automatically; admin can still assign one.
export const AUTO_ASSIGN_RADIUS_KM = 30;

export interface FieldOfficer {
  userId: string;
  areas: string[];
  baseState: string | null;
  basePoint: GeoPoint | null;
  capacity: number;
  active: boolean;
  createdAt: Date;
}

export interface OfficerLoad {
  officer: FieldOfficer;
  activeCases: number;
}

const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

// Straight-line distance between two points, in kilometres.
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

// Picks the officer for a case: active, with room for another case, and either within the radius of the
// case or covering its area by name. The least busy wins, then the nearest.
export function pickOfficer(
  loads: OfficerLoad[],
  place: { point: GeoPoint | null; area: string | null },
): { officer: FieldOfficer; distanceKm: number | null } | null {
  const area = place.area?.toLowerCase() ?? null;
  const candidates = loads.flatMap(({ officer, activeCases }) => {
    if (!officer.active || activeCases >= officer.capacity) return [];
    const km = officer.basePoint && place.point ? distanceKm(officer.basePoint, place.point) : null;
    const covers = area !== null && officer.areas.some((a) => a.toLowerCase() === area);
    if (!covers && (km === null || km > AUTO_ASSIGN_RADIUS_KM)) return [];
    return [{ officer, activeCases, distanceKm: km }];
  });
  candidates.sort(
    (a, b) => a.activeCases - b.activeCases || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity),
  );
  const best = candidates[0];
  return best ? { officer: best.officer, distanceKm: best.distanceKm } : null;
}
