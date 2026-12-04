import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftTelemetry } from '@/types';
import {
  formatAltitudeLabel,
  formatSpeedLabel,
  getAircraftKey,
  getDisplayCallsign,
  hasValidCoordinates,
  isSameAircraft,
} from './liveMapHelpers';

export interface HubAirport {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
}

const DEFAULT_MAP_AIRPORTS: HubAirport[] = [
  { iata: 'DEL', icao: 'VIDP', name: 'Indira Gandhi Intl', city: 'Delhi', country: 'India', latitude: 28.5562, longitude: 77.1000 },
  { iata: 'BOM', icao: 'VABB', name: 'Chhatrapati Shivaji Intl', city: 'Mumbai', country: 'India', latitude: 19.0896, longitude: 72.8656 },
  { iata: 'CCU', icao: 'VECC', name: 'Netaji Subhash Chandra Bose Intl', city: 'Kolkata', country: 'India', latitude: 22.6547, longitude: 88.4467 },
  { iata: 'BLR', icao: 'VOBL', name: 'Kempegowda Intl', city: 'Bengaluru', country: 'India', latitude: 13.1986, longitude: 77.7066 },
  { iata: 'JFK', icao: 'KJFK', name: 'John F. Kennedy Intl', city: 'New York', country: 'United States', latitude: 40.6413, longitude: -73.7781 },
  { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow Airport', city: 'London', country: 'United Kingdom', latitude: 51.4700, longitude: -0.4543 },
  { iata: 'FRA', icao: 'EDDF', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'Germany', latitude: 50.0379, longitude: 8.5622 },
  { iata: 'DXB', icao: 'OMDB', name: 'Dubai International', city: 'Dubai', country: 'UAE', latitude: 25.2532, longitude: 55.3657 },
  { iata: 'SIN', icao: 'WSSS', name: 'Singapore Changi', city: 'Singapore', country: 'Singapore', latitude: 1.3644, longitude: 103.9915 },
  { iata: 'ZRH', icao: 'LSZH', name: 'Zurich Airport', city: 'Zurich', country: 'Switzerland', latitude: 47.4582, longitude: 8.5555 },
];

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ESRI_IMAGERY_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_LABELS_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const SCOPED_GIS_CSS_ID = 'aeronexus-gis-map-styles';

interface MobileMapViewProps {
  aircraftList: AircraftTelemetry[];
  selectedAircraft: AircraftTelemetry | null;
  onSelectAircraft: (aircraft: AircraftTelemetry | null) => void;
  onOpenDetails?: (aircraft: AircraftTelemetry) => void;
  airspacePreset?: string;
  isLive?: boolean;
}

function ensureGisStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(SCOPED_GIS_CSS_ID)) return;

  const style = document.createElement('style');
  style.id = SCOPED_GIS_CSS_ID;
  style.textContent = `
    .aeronexus-gis-leaflet-root.aeronexus-standard-tiles .leaflet-tile-pane {
      filter: grayscale(42%) brightness(1.04) contrast(0.94);
    }
    .aeronexus-gis-leaflet-root .leaflet-container {
      background: #e9eef4;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .aeronexus-gis-airport-marker,
    .aeronexus-gis-aircraft-marker {
      background: transparent !important;
      border: none !important;
    }
    .aeronexus-gis-pin-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      transform-origin: center center;
      cursor: pointer;
    }
    .aeronexus-gis-pin-selected {
      transform: scale(1.22);
    }
    .aeronexus-gis-circle {
      width: 26px;
      height: 26px;
      border-radius: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1.5px solid #ffffff;
      box-shadow: 0 2px 4px rgba(15, 23, 42, 0.28);
    }
    .aeronexus-gis-tag {
      background: #ffffff;
      color: #0f172a;
      font-size: 9px;
      font-weight: 800;
      padding: 1px 5px;
      border-radius: 4px;
      margin-top: 2px;
      border: 1px solid #e2e8f0;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.14);
      white-space: nowrap;
      max-width: 74px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .aeronexus-gis-airport-badge {
      background: #0284c7;
      color: #ffffff;
      border: 1.5px solid #ffffff;
      border-radius: 6px;
      padding: 3px 7px;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 10px;
      font-weight: 800;
      box-shadow: 0 2px 4px rgba(15, 23, 42, 0.22);
      white-space: nowrap;
      cursor: pointer;
    }
    .aeronexus-gis-leaflet-root .leaflet-popup-content-wrapper {
      border-radius: 10px;
      box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18);
    }
    .aeronexus-gis-leaflet-root .leaflet-popup-content {
      margin: 10px 12px;
    }
    .aeronexus-gis-popup-card {
      min-width: 175px;
    }
    .aeronexus-gis-popup-title {
      color: #0f172a;
      font-weight: 800;
      font-size: 14px;
    }
    .aeronexus-gis-popup-sub {
      color: #64748b;
      font-size: 11px;
      margin-top: 2px;
      font-weight: 500;
    }
    .aeronexus-gis-popup-metrics {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px solid #f1f5f9;
      color: #0284c7;
      font-size: 11px;
      font-weight: 700;
    }
    .aeronexus-gis-popup-btn {
      display: block;
      width: 100%;
      margin-top: 8px;
      padding: 6px 8px;
      border: none;
      border-radius: 6px;
      background: #ecfdf5;
      color: #059669;
      font-size: 11px;
      font-weight: 700;
      text-align: center;
      cursor: pointer;
    }
    .aeronexus-gis-popup-btn:hover {
      background: #d1fae5;
    }
  `;
  document.head.appendChild(style);
}

function getMarkerColor(a: AircraftTelemetry): string {
  if (a.freshness?.status === 'stale') return '#F59E0B';
  if (a.altitudeFeet != null && a.altitudeFeet < 3000) return '#38BDF8';
  if (a.verticalRateFpm != null && a.verticalRateFpm < -500) return '#EC4899';
  return '#10B981';
}

function getPresetView(airspacePreset: string): { center: [number, number]; zoom: number } {
  if (airspacePreset === 'us_east') {
    return { center: [40.5, -74.5], zoom: 6 };
  }
  if (airspacePreset === 'india') {
    return { center: [22.0, 79.0], zoom: 5 };
  }
  return { center: [49.5, 9.5], zoom: 6 };
}

function buildAirportBadgeHtml(iata: string): string {
  return `<div class="aeronexus-gis-airport-badge">
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M3 21H21M5 21V7L13 3V21M19 21V11L13 7M9 9V11M9 13V15M9 17V19" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <span>${iata}</span>
  </div>`;
}

function createGisAircraftIcon(
  color: string,
  rotationDeg: number,
  shortTag: string,
  isSelected: boolean
): L.DivIcon {
  const wrap = document.createElement('div');
  wrap.className = `aeronexus-gis-pin-wrap${isSelected ? ' aeronexus-gis-pin-selected' : ''}`;

  const circle = document.createElement('div');
  circle.className = 'aeronexus-gis-circle';
  circle.style.background = color;
  circle.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(${rotationDeg}deg);display:block;">
    <path d="M12 2L13.7 8.4L20.5 13V15L13.7 12.6L13.4 18.2L16.2 20.3V21.8L12 20.6L7.8 21.8V20.3L10.6 18.2L10.3 12.6L3.5 15V13L10.3 8.4L12 2Z" fill="#FFFFFF" />
  </svg>`;

  const tag = document.createElement('div');
  tag.className = 'aeronexus-gis-tag';
  tag.textContent = shortTag;

  wrap.appendChild(circle);
  wrap.appendChild(tag);

  return L.divIcon({
    className: 'aeronexus-gis-aircraft-marker',
    html: wrap,
    iconSize: [74, 46],
    iconAnchor: [37, 13],
  });
}

function buildAirportPopupElement(apt: HubAirport): HTMLElement {
  const card = document.createElement('div');
  card.className = 'aeronexus-gis-popup-card';

  const title = document.createElement('div');
  title.className = 'aeronexus-gis-popup-title';
  title.textContent = `${apt.iata} — ${apt.name}`;

  const sub = document.createElement('div');
  sub.className = 'aeronexus-gis-popup-sub';
  sub.textContent = `${apt.city}, ${apt.country} (${apt.icao})`;

  card.appendChild(title);
  card.appendChild(sub);
  return card;
}

function buildAircraftPopupElement(
  aircraft: AircraftTelemetry,
  onOpenDetails?: (ac: AircraftTelemetry) => void
): HTMLElement {
  const card = document.createElement('div');
  card.className = 'aeronexus-gis-popup-card';

  const title = document.createElement('div');
  title.className = 'aeronexus-gis-popup-title';
  title.textContent = getDisplayCallsign(aircraft);

  const sub = document.createElement('div');
  sub.className = 'aeronexus-gis-popup-sub';
  const icao = aircraft.icao24 ? aircraft.icao24.toUpperCase() : 'UNKNOWN';
  const country = aircraft.countryOfRegistration || 'Unknown';
  sub.textContent = `ICAO24: ${icao} • ${country}`;

  const metrics = document.createElement('div');
  metrics.className = 'aeronexus-gis-popup-metrics';

  const altSpan = document.createElement('span');
  const altText =
    aircraft.altitudeFeet != null
      ? `${Math.round(aircraft.altitudeFeet).toLocaleString()} ft`
      : formatAltitudeLabel(aircraft);
  altSpan.textContent = `Alt: ${altText}`;

  const speedSpan = document.createElement('span');
  const speedText =
    aircraft.groundSpeedKnots != null
      ? `${Math.round(aircraft.groundSpeedKnots)} kts`
      : formatSpeedLabel(aircraft);
  speedSpan.textContent = `Speed: ${speedText}`;

  metrics.appendChild(altSpan);
  metrics.appendChild(speedSpan);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aeronexus-gis-popup-btn';
  btn.textContent = 'Tap for Full Telemetry Sheet →';
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onOpenDetails?.(aircraft);
  });

  card.appendChild(title);
  card.appendChild(sub);
  card.appendChild(metrics);
  card.appendChild(btn);
  return card;
}

/**
 * Web Geographic Map (GIS) view matching the mobile Geographic Map interface using Leaflet and OpenStreetMap / Esri tiles.
 */
export function MobileMapView({
  aircraftList,
  selectedAircraft,
  onSelectAircraft,
  onOpenDetails,
  airspacePreset = 'europe',
  isLive = false,
}: MobileMapViewProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 760;

  const [mapType, setMapType] = useState<'standard' | 'hybrid'>('standard');
  const [tileLoadError, setTileLoadError] = useState(false);

  const [initialView] = useState(() => getPresetView(airspacePreset));
  const [initialMapType] = useState<'standard' | 'hybrid'>('standard');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const labelsLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const activePopupKeyRef = useRef<string | null>(null);
  const isSyncingMarkersRef = useRef(false);
  const renderedMapTypeRef = useRef<'standard' | 'hybrid'>(initialMapType);
  const prevPresetRef = useRef(airspacePreset);
  const onSelectRef = useRef(onSelectAircraft);
  const onOpenDetailsRef = useRef(onOpenDetails);

  useEffect(() => {
    onSelectRef.current = onSelectAircraft;
  }, [onSelectAircraft]);

  useEffect(() => {
    onOpenDetailsRef.current = onOpenDetails;
  }, [onOpenDetails]);

  const validAircraft = useMemo(
    () => aircraftList.filter(hasValidCoordinates),
    [aircraftList]
  );

  const presetView = useMemo(() => getPresetView(airspacePreset), [airspacePreset]);

  const stopOverlayPropagation = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      L.DomEvent.disableClickPropagation(node);
      L.DomEvent.disableScrollPropagation(node);
    }
  }, []);

  const applyTileLayer = useCallback((map: L.Map, nextType: 'standard' | 'hybrid') => {
    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }
    if (labelsLayerRef.current) {
      map.removeLayer(labelsLayerRef.current);
      labelsLayerRef.current = null;
    }

    if (nextType === 'hybrid') {
      const imagery = L.tileLayer(ESRI_IMAGERY_URL, { maxZoom: 18, minZoom: 2 });
      const labels = L.tileLayer(ESRI_LABELS_URL, { maxZoom: 18, minZoom: 2 });
      imagery.on('tileerror', () => setTileLoadError(true));
      imagery.on('tileload', () => setTileLoadError(false));
      imagery.addTo(map);
      labels.addTo(map);
      baseLayerRef.current = imagery;
      labelsLayerRef.current = labels;
    } else {
      const osm = L.tileLayer(OSM_TILE_URL, {
        maxZoom: 18,
        minZoom: 2,
        referrerPolicy: 'strict-origin-when-cross-origin',
      });
      osm.on('tileerror', () => setTileLoadError(true));
      osm.on('tileload', () => setTileLoadError(false));
      osm.addTo(map);
      baseLayerRef.current = osm;
    }
  }, []);

  // Initialize Leaflet map instance once on mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    ensureGisStyles();

    const map = L.map(container, {
      center: initialView.center,
      zoom: initialView.zoom,
      minZoom: 2,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
    });

    applyTileLayer(map, initialMapType);

    const airportsLayer = L.layerGroup().addTo(map);
    DEFAULT_MAP_AIRPORTS.forEach((apt) => {
      const marker = L.marker([apt.latitude, apt.longitude], {
        icon: L.divIcon({
          className: 'aeronexus-gis-airport-marker',
          html: buildAirportBadgeHtml(apt.iata),
          iconSize: [52, 24],
          iconAnchor: [26, 12],
        }),
        zIndexOffset: -50,
      });
      marker.bindPopup(() => buildAirportPopupElement(apt));
      marker.addTo(airportsLayer);
    });

    const markersLayer = L.layerGroup().addTo(map);

    map.on('click', () => {
      activePopupKeyRef.current = null;
      onSelectRef.current(null);
    });

    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize();
      });
      resizeObserver.observe(container);
    }

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      labelsLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, [applyTileLayer, initialMapType, initialView]);

  // Switch tile layers smoothly when toggling Satellite view
  useEffect(() => {
    const map = mapRef.current;
    if (!map || renderedMapTypeRef.current === mapType) return;
    renderedMapTypeRef.current = mapType;
    applyTileLayer(map, mapType);
  }, [mapType, applyTileLayer]);

  // Recenter smoothly when airspace preset changes
  useEffect(() => {
    if (prevPresetRef.current === airspacePreset) return;
    prevPresetRef.current = airspacePreset;
    mapRef.current?.setView(presetView.center, presetView.zoom, { animate: true });
  }, [airspacePreset, presetView]);

  // Sync aircraft pins without reloading the map
  useEffect(() => {
    const markersLayer = markersLayerRef.current;
    if (!markersLayer) return;

    isSyncingMarkersRef.current = true;
    markersLayer.clearLayers();

    let popupKeyStillPresent = false;

    validAircraft.forEach((aircraft) => {
      const key = getAircraftKey(aircraft);
      const isSelected = isSameAircraft(aircraft, selectedAircraft);
      const color = getMarkerColor(aircraft);
      const rotation =
        aircraft.headingDegrees !== null && Number.isFinite(aircraft.headingDegrees)
          ? Math.round(aircraft.headingDegrees)
          : 0;
      const shortTag = aircraft.callsign || aircraft.flightNumber || 'FLT';

      const marker = L.marker([aircraft.latitude, aircraft.longitude], {
        icon: createGisAircraftIcon(color, rotation, shortTag, isSelected),
        zIndexOffset: isSelected ? 1000 : 0,
      });

      marker.bindPopup(
        () => buildAircraftPopupElement(aircraft, (ac) => onOpenDetailsRef.current?.(ac)),
        { autoPan: true }
      );

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        activePopupKeyRef.current = key;
        onSelectRef.current(aircraft);
      });

      marker.on('popupclose', () => {
        if (!isSyncingMarkersRef.current && activePopupKeyRef.current === key) {
          activePopupKeyRef.current = null;
        }
      });

      marker.addTo(markersLayer);

      if (activePopupKeyRef.current === key) {
        popupKeyStillPresent = true;
        marker.openPopup();
      }
    });

    if (!popupKeyStillPresent) {
      activePopupKeyRef.current = null;
    }

    isSyncingMarkersRef.current = false;
  }, [validAircraft, selectedAircraft]);

  const handleRecenter = () => {
    mapRef.current?.setView(presetView.center, presetView.zoom, { animate: true });
  };

  const handleFitAllAircraft = () => {
    const map = mapRef.current;
    if (!map || validAircraft.length === 0) return;

    let minLat = validAircraft[0].latitude;
    let maxLat = validAircraft[0].latitude;
    let minLon = validAircraft[0].longitude;
    let maxLon = validAircraft[0].longitude;

    validAircraft.forEach((a) => {
      if (a.latitude < minLat) minLat = a.latitude;
      if (a.latitude > maxLat) maxLat = a.latitude;
      if (a.longitude < minLon) minLon = a.longitude;
      if (a.longitude > maxLon) maxLon = a.longitude;
    });

    map.fitBounds(
      [
        [minLat - 0.35, minLon - 0.35],
        [maxLat + 0.35, maxLon + 0.35],
      ],
      { padding: [52, 52], maxZoom: 8, animate: true }
    );
  };

  return (
    <View style={styles.container}>
      <div
        className={`aeronexus-gis-leaflet-root${mapType === 'standard' ? ' aeronexus-standard-tiles' : ''}`}
        style={{
          position: 'relative',
          width: '100%',
          height: isCompact ? 460 : 540,
          minHeight: 460,
        }}
      >
        <div
          ref={containerRef}
          style={{ width: '100%', height: '100%', zIndex: 1 }}
          aria-label="Interactive Geographic GIS aircraft map"
        />

        {tileLoadError && (
          <div
            ref={stopOverlayPropagation}
            style={{
              position: 'absolute',
              top: 16,
              left: 16,
              zIndex: 450,
            }}
          >
            <View style={styles.tileErrorBadge}>
              <Ionicons name="cloud-offline-outline" size={12} color="#B45309" />
              <Text style={styles.tileErrorText}>Map tiles unavailable</Text>
            </View>
          </div>
        )}

        {/* Map Control Buttons Overlay */}
        <div
          ref={stopOverlayPropagation}
          style={{
            position: 'absolute',
            top: 16,
            right: 16,
            zIndex: 450,
          }}
        >
          <View style={styles.controlsOverlay}>
            <TouchableOpacity
              style={styles.controlBtn}
              onPress={handleRecenter}
              accessibilityLabel="Recenter Map"
            >
              <Ionicons name="navigate-outline" size={18} color="#0F172A" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.controlBtn}
              onPress={handleFitAllAircraft}
              accessibilityLabel="Fit Active Aircraft"
            >
              <Ionicons name="scan-outline" size={18} color="#0F172A" />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.controlBtn, mapType === 'hybrid' && styles.controlBtnActive]}
              onPress={() => setMapType((prev) => (prev === 'standard' ? 'hybrid' : 'standard'))}
              accessibilityLabel="Toggle Satellite View"
            >
              <Ionicons
                name="earth"
                size={18}
                color={mapType === 'hybrid' ? '#FFFFFF' : '#0F172A'}
              />
            </TouchableOpacity>
          </View>
        </div>

        {/* Attribution Pill */}
        <div
          ref={stopOverlayPropagation}
          style={{
            position: 'absolute',
            bottom: 62,
            right: 16,
            zIndex: 450,
          }}
        >
          <View style={styles.attributionPill}>
            <a
              href={
                mapType === 'hybrid'
                  ? 'https://www.esri.com/en-us/legal/overview'
                  : 'https://www.openstreetmap.org/copyright'
              }
              target="_blank"
              rel="noopener noreferrer"
              style={{
                color: '#475569',
                fontSize: 10,
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              {mapType === 'hybrid'
                ? 'Imagery © Esri, Maxar, Earthstar Geographics'
                : '© OpenStreetMap contributors'}
            </a>
          </View>
        </div>

        {/* Bottom Summary Strip */}
        <div
          ref={stopOverlayPropagation}
          style={{
            position: 'absolute',
            bottom: 12,
            left: 16,
            right: 16,
            zIndex: 450,
          }}
        >
          <View style={styles.mapInfoStrip}>
            <View style={styles.stripLeft}>
              <Ionicons name="radio" size={14} color="#059669" />
              <Text style={styles.stripText}>
                {validAircraft.length} Aircraft Plotted • {DEFAULT_MAP_AIRPORTS.length} Hubs
              </Text>
            </View>
            <Text style={styles.stripModeText}>
              {isLive ? 'LIVE ADS-B' : 'SIMULATED DEMO'}
            </Text>
          </View>
        </div>
      </div>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#E9EEF4',
  },
  controlsOverlay: {
    gap: 8,
  },
  controlBtn: {
    backgroundColor: '#FFFFFF',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 3,
  },
  controlBtnActive: {
    borderColor: '#0284C7',
    backgroundColor: '#0284C7',
  },
  tileErrorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 251, 235, 0.96)',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  tileErrorText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '600',
  },
  attributionPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  mapInfoStrip: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 4,
  },
  stripLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stripText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  stripModeText: {
    color: '#0284C7',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});
