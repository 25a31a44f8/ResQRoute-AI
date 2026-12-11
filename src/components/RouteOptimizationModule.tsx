import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  Gauge,
  GitBranch,
  Info,
  MapPin,
  Navigation,
  Pause,
  Play,
  RefreshCw,
  Route as RouteIcon,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type {
  AppStateSnapshot,
  EmergencyRequest,
  Module6OptimizationResult,
  RouteLeg,
  RouteOption,
} from '../types/mediroute';
import { api, formatRelativeAge } from '../lib/api';
import { LeafletMap } from './LeafletMap';
import { VisualBanner } from './VisualBanner';

interface RouteOptimizationModuleProps {
  state: AppStateSnapshot;
  selectedRequest: EmergencyRequest | null;
  onSelectRequest: (id: string) => void;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatStepDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function formatStepDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  return `${Math.round(seconds / 60)} min`;
}

function toLeafletRouteLeg(opt: RouteOption | null): RouteLeg | null {
  if (!opt || opt.coordinates.length < 2) return null;
  return {
    coordinates: opt.coordinates,
    distanceKm: opt.roadDistanceKm,
    durationMinutes: opt.durationMinutes,
    source: opt.source,
  };
}

function ImageWithFallback({
  src,
  alt,
  className,
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0b1f3a] to-[#1d4ed8] p-3 text-center text-white ${className ?? ''}`}
      >
        <Navigation className="h-6 w-6 text-sky-200" />
        <span className="mt-1 text-[11px] font-semibold text-sky-100">{fallbackTitle}</span>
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

export function RouteOptimizationModule({
  state,
  selectedRequest,
  onSelectRequest,
  onStateUpdated,
}: RouteOptimizationModuleProps) {
  const activeRequest =
    selectedRequest ?? state.requests.find((r) => r.stage < 8) ?? state.requests[0] ?? null;

  const [optimization, setOptimization] = useState<Module6OptimizationResult | null>(null);
  const [deviationEvents, setDeviationEvents] = useState(state.routeDeviationEvents ?? []);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [switchBanner, setSwitchBanner] = useState<string | null>(null);
  const [switchingHospitalId, setSwitchingHospitalId] = useState<string | null>(null);

  // Route selection state per leg
  const [activeLegTab, setActiveLegTab] = useState<'ambulance-to-patient' | 'patient-to-hospital'>(
    'patient-to-hospital'
  );
  const [selectedAmbRouteId, setSelectedAmbRouteId] = useState<string>('recommended');
  const [selectedHospRouteId, setSelectedHospRouteId] = useState<string>('recommended');
  const [previewAltHospId, setPreviewAltHospId] = useState<string | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);

  // Auto-refresh & deviation controls
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(false);
  const [deviationThresholdKm, setDeviationThresholdKm] = useState<number>(0.35);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  // Map focus triggers
  const [focusRouteTrigger, setFocusRouteTrigger] = useState(0);
  const [centerPatientTrigger, setCenterPatientTrigger] = useState(0);
  const [focusAmbTrigger, setFocusAmbTrigger] = useState<{ id: string; seq: number } | null>(null);
  const [focusHospTrigger, setFocusHospTrigger] = useState<{ id: string; seq: number } | null>(null);

  const lastSignatureRef = useRef<string | null>(null);

  const assignedAmbulance = activeRequest?.assignedAmbulanceId
    ? state.ambulances.find((a) => a.id === activeRequest.assignedAmbulanceId) ?? null
    : null;
  const selectedHospital = activeRequest?.selectedHospitalId
    ? state.hospitals.find((h) => h.id === activeRequest.selectedHospitalId) ?? null
    : null;

  // Build deterministic signature of coordinates/IDs so periodic auto-refresh skips redundant calls when unchanged
  const routeSignature = activeRequest
    ? [
        activeRequest.id,
        activeRequest.lat,
        activeRequest.lng,
        activeRequest.assignedAmbulanceId ?? 'none',
        assignedAmbulance?.lat ?? 'na',
        assignedAmbulance?.lng ?? 'na',
        activeRequest.selectedHospitalId ?? 'none',
        selectedHospital?.lat ?? 'na',
        selectedHospital?.lng ?? 'na',
        deviationThresholdKm,
      ].join('|')
    : 'none';

  const fetchOptimization = useCallback(
    async (options?: {
      force?: boolean;
      confirmDeviationRecalculation?: boolean;
    }) => {
      if (!activeRequest) return;
      if (!options?.force && lastSignatureRef.current === routeSignature && optimization) {
        return;
      }

      setLoadingRoute(true);
      setErrorMsg(null);
      try {
        const activeLegRoutes =
          activeLegTab === 'ambulance-to-patient'
            ? optimization?.ambulanceToPatient.routes
            : optimization?.patientToHospital.routes;
        const selectedId =
          activeLegTab === 'ambulance-to-patient' ? selectedAmbRouteId : selectedHospRouteId;
        const activeCoords = activeLegRoutes?.find((r) => r.id === selectedId)?.coordinates;

        const res = await api.optimizeModule6Routes({
          requestId: activeRequest.id,
          deviationThresholdKm,
          confirmDeviationRecalculation: options?.confirmDeviationRecalculation,
          activeRouteCoordinates:
            options?.confirmDeviationRecalculation ? undefined : activeCoords,
        });
        setOptimization(res.optimization);
        setDeviationEvents(res.routeDeviationEvents);
        setLastRefreshedAt(res.optimization.evaluatedAt);
        lastSignatureRef.current = routeSignature;
      } catch (err) {
        setErrorMsg((err as Error).message);
      } finally {
        setLoadingRoute(false);
      }
    },
    [
      activeRequest?.id,
      routeSignature,
      deviationThresholdKm,
      activeLegTab,
      selectedAmbRouteId,
      selectedHospRouteId,
    ]
  );

  // Initial load and whenever request/coordinates/hospital/ambulance/threshold change
  useEffect(() => {
    setSelectedAmbRouteId('recommended');
    setSelectedHospRouteId('recommended');
    setPreviewAltHospId(null);
    setActiveStepIndex(0);
    if (activeRequest && !activeRequest.selectedHospitalId && activeRequest.assignedAmbulanceId) {
      setActiveLegTab('ambulance-to-patient');
    } else if (activeRequest?.selectedHospitalId) {
      setActiveLegTab('patient-to-hospital');
    }
    void fetchOptimization({ force: true });
  }, [activeRequest?.id, routeSignature]);

  // Periodic refresh only when enabled, pulling latest state and recalculating ONLY if location/destination changed
  useEffect(() => {
    if (!autoRefreshEnabled || !activeRequest) return;
    const interval = window.setInterval(async () => {
      try {
        const nextState = await api.getState();
        onStateUpdated(nextState);
        const nextReq = nextState.requests.find((r) => r.id === activeRequest.id);
        if (!nextReq) return;
        const nextAmb = nextReq.assignedAmbulanceId
          ? nextState.ambulances.find((a) => a.id === nextReq.assignedAmbulanceId)
          : null;
        const nextHosp = nextReq.selectedHospitalId
          ? nextState.hospitals.find((h) => h.id === nextReq.selectedHospitalId)
          : null;
        const nextSig = [
          nextReq.id,
          nextReq.lat,
          nextReq.lng,
          nextReq.assignedAmbulanceId ?? 'none',
          nextAmb?.lat ?? 'na',
          nextAmb?.lng ?? 'na',
          nextReq.selectedHospitalId ?? 'none',
          nextHosp?.lat ?? 'na',
          nextHosp?.lng ?? 'na',
          deviationThresholdKm,
        ].join('|');

        if (nextSig !== lastSignatureRef.current) {
          const res = await api.optimizeModule6Routes({
            requestId: nextReq.id,
            deviationThresholdKm,
          });
          setOptimization(res.optimization);
          setDeviationEvents(res.routeDeviationEvents);
          setLastRefreshedAt(res.optimization.evaluatedAt);
          lastSignatureRef.current = nextSig;
        }
      } catch (err) {
        setErrorMsg((err as Error).message);
      }
    }, 20_000);

    return () => window.clearInterval(interval);
  }, [autoRefreshEnabled, activeRequest?.id, deviationThresholdKm, onStateUpdated]);

  const ambLeg = optimization?.ambulanceToPatient ?? null;
  const hospLeg = optimization?.patientToHospital ?? null;

  const selectedAmbRoute = useMemo(
    () =>
      ambLeg?.routes.find((r) => r.id === selectedAmbRouteId) ?? ambLeg?.routes[0] ?? null,
    [ambLeg, selectedAmbRouteId]
  );

  const selectedHospRoute = useMemo(
    () =>
      hospLeg?.routes.find((r) => r.id === selectedHospRouteId) ?? hospLeg?.routes[0] ?? null,
    [hospLeg, selectedHospRouteId]
  );

  // Choose which alternative route renders in Orange on the map:
  // If user selected a non-recommended route on the active leg, highlight it or show the alternate option cleanly
  const mapAlternativeRoute = useMemo(() => {
    if (previewAltHospId) {
      const preview = optimization?.alternativeHospitalPreviews.find(
        (p) => p.hospitalId === previewAltHospId
      );
      if (preview?.route) return toLeafletRouteLeg(preview.route);
    }
    const leg = activeLegTab === 'ambulance-to-patient' ? ambLeg : hospLeg;
    const chosenId =
      activeLegTab === 'ambulance-to-patient' ? selectedAmbRouteId : selectedHospRouteId;
    if (!leg || leg.routes.length <= 1) return null;
    const other = leg.routes.find((r) => r.id !== chosenId) ?? leg.routes[1];
    return toLeafletRouteLeg(other ?? null);
  }, [
    previewAltHospId,
    optimization,
    activeLegTab,
    ambLeg,
    hospLeg,
    selectedAmbRouteId,
    selectedHospRouteId,
  ]);

  const activeDisplayedLeg =
    activeLegTab === 'ambulance-to-patient' ? ambLeg : hospLeg;
  const activeChosenRoute =
    activeLegTab === 'ambulance-to-patient' ? selectedAmbRoute : selectedHospRoute;

  // Reset step cursor when selected route changes
  useEffect(() => {
    setActiveStepIndex(0);
  }, [activeLegTab, activeChosenRoute?.id]);

  const navigationMetrics = useMemo(() => {
    if (!activeChosenRoute || activeChosenRoute.steps.length === 0) {
      return {
        currentStep: null,
        remainingMeters: activeChosenRoute ? activeChosenRoute.roadDistanceKm * 1000 : 0,
        remainingSeconds: activeChosenRoute ? activeChosenRoute.durationMinutes * 60 : 0,
      };
    }
    const clampedIdx = Math.min(activeStepIndex, activeChosenRoute.steps.length - 1);
    const remainingSteps = activeChosenRoute.steps.slice(clampedIdx);
    const remainingMeters = remainingSteps.reduce((sum, s) => sum + s.distanceMeters, 0);
    const remainingSeconds = remainingSteps.reduce((sum, s) => sum + s.durationSeconds, 0);
    return {
      currentStep: activeChosenRoute.steps[clampedIdx],
      remainingMeters,
      remainingSeconds,
    };
  }, [activeChosenRoute, activeStepIndex]);

  const handleSelectAlternativeHospital = async (hospitalId: string) => {
    if (!activeRequest) return;
    setSwitchingHospitalId(hospitalId);
    setErrorMsg(null);
    setSwitchBanner(null);
    try {
      const res = await api.switchModule6Hospital({
        requestId: activeRequest.id,
        hospitalId,
        coordinatorName: 'Dispatch Coordinator',
      });
      onStateUpdated(res.state);
      setOptimization(res.optimization);
      setDeviationEvents(res.routeDeviationEvents);
      setLastRefreshedAt(res.optimization.evaluatedAt);
      setPreviewAltHospId(null);
      setActiveLegTab('patient-to-hospital');
      const targetHosp = res.state.hospitals.find((h) => h.id === hospitalId);
      setSwitchBanner(
        `Switched destination for ${activeRequest.id} to ${targetHosp?.name ?? hospitalId}. OSRM routes recalculated (${res.optimization.hospitalAcceptanceStatus}).`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSwitchingHospitalId(null);
    }
  };

  const mapHospitals = useMemo(() => {
    const ids = new Set<string>();
    if (selectedHospital) ids.add(selectedHospital.id);
    if (previewAltHospId) ids.add(previewAltHospId);
    const filtered = state.hospitals.filter((h) => ids.has(h.id));
    return filtered.length > 0 ? filtered : [];
  }, [state.hospitals, selectedHospital, previewAltHospId]);

  const mapAmbulances = useMemo(() => {
    return assignedAmbulance ? [assignedAmbulance] : [];
  }, [assignedAmbulance]);

  if (!activeRequest) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No emergency request found. Create an emergency request in Module 1 to optimize routes.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <VisualBanner
        eyebrow="Module 6 · Corridor & Turn-by-Turn Route Analysis"
        title="Smart Route Optimization"
        subtitle="Find efficient ambulance routes to reach patients and transport them to the selected hospital."
        imageSrc="/src/assets/images/mediroute_ai_routing_1796794689262.jpg"
        imageAlt="Ambulance navigation network connecting pickup corridor and hospital destination"
        metrics={[
          {
            label: 'Assigned Ambulance',
            value: assignedAmbulance?.id ?? 'Unassigned',
          },
          {
            label: 'Target Hospital',
            value: selectedHospital?.id ?? 'Not Selected',
          },
          {
            label: 'Hospital Status',
            value: optimization?.hospitalAcceptanceStatus ?? 'Checking',
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchOptimization({ force: true })}
              disabled={loadingRoute}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163661] disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingRoute ? 'animate-spin' : ''}`} />
              {loadingRoute ? 'Calculating...' : 'Refresh Route'}
            </button>

            <button
              type="button"
              onClick={() => setAutoRefreshEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap ${
                autoRefreshEnabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-[#0b1f3a] hover:bg-slate-50'
              }`}
            >
              {autoRefreshEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause Auto-Refresh (20s)
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Enable Auto-Refresh
                </>
              )}
            </button>
          </div>
        }
      />

      {/* Request Selector & Route Status Bar */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-blue-100 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold text-[#0b1f3a]">
            Active Emergency Request:
          </label>
          <select
            value={activeRequest.id}
            onChange={(e) => onSelectRequest(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
          >
            {state.requests.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} — {r.patientName} ({r.emergencyType} · {r.severity})
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-600">
            Last Route Update:{' '}
            <strong className="font-mono-tabular text-[#0b1f3a]">
              {formatDateTime(lastRefreshedAt ?? optimization?.evaluatedAt)}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-900">
            {optimization?.ambulanceLocationSource === 'Registered Unit'
              ? 'Registered Unit Coords'
              : 'Demo Data · Static OSRM Routing'}
          </span>
        </div>
      </section>

      {/* 4 Summary Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Ambulance to Patient Distance
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
              <RouteIcon className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {loadingRoute && !optimization
              ? 'Calculating...'
              : selectedAmbRoute
                ? `${selectedAmbRoute.roadDistanceKm.toFixed(2)} km`
                : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {selectedAmbRoute
              ? `OSRM road distance${
                  ambLeg?.straightLineDistanceKm !== null &&
                  ambLeg?.straightLineDistanceKm !== undefined
                    ? ` (${ambLeg.straightLineDistanceKm.toFixed(2)} km straight-line)`
                    : ''
                }`
              : ambLeg?.straightLineDistanceKm !== null &&
                  ambLeg?.straightLineDistanceKm !== undefined
                ? `Road route unavailable (${ambLeg.straightLineDistanceKm.toFixed(2)} km straight-line)`
                : ambLeg?.errorReason ?? 'Assign an ambulance in Module 5'}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Estimated Patient Pickup Time
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {loadingRoute && !optimization
              ? 'Calculating...'
              : selectedAmbRoute
                ? `${selectedAmbRoute.durationMinutes} min`
                : 'ETA Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {selectedAmbRoute
              ? 'OSRM static road estimate (traffic unavailable)'
              : 'Road ETA unavailable without OSRM route'}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Patient to Hospital Distance
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#16a34a]">
              <RouteIcon className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#16a34a]">
            {loadingRoute && !optimization
              ? 'Calculating...'
              : selectedHospRoute
                ? `${selectedHospRoute.roadDistanceKm.toFixed(2)} km`
                : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {selectedHospRoute
              ? `OSRM road distance${
                  hospLeg?.straightLineDistanceKm !== null &&
                  hospLeg?.straightLineDistanceKm !== undefined
                    ? ` (${hospLeg.straightLineDistanceKm.toFixed(2)} km straight-line)`
                    : ''
                }`
              : hospLeg?.straightLineDistanceKm !== null &&
                  hospLeg?.straightLineDistanceKm !== undefined
                ? `Road route unavailable (${hospLeg.straightLineDistanceKm.toFixed(2)} km straight-line)`
                : hospLeg?.errorReason ?? 'Select hospital in Module 4'}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Estimated Hospital Arrival Time
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#16a34a]">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#16a34a]">
            {loadingRoute && !optimization
              ? 'Calculating...'
              : selectedHospRoute
                ? `${selectedHospRoute.durationMinutes} min`
                : 'ETA Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {selectedHospRoute
              ? 'OSRM static road estimate (traffic unavailable)'
              : 'Road ETA unavailable without OSRM route'}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#dc2626]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Route Deviation Warning Banner (Red for Warnings) */}
      {optimization?.deviation.status === 'Deviation Detected' && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-300 bg-red-50 px-5 py-4 text-xs text-red-900">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#dc2626]" />
            <div>
              <div className="font-bold text-[#dc2626]">
                Route Deviation Warning (Demo Data · Simulated Ambulance Location)
              </div>
              <div className="mt-0.5">{optimization.deviation.message}</div>
              {optimization.deviation.lastKnownAmbulanceLocation && (
                <div className="font-mono-tabular mt-1 text-[11px] text-red-800">
                  Last Known Location: {optimization.deviation.lastKnownAmbulanceLocation.label} (
                  {optimization.deviation.lastKnownAmbulanceLocation.lat.toFixed(5)},{' '}
                  {optimization.deviation.lastKnownAmbulanceLocation.lng.toFixed(5)}) · Off-route:{' '}
                  {optimization.deviation.distanceFromRouteKm?.toFixed(2)} km
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              void fetchOptimization({ force: true, confirmDeviationRecalculation: true })
            }
            disabled={loadingRoute}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#dc2626] px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingRoute ? 'animate-spin' : ''}`} />
            Recalculate Route
          </button>
        </section>
      )}

      {/* Three Endpoint Cards: 1. Ambulance Current Location, 2. Patient Emergency Location, 3. Selected Hospital Destination */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* 1. Ambulance Current Location */}
        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-start gap-3">
            <div className="h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200">
              <ImageWithFallback
                src="/src/assets/images/module1_gps_pin_1796795709932.jpg"
                alt="Ambulance GPS starting location"
                fallbackTitle="Ambulance GPS"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1d4ed8]">
                <AmbulanceIcon className="h-3.5 w-3.5" />
                1. Ambulance Current Location
              </div>
              {assignedAmbulance ? (
                <>
                  <div className="mt-1 truncate text-sm font-bold text-[#0b1f3a]">
                    {assignedAmbulance.id} ·{' '}
                    {assignedAmbulance.vehicleRegistrationNumber ?? assignedAmbulance.callsign}
                  </div>
                  <div className="text-xs text-slate-600">
                    Driver: {assignedAmbulance.driverName} · Status: {assignedAmbulance.status}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-700">
                    {assignedAmbulance.locationLabel}
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                    Lat {assignedAmbulance.lat.toFixed(5)} · Lng {assignedAmbulance.lng.toFixed(5)}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>
                      Updated:{' '}
                      {assignedAmbulance.lastUpdated
                        ? formatRelativeAge(assignedAmbulance.lastUpdated)
                        : 'Demo baseline'}
                    </span>
                    <span>·</span>
                    <span className="font-medium text-amber-800">
                      {assignedAmbulance.isDemo !== false ? 'Demo Data' : 'Registered Unit'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="mt-1.5 text-xs text-slate-600">
                  No ambulance assigned to {activeRequest.id} in Module 5 yet. Assign an ambulance to compute the pickup route.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. Patient Emergency Location */}
        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-[#dc2626]">
              <UserCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#dc2626]">
                <MapPin className="h-3.5 w-3.5" />
                2. Patient Emergency Location
              </div>
              <div className="mt-1 truncate text-sm font-bold text-[#0b1f3a]">
                {activeRequest.patientName} ({activeRequest.id})
              </div>
              <div className="text-xs text-slate-600">
                {activeRequest.emergencyType} · {activeRequest.severity}
              </div>
              <div className="mt-1 truncate text-xs text-slate-700">
                {activeRequest.locationLabel}
              </div>
              <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                Lat {activeRequest.lat.toFixed(5)} · Lng {activeRequest.lng.toFixed(5)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Location Source: {activeRequest.locationSource} (Module 2)
              </div>
            </div>
          </div>
        </div>

        {/* 3. Selected Hospital Destination */}
        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-start gap-3">
            <div className="h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200">
              <ImageWithFallback
                src="/src/assets/images/module3_hospital_building_1796798348616.jpg"
                alt="Selected hospital destination building"
                fallbackTitle="Hospital"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#16a34a]">
                <Building2 className="h-3.5 w-3.5" />
                3. Selected Hospital Destination
              </div>
              {selectedHospital ? (
                <>
                  <div className="mt-1 truncate text-sm font-bold text-[#0b1f3a]">
                    {selectedHospital.name}
                  </div>
                  <div className="truncate text-xs text-slate-600">{selectedHospital.address}</div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                    Lat {selectedHospital.lat.toFixed(5)} · Lng {selectedHospital.lng.toFixed(5)}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                    {optimization?.hospitalAcceptanceConfirmed ? (
                      <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" />
                        Accepted (Confirmed in Module 4)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                        <AlertTriangle className="h-3 w-3" />
                        {optimization?.hospitalAcceptanceStatus ?? 'Acceptance Pending'} (Not Confirmed)
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="mt-1.5 text-xs text-slate-600">
                  No destination hospital selected in Module 4 yet. Recommended hospitals are not treated as confirmed destinations until explicitly selected.
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main Interactive Map + Right Panels */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Interactive Route Map (8 columns) */}
        <div className="space-y-4 xl:col-span-8">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-[#0b1f3a]" />
                <h2 className="text-base font-bold text-[#0b1f3a]">
                  Interactive Multi-Leg Route Map
                </h2>
                {loadingRoute && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1d4ed8]">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Calculating OSRM routes...
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFocusRouteTrigger((n) => n + 1)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0b1f3a] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#163661]"
                >
                  <RouteIcon className="h-3 w-3" />
                  Focus Entire Route
                </button>
                <button
                  type="button"
                  disabled={!assignedAmbulance}
                  onClick={() =>
                    assignedAmbulance &&
                    setFocusAmbTrigger((prev) => ({
                      id: assignedAmbulance.id,
                      seq: (prev?.seq ?? 0) + 1,
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0b1f3a] hover:bg-slate-50 disabled:opacity-50"
                >
                  <Crosshair className="h-3 w-3 text-[#1d4ed8]" />
                  Focus Ambulance
                </button>
                <button
                  type="button"
                  onClick={() => setCenterPatientTrigger((n) => n + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0b1f3a] hover:bg-slate-50"
                >
                  <MapPin className="h-3 w-3 text-[#dc2626]" />
                  Focus Patient
                </button>
                <button
                  type="button"
                  disabled={!selectedHospital}
                  onClick={() =>
                    selectedHospital &&
                    setFocusHospTrigger((prev) => ({
                      id: selectedHospital.id,
                      seq: (prev?.seq ?? 0) + 1,
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0b1f3a] hover:bg-slate-50 disabled:opacity-50"
                >
                  <Building2 className="h-3 w-3 text-[#16a34a]" />
                  Focus Hospital
                </button>
              </div>
            </div>

            <LeafletMap
              hospitals={mapHospitals}
              ambulances={mapAmbulances}
              requests={[activeRequest]}
              selectedRequest={activeRequest}
              selectedHospitalId={selectedHospital?.id ?? null}
              selectedAmbulanceId={assignedAmbulance?.id ?? null}
              primaryRoute={toLeafletRouteLeg(selectedHospRoute)}
              secondaryRoute={toLeafletRouteLeg(selectedAmbRoute)}
              alternativeRoute={mapAlternativeRoute}
              routeOptimizationMode={true}
              confirmedPatientCoords={{ lat: activeRequest.lat, lng: activeRequest.lng }}
              patientCoordsForAmbulances={{ lat: activeRequest.lat, lng: activeRequest.lng }}
              focusRouteTrigger={focusRouteTrigger}
              centerOnPatientTrigger={centerPatientTrigger}
              focusAmbulanceTrigger={focusAmbTrigger}
              focusHospitalTrigger={focusHospTrigger}
              heightClass="h-[460px]"
            />
          </div>

          {/* 4. Recommended Route & 5. Alternative Routes Comparison */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200">
                  <ImageWithFallback
                    src="/src/assets/images/module6_road_navigation_1796806718607.jpg"
                    alt="Road navigation route optimization"
                    fallbackTitle="Route Options"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0b1f3a]">
                    4 &amp; 5. Recommended Route &amp; Alternative Routes
                  </h2>
                  <p className="text-xs text-slate-500">
                    Compares real OSRM road paths for each route leg. If OSRM returns only one drivable path, no artificial alternatives are created.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setActiveLegTab('ambulance-to-patient')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    activeLegTab === 'ambulance-to-patient'
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ambulance → Patient ({ambLeg?.routes.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveLegTab('patient-to-hospital')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    activeLegTab === 'patient-to-hospital'
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Patient → Hospital ({hospLeg?.routes.length ?? 0})
                </button>
              </div>
            </div>

            {!activeDisplayedLeg?.available ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                <div className="font-semibold">
                  {activeLegTab === 'ambulance-to-patient'
                    ? 'Ambulance → Patient route unavailable'
                    : 'Patient → Hospital route unavailable'}
                </div>
                <p className="mt-1">
                  {activeDisplayedLeg?.errorReason ??
                    'Required coordinates or OSRM routing results are currently unavailable.'}
                </p>
                {activeDisplayedLeg?.straightLineDistanceKm !== null &&
                  activeDisplayedLeg?.straightLineDistanceKm !== undefined && (
                    <p className="font-mono-tabular mt-1.5 font-semibold">
                      Straight-line distance (Haversine):{' '}
                      {activeDisplayedLeg.straightLineDistanceKm.toFixed(2)} km (not road distance)
                    </p>
                  )}
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                {activeDisplayedLeg.routes.map((opt) => {
                  const chosenId =
                    activeLegTab === 'ambulance-to-patient'
                      ? selectedAmbRouteId
                      : selectedHospRouteId;
                  const isSelected = (chosenId || 'recommended') === opt.id;
                  const isRec = opt.isRecommended;

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPreviewAltHospId(null);
                        if (activeLegTab === 'ambulance-to-patient') {
                          setSelectedAmbRouteId(opt.id);
                        } else {
                          setSelectedHospRouteId(opt.id);
                        }
                      }}
                      className={`flex flex-col justify-between rounded-xl border p-4 text-left transition-colors ${
                        isRec
                          ? isSelected
                            ? 'border-[#16a34a] bg-emerald-50/70'
                            : 'border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50/60'
                          : isSelected
                            ? 'border-[#d97706] bg-amber-50/70'
                            : 'border-amber-200 bg-white hover:bg-amber-50/40'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold ${
                              isRec
                                ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                                : 'border-amber-300 bg-amber-100 text-amber-900'
                            }`}
                          >
                            <GitBranch className="h-3 w-3" />
                            {opt.label}
                          </span>
                          {isSelected && (
                            <span className="text-[11px] font-bold text-[#0b1f3a]">Active</span>
                          )}
                        </div>

                        <div className="font-mono-tabular mt-2.5 text-lg font-bold text-[#0b1f3a]">
                          {opt.roadDistanceKm.toFixed(2)} km · {opt.durationMinutes} min
                        </div>
                        <div className="mt-1 text-[11px] text-slate-600">{opt.reason}</div>
                      </div>

                      <div className="mt-3 border-t border-slate-200/70 pt-2 text-[11px] text-slate-500">
                        {opt.steps.length} navigation step(s) · Click to select on map
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Coordinator Hospital Switch Confirmation Banner */}
            {switchBanner && (
              <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-950">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16a34a]" />
                  <span>{switchBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSwitchBanner(null)}
                  className="text-[11px] font-semibold text-emerald-800 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Alternate Hospital Corridor Comparison & Coordinator Hospital Switch */}
            {(optimization?.alternativeHospitalPreviews.length ?? 0) > 0 && (
              <div className="mt-5 border-t border-slate-200 pt-4">
                <div className="mb-2.5 text-xs font-bold text-[#0b1f3a]">
                  Alternative Suitable Hospitals (Preview or Switch Destination &amp; Recalculate Route)
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {optimization!.alternativeHospitalPreviews.map((alt) => {
                    const isPreviewing = previewAltHospId === alt.hospitalId;
                    return (
                      <div
                        key={alt.hospitalId}
                        className={`rounded-lg border p-3 text-xs ${
                          isPreviewing
                            ? 'border-[#d97706] bg-amber-50/50'
                            : 'border-slate-200 bg-slate-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-[#0b1f3a]">{alt.hospitalName}</div>
                            <div className="text-[11px] text-slate-600">
                              Status: {alt.acceptanceStatus} · Open Beds: {alt.availableGeneralBeds}{' '}
                              Gen / {alt.availableIcuBeds} ICU
                            </div>
                          </div>
                        </div>

                        <div className="font-mono-tabular mt-1.5 text-xs font-semibold text-[#0b1f3a]">
                          {alt.route
                            ? `Road: ${alt.route.roadDistanceKm.toFixed(2)} km · ~${alt.route.durationMinutes} min (est.)`
                            : alt.straightLineDistanceKm !== null
                              ? `Straight-line: ${alt.straightLineDistanceKm.toFixed(2)} km (OSRM unavailable)`
                              : alt.errorReason ?? 'Distance unavailable'}
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {alt.route && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAltHospId(isPreviewing ? null : alt.hospitalId)
                              }
                              className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-50"
                            >
                              {isPreviewing ? 'Hide Map Preview' : 'Preview on Map'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={switchingHospitalId !== null}
                            onClick={() => void handleSelectAlternativeHospital(alt.hospitalId)}
                            className="rounded-md bg-[#0b1f3a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#163661] disabled:opacity-50"
                          >
                            {switchingHospitalId === alt.hospitalId
                              ? 'Switching...'
                              : 'Switch Destination'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column (4 columns): 6. ETA & Traffic, 7. Route Distance, 8. Route Status & Deviation + Turn-by-Turn */}
        <div className="space-y-5 xl:col-span-4">
          {/* 6. Estimated Arrival Time & Traffic Honesty */}
          <div className="rounded-xl border border-blue-100 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-[#1d4ed8]" />
                <h3 className="text-sm font-bold text-[#0b1f3a]">
                  6. Estimated Arrival Time &amp; Traffic
                </h3>
              </div>
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div className="rounded-lg border border-blue-100 bg-sky-50/50 p-3">
                <div className="text-[11px] font-semibold text-[#1d4ed8]">
                  Standard Routing Estimate (OSRM)
                </div>
                <div className="mt-1 space-y-1 font-mono-tabular">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Ambulance → Patient:</span>
                    <strong className="text-[#0b1f3a]">
                      {selectedAmbRoute
                        ? `${selectedAmbRoute.durationMinutes} min`
                        : 'ETA Unavailable'}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Patient → Hospital:</span>
                    <strong className="text-[#0b1f3a]">
                      {selectedHospRoute
                        ? `${selectedHospRoute.durationMinutes} min`
                        : 'ETA Unavailable'}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-amber-950">Traffic-Aware ETA</span>
                  <span className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    {optimization?.trafficStatus.condition ?? 'Traffic Information Unavailable'}
                  </span>
                </div>
                <div className="mt-1.5 text-[11px] text-amber-950">
                  <strong>Traffic data unavailable:</strong>{' '}
                  {optimization?.trafficStatus.note ??
                    'No external live traffic provider is connected. Standard OSRM estimates do not reflect live traffic congestion.'}
                </div>
                <div className="mt-1 text-[10px] text-amber-800">
                  Source: {optimization?.trafficStatus.source ?? 'Not connected'}
                </div>
              </div>
            </div>
          </div>

          {/* 7. Route Distance (Road vs Straight-Line) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <RouteIcon className="h-4 w-4 text-[#0b1f3a]" />
              <h3 className="text-sm font-bold text-[#0b1f3a]">7. Route Distance Comparison</h3>
            </div>

            <div className="mt-3 space-y-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="font-semibold text-[#0b1f3a]">Leg 1 · Ambulance → Patient</div>
                <div className="mt-1 flex justify-between font-mono-tabular">
                  <span className="text-slate-600">Road Distance (OSRM):</span>
                  <strong>
                    {selectedAmbRoute
                      ? `${selectedAmbRoute.roadDistanceKm.toFixed(2)} km`
                      : 'Unavailable'}
                  </strong>
                </div>
                <div className="flex justify-between font-mono-tabular text-[11px] text-slate-500">
                  <span>Straight-Line (Haversine):</span>
                  <span>
                    {ambLeg?.straightLineDistanceKm !== null &&
                    ambLeg?.straightLineDistanceKm !== undefined
                      ? `${ambLeg.straightLineDistanceKm.toFixed(2)} km`
                      : 'Unavailable'}
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="font-semibold text-[#0b1f3a]">Leg 2 · Patient → Hospital</div>
                <div className="mt-1 flex justify-between font-mono-tabular">
                  <span className="text-slate-600">Road Distance (OSRM):</span>
                  <strong>
                    {selectedHospRoute
                      ? `${selectedHospRoute.roadDistanceKm.toFixed(2)} km`
                      : 'Unavailable'}
                  </strong>
                </div>
                <div className="flex justify-between font-mono-tabular text-[11px] text-slate-500">
                  <span>Straight-Line (Haversine):</span>
                  <span>
                    {hospLeg?.straightLineDistanceKm !== null &&
                    hospLeg?.straightLineDistanceKm !== undefined
                      ? `${hospLeg.straightLineDistanceKm.toFixed(2)} km`
                      : 'Unavailable'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 8. Route Status, Updates & Deviation Monitoring */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#0b1f3a]" />
                <h3 className="text-sm font-bold text-[#0b1f3a]">
                  8. Route Status &amp; Deviation Monitor
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-amber-800">Demo Data</span>
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-600">
                  Deviation Threshold:
                </label>
                <select
                  value={deviationThresholdKm}
                  onChange={(e) => setDeviationThresholdKm(Number(e.target.value))}
                  className="font-mono-tabular rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-[#0b1f3a]"
                >
                  <option value={0.25}>0.25 km (250 m)</option>
                  <option value={0.35}>0.35 km (350 m)</option>
                  <option value={0.5}>0.50 km (500 m)</option>
                  <option value={1}>1.00 km (1,000 m)</option>
                </select>
              </div>

              <div
                className={`rounded-lg border p-3 ${
                  optimization?.deviation.status === 'Deviation Detected'
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : optimization?.deviation.status === 'On Route'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <div className="font-bold">
                  {optimization?.deviation.status ?? 'Checking route alignment...'}
                </div>
                <div className="mt-1 text-[11px]">{optimization?.deviation.message}</div>
              </div>

              {deviationEvents.filter((ev) => ev.requestId === activeRequest.id).length > 0 && (
                <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                  <div className="text-[11px] font-semibold text-[#0b1f3a]">
                    Recorded Deviation Events (Demo Data)
                  </div>
                  {deviationEvents
                    .filter((ev) => ev.requestId === activeRequest.id)
                    .slice(0, 3)
                    .map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="font-mono-tabular font-semibold text-[#0b1f3a]">
                          {ev.ambulanceId} · {ev.distanceFromRouteKm.toFixed(2)} km off-route
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatDateTime(ev.createdAt)} ·{' '}
                          {ev.acknowledged ? 'Recalculated' : 'Unacknowledged'}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Route Information & Turn-by-Turn Navigation Instructions Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0b1f3a] text-white">
              <Navigation className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0b1f3a]">
                Route Information &amp; Navigation Instructions
              </h2>
              <p className="text-xs text-slate-500">
                Displays actual OSRM turn-by-turn steps for the selected route ({activeLegTab === 'ambulance-to-patient' ? 'Ambulance → Patient' : 'Patient → Hospital'}). Visual navigation text only — voice navigation is not enabled.
              </p>
            </div>
          </div>

          {activeChosenRoute && (
            <span className="rounded border border-blue-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-[#0b1f3a]">
              Selected: {activeChosenRoute.label}
            </span>
          )}
        </div>

        {!activeChosenRoute ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            Route navigation summary and turn-by-turn instructions are unavailable because no OSRM route could be retrieved for the selected leg.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Route Summary & Next Step Highlight */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-xl border border-blue-100 bg-sky-50/50 p-4 text-xs">
                <div className="font-bold text-[#0b1f3a]">Selected Route Summary</div>
                <div className="mt-2 space-y-1.5">
                  <div>
                    <span className="font-semibold text-slate-600">Starting Location:</span>{' '}
                    <span className="text-[#0b1f3a]">{activeDisplayedLeg?.originLabel}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-600">Destination:</span>{' '}
                    <span className="text-[#0b1f3a]">{activeDisplayedLeg?.destinationLabel}</span>
                  </div>
                  <div className="font-mono-tabular">
                    <span className="font-semibold text-slate-600">Total Road Distance:</span>{' '}
                    <strong className="text-[#0b1f3a]">
                      {activeChosenRoute.roadDistanceKm.toFixed(2)} km
                    </strong>
                  </div>
                  <div className="font-mono-tabular">
                    <span className="font-semibold text-slate-600">Estimated Travel Time:</span>{' '}
                    <strong className="text-[#0b1f3a]">
                      {activeChosenRoute.durationMinutes} min
                    </strong>{' '}
                    <span className="text-slate-500">(static OSRM estimate)</span>
                  </div>
                  <div className="font-mono-tabular">
                    <span className="font-semibold text-slate-600">Route Update Time:</span>{' '}
                    <span>{formatDateTime(lastRefreshedAt ?? optimization?.evaluatedAt)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-900">Next Navigation Instruction</span>
                  {activeChosenRoute.steps.length > 0 && (
                    <span className="font-mono-tabular text-[11px] font-semibold text-emerald-800">
                      Step {activeStepIndex + 1} / {activeChosenRoute.steps.length}
                    </span>
                  )}
                </div>

                {navigationMetrics.currentStep ? (
                  <div className="mt-2 space-y-1.5">
                    <div className="text-sm font-bold text-[#0b1f3a]">
                      {navigationMetrics.currentStep.instruction}
                    </div>
                    <div className="text-slate-700">
                      Road / Street:{' '}
                      <strong>
                        {navigationMetrics.currentStep.roadName ?? 'Unnamed / Not listed by OSRM'}
                      </strong>
                    </div>
                    <div className="font-mono-tabular text-slate-700">
                      Distance for Step:{' '}
                      <strong>
                        {formatStepDistance(navigationMetrics.currentStep.distanceMeters)}
                      </strong>{' '}
                      · Est. {formatStepDuration(navigationMetrics.currentStep.durationSeconds)}
                    </div>
                    <div className="font-mono-tabular border-t border-emerald-200 pt-2 text-[11px] text-emerald-950">
                      Remaining Distance:{' '}
                      <strong>{(navigationMetrics.remainingMeters / 1000).toFixed(2)} km</strong> ·
                      Remaining Est. Time:{' '}
                      <strong>{Math.max(1, Math.round(navigationMetrics.remainingSeconds / 60))} min</strong>
                    </div>

                    <div className="flex items-center gap-2 pt-2">
                      <button
                        type="button"
                        disabled={activeStepIndex <= 0}
                        onClick={() => setActiveStepIndex((i) => Math.max(0, i - 1))}
                        className="rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0b1f3a] disabled:opacity-40"
                      >
                        Previous Step
                      </button>
                      <button
                        type="button"
                        disabled={activeStepIndex >= activeChosenRoute.steps.length - 1}
                        onClick={() =>
                          setActiveStepIndex((i) =>
                            Math.min(activeChosenRoute.steps.length - 1, i + 1)
                          )
                        }
                        className="rounded bg-[#0b1f3a] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                      >
                        Next Step
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-slate-600">
                    Turn-by-turn maneuver instructions were not returned by the routing provider for this segment.
                  </div>
                )}
              </div>
            </div>

            {/* Full Step List */}
            <div className="lg:col-span-7">
              <div className="mb-2 flex items-center justify-between text-xs font-bold text-[#0b1f3a]">
                <span>OSRM Turn-by-Turn Maneuvers ({activeChosenRoute.steps.length})</span>
                <span className="inline-flex items-center gap-1 font-normal text-slate-500">
                  <Info className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  OpenStreetMap road names as reported
                </span>
              </div>

              {activeChosenRoute.steps.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  Turn-by-turn instructions unavailable for this route.
                </div>
              ) : (
                <div className="max-h-[300px] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                  {activeChosenRoute.steps.map((st, idx) => {
                    const isActiveStep = idx === activeStepIndex;
                    return (
                      <button
                        key={`${st.index}-${st.instruction}`}
                        type="button"
                        onClick={() => setActiveStepIndex(idx)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors ${
                          isActiveStep ? 'bg-sky-50 font-semibold' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[#0b1f3a]">
                            <span className="font-mono-tabular mr-2 text-[11px] text-slate-400">
                              {st.index}.
                            </span>
                            {st.instruction}
                          </div>
                          {st.roadName && (
                            <div className="ml-5 text-[11px] text-slate-500">{st.roadName}</div>
                          )}
                        </div>
                        <div className="font-mono-tabular shrink-0 text-right text-[11px] text-slate-600">
                          <div>{formatStepDistance(st.distanceMeters)}</div>
                          <div className="text-slate-400">
                            {formatStepDuration(st.durationSeconds)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
