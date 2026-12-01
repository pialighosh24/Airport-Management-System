import { AirspacePreset } from '@/context/FlightContext';
import { AircraftTelemetry } from '@/types';

export type AltitudeFilterOption = 'all' | 'ground' | 'below_3000' | '3000_9000' | 'above_9000';
export type AltitudeCategory = 'ground' | 'below_3000' | '3000_9000' | 'above_9000' | 'unknown';

export interface LiveAircraftMapViewProps {
  aircraftList: AircraftTelemetry[];
  selectedAircraft: AircraftTelemetry | null;
  onSelectAircraft: (aircraft: AircraftTelemetry | null) => void;
  onOpenDetails?: (aircraft: AircraftTelemetry) => void;
  airspacePreset: AirspacePreset;
  isLive: boolean;
  isRefreshing?: boolean;
  liveWarning?: string | null;
  liveFromCache?: boolean;
  airspaceLabel?: string | null;
}

export const ALTITUDE_FILTER_OPTIONS: { value: AltitudeFilterOption; label: string }[] = [
  { value: 'all', label: 'Any altitude' },
  { value: 'ground', label: 'Ground' },
  { value: 'below_3000', label: 'Below 3,000 m' },
  { value: '3000_9000', label: '3–9,000 m' },
  { value: 'above_9000', label: 'Above 9,000 m' },
];

export const ALTITUDE_LEGEND_ITEMS: { key: Exclude<AltitudeCategory, 'unknown'>; label: string; color: string }[] = [
  { key: 'ground', label: 'Ground', color: '#94A3B8' },
  { key: 'below_3000', label: 'Below 3,000 m', color: '#60A5FA' },
  { key: '3000_9000', label: '3–9,000 m', color: '#2563EB' },
  { key: 'above_9000', label: 'Above 9,000 m', color: '#1E3A8A' },
];

const FEET_TO_METERS = 0.3048;

/**
 * Verifies that an aircraft record has finite WGS-84 coordinates.
 */
export function hasValidCoordinates(
  aircraft: AircraftTelemetry
): aircraft is AircraftTelemetry & { latitude: number; longitude: number } {
  return (
    typeof aircraft.latitude === 'number' &&
    typeof aircraft.longitude === 'number' &&
    Number.isFinite(aircraft.latitude) &&
    Number.isFinite(aircraft.longitude) &&
    aircraft.latitude >= -90 &&
    aircraft.latitude <= 90 &&
    aircraft.longitude >= -180 &&
    aircraft.longitude <= 180
  );
}

/**
 * Computes a stable unique identifier for an aircraft record.
 */
export function getAircraftKey(aircraft: AircraftTelemetry): string {
  if (aircraft.icao24 && aircraft.icao24.trim().length > 0) {
    return aircraft.icao24.trim().toLowerCase();
  }
  if (aircraft.callsign && aircraft.callsign.trim().length > 0) {
    return aircraft.callsign.trim().toUpperCase();
  }
  return aircraft.flightNumber;
}

export function isSameAircraft(a: AircraftTelemetry | null, b: AircraftTelemetry | null): boolean {
  if (!a || !b) return false;
  return getAircraftKey(a) === getAircraftKey(b);
}

export function isAircraftLive(aircraft: AircraftTelemetry): boolean {
  return Boolean(aircraft.isLive && !aircraft.isDemo);
}

/**
 * Determines whether an aircraft is currently on the ground while respecting telemetry conflict flags.
 */
export function isAircraftOnGround(aircraft: AircraftTelemetry): boolean {
  if (aircraft.telemetryFlags?.conflictType === 'ON_GROUND_HIGH_ALTITUDE') {
    return false;
  }
  if (aircraft.onGround === true) {
    return true;
  }
  if (aircraft.onGround === undefined && aircraft.altitudeFeet !== null && aircraft.altitudeFeet <= 50) {
    return true;
  }
  return false;
}

/**
 * Maps aircraft altitude telemetry into legend/filter categories without inventing missing data.
 */
export function getAltitudeCategory(aircraft: AircraftTelemetry): AltitudeCategory {
  if (isAircraftOnGround(aircraft)) {
    return 'ground';
  }
  if (aircraft.altitudeFeet === null || !Number.isFinite(aircraft.altitudeFeet)) {
    return 'unknown';
  }
  const altitudeMeters = aircraft.altitudeFeet * FEET_TO_METERS;
  if (altitudeMeters < 3000) {
    return 'below_3000';
  }
  if (altitudeMeters <= 9000) {
    return '3000_9000';
  }
  return 'above_9000';
}

export function getAltitudeColor(category: AltitudeCategory): string {
  switch (category) {
    case 'ground':
      return '#94A3B8';
    case 'below_3000':
      return '#60A5FA';
    case '3000_9000':
      return '#2563EB';
    case 'above_9000':
      return '#1E3A8A';
    case 'unknown':
    default:
      return '#64748B';
  }
}

export interface AircraftFilterCriteria {
  callsignQuery: string;
  altitudeFilter: AltitudeFilterOption;
  airborneOnly: boolean;
}

/**
 * Filters aircraft by callsign/flight/ICAO24, altitude band, and airborne-only toggle.
 */
export function filterAircraftList(
  aircraftList: AircraftTelemetry[],
  filters: AircraftFilterCriteria
): AircraftTelemetry[] {
  const query = filters.callsignQuery.trim().toUpperCase();

  return aircraftList.filter((aircraft) => {
    if (query.length > 0) {
      const callsign = (aircraft.callsign || '').toUpperCase();
      const flightNumber = (aircraft.flightNumber || '').toUpperCase();
      const icao24 = (aircraft.icao24 || '').toUpperCase();
      if (!callsign.includes(query) && !flightNumber.includes(query) && !icao24.includes(query)) {
        return false;
      }
    }

    if (filters.airborneOnly && isAircraftOnGround(aircraft)) {
      return false;
    }

    if (filters.altitudeFilter !== 'all') {
      if (getAltitudeCategory(aircraft) !== filters.altitudeFilter) {
        return false;
      }
    }

    return true;
  });
}

export interface AirspaceViewConfig {
  title: string;
  center: [number, number];
  zoom: number;
  bounds: [[number, number], [number, number]];
  latitudeDelta: number;
  longitudeDelta: number;
}

/**
 * Returns geographical map framing and heading copy for the selected airspace preset.
 */
export function getAirspaceViewConfig(preset: AirspacePreset): AirspaceViewConfig {
  switch (preset) {
    case 'europe':
      return {
        title: 'Aircraft over Central Europe',
        center: [49.2, 10.2],
        zoom: 6,
        bounds: [
          [45.8, 6.0],
          [52.5, 14.5],
        ],
        latitudeDelta: 7.5,
        longitudeDelta: 9.5,
      };
    case 'us_east':
      return {
        title: 'Aircraft over US East Coast',
        center: [40.25, -74.5],
        zoom: 6,
        bounds: [
          [38.0, -78.0],
          [42.5, -71.0],
        ],
        latitudeDelta: 5.5,
        longitudeDelta: 7.5,
      };
    case 'india':
    default:
      return {
        title: 'Aircraft over India and nearby',
        center: [22.2, 79.2],
        zoom: 5,
        bounds: [
          [6.5, 62.0],
          [36.5, 97.5],
        ],
        latitudeDelta: 24.0,
        longitudeDelta: 26.0,
      };
  }
}

export function getDisplayCallsign(aircraft: AircraftTelemetry): string {
  return aircraft.callsign || aircraft.flightNumber || aircraft.icao24?.toUpperCase() || 'Unavailable';
}

export function getRoutePairLabel(aircraft: AircraftTelemetry, separator: '–' | ' to ' = '–'): string | null {
  const originIata = aircraft.origin?.iata;
  const destIata = aircraft.destination?.iata;
  if (originIata && destIata) {
    return `${originIata}${separator}${destIata}`;
  }
  return null;
}

export function formatAltitudeLabel(aircraft: AircraftTelemetry): string {
  if (aircraft.altitudeFeet !== null && Number.isFinite(aircraft.altitudeFeet)) {
    return `${Math.round(aircraft.altitudeFeet).toLocaleString()} ft`;
  }
  if (isAircraftOnGround(aircraft)) {
    return 'Ground';
  }
  return 'Unavailable';
}

export function formatSpeedLabel(aircraft: AircraftTelemetry): string {
  if (aircraft.groundSpeedKnots !== null && Number.isFinite(aircraft.groundSpeedKnots)) {
    return `${Math.round(aircraft.groundSpeedKnots)} kt`;
  }
  return 'Unavailable';
}

export function formatHeadingLabel(aircraft: AircraftTelemetry): string {
  if (aircraft.headingDegrees !== null && Number.isFinite(aircraft.headingDegrees)) {
    return `${Math.round(aircraft.headingDegrees)}°`;
  }
  return 'Unavailable';
}

export function formatCoordinatesLabel(aircraft: AircraftTelemetry): string {
  if (hasValidCoordinates(aircraft)) {
    return `${aircraft.latitude.toFixed(3)}, ${aircraft.longitude.toFixed(3)}`;
  }
  return 'Unavailable';
}

export function getOriginCountryLabel(aircraft: AircraftTelemetry): string {
  return aircraft.countryOfRegistration || aircraft.origin?.country || 'Unavailable';
}

/**
 * Computes a short trailing coordinate behind the aircraft along its opposite heading for selection feedback.
 */
export function getHeadingTrailStart(
  latitude: number,
  longitude: number,
  headingDegrees: number,
  distanceDeg = 1.2
): [number, number] {
  const backBearingRad = (((headingDegrees + 180) % 360) * Math.PI) / 180;
  const dLat = distanceDeg * Math.cos(backBearingRad);
  const cosLat = Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
  const dLon = (distanceDeg * Math.sin(backBearingRad)) / cosLat;
  return [latitude + dLat, longitude + dLon];
}
