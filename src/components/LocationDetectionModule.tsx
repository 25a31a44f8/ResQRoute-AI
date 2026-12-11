import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Ambulance as AmbulanceIcon,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  Database,
  Edit3,
  Hospital as HospitalIcon,
  Loader2,
  LocateFixed,
  MapPin,
  MapPinned,
  Maximize2,
  Navigation,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import type { Ambulance, AppStateSnapshot, EmergencyRequest } from '../types/mediroute';
import { api, formatRelativeAge } from '../lib/api';
import { LeafletMap } from './LeafletMap';

interface LocationDetectionModuleProps {
  state: AppStateSnapshot;
  selectedRequest: EmergencyRequest | null;
  onSelectRequest: (id: string) => void;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
}

type GpsDetectionState =
  | 'idle'
  | 'waiting'
  | 'detected'
  | 'permission_denied'
  | 'unavailable'
  | 'timeout';

type MapEntityFilter = 'all' | 'patient' | 'ambulances' | 'hospitals';
type LocationFreshnessLabel = 'Live' | 'Last Known' | 'Demo Data';

const AUTO_REFRESH_INTERVAL_MS = 15_000;

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatUpdatedWithAge(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${formatRelativeAge(iso)} (${timeStr})`;
}

function getFreshnessTextClass(kind: LocationFreshnessLabel): string {
  switch (kind) {
    case 'Live':
      return 'text-[#16a34a]';
    case 'Last Known':
      return 'text-[#1d4ed8]';
    default:
      return 'text-[#0b1f3a]';
  }
}

function isValidCoord(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return isValidCoord(lat, -90, 90) && isValidCoord(lng, -180, 180);
}

function calculateHaversineKm(
  lat1: unknown,
  lng1: unknown,
  lat2: unknown,
  lng2: unknown
): number | null {
  if (!isValidLatLng(lat1, lng1) || !isValidLatLng(lat2, lng2)) {
    return null;
  }
  const nLat1 = lat1 as number;
  const nLng1 = lng1 as number;
  const nLat2 = lat2 as number;
  const nLng2 = lng2 as number;
  const earthRadiusKm = 6371;
  const dLat = ((nLat2 - nLat1) * Math.PI) / 180;
  const dLng = ((nLng2 - nLng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((nLat1 * Math.PI) / 180) *
      Math.cos((nLat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

function formatDistanceKm(km: number | null): string {
  if (km === null || !Number.isFinite(km)) return 'Unavailable';
  return km < 10 ? `${km.toFixed(2)} km` : `${km.toFixed(1)} km`;
}

function formatCoord(value: unknown, min: number, max: number): string {
  return isValidCoord(value, min, max) ? value.toFixed(5) : 'Unavailable';
}

interface StagedLocation {
  lat: number;
  lng: number;
  label: string;
  origin: 'gps' | 'manual_coords' | 'manual_address' | 'map_pin';
  accuracyMeters: number | null;
  capturedAt: string;
}

function LocationVisualAsset({
  src,
  alt,
  className,
  fallbackIcon: FallbackIcon,
}: {
  src: string;
  alt: string;
  className: string;
  fallbackIcon: typeof MapPin;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-slate-100 text-[#1d4ed8] ${className}`}
      >
        <FallbackIcon className="h-5 w-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function LocationDetectionModule({
  state,
  selectedRequest,
  onSelectRequest,
  onStateUpdated,
}: LocationDetectionModuleProps) {
  const activeRequest =
    selectedRequest ?? state.requests.find((r) => r.stage < 8) ?? state.requests[0] ?? null;

  const [gpsState, setGpsState] = useState<GpsDetectionState>('idle');
  const [gpsErrorDetail, setGpsErrorDetail] = useState<string | null>(null);
  const [stagedLocation, setStagedLocation] = useState<StagedLocation | null>(null);

  const [manualModeOpen, setManualModeOpen] = useState(false);
  const [mapClickEnabled, setMapClickEnabled] = useState(true);
  const [manualAddressInput, setManualAddressInput] = useState(
    activeRequest?.locationLabel ?? ''
  );
  const [manualLatInput, setManualLatInput] = useState(
    activeRequest && isValidCoord(activeRequest.lat, -90, 90) ? String(activeRequest.lat) : ''
  );
  const [manualLngInput, setManualLngInput] = useState(
    activeRequest && isValidCoord(activeRequest.lng, -180, 180) ? String(activeRequest.lng) : ''
  );
  const [manualValidationError, setManualValidationError] = useState<string | null>(null);

  const [centerOnPinTrigger, setCenterOnPinTrigger] = useState(0);
  const [centerOnPatientTrigger, setCenterOnPatientTrigger] = useState(0);
  const [fitAllMarkersTrigger, setFitAllMarkersTrigger] = useState(0);
  const [confirmingSave, setConfirmingSave] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
  const [lastSavedAccuracy, setLastSavedAccuracy] = useState<{
    requestId: string;
    accuracyMeters: number;
  } | null>(null);

  const [focusedHospitalId, setFocusedHospitalId] = useState<string | null>(null);
  const [focusedAmbulanceId, setFocusedAmbulanceId] = useState<string | null>(null);
  const [entityFilter, setEntityFilter] = useState<MapEntityFilter>('all');
  const [snapshotSyncedAt, setSnapshotSyncedAt] = useState<string>(() => new Date().toISOString());

  const [refreshStatus, setRefreshStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(true);
  const refreshInFlightRef = useRef(false);
  const onStateUpdatedRef = useRef(onStateUpdated);

  useEffect(() => {
    onStateUpdatedRef.current = onStateUpdated;
  }, [onStateUpdated]);

  useEffect(() => {
    setSnapshotSyncedAt(new Date().toISOString());
  }, [state]);

  const handleRefreshLocations = useCallback(async (trigger: 'manual' | 'auto' = 'manual') => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    if (trigger === 'manual') {
      setRefreshStatus('loading');
      setRefreshMessage('Fetching latest patient, ambulance, and hospital records from backend...');
    }

    try {
      const latestState = await api.getState();
      const nowIso = new Date().toISOString();
      onStateUpdatedRef.current(latestState);
      setSnapshotSyncedAt(nowIso);
      setRefreshStatus('success');
      setRefreshMessage(
        `${trigger === 'auto' ? 'Auto-refreshed' : 'Refreshed'} via backend API at ${formatClockTime(nowIso)} · ${latestState.requests.length} requests, ${latestState.ambulances.length} ambulances (Demo Data), ${latestState.hospitals.length} hospitals (Demo Data).`
      );
    } catch (err) {
      setRefreshStatus('error');
      setRefreshMessage(
        (err as Error).message || 'Unable to fetch latest locations from the backend API.'
      );
    } finally {
      refreshInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      void handleRefreshLocations('auto');
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoRefreshEnabled, handleRefreshLocations]);

  // Sync manual fields cleanly when user switches active case (never calls geolocation automatically)
  useEffect(() => {
    if (!activeRequest) return;
    setManualAddressInput(activeRequest.locationLabel || '');
    setManualLatInput(isValidCoord(activeRequest.lat, -90, 90) ? String(activeRequest.lat) : '');
    setManualLngInput(isValidCoord(activeRequest.lng, -180, 180) ? String(activeRequest.lng) : '');
    setStagedLocation(null);
    setGpsState('idle');
    setGpsErrorDetail(null);
    setManualValidationError(null);
    setSaveErrorMessage(null);
    setSaveSuccessMessage(null);
    setFocusedHospitalId(null);
    setFocusedAmbulanceId(null);
  }, [activeRequest?.id]);

  // Keep manual input values aligned with refreshed backend data when user is not editing
  useEffect(() => {
    if (!activeRequest || stagedLocation || manualModeOpen) return;
    setManualAddressInput(activeRequest.locationLabel || '');
    setManualLatInput(isValidCoord(activeRequest.lat, -90, 90) ? String(activeRequest.lat) : '');
    setManualLngInput(isValidCoord(activeRequest.lng, -180, 180) ? String(activeRequest.lng) : '');
  }, [
    activeRequest?.lat,
    activeRequest?.lng,
    activeRequest?.locationLabel,
    stagedLocation,
    manualModeOpen,
  ]);

  const handleDetectMyLocation = () => {
    if (!activeRequest || gpsState === 'waiting' || confirmingSave) return;

    setGpsErrorDetail(null);
    setSaveErrorMessage(null);
    setSaveSuccessMessage(null);
    setManualValidationError(null);

    if (!('geolocation' in navigator)) {
      setGpsState('unavailable');
      setGpsErrorDetail(
        'Geolocation is not supported by this browser. Use "Use Manual Location" or click on the map to set the patient location.'
      );
      setManualModeOpen(true);
      return;
    }

    setGpsState('waiting');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const rawLat = position.coords.latitude;
        const rawLng = position.coords.longitude;
        if (!isValidLatLng(rawLat, rawLng)) {
          setGpsState('unavailable');
          setGpsErrorDetail(
            'Browser returned invalid GPS coordinates. Click "Retry Location" or enter coordinates manually.'
          );
          return;
        }
        const detectedLat = Number(rawLat.toFixed(5));
        const detectedLng = Number(rawLng.toFixed(5));
        const rawAccuracy = position.coords.accuracy;
        const accuracyMeters =
          typeof rawAccuracy === 'number' && Number.isFinite(rawAccuracy)
            ? Math.max(1, Math.round(rawAccuracy))
            : null;
        const capturedAt = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        const nextLabel = `Browser GPS Fix (${detectedLat.toFixed(5)}, ${detectedLng.toFixed(5)})`;

        setGpsState('detected');
        setGpsErrorDetail(null);
        setStagedLocation({
          lat: detectedLat,
          lng: detectedLng,
          label: nextLabel,
          origin: 'gps',
          accuracyMeters,
          capturedAt,
        });
        setManualLatInput(String(detectedLat));
        setManualLngInput(String(detectedLng));
        setManualAddressInput(nextLabel);
        setCenterOnPinTrigger((n) => n + 1);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsState('permission_denied');
          setGpsErrorDetail(
            'Location permission was denied in your browser. Allow location access and click "Retry Location", or switch to "Use Manual Location".'
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsState('timeout');
          setGpsErrorDetail(
            'Location request timed out before a GPS fix could be obtained. Click "Retry Location" or select "Use Manual Location".'
          );
        } else {
          setGpsState('unavailable');
          setGpsErrorDetail(
            'Current GPS location is unavailable on this device or network. Click "Retry Location" or select "Use Manual Location".'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleStageMapPin = (pinLat: number, pinLng: number, source: 'map_pin') => {
    if (!activeRequest || confirmingSave) return;
    const roundedLat = Number(pinLat.toFixed(5));
    const roundedLng = Number(pinLng.toFixed(5));
    const capturedAt = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const label =
      manualAddressInput.trim() &&
      manualAddressInput.trim() !== activeRequest.locationLabel &&
      !manualAddressInput.trim().startsWith('Browser GPS Fix') &&
      !manualAddressInput.trim().startsWith('Manual Pin')
        ? manualAddressInput.trim()
        : `Manual Pin (${roundedLat.toFixed(4)}, ${roundedLng.toFixed(4)})`;

    setManualLatInput(String(roundedLat));
    setManualLngInput(String(roundedLng));
    setManualAddressInput(label);
    setGpsState('idle');
    setGpsErrorDetail(null);
    setManualValidationError(null);
    setSaveErrorMessage(null);
    setSaveSuccessMessage(null);
    setStagedLocation({
      lat: roundedLat,
      lng: roundedLng,
      label,
      origin: source,
      accuracyMeters: null,
      capturedAt,
    });
  };

  const handleApplyManualEntry = () => {
    if (!activeRequest) return;
    setManualValidationError(null);
    setSaveErrorMessage(null);
    setSaveSuccessMessage(null);

    const trimmedAddr = manualAddressInput.trim();
    const parsedLat = Number(manualLatInput);
    const parsedLng = Number(manualLngInput);

    if (
      !manualLatInput.trim() ||
      !manualLngInput.trim() ||
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      setManualValidationError(
        'Enter valid numeric Latitude (-90 to 90) and Longitude (-180 to 180), or click the map.'
      );
      return;
    }

    const roundedLat = Number(parsedLat.toFixed(5));
    const roundedLng = Number(parsedLng.toFixed(5));
    const resolvedLabel =
      trimmedAddr || `Manual Address (${roundedLat.toFixed(4)}, ${roundedLng.toFixed(4)})`;

    setGpsState('idle');
    setGpsErrorDetail(null);
    setStagedLocation({
      lat: roundedLat,
      lng: roundedLng,
      label: resolvedLabel,
      origin: trimmedAddr ? 'manual_address' : 'manual_coords',
      accuracyMeters: null,
      capturedAt: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
    setCenterOnPinTrigger((n) => n + 1);
  };

  const handleConfirmPatientLocation = async () => {
    if (!activeRequest || confirmingSave) return;
    setSaveErrorMessage(null);
    setSaveSuccessMessage(null);
    setManualValidationError(null);

    // Resolve target coordinates & label from stagedLocation or manual fields if manual panel is open
    let finalLat = stagedLocation ? stagedLocation.lat : activeRequest.lat;
    let finalLng = stagedLocation ? stagedLocation.lng : activeRequest.lng;
    let finalLabel = stagedLocation ? stagedLocation.label : activeRequest.locationLabel;
    let finalSource: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS' =
      'Manual Pin';
    let accuracyToRecord: number | null = stagedLocation?.accuracyMeters ?? null;

    if (manualModeOpen) {
      const parsedLat = Number(manualLatInput);
      const parsedLng = Number(manualLngInput);
      if (
        !manualLatInput.trim() ||
        !manualLngInput.trim() ||
        !Number.isFinite(parsedLat) ||
        !Number.isFinite(parsedLng) ||
        parsedLat < -90 ||
        parsedLat > 90 ||
        parsedLng < -180 ||
        parsedLng > 180
      ) {
        setManualValidationError(
          'Enter valid Latitude (-90 to 90) and Longitude (-180 to 180) before confirming.'
        );
        return;
      }
      if (!manualAddressInput.trim()) {
        setManualValidationError('Enter a street address or location label before confirming.');
        return;
      }
      finalLat = Number(parsedLat.toFixed(5));
      finalLng = Number(parsedLng.toFixed(5));
      finalLabel = manualAddressInput.trim();
      const matchesStagedGps =
        stagedLocation?.origin === 'gps' &&
        Math.abs(finalLat - stagedLocation.lat) < 0.00001 &&
        Math.abs(finalLng - stagedLocation.lng) < 0.00001;
      if (matchesStagedGps) {
        finalSource = 'Live Browser GPS';
        accuracyToRecord = stagedLocation.accuracyMeters;
      } else {
        finalSource = stagedLocation?.origin === 'map_pin' ? 'Manual Pin' : 'Address Lookup';
        accuracyToRecord = null;
      }
    } else if (stagedLocation) {
      finalSource =
        stagedLocation.origin === 'gps'
          ? 'Live Browser GPS'
          : stagedLocation.origin === 'manual_address'
            ? 'Address Lookup'
            : 'Manual Pin';
    } else {
      finalSource = activeRequest.locationSource;
    }

    if (!isValidLatLng(finalLat, finalLng)) {
      setSaveErrorMessage(
        'Patient latitude and longitude are missing or invalid. Detect GPS location or enter valid coordinates before confirming.'
      );
      return;
    }

    setConfirmingSave(true);
    try {
      const res = await api.updateLocation(activeRequest.id, {
        lat: finalLat,
        lng: finalLng,
        locationLabel: finalLabel,
        locationSource: finalSource,
      });
      onStateUpdated(res.state);
      if (accuracyToRecord !== null) {
        setLastSavedAccuracy({
          requestId: activeRequest.id,
          accuracyMeters: accuracyToRecord,
        });
      } else if (lastSavedAccuracy?.requestId === activeRequest.id) {
        setLastSavedAccuracy(null);
      }
      setStagedLocation(null);
      setGpsState('idle');
      setGpsErrorDetail(null);
      setManualModeOpen(false);
      setSaveSuccessMessage(
        `Confirmed patient location for ${activeRequest.id}: ${finalLabel} (${finalLat.toFixed(5)}, ${finalLng.toFixed(5)})${
          accuracyToRecord !== null ? ` · GPS accuracy ±${accuracyToRecord} m` : ''
        }.`
      );
    } catch (err) {
      setSaveErrorMessage(
        (err as Error).message || 'Failed to save confirmed patient location.'
      );
    } finally {
      setConfirmingSave(false);
    }
  };

  if (!activeRequest) {
    return (
      <div className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-bold text-[#0b1f3a]">Live Location Detection</h2>
              <p className="mt-1 text-sm text-slate-600">
                Monitor patient, ambulance, and hospital locations in one place.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshLocations('manual')}
                disabled={refreshStatus === 'loading'}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#163661] disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshStatus === 'loading' ? 'animate-spin' : ''}`}
                />
                <span>{refreshStatus === 'loading' ? 'Refreshing...' : 'Refresh Locations'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAutoRefreshEnabled((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0b1f3a] transition-colors hover:bg-slate-50 whitespace-nowrap"
              >
                {autoRefreshEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5 text-[#dc2626]" />
                    <span>Pause Auto-Refresh</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>Resume Auto-Refresh</span>
                  </>
                )}
              </button>
            </div>
          </div>
          {refreshStatus === 'error' && refreshMessage && (
            <div
              role="alert"
              className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#dc2626]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{refreshMessage}</span>
            </div>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-xs">
          No emergency requests found. Submit an emergency request in Module 1 or click &quot;Refresh Locations&quot; to check for updated records.
        </div>
      </div>
    );
  }

  // Active display coordinates: staged preview if present, otherwise saved active request coordinates
  const displayLat = stagedLocation ? stagedLocation.lat : activeRequest.lat;
  const displayLng = stagedLocation ? stagedLocation.lng : activeRequest.lng;
  const displayLabel = stagedLocation
    ? stagedLocation.label
    : activeRequest.locationLabel || 'Location label unavailable';
  const hasValidConfirmedCoords = isValidLatLng(activeRequest.lat, activeRequest.lng);
  const hasValidDisplayCoords = isValidLatLng(displayLat, displayLng);
  const activeAccuracyMeters =
    stagedLocation?.accuracyMeters ??
    (lastSavedAccuracy?.requestId === activeRequest.id
      ? lastSavedAccuracy.accuracyMeters
      : null);

  // Haversine straight-line distance from confirmed patient location to each hospital
  const nearbyHospitals = [...state.hospitals]
    .map((h) => ({
      hospital: h,
      distanceKm: calculateHaversineKm(activeRequest.lat, activeRequest.lng, h.lat, h.lng),
    }))
    .sort((a, b) => {
      if (a.distanceKm === null && b.distanceKm === null) return 0;
      if (a.distanceKm === null) return 1;
      if (b.distanceKm === null) return -1;
      return a.distanceKm - b.distanceKm;
    });

  // Haversine straight-line distance from active patient coordinates to each ambulance (updates on location change)
  const nearbyAmbulances = [...state.ambulances]
    .map((a) => ({
      ambulance: a,
      distanceKm: calculateHaversineKm(displayLat, displayLng, a.lat, a.lng),
    }))
    .sort((a, b) => {
      if (a.distanceKm === null && b.distanceKm === null) return 0;
      if (a.distanceKm === null) return 1;
      if (b.distanceKm === null) return -1;
      return a.distanceKm - b.distanceKm;
    });

  const formatAmbulanceStatusLabel = (status: Ambulance['status']): string => {
    if (status === 'En Route to Patient') return 'On the Way (En Route to Patient)';
    if (status === 'Transporting') return 'On the Way (Transporting)';
    return status;
  };

  const getAmbulanceUpdatedLabel = (ambulance: Ambulance): string => {
    const linkedReq = ambulance.assignedRequestId
      ? state.requests.find((r) => r.id === ambulance.assignedRequestId)
      : undefined;
    if (linkedReq?.updatedAt) {
      const formattedTime = new Date(linkedReq.updatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      return `${formatRelativeAge(linkedReq.updatedAt)} (${formattedTime})`;
    }
    const syncedTime = new Date(snapshotSyncedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return `Synced ${syncedTime} (Seed record)`;
  };

  const assignedAmbulanceItem = activeRequest.assignedAmbulanceId
    ? nearbyAmbulances.find((item) => item.ambulance.id === activeRequest.assignedAmbulanceId) ??
      null
    : null;

  const primaryAmbulanceItem =
    assignedAmbulanceItem ??
    nearbyAmbulances.find((item) => item.ambulance.status === 'Available') ??
    nearbyAmbulances[0] ??
    null;

  const focusedHospitalItem =
    (focusedHospitalId
      ? nearbyHospitals.find((item) => item.hospital.id === focusedHospitalId)
      : null) ??
    nearbyHospitals[0] ??
    null;

  const acceptingHospitalsCount = state.hospitals.filter(
    (h) => h.acceptanceStatus === 'Accepting'
  ).length;
  const availableAmbulancesCount = state.ambulances.filter(
    (a) => a.status === 'Available'
  ).length;

  const statusMeta = (() => {
    switch (gpsState) {
      case 'waiting':
        return {
          label: 'Waiting for GPS',
          icon: Loader2,
          toneClass: 'border-blue-200 bg-blue-50 text-[#1d4ed8]',
          textClass: 'text-[#1d4ed8]',
          helper: 'Requesting permission & live coordinates from browser...',
          spin: true,
        };
      case 'detected':
        return {
          label: 'Location detected',
          icon: CheckCircle2,
          toneClass: 'border-blue-200 bg-blue-50 text-[#1d4ed8]',
          textClass: 'text-[#1d4ed8]',
          helper:
            activeAccuracyMeters !== null
              ? `Browser GPS fix · Accuracy ±${activeAccuracyMeters} m`
              : 'Browser GPS coordinates received',
          spin: false,
        };
      case 'permission_denied':
        return {
          label: 'Permission denied',
          icon: ShieldAlert,
          toneClass: 'border-red-200 bg-red-50 text-[#dc2626]',
          textClass: 'text-[#dc2626]',
          helper: 'GPS blocked by browser; retry or use manual location',
          spin: false,
        };
      case 'timeout':
        return {
          label: 'Location timed out',
          icon: Clock,
          toneClass: 'border-red-200 bg-red-50 text-[#dc2626]',
          textClass: 'text-[#dc2626]',
          helper: 'GPS fix timed out; retry or enter location manually',
          spin: false,
        };
      case 'unavailable':
        return {
          label: 'Location unavailable',
          icon: AlertCircle,
          toneClass: 'border-red-200 bg-red-50 text-[#dc2626]',
          textClass: 'text-[#dc2626]',
          helper: 'Device GPS unavailable; enter manual location below',
          spin: false,
        };
      default:
        return {
          label: stagedLocation ? 'Manual location staged' : 'Ready for GPS detection',
          icon: stagedLocation ? MapPin : Crosshair,
          toneClass: 'border-slate-200 bg-slate-50 text-[#0b1f3a]',
          textClass: 'text-[#0b1f3a]',
          helper: stagedLocation
            ? 'Preview updated — click Confirm Patient Location to save'
            : `Showing case ${activeRequest.locationSource} coordinates`,
          spin: false,
        };
    }
  })();

  const StatusIcon = statusMeta.icon;
  const hasUnsavedChanges = Boolean(stagedLocation) || manualModeOpen;

  // Honest classification: Live vs Last Known vs Demo Data
  const patientSourceStatus: {
    kind: LocationFreshnessLabel;
    detail: string;
    lastUpdated: string;
  } =
    gpsState === 'detected' && stagedLocation?.origin === 'gps'
      ? {
          kind: 'Live',
          detail: 'Live Browser GPS fix',
          lastUpdated: `${stagedLocation.capturedAt} (just captured)`,
        }
      : stagedLocation
        ? {
            kind: 'Last Known',
            detail: 'Staged manual pin (unsaved)',
            lastUpdated: `${stagedLocation.capturedAt} (preview)`,
          }
        : activeRequest.locationSource === 'Simulated GPS'
          ? {
              kind: 'Demo Data',
              detail: 'Simulated GPS prototype case',
              lastUpdated: formatUpdatedWithAge(activeRequest.updatedAt),
            }
          : {
              kind: 'Last Known',
              detail: `Saved (${activeRequest.locationSource})`,
              lastUpdated: formatUpdatedWithAge(activeRequest.updatedAt),
            };

  const ambulanceSourceStatus: {
    kind: LocationFreshnessLabel;
    detail: string;
    lastUpdated: string;
  } = {
    kind: 'Demo Data',
    detail: primaryAmbulanceItem?.ambulance.assignedRequestId
      ? 'Seeded fleet · simulated dispatch update'
      : 'Seeded fleet coordinates (not live vehicle GPS)',
    lastUpdated: primaryAmbulanceItem
      ? getAmbulanceUpdatedLabel(primaryAmbulanceItem.ambulance)
      : formatClockTime(snapshotSyncedAt),
  };

  const focusedHospitalIsDemo = focusedHospitalItem?.hospital.isDemo !== false;
  const hospitalSourceStatus: {
    kind: LocationFreshnessLabel;
    detail: string;
    lastUpdated: string;
  } = {
    kind: focusedHospitalItem ? (focusedHospitalIsDemo ? 'Demo Data' : 'Last Known') : 'Demo Data',
    detail: focusedHospitalIsDemo
      ? 'Seeded facility coordinates & bed capacity'
      : 'Registered facility coordinates & staff-updated bed capacity',
    lastUpdated: focusedHospitalItem
      ? formatUpdatedWithAge(focusedHospitalItem.hospital.lastUpdated)
      : formatClockTime(snapshotSyncedAt),
  };

  return (
    <div className="space-y-6">
      {/* Header Banner & GPS Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d4ed8]">
              <Crosshair className="h-3.5 w-3.5 text-[#dc2626]" />
              <span>Spatial Telemetry &amp; Patient GPS Verification</span>
            </div>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-[#0b1f3a] sm:text-2xl">
              Live Location Detection
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">
              Monitor patient, ambulance, and hospital locations in one place.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {/* Subtle Location-Themed Header Illustration */}
            <div className="hidden aspect-video w-40 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-[#0b1f3a] shadow-xs sm:block">
              <LocationVisualAsset
                src="/src/assets/images/mediroute_ai_routing_1796794689262.jpg"
                alt="MediRoute spatial map showing patient pin, ambulance route, and hospital beacon"
                fallbackIcon={Navigation}
                className="h-full w-full object-cover"
              />
            </div>

            {/* Live Detection Status Indicator */}
            <div
              className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs sm:min-w-[240px] ${statusMeta.toneClass}`}
            >
              <StatusIcon
                className={`mt-0.5 h-4 w-4 shrink-0 ${statusMeta.spin ? 'animate-spin' : ''}`}
              />
              <div>
                <div className="text-[11px] font-medium text-slate-500">
                  Location Detection Status
                </div>
                <div className={`text-sm font-bold ${statusMeta.textClass}`}>
                  {statusMeta.label}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-600">{statusMeta.helper}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Active Case Selector & GPS / Manual Action Bar */}
        <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="module2-case-select"
              className="text-xs font-semibold text-[#0b1f3a]"
            >
              Active Emergency Case:
            </label>
            <select
              id="module2-case-select"
              value={activeRequest.id}
              onChange={(e) => onSelectRequest(e.target.value)}
              className="min-h-[40px] w-full max-w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] transition-colors focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20 sm:w-auto"
            >
              {state.requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.patientName} ({r.emergencyType})
                </option>
              ))}
            </select>
            <span className="font-mono-tabular text-xs text-slate-600">
              Lat {formatCoord(displayLat, -90, 90)} · Lng {formatCoord(displayLng, -180, 180)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDetectMyLocation}
              disabled={gpsState === 'waiting' || confirmingSave}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1e40af] disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              {gpsState === 'waiting' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Detecting Location...</span>
                </>
              ) : (
                <>
                  <LocateFixed className="h-3.5 w-3.5" />
                  <span>Detect My Location</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDetectMyLocation}
              disabled={gpsState === 'waiting' || confirmingSave}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0b1f3a] transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${gpsState === 'waiting' ? 'animate-spin' : ''}`}
              />
              <span>Retry Location</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setManualModeOpen((prev) => !prev);
                setManualValidationError(null);
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                manualModeOpen
                  ? 'border-[#0b1f3a] bg-[#0b1f3a] text-white'
                  : 'border-slate-200 bg-white text-[#0b1f3a] hover:bg-slate-50'
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Use Manual Location</span>
            </button>

            <button
              type="button"
              onClick={handleConfirmPatientLocation}
              disabled={confirmingSave || gpsState === 'waiting'}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold shadow-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap ${
                hasUnsavedChanges
                  ? 'bg-[#dc2626] text-white hover:bg-[#b91c1c]'
                  : 'bg-[#0b1f3a] text-white hover:bg-[#163661]'
              }`}
            >
              {confirmingSave ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Confirming...</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Confirm Patient Location</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Refresh Locations & Auto-Refresh Controls + Entity Freshness Strip */}
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshLocations('manual')}
                disabled={refreshStatus === 'loading'}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0b1f3a] shadow-xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#1d4ed8] ${
                    refreshStatus === 'loading' ? 'animate-spin' : ''
                  }`}
                />
                <span>{refreshStatus === 'loading' ? 'Refreshing...' : 'Refresh Locations'}</span>
              </button>

              <button
                type="button"
                onClick={() => setAutoRefreshEnabled((prev) => !prev)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  autoRefreshEnabled
                    ? 'border-blue-200 bg-blue-50 text-[#1d4ed8] hover:bg-blue-100/70'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {autoRefreshEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>Pause Auto-Refresh</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>Resume Auto-Refresh</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="font-semibold text-[#0b1f3a]">
                {autoRefreshEnabled ? 'Auto-refresh: Every 15s (Active)' : 'Auto-refresh: Paused'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                Last API sync: {formatClockTime(snapshotSyncedAt)}
              </span>
            </div>
          </div>

          {/* Refresh Loading / Success / Error Feedback */}
          {refreshStatus === 'loading' && refreshMessage && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-medium text-[#1d4ed8]"
            >
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span>{refreshMessage}</span>
            </div>
          )}

          {refreshStatus === 'success' && refreshMessage && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-medium text-emerald-900"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16a34a]" />
              <span>{refreshMessage}</span>
            </div>
          )}

          {refreshStatus === 'error' && refreshMessage && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-[#dc2626]"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{refreshMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleRefreshLocations('manual')}
                className="font-semibold underline hover:text-[#991b1b]"
              >
                Retry Refresh
              </button>
            </div>
          )}

          {/* Clear Source Status Indicators: Live vs Last Known vs Demo Data */}
          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 text-xs md:grid-cols-3">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2 md:border-b-0 md:border-r md:pb-0 md:pr-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Radio className="h-3.5 w-3.5 text-[#dc2626]" />
                  <span>Patient GPS Status</span>
                </div>
                <div className={`mt-0.5 font-bold ${getFreshnessTextClass(patientSourceStatus.kind)}`}>
                  {patientSourceStatus.kind} · {patientSourceStatus.detail}
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                  Updated: {patientSourceStatus.lastUpdated}
                </div>
              </div>
            </div>

            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2 md:border-b-0 md:border-r md:pb-0 md:pr-3">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Database className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  <span>Ambulance Location Status</span>
                </div>
                <div className={`mt-0.5 font-bold ${getFreshnessTextClass(ambulanceSourceStatus.kind)}`}>
                  {ambulanceSourceStatus.kind} · {ambulanceSourceStatus.detail}
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                  Updated: {ambulanceSourceStatus.lastUpdated}
                </div>
              </div>
            </div>

            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Database className="h-3.5 w-3.5 text-[#16a34a]" />
                  <span>Hospital Location Status</span>
                </div>
                <div className={`mt-0.5 font-bold ${getFreshnessTextClass(hospitalSourceStatus.kind)}`}>
                  {hospitalSourceStatus.kind} · {hospitalSourceStatus.detail}
                </div>
                <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                  Updated: {hospitalSourceStatus.lastUpdated}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* GPS Detection Loading Banner */}
        {gpsState === 'waiting' && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-[#0b1f3a]"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#1d4ed8]" />
            <div>
              <span className="font-semibold">Waiting for GPS lock...</span>{' '}
              <span className="text-slate-600">
                Please respond to your browser&apos;s location permission prompt to read current coordinates.
              </span>
            </div>
          </div>
        )}

        {/* GPS Detection Success Banner (when detected & awaiting or ready to confirm) */}
        {gpsState === 'detected' && stagedLocation?.origin === 'gps' && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#1d4ed8]" />
              <div>
                <div className="font-bold text-[#0b1f3a]">
                  Location detected successfully via browser GPS
                </div>
                <div className="mt-0.5 text-slate-700">
                  Latitude{' '}
                  <span className="font-mono-tabular font-semibold">
                    {stagedLocation.lat.toFixed(5)}
                  </span>{' '}
                  · Longitude{' '}
                  <span className="font-mono-tabular font-semibold">
                    {stagedLocation.lng.toFixed(5)}
                  </span>
                  {stagedLocation.accuracyMeters !== null && (
                    <>
                      {' '}
                      · GPS Accuracy{' '}
                      <span className="font-mono-tabular font-semibold text-[#1d4ed8]">
                        ±{stagedLocation.accuracyMeters} m
                      </span>
                    </>
                  )}{' '}
                  · Captured at {stagedLocation.capturedAt}.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleConfirmPatientLocation}
              disabled={confirmingSave}
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#dc2626] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#b91c1c] disabled:opacity-60 whitespace-nowrap"
            >
              {confirmingSave ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Confirm Patient Location</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Graceful GPS Error Banner (Permission Denied, Unavailable, Timeout) */}
        {(gpsState === 'permission_denied' ||
          gpsState === 'unavailable' ||
          gpsState === 'timeout') &&
          gpsErrorDetail && (
            <div
              role="alert"
              className="mt-4 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2.5 text-[#dc2626]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-bold">{statusMeta.label}</div>
                  <p className="mt-0.5 text-slate-700">{gpsErrorDetail}</p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDetectMyLocation}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#dc2626] hover:bg-red-50/70 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Location
                </button>
                <button
                  type="button"
                  onClick={() => setManualModeOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163661] whitespace-nowrap"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Use Manual Location
                </button>
              </div>
            </div>
          )}

        {/* Manual Location Entry Panel */}
        {manualModeOpen && (
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/35 p-4 text-xs sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#0b1f3a]">
                  Manual Patient Location Entry
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Enter a street address or exact latitude/longitude coordinates, or click directly on the map below, then click Confirm Patient Location.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualModeOpen(false)}
                className="text-xs font-semibold text-slate-600 hover:text-[#0b1f3a]"
              >
                Close
              </button>
            </div>

            {manualValidationError && (
              <div
                role="alert"
                className="mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#dc2626]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{manualValidationError}</span>
              </div>
            )}

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <label
                  htmlFor="manual-address-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Address or Location Description
                </label>
                <input
                  id="manual-address-input"
                  type="text"
                  value={manualAddressInput}
                  onChange={(e) => {
                    setManualAddressInput(e.target.value);
                    if (manualValidationError) setManualValidationError(null);
                  }}
                  placeholder="e.g. 1455 Market St, San Francisco"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="manual-lat-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Latitude
                </label>
                <input
                  id="manual-lat-input"
                  type="number"
                  step="0.0001"
                  value={manualLatInput}
                  onChange={(e) => {
                    setManualLatInput(e.target.value);
                    if (manualValidationError) setManualValidationError(null);
                  }}
                  placeholder="37.7749"
                  className="font-mono-tabular w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="manual-lng-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Longitude
                </label>
                <input
                  id="manual-lng-input"
                  type="number"
                  step="0.0001"
                  value={manualLngInput}
                  onChange={(e) => {
                    setManualLngInput(e.target.value);
                    if (manualValidationError) setManualValidationError(null);
                  }}
                  placeholder="-122.4194"
                  className="font-mono-tabular w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleApplyManualEntry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#1d4ed8] hover:bg-blue-50 whitespace-nowrap"
              >
                <MapPin className="h-3.5 w-3.5" />
                Preview on Map
              </button>

              <button
                type="button"
                onClick={handleConfirmPatientLocation}
                disabled={confirmingSave}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#dc2626] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#b91c1c] disabled:opacity-60 whitespace-nowrap"
              >
                {confirmingSave ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Saving Location...</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Confirm Patient Location</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Backend Save Confirmation / Error Feedback */}
      {saveSuccessMessage && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-950"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{saveSuccessMessage}</span>
        </div>
      )}

      {saveErrorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#dc2626]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{saveErrorMessage}</span>
        </div>
      )}

      {/* Three Summary Cards: Patient Location, Ambulance Location, Nearby Hospitals */}
      <section aria-label="Location Summary Cards" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Card 1: Patient Location */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#dc2626]">
                    <MapPinned className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#dc2626]">
                      Patient Location
                    </div>
                    <h3 className="truncate text-sm font-bold text-[#0b1f3a]">
                      {activeRequest.patientName}
                    </h3>
                  </div>
                </div>
                <span className="font-mono-tabular mt-1.5 inline-block text-[11px] font-semibold text-slate-500">
                  {activeRequest.id}
                  {stagedLocation
                    ? ' · Unsaved Preview'
                    : activeRequest.locationSource === 'Simulated GPS'
                      ? ' · Demo Data'
                      : ''}
                </span>
              </div>

              <div className="aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <LocationVisualAsset
                  src="/src/assets/images/module1_gps_pin_1796795709932.jpg"
                  alt="3D crimson patient GPS pin over medical blue map grid"
                  fallbackIcon={UserRound}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <p className="mt-3 flex items-start gap-1.5 text-xs font-medium text-slate-700">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#dc2626]" />
              <span>{displayLabel}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {activeRequest.severity} · {activeRequest.emergencyType}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Latitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {formatCoord(displayLat, -90, 90)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Longitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {formatCoord(displayLng, -180, 180)}
              </div>
            </div>
            <div className="col-span-2 mt-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <LocateFixed className="h-3 w-3 text-[#1d4ed8]" />
                <span>GPS Accuracy</span>
              </span>
              <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                {activeAccuracyMeters !== null
                  ? `±${activeAccuracyMeters} meters`
                  : 'Not provided (case/manual pin)'}
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Data Source Status</span>
              <span className={`text-right font-semibold ${getFreshnessTextClass(patientSourceStatus.kind)}`}>
                {patientSourceStatus.kind} · {statusMeta.label}
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Last Updated</span>
              <span className="font-mono-tabular text-right text-slate-600">
                {patientSourceStatus.lastUpdated}
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Ambulance Location */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#1d4ed8]">
                    <AmbulanceIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#1d4ed8]">
                      Ambulance Location
                    </div>
                    <h3 className="truncate text-sm font-bold text-[#0b1f3a]">
                      {primaryAmbulanceItem
                        ? `${primaryAmbulanceItem.ambulance.id} · ${primaryAmbulanceItem.ambulance.callsign}`
                        : 'No Fleet Units'}
                    </h3>
                  </div>
                </div>
                <span className="font-mono-tabular mt-1.5 inline-block text-[11px] font-semibold text-[#1d4ed8]">
                  {availableAmbulancesCount}/{state.ambulances.length} Units Available · Demo Data
                </span>
              </div>

              <div className="aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <LocationVisualAsset
                  src="/src/assets/images/module1_ambulance_header_1796795711020.jpg"
                  alt="3D white, navy blue, and red emergency ambulance unit"
                  fallbackIcon={AmbulanceIcon}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            {primaryAmbulanceItem ? (
              <>
                <p className="mt-3 flex items-start gap-1.5 text-xs font-medium text-slate-700">
                  <Navigation className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1d4ed8]" />
                  <span>{primaryAmbulanceItem.ambulance.locationLabel}</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Status: <span className="font-semibold text-[#0b1f3a]">{formatAmbulanceStatusLabel(primaryAmbulanceItem.ambulance.status)}</span>{' '}
                  · {primaryAmbulanceItem.ambulance.type}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Location updated: {getAmbulanceUpdatedLabel(primaryAmbulanceItem.ambulance)} · Simulated prototype coordinates
                </p>
              </>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                No ambulance coordinates currently registered.
              </p>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Latitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {primaryAmbulanceItem
                  ? formatCoord(primaryAmbulanceItem.ambulance.lat, -90, 90)
                  : 'Unavailable'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Longitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {primaryAmbulanceItem
                  ? formatCoord(primaryAmbulanceItem.ambulance.lng, -180, 180)
                  : 'Unavailable'}
              </div>
            </div>
            <div className="col-span-2 mt-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <RouteIcon className="h-3 w-3 text-[#1d4ed8]" />
                <span>Straight-line distance (Haversine)</span>
              </span>
              <span className="font-mono-tabular font-semibold text-[#1d4ed8]">
                {primaryAmbulanceItem
                  ? formatDistanceKm(primaryAmbulanceItem.distanceKm)
                  : 'Unavailable'}
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Data Source Status</span>
              <span className={`text-right font-semibold ${getFreshnessTextClass(ambulanceSourceStatus.kind)}`}>
                {ambulanceSourceStatus.kind} · Simulated fleet
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Last Updated</span>
              <span className="font-mono-tabular text-right text-slate-600">
                {ambulanceSourceStatus.lastUpdated}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Nearby Hospitals */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0b1f3a] text-white">
                    <HospitalIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0b1f3a]">
                      Nearby Hospitals
                    </div>
                    <h3 className="truncate text-sm font-bold text-[#0b1f3a]">
                      {focusedHospitalItem
                        ? focusedHospitalItem.hospital.name
                        : 'No Hospitals Found'}
                    </h3>
                  </div>
                </div>
                <span className="font-mono-tabular mt-1.5 inline-block text-[11px] font-semibold text-[#0b1f3a]">
                  {acceptingHospitalsCount}/{state.hospitals.length} Accepting Care · Demo Data
                </span>
              </div>

              <div className="aspect-video w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <LocationVisualAsset
                  src="/src/assets/images/mediroute_hospital_icu_1796794689818.jpg"
                  alt="3D smart hospital medical center with emergency ambulance bays"
                  fallbackIcon={HospitalIcon}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            {focusedHospitalItem ? (
              <>
                <p className="mt-3 flex items-start gap-1.5 text-xs font-medium text-slate-700">
                  <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0b1f3a]" />
                  <span>{focusedHospitalItem.hospital.address}</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {focusedHospitalItem.hospital.acceptanceStatus} ·{' '}
                  {focusedHospitalItem.hospital.availableGeneralBeds} General /{' '}
                  {focusedHospitalItem.hospital.availableIcuBeds} ICU beds open
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {focusedHospitalItem.hospital.isDemo !== false ? 'Demo Data' : 'Facility Registered'} · Updated{' '}
                  {formatUpdatedWithAge(focusedHospitalItem.hospital.lastUpdated)}
                </p>
              </>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                No hospital coordinates loaded in the network.
              </p>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Latitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {focusedHospitalItem
                  ? formatCoord(focusedHospitalItem.hospital.lat, -90, 90)
                  : 'Unavailable'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Longitude</div>
              <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                {focusedHospitalItem
                  ? formatCoord(focusedHospitalItem.hospital.lng, -180, 180)
                  : 'Unavailable'}
              </div>
            </div>
            <div className="col-span-2 mt-1 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <RouteIcon className="h-3 w-3 text-[#0b1f3a]" />
                <span>Straight-line distance (confirmed)</span>
              </span>
              <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                {focusedHospitalItem
                  ? formatDistanceKm(focusedHospitalItem.distanceKm)
                  : 'Unavailable'}
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Data Source Status</span>
              <span className={`text-right font-semibold ${getFreshnessTextClass(hospitalSourceStatus.kind)}`}>
                {hospitalSourceStatus.kind} ·{' '}
                {focusedHospitalIsDemo ? 'Seeded facility data' : 'Facility Registered'}
              </span>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-500">Last Updated</span>
              <span className="font-mono-tabular text-right text-slate-600">
                {hospitalSourceStatus.lastUpdated}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Map + Proximity Matrices */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                  Interactive Emergency Spatial Map
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Filter map markers or click any pin for coordinates and details. Ambulance and hospital positions are seeded Demonstration Data (not live vehicle GPS telemetry).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (entityFilter === 'ambulances' || entityFilter === 'hospitals') {
                      setEntityFilter('all');
                    }
                    setCenterOnPatientTrigger((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#dc2626] transition-colors hover:bg-red-100 whitespace-nowrap"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  Center on Patient
                </button>
                <button
                  type="button"
                  onClick={() => setFitAllMarkersTrigger((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0b1f3a] transition-colors hover:bg-slate-50 whitespace-nowrap"
                >
                  <Maximize2 className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  Fit All Markers
                </button>
                <button
                  type="button"
                  onClick={() => setMapClickEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    mapClickEnabled
                      ? 'border-blue-200 bg-blue-50 text-[#1d4ed8]'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {mapClickEnabled ? 'Map Pin Click: On' : 'Map Pin Click: Off'}
                </button>
              </div>
            </div>

            {/* Map & Directory Entity Filters */}
            <div
              role="group"
              aria-label="Map marker filters"
              className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1.5"
            >
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { key: 'all', label: 'Show All' },
                    { key: 'patient', label: 'Patient' },
                    { key: 'ambulances', label: `Ambulances (${state.ambulances.length})` },
                    { key: 'hospitals', label: `Hospitals (${state.hospitals.length})` },
                  ] as const
                ).map((item) => {
                  const isActive = entityFilter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setEntityFilter(item.key)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#0b1f3a] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-white hover:text-[#0b1f3a]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <span className="px-2 text-[11px] font-medium text-slate-500">
                Straight-line distance (Haversine · not road distance)
              </span>
            </div>

            <LeafletMap
              hospitals={state.hospitals}
              ambulances={state.ambulances}
              requests={state.requests}
              selectedRequest={activeRequest}
              selectedHospitalId={focusedHospitalId}
              selectedAmbulanceId={focusedAmbulanceId}
              distinctEntityTheme={true}
              showPatient={entityFilter === 'all' || entityFilter === 'patient'}
              showAmbulances={entityFilter === 'all' || entityFilter === 'ambulances'}
              showHospitals={entityFilter === 'all' || entityFilter === 'hospitals'}
              confirmedPatientCoords={
                hasValidConfirmedCoords
                  ? { lat: activeRequest.lat, lng: activeRequest.lng }
                  : null
              }
              patientCoordsForAmbulances={
                hasValidDisplayCoords ? { lat: displayLat, lng: displayLng } : null
              }
              snapshotUpdatedAt={snapshotSyncedAt}
              interactivePinMode={mapClickEnabled}
              draggablePin={Boolean(stagedLocation)}
              customPin={
                stagedLocation && isValidLatLng(stagedLocation.lat, stagedLocation.lng)
                  ? { lat: stagedLocation.lat, lng: stagedLocation.lng }
                  : null
              }
              customPinLabel={
                stagedLocation?.origin === 'gps'
                  ? `Patient GPS (${stagedLocation.label})`
                  : stagedLocation
                    ? `Patient Pin (${stagedLocation.label})`
                    : 'Selected Patient Location'
              }
              centerOnPinTrigger={centerOnPinTrigger}
              centerOnPatientTrigger={centerOnPatientTrigger}
              fitAllMarkersTrigger={fitAllMarkersTrigger}
              onSelectHospital={(id) => setFocusedHospitalId(id)}
              onSelectAmbulance={(id) => setFocusedAmbulanceId(id)}
              onSelectRequest={(id) => onSelectRequest(id)}
              onMapClick={(lat, lng) => handleStageMapPin(lat, lng, 'map_pin')}
              onPinDragEnd={(lat, lng) => handleStageMapPin(lat, lng, 'map_pin')}
              heightClass="h-[420px] sm:h-[500px] xl:h-[540px]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-slate-700">
                <span className="font-semibold text-[#0b1f3a]">
                  {stagedLocation ? 'Staged Preview:' : 'Confirmed Patient Pin:'}
                </span>
                <span className="font-mono-tabular text-[#1d4ed8]">
                  Lat {formatCoord(displayLat, -90, 90)} · Lng {formatCoord(displayLng, -180, 180)}
                </span>
                {activeAccuracyMeters !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-slate-600">
                      Accuracy ±{activeAccuracyMeters} m
                    </span>
                  </>
                )}
              </div>
              {stagedLocation ? (
                <button
                  type="button"
                  onClick={handleConfirmPatientLocation}
                  disabled={confirmingSave}
                  className="inline-flex items-center gap-1 rounded-md bg-[#dc2626] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#b91c1c] disabled:opacity-60 whitespace-nowrap"
                >
                  <Check className="h-3 w-3" />
                  {confirmingSave ? 'Saving...' : 'Confirm Patient Location'}
                </button>
              ) : (
                <span className={`font-semibold ${statusMeta.textClass}`}>{statusMeta.label}</span>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-6 xl:col-span-5">
          {/* Patient Confirmed Details when Patient filter is selected */}
          {entityFilter === 'patient' && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <MapPinned className="h-4 w-4 text-[#dc2626]" />
                  <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                    Confirmed Patient Coordinates
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEntityFilter('all')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Show All Entities
                </button>
              </div>
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500">Patient &amp; Case ID</div>
                  <div className="font-bold text-[#0b1f3a]">
                    {activeRequest.patientName} ({activeRequest.id})
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Confirmed Location Address</div>
                  <div className="font-medium text-slate-700">{activeRequest.locationLabel}</div>
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-2.5">
                  <div>
                    <div className="text-[11px] text-slate-500">Confirmed Latitude</div>
                    <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                      {formatCoord(activeRequest.lat, -90, 90)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Confirmed Longitude</div>
                    <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                      {formatCoord(activeRequest.lng, -180, 180)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
                  <span>
                    Source:{' '}
                    <span
                      className={`font-semibold ${getFreshnessTextClass(
                        activeRequest.locationSource === 'Simulated GPS' ? 'Demo Data' : 'Last Known'
                      )}`}
                    >
                      {activeRequest.locationSource === 'Simulated GPS'
                        ? 'Demo Data (Simulated GPS)'
                        : `Last Known (${activeRequest.locationSource})`}
                    </span>
                  </span>
                  <span className="font-mono-tabular">
                    Updated {formatUpdatedWithAge(activeRequest.updatedAt)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Distance to Hospitals */}
          {(entityFilter === 'all' || entityFilter === 'hospitals') && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <HospitalIcon className="h-4 w-4 text-[#16a34a]" />
                  <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                    Hospital Locations &amp; Coordinates
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <RouteIcon className="h-3.5 w-3.5 text-[#16a34a]" />
                  Straight-line distance · Seeded &amp; Registered Facilities
                </span>
              </div>
              {!hasValidConfirmedCoords && (
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  Confirmed patient coordinates are missing or invalid — distances marked Unavailable until a valid patient location is confirmed.
                </div>
              )}
              {nearbyHospitals.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No hospital records available in the database.
                </p>
              ) : (
                <div
                  className={`divide-y divide-slate-100 overflow-y-auto pr-1 ${
                    entityFilter === 'hospitals' ? 'max-h-[520px]' : 'max-h-[290px]'
                  }`}
                >
                  {nearbyHospitals.map(({ hospital, distanceKm }) => {
                    const isSelected = focusedHospitalId === hospital.id;
                    const hospitalHasCoords = isValidLatLng(hospital.lat, hospital.lng);
                    return (
                      <button
                        type="button"
                        key={hospital.id}
                        onClick={() => setFocusedHospitalId(hospital.id)}
                        className={`flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2.5 text-left text-xs transition-colors ${
                          isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-[#0b1f3a]">
                            {hospital.name}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-600">
                            {hospital.address}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            <span
                              className={
                                hospital.acceptanceStatus === 'Accepting'
                                  ? 'font-medium text-[#16a34a]'
                                  : hospital.acceptanceStatus === 'Conditional'
                                    ? 'font-medium text-[#ea580c]'
                                    : 'font-medium text-[#dc2626]'
                              }
                            >
                              {hospital.acceptanceStatus}
                            </span>{' '}
                            · {hospital.availableGeneralBeds} Gen / {hospital.availableIcuBeds} ICU
                            {' · '}
                            <span className={hospital.isDemo !== false ? 'text-amber-800' : 'text-[#0284c7] font-medium'}>
                              {hospital.isDemo !== false ? 'Demo Data' : 'Registered'}
                            </span>
                            {' · Updated '}
                            {formatUpdatedWithAge(hospital.lastUpdated)}
                          </div>
                          <div className="font-mono-tabular mt-0.5 text-[11px] text-[#1d4ed8]">
                            {hospitalHasCoords
                              ? `Lat ${formatCoord(hospital.lat, -90, 90)} · Lng ${formatCoord(hospital.lng, -180, 180)}`
                              : 'Coordinates missing or invalid'}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                            {formatDistanceKm(distanceKm)}
                          </div>
                          <div className="text-[10px] text-slate-500">Straight-line distance</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Distance to Ambulances */}
          {(entityFilter === 'all' || entityFilter === 'ambulances') && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <AmbulanceIcon className="h-4 w-4 text-[#1d4ed8]" />
                  <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                    Ambulance Fleet Locations
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                  <RouteIcon className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  Straight-line distance · {availableAmbulancesCount} Available
                </span>
              </div>
              {!hasValidDisplayCoords && (
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  Patient coordinates are missing or invalid — ambulance straight-line distances cannot be computed until valid coordinates are provided.
                </div>
              )}
              {stagedLocation && hasValidDisplayCoords && (
                <div className="mb-2.5 text-[11px] font-medium text-[#1d4ed8]">
                  Showing straight-line distances from staged preview location (confirm to update hospital distances too).
                </div>
              )}
              {nearbyAmbulances.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No ambulance records available in the database.
                </p>
              ) : (
                <div
                  className={`divide-y divide-slate-100 overflow-y-auto pr-1 ${
                    entityFilter === 'ambulances' ? 'max-h-[520px]' : 'max-h-[290px]'
                  }`}
                >
                  {nearbyAmbulances.map(({ ambulance, distanceKm }) => {
                    const isSelected = focusedAmbulanceId === ambulance.id;
                    const isAssigned = activeRequest.assignedAmbulanceId === ambulance.id;
                    const statusLabel = formatAmbulanceStatusLabel(ambulance.status);
                    const updatedLabel = getAmbulanceUpdatedLabel(ambulance);
                    const ambulanceHasCoords = isValidLatLng(ambulance.lat, ambulance.lng);
                    return (
                      <button
                        type="button"
                        key={ambulance.id}
                        onClick={() => setFocusedAmbulanceId(ambulance.id)}
                        className={`flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2.5 text-left text-xs transition-colors ${
                          isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#0b1f3a]">
                            <span className="font-mono-tabular text-[#1d4ed8]">{ambulance.id}</span>
                            <span>· {ambulance.callsign}</span>
                            {isAssigned && (
                              <span className="text-[11px] font-semibold text-[#dc2626]">
                                · Assigned Case
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600">
                            <span
                              className={
                                ambulance.status === 'Available'
                                  ? 'font-semibold text-[#16a34a]'
                                  : ambulance.status === 'En Route to Patient' ||
                                      ambulance.status === 'Transporting'
                                    ? 'font-semibold text-[#1d4ed8]'
                                    : 'font-semibold text-[#0b1f3a]'
                              }
                            >
                              {statusLabel}
                            </span>{' '}
                            · {ambulance.locationLabel}
                          </div>
                          <div className="font-mono-tabular mt-0.5 text-[11px] text-[#1d4ed8]">
                            {ambulanceHasCoords
                              ? `Lat ${formatCoord(ambulance.lat, -90, 90)} · Lng ${formatCoord(ambulance.lng, -180, 180)}`
                              : 'Coordinates missing or invalid'}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Updated: {updatedLabel} · Demo Data
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div
                            className={`font-mono-tabular font-bold ${
                              distanceKm === null
                                ? 'text-slate-400'
                                : ambulance.status === 'Available'
                                  ? 'text-[#1d4ed8]'
                                  : isAssigned
                                    ? 'text-[#dc2626]'
                                    : 'text-slate-600'
                            }`}
                          >
                            {formatDistanceKm(distanceKm)}
                          </div>
                          <div className="text-[10px] text-slate-500">Straight-line distance</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
