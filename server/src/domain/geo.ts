// Delivery ETA = prep time + distance-based travel time.

/** Approximate city centres (mean of the dataset's restaurant coordinates). Default delivery point. */
export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Pune: { lat: 18.5116, lng: 73.8745 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
};

/** Fixed time to hand over at the restaurant and at the door, in minutes. */
export const HANDOFF_MIN = 5;
/** Average city rider speed: 24 km/h, i.e. 2.5 minutes per km. */
export const MIN_PER_KM = 2.5;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(km: number): number {
  return Math.ceil(HANDOFF_MIN + km * MIN_PER_KM);
}

/** ETA for food that takes `prepMinutes` to cook, delivered from `from` to `to`. */
export function etaMinutes(prepMinutes: number, from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  const km = haversineKm(from, to);
  return { distance_km: Math.round(km * 10) / 10, travel_minutes: travelMinutes(km), eta_minutes: prepMinutes + travelMinutes(km) };
}

export function deliveryPoint(p: { city: string; lat: number | null; lng: number | null }) {
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng };
  return CITY_CENTRES[p.city] ?? CITY_CENTRES.Bengaluru;
}

/** Is "HH:MM-HH:MM" open at the given IST minute-of-day? Handles windows past midnight. */
export function isWithinHours(openHours: string, now = new Date()): boolean {
  const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(openHours);
  if (!m) return true;
  const ist = new Date(now.getTime() + 330 * 60_000);
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const start = +m[1] * 60 + +m[2];
  const end = +m[3] * 60 + +m[4];
  return start <= end ? t >= start && t < end : t >= start || t < end;
}
