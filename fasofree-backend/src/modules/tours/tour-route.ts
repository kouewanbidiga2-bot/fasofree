import { TourPoint } from './tour.dto';

export async function computeTourRoute(
  key: string,
  pickup: TourPoint,
  stops: TourPoint[],
) {
  const waypoint = ({ lat, lng }: TourPoint) => ({
    location: { latLng: { latitude: lat, longitude: lng } },
  });
  try {
    // Le dépôt sert de destination finale pour que Google puisse réordonner tous les arrêts.
    const response = await fetch(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask':
            'routes.optimizedIntermediateWaypointIndex,routes.distanceMeters,routes.duration,routes.legs.duration,routes.polyline.geoJsonLinestring',
        },
        body: JSON.stringify({
          origin: waypoint(pickup),
          destination: waypoint(pickup),
          intermediates: stops.map(waypoint),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_UNAWARE',
          optimizeWaypointOrder: true,
          polylineEncoding: 'GEO_JSON_LINESTRING',
        }),
      },
    );
    if (!response.ok) return null;
    const route = (await response.json())?.routes?.[0];
    const order: number[] =
      route?.optimizedIntermediateWaypointIndex ??
      (stops.length === 1 ? [0] : []);
    const coordinates = route?.polyline?.geoJsonLinestring?.coordinates;
    if (
      !Array.isArray(order) ||
      order.length !== stops.length ||
      new Set(order).size !== stops.length ||
      !order.every((i) => Number.isInteger(i) && i >= 0 && i < stops.length) ||
      !Array.isArray(coordinates) ||
      coordinates.length < 2 ||
      coordinates.length > 18000 ||
      !Array.isArray(route?.legs) ||
      route.legs.length !== stops.length + 1 ||
      !Number.isFinite(route.distanceMeters) ||
      route.distanceMeters < 0
    )
      return null;

    const seconds = (value: unknown) =>
      typeof value === 'string' && /^\d+(\.\d+)?s$/.test(value)
        ? Number(value.slice(0, -1))
        : NaN;
    const legSeconds: number[] = route.legs.map((leg: { duration: unknown }) =>
      seconds(leg.duration),
    );
    const durationSeconds = seconds(route.duration);
    if (!legSeconds.every(Number.isFinite) || !Number.isFinite(durationSeconds))
      return null;
    const path: TourPoint[] = coordinates.map(([lng, lat]: number[]) => ({
      lat,
      lng,
    }));
    if (
      !path.every(
        ({ lat, lng }) =>
          Number.isFinite(lat) &&
          Math.abs(lat) <= 85 &&
          Number.isFinite(lng) &&
          Math.abs(lng) <= 180,
      )
    )
      return null;
    return {
      order,
      path,
      legSeconds,
      durationSeconds,
      distanceMeters: Number(route.distanceMeters),
    };
  } catch {
    return null;
  }
}
