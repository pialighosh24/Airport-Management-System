import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import MapView, { Marker, Polyline, Region, UrlTile } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import { AircraftTelemetry } from '@/types';
import { LeafletWebViewMap, type LeafletWebViewMapRef } from './LeafletWebViewMap';
import {
  ALTITUDE_FILTER_OPTIONS,
  ALTITUDE_LEGEND_ITEMS,
  AltitudeFilterOption,
  LiveAircraftMapViewProps,
  filterAircraftList,
  formatAltitudeLabel,
  formatHeadingLabel,
  formatSpeedLabel,
  getAirspaceViewConfig,
  getAltitudeCategory,
  getAltitudeColor,
  getAircraftKey,
  getDisplayCallsign,
  getHeadingTrailStart,
  getRoutePairLabel,
  hasValidCoordinates,
  isAircraftLive,
  isAircraftOnGround,
  isSameAircraft,
} from './liveMapHelpers';

const OSM_TILE_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

interface NativeLiveAircraftMapViewProps extends LiveAircraftMapViewProps {
  onMapInteractionChange?: (active: boolean) => void;
}

/**
 * Native iOS/Android geographical live aircraft tracking map backed by OpenStreetMap.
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
  onMapInteractionChange,
}: NativeLiveAircraftMapViewProps) {
  const { width, height } = useWindowDimensions();
  const isNarrow = width < 380;
  const mapHeight = Math.max(480, Math.min(680, Math.round(height * 0.68)));
  const listScrollMaxHeight = Math.max(320, mapHeight - 110);

  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [callsignQuery, setCallsignQuery] = useState('');
  const [altitudeFilter, setAltitudeFilter] = useState<AltitudeFilterOption>('all');
  const [airborneOnly, setAirborneOnly] = useState(false);
  const [altitudePickerOpen, setAltitudePickerOpen] = useState(false);
  const [tileLoadError, setTileLoadError] = useState(false);

  const mapRef = useRef<MapView | null>(null);
  const leafletRef = useRef<LeafletWebViewMapRef | null>(null);
  const viewConfig = useMemo(() => getAirspaceViewConfig(airspacePreset), [airspacePreset]);

  const initialRegion: Region = useMemo(
    () => ({
      latitude: viewConfig.center[0],
      longitude: viewConfig.center[1],
      latitudeDelta: viewConfig.latitudeDelta,
      longitudeDelta: viewConfig.longitudeDelta,
    }),
    [viewConfig]
  );

  const isMapReadyRef = useRef(false);
  const prevPresetRef = useRef(airspacePreset);
  const regionRef = useRef<Region>(initialRegion);
  const lastCenteredKeyRef = useRef<string | null>(null);

  useEffect(() => {
    regionRef.current = initialRegion;
    if (prevPresetRef.current === airspacePreset) {
      return;
    }
    prevPresetRef.current = airspacePreset;
    if (Platform.OS === 'android') {
      leafletRef.current?.fitBounds(viewConfig.bounds, 18);
      return;
    }
    if (isMapReadyRef.current) {
      mapRef.current?.animateToRegion(initialRegion, 500);
    }
  }, [airspacePreset, initialRegion, viewConfig]);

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

  const activeAltitudeLabel =
    ALTITUDE_FILTER_OPTIONS.find((opt) => opt.value === altitudeFilter)?.label || 'Any altitude';

  const handleResetFilters = () => {
    setCallsignQuery('');
    setAltitudeFilter('all');
    setAirborneOnly(false);
  };

  const handleZoom = (factor: number) => {
    if (Platform.OS === 'android') {
      if (factor < 1) {
        leafletRef.current?.zoomIn();
      } else {
        leafletRef.current?.zoomOut();
      }
      return;
    }
    const current = regionRef.current;
    const nextRegion: Region = {
      latitude: current.latitude,
      longitude: current.longitude,
      latitudeDelta: Math.min(120, Math.max(0.2, current.latitudeDelta * factor)),
      longitudeDelta: Math.min(120, Math.max(0.2, current.longitudeDelta * factor)),
    };
    regionRef.current = nextRegion;
    mapRef.current?.animateToRegion(nextRegion, 250);
  };

  const handleRecenter = () => {
    if (Platform.OS === 'android') {
      if (!isLive && validMapAircraft.length > 0) {
        const anyInIndia = validMapAircraft.some(
          (ac) => ac.latitude >= 5 && ac.latitude <= 38 && ac.longitude >= 58 && ac.longitude <= 100
        );
        if (!anyInIndia) {
          let minLat = validMapAircraft[0].latitude;
          let maxLat = validMapAircraft[0].latitude;
          let minLon = validMapAircraft[0].longitude;
          let maxLon = validMapAircraft[0].longitude;
          validMapAircraft.forEach((ac) => {
            if (ac.latitude < minLat) minLat = ac.latitude;
            if (ac.latitude > maxLat) maxLat = ac.latitude;
            if (ac.longitude < minLon) minLon = ac.longitude;
            if (ac.longitude > maxLon) maxLon = ac.longitude;
          });
          leafletRef.current?.fitBounds(
            [
              [minLat - 0.5, minLon - 0.5],
              [maxLat + 0.5, maxLon + 0.5],
            ],
            36,
            6
          );
          return;
        }
      }
      leafletRef.current?.fitBounds(viewConfig.bounds, 18);
      return;
    }
    regionRef.current = initialRegion;
    mapRef.current?.animateToRegion(initialRegion, 500);
  };

  const selectedKey = selectedAircraft ? getAircraftKey(selectedAircraft) : null;

  useEffect(() => {
    if (!selectedAircraft || !selectedKey) {
      lastCenteredKeyRef.current = null;
      return;
    }
    if (viewMode !== 'map' || !hasValidCoordinates(selectedAircraft)) {
      return;
    }
    if (lastCenteredKeyRef.current === selectedKey) {
      return;
    }
    lastCenteredKeyRef.current = selectedKey;

    if (Platform.OS === 'android') {
      leafletRef.current?.setView(selectedAircraft.latitude, selectedAircraft.longitude);
      return;
    }
    if (isMapReadyRef.current) {
      const current = regionRef.current;
      const nextRegion: Region = {
        latitude: selectedAircraft.latitude,
        longitude: selectedAircraft.longitude,
        latitudeDelta: current.latitudeDelta,
        longitudeDelta: current.longitudeDelta,
      };
      regionRef.current = nextRegion;
      mapRef.current?.animateToRegion(nextRegion, 350);
    }
  }, [selectedAircraft, selectedKey, viewMode]);

  const handleSelectFromList = (aircraft: AircraftTelemetry) => {
    lastCenteredKeyRef.current = getAircraftKey(aircraft);
    onSelectAircraft(aircraft);
    onMapInteractionChange?.(false);
    setViewMode('map');
    if (hasValidCoordinates(aircraft)) {
      if (Platform.OS === 'android') {
        setTimeout(() => {
          leafletRef.current?.invalidateSize();
          leafletRef.current?.setView(aircraft.latitude, aircraft.longitude, 6);
        }, 60);
        return;
      }
      const nextRegion: Region = {
        latitude: aircraft.latitude,
        longitude: aircraft.longitude,
        latitudeDelta: 6,
        longitudeDelta: 6,
      };
      regionRef.current = nextRegion;
      mapRef.current?.animateToRegion(nextRegion, 450);
    }
  };

  const activeInfoRoute = selectedAircraft ? getRoutePairLabel(selectedAircraft, ' to ') : null;
  const activeSelectedLive = selectedAircraft ? isAircraftLive(selectedAircraft) : false;

  const isCollapsedMapFilter = viewMode === 'map' && !filtersExpanded;
  const compactCountText = `${
    viewMode === 'map' ? validMapAircraft.length : filteredAircraft.length
  } aircraft in view, ${isLive ? 'live OpenSky' : 'simulated'}${
    viewMode === 'map' && missingCoordsCount > 0 ? ` (${missingCoordsCount} hidden)` : ''
  }${isRefreshing ? ' • updating' : ''}`;

  const filterPanelNode = isCollapsedMapFilter ? (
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
      <Ionicons name="chevron-down" size={14} color="#475569" />
    </TouchableOpacity>
  ) : (
    <View style={[styles.filterCard, viewMode === 'map' && styles.filterCardMapOverlay]}>
      <View style={styles.filterInputsRow}>
        <View style={styles.filterCol}>
          <Text style={styles.filterLabel}>Callsign</Text>
          <View style={[styles.inputBox, viewMode === 'map' && styles.inputBoxCompact]}>
            <TextInput
              style={styles.searchInput}
              value={callsignQuery}
              onChangeText={setCallsignQuery}
              placeholder="IGO, AIC101..."
              placeholderTextColor="#94A3B8"
              autoCapitalize="characters"
            />
            {callsignQuery.length > 0 && (
              <TouchableOpacity onPress={() => setCallsignQuery('')}>
                <Ionicons name="close-circle" size={14} color="#94A3B8" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={styles.filterCol}>
          <Text style={styles.filterLabel}>Altitude</Text>
          <TouchableOpacity
            style={[styles.selectBox, viewMode === 'map' && styles.selectBoxCompact]}
            onPress={() => setAltitudePickerOpen(true)}
          >
            <Text style={styles.selectBoxText} numberOfLines={1}>
              {activeAltitudeLabel}
            </Text>
            <Ionicons name="chevron-down" size={13} color="#475569" />
          </TouchableOpacity>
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

        <View style={styles.filterRightActions}>
          {hasActiveFilters && (
            <TouchableOpacity onPress={handleResetFilters}>
              <Text style={styles.resetFiltersText}>Reset</Text>
            </TouchableOpacity>
          )}
          {viewMode === 'map' && (
            <TouchableOpacity
              style={styles.filterCollapseBtn}
              onPress={() => setFiltersExpanded(false)}
              accessibilityLabel="Collapse filters"
            >
              <Ionicons name="chevron-up" size={13} color="#475569" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <Text style={styles.filterCountText} numberOfLines={1}>
        {compactCountText}
      </Text>
    </View>
  );

  return (
    <View style={styles.wrapper}>
      {/* Header Row + Map/List Toggle */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextCol}>
          <Text style={styles.eyebrowText}>Live map</Text>
          <Text style={[styles.pageTitle, isNarrow && styles.pageTitleNarrow]} numberOfLines={2}>
            {viewConfig.title}
          </Text>
        </View>

        <View style={styles.viewToggleGroup}>
          <TouchableOpacity
            style={[styles.viewToggleBtn, viewMode === 'map' && styles.viewToggleBtnActive]}
            onPress={() => setViewMode('map')}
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
            onPress={() => {
              onMapInteractionChange?.(false);
              setViewMode('list');
            }}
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

      {/* Main Card */}
      <View style={styles.mainCard}>
        {viewMode === 'list' && <View style={styles.listTopBar}>{filterPanelNode}</View>}

        {(viewMode === 'map' || Platform.OS === 'android') && (
          <View
            style={[
              styles.mapContainer,
              viewMode === 'map' && { height: mapHeight },
              Platform.OS === 'android' && viewMode !== 'map' && styles.hiddenMapContainer,
            ]}
          >
            {Platform.OS === 'android' ? (
              <LeafletWebViewMap
                ref={leafletRef}
                markerVariant="live"
                aircraftList={validMapAircraft}
                selectedAircraft={selectedAircraft}
                initialCenter={viewConfig.center}
                initialZoom={viewConfig.zoom}
                initialBounds={viewConfig.bounds}
                visible={viewMode === 'map'}
                onSelectAircraft={onSelectAircraft}
                onTileErrorChange={setTileLoadError}
                onInteractionChange={onMapInteractionChange}
              />
            ) : (
              <MapView
                ref={mapRef}
                provider={undefined}
                style={styles.mapView}
                initialRegion={initialRegion}
                userInterfaceStyle="light"
                loadingEnabled
                loadingBackgroundColor="#F8FAFC"
                onMapReady={() => {
                  isMapReadyRef.current = true;
                }}
                onRegionChangeComplete={(r) => {
                  regionRef.current = r;
                }}
                onPress={() => onSelectAircraft(null)}
              >
                <UrlTile urlTemplate={OSM_TILE_TEMPLATE} maximumZ={19} flipY={false} />

                {selectedAircraft &&
                  hasValidCoordinates(selectedAircraft) &&
                  selectedAircraft.headingDegrees !== null &&
                  Number.isFinite(selectedAircraft.headingDegrees) && (
                    <Polyline
                      coordinates={[
                        {
                          latitude: getHeadingTrailStart(
                            selectedAircraft.latitude,
                            selectedAircraft.longitude,
                            selectedAircraft.headingDegrees
                          )[0],
                          longitude: getHeadingTrailStart(
                            selectedAircraft.latitude,
                            selectedAircraft.longitude,
                            selectedAircraft.headingDegrees
                          )[1],
                        },
                        {
                          latitude: selectedAircraft.latitude,
                          longitude: selectedAircraft.longitude,
                        },
                      ]}
                      strokeColor="#F59E0B"
                      strokeWidth={2}
                      lineDashPattern={[6, 5]}
                    />
                  )}

                {validMapAircraft.map((aircraft) => {
                  const isSelected = isSameAircraft(aircraft, selectedAircraft);
                  const color = getAltitudeColor(getAltitudeCategory(aircraft));
                  const rotation =
                    aircraft.headingDegrees !== null && Number.isFinite(aircraft.headingDegrees)
                      ? Math.round(aircraft.headingDegrees)
                      : 0;

                  return (
                    <Marker
                      key={getAircraftKey(aircraft)}
                      coordinate={{
                        latitude: aircraft.latitude,
                        longitude: aircraft.longitude,
                      }}
                      anchor={{ x: 0.5, y: 0.5 }}
                      onPress={() => onSelectAircraft(aircraft)}
                      tracksViewChanges={isSelected}
                    >
                      <View style={[styles.nativeMarkerWrap, isSelected && styles.nativeMarkerSelected]}>
                        <Ionicons
                          name="airplane"
                          size={isSelected ? 18 : 16}
                          color={color}
                          style={{ transform: [{ rotate: `${rotation}deg` }] }}
                        />
                      </View>
                    </Marker>
                  );
                })}
              </MapView>
            )}

            {/* Floating Top Filter Overlay inside Map */}
            {viewMode === 'map' && (
              <View
                style={[
                  styles.floatingFilterWrap,
                  width >= 430 && styles.floatingFilterWrapWide,
                ]}
                pointerEvents="box-none"
              >
                {filterPanelNode}
              </View>
            )}

            {Platform.OS === 'android' && tileLoadError && viewMode === 'map' && (
              <View
                style={[
                  styles.tileErrorOverlay,
                  { top: filtersExpanded ? 114 : 52 },
                ]}
                pointerEvents="none"
              >
                <View style={styles.tileErrorPill}>
                  <Ionicons name="cloud-offline-outline" size={12} color="#B45309" />
                  <Text style={styles.tileErrorText}>
                    Map tiles temporarily unavailable — aircraft still plotted
                  </Text>
                </View>
              </View>
            )}

            {validMapAircraft.length === 0 && viewMode === 'map' && (
              <View style={styles.emptyOverlayWrap} pointerEvents="box-none">
                <View style={styles.emptyOverlayCard}>
                  <Ionicons name="airplane-outline" size={20} color="#64748B" />
                  <Text style={styles.emptyOverlayTitle}>
                    {hasActiveFilters
                      ? 'No aircraft match your current filters'
                      : 'No aircraft with valid coordinates'}
                  </Text>
                  {hasActiveFilters && (
                    <TouchableOpacity style={styles.clearFilterBtn} onPress={handleResetFilters}>
                      <Text style={styles.clearFilterBtnText}>Reset filters</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {/* Selected Aircraft Compact Information Card (Bottom Overlay) */}
            {selectedAircraft && viewMode === 'map' && (
              <View style={styles.infoOverlayWrap} pointerEvents="box-none">
                <View style={styles.infoPanel}>
                  <View style={styles.infoHeaderRow}>
                    <View style={styles.infoHeaderLeft}>
                      <Text style={styles.infoEyebrow}>Callsign</Text>
                      <View style={styles.infoTitleRow}>
                        <Text style={styles.infoCallsign} numberOfLines={1}>
                          {getDisplayCallsign(selectedAircraft)}
                        </Text>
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
                      </View>
                    </View>

                    <TouchableOpacity
                      style={styles.infoCloseBtn}
                      onPress={() => onSelectAircraft(null)}
                      accessibilityLabel="Close aircraft information"
                    >
                      <Ionicons name="close" size={15} color="#475569" />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.infoMetricsRow}>
                    <View style={styles.infoMetricCell}>
                      <Text style={styles.infoMetricLabel}>Altitude</Text>
                      <Text style={styles.infoMetricValue} numberOfLines={1}>
                        {formatAltitudeLabel(selectedAircraft)}
                      </Text>
                    </View>
                    <View style={styles.infoMetricCell}>
                      <Text style={styles.infoMetricLabel}>Speed</Text>
                      <Text style={styles.infoMetricValue} numberOfLines={1}>
                        {formatSpeedLabel(selectedAircraft)}
                      </Text>
                    </View>
                    <View style={styles.infoMetricCellNarrow}>
                      <Text style={styles.infoMetricLabel}>Heading</Text>
                      <Text style={styles.infoMetricValue} numberOfLines={1}>
                        {formatHeadingLabel(selectedAircraft)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.infoFooterRow}>
                    <Text style={styles.infoFooterHint} numberOfLines={1}>
                      {activeInfoRoute
                        ? activeInfoRoute
                        : activeSelectedLive
                          ? `Live ADS-B • ${isAircraftOnGround(selectedAircraft) ? 'On ground' : 'Airborne'}`
                          : `Flight ${selectedAircraft.flightNumber} • Demo`}
                    </Text>

                    {onOpenDetails && (
                      <TouchableOpacity
                        style={styles.viewDetailsBtn}
                        onPress={() => onOpenDetails(selectedAircraft)}
                      >
                        <Text style={styles.viewDetailsText}>View details</Text>
                        <Ionicons name="chevron-forward" size={13} color="#2563EB" />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>
            )}

            {/* Bottom-Left Altitude Legend (hidden while compact card is open to avoid overlap) */}
            {!selectedAircraft && (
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
            )}

            {/* Bottom-Right Zoom Controls (repositioned cleanly above compact card when open) */}
            <View
              style={[
                styles.zoomWrap,
                selectedAircraft ? styles.zoomWrapAboveCard : styles.zoomWrapDefault,
              ]}
              pointerEvents="box-none"
            >
              <View style={styles.zoomControlStack}>
                <TouchableOpacity style={styles.zoomBtn} onPress={() => handleZoom(0.6)}>
                  <Ionicons name="add" size={16} color="#0F172A" />
                </TouchableOpacity>
                <View style={styles.zoomDivider} />
                <TouchableOpacity style={styles.zoomBtn} onPress={() => handleZoom(1.6)}>
                  <Ionicons name="remove" size={16} color="#0F172A" />
                </TouchableOpacity>
                <View style={styles.zoomDivider} />
                <TouchableOpacity style={styles.zoomBtn} onPress={handleRecenter}>
                  <Ionicons name="locate-outline" size={14} color="#0F172A" />
                </TouchableOpacity>
              </View>
            </View>

            {/* Always-Visible Bottom-Right Attribution */}
            <TouchableOpacity
              style={[styles.attributionPill, styles.attributionCorner]}
              onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright')}
            >
              <Text style={styles.attributionText}>
                {Platform.OS === 'android'
                  ? '© OpenStreetMap contributors'
                  : 'Data from OpenStreetMap'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {viewMode === 'list' && (
          <View style={[styles.listBody, { minHeight: Math.max(340, mapHeight - 110) }]}>
            <View style={styles.tableHeaderRow}>
              <Text style={[styles.tableHeaderCell, styles.colCallsign]}>Callsign</Text>
              <Text style={[styles.tableHeaderCell, styles.colRoute]}>
                {isLive ? 'Country' : 'Route'}
              </Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Altitude</Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Speed</Text>
              <Text style={[styles.tableHeaderCell, styles.colData]}>Data</Text>
            </View>

            <ScrollView
              style={[styles.tableScroll, { maxHeight: listScrollMaxHeight }]}
              nestedScrollEnabled
            >
              {filteredAircraft.length === 0 ? (
                <View style={styles.listEmptyState}>
                  <Ionicons name="airplane-outline" size={26} color="#94A3B8" />
                  <Text style={styles.listEmptyTitle}>No aircraft match the current filter</Text>
                  {hasActiveFilters && (
                    <TouchableOpacity style={styles.clearFilterBtn} onPress={handleResetFilters}>
                      <Text style={styles.clearFilterBtnText}>Reset filters</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ) : (
                filteredAircraft.map((aircraft) => {
                  const isSelected = isSameAircraft(aircraft, selectedAircraft);
                  const liveRecord = isAircraftLive(aircraft);
                  const routeLabel = getRoutePairLabel(aircraft, '–');
                  const secondary = routeLabel
                    ? routeLabel
                    : aircraft.countryOfRegistration || 'Unavailable';

                  return (
                    <TouchableOpacity
                      key={getAircraftKey(aircraft)}
                      style={[styles.tableRow, isSelected && styles.tableRowSelected]}
                      onPress={() => handleSelectFromList(aircraft)}
                    >
                      <Text style={[styles.tableCallsignLink, styles.colCallsign]}>
                        {getDisplayCallsign(aircraft)}
                      </Text>
                      <Text style={[styles.tableCellText, styles.colRoute]} numberOfLines={1}>
                        {secondary}
                      </Text>
                      <Text style={[styles.tableCellText, styles.colMetric]}>
                        {formatAltitudeLabel(aircraft)}
                      </Text>
                      <Text style={[styles.tableCellText, styles.colMetric]}>
                        {formatSpeedLabel(aircraft)}
                      </Text>
                      <Text
                        style={[
                          styles.tableDataLabel,
                          styles.colData,
                          liveRecord ? styles.tableDataLive : styles.tableDataDemo,
                        ]}
                      >
                        {liveRecord ? 'Live' : 'Demo'}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        )}
      </View>

      {/* Bottom Data Mode Warning / Status Banner */}
      {!isLive ? (
        <View style={styles.demoBanner}>
          <Ionicons name="warning-outline" size={16} color="#B45309" />
          <Text style={styles.demoBannerText}>
            Aircraft positions are simulated from the demo schedule. Switch to Live OpenSky mode
            above to plot real OpenSky positions.
          </Text>
        </View>
      ) : liveWarning ? (
        <View style={styles.demoBanner}>
          <Ionicons name="warning-outline" size={16} color="#B45309" />
          <Text style={styles.demoBannerText}>{liveWarning}</Text>
        </View>
      ) : (
        <View style={styles.liveBanner}>
          <View style={styles.liveDot} />
          <Text style={styles.liveBannerText}>
            Live ADS-B aircraft positions via OpenSky Network ({airspaceLabel || viewConfig.title})
            {liveFromCache ? ' • Cached snapshot (15s TTL)' : ''}.
          </Text>
        </View>
      )}

      {/* Altitude Dropdown Modal for Native */}
      <Modal
        visible={altitudePickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAltitudePickerOpen(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setAltitudePickerOpen(false)}
        >
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Filter by Altitude</Text>
            {ALTITUDE_FILTER_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.value}
                style={[
                  styles.modalOption,
                  altitudeFilter === opt.value && styles.modalOptionActive,
                ]}
                onPress={() => {
                  setAltitudeFilter(opt.value);
                  setAltitudePickerOpen(false);
                }}
              >
                <Text
                  style={[
                    styles.modalOptionText,
                    altitudeFilter === opt.value && styles.modalOptionTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
                {altitudeFilter === opt.value && (
                  <Ionicons name="checkmark" size={16} color="#0284C7" />
                )}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 20,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTextCol: {
    flex: 1,
  },
  eyebrowText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#64748B',
  },
  pageTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#0F172A',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
  },
  pageTitleNarrow: {
    fontSize: 18,
  },
  viewToggleGroup: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 3,
    gap: 2,
  },
  viewToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    gap: 5,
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
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    // overflow: 'hidden' breaks Android Google Maps SurfaceView compositing and renders a black box.
    ...(Platform.OS === 'ios' ? { overflow: 'hidden' as const } : {}),
  },
  listTopBar: {
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 11,
    borderTopRightRadius: 11,
  },
  filterCard: {
    gap: 8,
  },
  floatingFilterWrap: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    zIndex: 25,
    elevation: 6,
  },
  floatingFilterWrapWide: {
    right: undefined,
    width: 316,
  },
  filterCardMapOverlay: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 6,
    gap: 6,
  },
  filterCollapsedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 6,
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
  filterRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterCollapseBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
    height: 20,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  filterInputsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterCol: {
    flex: 1,
    gap: 2,
  },
  filterLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
  },
  inputBoxCompact: {
    height: 32,
  },
  searchInput: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
    paddingVertical: 0,
  },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
  },
  selectBoxCompact: {
    height: 32,
    paddingHorizontal: 8,
  },
  selectBoxText: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '500',
    flex: 1,
  },
  filterBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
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
  },
  mapContainer: {
    width: '100%',
    height: 480,
    position: 'relative',
    backgroundColor: '#E2E8F0',
  },
  hiddenMapContainer: {
    height: 0,
    opacity: 0,
    overflow: 'hidden',
  },
  mapView: {
    width: '100%',
    height: '100%',
  },
  tileErrorOverlay: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    alignItems: 'center',
    zIndex: 20,
    elevation: 5,
  },
  tileErrorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 251, 235, 0.96)',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tileErrorText: {
    fontSize: 10,
    color: '#B45309',
    fontWeight: '600',
  },
  emptyOverlayWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  emptyOverlayCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 6,
  },
  emptyOverlayTitle: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '600',
    textAlign: 'center',
  },
  nativeMarkerWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeMarkerSelected: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
  },
  legendCard: {
    position: 'absolute',
    left: 10,
    bottom: 36,
    maxWidth: '76%',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    zIndex: 20,
    elevation: 5,
  },
  legendTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 3,
  },
  legendItemsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  legendItemText: {
    fontSize: 10,
    color: '#334155',
  },
  zoomWrap: {
    position: 'absolute',
    right: 10,
    zIndex: 20,
    elevation: 5,
  },
  zoomWrapDefault: {
    bottom: 38,
  },
  zoomWrapAboveCard: {
    bottom: 164,
  },
  zoomControlStack: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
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
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  attributionCorner: {
    position: 'absolute',
    right: 10,
    bottom: 8,
    zIndex: 20,
    elevation: 5,
  },
  attributionText: {
    fontSize: 9,
    color: '#475569',
    fontWeight: '600',
  },
  listBody: {
    minHeight: 280,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tableHeaderCell: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
  },
  tableScroll: {
    maxHeight: 300,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  tableRowSelected: {
    backgroundColor: '#EFF6FF',
  },
  colCallsign: {
    flex: 1.2,
    paddingRight: 4,
  },
  colRoute: {
    flex: 1.2,
    paddingRight: 4,
  },
  colMetric: {
    flex: 1,
    paddingRight: 4,
  },
  colData: {
    width: 44,
    textAlign: 'right',
  },
  tableCallsignLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    textDecorationLine: 'underline',
  },
  tableCellText: {
    fontSize: 11,
    color: '#334155',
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
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  listEmptyTitle: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  clearFilterBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  clearFilterBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  infoOverlayWrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 32,
    zIndex: 30,
    elevation: 8,
    alignItems: 'flex-start',
  },
  infoPanel: {
    width: '100%',
    maxWidth: 420,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
  infoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  infoHeaderLeft: {
    flex: 1,
    minWidth: 0,
  },
  infoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 1,
  },
  infoCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoEyebrow: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '600',
  },
  infoCallsign: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  infoDataPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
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
    fontSize: 10,
    fontWeight: '700',
  },
  infoDataPillTextLive: {
    color: '#15803D',
  },
  infoDataPillTextDemo: {
    color: '#B45309',
  },
  infoMetricsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginTop: 8,
    gap: 8,
  },
  infoMetricCell: {
    flex: 1,
    minWidth: 0,
  },
  infoMetricCellNarrow: {
    flex: 0.85,
    minWidth: 0,
  },
  infoMetricLabel: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '500',
  },
  infoMetricValue: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  infoFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 8,
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  infoFooterHint: {
    flex: 1,
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  viewDetailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  viewDetailsText: {
    fontSize: 12,
    color: '#2563EB',
    fontWeight: '700',
  },
  demoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  demoBannerText: {
    flex: 1,
    fontSize: 11,
    color: '#92400E',
    fontWeight: '500',
  },
  liveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveBannerText: {
    flex: 1,
    fontSize: 11,
    color: '#065F46',
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  modalTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 8,
  },
  modalOptionActive: {
    backgroundColor: '#EFF6FF',
  },
  modalOptionText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '500',
  },
  modalOptionTextActive: {
    color: '#0284C7',
    fontWeight: '700',
  },
});
