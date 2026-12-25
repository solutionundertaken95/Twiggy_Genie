/**
 * Delivery ETA model (deterministic, no randomness):
 *
 *   ETA = preparation time + travel time
 *   travel time = ceil( haversine distance (km) / average speed (km/h) × 60 )
 *
 * Average speed defaults to 20 km/h (DELIVERY_SPEED_KMPH), a typical figure for
 * Indian city traffic. For a cart, the kitchen prepares items in parallel, so the
 * slowest item's preparation time is used.
 */
export function travelMinutes(distanceKm: number, speedKmph: number): number {
  return Math.ceil((distanceKm / speedKmph) * 60);
}

export function roundKm(distanceKm: number): number {
  return Math.round(distanceKm * 10) / 10;
}
