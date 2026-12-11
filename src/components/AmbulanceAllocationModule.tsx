import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Crosshair,
  Edit3,
  History,
  Info,
  MapPin,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  Ambulance,
  AmbulanceAssignmentNotification,
  AmbulanceAssignmentRecord,
  AmbulanceEquipmentOption,
  AmbulanceRecommendation,
  AmbulanceStatus,
  AmbulanceType,
  AppStateSnapshot,
  EmergencyRequest,
  Module5EvaluationResult,
  RouteLeg,
} from '../types/mediroute';
import { AMBULANCE_TRACKING_STAGES } from '../types/mediroute';
import { api, formatRelativeAge } from '../lib/api';
import {
  AMBULANCE_CATEGORY_OPTIONS,
  getSpecialtyMappingForEmergency,
  normalizeAmbulanceCategory,
} from '../lib/specialties';
import { LeafletMap } from './LeafletMap';
import { VisualBanner } from './VisualBanner';

interface AmbulanceAllocationModuleProps {
  state: AppStateSnapshot;
  selectedRequest: EmergencyRequest | null;
  onSelectRequest: (id: string) => void;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
  onNavigateModule: (moduleKey: string, requestId?: string) => void;
}

const EQUIPMENT_OPTIONS: AmbulanceEquipmentOption[] = [
  'Oxygen Support',
  'Ventilator Support',
  'Defibrillator',
  'Basic Emergency Equipment',
  'ICU Support',
];

const AMBULANCE_TYPE_OPTIONS: AmbulanceType[] = [
  ...AMBULANCE_CATEGORY_OPTIONS,
  'ICU Ambulance',
  'Patient Transport',
  'ALS (Advanced Life Support)',
  'BLS (Basic Life Support)',
  'MICU (Mobile ICU)',
  'Cardiac Care Unit',
];

const STATUS_UPDATE_OPTIONS: AmbulanceStatus[] = [
  'Available',
  'Assigned',
  'On the Way',
  'At Patient Location',
  'Transporting Patient',
  'Busy',
  'Out of Service',
];

const ACTIVE_MISSION_STATUSES: AmbulanceStatus[] = [
  'Assigned',
  'On the Way',
  'En Route to Patient',
  'At Patient Location',
  'Transporting Patient',
  'Transporting',
  'At Hospital',
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Unavailable';
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getRequiredEquipmentFromRequest(req: EmergencyRequest | null): AmbulanceEquipmentOption[] {
  if (!req) return ['Basic Emergency Equipment'];
  return getSpecialtyMappingForEmergency(
    req.emergencyType,
    req.severity,
    req.requiredSpecialty
  ).requiredAmbulanceEquipment;
}

function getStatusBadgeStyle(status: AmbulanceStatus): {
  classes: string;
  dot: string;
  label: string;
} {
  if (status === 'Available') {
    return {
      classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      dot: 'bg-[#16a34a]',
      label: 'Available',
    };
  }
  if (status === 'Assigned') {
    return {
      classes: 'border-amber-200 bg-amber-50 text-amber-900',
      dot: 'bg-[#d97706]',
      label: 'Assigned',
    };
  }
  if (status === 'Busy' || status === 'Out of Service' || status === 'Maintenance') {
    return {
      classes: 'border-red-200 bg-red-50 text-red-800',
      dot: 'bg-[#dc2626]',
      label: status,
    };
  }
  return {
    classes: 'border-amber-200 bg-amber-50 text-amber-900',
    dot: 'bg-[#d97706]',
    label: status,
  };
}

function getDriverAcceptanceStyle(status: AmbulanceAssignmentRecord['driverAcceptanceStatus']): {
  classes: string;
  text: string;
} {
  switch (status) {
    case 'Accepted':
      return { classes: 'border-emerald-200 bg-emerald-50 text-emerald-800', text: 'Accepted' };
    case 'Rejected':
      return { classes: 'border-red-200 bg-red-50 text-red-800', text: 'Rejected' };
    case 'Response Timeout':
      return {
        classes: 'border-red-200 bg-red-50 text-red-800',
        text: 'Response Timeout',
      };
    default:
      return {
        classes: 'border-amber-200 bg-amber-50 text-amber-900',
        text: 'Awaiting Driver Response',
      };
  }
}

function getCompatibilityStyle(comp?: AmbulanceRecommendation['equipmentCompatibility']): {
  classes: string;
  label: string;
} {
  if (comp === 'Full Match') {
    return { classes: 'border-emerald-200 bg-emerald-50 text-emerald-800', label: 'Full Match' };
  }
  if (comp === 'Partial Match') {
    return { classes: 'border-amber-200 bg-amber-50 text-amber-900', label: 'Partial Match' };
  }
  if (comp === 'Incompatible') {
    return { classes: 'border-red-200 bg-red-50 text-red-800', label: 'Incompatible' };
  }
  return { classes: 'border-blue-200 bg-sky-50 text-[#0b1f3a]', label: comp ?? 'Basic Support' };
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
        <AmbulanceIcon className="h-6 w-6 text-sky-200" />
        <span className="mt-1 text-[11px] font-semibold text-sky-100">{fallbackTitle}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

interface AmbulanceFormState {
  id: string;
  vehicleRegistrationNumber: string;
  type: AmbulanceType;
  vehicleModel: string;
  operatingProvider: string;
  contactNumber: string;
  driverName: string;
  driverId: string;
  driverContactNumber: string;
  driverLicenseNumber: string;
  equipment: AmbulanceEquipmentOption[];
  crewQualificationsText: string;
  cardiacMonitoring: boolean;
  respiratorySupport: boolean;
  neonatalIncubator: boolean;
  lat: string;
  lng: string;
  baseLocation: string;
  status: 'Available' | 'Busy' | 'Out of Service';
}

const EMPTY_FORM: AmbulanceFormState = {
  id: '',
  vehicleRegistrationNumber: '',
  type: 'Basic Life Support',
  vehicleModel: '',
  operatingProvider: '',
  contactNumber: '',
  driverName: '',
  driverId: '',
  driverContactNumber: '',
  driverLicenseNumber: '',
  equipment: ['Oxygen Support', 'Basic Emergency Equipment'],
  crewQualificationsText: 'EMT, Basic Life Support Crew',
  cardiacMonitoring: false,
  respiratorySupport: false,
  neonatalIncubator: false,
  lat: '37.7749',
  lng: '-122.4194',
  baseLocation: '',
  status: 'Available',
};

export function AmbulanceAllocationModule({
  state,
  selectedRequest,
  onSelectRequest,
  onStateUpdated,
  onNavigateModule,
}: AmbulanceAllocationModuleProps) {
  const waitingRequests = useMemo(
    () => state.requests.filter((r) => !r.assignedAmbulanceId && r.stage < 8),
    [state.requests]
  );

  const activeRequest =
    selectedRequest ?? waitingRequests[0] ?? state.requests[0] ?? null;

  // Smart Selection State
  const [requiredCapabilities, setRequiredCapabilities] = useState<AmbulanceEquipmentOption[]>(() =>
    getRequiredEquipmentFromRequest(activeRequest)
  );
  const [evaluation, setEvaluation] = useState<Module5EvaluationResult | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  // Assignment & Driver State
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [approvingAssignmentId, setApprovingAssignmentId] = useState<string | null>(null);
  const [advancingAssignmentId, setAdvancingAssignmentId] = useState<string | null>(null);
  const [notifFilter, setNotifFilter] = useState<'all' | 'Dispatcher' | 'Driver'>('all');

  // Fleet Registration / Edit State
  const [formOpen, setFormOpen] = useState(false);
  const [editingAmbulanceId, setEditingAmbulanceId] = useState<string | null>(null);
  const [formState, setFormState] = useState<AmbulanceFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [gpsDetecting, setGpsDetecting] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  // Fleet Filter & Map State
  const [fleetFilter, setFleetFilter] = useState<
    'all' | 'available' | 'assigned' | 'enroute' | 'busy' | 'out_of_service'
  >('all');
  const [mapFilter, setMapFilter] = useState<
    'all' | 'available' | 'assigned' | 'busy' | 'out_of_service'
  >('all');
  const [selectedAmbulanceId, setSelectedAmbulanceId] = useState<string | null>(
    state.ambulances[0]?.id ?? null
  );
  const [focusAmbulanceTrigger, setFocusAmbulanceTrigger] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const [fitAllTrigger, setFitAllTrigger] = useState(0);
  const [selectedRoute, setSelectedRoute] = useState<RouteLeg | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active'>('all');

  // Sync default equipment checklist when target request changes
  useEffect(() => {
    setRequiredCapabilities(getRequiredEquipmentFromRequest(activeRequest));
    setEvaluation(null);
    setEvalError(null);
  }, [activeRequest?.id]);

  // Auto-evaluate suitability when request or fleet updates
  const runSuitabilityEvaluation = async (
    reqId: string,
    caps: AmbulanceEquipmentOption[]
  ) => {
    setEvaluating(true);
    setEvalError(null);
    try {
      const result = await api.evaluateModule5({
        requestId: reqId,
        requiredCapabilities: caps,
      });
      setEvaluation(result);
    } catch (err) {
      setEvalError((err as Error).message);
    } finally {
      setEvaluating(false);
    }
  };

  useEffect(() => {
    if (!activeRequest) return;
    let cancelled = false;
    setEvaluating(true);
    api
      .evaluateModule5({
        requestId: activeRequest.id,
        requiredCapabilities: getRequiredEquipmentFromRequest(activeRequest),
      })
      .then((res) => {
        if (!cancelled) {
          setEvaluation(res);
          setEvalError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setEvalError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setEvaluating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRequest?.id, activeRequest?.lat, activeRequest?.lng, state.ambulances]);

  // Fetch verified OSRM route for the currently selected ambulance -> active patient when valid
  useEffect(() => {
    const selectedAmb = state.ambulances.find((a) => a.id === selectedAmbulanceId);
    if (
      !selectedAmb ||
      !activeRequest ||
      !Number.isFinite(selectedAmb.lat) ||
      !Number.isFinite(selectedAmb.lng) ||
      !Number.isFinite(activeRequest.lat) ||
      !Number.isFinite(activeRequest.lng)
    ) {
      setSelectedRoute(null);
      return;
    }

    const fromEvaluation = evaluation?.recommendations.find(
      (r) => r.ambulance.id === selectedAmb.id
    )?.routeLeg;
    if (fromEvaluation) {
      setSelectedRoute(fromEvaluation);
      return;
    }

    let cancelled = false;
    api
      .getRoute(selectedAmb.lat, selectedAmb.lng, activeRequest.lat, activeRequest.lng)
      .then((leg) => {
        if (!cancelled) setSelectedRoute(leg);
      })
      .catch(() => {
        if (!cancelled) setSelectedRoute(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAmbulanceId, activeRequest?.id, activeRequest?.lat, activeRequest?.lng, evaluation]);

  // Summary Metrics
  const totalAmbulances = state.ambulances.length;
  const availableAmbulancesCount = state.ambulances.filter((a) => a.status === 'Available').length;
  const assignedAmbulancesCount = state.ambulances.filter((a) =>
    ACTIVE_MISSION_STATUSES.includes(a.status)
  ).length;
  const busyAmbulancesCount = state.ambulances.filter(
    (a) => a.status === 'Busy' || a.status === 'Out of Service' || a.status === 'Maintenance'
  ).length;
  const pendingAcceptancesCount = state.ambulanceAssignments.filter(
    (a) => a.driverAcceptanceStatus === 'Awaiting Driver Response'
  ).length;

  // Linked Hospital Context from Module 3 / 4
  const linkedHospital = useMemo(() => {
    if (!activeRequest?.selectedHospitalId) return null;
    return state.hospitals.find((h) => h.id === activeRequest.selectedHospitalId) ?? null;
  }, [activeRequest?.selectedHospitalId, state.hospitals]);

  const linkedHospitalAcceptance = useMemo(() => {
    if (!activeRequest) return 'No Hospital Selected';
    if (!activeRequest.selectedHospitalId) return 'No Hospital Selected';
    const workflow = state.hospitalAcceptanceRequests.find(
      (ar) =>
        ar.requestId === activeRequest.id && ar.hospitalId === activeRequest.selectedHospitalId
    );
    if (workflow) return workflow.status;
    return activeRequest.hospitalAcceptanceConfirmed ? 'Accepted' : 'Acceptance Pending';
  }, [activeRequest, state.hospitalAcceptanceRequests]);

  // Filtered Fleet
  const filteredFleet = useMemo(() => {
    return state.ambulances.filter((a) => {
      if (fleetFilter === 'available') return a.status === 'Available';
      if (fleetFilter === 'assigned') return a.status === 'Assigned';
      if (fleetFilter === 'enroute') {
        return (
          a.status === 'On the Way' ||
          a.status === 'En Route to Patient' ||
          a.status === 'At Patient Location' ||
          a.status === 'Transporting Patient' ||
          a.status === 'Transporting' ||
          a.status === 'At Hospital'
        );
      }
      if (fleetFilter === 'busy') return a.status === 'Busy';
      if (fleetFilter === 'out_of_service') {
        return a.status === 'Out of Service' || a.status === 'Maintenance';
      }
      return true;
    });
  }, [state.ambulances, fleetFilter]);

  const availableOnlyFleet = useMemo(
    () => state.ambulances.filter((a) => a.status === 'Available'),
    [state.ambulances]
  );

  const mapAmbulances = useMemo(() => {
    return state.ambulances.filter((a) => {
      if (mapFilter === 'available') return a.status === 'Available';
      if (mapFilter === 'assigned') {
        return a.status === 'Assigned' || ACTIVE_MISSION_STATUSES.includes(a.status);
      }
      if (mapFilter === 'busy') return a.status === 'Busy';
      if (mapFilter === 'out_of_service') {
        return a.status === 'Out of Service' || a.status === 'Maintenance';
      }
      return true;
    });
  }, [state.ambulances, mapFilter]);

  const filteredNotifications = useMemo(() => {
    const sorted = [...state.ambulanceNotifications].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (notifFilter === 'all') return sorted;
    return sorted.filter((n) => n.recipientRole === notifFilter);
  }, [state.ambulanceNotifications, notifFilter]);

  const sortedAssignments = useMemo(() => {
    const sorted = [...state.ambulanceAssignments].sort(
      (a, b) => new Date(b.assignedAt).getTime() - new Date(a.assignedAt).getTime()
    );
    if (historyFilter === 'active') {
      return sorted.filter(
        (a) =>
          a.trackingStage < 8 &&
          a.driverAcceptanceStatus !== 'Rejected' &&
          a.driverAcceptanceStatus !== 'Response Timeout'
      );
    }
    return sorted;
  }, [state.ambulanceAssignments, historyFilter]);

  // Handlers
  const toggleRequiredCapability = (cap: AmbulanceEquipmentOption) => {
    setRequiredCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((item) => item !== cap) : [...prev, cap]
    );
  };

  const toggleFormEquipment = (cap: AmbulanceEquipmentOption) => {
    setFormState((prev) => ({
      ...prev,
      equipment: prev.equipment.includes(cap)
        ? prev.equipment.filter((item) => item !== cap)
        : [...prev.equipment, cap],
    }));
  };

  const handleConfirmAndAssign = async (rec: AmbulanceRecommendation) => {
    if (!activeRequest) return;
    setAssigningId(rec.ambulance.id);
    setActionBanner(null);
    try {
      const res = await api.createAmbulanceAssignment({
        requestId: activeRequest.id,
        ambulanceId: rec.ambulance.id,
        distanceKm: rec.roadDistanceKm ?? rec.straightLineDistanceKm ?? rec.distanceKm,
        estimatedTravelMinutes: rec.roadDurationMinutes ?? null,
        routeSource: rec.routeSource ?? null,
        requiredCapabilities,
      });
      onStateUpdated(res.state);
      setSelectedAmbulanceId(rec.ambulance.id);
      setActionBanner({
        type: 'success',
        message: `Assigned ${rec.ambulance.id} (${rec.ambulance.vehicleRegistrationNumber ?? rec.ambulance.callsign}) to ${activeRequest.id}. Status is now Assigned (Awaiting Driver Response) and in-app notifications were queued for Dispatcher and Driver.`,
      });
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    } finally {
      setAssigningId(null);
    }
  };

  const handleDriverResponse = async (
    assignmentId: string,
    status: 'Accepted' | 'Rejected'
  ) => {
    setRespondingId(assignmentId);
    setActionBanner(null);
    try {
      const res = await api.respondAmbulanceAssignment(assignmentId, {
        status,
        rejectionReason: status === 'Rejected' ? rejectionReasons[assignmentId]?.trim() : undefined,
      });
      onStateUpdated(res.state);
      setActionBanner({
        type: 'success',
        message:
          status === 'Accepted'
            ? `Driver ${res.assignment.driverName} accepted assignment ${assignmentId}. Ambulance tracking advanced to Stage 3 (Driver Accepted).`
            : `Driver ${res.assignment.driverName} rejected assignment ${assignmentId}. Ambulance ${res.assignment.ambulanceId} has been released back to Available.`,
      });
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    } finally {
      setRespondingId(null);
    }
  };

  const handleAdvanceTrackingStage = async (assignment: AmbulanceAssignmentRecord) => {
    const nextStage = assignment.trackingStage + 1;
    if (nextStage > 8) return;
    setAdvancingAssignmentId(assignment.id);
    setActionBanner(null);
    try {
      const res = await api.advanceAmbulanceAssignmentStatus(assignment.id, {
        targetStage: nextStage,
      });
      onStateUpdated(res.state);
      setActionBanner({
        type: 'success',
        message: `Assignment ${assignment.id} updated to Stage ${nextStage}/8 (${AMBULANCE_TRACKING_STAGES.find((s) => s.stage === nextStage)?.label ?? 'Updated'}).`,
      });
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    } finally {
      setAdvancingAssignmentId(null);
    }
  };

  const handleApproveAssignment = async (assignmentId: string) => {
    setApprovingAssignmentId(assignmentId);
    setActionBanner(null);
    try {
      const res = await api.approveAmbulanceAssignment(assignmentId, 'Dispatch Coordinator');
      onStateUpdated(res.state);
      setActionBanner({
        type: 'success',
        message: `Coordinator approved allocation ${assignmentId} (${res.assignment.ambulanceId} → ${res.assignment.requestId}).`,
      });
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    } finally {
      setApprovingAssignmentId(null);
    }
  };

  const handleAvailabilityStatusChange = async (ambulanceId: string, status: AmbulanceStatus) => {
    setUpdatingStatusId(ambulanceId);
    setActionBanner(null);
    try {
      const res = await api.updateAmbulance(ambulanceId, { status });
      onStateUpdated(res.state);
      setActionBanner({
        type: 'success',
        message: `Updated ${ambulanceId} availability status to ${status}.`,
      });
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const openNewRegistrationForm = () => {
    setEditingAmbulanceId(null);
    setFormState({
      ...EMPTY_FORM,
      id: `AMB-${String(state.ambulances.length + 101)}`,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (amb: Ambulance) => {
    setEditingAmbulanceId(amb.id);
    setFormState({
      id: amb.id,
      vehicleRegistrationNumber: amb.vehicleRegistrationNumber ?? amb.callsign,
      type: amb.type,
      vehicleModel: amb.vehicleModel ?? '',
      operatingProvider: amb.operatingProvider ?? '',
      contactNumber: amb.contactNumber ?? '',
      driverName: amb.driverName,
      driverId: amb.driverId ?? '',
      driverContactNumber: amb.driverContactNumber ?? '',
      driverLicenseNumber: amb.driverLicenseNumber ?? '',
      equipment:
        amb.equipment && amb.equipment.length > 0
          ? [...amb.equipment]
          : ['Oxygen Support', 'Basic Emergency Equipment'],
      crewQualificationsText: (amb.crewQualifications ?? []).join(', '),
      cardiacMonitoring: Boolean(amb.cardiacMonitoring),
      respiratorySupport: Boolean(amb.respiratorySupport),
      neonatalIncubator: Boolean(amb.neonatalIncubator),
      lat: String(amb.lat),
      lng: String(amb.lng),
      baseLocation: amb.baseLocation ?? amb.locationLabel,
      status:
        amb.status === 'Busy' || amb.status === 'Out of Service' ? amb.status : 'Available',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleDetectGpsForForm = () => {
    if (!navigator.geolocation) {
      setFormError('Browser geolocation is unavailable in this environment. Enter coordinates manually.');
      return;
    }
    setGpsDetecting(true);
    setFormError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFormState((prev) => ({
          ...prev,
          lat: pos.coords.latitude.toFixed(5),
          lng: pos.coords.longitude.toFixed(5),
        }));
        setGpsDetecting(false);
      },
      () => {
        setFormError('GPS permission denied or unavailable. Please enter latitude and longitude manually.');
        setGpsDetecting(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const latNum = Number(formState.lat);
    const lngNum = Number(formState.lng);
    if (!formState.id.trim()) {
      setFormError('Ambulance ID is required.');
      return;
    }
    if (!formState.vehicleRegistrationNumber.trim()) {
      setFormError('Vehicle Registration Number is required.');
      return;
    }
    if (!formState.vehicleModel.trim() || !formState.operatingProvider.trim()) {
      setFormError('Vehicle Model and Operating Hospital / Provider are required.');
      return;
    }
    if (!formState.contactNumber.trim() || !formState.driverName.trim() || !formState.driverId.trim() || !formState.driverContactNumber.trim()) {
      setFormError('Dispatch contact number, Driver Name, Driver ID, and Driver Contact Number are required.');
      return;
    }
    if (formState.equipment.length === 0) {
      setFormError('Select at least one equipment capability.');
      return;
    }
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      setFormError('Valid Latitude (-90..90) and Longitude (-180..180) are required.');
      return;
    }
    if (!formState.baseLocation.trim()) {
      setFormError('Base Location is required.');
      return;
    }

    const parsedCrew = formState.crewQualificationsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setFormSaving(true);
    try {
      if (editingAmbulanceId) {
        const res = await api.updateAmbulance(editingAmbulanceId, {
          vehicleRegistrationNumber: formState.vehicleRegistrationNumber.trim(),
          type: formState.type,
          vehicleModel: formState.vehicleModel.trim(),
          operatingProvider: formState.operatingProvider.trim(),
          contactNumber: formState.contactNumber.trim(),
          driverName: formState.driverName.trim(),
          driverId: formState.driverId.trim(),
          driverContactNumber: formState.driverContactNumber.trim(),
          driverLicenseNumber: formState.driverLicenseNumber.trim(),
          equipment: formState.equipment,
          crewQualifications: parsedCrew,
          cardiacMonitoring: formState.cardiacMonitoring,
          respiratorySupport: formState.respiratorySupport,
          neonatalIncubator: formState.neonatalIncubator,
          lat: latNum,
          lng: lngNum,
          baseLocation: formState.baseLocation.trim(),
          locationLabel: formState.baseLocation.trim(),
          status: formState.status,
        });
        onStateUpdated(res.state);
        setActionBanner({
          type: 'success',
          message: `Ambulance ${editingAmbulanceId} updated and saved.`,
        });
      } else {
        const res = await api.registerAmbulance({
          id: formState.id.trim().toUpperCase(),
          vehicleRegistrationNumber: formState.vehicleRegistrationNumber.trim().toUpperCase(),
          type: formState.type,
          vehicleModel: formState.vehicleModel.trim(),
          operatingProvider: formState.operatingProvider.trim(),
          contactNumber: formState.contactNumber.trim(),
          driverName: formState.driverName.trim(),
          driverId: formState.driverId.trim().toUpperCase(),
          driverContactNumber: formState.driverContactNumber.trim(),
          driverLicenseNumber: formState.driverLicenseNumber.trim(),
          equipment: formState.equipment,
          crewQualifications: parsedCrew,
          cardiacMonitoring: formState.cardiacMonitoring,
          respiratorySupport: formState.respiratorySupport,
          neonatalIncubator: formState.neonatalIncubator,
          lat: latNum,
          lng: lngNum,
          baseLocation: formState.baseLocation.trim(),
          locationLabel: formState.baseLocation.trim(),
          status: formState.status,
        });
        onStateUpdated(res.state);
        setSelectedAmbulanceId(res.ambulance.id);
        setActionBanner({
          type: 'success',
          message: `Registered new ambulance ${res.ambulance.id} (${res.ambulance.vehicleRegistrationNumber}) to the fleet.`,
        });
      }
      setFormOpen(false);
      setEditingAmbulanceId(null);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setFormSaving(false);
    }
  };

  const handleMarkNotificationRead = async (notif: AmbulanceAssignmentNotification) => {
    try {
      const res = await api.markAmbulanceNotificationRead(notif.id);
      onStateUpdated(res.state);
    } catch (err) {
      setActionBanner({ type: 'error', message: (err as Error).message });
    }
  };

  const handleFocusAmbulanceOnMap = (ambulanceId: string) => {
    setSelectedAmbulanceId(ambulanceId);
    setFocusAmbulanceTrigger((prev) => ({
      id: ambulanceId,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <VisualBanner
        eyebrow="Module 5 · Fleet Dispatch & Allocation"
        title="Smart Ambulance Allocation"
        subtitle="Identify, assign, and monitor the most suitable available ambulance for emergency requests."
        imageSrc="/src/assets/images/module1_ambulance_header_1796795711020.jpg"
        imageAlt="Modern emergency ambulance unit prepared for dispatch"
        metrics={[
          { label: 'Waiting Requests', value: String(waitingRequests.length) },
          { label: 'Available Units', value: String(availableAmbulancesCount) },
          { label: 'Pending Driver Ack', value: String(pendingAcceptancesCount) },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openNewRegistrationForm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Register Ambulance
            </button>
            {activeRequest && (
              <button
                type="button"
                onClick={() => onNavigateModule('routing', activeRequest.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163661] whitespace-nowrap"
              >
                Open Route Map
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        }
      />

      {/* 5 Summary KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-blue-100 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Total Registered Ambulances
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#0b1f3a]">
              <Truck className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {totalAmbulances}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Includes demo fleet &amp; registered units
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Available Ambulances</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#16a34a]">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#16a34a]">
            {availableAmbulancesCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Eligible for immediate dispatch</div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Assigned Ambulances</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-[#d97706]">
              <Navigation className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#d97706]">
            {assignedAmbulancesCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Assigned, en route, or transporting
          </div>
        </div>

        <div className="rounded-xl border border-red-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Busy Ambulances</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-[#dc2626]">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#dc2626]">
            {busyAmbulancesCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Busy, Out of Service, or Maintenance
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-sky-50/50 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Pending Driver Acceptances
            </span>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-[#d97706]">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {pendingAcceptancesCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Awaiting simulated driver response</div>
        </div>
      </section>

      {actionBanner && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium ${
            actionBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {actionBanner.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16a34a]" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#dc2626]" />
          )}
          <div className="flex-1">{actionBanner.message}</div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Ambulance Registration / Edit Form Drawer */}
      {formOpen && (
        <section className="rounded-xl border border-blue-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0b1f3a] text-white">
                <AmbulanceIcon className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#0b1f3a]">
                  {editingAmbulanceId
                    ? `Edit Ambulance Details (${editingAmbulanceId})`
                    : 'Register New Ambulance Unit'}
                </h2>
                <p className="text-xs text-slate-500">
                  Stores vehicle, driver credentials, medical equipment capabilities, and GPS base coordinates.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingAmbulanceId(null);
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>

          {formError && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#dc2626]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSubmitForm} className="mt-4 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Ambulance ID *
                </label>
                <input
                  type="text"
                  value={formState.id}
                  disabled={Boolean(editingAmbulanceId)}
                  onChange={(e) => setFormState({ ...formState, id: e.target.value })}
                  placeholder="AMB-105"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Vehicle Registration Number *
                </label>
                <input
                  type="text"
                  value={formState.vehicleRegistrationNumber}
                  onChange={(e) =>
                    setFormState({ ...formState, vehicleRegistrationNumber: e.target.value })
                  }
                  placeholder="CA-EMS-8821"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Ambulance Type *
                </label>
                <select
                  value={formState.type}
                  onChange={(e) =>
                    setFormState({ ...formState, type: e.target.value as AmbulanceType })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                >
                  {AMBULANCE_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Vehicle Model *
                </label>
                <input
                  type="text"
                  value={formState.vehicleModel}
                  onChange={(e) => setFormState({ ...formState, vehicleModel: e.target.value })}
                  placeholder="Mercedes-Benz Sprinter 3500"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Operating Hospital / Provider *
                </label>
                <input
                  type="text"
                  value={formState.operatingProvider}
                  onChange={(e) =>
                    setFormState({ ...formState, operatingProvider: e.target.value })
                  }
                  placeholder="SF General Emergency Medical Services"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Unit Dispatch Contact Number *
                </label>
                <input
                  type="text"
                  value={formState.contactNumber}
                  onChange={(e) => setFormState({ ...formState, contactNumber: e.target.value })}
                  placeholder="+1-415-555-0190"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 rounded-lg border border-blue-100 bg-sky-50/40 p-4 md:grid-cols-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Driver Name *
                </label>
                <input
                  type="text"
                  value={formState.driverName}
                  onChange={(e) => setFormState({ ...formState, driverName: e.target.value })}
                  placeholder="Jordan Rivera"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Driver ID *</label>
                <input
                  type="text"
                  value={formState.driverId}
                  onChange={(e) => setFormState({ ...formState, driverId: e.target.value })}
                  placeholder="DRV-205"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Driver Contact Number *
                </label>
                <input
                  type="text"
                  value={formState.driverContactNumber}
                  onChange={(e) =>
                    setFormState({ ...formState, driverContactNumber: e.target.value })
                  }
                  placeholder="+1-415-555-0299"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Driving License Number
                </label>
                <input
                  type="text"
                  value={formState.driverLicenseNumber}
                  onChange={(e) =>
                    setFormState({ ...formState, driverLicenseNumber: e.target.value })
                  }
                  placeholder="CA-DL-904512"
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Equipment &amp; Capabilities *
              </label>
              <div className="mt-2 flex flex-wrap gap-2.5">
                {EQUIPMENT_OPTIONS.map((cap) => {
                  const checked = formState.equipment.includes(cap);
                  return (
                    <label
                      key={cap}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        checked
                          ? 'border-[#1d4ed8] bg-sky-50 text-[#0b1f3a]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleFormEquipment(cap)}
                        className="accent-[#1d4ed8]"
                      />
                      <span>{cap}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Crew Qualifications (comma-separated)
                </label>
                <input
                  type="text"
                  value={formState.crewQualificationsText}
                  onChange={(e) =>
                    setFormState({ ...formState, crewQualificationsText: e.target.value })
                  }
                  placeholder="ACLS Paramedic, Critical Care RN"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Specialty Clinical Systems
                </label>
                <div className="mt-2 flex flex-wrap gap-3 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={formState.cardiacMonitoring}
                      onChange={(e) =>
                        setFormState({ ...formState, cardiacMonitoring: e.target.checked })
                      }
                      className="accent-[#1d4ed8]"
                    />
                    <span>Cardiac Monitoring</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={formState.respiratorySupport}
                      onChange={(e) =>
                        setFormState({ ...formState, respiratorySupport: e.target.checked })
                      }
                      className="accent-[#1d4ed8]"
                    />
                    <span>Respiratory Support</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={formState.neonatalIncubator}
                      onChange={(e) =>
                        setFormState({ ...formState, neonatalIncubator: e.target.checked })
                      }
                      className="accent-[#1d4ed8]"
                    />
                    <span>Neonatal Incubator</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Current Latitude *
                </label>
                <input
                  type="text"
                  value={formState.lat}
                  onChange={(e) => setFormState({ ...formState, lat: e.target.value })}
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Current Longitude *
                </label>
                <input
                  type="text"
                  value={formState.lng}
                  onChange={(e) => setFormState({ ...formState, lng: e.target.value })}
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Base Location / Station *
                </label>
                <input
                  type="text"
                  value={formState.baseLocation}
                  onChange={(e) => setFormState({ ...formState, baseLocation: e.target.value })}
                  placeholder="Civic Center Dispatch Bay"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Availability Status *
                </label>
                <select
                  value={formState.status}
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      status: e.target.value as 'Available' | 'Busy' | 'Out of Service',
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                >
                  <option value="Available">Available</option>
                  <option value="Busy">Busy</option>
                  <option value="Out of Service">Out of Service</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={handleDetectGpsForForm}
                disabled={gpsDetecting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#0b1f3a] hover:bg-slate-50 disabled:opacity-60"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#1d4ed8]" />
                {gpsDetecting ? 'Detecting Browser GPS...' : 'Detect Coordinates via GPS'}
              </button>

              <button
                type="submit"
                disabled={formSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163661] disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" />
                {formSaving
                  ? 'Saving...'
                  : editingAmbulanceId
                    ? 'Save Ambulance Changes'
                    : 'Register Ambulance'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Section A: Waiting Requests & Smart Ambulance Allocation Panel */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Emergency Requests Waiting for Assignment */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-4">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200">
              <ImageWithFallback
                src="/src/assets/images/mediroute_hero_dispatch_1796794689127.jpg"
                alt="Emergency dispatch control center"
                fallbackTitle="Dispatch"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#0b1f3a]">
                Emergency Requests Waiting for Assignment
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Select a request to match Module 1 details, Module 2 pickup GPS, and Module 3/4 hospital destination.
              </p>
            </div>
          </div>

          <div className="mt-4">
            <label className="block text-[11px] font-semibold text-slate-600">
              Active / Target Request Selector
            </label>
            <select
              value={activeRequest?.id ?? ''}
              onChange={(e) => {
                setActionBanner(null);
                onSelectRequest(e.target.value);
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
            >
              {state.requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.patientName} ({r.emergencyType} ·{' '}
                  {r.assignedAmbulanceId ? `Unit ${r.assignedAmbulanceId}` : 'Waiting'})
                </option>
              ))}
            </select>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#0b1f3a]">
              <span>Unassigned Queue ({waitingRequests.length})</span>
            </div>
            {waitingRequests.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                All open emergency requests currently have an assigned ambulance.
              </div>
            ) : (
              waitingRequests.map((req) => {
                const isSelected = activeRequest?.id === req.id;
                return (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => onSelectRequest(req.id)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[#1d4ed8] bg-sky-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-[#0b1f3a]">
                        {req.id} · {req.patientName}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          req.severity === 'Critical'
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : req.severity === 'High'
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-blue-200 bg-sky-50 text-[#0b1f3a]'
                        }`}
                      >
                        {req.severity}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-600">{req.emergencyType}</div>
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                      <MapPin className="h-3 w-3 shrink-0 text-[#1d4ed8]" />
                      <span className="truncate">{req.locationLabel}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Smart Ambulance Allocation Panel */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-3">
              <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200">
                <ImageWithFallback
                  src="/src/assets/images/mediroute_ai_routing_1796794689262.jpg"
                  alt="Ambulance GPS routing and distance analysis"
                  fallbackTitle="GPS Routing"
                  className="h-full w-full object-cover"
                />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#0b1f3a]">
                  Ambulance Allocation &amp; Suitability Ranking
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Evaluates available unassigned units using Haversine straight-line distance, verified OSRM road travel time when reachable, equipment match, and location freshness.
                </p>
              </div>
            </div>

            {activeRequest && (
              <button
                type="button"
                onClick={() => runSuitabilityEvaluation(activeRequest.id, requiredCapabilities)}
                disabled={evaluating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163661] disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${evaluating ? 'animate-spin' : ''}`} />
                {evaluating ? 'Evaluating...' : 'Find Suitable Ambulance'}
              </button>
            )}
          </div>

          {!activeRequest ? (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              No emergency requests found. Create an emergency request in Module 1 first.
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {/* Integrated Context Strip: Module 1 + Module 2 + Module 3/4 */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-blue-100 bg-sky-50/50 p-3">
                  <div className="text-[11px] font-semibold text-[#1d4ed8]">
                    Module 1 · Patient &amp; Emergency
                  </div>
                  <div className="mt-1 text-xs font-bold text-[#0b1f3a]">
                    {activeRequest.patientName} ({activeRequest.id})
                  </div>
                  <div className="mt-0.5 text-xs text-slate-700">
                    {activeRequest.emergencyType} · {activeRequest.severity}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {activeRequest.assignedAmbulanceId
                      ? `Assigned Unit: ${activeRequest.assignedAmbulanceId}`
                      : 'Awaiting ambulance assignment'}
                  </div>
                </div>

                <div className="rounded-lg border border-blue-100 bg-sky-50/50 p-3">
                  <div className="text-[11px] font-semibold text-[#1d4ed8]">
                    Module 2 · Confirmed Pickup Location
                  </div>
                  <div className="mt-1 truncate text-xs font-bold text-[#0b1f3a]">
                    {activeRequest.locationLabel}
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-600">
                    {Number.isFinite(activeRequest.lat) && Number.isFinite(activeRequest.lng)
                      ? `Lat ${activeRequest.lat.toFixed(5)} · Lng ${activeRequest.lng.toFixed(5)}`
                      : 'Missing pickup coordinates'}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Source: {activeRequest.locationSource}
                  </div>
                </div>

                <div className="rounded-lg border border-blue-100 bg-sky-50/50 p-3">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-[#1d4ed8]">
                    <Building2 className="h-3.5 w-3.5" />
                    Module 3/4 · Linked Destination Hospital
                  </div>
                  {linkedHospital ? (
                    <>
                      <div className="mt-1 truncate text-xs font-bold text-[#0b1f3a]">
                        {linkedHospital.name}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-600">
                        {linkedHospital.address}
                      </div>
                      <div className="mt-1 text-[11px] font-semibold text-[#0b1f3a]">
                        Hospital Acceptance: {linkedHospitalAcceptance}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-1 text-xs font-semibold text-slate-700">
                        No hospital selected yet
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigateModule('recommendation', activeRequest.id)}
                        className="mt-1.5 text-[11px] font-semibold text-[#1d4ed8] hover:underline"
                      >
                        Select Hospital in Module 4 →
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Required Ambulance Capabilities Filter */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-[#0b1f3a]">
                      Required Ambulance Equipment &amp; Specialty Class
                    </span>
                    {(() => {
                      const plan = getSpecialtyMappingForEmergency(
                        activeRequest.emergencyType,
                        activeRequest.severity,
                        activeRequest.requiredSpecialty
                      );
                      return (
                        <div className="mt-0.5 text-[11px] text-[#1d4ed8]">
                          Recommended Class: <strong>{plan.recommendedAmbulanceCategory}</strong> · Crew:{' '}
                          {plan.requiredCrewQualifications.join(', ')}
                        </div>
                      );
                    })()}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {evaluation?.routingMessage ?? 'Checking routing availability...'}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {EQUIPMENT_OPTIONS.map((cap) => {
                    const active = requiredCapabilities.includes(cap);
                    return (
                      <label
                        key={cap}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                          active
                            ? 'border-[#1d4ed8] bg-white text-[#0b1f3a]'
                            : 'border-slate-200 bg-slate-100/70 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleRequiredCapability(cap)}
                          className="accent-[#1d4ed8]"
                        />
                        {cap}
                      </label>
                    );
                  })}
                </div>
              </div>

              {evalError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {evalError}
                </div>
              )}

              {/* Candidate Ranking List */}
              {evaluation && evaluation.recommendations.length === 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
                  {evaluation.message || 'No suitable available ambulance found.'}
                </div>
              ) : (
                <div className="space-y-3">
                  {(evaluation?.recommendations ?? []).map((rec, index) => {
                    const compStyle = getCompatibilityStyle(rec.equipmentCompatibility);
                    const alreadyAssignedReq = Boolean(activeRequest.assignedAmbulanceId);
                    const canAssign =
                      rec.isCompatible !== false &&
                      rec.ambulance.status === 'Available' &&
                      !alreadyAssignedReq &&
                      activeRequest.stage < 8;

                    return (
                      <div
                        key={rec.ambulance.id}
                        className={`rounded-xl border p-4 transition-colors ${
                          index === 0 && rec.isCompatible !== false
                            ? 'border-blue-200 bg-sky-50/40'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              {index === 0 && rec.isCompatible !== false && (
                                <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Recommended #1
                                </span>
                              )}
                              <span className="font-mono-tabular text-sm font-bold text-[#0b1f3a]">
                                {rec.ambulance.id} ·{' '}
                                {rec.ambulance.vehicleRegistrationNumber ?? rec.ambulance.callsign}
                              </span>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${compStyle.classes}`}
                              >
                                {compStyle.label}
                              </span>
                              <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                {rec.isDemoData !== false ? 'Demo Data' : 'Registered Unit'}
                              </span>
                            </div>

                            <div className="mt-1 text-xs text-slate-600">
                              <span className="font-semibold text-[#0b1f3a]">
                                {rec.ambulanceCategory ?? normalizeAmbulanceCategory(rec.ambulance.type)}
                              </span>{' '}
                              · Driver:{' '}
                              <span className="font-semibold text-[#0b1f3a]">
                                {rec.ambulance.driverName}
                              </span>{' '}
                              {rec.ambulance.driverContactNumber && (
                                <span className="font-mono-tabular text-slate-500">
                                  ({rec.ambulance.driverContactNumber})
                                </span>
                              )}
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${
                                  rec.crewCompatible !== false
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-red-200 bg-red-50 text-[#dc2626]'
                                }`}
                              >
                                {rec.crewCompatible !== false ? 'Crew Compatible' : 'Crew Mismatch'}
                              </span>
                              {(rec.ambulance.crewQualifications ?? []).map((qual) => (
                                <span
                                  key={qual}
                                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-700"
                                >
                                  {qual}
                                </span>
                              ))}
                              {rec.ambulance.cardiacMonitoring && (
                                <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-medium text-[#1d4ed8]">
                                  Cardiac Monitoring
                                </span>
                              )}
                              {rec.ambulance.respiratorySupport && (
                                <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 font-medium text-[#0d9488]">
                                  Respiratory Support
                                </span>
                              )}
                              {rec.ambulance.neonatalIncubator && (
                                <span className="rounded border border-purple-200 bg-purple-50 px-1.5 py-0.5 font-medium text-purple-800">
                                  Neonatal Incubator
                                </span>
                              )}
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
                              <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                                Straight-line:{' '}
                                {rec.straightLineDistanceKm !== null &&
                                rec.straightLineDistanceKm !== undefined
                                  ? `${rec.straightLineDistanceKm.toFixed(2)} km`
                                  : 'Unavailable'}
                              </span>
                              <span className="font-mono-tabular text-slate-700">
                                {rec.routeAvailable && rec.roadDurationMinutes !== null
                                  ? `Est. Road Travel (OSRM): ${rec.roadDistanceKm?.toFixed(2)} km · ${rec.roadDurationMinutes} min`
                                  : 'Road travel time unavailable (OSRM unreachable)'}
                              </span>
                              <span
                                className={`font-medium ${
                                  rec.locationFreshness === 'Stale'
                                    ? 'text-[#d97706]'
                                    : 'text-[#16a34a]'
                                }`}
                              >
                                Location: {rec.locationFreshness ?? 'Current'}
                              </span>
                            </div>

                            <div className="mt-1.5 text-[11px] text-slate-600">
                              {rec.reason}
                              {rec.crewMatchDetail ? ` (${rec.crewMatchDetail})` : ''}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="text-right">
                              <div className="font-mono-tabular text-base font-bold text-[#0b1f3a]">
                                {rec.suitabilityScore}/100
                              </div>
                              <div className="text-[10px] text-slate-500">Suitability Score</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleFocusAmbulanceOnMap(rec.ambulance.id)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0b1f3a] hover:bg-slate-50"
                            >
                              View on Map
                            </button>
                            <button
                              type="button"
                              onClick={() => handleConfirmAndAssign(rec)}
                              disabled={!canAssign || assigningId !== null}
                              className="rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                            >
                              {assigningId === rec.ambulance.id
                                ? 'Assigning...'
                                : alreadyAssignedReq
                                  ? 'Request Assigned'
                                  : 'Confirm & Assign Ambulance'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Section B: Demonstration Driver Acceptance + In-App Dispatch Notifications */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Driver Acceptance Panel */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-6">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200">
              <ImageWithFallback
                src="/src/assets/images/ambulance_driver_crew_1796806243224.jpg"
                alt="Ambulance driver and medical crew"
                fallbackTitle="Driver Crew"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#0b1f3a]">
                  Driver Acceptance Status
                </h2>
                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                  Demonstration Driver Panel (Simulated)
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                No live external driver mobile app is connected. Drivers explicitly Accept or Reject assignments here; units are never auto-accepted.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {state.ambulanceAssignments.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                No ambulance assignments have been dispatched yet.
              </div>
            ) : (
              [...state.ambulanceAssignments]
                .sort(
                  (a, b) =>
                    (a.driverAcceptanceStatus === 'Awaiting Driver Response' ? 0 : 1) -
                      (b.driverAcceptanceStatus === 'Awaiting Driver Response' ? 0 : 1) ||
                    new Date(b.assignedAt).getTime() - new Date(a.assignedAt).getTime()
                )
                .slice(0, 6)
                .map((assignment) => {
                  const badge = getDriverAcceptanceStyle(assignment.driverAcceptanceStatus);
                  const isAwaiting =
                    assignment.driverAcceptanceStatus === 'Awaiting Driver Response';

                  return (
                    <div
                      key={assignment.id}
                      className={`rounded-lg border p-3.5 ${
                        isAwaiting
                          ? 'border-amber-200 bg-amber-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-mono-tabular text-xs font-bold text-[#0b1f3a]">
                          {assignment.id} · {assignment.requestId} → {assignment.ambulanceId}
                        </div>
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${badge.classes}`}
                        >
                          {badge.text}
                        </span>
                      </div>

                      <div className="mt-1.5 grid grid-cols-1 gap-1 text-xs text-slate-600 sm:grid-cols-2">
                        <div>
                          <span className="font-semibold text-slate-800">Driver:</span>{' '}
                          {assignment.driverName} ({assignment.driverId})
                        </div>
                        <div>
                          <span className="font-semibold text-slate-800">Emergency:</span>{' '}
                          {assignment.emergencyType} ({assignment.severity})
                        </div>
                        <div className="truncate">
                          <span className="font-semibold text-slate-800">Pickup:</span>{' '}
                          {assignment.pickupLocation}
                        </div>
                        <div className="font-mono-tabular">
                          <span className="font-semibold text-slate-800">Assigned:</span>{' '}
                          {formatDateTime(assignment.assignedAt)}
                          {assignment.estimatedTravelMinutes !== null
                            ? ` · Est. ${assignment.estimatedTravelMinutes} min`
                            : ''}
                        </div>
                      </div>

                      {assignment.rejectionReason && (
                        <div className="mt-1.5 text-[11px] font-medium text-[#dc2626]">
                          Rejection Reason: {assignment.rejectionReason}
                        </div>
                      )}

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`rounded border px-2 py-0.5 font-semibold ${
                            assignment.coordinatorApproved
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          {assignment.coordinatorApproved
                            ? `Coordinator Approved (${assignment.coordinatorApprovedBy ?? 'Dispatch Coordinator'})`
                            : 'Coordinator Approval Pending'}
                        </span>
                        {!assignment.coordinatorApproved &&
                          assignment.driverAcceptanceStatus !== 'Rejected' && (
                            <button
                              type="button"
                              disabled={approvingAssignmentId === assignment.id}
                              onClick={() => void handleApproveAssignment(assignment.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#1d4ed8] bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-sky-100 disabled:opacity-50"
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {approvingAssignmentId === assignment.id
                                ? 'Approving...'
                                : 'Approve Allocation'}
                            </button>
                          )}
                      </div>

                      {isAwaiting && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-amber-200/70 pt-2.5">
                          <input
                            type="text"
                            value={rejectionReasons[assignment.id] ?? ''}
                            onChange={(e) =>
                              setRejectionReasons((prev) => ({
                                ...prev,
                                [assignment.id]: e.target.value,
                              }))
                            }
                            placeholder="Optional rejection reason..."
                            className="min-w-[160px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1d4ed8] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleDriverResponse(assignment.id, 'Accepted')}
                            disabled={respondingId === assignment.id}
                            className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            Accept Assignment
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDriverResponse(assignment.id, 'Rejected')}
                            disabled={respondingId === assignment.id}
                            className="inline-flex items-center gap-1 rounded-md bg-[#dc2626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject Assignment
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
            )}
          </div>
        </div>

        {/* In-App Assignment Notification System */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
                <Bell className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#0b1f3a]">
                  In-App Assignment Notifications
                </h2>
                <p className="text-xs text-slate-500">
                  Channel: In-App Dispatch Notification (SMS/WhatsApp external gateways are not active).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['all', 'Dispatcher', 'Driver'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setNotifFilter(tab)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    notifFilter === tab
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'all' ? 'All' : tab}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
            {filteredNotifications.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                No in-app assignment notifications recorded yet.
              </div>
            ) : (
              filteredNotifications.map((notif) => {
                const isRead = notif.deliveryStatus === 'Read';
                return (
                  <div
                    key={notif.id}
                    className={`rounded-lg border p-3 text-xs ${
                      isRead
                        ? 'border-slate-200 bg-white'
                        : 'border-blue-200 bg-sky-50/50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded border border-blue-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#0b1f3a]">
                          {notif.recipientRole}
                        </span>
                        <span className="text-[10px] font-semibold text-[#1d4ed8]">
                          {notif.channelLabel}
                        </span>
                      </div>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          isRead
                            ? 'border-slate-200 bg-slate-50 text-slate-600'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {notif.deliveryStatus}
                      </span>
                    </div>

                    <div className="mt-1.5 font-medium text-[#0b1f3a]">{notif.message}</div>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-mono-tabular">
                        Req {notif.requestId} · {notif.ambulanceId} ({notif.vehicleRegistrationNumber}) ·{' '}
                        {notif.driverName}
                      </span>
                      <div className="flex items-center gap-2">
                        <span>{formatDateTime(notif.createdAt)}</span>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => handleMarkNotificationRead(notif)}
                            className="font-semibold text-[#1d4ed8] hover:underline"
                          >
                            Mark Read
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Section C: Interactive Ambulance Location Map */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0b1f3a]">Ambulance Location Map</h2>
            <p className="text-xs text-slate-500">
              Visualizes registered and demonstration ambulance coordinates alongside active emergency requests. Simulated coordinates are clearly marked in popups.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'All Ambulances' },
                  { id: 'available', label: 'Available' },
                  { id: 'assigned', label: 'Assigned' },
                  { id: 'busy', label: 'Busy' },
                  { id: 'out_of_service', label: 'Out of Service' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMapFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    mapFilter === tab.id
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                if (selectedAmbulanceId) {
                  handleFocusAmbulanceOnMap(selectedAmbulanceId);
                }
              }}
              disabled={!selectedAmbulanceId}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0b1f3a] hover:bg-slate-50 disabled:opacity-50"
            >
              Focus Selected Ambulance
            </button>

            <button
              type="button"
              onClick={() => setFitAllTrigger((c) => c + 1)}
              className="rounded-lg bg-[#0b1f3a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163661]"
            >
              Fit All Ambulances
            </button>
          </div>
        </div>

        <LeafletMap
          hospitals={state.hospitals}
          ambulances={mapAmbulances}
          requests={state.requests}
          selectedRequest={activeRequest}
          selectedAmbulanceId={selectedAmbulanceId}
          secondaryRoute={selectedRoute}
          fleetStatusColorMode={true}
          showHospitals={false}
          showPatient={true}
          showAmbulances={true}
          confirmedPatientCoords={
            activeRequest &&
            Number.isFinite(activeRequest.lat) &&
            Number.isFinite(activeRequest.lng)
              ? { lat: activeRequest.lat, lng: activeRequest.lng }
              : null
          }
          patientCoordsForAmbulances={
            activeRequest &&
            Number.isFinite(activeRequest.lat) &&
            Number.isFinite(activeRequest.lng)
              ? { lat: activeRequest.lat, lng: activeRequest.lng }
              : null
          }
          fitAllMarkersTrigger={fitAllTrigger}
          focusAmbulanceTrigger={focusAmbulanceTrigger}
          onSelectAmbulance={(id) => setSelectedAmbulanceId(id)}
          onSelectRequest={(id) => onSelectRequest(id)}
          heightClass="h-[380px]"
        />

        {selectedAmbulanceId && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Selected Map Unit:{' '}
              <strong className="font-mono-tabular text-[#0b1f3a]">{selectedAmbulanceId}</strong>
            </span>
            <span>
              {selectedRoute
                ? `Verified OSRM Route (${selectedRoute.distanceKm.toFixed(2)} km · ${selectedRoute.durationMinutes} min) displayed to ${activeRequest?.id ?? 'patient'}`
                : 'No OSRM road route polyline displayed (straight-line coordinates shown).'}
            </span>
          </div>
        )}
      </section>

      {/* Section D: Ambulance Fleet Overview, Available Units & Availability Management */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200">
              <ImageWithFallback
                src="/src/assets/images/mediroute_ambulance_fleet_1796794689476.jpg"
                alt="Ambulance fleet overview"
                fallbackTitle="Fleet"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0b1f3a]">
                Ambulance Fleet Overview &amp; Availability Management
              </h2>
              <p className="text-xs text-slate-500">
                Inspect all registered and demonstration ambulances, update operational status, or edit fleet metadata. Available now: {availableOnlyFleet.length} unit(s).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'available', label: 'Available' },
                  { id: 'assigned', label: 'Assigned' },
                  { id: 'enroute', label: 'On the Way' },
                  { id: 'busy', label: 'Busy' },
                  { id: 'out_of_service', label: 'Out of Service' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFleetFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    fleetFilter === tab.id
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={openNewRegistrationForm}
              className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Ambulance
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="px-4 py-3">Ambulance &amp; Vehicle</th>
                <th className="px-4 py-3">Type &amp; Equipment</th>
                <th className="px-4 py-3">Driver Details</th>
                <th className="px-4 py-3">Location &amp; Freshness</th>
                <th className="px-4 py-3">Availability Status</th>
                <th className="px-4 py-3">Assigned Request</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFleet.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-500">
                    No ambulances match the selected filter.
                  </td>
                </tr>
              ) : (
                filteredFleet.map((amb) => {
                  const statusBadge = getStatusBadgeStyle(amb.status);
                  return (
                    <tr key={amb.id} className="hover:bg-sky-50/30">
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                            {amb.id}
                          </span>
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600">
                            {amb.isDemo !== false ? 'Demo Data' : 'Registered'}
                          </span>
                        </div>
                        <div className="font-mono-tabular mt-0.5 text-[11px] font-medium text-[#1d4ed8]">
                          {amb.vehicleRegistrationNumber ?? amb.callsign}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {amb.vehicleModel ?? amb.callsign}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {amb.operatingProvider ?? 'MediRoute EMS Fleet'}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-slate-800">
                          {normalizeAmbulanceCategory(amb.type)}
                        </div>
                        <div className="text-[11px] text-slate-500">{amb.type}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {(amb.equipment ?? ['Basic Emergency Equipment']).map((eq) => (
                            <span
                              key={eq}
                              className="rounded border border-blue-100 bg-sky-50 px-1.5 py-0.5 text-[10px] text-[#0b1f3a]"
                            >
                              {eq}
                            </span>
                          ))}
                        </div>
                        {(amb.crewQualifications?.length || amb.cardiacMonitoring || amb.respiratorySupport || amb.neonatalIncubator) && (
                          <div className="mt-1 text-[10px] text-slate-500">
                            Crew: {(amb.crewQualifications ?? []).join(', ') || 'Standard EMT'}
                            {amb.cardiacMonitoring ? ' · Cardiac' : ''}
                            {amb.respiratorySupport ? ' · Respiratory' : ''}
                            {amb.neonatalIncubator ? ' · Neonatal' : ''}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-[#0b1f3a]">{amb.driverName}</div>
                        <div className="font-mono-tabular text-[11px] text-slate-500">
                          ID: {amb.driverId ?? 'Unlisted'}
                        </div>
                        <div className="mt-0.5 inline-flex items-center gap-1 font-mono-tabular text-[11px] text-slate-600">
                          <Phone className="h-3 w-3 text-slate-400" />
                          {amb.driverContactNumber ?? amb.contactNumber ?? 'Unavailable'}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-slate-800">{amb.locationLabel}</div>
                        <div className="font-mono-tabular text-[11px] text-slate-500">
                          {amb.lat.toFixed(4)}, {amb.lng.toFixed(4)}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          Updated:{' '}
                          {amb.lastUpdated ? formatRelativeAge(amb.lastUpdated) : 'Demo baseline'}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadge.classes}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
                          {statusBadge.label}
                        </span>
                        <div className="mt-1.5">
                          <select
                            aria-label={`Update status for ${amb.id}`}
                            value={
                              STATUS_UPDATE_OPTIONS.includes(amb.status) ? amb.status : 'Available'
                            }
                            disabled={updatingStatusId === amb.id}
                            onChange={(e) =>
                              handleAvailabilityStatusChange(
                                amb.id,
                                e.target.value as AmbulanceStatus
                              )
                            }
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none disabled:opacity-50"
                          >
                            {STATUS_UPDATE_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      <td className="font-mono-tabular px-4 py-3 align-top text-slate-700">
                        {amb.assignedRequestId ?? '—'}
                      </td>

                      <td className="px-4 py-3 align-top text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditForm(amb)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0b1f3a] hover:bg-slate-50"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFocusAmbulanceOnMap(amb.id)}
                            className="rounded border border-blue-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-[#1d4ed8] hover:bg-blue-100"
                          >
                            Focus Map
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section E: Recent Assignment History & 8-Stage Status Tracking Timeline */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0b1f3a] text-white">
              <History className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0b1f3a]">
                Recent Assignment History &amp; 8-Stage Status Tracking
              </h2>
              <p className="text-xs text-slate-500">
                Chronological assignment records with strict forward workflow stages. Stage progressions are operator-controlled simulated workflow updates.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setHistoryFilter('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                historyFilter === 'all' ? 'bg-white text-[#0b1f3a] shadow-xs' : 'text-slate-600'
              }`}
            >
              All History ({state.ambulanceAssignments.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryFilter('active')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                historyFilter === 'active'
                  ? 'bg-white text-[#0b1f3a] shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Active Missions
            </button>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          {sortedAssignments.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              No ambulance assignment history matches the selected filter.
            </div>
          ) : (
            sortedAssignments.map((assignment) => {
              const driverBadge = getDriverAcceptanceStyle(assignment.driverAcceptanceStatus);
              const nextStageObj = AMBULANCE_TRACKING_STAGES.find(
                (s) => s.stage === assignment.trackingStage + 1
              );
              const canAdvanceStage =
                assignment.driverAcceptanceStatus === 'Accepted' &&
                assignment.trackingStage >= 3 &&
                assignment.trackingStage < 8;

              return (
                <div
                  key={assignment.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/40 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-sm font-bold text-[#0b1f3a]">
                          {assignment.id}
                        </span>
                        <span className="font-mono-tabular rounded border border-blue-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#1d4ed8]">
                          Req {assignment.requestId}
                        </span>
                        <span className="font-mono-tabular rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0b1f3a]">
                          {assignment.ambulanceId} ({assignment.vehicleRegistrationNumber})
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${driverBadge.classes}`}
                        >
                          Driver: {driverBadge.text}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                            assignment.coordinatorApproved
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          {assignment.coordinatorApproved
                            ? `Coordinator Approved (${assignment.coordinatorApprovedBy ?? 'Coordinator'})`
                            : 'Coordinator Pending'}
                        </span>
                        <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                          Simulated Workflow · Demo Data
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>
                          <strong>Patient:</strong> {assignment.patientName} (
                          {assignment.emergencyType})
                        </span>
                        <span>
                          <strong>Driver:</strong> {assignment.driverName} (
                          {assignment.driverContactNumber})
                        </span>
                        <span>
                          <strong>Destination Hospital:</strong>{' '}
                          {assignment.hospitalName
                            ? `${assignment.hospitalName} (Hospital Status: ${assignment.hospitalAcceptanceStatus})`
                            : 'Not yet selected'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-right text-[11px] text-slate-500">
                        <div>Assigned: {formatDateTime(assignment.assignedAt)}</div>
                        <div>Updated: {formatDateTime(assignment.lastUpdated)}</div>
                      </div>
                      {!assignment.coordinatorApproved &&
                        assignment.driverAcceptanceStatus !== 'Rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleApproveAssignment(assignment.id)}
                            disabled={approvingAssignmentId === assignment.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1d4ed8] bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#1d4ed8] hover:bg-sky-100 disabled:opacity-60"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {approvingAssignmentId === assignment.id
                              ? 'Approving...'
                              : 'Approve Allocation'}
                          </button>
                        )}
                      {canAdvanceStage && nextStageObj && (
                        <button
                          type="button"
                          onClick={() => handleAdvanceTrackingStage(assignment)}
                          disabled={advancingAssignmentId === assignment.id}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163661] disabled:opacity-60"
                        >
                          <Activity className="h-3.5 w-3.5" />
                          {advancingAssignmentId === assignment.id
                            ? 'Updating...'
                            : `Advance to: ${nextStageObj.label}`}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 8-Stage Progress Stepper */}
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                    {AMBULANCE_TRACKING_STAGES.map((step) => {
                      const completed = assignment.trackingStage >= step.stage;
                      const current = assignment.trackingStage === step.stage;
                      const rejectedAtStage2 =
                        assignment.driverAcceptanceStatus === 'Rejected' && step.stage > 2;
                      return (
                        <div
                          key={step.stage}
                          className={`rounded-lg border p-2 text-[11px] ${
                            rejectedAtStage2
                              ? 'border-slate-200 bg-slate-100/60 text-slate-400'
                              : current
                                ? 'border-[#1d4ed8] bg-sky-50 font-semibold text-[#0b1f3a]'
                                : completed
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                  : 'border-slate-200 bg-white text-slate-500'
                          }`}
                        >
                          <div className="font-mono-tabular text-[10px] font-bold">
                            Stage {step.stage}
                          </div>
                          <div className="mt-0.5 leading-tight">{step.label}</div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Stage Timestamp Log */}
                  {assignment.stageHistory.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-2.5 text-[11px] text-slate-600">
                      {assignment.stageHistory.map((entry, idx) => (
                        <span
                          key={`${assignment.id}-${entry.stage}-${idx}`}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5"
                        >
                          <Info className="h-3 w-3 text-[#1d4ed8]" />
                          <span className="font-semibold text-[#0b1f3a]">{entry.label}</span>
                          <span className="font-mono-tabular text-slate-400">
                            {formatDateTime(entry.timestamp)}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
