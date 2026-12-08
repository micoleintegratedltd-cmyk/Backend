// Nigeria's 36 states plus the Federal Capital Territory.
export const NIGERIAN_STATES = [
  'Abia',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'FCT',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
] as const;
export type NigerianState = (typeof NIGERIAN_STATES)[number];

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

// A generous box drawn around Nigeria. Coordinates outside it are clearly somewhere else, so we reject them.
export const isInNigeria = ({ latitude, longitude }: GeoPoint): boolean =>
  latitude >= 4 && latitude <= 14 && longitude >= 2.6 && longitude <= 14.7;

// Rounds a point to three decimals (about 110 m), so a saved or shared location never points to someone's
// exact home.
export const approximate = ({ latitude, longitude }: GeoPoint): GeoPoint => ({
  latitude: Math.round(latitude * 1000) / 1000,
  longitude: Math.round(longitude * 1000) / 1000,
});
