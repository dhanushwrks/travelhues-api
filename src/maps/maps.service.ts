import { Injectable, NotFoundException } from '@nestjs/common';
import { GoogleMapsClient } from './google-maps.client.js';
import type { LatLng } from './maps.parse.js';

type Text = { text?: string };
type Prediction = {
  placeId?: string;
  structuredFormat?: { mainText?: Text; secondaryText?: Text };
};
type Leg = { duration?: string; distanceMeters?: number };
type Route = Leg & {
  legs?: Leg[];
  polyline?: { geoJsonLinestring?: { coordinates?: [number, number][] } };
};

@Injectable()
export class MapsService {
  constructor(private readonly google: GoogleMapsClient) {}

  /** Cities and regions matching what was typed. */
  async search(text: string, countries: string[]) {
    const data = await this.google.request(
      'https://places.googleapis.com/v1/places:autocomplete',
      'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat',
      {
        input: text,
        includedPrimaryTypes: ['(regions)'],
        ...(countries.length ? { includedRegionCodes: countries } : {}),
      },
    );
    const rows = (data.suggestions ?? []) as { placePrediction?: Prediction }[];
    return rows.flatMap(({ placePrediction }) => {
      const id = placePrediction?.placeId ?? '';
      const name = placePrediction?.structuredFormat?.mainText?.text?.trim() ?? '';
      const detail = placePrediction?.structuredFormat?.secondaryText?.text?.trim() ?? '';
      return id && name ? [{ id, name, detail }] : [];
    });
  }

  async place(id: string) {
    const data = await this.google.request(
      `https://places.googleapis.com/v1/places/${id}`,
      'displayName,location,addressComponents',
    );
    const name = (data.displayName as Text | undefined)?.text?.trim() ?? '';
    const location = data.location as { latitude?: number; longitude?: number } | undefined;
    const components = (data.addressComponents ?? []) as { types?: string[]; shortText?: string }[];
    const country = components.find((item) => item.types?.includes('country'))?.shortText?.toUpperCase() ?? '';
    if (!name || location?.latitude === undefined || location.longitude === undefined || country.length !== 2) {
      throw new NotFoundException('That place has no city and country yet');
    }
    return { name, country, lat: location.latitude, lng: location.longitude };
  }

  /** The route through the points in order. `path` is empty when Google finds none. */
  async route(points: LatLng[], travelMode: string) {
    const waypoint = ({ lat, lng }: LatLng) => ({
      location: { latLng: { latitude: lat, longitude: lng } },
    });
    const data = await this.google.request(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      'routes.duration,routes.distanceMeters,routes.legs.duration,routes.legs.distanceMeters,routes.polyline.geoJsonLinestring',
      {
        origin: waypoint(points[0]),
        destination: waypoint(points[points.length - 1]),
        intermediates: points.slice(1, -1).map(waypoint),
        travelMode,
        polylineEncoding: 'GEO_JSON_LINESTRING',
      },
    );
    const route = (data.routes as Route[] | undefined)?.[0];
    return {
      path: (route?.polyline?.geoJsonLinestring?.coordinates ?? []).map(([lng, lat]) => ({ lat, lng })),
      ...measure(route),
      legs: (route?.legs ?? []).map(measure),
    };
  }
}

/** Google sends durations as strings such as "754s". */
function measure(leg: Leg | undefined) {
  return {
    durationSeconds: Number.parseInt(leg?.duration ?? '', 10) || 0,
    distanceM: leg?.distanceMeters ?? 0,
  };
}
