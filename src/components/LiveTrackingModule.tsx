import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  Bell,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Crosshair,
  FileText,
  Filter,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  Play,
  RefreshCw,
  Shield,
  ShieldCheck,
  Truck,
  User,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  type AppStateSnapshot,
  type EmergencyRequest,
  type JourneyStageItem,
  type Module6OptimizationResult,
  type Module7TrackingPayload,
  type RouteLeg,
  type RouteOption,
  type TrackingRole,
  type TrackingTransitionAction,
} from '../types/mediroute';
import { api, formatRelativeAge, minutesSince } from '../lib/api';
import { LeafletMap } from './LeafletMap';
import { VisualBanner } from './VisualBanner';

interface LiveTrackingModuleProps {
  state: AppStateSnapshot;
  selectedRequest: EmergencyRequest | null;
  onSelectRequest: (id: string) => void;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
}

const ROLE_OPTIONS: Array<{
  key: TrackingRole;
  label: string;
  desc: string;
}> = [
  {
    key: 'coordinator',
    label: 'Emergency Coordinator',
    desc: 'Control center, all active cases, alerts & coordination',
  },
  {
    key: 'driver',
    label: 'Ambulance Driver',
    desc: 'Assigned route, navigation, pickup & arrival updates',
  },
  {
    key: 'requester',
    label: 'Requester (Read-Only)',
    desc: 'Live progress & ETA monitoring with driver contact masked',
  },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not recorded yet';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatClockEta(baseIso: string | null | undefined, minutes: number | null | undefined): string {
  if (!baseIso || minutes === null || minutes === undefined || !Number.isFinite(minutes)) {
    return 'ETA unavailable';
  }
  const base = new Date(baseIso);
  if (Number.isNaN(base.getTime())) return 'ETA unavailable';
  const target = new Date(base.getTime() + minutes * 60_000);
  return target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function toLeafletRouteLeg(route: RouteOption | null): RouteLeg | null {
  if (!route || route.coordinates.length < 2) return null;
  return {
    coordinates: route.coordinates,
    distanceKm: route.roadDistanceKm,
    durationMinutes: route.durationMinutes,
    source: route.source,
  };
}

function deriveDetailedRequestStatus(
  tracking: Module7TrackingPayload | null,
  req: EmergencyRequest
): string {
  if (req.stage >= 8 || tracking?.pickupStatus === 'Journey Completed') {
    return 'Emergency Completed';
  }
  if (req.stage === 7 || tracking?.pickupStatus === 'Hospital Arrived') {
    return 'Hospital Arrived';
  }
  if (tracking?.pickupStatus === 'Patient Transporting' || req.stage === 5 || req.stage === 6) {
    return 'Patient Transporting';
  }
  if (tracking?.pickupStatus === 'Patient Pickup Confirmed' || req.stage === 4) {
    return 'Patient Picked Up';
  }
  if (tracking?.pickupStatus === 'Ambulance Arrived') {
    return 'Ambulance Arrived at Patient';
  }
  if (
    req.stage === 3 ||
    tracking?.assignedAmbulance?.status === 'En Route to Patient' ||
    tracking?.assignedAmbulance?.status === 'On the Way'
  ) {
    return 'Ambulance On the Way';
  }
  if (tracking?.activeAssignment?.driverAcceptanceStatus === 'Accepted') {
    return 'Driver Accepted';
  }
  if (req.assignedAmbulanceId) {
    return 'Ambulance Assigned';
  }
  return 'Ambulance Searching';
}

function deriveDriverStatusLabel(tracking: Module7TrackingPayload | null): {
  label: string;
  tone: 'green' | 'orange' | 'red' | 'blue' | 'grey';
} {
  const asn = tracking?.activeAssignment;
  const amb = tracking?.assignedAmbulance;
  if (!amb && asn && (asn.driverAcceptanceStatus === 'Rejected' || asn.driverAcceptanceStatus === 'Response Timeout')) {
    return { label: `Driver ${asn.driverAcceptanceStatus}`, tone: 'red' };
  }
  if (!amb) {
    return { label: 'Assignment Pending', tone: 'orange' };
  }
  if (asn?.driverAcceptanceStatus === 'Awaiting Driver Response') {
    return { label: 'Driver Acceptance Pending', tone: 'orange' };
  }
  if (amb.status === 'At Patient Location' || amb.status === 'At Hospital') {
    return { label: 'Ambulance Arrived', tone: 'green' };
  }
  if (
    amb.status === 'En Route to Patient' ||
    amb.status === 'On the Way' ||
    amb.status === 'Transporting' ||
    amb.status === 'Transporting Patient'
  ) {
    return { label: 'Ambulance On the Way', tone: 'blue' };
  }
  if (asn?.driverAcceptanceStatus === 'Accepted') {
    return { label: 'Driver Accepted', tone: 'green' };
  }
  return { label: amb.status, tone: 'blue' };
}

function stageToneClasses(status: JourneyStageItem['status']): {
  card: string;
  badge: string;
  num: string;
} {
  switch (status) {
    case 'completed':
      return {
        card: 'border-emerald-200 bg-emerald-50/50',
        badge: 'text-emerald-700',
        num: 'bg-[#16a34a] text-white',
      };
    case 'current':
      return {
        card: 'border-blue-300 bg-sky-50/80',
        badge: 'text-[#1d4ed8]',
        num: 'bg-[#1d4ed8] text-white',
      };
    case 'pending':
      return {
        card: 'border-amber-300 bg-amber-50/70',
        badge: 'text-[#d97706]',
        num: 'bg-[#d97706] text-white',
      };
    case 'rejected':
      return {
        card: 'border-red-300 bg-red-50/80',
        badge: 'text-[#dc2626]',
        num: 'bg-[#dc2626] text-white',
      };
    default:
      return {
        card: 'border-slate-200 bg-slate-50/70',
        badge: 'text-slate-500',
        num: 'bg-slate-200 text-slate-600',
      };
  }
}

function SectionIllustration({
  src,
  alt,
  fallbackLabel,
}: {
  src: string;
  alt: string;
  fallbackLabel: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-blue-100 bg-slate-100">
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#0b1f3a] px-1 text-center text-[10px] font-semibold text-white">
          {fallbackLabel}
        </div>
      )}
    </div>
  );
}

const ACTION_BUTTON_META: Record<
  TrackingTransitionAction,
  { label: string; tone: string }
> = {
  start_journey: {
    label: 'Confirm Ambulance Started Journey',
    tone: 'bg-[#1d4ed8] hover:bg-[#1e40af] text-white',
  },
  arrive_at_patient: {
    label: 'Confirm Arrived at Patient Location',
    tone: 'bg-[#0b1f3a] hover:bg-[#163661] text-white',
  },
  confirm_pickup: {
    label: 'Confirm Patient Pickup',
    tone: 'bg-[#16a34a] hover:bg-[#15803d] text-white',
  },
  start_transport: {
    label: 'Confirm Transporting to Hospital',
    tone: 'bg-[#1d4ed8] hover:bg-[#1e40af] text-white',
  },
  confirm_hospital_arrival: {
    label: 'Confirm Hospital Arrival',
    tone: 'bg-[#16a34a] hover:bg-[#15803d] text-white',
  },
  complete_journey: {
    label: 'Complete Emergency Journey',
    tone: 'bg-[#0b1f3a] hover:bg-[#163661] text-white',
  },
};

export function LiveTrackingModule({
  state,
  selectedRequest,
  onSelectRequest,
  onStateUpdated,
}: LiveTrackingModuleProps) {
  const activeRequest =
    selectedRequest ?? state.requests.find((r) => r.stage < 8) ?? state.requests[0] ?? null;

  const [role, setRole] = useState<TrackingRole>('coordinator');
  const [tracking, setTracking] = useState<Module7TrackingPayload | null>(null);
  const [routeOpt, setRouteOpt] = useState<Module6OptimizationResult | null>(null);
  const [loadingTracking, setLoadingTracking] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Coordinator Control Center filters & map scope
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [mapScope, setMapScope] = useState<'focused' | 'fleet'>('focused');
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'completed' | 'active' | 'upcoming'>('all');

  // Map focus triggers
  const [centerAmbSeq, setCenterAmbSeq] = useState(0);
  const [centerPatSeq, setCenterPatSeq] = useState(0);
  const [fitJourneySeq, setFitJourneySeq] = useState(0);

  // Driver rejection inline note (if awaiting driver response in Driver view)
  const [rejectionNote, setRejectionNote] = useState('');
  const [actionNote, setActionNote] = useState('');

  const loadTrackingAndRoutes = useCallback(
    async (reqId: string, activeRole: TrackingRole) => {
      setLoadingTracking(true);
      setErrorMsg(null);
      try {
        const [trackRes, optRes] = await Promise.all([
          api.getModule7Tracking(reqId, activeRole),
          api.optimizeModule6Routes({ requestId: reqId }),
        ]);
        setTracking(trackRes);
        setRouteOpt(optRes.optimization);
      } catch (err) {
        setErrorMsg((err as Error).message);
      } finally {
        setLoadingTracking(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!activeRequest) return;
    void loadTrackingAndRoutes(activeRequest.id, role);
  }, [activeRequest?.id, activeRequest?.updatedAt, activeRequest?.stage, role, loadTrackingAndRoutes]);

  // Auto-poll state + tracking every 20 seconds when active emergency is not yet completed
  useEffect(() => {
    if (!activeRequest || activeRequest.stage >= 8) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const freshState = await api.getState();
          onStateUpdated(freshState);
        } catch {
          // Silent background refresh skip; explicit refresh handles error display
        }
      })();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [activeRequest?.id, activeRequest?.stage, onStateUpdated]);

  const handleManualRefresh = async () => {
    if (!activeRequest) return;
    setBusyAction('refresh');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const freshState = await api.getState();
      onStateUpdated(freshState);
      await loadTrackingAndRoutes(activeRequest.id, role);
      setSuccessMsg('Tracking state, coordinates, and route ETAs refreshed.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateTick = async () => {
    if (!activeRequest) return;
    setBusyAction('sim');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.simulateTick();
      onStateUpdated(res.state);
      await loadTrackingAndRoutes(activeRequest.id, role);
      setSuccessMsg('Simulated GPS step saved (Demo Data).');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransition = async (action: TrackingTransitionAction) => {
    if (!activeRequest) return;
    setBusyAction(action);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.transitionModule7Journey({
        requestId: activeRequest.id,
        action,
        role,
        note: actionNote.trim() || undefined,
      });
      setTracking(res.tracking);
      onStateUpdated(res.state);
      setActionNote('');
      setSuccessMsg(
        `Saved: ${ACTION_BUTTON_META[action].label.replace('Confirm ', '')}.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDriverRespond = async (status: 'Accepted' | 'Rejected') => {
    if (!tracking?.activeAssignment || !activeRequest) return;
    setBusyAction(`driver-${status}`);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.respondAmbulanceAssignment(tracking.activeAssignment.id, {
        status,
        rejectionReason:
          status === 'Rejected' ? rejectionNote.trim() || 'Driver unavailable via Module 7 view.' : undefined,
      });
      onStateUpdated(res.state);
      setRejectionNote('');
      await loadTrackingAndRoutes(activeRequest.id, role);
      setSuccessMsg(`Driver assignment response (${status}) recorded.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmHospitalAcceptance = async () => {
    if (!activeRequest) return;
    setBusyAction('confirm-hosp');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.confirmHospitalAcceptance(activeRequest.id);
      onStateUpdated(res.state);
      await loadTrackingAndRoutes(activeRequest.id, role);
      setSuccessMsg('Hospital bed acceptance confirmed.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleDelay = async () => {
    if (!activeRequest) return;
    setBusyAction('delay');
    setErrorMsg(null);
    try {
      const res = await api.toggleDelay(activeRequest.id);
      onStateUpdated(res.state);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkNotificationRead = async (notifId: string) => {
    try {
      const res = await api.markTrackingNotificationRead(notifId);
      onStateUpdated(res.state);
      if (activeRequest) {
        await loadTrackingAndRoutes(activeRequest.id, role);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleMarkAllRead = async () => {
    if (!activeRequest) return;
    setBusyAction('read-all');
    try {
      const res = await api.markAllTrackingNotificationsRead({
        role,
        requestId: role === 'coordinator' ? undefined : activeRequest.id,
      });
      onStateUpdated(res.state);
      await loadTrackingAndRoutes(activeRequest.id, role);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  // Route & ETA calculations from Module 6
  const ambPickupRoute = routeOpt?.ambulanceToPatient.routes[0] ?? null;
  const hospTransferRoute = routeOpt?.patientToHospital.routes[0] ?? null;

  const ambEtaMinutes =
    ambPickupRoute && activeRequest && activeRequest.stage < 4
      ? ambPickupRoute.durationMinutes
      : null;
  const hospEtaMinutes = hospTransferRoute ? hospTransferRoute.durationMinutes : null;

  // Map data honoring Requester contact privacy & fleet vs focused scope
  const mapHospitals = useMemo(() => {
    if (mapScope === 'fleet' && role === 'coordinator') return state.hospitals;
    return tracking?.selectedHospital ? [tracking.selectedHospital] : [];
  }, [mapScope, role, state.hospitals, tracking?.selectedHospital]);

  const mapAmbulances = useMemo(() => {
    if (mapScope === 'fleet' && role === 'coordinator') {
      return state.ambulances;
    }
    return tracking?.assignedAmbulance ? [tracking.assignedAmbulance] : [];
  }, [mapScope, role, state.ambulances, tracking?.assignedAmbulance]);

  const mapRequests = useMemo(() => {
    if (mapScope === 'fleet' && role === 'coordinator') {
      return state.requests.filter((r) => r.stage < 8);
    }
    return tracking?.request ? [tracking.request] : activeRequest ? [activeRequest] : [];
  }, [mapScope, role, state.requests, tracking?.request, activeRequest]);

  // Coordinator Control Center metrics & alerts across all requests
  const coordinatorMetrics = useMemo(() => {
    const active = state.requests.filter((r) => r.stage < 8);
    const assigned = active.filter((r) => Boolean(r.assignedAmbulanceId));
    const onTheWay = active.filter((r) => {
      const amb = r.assignedAmbulanceId
        ? state.ambulances.find((a) => a.id === r.assignedAmbulanceId)
        : null;
      return (
        r.stage === 3 ||
        amb?.status === 'En Route to Patient' ||
        amb?.status === 'On the Way'
      );
    });
    const pickedUp = active.filter((r) => r.stage >= 4);
    const transporting = active.filter((r) => r.stage >= 5 && r.stage < 7);
    const arrivalsCompleted = state.requests.filter((r) => r.stage >= 7);
    return {
      totalActive: active.length,
      assigned: assigned.length,
      onTheWay: onTheWay.length,
      pickedUp: pickedUp.length,
      transporting: transporting.length,
      arrivalsCompleted: arrivalsCompleted.length,
    };
  }, [state.requests, state.ambulances]);

  const filteredRequests = useMemo(() => {
    return state.requests.filter((r) => {
      if (statusFilter === 'active' && r.stage >= 8) return false;
      if (statusFilter === 'completed' && r.stage < 8) return false;
      if (statusFilter === 'unassigned' && (r.assignedAmbulanceId || r.stage >= 8)) return false;
      if (statusFilter === 'transporting' && !(r.stage >= 5 && r.stage < 7)) return false;
      if (severityFilter !== 'all' && r.severity !== severityFilter) return false;
      return true;
    });
  }, [state.requests, statusFilter, severityFilter]);

  const coordinatorAlerts = useMemo(() => {
    const list: Array<{
      id: string;
      requestId: string;
      type: string;
      severity: 'red' | 'orange';
      detail: string;
    }> = [];

    for (const asn of state.ambulanceAssignments) {
      if (
        asn.driverAcceptanceStatus === 'Rejected' ||
        asn.driverAcceptanceStatus === 'Response Timeout'
      ) {
        list.push({
          id: `rej-${asn.id}`,
          requestId: asn.requestId,
          type: 'Driver Rejected Assignment',
          severity: 'red',
          detail: `${asn.driverName} (${asn.ambulanceId}) marked ${asn.driverAcceptanceStatus} for ${asn.requestId}.`,
        });
      }
    }

    for (const dev of state.routeDeviationEvents) {
      if (!dev.acknowledged) {
        list.push({
          id: `dev-${dev.id}`,
          requestId: dev.requestId,
          type: 'Route Deviation Detected',
          severity: 'red',
          detail: `${dev.ambulanceId} deviated ${dev.distanceFromRouteKm.toFixed(2)} km off route (threshold ${dev.thresholdKm} km).`,
        });
      }
    }

    for (const req of state.requests) {
      if (req.stage >= 8) continue;
      if (req.selectedHospitalId && !req.hospitalAcceptanceConfirmed) {
        const hosp = state.hospitals.find((h) => h.id === req.selectedHospitalId);
        list.push({
          id: `hosp-${req.id}`,
          requestId: req.id,
          type: 'Hospital Acceptance Pending',
          severity: 'orange',
          detail: `${hosp?.name ?? req.selectedHospitalId} acceptance unconfirmed for ${req.id}.`,
        });
      }
      if (req.assignedAmbulanceId) {
        const amb = state.ambulances.find((a) => a.id === req.assignedAmbulanceId);
        const validCoords =
          amb &&
          Number.isFinite(amb.lat) &&
          Number.isFinite(amb.lng) &&
          amb.lat >= -90 &&
          amb.lat <= 90;
        const stale =
          amb?.lastUpdated ? minutesSince(amb.lastUpdated) >= state.staleThresholdMinutes : true;
        if (!validCoords || stale) {
          list.push({
            id: `loc-${req.id}`,
            requestId: req.id,
            type: 'Ambulance Location Unavailable / Stale',
            severity: 'orange',
            detail: !validCoords
              ? `${req.assignedAmbulanceId} coordinates unavailable.`
              : `${req.assignedAmbulanceId} coordinates last updated ${formatRelativeAge(amb!.lastUpdated!)} (Last Known).`,
          });
        }
      } else {
        list.push({
          id: `eta-${req.id}`,
          requestId: req.id,
          type: 'ETA Unavailable',
          severity: 'orange',
          detail: `${req.id} (${req.patientName}) has no assigned ambulance yet.`,
        });
      }
    }
    return list;
  }, [state]);

  const filteredStages = useMemo(() => {
    const stages = tracking?.journeyStages ?? [];
    if (timelineFilter === 'completed') return stages.filter((s) => s.status === 'completed');
    if (timelineFilter === 'active') {
      return stages.filter(
        (s) => s.status === 'current' || s.status === 'pending' || s.status === 'rejected'
      );
    }
    if (timelineFilter === 'upcoming') return stages.filter((s) => s.status === 'upcoming');
    return stages;
  }, [tracking?.journeyStages, timelineFilter]);

  const recentCoordinatorActivity = useMemo(() => {
    return state.trackingNotifications
      .filter((n) => n.recipientRole === 'Coordinator')
      .slice(0, 8);
  }, [state.trackingNotifications]);

  if (!activeRequest) {
    return (
      <div className="rounded-xl border border-blue-100 bg-white p-10 text-center">
        <Activity className="mx-auto h-8 w-8 text-[#1d4ed8]" />
        <h2 className="mt-3 text-base font-bold text-[#0b1f3a]">
          No Emergency Requests Available to Track
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Create an emergency request in Module 1 or reset demo data to inspect real-time tracking.
        </p>
      </div>
    );
  }

  const displayRequest = tracking?.request ?? { ...activeRequest, contactMasked: false };
  const assignedAmbulance = tracking?.assignedAmbulance ?? null;
  const activeAssignment = tracking?.activeAssignment ?? null;
  const selectedHospital = tracking?.selectedHospital ?? null;
  const driverMeta = deriveDriverStatusLabel(tracking);
  const detailedReqStatus = deriveDetailedRequestStatus(tracking, displayRequest);
  const roleNotifications = tracking?.notifications ?? [];
  const unreadCount = roleNotifications.filter((n) => !n.read).length;

  const completedStagesCount = (tracking?.journeyStages ?? []).filter(
    (s) => s.status === 'completed'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <VisualBanner
        eyebrow="Module 7 · Centralized Emergency Tracking & Dispatch"
        title="Real-Time Emergency Tracking"
        subtitle="Monitor ambulance movement, patient pickup, and hospital arrival from one centralized dashboard."
        imageSrc="/src/assets/images/module1_ambulance_header_1796795711020.jpg"
        imageAlt="Emergency ambulance unit responding on live tracking corridor"
        metrics={[
          { label: 'Active Request', value: displayRequest.id },
          {
            label: 'Timeline Progress',
            value: `${completedStagesCount}/11 Stages`,
          },
          {
            label: 'Hospital Acceptance',
            value: tracking?.hospitalAcceptanceStatus ?? 'Checking',
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163661] disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  busyAction === 'refresh' || loadingTracking ? 'animate-spin' : ''
                }`}
              />
              Refresh Tracking
            </button>
            {role !== 'requester' && displayRequest.stage < 8 && (
              <button
                type="button"
                onClick={() => void handleSimulateTick()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-[#0b1f3a] hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5 text-[#1d4ed8]" />
                Simulate GPS Step (Demo)
              </button>
            )}
          </div>
        }
      />

      {/* Role-Based Dashboard View Switcher & Request Selector */}
      <section className="rounded-xl border border-blue-100 bg-white p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="h-4 w-4 text-[#1d4ed8]" />
              <span className="text-xs font-bold text-[#0b1f3a]">
                Operational View (Demo Role Switcher · No Login Session Configured)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 p-1">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setRole(opt.key);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                    if (opt.key !== 'coordinator') setMapScope('focused');
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    role === opt.key
                      ? 'bg-[#0b1f3a] text-white'
                      : 'text-slate-600 hover:text-[#0b1f3a]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">
              {tracking?.authDisclosure ??
                'Server-side field masking and status transition rules enforce permissions for the selected role.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500">
                Tracked Emergency Request
              </label>
              <select
                value={displayRequest.id}
                onChange={(e) => {
                  setErrorMsg(null);
                  setSuccessMsg(null);
                  onSelectRequest(e.target.value);
                }}
                className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
              >
                {state.requests.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} — {r.patientName} ({r.emergencyType} · {r.severity})
                  </option>
                ))}
              </select>
            </div>

            {role === 'coordinator' && displayRequest.stage < 8 && (
              <button
                type="button"
                onClick={() => void handleToggleDelay()}
                disabled={busyAction !== null}
                className={`mt-4 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  displayRequest.delayedAlert
                    ? 'border-red-300 bg-red-50 text-[#dc2626]'
                    : 'border-slate-200 bg-white text-[#0b1f3a] hover:bg-slate-50'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5 text-[#d97706]" />
                {displayRequest.delayedAlert ? 'Clear Delay Alert' : 'Flag Delay Alert (Demo)'}
              </button>
            )}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#dc2626]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">Action Blocked or Error</div>
            <div className="mt-0.5">{errorMsg}</div>
          </div>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16a34a]" />
          <div className="font-medium">{successMsg}</div>
        </div>
      )}

      {/* 6 Primary Tracking Summary Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Emergency Request ID</span>
            <FileText className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="mt-2 font-mono-tabular text-base font-bold text-[#0b1f3a]">
            {displayRequest.id}
          </div>
          <div className="mt-1 truncate text-[11px] font-medium text-slate-600">
            {displayRequest.emergencyType} · {displayRequest.severity}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Ambulance Status</span>
            <AmbulanceIcon className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="mt-2 truncate text-base font-bold text-[#0b1f3a]">
            {assignedAmbulance ? assignedAmbulance.id : 'Unassigned'}
          </div>
          <div
            className={`mt-1 truncate text-[11px] font-semibold ${
              assignedAmbulance ? 'text-[#1d4ed8]' : 'text-[#d97706]'
            }`}
          >
            {assignedAmbulance ? assignedAmbulance.status : 'Awaiting Allocation'}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Driver Status</span>
            <UserCheck className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="mt-2 truncate text-base font-bold text-[#0b1f3a]">
            {driverMeta.label}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-600">
            {assignedAmbulance ? assignedAmbulance.driverName : 'No driver dispatched'}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Estimated Patient Arrival</span>
            <Clock className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="mt-2 font-mono-tabular text-base font-bold text-[#0b1f3a]">
            {displayRequest.stage >= 4
              ? 'Arrived / Picked Up'
              : ambEtaMinutes !== null
                ? `${ambEtaMinutes} min`
                : 'ETA unavailable'}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {displayRequest.stage >= 4
              ? 'Pickup leg completed'
              : ambPickupRoute
                ? `${ambPickupRoute.roadDistanceKm.toFixed(2)} km road route`
                : 'No active pickup route'}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Patient Pickup Status</span>
            <User className="h-4 w-4 text-[#16a34a]" />
          </div>
          <div className="mt-2 truncate text-base font-bold text-[#0b1f3a]">
            {tracking?.pickupStatus ?? 'Waiting for Ambulance'}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {detailedReqStatus}
          </div>
        </div>

        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Hospital Arrival Status</span>
            <Building2 className="h-4 w-4 text-[#16a34a]" />
          </div>
          <div className="mt-2 truncate text-base font-bold text-[#0b1f3a]">
            {displayRequest.stage >= 8
              ? 'Journey Completed'
              : displayRequest.stage >= 7
                ? 'Hospital Arrived'
                : hospEtaMinutes !== null
                  ? `ETA ${hospEtaMinutes} min`
                  : 'ETA unavailable'}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {selectedHospital ? selectedHospital.name : 'No hospital selected'}
          </div>
        </div>
      </section>

      {/* Emergency Coordinator Control Center (Coordinator Role Only) */}
      {role === 'coordinator' && (
        <section className="space-y-4 rounded-xl border border-blue-200 bg-sky-50/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#0b1f3a]">
                Emergency Coordinator Control Center
              </h3>
              <p className="text-xs text-slate-600">
                Centralized active emergency queue, fleet coordination alerts, and recent dispatch activity (Demo Data).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Map View:</span>
              <div className="flex items-center gap-1 rounded-lg bg-white p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setMapScope('focused')}
                  className={`rounded px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                    mapScope === 'focused'
                      ? 'bg-[#0b1f3a] text-white'
                      : 'text-slate-600 hover:text-[#0b1f3a]'
                  }`}
                >
                  Focused Case
                </button>
                <button
                  type="button"
                  onClick={() => setMapScope('fleet')}
                  className={`rounded px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                    mapScope === 'fleet'
                      ? 'bg-[#0b1f3a] text-white'
                      : 'text-slate-600 hover:text-[#0b1f3a]'
                  }`}
                >
                  All Active Fleet
                </button>
              </div>
            </div>
          </div>

          {/* 6 Coordinator Summary Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Total Active Emergencies', value: coordinatorMetrics.totalActive, tone: 'text-[#0b1f3a]' },
              { label: 'Ambulances Assigned', value: coordinatorMetrics.assigned, tone: 'text-[#1d4ed8]' },
              { label: 'Ambulances On the Way', value: coordinatorMetrics.onTheWay, tone: 'text-[#1d4ed8]' },
              { label: 'Patients Picked Up', value: coordinatorMetrics.pickedUp, tone: 'text-[#16a34a]' },
              { label: 'Patients Being Transported', value: coordinatorMetrics.transporting, tone: 'text-[#16a34a]' },
              { label: 'Hospital Arrivals Completed', value: coordinatorMetrics.arrivalsCompleted, tone: 'text-[#16a34a]' },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border border-blue-100 bg-white p-3.5">
                <div className="text-[11px] font-medium text-slate-500">{card.label}</div>
                <div className={`mt-1.5 font-mono-tabular text-xl font-bold ${card.tone}`}>
                  {card.value}
                </div>
              </div>
            ))}
          </div>

          {/* Active Emergency Requests Table + Alerts + Recent Activity */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="rounded-xl border border-blue-100 bg-white p-4 xl:col-span-7">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#0b1f3a]">
                  Active Emergency Requests ({filteredRequests.length})
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <Filter className="h-3.5 w-3.5 text-slate-400" />
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-[#0b1f3a]"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active Only</option>
                    <option value="unassigned">Awaiting Ambulance</option>
                    <option value="transporting">Transporting</option>
                    <option value="completed">Completed</option>
                  </select>
                  <select
                    value={severityFilter}
                    onChange={(e) => setSeverityFilter(e.target.value)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-[#0b1f3a]"
                  >
                    <option value="all">All Severities</option>
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>

              {filteredRequests.length === 0 ? (
                <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500">
                  No emergency requests match the selected filters.
                </div>
              ) : (
                <div className="max-h-[290px] overflow-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2 pr-3">Request ID</th>
                        <th className="py-2 pr-3">Emergency · Severity</th>
                        <th className="py-2 pr-3">Patient Location</th>
                        <th className="py-2 pr-3">Ambulance</th>
                        <th className="py-2 pr-3">Selected Hospital</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRequests.map((req) => {
                        const isSelected = req.id === displayRequest.id;
                        const hosp = req.selectedHospitalId
                          ? state.hospitals.find((h) => h.id === req.selectedHospitalId)
                          : null;
                        return (
                          <tr
                            key={req.id}
                            onClick={() => onSelectRequest(req.id)}
                            className={`cursor-pointer border-b border-slate-100 transition-colors hover:bg-sky-50/70 ${
                              isSelected ? 'bg-sky-50 font-medium' : ''
                            }`}
                          >
                            <td className="py-2.5 pr-3 font-mono-tabular font-semibold text-[#0b1f3a]">
                              {req.id}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className="font-medium text-[#0b1f3a]">{req.emergencyType}</span>
                              <span className="mx-1 text-slate-300">·</span>
                              <span
                                className={
                                  req.severity === 'Critical'
                                    ? 'font-semibold text-[#dc2626]'
                                    : req.severity === 'High'
                                      ? 'font-semibold text-[#d97706]'
                                      : 'text-slate-600'
                                }
                              >
                                {req.severity}
                              </span>
                            </td>
                            <td className="max-w-[160px] truncate py-2.5 pr-3 text-slate-600">
                              {req.locationLabel}
                            </td>
                            <td className="py-2.5 pr-3 font-mono-tabular text-slate-700">
                              {req.assignedAmbulanceId ?? 'Unassigned'}
                            </td>
                            <td className="max-w-[150px] truncate py-2.5 pr-3 text-slate-600">
                              {hosp ? hosp.name : 'Not Selected'}
                            </td>
                            <td className="py-2.5">
                              <span
                                className={`font-semibold ${
                                  req.stage >= 8
                                    ? 'text-[#16a34a]'
                                    : req.stage >= 4
                                      ? 'text-[#1d4ed8]'
                                      : 'text-[#d97706]'
                                }`}
                              >
                                {deriveDetailedRequestStatus(null, req)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-4 xl:col-span-5">
              {/* Coordinator Alerts */}
              <div className="rounded-xl border border-blue-100 bg-white p-4">
                <h4 className="mb-2.5 text-sm font-bold text-[#0b1f3a]">
                  Operational Alerts ({coordinatorAlerts.length})
                </h4>
                <div className="max-h-[145px] space-y-2 overflow-y-auto pr-1 text-xs">
                  {coordinatorAlerts.length === 0 ? (
                    <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-800">
                      All active dispatches have confirmed hospital, driver, and telemetry status.
                    </div>
                  ) : (
                    coordinatorAlerts.map((al) => (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => onSelectRequest(al.requestId)}
                        className={`flex w-full items-start gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                          al.severity === 'red'
                            ? 'border-red-200 bg-red-50/80 text-red-950 hover:bg-red-100/70'
                            : 'border-amber-200 bg-amber-50/70 text-amber-950 hover:bg-amber-100/60'
                        }`}
                      >
                        <AlertTriangle
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            al.severity === 'red' ? 'text-[#dc2626]' : 'text-[#d97706]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold">
                            {al.type} · {al.requestId}
                          </div>
                          <div className="mt-0.5 text-[11px] opacity-90">{al.detail}</div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>

              {/* Recent Coordinator Activity */}
              <div className="rounded-xl border border-blue-100 bg-white p-4">
                <h4 className="mb-2.5 text-sm font-bold text-[#0b1f3a]">
                  Recent Dispatch & Tracking Activity
                </h4>
                <div className="max-h-[125px] space-y-2 overflow-y-auto pr-1 text-xs">
                  {recentCoordinatorActivity.length === 0 ? (
                    <div className="text-slate-500">No recent dispatch activity logged.</div>
                  ) : (
                    recentCoordinatorActivity.map((act) => (
                      <div
                        key={act.id}
                        className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1.5 last:border-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[#0b1f3a]">
                            {act.requestId} · {act.eventName}
                          </span>
                          <div className="truncate text-[11px] text-slate-600">{act.message}</div>
                        </div>
                        <span className="font-mono-tabular shrink-0 text-[10px] text-slate-400">
                          {formatRelativeAge(act.createdAt)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Map + Estimated Arrival Time + Live Location Summary */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Interactive Ambulance Tracking Map */}
        <div className="rounded-xl border border-blue-100 bg-white p-5 xl:col-span-7">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <SectionIllustration
                src="/src/assets/images/module1_gps_pin_1796795709932.jpg"
                alt="GPS tracking pin and ambulance telemetry indicator"
                fallbackLabel="GPS Map"
              />
              <div>
                <h3 className="text-base font-bold text-[#0b1f3a]">
                  Live Ambulance Location & Tracking Map
                </h3>
                <p className="text-xs text-slate-600">
                  {tracking?.ambulanceLocationStatus === 'Ambulance location unavailable'
                    ? 'Ambulance location unavailable — assign a unit or verify telemetry.'
                    : `Coordinates Status: ${tracking?.ambulanceLocationStatus ?? 'Demo Data (Simulated)'} · Last Updated: ${formatDateTime(assignedAmbulance?.lastUpdated)}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {assignedAmbulance && (
                <button
                  type="button"
                  onClick={() => setCenterAmbSeq((s) => s + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-sky-100 whitespace-nowrap"
                >
                  <LocateFixed className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  Center on Ambulance
                </button>
              )}
              <button
                type="button"
                onClick={() => setCenterPatSeq((s) => s + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-50 whitespace-nowrap"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#dc2626]" />
                Center on Patient
              </button>
              <button
                type="button"
                onClick={() => setFitJourneySeq((s) => s + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#163661] whitespace-nowrap"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fit Complete Journey
              </button>
            </div>
          </div>

          <LeafletMap
            hospitals={mapHospitals}
            ambulances={mapAmbulances}
            requests={mapRequests}
            selectedRequest={displayRequest}
            selectedHospitalId={displayRequest.selectedHospitalId}
            selectedAmbulanceId={displayRequest.assignedAmbulanceId}
            secondaryRoute={toLeafletRouteLeg(ambPickupRoute)}
            primaryRoute={toLeafletRouteLeg(hospTransferRoute)}
            routeOptimizationMode={true}
            focusAmbulanceTrigger={
              assignedAmbulance && centerAmbSeq > 0
                ? { id: assignedAmbulance.id, seq: centerAmbSeq }
                : null
            }
            centerOnPatientTrigger={centerPatSeq}
            fitAllMarkersTrigger={fitJourneySeq}
            heightClass="h-[440px]"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Ambulance Position:{' '}
              <strong className="font-mono-tabular text-[#0b1f3a]">
                {assignedAmbulance && Number.isFinite(assignedAmbulance.lat)
                  ? `${assignedAmbulance.lat.toFixed(5)}, ${assignedAmbulance.lng.toFixed(5)}`
                  : 'Ambulance location unavailable'}
              </strong>
            </span>
            <span>
              Data Label:{' '}
              <strong
                className={
                  tracking?.ambulanceLocationStatus === 'Last Known (Stale)' ||
                  tracking?.ambulanceLocationStatus === 'Ambulance location unavailable'
                    ? 'text-[#d97706]'
                    : 'text-[#1d4ed8]'
                }
              >
                {tracking?.ambulanceLocationStatus ?? 'Demo Data (Simulated)'}
              </strong>
            </span>
          </div>
        </div>

        {/* Estimated Arrival Time & Journey Summary + Role Action Controls */}
        <div className="space-y-5 xl:col-span-5">
          {/* ETA Summary Card */}
          <div className="rounded-xl border border-blue-100 bg-white p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#1d4ed8]" />
                <h3 className="text-base font-bold text-[#0b1f3a]">
                  Estimated Arrival Time & Journey Summary
                </h3>
              </div>
              <Navigation className="h-4 w-4 text-[#16a34a]" />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Leg 1: Ambulance to Patient */}
              <div className="rounded-lg border border-blue-100 bg-sky-50/50 p-3.5">
                <div className="text-[11px] font-semibold text-[#1d4ed8]">
                  1. Ambulance ETA at Patient
                </div>
                {displayRequest.stage >= 4 ? (
                  <div className="mt-2">
                    <div className="text-base font-bold text-[#16a34a]">
                      Arrived / Picked Up
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Pickup phase completed for {displayRequest.id}.
                    </div>
                  </div>
                ) : ambPickupRoute ? (
                  <div className="mt-2 space-y-1">
                    <div className="font-mono-tabular text-xl font-bold text-[#0b1f3a]">
                      {ambPickupRoute.durationMinutes} min
                    </div>
                    <div className="text-xs text-slate-700">
                      Remaining Distance:{' '}
                      <strong className="font-mono-tabular">
                        {ambPickupRoute.roadDistanceKm.toFixed(2)} km
                      </strong>
                    </div>
                    <div className="text-xs text-slate-700">
                      Est. Arrival Clock:{' '}
                      <strong className="font-mono-tabular">
                        {formatClockEta(routeOpt?.evaluatedAt, ambPickupRoute.durationMinutes)}
                      </strong>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Source: {ambPickupRoute.source}
                    </div>
                  </div>
                ) : (
                  <div className="mt-2">
                    <div className="text-sm font-bold text-[#d97706]">ETA unavailable</div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      {routeOpt?.ambulanceToPatient.errorReason ??
                        'Assign an ambulance with valid coordinates to compute pickup ETA.'}
                    </div>
                  </div>
                )}
              </div>

              {/* Leg 2: Patient to Hospital */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5">
                <div className="text-[11px] font-semibold text-[#16a34a]">
                  2. Ambulance ETA at Hospital
                </div>
                {displayRequest.stage >= 7 ? (
                  <div className="mt-2">
                    <div className="text-base font-bold text-[#16a34a]">Hospital Arrived</div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      {selectedHospital?.name ?? 'Destination hospital reached.'}
                    </div>
                  </div>
                ) : hospTransferRoute ? (
                  <div className="mt-2 space-y-1">
                    <div className="font-mono-tabular text-xl font-bold text-[#0b1f3a]">
                      {hospTransferRoute.durationMinutes} min
                    </div>
                    <div className="text-xs text-slate-700">
                      Remaining Distance:{' '}
                      <strong className="font-mono-tabular">
                        {hospTransferRoute.roadDistanceKm.toFixed(2)} km
                      </strong>
                    </div>
                    <div className="text-xs text-slate-700">
                      Est. Arrival Clock:{' '}
                      <strong className="font-mono-tabular">
                        {formatClockEta(routeOpt?.evaluatedAt, hospTransferRoute.durationMinutes)}
                      </strong>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Source: {hospTransferRoute.source}
                    </div>
                  </div>
                ) : (
                  <div className="mt-2">
                    <div className="text-sm font-bold text-[#d97706]">ETA unavailable</div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      {routeOpt?.patientToHospital.errorReason ??
                        'Select a destination hospital in Module 4 to compute hospital ETA.'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              <div>
                <strong>Routing vs Traffic:</strong>{' '}
                {routeOpt?.trafficStatus.note ??
                  'Traffic data unavailable — ordinary OSRM routing estimate is shown without live traffic congestion.'}
              </div>
              <div className="mt-1 font-mono-tabular text-slate-500">
                Last ETA Update Time: {formatDateTime(routeOpt?.evaluatedAt)}
              </div>
            </div>
          </div>

          {/* Patient Pickup & Hospital Arrival Confirmation Panel */}
          <div className="rounded-xl border border-blue-100 bg-white p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <SectionIllustration
                  src="/src/assets/images/module7_patient_pickup_1796807106672.jpg"
                  alt="Paramedics loading patient onto ambulance stretcher"
                  fallbackLabel="Pickup"
                />
                <div>
                  <h3 className="text-base font-bold text-[#0b1f3a]">
                    Patient Pickup & Hospital Arrival Tracking
                  </h3>
                  <p className="text-xs text-slate-600">
                    Current Milestone:{' '}
                    <strong className="text-[#1d4ed8]">
                      {tracking?.pickupStatus ?? 'Waiting for Ambulance'}
                    </strong>
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-[11px] text-slate-500">Patient Pickup Status</div>
                <div className="mt-1 font-semibold text-[#0b1f3a]">
                  {tracking?.pickupStatus ?? 'Waiting for Ambulance'}
                </div>
                <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
                  Confirmed:{' '}
                  {formatDateTime(
                    tracking?.journeyStages.find((s) => s.key === 'patient_picked_up')?.recordedAt
                  )}
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-[11px] text-slate-500">Hospital Arrival Timestamp</div>
                <div className="mt-1 font-semibold text-[#0b1f3a]">
                  {displayRequest.stage >= 7 ? 'Arrived at Hospital' : 'Pending Arrival'}
                </div>
                <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
                  Recorded:{' '}
                  {formatDateTime(
                    tracking?.journeyStages.find((s) => s.key === 'arrived_at_hospital')
                      ?.recordedAt
                  )}
                </div>
              </div>
            </div>

            {/* Driver Pending Assignment Acceptance */}
            {role === 'driver' &&
              activeAssignment &&
              activeAssignment.driverAcceptanceStatus === 'Awaiting Driver Response' && (
                <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 text-xs">
                  <div className="font-bold text-[#0b1f3a]">
                    Pending Assignment Acceptance ({activeAssignment.id})
                  </div>
                  <p className="mt-1 text-slate-700">
                    Accept or reject dispatch for {displayRequest.id} ({displayRequest.emergencyType}) at{' '}
                    {displayRequest.locationLabel}.
                  </p>
                  <input
                    type="text"
                    value={rejectionNote}
                    onChange={(e) => setRejectionNote(e.target.value)}
                    placeholder="Optional rejection reason (if rejecting)"
                    className="mt-2 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDriverRespond('Accepted')}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Accept Assignment
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDriverRespond('Rejected')}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#dc2626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject Assignment
                    </button>
                  </div>
                </div>
              )}

            {/* Sequential Status Update Controls (Driver & Coordinator only) */}
            {role === 'requester' ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                Requester view is read-only. You can track live progress, pickup confirmation, and ETAs without altering dispatch state.
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {tracking && tracking.allowedActions.length > 0 ? (
                  <>
                    <input
                      type="text"
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      placeholder="Optional operator/driver handoff note for timeline..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-2">
                      {tracking.allowedActions.map((act) => (
                        <button
                          key={act}
                          type="button"
                          onClick={() => void handleTransition(act)}
                          disabled={busyAction !== null}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap ${ACTION_BUTTON_META[act].tone}`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {busyAction === act ? 'Saving...' : ACTION_BUTTON_META[act].label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {displayRequest.stage >= 8
                      ? 'Emergency journey completed.'
                      : !assignedAmbulance
                        ? 'Assign an ambulance in Module 5 before advancing pickup/arrival steps.'
                        : activeAssignment?.driverAcceptanceStatus === 'Awaiting Driver Response'
                          ? 'Awaiting explicit driver acceptance before journey progression unlocks.'
                          : !selectedHospital
                            ? 'Select a destination hospital in Module 4 to unlock hospital arrival confirmation.'
                            : 'No sequential transition currently pending.'}
                  </div>
                )}

                {role === 'coordinator' &&
                  selectedHospital &&
                  !tracking?.hospitalAcceptanceConfirmed &&
                  displayRequest.stage < 8 && (
                    <button
                      type="button"
                      onClick={() => void handleConfirmHospitalAcceptance()}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#16a34a]" />
                      Confirm Hospital Acceptance ({selectedHospital.name})
                    </button>
                  )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Driver Turn-by-Turn Route Summary Strip (shown clearly in Driver View or when route steps exist) */}
      {role === 'driver' && (ambPickupRoute || hospTransferRoute) && (
        <section className="rounded-xl border border-blue-200 bg-sky-50/40 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Navigation className="h-4 w-4 text-[#1d4ed8]" />
              <h3 className="text-sm font-bold text-[#0b1f3a]">
                Driver Route & Turn-by-Turn Navigation Guidance
              </h3>
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-slate-600">
              {displayRequest.stage < 4
                ? `Active Leg: Pickup (${ambPickupRoute?.roadDistanceKm.toFixed(2) ?? '—'} km)`
                : `Active Leg: Hospital Transfer (${hospTransferRoute?.roadDistanceKm.toFixed(2) ?? '—'} km)`}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {((displayRequest.stage < 4 ? ambPickupRoute : hospTransferRoute)?.steps ?? [])
              .slice(0, 6)
              .map((step) => (
                <div
                  key={step.index}
                  className="rounded-lg border border-blue-100 bg-white px-3 py-2 text-xs"
                >
                  <div className="font-semibold text-[#0b1f3a]">
                    {step.index}. {step.instruction}
                  </div>
                  <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                    {Math.round(step.distanceMeters)} m · ~{Math.max(1, Math.round(step.durationSeconds / 60))} min
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}

      {/* Three Information Panels: Request Info (Mod 1) + Ambulance & Driver (Mod 5) + Hospital Destination (Mod 3 & 4) */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* 1. Emergency Request Information Panel */}
        <div className="rounded-xl border border-blue-100 bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#1d4ed8]" />
              <h3 className="text-base font-bold text-[#0b1f3a]">
                Emergency Request Information
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-[#1d4ed8]">Module 1</span>
          </div>

          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Emergency Request ID</dt>
              <dd className="font-mono-tabular font-bold text-[#0b1f3a]">{displayRequest.id}</dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Patient Name</dt>
              <dd className="font-semibold text-[#0b1f3a]">{displayRequest.patientName}</dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Patient Contact</dt>
              <dd className="flex items-center gap-1 font-mono-tabular text-[#0b1f3a]">
                <Phone className="h-3 w-3 text-slate-400" />
                {displayRequest.contactNumber}
              </dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Emergency Type & Severity</dt>
              <dd className="font-semibold text-[#0b1f3a]">
                {displayRequest.emergencyType} ·{' '}
                <span
                  className={
                    displayRequest.severity === 'Critical'
                      ? 'text-[#dc2626]'
                      : displayRequest.severity === 'High'
                        ? 'text-[#d97706]'
                        : 'text-[#1d4ed8]'
                  }
                >
                  {displayRequest.severity}
                </span>
              </dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Current Request Status</dt>
              <dd className="font-semibold text-[#1d4ed8]">{detailedReqStatus}</dd>
            </div>
            <div className="border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Patient Pickup Location</dt>
              <dd className="mt-0.5 flex items-start gap-1.5 font-medium text-[#0b1f3a]">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#dc2626]" />
                <span>
                  {displayRequest.locationLabel} ({displayRequest.locationSource})
                </span>
              </dd>
            </div>
            <div className="border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Emergency Description</dt>
              <dd className="mt-0.5 leading-relaxed text-slate-700">
                {displayRequest.notes || 'No additional clinical notes recorded.'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Created At</dt>
              <dd className="font-mono-tabular text-slate-700">
                {formatDateTime(displayRequest.createdAt)}
              </dd>
            </div>
          </dl>
        </div>

        {/* 2. Ambulance and Driver Information Panel */}
        <div className="rounded-xl border border-blue-100 bg-white p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <SectionIllustration
                src="/src/assets/images/ambulance_driver_crew_1796806243224.jpg"
                alt="Ambulance driver and paramedic response crew"
                fallbackLabel="Crew"
              />
              <div>
                <h3 className="text-base font-bold text-[#0b1f3a]">
                  Ambulance & Driver Information
                </h3>
                <p className="text-[11px] font-semibold text-[#1d4ed8]">Module 5 Record</p>
              </div>
            </div>
          </div>

          {!assignedAmbulance ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950">
              <div className="font-semibold">Assignment Pending</div>
              <p className="mt-1">
                No ambulance is currently assigned to {displayRequest.id}. Use Module 5 to allocate an available vehicle.
              </p>
              {activeAssignment &&
                (activeAssignment.driverAcceptanceStatus === 'Rejected' ||
                  activeAssignment.driverAcceptanceStatus === 'Response Timeout') && (
                  <p className="mt-2 font-semibold text-[#dc2626]">
                    Previous assignment ({activeAssignment.ambulanceId}) was{' '}
                    {activeAssignment.driverAcceptanceStatus}.
                  </p>
                )}
            </div>
          ) : (
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Ambulance ID & Reg.</dt>
                <dd className="font-mono-tabular font-bold text-[#0b1f3a]">
                  {assignedAmbulance.id} ·{' '}
                  {assignedAmbulance.vehicleRegistrationNumber ?? assignedAmbulance.callsign}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Ambulance Type</dt>
                <dd className="font-medium text-[#0b1f3a]">{assignedAmbulance.type}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Driver Name</dt>
                <dd className="font-semibold text-[#0b1f3a]">{assignedAmbulance.driverName}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Driver Contact</dt>
                <dd className="font-mono-tabular text-[#0b1f3a]">
                  {assignedAmbulance.driverContactNumber || 'Not recorded'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Availability Status</dt>
                <dd className="font-semibold text-[#1d4ed8]">{assignedAmbulance.status}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Driver Acceptance</dt>
                <dd
                  className={`font-semibold ${
                    driverMeta.tone === 'red'
                      ? 'text-[#dc2626]'
                      : driverMeta.tone === 'orange'
                        ? 'text-[#d97706]'
                        : 'text-[#16a34a]'
                  }`}
                >
                  {driverMeta.label}
                </dd>
              </div>
              <div className="border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Last Known Ambulance Location</dt>
                <dd className="mt-0.5 flex items-start gap-1.5 font-medium text-[#0b1f3a]">
                  <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1d4ed8]" />
                  <span>
                    {assignedAmbulance.locationLabel} ({tracking?.ambulanceLocationStatus})
                  </span>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Last Location Update</dt>
                <dd className="font-mono-tabular text-slate-700">
                  {formatDateTime(assignedAmbulance.lastUpdated)}
                </dd>
              </div>
            </dl>
          )}
        </div>

        {/* 3. Selected Hospital Information Panel */}
        <div className="rounded-xl border border-blue-100 bg-white p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <SectionIllustration
                src="/src/assets/images/module3_hospital_building_1796798348616.jpg"
                alt="Selected receiving emergency hospital facility"
                fallbackLabel="Hospital"
              />
              <div>
                <h3 className="text-base font-bold text-[#0b1f3a]">
                  Selected Hospital Information
                </h3>
                <p className="text-[11px] font-semibold text-[#16a34a]">Modules 3 & 4</p>
              </div>
            </div>
          </div>

          {!selectedHospital ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950">
              <div className="font-semibold">No Destination Hospital Selected</div>
              <p className="mt-1">
                Identify and confirm a suitable hospital in Module 4 to enable destination ETA and arrival tracking.
              </p>
            </div>
          ) : (
            <dl className="space-y-2.5 text-xs">
              <div className="border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Hospital Name & ID</dt>
                <dd className="mt-0.5 font-bold text-[#0b1f3a]">
                  {selectedHospital.name} ({selectedHospital.id})
                </dd>
              </div>
              <div className="border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Hospital Address</dt>
                <dd className="mt-0.5 text-slate-700">{selectedHospital.address}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Module 4 Acceptance Status</dt>
                <dd
                  className={`font-semibold ${
                    tracking?.hospitalAcceptanceConfirmed
                      ? 'text-[#16a34a]'
                      : tracking?.hospitalAcceptanceStatus === 'Rejected'
                        ? 'text-[#dc2626]'
                        : 'text-[#d97706]'
                  }`}
                >
                  {tracking?.hospitalAcceptanceStatus ?? 'Acceptance Pending'}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Available General / ICU Beds</dt>
                <dd className="font-mono-tabular font-semibold text-[#0b1f3a]">
                  {selectedHospital.availableGeneralBeds}/{selectedHospital.totalGeneralBeds} Gen ·{' '}
                  {selectedHospital.availableIcuBeds}/{selectedHospital.totalIcuBeds} ICU
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">ED Operational Status</dt>
                <dd className="font-medium text-[#0b1f3a]">
                  {selectedHospital.acceptanceStatus} · {selectedHospital.receivingCapability}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Last Bed Telemetry Update</dt>
                <dd className="font-mono-tabular text-slate-700">
                  {formatDateTime(selectedHospital.lastUpdated)}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      {/* 11-Stage Emergency Journey Timeline */}
      <section className="rounded-xl border border-blue-100 bg-white p-5">
        <div className="mb-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <SectionIllustration
              src="/src/assets/images/module7_dispatch_timeline_1796807108664.jpg"
              alt="Emergency dispatch center tracking timeline overview"
              fallbackLabel="Timeline"
            />
            <div>
              <h3 className="text-base font-bold text-[#0b1f3a]">
                11-Stage Emergency Journey Timeline ({displayRequest.id})
              </h3>
              <p className="text-xs text-slate-600">
                Verified milestones backed by server timestamps (Green = Completed · Blue = Current · Orange = Pending · Grey = Upcoming · Red = Rejected).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {[
              { key: 'all' as const, label: 'All 11 Stages' },
              { key: 'completed' as const, label: `Completed (${completedStagesCount})` },
              { key: 'active' as const, label: 'Current / Pending' },
              { key: 'upcoming' as const, label: 'Upcoming' },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTimelineFilter(tab.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  timelineFilter === tab.key
                    ? 'bg-white text-[#0b1f3a] shadow-xs'
                    : 'text-slate-600 hover:text-[#0b1f3a]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredStages.length === 0 ? (
          <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500">
            No timeline stages in this filter category.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredStages.map((stage) => {
              const cls = stageToneClasses(stage.status);
              return (
                <div
                  key={stage.key}
                  className={`rounded-lg border p-3.5 transition-colors ${cls.card}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono-tabular text-xs font-bold ${cls.num}`}
                      >
                        {stage.stepNumber}
                      </span>
                      <div className="text-xs font-bold text-[#0b1f3a]">{stage.title}</div>
                    </div>
                    <span className={`shrink-0 text-[11px] font-semibold ${cls.badge}`}>
                      {stage.statusLabel}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">{stage.details}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="font-mono-tabular">
                      {stage.recordedAt ? formatDateTime(stage.recordedAt) : 'Not recorded yet'}
                    </span>
                    {stage.actor && <span className="truncate">{stage.actor}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Role-Scoped Emergency Tracking Notifications */}
      <section className="rounded-xl border border-blue-100 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-[#1d4ed8]" />
            <div>
              <h3 className="text-base font-bold text-[#0b1f3a]">
                Notifications & Alerts ({ROLE_OPTIONS.find((r) => r.key === role)?.label})
              </h3>
              <p className="text-xs text-slate-600">
                In-App Notification System (SMS, Email, WhatsApp, and external push gateways are not connected) · {unreadCount} unread
              </p>
            </div>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[#16a34a]" />
              Mark All as Read
            </button>
          )}
        </div>

        {roleNotifications.length === 0 ? (
          <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500">
            No tracking notifications logged for this role and emergency yet.
          </div>
        ) : (
          <div className="max-h-[300px] space-y-2.5 overflow-y-auto pr-1">
            {roleNotifications.map((notif) => (
              <div
                key={notif.id}
                className={`flex flex-col gap-2 rounded-lg border p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between ${
                  !notif.read
                    ? notif.severity === 'critical' || notif.severity === 'warning'
                      ? 'border-amber-300 bg-amber-50/50'
                      : 'border-blue-200 bg-sky-50/50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                      {notif.requestId}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#1d4ed8]">{notif.eventName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatDateTime(notif.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span className={notif.read ? 'text-slate-400' : 'font-semibold text-[#d97706]'}>
                      {notif.read ? 'Read' : 'Unread'}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-800">{notif.message}</div>
                  <div className="text-[10px] text-slate-500">{notif.channelLabel}</div>
                </div>

                {!notif.read && (
                  <button
                    type="button"
                    onClick={() => void handleMarkNotificationRead(notif.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0b1f3a] hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Check className="h-3 w-3 text-[#16a34a]" />
                    Mark as Read
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
