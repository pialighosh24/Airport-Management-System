import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import { AircraftTelemetry } from '@/types';
import {
  formatAltitudeLabel,
  formatSpeedLabel,
  getAircraftKey,
  getAltitudeCategory,
  getAltitudeColor,
  getDisplayCallsign,
  getHeadingTrailStart,
  hasValidCoordinates,
  isSameAircraft,
} from './liveMapHelpers';

export interface LeafletAirportMarker {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
}

export interface LeafletWebViewMapRef {
  zoomIn: () => void;
  zoomOut: () => void;
  fitBounds: (
    bounds: [[number, number], [number, number]],
    padding?: number,
    maxZoom?: number
  ) => void;
  setView: (latitude: number, longitude: number, zoom?: number) => void;
  invalidateSize: () => void;
}

interface LeafletWebViewMapProps {
  markerVariant: 'live' | 'gis';
  aircraftList: AircraftTelemetry[];
  selectedAircraft: AircraftTelemetry | null;
  airports?: LeafletAirportMarker[];
  mapType?: 'standard' | 'hybrid';
  initialCenter: [number, number];
  initialZoom: number;
  initialBounds?: [[number, number], [number, number]];
  visible?: boolean;
  onSelectAircraft: (aircraft: AircraftTelemetry | null) => void;
  onOpenDetails?: (aircraft: AircraftTelemetry) => void;
  onTileErrorChange?: (hasError: boolean) => void;
  onInteractionChange?: (isInteracting: boolean) => void;
  getGisPinColor?: (aircraft: AircraftTelemetry) => string;
}

interface CompactAircraftItem {
  key: string;
  latitude: number;
  longitude: number;
  rotation: number;
  color: string;
  callsign: string;
  shortTag: string;
  icao: string;
  country: string;
  altitudeLabel: string;
  speedLabel: string;
  isSelected: boolean;
  trailStart: [number, number] | null;
}

interface WebViewSyncPayload {
  markerVariant: 'live' | 'gis';
  mapType: 'standard' | 'hybrid';
  aircraft: CompactAircraftItem[];
  airports: LeafletAirportMarker[];
}

const LOCALHOST_ORIGIN = 'https://localhost';

function buildLeafletHtml(config: {
  center: [number, number];
  zoom: number;
  bounds?: [[number, number], [number, number]];
  mapType: 'standard' | 'hybrid';
}): string {
  const initialCenterJson = JSON.stringify(config.center);
  const initialBoundsJson = JSON.stringify(config.bounds || null);
  const initialZoom = Number.isFinite(config.zoom) ? config.zoom : 5;
  const initialMapType = JSON.stringify(config.mapType);

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta
      name="viewport"
      content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
    />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <link
      id="leaflet-css"
      rel="stylesheet"
      href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
      onerror="this.onerror=null;this.href='https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';"
    />
    <style>
      html, body, #map {
        width: 100%;
        height: 100%;
        margin: 0;
        padding: 0;
        background: #e9eef4;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        -webkit-user-select: none;
        user-select: none;
      }
      .aeronexus-standard-tiles .leaflet-tile-pane {
        filter: grayscale(42%) brightness(1.04) contrast(0.94);
      }
      .aeronexus-aircraft-marker,
      .aeronexus-gis-marker,
      .aeronexus-airport-marker {
        background: transparent !important;
        border: none !important;
      }
      .aeronexus-gis-pin-wrap {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        transform-origin: center center;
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
        max-width: 72px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .aeronexus-airport-badge {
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
      }
      .leaflet-popup-content-wrapper {
        border-radius: 10px;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18);
      }
      .leaflet-popup-content {
        margin: 10px 12px;
      }
      .aeronexus-popup-card {
        min-width: 168px;
      }
      .aeronexus-popup-title {
        color: #0f172a;
        font-weight: 800;
        font-size: 14px;
      }
      .aeronexus-popup-sub {
        color: #64748b;
        font-size: 11px;
        margin-top: 2px;
        font-weight: 500;
      }
      .aeronexus-popup-metrics {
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
      .aeronexus-popup-btn {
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
    </style>
  </head>
  <body>
    <div id="map"></div>
    <script>
      (function () {
        var map = null;
        var baseLayer = null;
        var labelsLayer = null;
        var trailLayer = null;
        var airportsLayer = null;
        var markersLayer = null;
        var currentMapType = ${initialMapType};
        var renderedAirportsSig = '';
        var activeGisPopupKey = null;
        var pendingState = null;

        function postRN(message) {
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify(message));
          }
        }

        function escapeHtml(value) {
          return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }

        function buildLiveAircraftHtml(color, rotationDeg, isSelected) {
          var svgSize = isSelected ? 22 : 20;
          var ringStyle = isSelected
            ? 'width:34px;height:34px;border-radius:9999px;border:2px solid #F59E0B;background:rgba(245,158,11,0.16);box-shadow:0 0 0 4px rgba(245,158,11,0.14);display:flex;align-items:center;justify-content:center;'
            : 'width:26px;height:26px;display:flex;align-items:center;justify-content:center;';
          return '<div style="' + ringStyle + '">' +
            '<svg width="' + svgSize + '" height="' + svgSize + '" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(' + rotationDeg + 'deg);display:block;filter:drop-shadow(0 1px 1.5px rgba(15,23,42,0.28));">' +
            '<path d="M12 2L13.7 8.4L20.5 13V15L13.7 12.6L13.4 18.2L16.2 20.3V21.8L12 20.6L7.8 21.8V20.3L10.6 18.2L10.3 12.6L3.5 15V13L10.3 8.4L12 2Z" fill="' + escapeHtml(color) + '" stroke="#FFFFFF" stroke-width="0.9" stroke-linejoin="round" />' +
            '</svg></div>';
        }

        function buildGisAircraftHtml(item) {
          var selectedCls = item.isSelected ? ' aeronexus-gis-pin-selected' : '';
          return '<div class="aeronexus-gis-pin-wrap' + selectedCls + '">' +
            '<div class="aeronexus-gis-circle" style="background:' + escapeHtml(item.color) + ';">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(' + item.rotation + 'deg);display:block;">' +
            '<path d="M12 2L13.7 8.4L20.5 13V15L13.7 12.6L13.4 18.2L16.2 20.3V21.8L12 20.6L7.8 21.8V20.3L10.6 18.2L10.3 12.6L3.5 15V13L10.3 8.4L12 2Z" fill="#FFFFFF" />' +
            '</svg></div>' +
            '<div class="aeronexus-gis-tag">' + escapeHtml(item.shortTag) + '</div>' +
            '</div>';
        }

        function buildAirportBadgeHtml(iata) {
          return '<div class="aeronexus-airport-badge">' +
            '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M3 21H21M5 21V7L13 3V21M19 21V11L13 7M9 9V11M9 13V15M9 17V19" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
            '</svg><span>' + escapeHtml(iata) + '</span></div>';
        }

        function applyTileLayer(nextType) {
          if (!map) return;
          if (baseLayer) {
            map.removeLayer(baseLayer);
            baseLayer = null;
          }
          if (labelsLayer) {
            map.removeLayer(labelsLayer);
            labelsLayer = null;
          }

          var rootEl = document.getElementById('map');
          if (nextType === 'hybrid') {
            if (rootEl) rootEl.classList.remove('aeronexus-standard-tiles');
            baseLayer = L.tileLayer(
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
              { maxZoom: 18, minZoom: 2 }
            );
            labelsLayer = L.tileLayer(
              'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
              { maxZoom: 18, minZoom: 2 }
            );
            baseLayer.on('tileerror', function () {
              postRN({ type: 'tileError', value: true });
            });
            baseLayer.on('tileload', function () {
              postRN({ type: 'tileError', value: false });
            });
            baseLayer.addTo(map);
            labelsLayer.addTo(map);
          } else {
            if (rootEl) rootEl.classList.add('aeronexus-standard-tiles');
            baseLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
              maxZoom: 18,
              minZoom: 2,
              referrerPolicy: 'strict-origin-when-cross-origin'
            });
            baseLayer.on('tileerror', function () {
              postRN({ type: 'tileError', value: true });
            });
            baseLayer.on('tileload', function () {
              postRN({ type: 'tileError', value: false });
            });
            baseLayer.addTo(map);
          }
          currentMapType = nextType;
        }

        window.__openAircraftDetails = function (key) {
          postRN({ type: 'openDetails', key: key });
        };

        window.__aeronexusSync = function (state) {
          if (!map) {
            pendingState = state;
            return;
          }
          if (!state) return;

          if (state.mapType && state.mapType !== currentMapType) {
            applyTileLayer(state.mapType);
          }

          var airports = Array.isArray(state.airports) ? state.airports : [];
          var airportsSig = airports.map(function (a) { return a.iata; }).join(',');
          if (airportsSig !== renderedAirportsSig) {
            airportsLayer.clearLayers();
            airports.forEach(function (apt) {
              var icon = L.divIcon({
                className: 'aeronexus-airport-marker',
                html: buildAirportBadgeHtml(apt.iata),
                iconSize: [52, 24],
                iconAnchor: [26, 12]
              });
              var m = L.marker([apt.latitude, apt.longitude], { icon: icon, zIndexOffset: -50 });
              m.bindPopup(
                '<div class="aeronexus-popup-card">' +
                  '<div class="aeronexus-popup-title">' + escapeHtml(apt.iata) + ' — ' + escapeHtml(apt.name) + '</div>' +
                  '<div class="aeronexus-popup-sub">' + escapeHtml(apt.city) + ', ' + escapeHtml(apt.country) + ' (' + escapeHtml(apt.icao) + ')</div>' +
                '</div>'
              );
              m.addTo(airportsLayer);
            });
            renderedAirportsSig = airportsSig;
          }

          markersLayer.clearLayers();
          trailLayer.clearLayers();

          var aircraft = Array.isArray(state.aircraft) ? state.aircraft : [];
          var selectedInList = false;

          aircraft.forEach(function (item) {
            if (item.isSelected) {
              selectedInList = true;
            }
            if (state.markerVariant === 'gis') {
              var gisIcon = L.divIcon({
                className: 'aeronexus-gis-marker',
                html: buildGisAircraftHtml(item),
                iconSize: [74, 46],
                iconAnchor: [37, 13]
              });
              var gisMarker = L.marker([item.latitude, item.longitude], {
                icon: gisIcon,
                zIndexOffset: item.isSelected ? 1000 : 0
              });
              var popupHtml =
                '<div class="aeronexus-popup-card">' +
                  '<div class="aeronexus-popup-title">' + escapeHtml(item.callsign) + '</div>' +
                  '<div class="aeronexus-popup-sub">ICAO24: ' + escapeHtml(item.icao) + ' • ' + escapeHtml(item.country) + '</div>' +
                  '<div class="aeronexus-popup-metrics">' +
                    '<span>Alt: ' + escapeHtml(item.altitudeLabel) + '</span>' +
                    '<span>Speed: ' + escapeHtml(item.speedLabel) + '</span>' +
                  '</div>' +
                  '<button type="button" class="aeronexus-popup-btn" data-aircraft-key="' + escapeHtml(item.key) + '">Tap for Full Telemetry Sheet →</button>' +
                '</div>';
              gisMarker.bindPopup(popupHtml, { autoPan: true });
              gisMarker.on('click', function (ev) {
                L.DomEvent.stopPropagation(ev);
                activeGisPopupKey = item.key;
                postRN({ type: 'selectAircraft', key: item.key });
              });
              gisMarker.on('popupclose', function () {
                if (activeGisPopupKey === item.key) {
                  activeGisPopupKey = null;
                }
              });
              gisMarker.addTo(markersLayer);
              if (activeGisPopupKey === item.key) {
                gisMarker.openPopup();
              }
            } else {
              var iconSize = item.isSelected ? 34 : 26;
              var liveIcon = L.divIcon({
                className: 'aeronexus-aircraft-marker',
                html: buildLiveAircraftHtml(item.color, item.rotation, item.isSelected),
                iconSize: [iconSize, iconSize],
                iconAnchor: [iconSize / 2, iconSize / 2]
              });
              var liveMarker = L.marker([item.latitude, item.longitude], {
                icon: liveIcon,
                zIndexOffset: item.isSelected ? 1000 : 0
              });
              liveMarker.on('click', function (ev) {
                L.DomEvent.stopPropagation(ev);
                postRN({ type: 'selectAircraft', key: item.key });
              });
              liveMarker.addTo(markersLayer);

              if (item.isSelected && Array.isArray(item.trailStart)) {
                L.polyline([item.trailStart, [item.latitude, item.longitude]], {
                  color: '#F59E0B',
                  weight: 2,
                  dashArray: '5, 5',
                  opacity: 0.85,
                  interactive: false
                }).addTo(trailLayer);
              }
            }
          });

          if (!selectedInList) {
            activeGisPopupKey = null;
          }
        };

        window.__aeronexusCommand = function (cmd) {
          if (!map || !cmd) return;
          if (cmd.type === 'zoomIn') {
            map.zoomIn();
          } else if (cmd.type === 'zoomOut') {
            map.zoomOut();
          } else if (cmd.type === 'fitBounds' && Array.isArray(cmd.bounds)) {
            var pad = typeof cmd.padding === 'number' ? cmd.padding : 18;
            var opts = { padding: [pad, pad], animate: true };
            if (typeof cmd.maxZoom === 'number') {
              opts.maxZoom = cmd.maxZoom;
            }
            map.fitBounds(cmd.bounds, opts);
          } else if (cmd.type === 'setView' && typeof cmd.latitude === 'number' && typeof cmd.longitude === 'number') {
            map.invalidateSize();
            var targetZoom = typeof cmd.zoom === 'number' ? cmd.zoom : map.getZoom();
            map.setView([cmd.latitude, cmd.longitude], targetZoom, { animate: true });
          } else if (cmd.type === 'invalidateSize') {
            map.invalidateSize();
          }
        };

        function bootMap() {
          if (typeof L === 'undefined') {
            postRN({ type: 'tileError', value: true });
            return;
          }

          var initialCenter = ${initialCenterJson};
          var initialBounds = ${initialBoundsJson};

          map = L.map('map', {
            center: initialCenter,
            zoom: ${initialZoom},
            minZoom: 2,
            maxZoom: 18,
            zoomControl: false,
            attributionControl: false
          });

          applyTileLayer(currentMapType);
          airportsLayer = L.layerGroup().addTo(map);
          trailLayer = L.layerGroup().addTo(map);
          markersLayer = L.layerGroup().addTo(map);

          if (initialBounds) {
            map.fitBounds(initialBounds, { padding: [18, 18], animate: false });
          }

          map.on('click', function () {
            activeGisPopupKey = null;
            postRN({ type: 'selectAircraft', key: null });
          });

          var mapEl = document.getElementById('map');
          if (mapEl) {
            mapEl.addEventListener('click', function (ev) {
              var target = ev.target && ev.target.closest ? ev.target.closest('.aeronexus-popup-btn') : null;
              if (target) {
                var key = target.getAttribute('data-aircraft-key');
                if (key) {
                  window.__openAircraftDetails(key);
                }
              }
            });
            mapEl.addEventListener('touchstart', function () {
              postRN({ type: 'interaction', active: true });
            }, { passive: true });
            mapEl.addEventListener('touchend', function () {
              postRN({ type: 'interaction', active: false });
            }, { passive: true });
            mapEl.addEventListener('touchcancel', function () {
              postRN({ type: 'interaction', active: false });
            }, { passive: true });
          }

          if (pendingState) {
            window.__aeronexusSync(pendingState);
            pendingState = null;
          }
          postRN({ type: 'mapReady' });
        }

        function loadLeafletAndBoot() {
          var script = document.createElement('script');
          script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
          script.onload = bootMap;
          script.onerror = function () {
            var fallback = document.createElement('script');
            fallback.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
            fallback.onload = bootMap;
            fallback.onerror = function () {
              postRN({ type: 'tileError', value: true });
            };
            document.head.appendChild(fallback);
          };
          document.head.appendChild(script);
        }

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', loadLeafletAndBoot);
        } else {
          loadLeafletAndBoot();
        }
      })();
    </script>
  </body>
</html>`;
}

export const LeafletWebViewMap = forwardRef<LeafletWebViewMapRef, LeafletWebViewMapProps>(
  function LeafletWebViewMap(
    {
      markerVariant,
      aircraftList,
      selectedAircraft,
      airports = [],
      mapType = 'standard',
      initialCenter,
      initialZoom,
      initialBounds,
      visible = true,
      onSelectAircraft,
      onOpenDetails,
      onTileErrorChange,
      onInteractionChange,
      getGisPinColor,
    },
    ref
  ) {
    const webViewRef = useRef<WebView | null>(null);
    const isMapReadyRef = useRef(false);

    // Freeze initial camera props in state so the WebView never reloads on prop updates.
    const [initialConfig] = useState(() => ({
      center: initialCenter,
      zoom: initialZoom,
      bounds: initialBounds,
      mapType,
    }));

    const html = useMemo(() => buildLeafletHtml(initialConfig), [initialConfig]);
    const source = useMemo(() => ({ html, baseUrl: LOCALHOST_ORIGIN }), [html]);

    const { compactAircraft, lookupMap } = useMemo(() => {
      const nextLookup = new Map<string, AircraftTelemetry>();
      const items: CompactAircraftItem[] = [];

      aircraftList.forEach((aircraft) => {
        if (!hasValidCoordinates(aircraft)) return;
        const key = getAircraftKey(aircraft);
        nextLookup.set(key, aircraft);

        const isSelected = isSameAircraft(aircraft, selectedAircraft);
        const rotation =
          aircraft.headingDegrees !== null && Number.isFinite(aircraft.headingDegrees)
            ? Math.round(aircraft.headingDegrees)
            : 0;
        const color =
          markerVariant === 'gis' && getGisPinColor
            ? getGisPinColor(aircraft)
            : getAltitudeColor(getAltitudeCategory(aircraft));

        const trailStart =
          markerVariant === 'live' &&
          isSelected &&
          aircraft.headingDegrees !== null &&
          Number.isFinite(aircraft.headingDegrees)
            ? getHeadingTrailStart(
                aircraft.latitude,
                aircraft.longitude,
                aircraft.headingDegrees
              )
            : null;

        items.push({
          key,
          latitude: aircraft.latitude,
          longitude: aircraft.longitude,
          rotation,
          color,
          callsign: getDisplayCallsign(aircraft),
          shortTag: aircraft.callsign || aircraft.flightNumber || 'FLT',
          icao: aircraft.icao24 ? aircraft.icao24.toUpperCase() : 'UNKNOWN',
          country: aircraft.countryOfRegistration || 'Unknown',
          altitudeLabel:
            aircraft.altitudeFeet !== null && Number.isFinite(aircraft.altitudeFeet)
              ? `${Math.round(aircraft.altitudeFeet).toLocaleString()} ft`
              : formatAltitudeLabel(aircraft),
          speedLabel:
            aircraft.groundSpeedKnots !== null && Number.isFinite(aircraft.groundSpeedKnots)
              ? `${Math.round(aircraft.groundSpeedKnots)} kts`
              : formatSpeedLabel(aircraft),
          isSelected,
          trailStart,
        });
      });

      return { compactAircraft: items, lookupMap: nextLookup };
    }, [aircraftList, selectedAircraft, markerVariant, getGisPinColor]);

    const syncPayload: WebViewSyncPayload = useMemo(
      () => ({
        markerVariant,
        mapType,
        aircraft: compactAircraft,
        airports,
      }),
      [markerVariant, mapType, compactAircraft, airports]
    );

    const lookupRef = useRef(lookupMap);
    const latestSyncRef = useRef(syncPayload);
    const onSelectRef = useRef(onSelectAircraft);
    const onOpenDetailsRef = useRef(onOpenDetails);
    const onTileErrorRef = useRef(onTileErrorChange);
    const onInteractionRef = useRef(onInteractionChange);

    useEffect(() => {
      lookupRef.current = lookupMap;
    }, [lookupMap]);

    useEffect(() => {
      onSelectRef.current = onSelectAircraft;
    }, [onSelectAircraft]);

    useEffect(() => {
      onOpenDetailsRef.current = onOpenDetails;
    }, [onOpenDetails]);

    useEffect(() => {
      onTileErrorRef.current = onTileErrorChange;
    }, [onTileErrorChange]);

    useEffect(() => {
      onInteractionRef.current = onInteractionChange;
    }, [onInteractionChange]);

    const injectSync = useCallback((payload: WebViewSyncPayload) => {
      if (!webViewRef.current || !isMapReadyRef.current) return;
      webViewRef.current.injectJavaScript(
        `window.__aeronexusSync && window.__aeronexusSync(${JSON.stringify(payload)}); true;`
      );
    }, []);

    const injectCommand = useCallback((command: Record<string, unknown>) => {
      if (!webViewRef.current || !isMapReadyRef.current) return;
      webViewRef.current.injectJavaScript(
        `window.__aeronexusCommand && window.__aeronexusCommand(${JSON.stringify(command)}); true;`
      );
    }, []);

    useEffect(() => {
      latestSyncRef.current = syncPayload;
      injectSync(syncPayload);
    }, [syncPayload, injectSync]);

    useEffect(() => {
      if (visible && isMapReadyRef.current) {
        const timer = setTimeout(() => {
          injectCommand({ type: 'invalidateSize' });
        }, 40);
        return () => clearTimeout(timer);
      }
    }, [visible, injectCommand]);

    useImperativeHandle(
      ref,
      () => ({
        zoomIn: () => injectCommand({ type: 'zoomIn' }),
        zoomOut: () => injectCommand({ type: 'zoomOut' }),
        fitBounds: (bounds, padding = 18, maxZoom) =>
          injectCommand({ type: 'fitBounds', bounds, padding, maxZoom }),
        setView: (latitude, longitude, zoom) =>
          injectCommand({ type: 'setView', latitude, longitude, zoom }),
        invalidateSize: () => injectCommand({ type: 'invalidateSize' }),
      }),
      [injectCommand]
    );

    const handleMessage = useCallback(
      (event: WebViewMessageEvent) => {
        try {
          const parsed = JSON.parse(event.nativeEvent.data) as {
            type?: string;
            key?: string | null;
            value?: boolean;
            active?: boolean;
          };
          if (parsed.type === 'mapReady') {
            isMapReadyRef.current = true;
            injectSync(latestSyncRef.current);
          } else if (parsed.type === 'selectAircraft') {
            if (!parsed.key) {
              onSelectRef.current(null);
            } else {
              const found = lookupRef.current.get(parsed.key) || null;
              onSelectRef.current(found);
            }
          } else if (parsed.type === 'openDetails' && parsed.key) {
            const found = lookupRef.current.get(parsed.key);
            if (found && onOpenDetailsRef.current) {
              onOpenDetailsRef.current(found);
            }
          } else if (parsed.type === 'tileError') {
            onTileErrorRef.current?.(Boolean(parsed.value));
          } else if (parsed.type === 'interaction') {
            onInteractionRef.current?.(Boolean(parsed.active));
          }
        } catch {
          // Ignore malformed WebView messages safely.
        }
      },
      [injectSync]
    );

    const handleShouldStartLoad = useCallback((request: { url: string }) => {
      const url = request.url || '';
      if (url === 'about:blank' || url.startsWith(LOCALHOST_ORIGIN)) {
        return true;
      }
      if (url.startsWith('http://') || url.startsWith('https://')) {
        Linking.openURL(url).catch(() => {});
      }
      return false;
    }, []);

    return (
      <View
        style={styles.container}
        onTouchEnd={() => onInteractionRef.current?.(false)}
        onTouchCancel={() => onInteractionRef.current?.(false)}
      >
        <WebView
          ref={webViewRef}
          source={source}
          style={styles.webview}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="compatibility"
          nestedScrollEnabled
          cacheEnabled
          overScrollMode="never"
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          onMessage={handleMessage}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
        />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#E9EEF4',
  },
  webview: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#E9EEF4',
  },
});
