import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftTelemetry } from '@/types';
import {
  ALTITUDE_FILTER_OPTIONS,
  ALTITUDE_LEGEND_ITEMS,
  AltitudeFilterOption,
  LiveAircraftMapViewProps,
  filterAircraftList,
  formatAltitudeLabel,
  formatCoordinatesLabel,
  formatHeadingLabel,
  formatSpeedLabel,
  getAirspaceViewConfig,
  getAltitudeCategory,
  getAltitudeColor,
  getAircraftKey,
  getDisplayCallsign,
  getHeadingTrailStart,
  getOriginCountryLabel,
  getRoutePairLabel,
  hasValidCoordinates,
  isAircraftLive,
  isAircraftOnGround,
  isSameAircraft,
} from './liveMapHelpers';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const SCOPED_CSS_ID = 'aeronexus-live-map-styles';

function ensureScopedMapStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(SCOPED_CSS_ID)) return;

  const style = document.createElement('style');
  style.id = SCOPED_CSS_ID;
  style.textContent = `
    .aeronexus-leaflet-root .leaflet-tile-pane {
      filter: grayscale(42%) brightness(1.04) contrast(0.94);
    }
    .aeronexus-leaflet-root .leaflet-container {
      background: #e9eef4;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .aeronexus-aircraft-marker {
      background: transparent !important;
      border: none !important;
    }
    .aeronexus-aircraft-tooltip {
      background: rgba(15, 23, 42, 0.92);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 6px;
      padding: 3px 7px;
      font-size: 11px;
      font-weight: 600;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.2);
    }
    .aeronexus-aircraft-tooltip::before {
      display: none;
    }
  `;
  document.head.appendChild(style);
}

function buildAircraftIconHtml(color: string, rotationDeg: number, isSelected: boolean): string {
  const svgSize = isSelected ? 22 : 20;
  const ringStyle = isSelected
    ? 'width:34px;height:34px;border-radius:9999px;border:2px solid #F59E0B;background:rgba(245,158,11,0.16);box-shadow:0 0 0 4px rgba(245,158,11,0.14);display:flex;align-items:center;justify-content:center;'
    : 'width:26px;height:26px;display:flex;align-items:center;justify-content:center;';

  return `<div style="${ringStyle}cursor:pointer;">
    <svg width="${svgSize}" height="${svgSize}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(${rotationDeg}deg);display:block;filter:drop-shadow(0 1px 1.5px rgba(15,23,42,0.28));">
      <path d="M12 2L13.7 8.4L20.5 13V15L13.7 12.6L13.4 18.2L16.2 20.3V21.8L12 20.6L7.8 21.8V20.3L10.6 18.2L10.3 12.6L3.5 15V13L10.3 8.4L12 2Z" fill="${color}" stroke="#FFFFFF" stroke-width="0.9" stroke-linejoin="round" />
    </svg>
  </div>`;
}

function getSimulatedFlightStage(
  status: AircraftTelemetry['status']
): { label: string; percent: number } | null {
  switch (status) {
    case 'scheduled':
      return { label: 'Scheduled', percent: 12 };
    case 'boarding':
      return { label: 'Boarding', percent: 22 };
    case 'departed':
      return { label: 'Departed', percent: 35 };
    case 'en_route':
      return { label: 'En route', percent: 62 };
    case 'approaching':
      return { label: 'Approaching', percent: 86 };
    case 'landed':
      return { label: 'Landed', percent: 100 };
    case 'delayed':
      return { label: 'Delayed', percent: 40 };
    case 'diverted':
      return { label: 'Diverted', percent: 75 };
    case 'cancelled':
      return { label: 'Cancelled', percent: 0 };
    default:
      return null;
  }
}

/**
 * Web geographical live aircraft tracking map backed by Leaflet and OpenStreetMap tiles.
 */
export function LiveAircraftMapView({
  aircraftList,
  selectedAircraft,
  onSelectAircraft,
  onOpenDetails,
  airspacePreset,
  isLive,
  isRefreshing = false,
  liveWarning = null,
  liveFromCache = false,
  airspaceLabel = null,
}: LiveAircraftMapViewProps) {
  const { width, height } = useWindowDimensions();
  const isCompact = width < 760;

  const mapHeight = isCompact
    ? Math.max(460, Math.min(620, Math.round(height * 0.64)))
    : Math.max(540, Math.min(760, Math.round(height - 220)));
  const listBodyMaxHeight = Math.max(340, mapHeight - 135);

  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [callsignQuery, setCallsignQuery] = useState('');
  const [altitudeFilter, setAltitudeFilter] = useState<AltitudeFilterOption>('all');
  const [airborneOnly, setAirborneOnly] = useState(false);
  const [tileLoadError, setTileLoadError] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const trailLayerRef = useRef<L.LayerGroup | null>(null);
  const initialPresetRef = useRef(airspacePreset);
  const onSelectRef = useRef(onSelectAircraft);

  useEffect(() => {
    onSelectRef.current = onSelectAircraft;
  }, [onSelectAircraft]);

  const viewConfig = useMemo(() => getAirspaceViewConfig(airspacePreset), [airspacePreset]);

  const filteredAircraft = useMemo(
    () =>
      filterAircraftList(aircraftList, {
        callsignQuery,
        altitudeFilter,
        airborneOnly,
      }),
    [aircraftList, callsignQuery, altitudeFilter, airborneOnly]
  );

  const validMapAircraft = useMemo(
    () => filteredAircraft.filter(hasValidCoordinates),
    [filteredAircraft]
  );

  const missingCoordsCount = filteredAircraft.length - validMapAircraft.length;

  const hasActiveFilters =
    callsignQuery.trim().length > 0 || altitudeFilter !== 'all' || airborneOnly;

  const handleResetFilters = () => {
    setCallsignQuery('');
    setAltitudeFilter('all');
    setAirborneOnly(false);
  };

  // Prevent clicks/scrolls inside floating map overlays from panning or zooming Leaflet
  const stopOverlayPropagation = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      L.DomEvent.disableClickPropagation(node);
      L.DomEvent.disableScrollPropagation(node);
    }
  }, []);

  // Initialize Leaflet map instance once on mount
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    ensureScopedMapStyles();

    const initialView = getAirspaceViewConfig(initialPresetRef.current);
    const map = L.map(container, {
      center: initialView.center,
      zoom: initialView.zoom,
      minZoom: 2,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
    });

    const tileLayer = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 18,
      minZoom: 2,
    });

    tileLayer.on('tileerror', () => {
      setTileLoadError(true);
    });
    tileLayer.on('tileload', () => {
      setTileLoadError(false);
    });
    tileLayer.addTo(map);

    const trailLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);

    map.on('click', () => {
      onSelectRef.current(null);
    });

    mapInstanceRef.current = map;
    trailLayerRef.current = trailLayer;
    markersLayerRef.current = markersLayer;

    map.fitBounds(initialView.bounds, { padding: [18, 18], animate: false });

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
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
      trailLayerRef.current = null;
    };
  }, []);

  // Recenter map smoothly when airspace preset changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.fitBounds(viewConfig.bounds, { padding: [18, 18], animate: true });
  }, [viewConfig]);

  // Invalidate Leaflet layout when toggling back from List to Map
  useEffect(() => {
    if (viewMode === 'map' && mapInstanceRef.current) {
      const id = requestAnimationFrame(() => {
        mapInstanceRef.current?.invalidateSize();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [viewMode]);

  // Sync aircraft markers and selected aircraft reticle/trail
  useEffect(() => {
    const markersLayer = markersLayerRef.current;
    const trailLayer = trailLayerRef.current;
    if (!markersLayer || !trailLayer) return;

    markersLayer.clearLayers();
    trailLayer.clearLayers();

    validMapAircraft.forEach((aircraft) => {
      const isSelected = isSameAircraft(aircraft, selectedAircraft);
      const color = getAltitudeColor(getAltitudeCategory(aircraft));
      const rotation =
        aircraft.headingDegrees !== null && Number.isFinite(aircraft.headingDegrees)
          ? Math.round(aircraft.headingDegrees)
          : 0;
      const callsign = getDisplayCallsign(aircraft);

      const iconSize = isSelected ? 34 : 26;
      const icon = L.divIcon({
        className: 'aeronexus-aircraft-marker',
        html: buildAircraftIconHtml(color, rotation, isSelected),
        iconSize: [iconSize, iconSize],
        iconAnchor: [iconSize / 2, iconSize / 2],
      });

      const marker = L.marker([aircraft.latitude, aircraft.longitude], {
        icon,
        zIndexOffset: isSelected ? 1000 : 0,
        title: callsign,
      });

      const tooltipEl = document.createElement('span');
      tooltipEl.textContent = `${callsign} • ${formatAltitudeLabel(aircraft)}`;
      marker.bindTooltip(tooltipEl, {
        direction: 'top',
        offset: [0, -10],
        className: 'aeronexus-aircraft-tooltip',
      });

      marker.on('click', (event) => {
        L.DomEvent.stopPropagation(event);
        onSelectRef.current(aircraft);
      });

      marker.addTo(markersLayer);

      if (
        isSelected &&
        aircraft.headingDegrees !== null &&
        Number.isFinite(aircraft.headingDegrees)
      ) {
        const trailStart = getHeadingTrailStart(
          aircraft.latitude,
          aircraft.longitude,
          aircraft.headingDegrees
        );
        L.polyline([trailStart, [aircraft.latitude, aircraft.longitude]], {
          color: '#F59E0B',
          weight: 2,
          dashArray: '5, 5',
          opacity: 0.85,
          interactive: false,
        }).addTo(trailLayer);
      }
    });
  }, [validMapAircraft, selectedAircraft]);

  const handleZoomIn = () => {
    mapInstanceRef.current?.zoomIn();
  };

  const handleZoomOut = () => {
    mapInstanceRef.current?.zoomOut();
  };

  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (!isLive && validMapAircraft.length > 0) {
      const anyInIndia = validMapAircraft.some(
        (ac) => ac.latitude >= 5 && ac.latitude <= 38 && ac.longitude >= 58 && ac.longitude <= 100
      );
      if (!anyInIndia) {
        const bounds = L.latLngBounds(
          validMapAircraft.map((ac) => [ac.latitude, ac.longitude] as [number, number])
        );
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 6, animate: true });
        return;
      }
    }
    map.fitBounds(viewConfig.bounds, { padding: [18, 18], animate: true });
  };

  const handleSelectFromList = (aircraft: AircraftTelemetry) => {
    onSelectAircraft(aircraft);
    setViewMode('map');
    if (hasValidCoordinates(aircraft) && mapInstanceRef.current) {
      const targetZoom = Math.max(mapInstanceRef.current.getZoom(), 6);
      mapInstanceRef.current.setView([aircraft.latitude, aircraft.longitude], targetZoom, {
        animate: true,
      });
    }
  };

  const activeInfoRoute = selectedAircraft ? getRoutePairLabel(selectedAircraft, ' to ') : null;
  const activeSelectedLive = selectedAircraft ? isAircraftLive(selectedAircraft) : false;
  const simulatedStage =
    selectedAircraft && !activeSelectedLive
      ? getSimulatedFlightStage(selectedAircraft.status)
      : null;

  const isCompactCollapsedMapFilter = viewMode === 'map' && isCompact && !filtersExpanded;
  const countSummary = `${
    viewMode === 'map' ? validMapAircraft.length : filteredAircraft.length
  } aircraft in view, ${isLive ? 'live OpenSky' : 'simulated'}${
    viewMode === 'map' && missingCoordsCount > 0
      ? ` (${missingCoordsCount} without coords hidden)`
      : ''
  }${isRefreshing ? ' • updating...' : ''}`;

  const filterPanelNode = isCompactCollapsedMapFilter ? (
    <TouchableOpacity
      style={styles.filterCollapsedPill}
      onPress={() => setFiltersExpanded(true)}
      accessibilityRole="button"
      accessibilityLabel="Expand aircraft filters"
    >
      <View style={styles.filterCollapsedLeft}>
        <Ionicons name="options-outline" size={14} color="#0F172A" />
        <Text style={styles.filterCollapsedTitle}>Filters</Text>
        {hasActiveFilters && <View style={styles.filterActiveDot} />}
      </View>
      <Text style={styles.filterCollapsedCount} numberOfLines={1}>
        {validMapAircraft.length} in view • {isLive ? 'Live' : 'Demo'}
      </Text>
      <Ionicons name="chevron-down" size={15} color="#475569" />
    </TouchableOpacity>
  ) : (
    <View style={[styles.filterCard, viewMode === 'list' && styles.filterCardListMode]}>
      {viewMode === 'map' && isCompact && (
        <View style={styles.filterCompactHeader}>
          <Text style={styles.filterCompactTitle}>Search & Filters</Text>
          <TouchableOpacity
            style={styles.filterCollapseBtn}
            onPress={() => setFiltersExpanded(false)}
            accessibilityLabel="Collapse filters"
          >
            <Text style={styles.filterCollapseBtnText}>Hide</Text>
            <Ionicons name="chevron-up" size={13} color="#475569" />
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.filterInputsRow}>
        <View style={styles.filterCol}>
          <Text style={styles.filterLabel}>Callsign</Text>
          <View style={styles.searchInputWrap}>
            <TextInput
              style={styles.searchInput}
              value={callsignQuery}
              onChangeText={setCallsignQuery}
              placeholder="IGO, AIC101..."
              placeholderTextColor="#94A3B8"
              autoCapitalize="characters"
            />
            {callsignQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => setCallsignQuery('')}
                accessibilityLabel="Clear callsign search"
                style={styles.clearInputBtn}
              >
                <Ionicons name="close-circle" size={14} color="#94A3B8" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={styles.filterCol}>
          <Text style={styles.filterLabel}>Altitude</Text>
          <select
            aria-label="Filter by altitude"
            value={altitudeFilter}
            onChange={(e) => setAltitudeFilter(e.target.value as AltitudeFilterOption)}
            style={webSelectStyle}
          >
            {ALTITUDE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </View>
      </View>

      <View style={styles.filterBottomRow}>
        <TouchableOpacity
          style={styles.checkboxRow}
          onPress={() => setAirborneOnly((prev) => !prev)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: airborneOnly }}
        >
          <View style={[styles.checkboxBox, airborneOnly && styles.checkboxBoxChecked]}>
            {airborneOnly && <Ionicons name="checkmark" size={11} color="#FFFFFF" />}
          </View>
          <Text style={styles.checkboxLabel}>Airborne only</Text>
        </TouchableOpacity>

        {hasActiveFilters && (
          <TouchableOpacity onPress={handleResetFilters}>
            <Text style={styles.resetFiltersText}>Reset</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.filterCountText}>{countSummary}</Text>
    </View>
  );

  return (
    <View style={styles.wrapper}>
      {/* Editorial Header + Map/List Toggle */}
      <View style={[styles.headerRow, isCompact && styles.headerRowCompact]}>
        <View style={styles.headerTextCol}>
          <Text style={styles.eyebrowText}>Live map</Text>
          <Text style={[styles.pageTitle, isCompact && styles.pageTitleCompact]}>
            {viewConfig.title}
          </Text>
        </View>

        <View style={styles.viewToggleGroup}>
          <TouchableOpacity
            style={[styles.viewToggleBtn, viewMode === 'map' && styles.viewToggleBtnActive]}
            onPress={() => setViewMode('map')}
            accessibilityRole="button"
            accessibilityState={{ selected: viewMode === 'map' }}
          >
            <Ionicons
              name="map-outline"
              size={14}
              color={viewMode === 'map' ? '#FFFFFF' : '#475569'}
            />
            <Text
              style={[
                styles.viewToggleText,
                viewMode === 'map' && styles.viewToggleTextActive,
              ]}
            >
              Map
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.viewToggleBtn, viewMode === 'list' && styles.viewToggleBtnActive]}
            onPress={() => setViewMode('list')}
            accessibilityRole="button"
            accessibilityState={{ selected: viewMode === 'list' }}
          >
            <Ionicons
              name="list-outline"
              size={14}
              color={viewMode === 'list' ? '#FFFFFF' : '#475569'}
            />
            <Text
              style={[
                styles.viewToggleText,
                viewMode === 'list' && styles.viewToggleTextActive,
              ]}
            >
              List
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Main Map / List Card */}
      <View style={[styles.mainCard, isCompact && styles.mainCardCompact]}>
        {/* MAP VIEW (kept mounted to preserve zoom/pan state across Map <-> List toggles) */}
        <div
          className="aeronexus-leaflet-root"
          style={{
            position: 'relative',
            width: '100%',
            height: mapHeight,
            display: viewMode === 'map' ? 'block' : 'none',
          }}
        >
          <div
            ref={mapContainerRef}
            style={{ width: '100%', height: '100%', zIndex: 1 }}
            aria-label="Interactive OpenStreetMap aircraft map"
          />

          {/* Floating Filter Panel (Top-Left) */}
          <div
            ref={stopOverlayPropagation}
            style={{
              position: 'absolute',
              top: isCompact ? 10 : 14,
              left: isCompact ? 10 : 14,
              width: isCompact ? 'calc(100% - 20px)' : 326,
              maxWidth: isCompact ? 'calc(100% - 20px)' : 'calc(100% - 28px)',
              zIndex: 450,
            }}
          >
            {filterPanelNode}
          </div>

          {/* Empty / Tile-Error Subtle Map Overlays */}
          {tileLoadError && (
            <div
              ref={stopOverlayPropagation}
              style={{
                position: 'absolute',
                top: isCompact ? (filtersExpanded ? 178 : 56) : 14,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 450,
              }}
            >
              <View style={styles.tileErrorPill}>
                <Ionicons name="cloud-offline-outline" size={13} color="#B45309" />
                <Text style={styles.tileErrorText}>
                  Map tiles temporarily unavailable — aircraft coordinates still plotted
                </Text>
              </View>
            </div>
          )}

          {validMapAircraft.length === 0 && (
            <div
              ref={stopOverlayPropagation}
              style={{
                position: 'absolute',
                top: '56%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 440,
                maxWidth: '86%',
              }}
            >
              <View style={styles.emptyOverlayCard}>
                <Ionicons name="airplane-outline" size={22} color="#64748B" />
                <Text style={styles.emptyOverlayTitle}>
                  {hasActiveFilters
                    ? 'No aircraft match your current filters'
                    : 'No aircraft with valid coordinates'}
                </Text>
                <Text style={styles.emptyOverlaySub}>
                  {hasActiveFilters
                    ? 'Try clearing the callsign search or changing the altitude filter.'
                    : 'Aircraft missing latitude/longitude are excluded from the geographical map.'}
                </Text>
                {hasActiveFilters && (
                  <TouchableOpacity style={styles.clearFilterBtn} onPress={handleResetFilters}>
                    <Text style={styles.clearFilterBtnText}>Clear filters</Text>
                  </TouchableOpacity>
                )}
              </View>
            </div>
          )}

          {/* Selected Aircraft Information Panel (Right Side on Desktop, Bottom Sheet on Compact) */}
          {selectedAircraft && (
            <div
              ref={stopOverlayPropagation}
              style={
                isCompact
                  ? {
                      position: 'absolute',
                      left: 10,
                      right: 10,
                      bottom: 42,
                      zIndex: 500,
                      maxHeight: '54%',
                      overflowY: 'auto',
                    }
                  : {
                      position: 'absolute',
                      top: 14,
                      right: 14,
                      width: 292,
                      maxHeight: 'calc(100% - 62px)',
                      overflowY: 'auto',
                      zIndex: 500,
                    }
              }
            >
              <View style={styles.infoPanel}>
                <TouchableOpacity
                  style={styles.infoCloseBtn}
                  onPress={() => onSelectAircraft(null)}
                  accessibilityLabel="Close aircraft information"
                >
                  <Ionicons name="close" size={16} color="#475569" />
                </TouchableOpacity>

                <Text style={styles.infoEyebrow}>Callsign</Text>
                <Text style={styles.infoCallsign}>{getDisplayCallsign(selectedAircraft)}</Text>

                <View
                  style={[
                    styles.infoDataPill,
                    activeSelectedLive ? styles.infoDataPillLive : styles.infoDataPillDemo,
                  ]}
                >
                  <Text
                    style={[
                      styles.infoDataPillText,
                      activeSelectedLive
                        ? styles.infoDataPillTextLive
                        : styles.infoDataPillTextDemo,
                    ]}
                  >
                    {activeSelectedLive ? 'Live OpenSky' : 'Demo data'}
                  </Text>
                </View>

                <View style={styles.infoMetricsGrid}>
                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>Altitude</Text>
                    <Text style={styles.infoMetricValue}>
                      {formatAltitudeLabel(selectedAircraft)}
                    </Text>
                  </View>

                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>Ground speed</Text>
                    <Text style={styles.infoMetricValue}>
                      {formatSpeedLabel(selectedAircraft)}
                    </Text>
                  </View>

                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>Heading</Text>
                    <Text style={styles.infoMetricValue}>
                      {formatHeadingLabel(selectedAircraft)}
                    </Text>
                  </View>

                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>Position</Text>
                    <Text style={styles.infoMetricValue}>
                      {formatCoordinatesLabel(selectedAircraft)}
                    </Text>
                  </View>

                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>ICAO24</Text>
                    <Text style={styles.infoMetricValue}>
                      {selectedAircraft.icao24
                        ? selectedAircraft.icao24.toUpperCase()
                        : 'Unavailable'}
                    </Text>
                  </View>

                  <View style={styles.infoMetricCell}>
                    <Text style={styles.infoMetricLabel}>Origin country</Text>
                    <Text style={styles.infoMetricValue}>
                      {getOriginCountryLabel(selectedAircraft)}
                    </Text>
                  </View>
                </View>

                <View style={styles.infoDivider} />

                <Text style={styles.infoSectionTitle}>Flight identity</Text>
                <Text style={styles.infoIdentityMain}>
                  {activeInfoRoute
                    ? activeInfoRoute
                    : selectedAircraft.isLive
                      ? 'Route unavailable over ADS-B'
                      : `Flight ${selectedAircraft.flightNumber}`}
                </Text>

                {!activeSelectedLive && activeInfoRoute && simulatedStage && (
                  <View style={styles.infoStageWrap}>
                    <View style={styles.infoStageTrack}>
                      <View
                        style={[
                          styles.infoStageFill,
                          { width: `${simulatedStage.percent}%` },
                        ]}
                      />
                    </View>
                    <Text style={styles.infoStageLabel}>
                      {selectedAircraft.status === 'landed' ? '100%' : simulatedStage.label}
                    </Text>
                  </View>
                )}

                {selectedAircraft.airline?.name || selectedAircraft.aircraftModel ? (
                  <Text style={styles.infoIdentityMeta}>
                    {[selectedAircraft.airline?.name, selectedAircraft.aircraftModel]
                      .filter(Boolean)
                      .join(' • ')}
                  </Text>
                ) : null}

                <Text style={styles.infoIdentitySub}>
                  {activeSelectedLive
                    ? `${isAircraftOnGround(selectedAircraft) ? 'On ground' : 'Airborne'}${
                        selectedAircraft.squawkCode
                          ? ` • Squawk ${selectedAircraft.squawkCode}`
                          : ''
                      } • Observed ${selectedAircraft.freshness.ageSeconds}s ago`
                    : `${selectedAircraft.registration ? `Reg ${selectedAircraft.registration} • ` : ''}Simulated schedule record`}
                </Text>

                {onOpenDetails && (
                  <TouchableOpacity
                    style={styles.openDetailsBtn}
                    onPress={() => onOpenDetails(selectedAircraft)}
                  >
                    <Text style={styles.openDetailsLink}>Open flight details</Text>
                  </TouchableOpacity>
                )}
              </View>
            </div>
          )}

          {/* Altitude Legend (Bottom-Left; hidden on compact when info popup is open to avoid overlap) */}
          {(!isCompact || !selectedAircraft) && (
            <div
              ref={stopOverlayPropagation}
              style={{
                position: 'absolute',
                bottom: isCompact ? 10 : 14,
                left: isCompact ? 10 : 14,
                zIndex: 450,
                maxWidth: isCompact
                  ? 'calc(100% - 132px)'
                  : selectedAircraft
                    ? 'calc(100% - 376px)'
                    : '62%',
              }}
            >
              <View style={styles.legendCard}>
                <Text style={styles.legendTitle}>Altitude</Text>
                <View style={styles.legendItemsRow}>
                  {ALTITUDE_LEGEND_ITEMS.map((item) => (
                    <View key={item.key} style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: item.color }]} />
                      <Text style={styles.legendItemText}>{item.label}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </div>
          )}

          {/* Zoom Controls (kept clear of open infoPanel on desktop; hidden on compact when popup open) */}
          {(!isCompact || !selectedAircraft) && (
            <div
              ref={stopOverlayPropagation}
              style={{
                position: 'absolute',
                bottom: isCompact ? 42 : selectedAircraft ? 14 : 50,
                right: isCompact ? 10 : selectedAircraft ? 318 : 14,
                zIndex: 450,
              }}
            >
              <View style={styles.zoomControlStack}>
                <TouchableOpacity
                  style={styles.zoomBtn}
                  onPress={handleZoomIn}
                  accessibilityLabel="Zoom in"
                >
                  <Ionicons name="add" size={16} color="#0F172A" />
                </TouchableOpacity>
                <View style={styles.zoomDivider} />
                <TouchableOpacity
                  style={styles.zoomBtn}
                  onPress={handleZoomOut}
                  accessibilityLabel="Zoom out"
                >
                  <Ionicons name="remove" size={16} color="#0F172A" />
                </TouchableOpacity>
                <View style={styles.zoomDivider} />
                <TouchableOpacity
                  style={styles.zoomBtn}
                  onPress={handleRecenter}
                  accessibilityLabel="Recenter map view"
                >
                  <Ionicons name="locate-outline" size={14} color="#0F172A" />
                </TouchableOpacity>
              </View>
            </div>
          )}

          {/* OpenStreetMap Attribution (Always visible Bottom-Right) */}
          <div
            ref={stopOverlayPropagation}
            style={{
              position: 'absolute',
              bottom: isCompact ? 10 : 14,
              right: isCompact ? 10 : 14,
              zIndex: 450,
            }}
          >
            <View style={styles.attributionPill}>
              <Text style={styles.attributionText}>
                {isCompact ? 'Tiles • Data from ' : 'OpenStreetMap tiles • Data from '}
              </Text>
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  color: '#0F172A',
                  fontWeight: 600,
                  textDecoration: 'underline',
                }}
              >
                OpenStreetMap
              </a>
              <Ionicons
                name="information-circle"
                size={13}
                color="#0F172A"
                style={{ marginLeft: 4 }}
              />
            </View>
          </div>
        </div>

        {/* LIST VIEW */}
        {viewMode === 'list' && (
          <View style={[styles.listViewContainer, { minHeight: mapHeight }]}>
            <View style={styles.listTopBar}>{filterPanelNode}</View>

            <View style={styles.tableHeaderRow}>
              <Text style={[styles.tableHeaderCell, styles.colCallsign]}>Callsign</Text>
              <Text style={[styles.tableHeaderCell, styles.colRoute]}>
                {isLive ? 'Country / Origin' : 'Route'}
              </Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Altitude</Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Speed</Text>
              <Text style={[styles.tableHeaderCell, styles.colData]}>Data</Text>
            </View>

            <ScrollView
              style={[styles.tableBodyScroll, { maxHeight: listBodyMaxHeight }]}
              nestedScrollEnabled
            >
              {filteredAircraft.length === 0 ? (
                <View style={styles.listEmptyState}>
                  <Ionicons name="airplane-outline" size={28} color="#94A3B8" />
                  <Text style={styles.listEmptyTitle}>No aircraft match the current filter</Text>
                  {hasActiveFilters && (
                    <TouchableOpacity style={styles.clearFilterBtn} onPress={handleResetFilters}>
                      <Text style={styles.clearFilterBtnText}>Reset filters</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ) : (
                filteredAircraft.map((aircraft) => {
                  const key = getAircraftKey(aircraft);
                  const isSelected = isSameAircraft(aircraft, selectedAircraft);
                  const liveRecord = isAircraftLive(aircraft);
                  const routeLabel = getRoutePairLabel(aircraft, '–');
                  const secondaryCol = routeLabel
                    ? routeLabel
                    : aircraft.countryOfRegistration || 'Route unavailable';

                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.tableRow, isSelected && styles.tableRowSelected]}
                      onPress={() => handleSelectFromList(aircraft)}
                    >
                      <View style={styles.colCallsign}>
                        <Text style={styles.tableCallsignLink}>
                          {getDisplayCallsign(aircraft)}
                        </Text>
                      </View>
                      <Text style={[styles.tableCellText, styles.colRoute]} numberOfLines={1}>
                        {secondaryCol}
                      </Text>
                      <Text style={[styles.tableCellMono, styles.colMetric]}>
                        {formatAltitudeLabel(aircraft)}
                      </Text>
                      <Text style={[styles.tableCellMono, styles.colMetric]}>
                        {formatSpeedLabel(aircraft)}
                      </Text>
                      <View style={styles.colData}>
                        <Text
                          style={[
                            styles.tableDataLabel,
                            liveRecord ? styles.tableDataLive : styles.tableDataDemo,
                          ]}
                        >
                          {liveRecord ? 'Live' : 'Demo'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>

            <View style={styles.listFooterBar}>
              <Text style={styles.listFooterHint}>
                Click any aircraft callsign to locate and inspect it on the geographical map.
              </Text>
              <View style={styles.attributionPill}>
                <Text style={styles.attributionText}>Data from OpenStreetMap</Text>
              </View>
            </View>
          </View>
        )}
      </View>

      {/* Bottom Data Mode Warning / Status Banner */}
      {!isLive ? (
        <div
          style={{
            background:
              'repeating-linear-gradient(-45deg, #FFFBEB, #FFFBEB 10px, #FEF3C7 10px, #FEF3C7 20px)',
            border: '1px solid #FDE68A',
            borderRadius: 10,
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Ionicons name="warning-outline" size={16} color="#B45309" />
          <Text style={styles.demoBannerText}>
            Aircraft positions are simulated from the demo schedule. Switch to Live OpenSky mode
            above to plot real OpenSky positions.
          </Text>
        </div>
      ) : liveWarning ? (
        <View style={styles.liveWarningBanner}>
          <Ionicons name="warning-outline" size={16} color="#B45309" />
          <Text style={styles.demoBannerText}>{liveWarning}</Text>
        </View>
      ) : (
        <View style={styles.liveStatusBanner}>
          <View style={styles.liveStatusDot} />
          <Text style={styles.liveBannerText}>
            Live ADS-B aircraft positions via OpenSky Network ({airspaceLabel || viewConfig.title})
            {liveFromCache ? ' • Cached snapshot (15s TTL)' : ''}.
          </Text>
        </View>
      )}
    </View>
  );
}

const webSelectStyle: React.CSSProperties = {
  width: '100%',
  height: 36,
  borderRadius: 8,
  border: '1px solid #CBD5E1',
  backgroundColor: '#FFFFFF',
  color: '#0F172A',
  fontSize: 13,
  fontWeight: 500,
  paddingLeft: 10,
  paddingRight: 24,
  outline: 'none',
  cursor: 'pointer',
};

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 20,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerRowCompact: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  headerTextCol: {
    flex: 1,
  },
  eyebrowText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
    marginBottom: 2,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '500',
    color: '#0F172A',
    fontFamily: "Georgia, 'Times New Roman', serif",
    letterSpacing: -0.4,
  },
  pageTitleCompact: {
    fontSize: 22,
  },
  viewToggleGroup: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 3,
    gap: 2,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
  },
  viewToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
    gap: 6,
  },
  viewToggleBtnActive: {
    backgroundColor: '#0F172A',
  },
  viewToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  viewToggleTextActive: {
    color: '#FFFFFF',
  },
  mainCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
  },
  mainCardCompact: {
    borderRadius: 12,
  },
  filterCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(203, 213, 225, 0.95)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    gap: 9,
  },
  filterCardListMode: {
    backgroundColor: '#FFFFFF',
    shadowOpacity: 0.04,
  },
  filterCollapsedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(203, 213, 225, 0.95)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  filterCollapsedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterCollapsedTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  filterActiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#0284C7',
  },
  filterCollapsedCount: {
    flex: 1,
    fontSize: 11,
    color: '#475569',
    textAlign: 'right',
    fontWeight: '500',
  },
  filterCompactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  filterCompactTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
  },
  filterCollapseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  filterCollapseBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  filterInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  filterCol: {
    flex: 1,
    gap: 4,
  },
  filterLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 0,
  },
  clearInputBtn: {
    marginLeft: 4,
  },
  filterBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkboxBox: {
    width: 15,
    height: 15,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#94A3B8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxChecked: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  checkboxLabel: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '500',
  },
  resetFiltersText: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: '700',
  },
  filterCountText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  legendCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(203, 213, 225, 0.95)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  legendTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 4,
  },
  legendItemsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendItemText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '500',
  },
  zoomControlStack: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
  },
  zoomBtn: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  attributionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  attributionText: {
    fontSize: 11,
    color: '#475569',
  },
  infoPanel: {
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(203, 213, 225, 0.95)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
  },
  infoCloseBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8FAFC',
  },
  infoEyebrow: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  infoCallsign: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 2,
    paddingRight: 28,
  },
  infoDataPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginTop: 6,
    marginBottom: 12,
  },
  infoDataPillLive: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  infoDataPillDemo: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  infoDataPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  infoDataPillTextLive: {
    color: '#15803D',
  },
  infoDataPillTextDemo: {
    color: '#B45309',
  },
  infoMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    columnGap: 12,
  },
  infoMetricCell: {
    width: '46%',
  },
  infoMetricLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  infoMetricValue: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  infoDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 12,
  },
  infoSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  infoIdentityMain: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
    marginTop: 4,
  },
  infoStageWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 7,
    marginBottom: 2,
  },
  infoStageTrack: {
    flex: 1,
    height: 5,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  infoStageFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#3B82F6',
  },
  infoStageLabel: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  infoIdentityMeta: {
    fontSize: 11,
    color: '#475569',
    marginTop: 3,
  },
  infoIdentitySub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 4,
    lineHeight: 15,
  },
  openDetailsBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  openDetailsLink: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2563EB',
    textDecorationLine: 'underline',
  },
  tileErrorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    gap: 6,
  },
  tileErrorText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },
  emptyOverlayCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 6,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
  },
  emptyOverlayTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
  },
  emptyOverlaySub: {
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 15,
  },
  clearFilterBtn: {
    marginTop: 4,
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
  },
  clearFilterBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  listViewContainer: {
    minHeight: 460,
    backgroundColor: '#FFFFFF',
  },
  listTopBar: {
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tableHeaderCell: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  tableBodyScroll: {
    maxHeight: 340,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  tableRowSelected: {
    backgroundColor: '#EFF6FF',
  },
  colCallsign: {
    flex: 1.2,
    paddingRight: 8,
  },
  colRoute: {
    flex: 1.4,
    paddingRight: 8,
  },
  colMetric: {
    flex: 1,
    paddingRight: 8,
  },
  colData: {
    width: 64,
    alignItems: 'flex-end',
  },
  tableCallsignLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    textDecorationLine: 'underline',
  },
  tableCellText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '500',
  },
  tableCellMono: {
    fontSize: 12,
    color: '#334155',
    fontVariant: ['tabular-nums'],
  },
  tableDataLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  tableDataLive: {
    color: '#059669',
  },
  tableDataDemo: {
    color: '#D97706',
  },
  listEmptyState: {
    padding: 36,
    alignItems: 'center',
    gap: 8,
  },
  listEmptyTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  listFooterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  listFooterHint: {
    fontSize: 11,
    color: '#64748B',
  },
  demoBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
    fontWeight: '500',
  },
  liveWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  liveStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  liveStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#065F46',
    fontWeight: '600',
  },
});
