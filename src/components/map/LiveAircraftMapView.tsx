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
} from 'react-native';
import MapView, { Marker, Polyline, Region, UrlTile } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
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

const OSM_TILE_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/**
 * Native iOS/Android geographical live aircraft tracking map with OpenStreetMap tile overlay.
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
  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [callsignQuery, setCallsignQuery] = useState('');
  const [altitudeFilter, setAltitudeFilter] = useState<AltitudeFilterOption>('all');
  const [airborneOnly, setAirborneOnly] = useState(false);
  const [altitudePickerOpen, setAltitudePickerOpen] = useState(false);

  const mapRef = useRef<MapView | null>(null);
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

  const regionRef = useRef<Region>(initialRegion);

  useEffect(() => {
    regionRef.current = initialRegion;
    mapRef.current?.animateToRegion(initialRegion, 500);
  }, [initialRegion]);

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
    regionRef.current = initialRegion;
    mapRef.current?.animateToRegion(initialRegion, 500);
  };

  const handleSelectFromList = (aircraft: AircraftTelemetry) => {
    onSelectAircraft(aircraft);
    setViewMode('map');
    if (hasValidCoordinates(aircraft)) {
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

  const filterPanelNode = (
    <View style={styles.filterCard}>
      <View style={styles.filterInputsRow}>
        <View style={styles.filterCol}>
          <Text style={styles.filterLabel}>Callsign</Text>
          <View style={styles.inputBox}>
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
            style={styles.selectBox}
            onPress={() => setAltitudePickerOpen(true)}
          >
            <Text style={styles.selectBoxText} numberOfLines={1}>
              {activeAltitudeLabel}
            </Text>
            <Ionicons name="chevron-down" size={14} color="#475569" />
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

        {hasActiveFilters && (
          <TouchableOpacity onPress={handleResetFilters}>
            <Text style={styles.resetFiltersText}>Reset</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.filterCountText}>
        {viewMode === 'map' ? validMapAircraft.length : filteredAircraft.length} aircraft in view,{' '}
        {isLive ? 'live OpenSky' : 'simulated'}
        {viewMode === 'map' && missingCoordsCount > 0
          ? ` (${missingCoordsCount} without coords hidden)`
          : ''}
        {isRefreshing ? ' • updating...' : ''}
      </Text>
    </View>
  );

  return (
    <View style={styles.wrapper}>
      {/* Header Row + Map/List Toggle */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextCol}>
          <Text style={styles.eyebrowText}>Live map</Text>
          <Text style={styles.pageTitle}>{viewConfig.title}</Text>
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
            onPress={() => setViewMode('list')}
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
        <View style={styles.listTopBar}>{filterPanelNode}</View>

        {viewMode === 'map' ? (
          <View style={styles.mapContainer}>
            <MapView
              ref={mapRef}
              style={styles.mapView}
              initialRegion={initialRegion}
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

            {/* Bottom-Left Altitude Legend */}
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

            {/* Bottom-Right Zoom & Attribution */}
            <View style={styles.bottomRightControls}>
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

              <TouchableOpacity
                style={styles.attributionPill}
                onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright')}
              >
                <Text style={styles.attributionText}>Data from OpenStreetMap</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.listBody}>
            <View style={styles.tableHeaderRow}>
              <Text style={[styles.tableHeaderCell, styles.colCallsign]}>Callsign</Text>
              <Text style={[styles.tableHeaderCell, styles.colRoute]}>
                {isLive ? 'Country' : 'Route'}
              </Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Altitude</Text>
              <Text style={[styles.tableHeaderCell, styles.colMetric]}>Speed</Text>
              <Text style={[styles.tableHeaderCell, styles.colData]}>Data</Text>
            </View>

            <ScrollView style={styles.tableScroll} nestedScrollEnabled>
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

        {/* Selected Aircraft Info Card */}
        {selectedAircraft && viewMode === 'map' && (
          <View style={styles.infoPanel}>
            <TouchableOpacity
              style={styles.infoCloseBtn}
              onPress={() => onSelectAircraft(null)}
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
                  activeSelectedLive ? styles.infoDataPillTextLive : styles.infoDataPillTextDemo,
                ]}
              >
                {activeSelectedLive ? 'Live ADS-B' : 'Demo data'}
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
                  {selectedAircraft.icao24 ? selectedAircraft.icao24.toUpperCase() : 'Unavailable'}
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
            <Text style={styles.infoIdentitySub}>
              {activeSelectedLive
                ? `${isAircraftOnGround(selectedAircraft) ? 'On ground' : 'Airborne'} • Observed ${selectedAircraft.freshness.ageSeconds}s ago`
                : 'Simulated schedule record'}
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
    overflow: 'hidden',
  },
  listTopBar: {
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  filterCard: {
    gap: 8,
  },
  filterInputsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterCol: {
    flex: 1,
    gap: 3,
  },
  filterLabel: {
    fontSize: 11,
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
  searchInput: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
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
    height: 360,
    position: 'relative',
  },
  mapView: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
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
    bottom: 10,
    right: 120,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#CBD5E1',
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
  bottomRightControls: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    alignItems: 'flex-end',
    gap: 6,
  },
  zoomControlStack: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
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
  infoPanel: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  infoCloseBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    padding: 4,
  },
  infoEyebrow: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '600',
  },
  infoCallsign: {
    fontSize: 19,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 1,
  },
  infoDataPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    marginTop: 4,
    marginBottom: 10,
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
  infoMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 8,
    columnGap: 10,
  },
  infoMetricCell: {
    width: '47%',
  },
  infoMetricLabel: {
    fontSize: 10,
    color: '#64748B',
  },
  infoMetricValue: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 1,
  },
  infoDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 10,
  },
  infoSectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
  },
  infoIdentityMain: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '600',
    marginTop: 3,
  },
  infoIdentitySub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 3,
  },
  openDetailsBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  openDetailsLink: {
    fontSize: 12,
    color: '#2563EB',
    fontWeight: '600',
    textDecorationLine: 'underline',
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
