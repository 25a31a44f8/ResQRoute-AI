import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  ArrowRight,
  BedDouble,
  BrainCircuit,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  HeartPulse,
  HelpCircle,
  Info,
  Loader2,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  RefreshCw,
  Route as RouteIcon,
  Send,
  ShieldAlert,
  Stethoscope,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AppStateSnapshot,
  EmergencyRequest,
  HospitalAcceptanceWorkflowStatus,
  HospitalRecommendation,
  HospitalSuitabilityLabel,
  MedicalSpecialty,
  Module4EvaluationResult,
  RecommendationEmergencyType,
  RequiredBedOption,
  RequiredFacilityOption,
  SeverityLevel,
} from '../types/mediroute';
import { api, formatRelativeAge } from '../lib/api';
import {
  ALL_MEDICAL_SPECIALTIES,
  getSpecialtyMappingForEmergency,
} from '../lib/specialties';
import { VisualBanner } from './VisualBanner';
import { LeafletMap } from './LeafletMap';

const EMERGENCY_TYPES: RecommendationEmergencyType[] = [
  'Cardiac Emergency',
  'Kidney Emergency',
  'Brain Stroke',
  'Road Accident',
  'Respiratory Emergency',
  'Severe Burns',
  'Pregnancy Emergency',
  "Children's Emergency",
  'Accident',
  'Stroke',
  'Breathing Difficulty',
  'Severe Injury',
  'Other Emergency',
];

const SEVERITY_LEVELS: SeverityLevel[] = ['Critical', 'High', 'Moderate', 'Low'];

const REQUIRED_BED_OPTIONS: Array<{
  value: RequiredBedOption;
  label: string;
  helper: string;
}> = [
  {
    value: 'General Bed',
    label: 'General Bed',
    helper: 'Standard inpatient ward bed availability required.',
  },
  {
    value: 'ICU Bed',
    label: 'ICU Bed',
    helper: 'Monitored intensive care unit bed required.',
  },
  {
    value: 'Emergency Stabilization',
    label: 'Emergency Stabilization',
    helper: 'Immediate ER bay stabilization prior to ward transfer.',
  },
  {
    value: 'No Specific Bed Requirement',
    label: 'No Specific Bed Requirement',
    helper: 'Evaluate total open capacity across general & ICU.',
  },
];

const REQUIRED_FACILITY_OPTIONS: RequiredFacilityOption[] = [
  'Emergency Department',
  'ICU',
  'Cardiac Care',
  'Trauma Care',
  'Stroke Care',
  'Ventilator Support',
  'Dialysis Facility',
  'CT / MRI',
  'Emergency Surgery',
  'Burn Care',
  'Obstetric Emergency',
  'Pediatric Care',
];

const HEALTHCARE_IMAGES = {
  headerHospital: '/src/assets/images/module3_hospital_building_1796798348616.jpg',
  patientAmbulance: '/src/assets/images/module1_ambulance_header_1796795711020.jpg',
  icuRoom: '/src/assets/images/module3_icu_room_1796798348480.jpg',
  emergencyDept: '/src/assets/images/module3_emergency_dept_1796798349695.jpg',
  medicalTeam: '/src/assets/images/module3_hospital_staff_1796798349714.jpg',
  routingMap: '/src/assets/images/mediroute_ai_routing_1796794689262.jpg',
};

function mapRequestTypeToModule4(type: EmergencyRequest['emergencyType']): RecommendationEmergencyType {
  if (type === 'Other') return 'Other Emergency';
  return type as RecommendationEmergencyType;
}

function inferFormDefaults(
  emergencyType: RecommendationEmergencyType,
  severity: SeverityLevel
): {
  requiredSpecialty: MedicalSpecialty;
  requiredBedType: RequiredBedOption;
  requiredFacilities: RequiredFacilityOption[];
} {
  const mapped = getSpecialtyMappingForEmergency(
    emergencyType === 'Other Emergency' ? 'Other' : emergencyType,
    severity
  );
  return {
    requiredSpecialty: mapped.specialist,
    requiredBedType: mapped.recommendedModule4Bed,
    requiredFacilities: mapped.mandatoryFacilities,
  };
}

function formatRecTimestamp(iso?: string | null): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  return `${new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)} (${formatRelativeAge(iso)})`;
}

function getSuitabilityBadgeStyle(label?: HospitalSuitabilityLabel) {
  switch (label) {
    case 'Suitable':
      return {
        cls: 'border border-emerald-200 bg-emerald-50 text-emerald-800',
        Icon: CheckCircle2,
        text: 'Suitable',
      };
    case 'Partially Suitable':
      return {
        cls: 'border border-amber-200 bg-amber-50 text-amber-800',
        Icon: AlertTriangle,
        text: 'Partially Suitable',
      };
    case 'Availability Unconfirmed':
      return {
        cls: 'border border-slate-300 bg-slate-100 text-slate-700',
        Icon: HelpCircle,
        text: 'Availability Unconfirmed',
      };
    default:
      return {
        cls: 'border border-red-200 bg-red-50 text-[#dc2626]',
        Icon: XCircle,
        text: 'Not Suitable',
      };
  }
}

function getAcceptanceBadgeStyle(status?: HospitalAcceptanceWorkflowStatus) {
  switch (status) {
    case 'Accepted':
      return {
        cls: 'border border-emerald-200 bg-emerald-50 text-emerald-800',
        Icon: CheckCircle2,
      };
    case 'Acceptance Requested':
    case 'Acceptance Pending':
      return {
        cls: 'border border-amber-200 bg-amber-50 text-amber-800',
        Icon: Clock,
      };
    case 'Rejected':
    case 'Unable to Contact':
      return {
        cls: 'border border-red-200 bg-red-50 text-[#dc2626]',
        Icon: XCircle,
      };
    default:
      return {
        cls: 'border border-slate-200 bg-slate-100 text-slate-600',
        Icon: Info,
      };
  }
}

function SectionVisualCard({
  src,
  alt,
  caption,
}: {
  src: string;
  alt: string;
  caption: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="overflow-hidden rounded-lg border border-blue-100 bg-sky-50/50">
      <div className="aspect-[16/9] w-full overflow-hidden bg-slate-900">
        {!failed ? (
          <img
            src={src}
            alt={alt}
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[#0b1f3a] p-3 text-center text-white">
            <HeartPulse className="h-6 w-6 text-sky-300" />
            <span className="mt-1 text-[11px] font-medium text-sky-100">{caption}</span>
          </div>
        )}
      </div>
      <div className="border-t border-blue-100 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600">
        {caption}
      </div>
    </div>
  );
}

interface AiRecommendationsModuleProps {
  state: AppStateSnapshot;
  selectedRequest: EmergencyRequest | null;
  onSelectRequest: (id: string) => void;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
  onNavigateModule: (moduleKey: string, requestId?: string) => void;
}

export function AiRecommendationsModule({
  state,
  selectedRequest,
  onSelectRequest,
  onStateUpdated,
  onNavigateModule,
}: AiRecommendationsModuleProps) {
  const activeRequest =
    selectedRequest ?? state.requests.find((r) => r.stage < 8) ?? state.requests[0] ?? null;

  // Form State (initialized from Module 1 & Module 2 without modifying Module 1 DB records)
  const [patientName, setPatientName] = useState('');
  const [emergencyType, setEmergencyType] = useState<RecommendationEmergencyType>('Cardiac Emergency');
  const [severity, setSeverity] = useState<SeverityLevel>('Critical');
  const [requiredSpecialty, setRequiredSpecialty] = useState<MedicalSpecialty>('Cardiologist');
  const [requiredBedType, setRequiredBedType] = useState<RequiredBedOption>('ICU Bed');
  const [requiredFacilities, setRequiredFacilities] = useState<RequiredFacilityOption[]>([
    'Emergency Department',
    'ICU',
    'Cardiac Care',
  ]);
  const [locationLabel, setLocationLabel] = useState('');
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [formValidationError, setFormValidationError] = useState<string | null>(null);

  // Evaluation State
  const [evaluation, setEvaluation] = useState<Module4EvaluationResult | null>(null);
  const [loadingEval, setLoadingEval] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);

  // AI Brief State (optional assistant brief)
  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiBriefError, setAiBriefError] = useState<string | null>(null);
  const [aiBriefLoading, setAiBriefLoading] = useState(false);

  // Workflow & Details State
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [workflowMessage, setWorkflowMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [detailModalHospitalId, setDetailModalHospitalId] = useState<string | null>(null);
  const [staffResponderByHosp, setStaffResponderByHosp] = useState<Record<string, string>>({});
  const [staffNoteByHosp, setStaffNoteByHosp] = useState<Record<string, string>>({});

  // Map Visualization State
  const [selectedMapHospitalId, setSelectedMapHospitalId] = useState<string | null>(null);
  const [showRouteOverlay, setShowRouteOverlay] = useState(true);
  const [focusHospitalTrigger, setFocusHospitalTrigger] = useState<{ id: string; seq: number } | null>(
    null
  );
  const [centerPatientSeq, setCenterPatientSeq] = useState(0);
  const [fitMarkersSeq, setFitMarkersSeq] = useState(0);
  const mapSectionRef = useRef<HTMLDivElement | null>(null);

  const runEvaluation = useCallback(
    async (params: {
      requestId: string;
      patientName: string;
      patientLat: number | null;
      patientLng: number | null;
      locationLabel: string;
      emergencyType: RecommendationEmergencyType;
      severity: SeverityLevel;
      requiredSpecialty: MedicalSpecialty;
      requiredBedType: RequiredBedOption;
      requiredFacilities: RequiredFacilityOption[];
    }) => {
      setLoadingEval(true);
      setEvalError(null);
      try {
        const res = await api.evaluateModule4(params);
        setEvaluation(res);
        setSelectedMapHospitalId((prev) => {
          if (prev && res.recommendations.some((r) => r.hospital.id === prev)) {
            return prev;
          }
          const linked = res.recommendations.find((r) => r.acceptanceWorkflowStatus === 'Accepted');
          return linked?.hospital.id ?? res.recommendations[0]?.hospital.id ?? null;
        });
      } catch (err) {
        setEvalError((err as Error).message);
      } finally {
        setLoadingEval(false);
      }
    },
    []
  );

  // Sync form state whenever the user switches the active Module 1 case
  const lastLoadedRequestIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeRequest) return;
    const isNewRequest = lastLoadedRequestIdRef.current !== activeRequest.id;
    if (isNewRequest) {
      lastLoadedRequestIdRef.current = activeRequest.id;
      const mappedType = mapRequestTypeToModule4(activeRequest.emergencyType);
      const defaults = inferFormDefaults(mappedType, activeRequest.severity);
      const nextSpecialty = activeRequest.requiredSpecialty ?? defaults.requiredSpecialty;
      const nextBed: RequiredBedOption =
        activeRequest.requiredBedType === 'ICU' ? 'ICU Bed' : defaults.requiredBedType;

      setPatientName(activeRequest.patientName);
      setEmergencyType(mappedType);
      setSeverity(activeRequest.severity);
      setRequiredSpecialty(nextSpecialty);
      setRequiredBedType(nextBed);
      setRequiredFacilities(defaults.requiredFacilities);
      setLocationLabel(activeRequest.locationLabel);
      setLatInput(Number.isFinite(activeRequest.lat) ? String(activeRequest.lat) : '');
      setLngInput(Number.isFinite(activeRequest.lng) ? String(activeRequest.lng) : '');
      setFormValidationError(null);
      setWorkflowMessage(null);
      setAiBrief(null);
      setAiBriefError(null);
      setSelectedMapHospitalId(
        activeRequest.selectedHospitalId ?? null
      );

      void runEvaluation({
        requestId: activeRequest.id,
        patientName: activeRequest.patientName,
        patientLat: Number.isFinite(activeRequest.lat) ? activeRequest.lat : null,
        patientLng: Number.isFinite(activeRequest.lng) ? activeRequest.lng : null,
        locationLabel: activeRequest.locationLabel,
        emergencyType: mappedType,
        severity: activeRequest.severity,
        requiredSpecialty: nextSpecialty,
        requiredBedType: nextBed,
        requiredFacilities: defaults.requiredFacilities,
      });
    }
  }, [activeRequest, runEvaluation]);

  // Also refresh evaluation automatically when Module 3 beds, specialists, Module 2 coordinates, or acceptance statuses change
  const stateSyncSignature = useMemo(() => {
    if (!activeRequest) return '';
    return [
      activeRequest.id,
      activeRequest.lat,
      activeRequest.lng,
      activeRequest.selectedHospitalId ?? '',
      activeRequest.hospitalAcceptanceConfirmed ? '1' : '0',
      activeRequest.requiredSpecialty ?? '',
      ...state.hospitals.map(
        (h) =>
          `${h.id}:${h.availableGeneralBeds}:${h.availableIcuBeds}:${h.acceptanceStatus}:${h.lastUpdated}:${(h.specialistsAvailable ?? []).join(',')}:${JSON.stringify(h.specialistAvailabilityStatus ?? {})}:${JSON.stringify(h.capabilityFlags ?? {})}`
      ),
      ...state.hospitalAcceptanceRequests
        .filter((a) => a.requestId === activeRequest.id)
        .map((a) => `${a.id}:${a.status}:${a.respondedAt ?? ''}`),
    ].join('|');
  }, [activeRequest, state.hospitals, state.hospitalAcceptanceRequests]);

  const prevSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (!activeRequest || !evaluation) return;
    if (!prevSyncSigRef.current) {
      prevSyncSigRef.current = stateSyncSignature;
      return;
    }
    if (prevSyncSigRef.current !== stateSyncSignature) {
      prevSyncSigRef.current = stateSyncSignature;
      const parsedLat = latInput.trim() === '' ? null : Number(latInput);
      const parsedLng = lngInput.trim() === '' ? null : Number(lngInput);
      void runEvaluation({
        requestId: activeRequest.id,
        patientName: patientName.trim() || activeRequest.patientName,
        patientLat: parsedLat !== null && Number.isFinite(parsedLat) ? parsedLat : null,
        patientLng: parsedLng !== null && Number.isFinite(parsedLng) ? parsedLng : null,
        locationLabel: locationLabel.trim() || activeRequest.locationLabel,
        emergencyType,
        severity,
        requiredSpecialty,
        requiredBedType,
        requiredFacilities,
      });
    }
  }, [
    stateSyncSignature,
    activeRequest,
    evaluation,
    latInput,
    lngInput,
    patientName,
    locationLabel,
    emergencyType,
    severity,
    requiredSpecialty,
    requiredBedType,
    requiredFacilities,
    runEvaluation,
  ]);

  // Close hospital details modal on Escape
  useEffect(() => {
    if (!detailModalHospitalId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailModalHospitalId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailModalHospitalId]);

  if (!activeRequest) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        No emergency requests are currently available in Module 1.
      </div>
    );
  }

  const handleToggleFacility = (facility: RequiredFacilityOption) => {
    setFormValidationError(null);
    setRequiredFacilities((prev) =>
      prev.includes(facility) ? prev.filter((f) => f !== facility) : [...prev, facility]
    );
  };

  const handleApplyDefaults = (nextType: RecommendationEmergencyType, nextSev: SeverityLevel) => {
    const defaults = inferFormDefaults(nextType, nextSev);
    setRequiredSpecialty(defaults.requiredSpecialty);
    setRequiredBedType(defaults.requiredBedType);
    setRequiredFacilities(defaults.requiredFacilities);
  };

  const handleResetToModule2Location = () => {
    setLocationLabel(activeRequest.locationLabel);
    setLatInput(Number.isFinite(activeRequest.lat) ? String(activeRequest.lat) : '');
    setLngInput(Number.isFinite(activeRequest.lng) ? String(activeRequest.lng) : '');
    setFormValidationError(null);
  };

  const handleClearCoordsForFallbackTest = () => {
    setLatInput('');
    setLngInput('');
    setFormValidationError(null);
  };

  const parseSubmittedCoords = (): { valid: boolean; lat: number | null; lng: number | null } => {
    const rawLat = latInput.trim();
    const rawLng = lngInput.trim();
    if (rawLat === '' && rawLng === '') {
      return { valid: true, lat: null, lng: null };
    }
    const nLat = Number(rawLat);
    const nLng = Number(rawLng);
    if (
      rawLat === '' ||
      rawLng === '' ||
      !Number.isFinite(nLat) ||
      !Number.isFinite(nLng)
    ) {
      setFormValidationError(
        'Enter valid numeric Latitude (-90 to 90) and Longitude (-180 to 180), or leave both empty to test unconfirmed-location fallback.'
      );
      return { valid: false, lat: null, lng: null };
    }
    return { valid: true, lat: nLat, lng: nLng };
  };

  const handleFindSuitableHospitals = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setFormValidationError(null);
    setWorkflowMessage(null);

    if (!patientName.trim()) {
      setFormValidationError('Patient Name is required before running hospital suitability matching.');
      return;
    }
    if (requiredFacilities.length === 0) {
      setFormValidationError('Select at least one required emergency facility.');
      return;
    }

    const coords = parseSubmittedCoords();
    if (!coords.valid) return;

    await runEvaluation({
      requestId: activeRequest.id,
      patientName: patientName.trim(),
      patientLat: coords.lat,
      patientLng: coords.lng,
      locationLabel: locationLabel.trim() || activeRequest.locationLabel,
      emergencyType,
      severity,
      requiredSpecialty,
      requiredBedType,
      requiredFacilities,
    });
  };

  const handleRequestAcceptance = async (rec: HospitalRecommendation) => {
    setBusyKey(`req:${rec.hospital.id}`);
    setWorkflowMessage(null);
    try {
      const res = await api.requestHospitalAcceptance({
        requestId: activeRequest.id,
        hospitalId: rec.hospital.id,
        patientName: patientName.trim() || activeRequest.patientName,
        emergencyType,
        severity,
        requiredBedType,
        requiredFacilities,
      });
      onStateUpdated(res.state);
      setWorkflowMessage({
        type: 'success',
        text: `Demonstration acceptance request sent to ${rec.hospital.name} (${res.acceptanceRequest.id}). Status is "Acceptance Requested" until hospital staff responds.`,
      });
    } catch (err) {
      setWorkflowMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRespondAcceptance = async (
    acceptanceId: string,
    hospitalId: string,
    hospitalName: string,
    status: Exclude<HospitalAcceptanceWorkflowStatus, 'Not Contacted' | 'Acceptance Requested'>
  ) => {
    setBusyKey(`resp:${acceptanceId}:${status}`);
    setWorkflowMessage(null);
    try {
      const res = await api.respondHospitalAcceptance(acceptanceId, {
        status,
        respondedBy:
          staffResponderByHosp[hospitalId]?.trim() || `${hospitalName} Duty Staff (Demo)`,
        responseNote: staffNoteByHosp[hospitalId]?.trim() || undefined,
      });
      onStateUpdated(res.state);
      setWorkflowMessage({
        type: status === 'Accepted' ? 'success' : 'error',
        text:
          status === 'Accepted'
            ? `${hospitalName} confirmed acceptance (Demo Workflow). Bed allocation and recommendation status updated.`
            : `${hospitalName} responded "${status}" (Demo Workflow). Recommendation ranking updated immediately.`,
      });
    } catch (err) {
      setWorkflowMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleViewOnMap = (hospitalId: string) => {
    setSelectedMapHospitalId(hospitalId);
    setFocusHospitalTrigger((prev) => ({ id: hospitalId, seq: (prev?.seq ?? 0) + 1 }));
    mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleCenterPatient = () => {
    setFocusHospitalTrigger(null);
    setCenterPatientSeq((s) => s + 1);
  };

  const handleFitAllMarkers = () => {
    setFocusHospitalTrigger(null);
    setFitMarkersSeq((s) => s + 1);
  };

  const handleGenerateBrief = async () => {
    setAiBriefLoading(true);
    setAiBriefError(null);
    try {
      const res = await api.getAiTriageBrief(activeRequest.id);
      setAiBrief(res.brief);
    } catch (err) {
      setAiBriefError((err as Error).message);
    } finally {
      setAiBriefLoading(false);
    }
  };

  const recommendations = evaluation?.recommendations ?? [];
  const selectedMapRec =
    recommendations.find((r) => r.hospital.id === selectedMapHospitalId) ??
    recommendations[0] ??
    null;
  const detailModalRec = detailModalHospitalId
    ? recommendations.find((r) => r.hospital.id === detailModalHospitalId) ?? null
    : null;

  const mapHospitals = recommendations.map((r) => r.hospital);
  const mapPatientCoords = evaluation?.patientCoordsValid ? evaluation.patientCoords : null;
  const activeRouteLeg =
    showRouteOverlay && selectedMapRec?.routeAvailable && selectedMapRec.routeLeg
      ? selectedMapRec.routeLeg
      : null;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <VisualBanner
        eyebrow="Module 4 · Explainable Healthcare Decision Support"
        title="AI-Powered Smart Hospital Recommendation"
        subtitle="Find the most suitable hospital based on patient needs, distance, travel time, bed availability, and emergency facilities."
        imageSrc={HEALTHCARE_IMAGES.headerHospital}
        imageAlt="Modern hospital building serving the MediRoute emergency healthcare network"
        metrics={[
          { label: 'Active Case', value: activeRequest.id },
          {
            label: 'Suitable / Partial',
            value: evaluation
              ? `${evaluation.suitableCount} / ${evaluation.partiallySuitableCount}`
              : '—',
          },
          {
            label: 'Evaluated Hospitals',
            value: String(recommendations.length || state.hospitals.length),
          },
        ]}
        actions={
          <>
            <button
              type="button"
              onClick={handleGenerateBrief}
              disabled={aiBriefLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:border-[#1d4ed8] hover:text-[#1d4ed8] disabled:opacity-60 whitespace-nowrap"
            >
              <BrainCircuit className="h-3.5 w-3.5 text-[#1d4ed8]" />
              {aiBriefLoading ? 'Generating Brief...' : 'AI Dispatch Brief'}
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('routing', activeRequest.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#163661] whitespace-nowrap"
            >
              Open Module 6 Routing
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </>
        }
      />

      {/* Module 1 Context Selector + Transparency Notice */}
      <div className="rounded-xl border border-blue-100 bg-sky-50/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="module4-request-select"
              className="text-xs font-semibold text-[#0b1f3a]"
            >
              Linked Emergency Case (Module 1):
            </label>
            <select
              id="module4-request-select"
              value={activeRequest.id}
              onChange={(e) => onSelectRequest(e.target.value)}
              className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
            >
              {state.requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.patientName} ({r.emergencyType} · {r.severity})
                </option>
              ))}
            </select>
            <span className="text-[11px] text-slate-600">
              Reuses patient intake &amp; confirmed Module 2 coordinates without modifying or duplicating Module 1 records.
            </span>
          </div>
          {evaluation && (
            <div className="font-mono-tabular text-[11px] text-slate-600">
              Last Evaluated: {formatRecTimestamp(evaluation.evaluatedAt)}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-lg border border-blue-200 bg-white px-3.5 py-2.5 text-xs text-slate-700">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#1d4ed8]" />
          <div>
            <span className="font-semibold text-[#0b1f3a]">
              Explainable Suitability &amp; Acceptance Separation (Prototype Advisory):
            </span>{' '}
            Weighted factors: Bed Availability (30%), Required Emergency Facilities (25%), Estimated Travel Time (20%), Distance (15%), and Hospital Acceptance Confirmation (10%). Scores are withheld whenever bed telemetry is stale (&ge; {state.staleThresholdMinutes}m), capacity is missing, coordinates are invalid, or a hospital is confirmed unsuitable. Bed availability never implies automatic hospital acceptance.
          </div>
        </div>

        {aiBrief && (
          <div className="mt-3 rounded-lg border border-blue-200 bg-white px-4 py-3 text-xs leading-relaxed text-[#0b1f3a]">
            <span className="font-semibold">AI Coordinator Handoff Summary: </span>
            {aiBrief}
          </div>
        )}
        {aiBriefError && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600">
            {aiBriefError}
          </div>
        )}
      </div>

      {/* Patient Emergency Requirements Form covering Sections 1–4 */}
      <form onSubmit={handleFindSuitableHospitals} className="space-y-5">
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* SECTION 1: Patient Emergency Details */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
                  <AmbulanceIcon className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#0b1f3a]">
                    1. Patient Emergency Details
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Auto-filled from Module 1; adjust scenario parameters locally to re-score hospitals.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleApplyDefaults(emergencyType, severity)}
                className="rounded-md border border-blue-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-sky-100 whitespace-nowrap"
              >
                Auto-Match Criteria
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="space-y-3 sm:col-span-7">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Patient Name
                  </label>
                  <input
                    type="text"
                    value={patientName}
                    onChange={(e) => {
                      setPatientName(e.target.value);
                      setFormValidationError(null);
                    }}
                    placeholder="Enter patient name"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Emergency Type
                  </label>
                  <select
                    value={emergencyType}
                    onChange={(e) => {
                      const next = e.target.value as RecommendationEmergencyType;
                      setEmergencyType(next);
                      handleApplyDefaults(next, severity);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                  >
                    {EMERGENCY_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Required Medical Specialist
                  </label>
                  <select
                    value={requiredSpecialty}
                    onChange={(e) => setRequiredSpecialty(e.target.value as MedicalSpecialty)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                  >
                    {ALL_MEDICAL_SPECIALTIES.map((spec) => (
                      <option key={spec} value={spec}>
                        {spec}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Severity Level
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {SEVERITY_LEVELS.map((sev) => {
                      const active = severity === sev;
                      return (
                        <button
                          key={sev}
                          type="button"
                          onClick={() => {
                            setSeverity(sev);
                            handleApplyDefaults(emergencyType, sev);
                          }}
                          className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${
                            active
                              ? sev === 'Critical'
                                ? 'border-[#dc2626] bg-red-50 text-[#dc2626]'
                                : sev === 'High'
                                  ? 'border-amber-500 bg-amber-50 text-amber-800'
                                  : 'border-[#1d4ed8] bg-sky-50 text-[#1d4ed8]'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {sev}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="sm:col-span-5">
                <SectionVisualCard
                  src={HEALTHCARE_IMAGES.patientAmbulance}
                  alt="Emergency ambulance response unit for patient triage"
                  caption="Emergency Dispatch Triage"
                />
              </div>
            </div>
          </section>

          {/* SECTION 2: Patient Current Location */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
                  <MapPin className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#0b1f3a]">
                    2. Patient Current Location
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Confirmed coordinates reused from Module 2 ({activeRequest.locationSource}).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetToModule2Location}
                  className="rounded-md border border-blue-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-sky-100 whitespace-nowrap"
                >
                  Use Module 2 Coords
                </button>
                <button
                  type="button"
                  onClick={handleClearCoordsForFallbackTest}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                  title="Clear coordinates to verify missing-location fallback behavior"
                >
                  Clear Coords
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="space-y-3 sm:col-span-7">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Location Label / Address
                  </label>
                  <input
                    type="text"
                    value={locationLabel}
                    onChange={(e) => setLocationLabel(e.target.value)}
                    placeholder="Patient pickup street or landmark"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Latitude
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={latInput}
                      onChange={(e) => {
                        setLatInput(e.target.value);
                        setFormValidationError(null);
                      }}
                      placeholder="e.g. 37.7798"
                      className="font-mono-tabular w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Longitude
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={lngInput}
                      onChange={(e) => {
                        setLngInput(e.target.value);
                        setFormValidationError(null);
                      }}
                      placeholder="e.g. -122.4132"
                      className="font-mono-tabular w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0b1f3a] focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  <Compass className="h-3.5 w-3.5 shrink-0 text-[#1d4ed8]" />
                  <span>
                    {evaluation?.routingMessage ??
                      'Haversine straight-line + OSRM road travel time calculated per hospital.'}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-5">
                <SectionVisualCard
                  src={HEALTHCARE_IMAGES.routingMap}
                  alt="Distance and travel time route calculation map visual"
                  caption="Distance & Travel Time Routing"
                />
              </div>
            </div>
          </section>

          {/* SECTION 3: Required Bed Type */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
                <BedDouble className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0b1f3a]">3. Required Bed Type</h3>
                <p className="text-[11px] text-slate-500">
                  Matched directly against Module 3 hospital general and ICU bed telemetry.
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="grid grid-cols-1 gap-2 sm:col-span-7">
                {REQUIRED_BED_OPTIONS.map((opt) => {
                  const active = requiredBedType === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                        active
                          ? 'border-[#1d4ed8] bg-sky-50/70 text-[#0b1f3a]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="requiredBedType"
                        value={opt.value}
                        checked={active}
                        onChange={() => setRequiredBedType(opt.value)}
                        className="mt-0.5 accent-[#1d4ed8]"
                      />
                      <div>
                        <div className="font-semibold">{opt.label}</div>
                        <div className="text-[11px] text-slate-500">{opt.helper}</div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="sm:col-span-5">
                <SectionVisualCard
                  src={HEALTHCARE_IMAGES.icuRoom}
                  alt="Intensive care unit room with ventilator and cardiac monitoring"
                  caption="ICU & Inpatient Bed Matching"
                />
              </div>
            </div>
          </section>

          {/* SECTION 4: Required Emergency Facilities */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#1d4ed8]">
                  <Stethoscope className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#0b1f3a]">
                    4. Required Emergency Facilities
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Missing facilities mark a candidate Partially Suitable or Not Suitable; unknown specs stay flagged.
                  </p>
                </div>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold text-[#1d4ed8]">
                {requiredFacilities.length} selected
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="grid grid-cols-1 gap-2 sm:col-span-7 sm:grid-cols-2">
                {REQUIRED_FACILITY_OPTIONS.map((facility) => {
                  const checked = requiredFacilities.includes(facility);
                  return (
                    <label
                      key={facility}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        checked
                          ? 'border-[#1d4ed8] bg-sky-50/70 text-[#0b1f3a]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleFacility(facility)}
                        className="accent-[#1d4ed8]"
                      />
                      <span>{facility}</span>
                    </label>
                  );
                })}
              </div>

              <div className="sm:col-span-5">
                <SectionVisualCard
                  src={HEALTHCARE_IMAGES.emergencyDept}
                  alt="Hospital emergency department intake bay"
                  caption="Emergency Department & Specialty Units"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Submit / Re-Evaluate Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-blue-200 bg-white px-5 py-4">
          <div className="space-y-0.5 text-xs">
            <div className="font-semibold text-[#0b1f3a]">
              Criteria Summary: {emergencyType} ({severity}) · {requiredSpecialty} · {requiredBedType}
            </div>
            <div className="text-slate-500">
              Facilities: {requiredFacilities.length > 0 ? requiredFacilities.join(', ') : 'None selected'}
            </div>
            <div className="text-[11px] text-slate-500">
              Decision-support notice: Matches reported beds, specialists, facilities, and OSRM travel time; does not perform automated clinical diagnosis or claim clinically validated AI.
            </div>
            {formValidationError && (
              <div className="flex items-center gap-1.5 pt-1 font-medium text-[#dc2626]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{formValidationError}</span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loadingEval}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0b1f3a] px-5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#163661] disabled:opacity-60 whitespace-nowrap"
          >
            {loadingEval ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Evaluating Hospitals &amp; Routes...
              </>
            ) : (
              <>
                <Activity className="h-4 w-4 text-sky-300" />
                Find Suitable Hospitals
              </>
            )}
          </button>
        </div>
      </form>

      {/* SECTION 5: Hospital Recommendation Results */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0b1f3a] text-white">
              <Building2 className="h-4.5 w-4.5" />
            </span>
            <div>
              <h3 className="text-base font-bold text-[#0b1f3a]">
                5. Hospital Recommendation Results
              </h3>
              <p className="text-xs text-slate-500">
                Suitability-first ranking using verified bed counts, required emergency capabilities, OSRM travel time, Haversine distance, and acceptance confirmation.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2.5 rounded-lg border border-blue-100 bg-sky-50/50 px-3 py-1.5 sm:flex">
              <img
                src={HEALTHCARE_IMAGES.medicalTeam}
                alt="Hospital receiving medical team"
                className="h-8 w-12 rounded object-cover"
              />
              <div className="text-[11px]">
                <div className="font-semibold text-[#0b1f3a]">Hospital Intake Team</div>
                <div className="text-slate-500">Demonstration Acceptance Desk</div>
              </div>
            </div>

            {evaluation && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {evaluation.suitableCount} Suitable
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {evaluation.partiallySuitableCount} Partial
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-slate-700">
                  <HelpCircle className="h-3.5 w-3.5" />
                  {evaluation.unconfirmedCount} Unconfirmed
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[#dc2626]">
                  <XCircle className="h-3.5 w-3.5" />
                  {evaluation.notSuitableCount} Not Suitable
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Error / Routing / Summary / Workflow Banners */}
        {evalError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#dc2626]">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Failed to evaluate hospitals: {evalError}</span>
            </div>
            <button
              type="button"
              onClick={() => handleFindSuitableHospitals()}
              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 font-semibold text-[#dc2626] hover:bg-red-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Evaluation
            </button>
          </div>
        )}

        {evaluation?.coordinatorInterventionRequired && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold text-[#dc2626]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div>Coordinator Intervention Required</div>
              <div className="mt-0.5 font-normal text-red-900">
                {evaluation.coordinatorInterventionReason ??
                  'No hospital currently satisfies all specialty, facility, bed, and acceptance constraints. Review partially suitable facilities or expand search criteria.'}
              </div>
            </div>
          </div>
        )}

        {evaluation?.summaryBanner && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#d97706]" />
            <span>{evaluation.summaryBanner}</span>
          </div>
        )}

        {/* Top 3 Eligible Hospitals Highlight */}
        {evaluation && evaluation.topThreeEligible && evaluation.topThreeEligible.length > 0 && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-[#0b1f3a]">
                <CheckCircle2 className="h-4 w-4 text-[#16a34a]" />
                <span>
                  Top {evaluation.topThreeEligible.length} Eligible Hospitals for{' '}
                  {evaluation.requiredSpecialty ?? requiredSpecialty}
                </span>
              </div>
              <span className="text-[11px] text-slate-600">
                Hospital acceptance stays pending until staff explicitly confirms
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {evaluation.topThreeEligible.map((rec, i) => {
                const accStatus = rec.acceptanceWorkflowStatus ?? 'Not Contacted';
                return (
                  <div
                    key={rec.hospital.id}
                    className="rounded-lg border border-emerald-200/80 bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-bold text-[#16a34a]">
                        Eligible #{i + 1}
                      </span>
                      <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                        {rec.scoreCalculable && rec.verifiedScore !== null && rec.verifiedScore !== undefined
                          ? `${rec.verifiedScore}/100`
                          : 'Unverified'}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-bold text-[#0b1f3a]">
                      {rec.hospital.name}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Specialist ({rec.requiredSpecialty ?? requiredSpecialty}):{' '}
                      <strong>{rec.specialistStatus ?? 'Available'}</strong>
                    </div>
                    <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-600">
                      Beds: {rec.hospital.availableIcuBeds} ICU · {rec.hospital.availableGeneralBeds} Gen
                      {rec.routeAvailable && rec.roadDurationMinutes !== null
                        ? ` · ~${rec.roadDurationMinutes} min`
                        : ''}
                    </div>
                    <div className="mt-1 text-[11px] font-semibold text-amber-800">
                      Acceptance: {accStatus}
                    </div>
                    {rec.whyThisHospital?.specialtyCheck && (
                      <div className="mt-1 text-[11px] text-slate-600">
                        {rec.whyThisHospital.specialtyCheck}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {evaluation && evaluation.patientCoordsValid && !evaluation.osrmServiceAvailable && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 text-xs text-slate-800">
            <div className="flex items-center gap-2">
              <RouteIcon className="h-4 w-4 shrink-0 text-slate-600" />
              <span>
                <strong>Travel time is currently unavailable.</strong> Live OSRM road routing could not be reached. Straight-line Haversine distance is displayed without fabricated travel times.
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleFindSuitableHospitals()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-[#0b1f3a] hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Routing
            </button>
          </div>
        )}

        {workflowMessage && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
              workflowMessage.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {workflowMessage.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#d97706]" />
              )}
              <span>{workflowMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setWorkflowMessage(null)}
              className="text-slate-500 hover:text-slate-800"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Cards Grid */}
        {loadingEval && !evaluation ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {[1, 2, 3, 4].map((k) => (
              <div
                key={k}
                className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>
        ) : recommendations.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            No hospitals found in the network registry. Register a hospital in Module 3 to evaluate matches.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {recommendations.map((rec, index) => {
              const suitStyle = getSuitabilityBadgeStyle(rec.suitabilityLabel);
              const SuitIcon = suitStyle.Icon;
              const accStatus = rec.acceptanceWorkflowStatus ?? 'Not Contacted';
              const accStyle = getAcceptanceBadgeStyle(accStatus);
              const AccIcon = accStyle.Icon;
              const isSelectedMap = selectedMapHospitalId === rec.hospital.id;
              const accRecord = rec.acceptanceRequest ?? null;
              const canRequestAcceptance =
                rec.suitabilityLabel !== 'Not Suitable' &&
                accStatus !== 'Accepted';

              return (
                <article
                  key={rec.hospital.id}
                  className={`flex flex-col justify-between rounded-xl border bg-white p-5 ${
                    isSelectedMap
                      ? 'border-[#1d4ed8] ring-1 ring-[#1d4ed8]/25'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-4">
                    {/* Card Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                            Rank #{index + 1}
                          </span>
                          <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${suitStyle.cls}`}>
                            <SuitIcon className="h-3.5 w-3.5 shrink-0" />
                            {suitStyle.text}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              rec.isDemoData
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-blue-200 bg-sky-50 text-[#1d4ed8]'
                            }`}
                          >
                            {rec.isDemoData ? 'Demo Data' : 'Facility Registered'}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-[#0b1f3a]">
                          {rec.hospital.name}
                        </h4>
                        <div className="text-xs text-slate-500">
                          {rec.hospital.hospitalType ?? 'Hospital'} · {rec.hospital.address}
                        </div>
                      </div>

                      <div className="shrink-0 rounded-lg border border-slate-200 bg-sky-50/50 px-3 py-2 text-right">
                        {rec.scoreCalculable && rec.verifiedScore !== null && rec.verifiedScore !== undefined ? (
                          <>
                            <div className="font-mono-tabular text-2xl font-bold leading-none text-[#0b1f3a]">
                              {rec.verifiedScore}
                            </div>
                            <div className="mt-1 text-[10px] font-semibold text-slate-500">
                              SCORE / 100
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-xs font-bold text-slate-700">Score Unverified</div>
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              {rec.suitabilityLabel === 'Not Suitable'
                                ? 'Unsuitable'
                                : 'Needs verification'}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Key Metrics Grid */}
                    <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs sm:grid-cols-3">
                      <div>
                        <div className="text-[11px] text-slate-500">Straight-line Distance</div>
                        <div className="font-mono-tabular font-semibold text-[#0b1f3a]">
                          {rec.straightLineDistanceKm !== null && rec.straightLineDistanceKm !== undefined
                            ? `${rec.straightLineDistanceKm} km`
                            : 'Unavailable'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Road Distance (OSRM)</div>
                        <div className="font-mono-tabular font-semibold text-[#0b1f3a]">
                          {rec.routeAvailable && rec.roadDistanceKm !== null && rec.roadDistanceKm !== undefined
                            ? `${rec.roadDistanceKm} km`
                            : 'Unavailable'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Est. Travel Time</div>
                        <div className="font-mono-tabular font-semibold text-[#0b1f3a]">
                          {rec.routeAvailable &&
                          rec.roadDurationMinutes !== null &&
                          rec.roadDurationMinutes !== undefined
                            ? `~${rec.roadDurationMinutes} min`
                            : 'Travel time unavailable'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Available General Beds</div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            rec.hospital.availableGeneralBeds > 0 ? 'text-emerald-700' : 'text-[#dc2626]'
                          }`}
                        >
                          {rec.hospital.availableGeneralBeds} / {rec.hospital.totalGeneralBeds}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Available ICU Beds</div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            rec.hospital.availableIcuBeds > 0 ? 'text-emerald-700' : 'text-[#dc2626]'
                          }`}
                        >
                          {rec.hospital.availableIcuBeds} / {rec.hospital.totalIcuBeds}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Emergency Dept Status</div>
                        <div
                          className={`font-semibold ${
                            rec.emergencyDeptStatus === 'Available'
                              ? 'text-emerald-700'
                              : rec.emergencyDeptStatus === 'Busy'
                                ? 'text-[#d97706]'
                                : 'text-[#dc2626]'
                          }`}
                        >
                          {rec.emergencyDeptStatus}
                        </div>
                      </div>
                      <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] sm:col-span-3">
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <Clock className="h-3 w-3" />
                          Updated: <span className="font-mono-tabular font-medium">{formatRecTimestamp(rec.lastUpdated)}</span>
                          {rec.isStaleBedData && (
                            <span className="ml-1 font-semibold text-[#d97706]">(Stale telemetry)</span>
                          )}
                        </span>
                        <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${accStyle.cls}`}>
                          <AccIcon className="h-3 w-3 shrink-0" />
                          {accStatus}
                        </span>
                      </div>
                    </div>

                    {/* Specialist & Facility Checks */}
                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700">
                          Required Specialty &amp; Facilities ({rec.facilityMatchPercent}% verified)
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 font-semibold ${
                            rec.specialistStatus === 'Available'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : rec.specialistStatus === 'On Call'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-red-200 bg-red-50 text-[#dc2626]'
                          }`}
                        >
                          {rec.requiredSpecialty ?? requiredSpecialty}: {rec.specialistStatus ?? 'Unavailable'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(rec.facilityChecks ?? []).map((fc) => (
                          <span
                            key={fc.facility}
                            title={fc.detail}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              fc.status === 'Available'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : fc.status === 'Missing'
                                  ? 'border-red-200 bg-red-50 text-[#dc2626]'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {fc.status === 'Available' ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : fc.status === 'Missing' ? (
                              <XCircle className="h-3 w-3" />
                            ) : (
                              <HelpCircle className="h-3 w-3" />
                            )}
                            {fc.facility}: {fc.status}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Weighted Breakdown */}
                    {rec.weightedBreakdown && (
                      <div className="space-y-1.5 rounded-lg border border-slate-100 bg-slate-50/50 p-3 text-[11px]">
                        <div className="font-semibold text-[#0b1f3a]">
                          Weighted Evaluation Breakdown
                        </div>
                        {[
                          { label: 'Bed Availability (30%)', item: rec.weightedBreakdown.bedAvailability },
                          { label: 'Emergency Facilities (25%)', item: rec.weightedBreakdown.emergencyFacilities },
                          { label: 'Est. Travel Time (20%)', item: rec.weightedBreakdown.travelTime },
                          { label: 'Distance (15%)', item: rec.weightedBreakdown.distance },
                          { label: 'Acceptance Confirmation (10%)', item: rec.weightedBreakdown.acceptanceConfirmation },
                        ].map((row) => (
                          <div key={row.label} className="space-y-0.5">
                            <div className="flex items-center justify-between text-slate-600">
                              <span>{row.label}</span>
                              <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                                {rec.scoreCalculable && row.item.normalized !== null
                                  ? `${row.item.weighted}/${row.item.maxWeight} (${row.item.normalized}%)`
                                  : row.item.normalized === null
                                    ? 'Unavailable'
                                    : 'Unverified'}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={`h-full rounded-full ${
                                  rec.scoreCalculable && row.item.normalized !== null
                                    ? 'bg-[#1d4ed8]'
                                    : 'bg-slate-300'
                                }`}
                                style={{
                                  width: `${
                                    rec.scoreCalculable && row.item.normalized !== null
                                      ? row.item.normalized
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Why This Hospital? Explainability */}
                    {rec.whyThisHospital && (
                      <div className="rounded-lg border border-blue-100 bg-sky-50/40 p-3 text-xs">
                        <div className="mb-1.5 font-semibold text-[#0b1f3a]">
                          Why This Hospital?
                        </div>
                        <ul className="space-y-1 text-[11px] leading-relaxed text-slate-700">
                          <li>
                            <strong>Suitability:</strong> {rec.whyThisHospital.suitabilitySummary}
                          </li>
                          {rec.whyThisHospital.specialtyCheck && (
                            <li>
                              <strong>Specialty:</strong> {rec.whyThisHospital.specialtyCheck}
                            </li>
                          )}
                          <li>
                            <strong>Beds:</strong> {rec.whyThisHospital.bedCheck}
                          </li>
                          <li>
                            <strong>Facilities:</strong> {rec.whyThisHospital.facilityCheck}
                          </li>
                          <li>
                            <strong>Distance &amp; Travel:</strong>{' '}
                            {rec.whyThisHospital.distanceAndTravelCheck}
                          </li>
                          <li>
                            <strong>Acceptance:</strong> {rec.whyThisHospital.acceptanceCheck}
                          </li>
                        </ul>
                      </div>
                    )}

                    {/* Demonstration Hospital Acceptance Staff Response Panel */}
                    {accRecord && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#0b1f3a]">
                            Hospital Acceptance Desk (Demonstration Workflow)
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-500">
                            {accRecord.id} · Sent {formatRelativeAge(accRecord.requestedAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600">
                          Requested <strong>{accRecord.requiredBedType}</strong> for {accRecord.patientName}. Explicit hospital staff action is required — requests never auto-accept.
                        </p>

                        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            placeholder="Staff responder (e.g. ER Charge Nurse)"
                            value={staffResponderByHosp[rec.hospital.id] ?? accRecord.respondedBy ?? ''}
                            onChange={(e) =>
                              setStaffResponderByHosp((prev) => ({
                                ...prev,
                                [rec.hospital.id]: e.target.value,
                              }))
                            }
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                          />
                          <input
                            type="text"
                            placeholder="Optional response note"
                            value={staffNoteByHosp[rec.hospital.id] ?? accRecord.responseNote ?? ''}
                            onChange={(e) =>
                              setStaffNoteByHosp((prev) => ({
                                ...prev,
                                [rec.hospital.id]: e.target.value,
                              }))
                            }
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                          />
                        </div>

                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              handleRespondAcceptance(
                                accRecord.id,
                                rec.hospital.id,
                                rec.hospital.name,
                                'Acceptance Pending'
                              )
                            }
                            className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Mark Pending
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              handleRespondAcceptance(
                                accRecord.id,
                                rec.hospital.id,
                                rec.hospital.name,
                                'Accepted'
                              )
                            }
                            className="rounded-md border border-emerald-600 bg-[#16a34a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d] disabled:opacity-50"
                          >
                            Accept Patient
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              handleRespondAcceptance(
                                accRecord.id,
                                rec.hospital.id,
                                rec.hospital.name,
                                'Rejected'
                              )
                            }
                            className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-[#dc2626] hover:bg-red-100 disabled:opacity-50"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              handleRespondAcceptance(
                                accRecord.id,
                                rec.hospital.id,
                                rec.hospital.name,
                                'Unable to Contact'
                              )
                            }
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            Unable to Contact
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card Footer Action Buttons */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5">
                    <button
                      type="button"
                      onClick={() => handleViewOnMap(rec.hospital.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:border-[#1d4ed8] hover:text-[#1d4ed8]"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[#1d4ed8]" />
                      View on Map
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailModalHospitalId(rec.hospital.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                      View Hospital Details
                    </button>
                    <button
                      type="button"
                      disabled={!canRequestAcceptance || busyKey === `req:${rec.hospital.id}`}
                      onClick={() => handleRequestAcceptance(rec)}
                      className={`ml-auto inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        accStatus === 'Accepted'
                          ? 'bg-[#16a34a]'
                          : 'bg-[#1d4ed8] hover:bg-[#1e40af]'
                      }`}
                    >
                      <Send className="h-3.5 w-3.5" />
                      {busyKey === `req:${rec.hospital.id}`
                        ? 'Sending Request...'
                        : accStatus === 'Accepted'
                          ? 'Acceptance Confirmed'
                          : accRecord
                            ? 'Re-Send Acceptance Request'
                            : 'Request Hospital Acceptance'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 6: Hospital Comparison Table & Interactive Map Visualization */}
      <section className="space-y-5">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-base font-bold text-[#0b1f3a]">
                6. Hospital Comparison &amp; Map Visualization
              </h3>
              <p className="text-xs text-slate-500">
                Side-by-side capacity, straight-line vs. road travel metrics, facility checks, and interactive map focus.
              </p>
            </div>
            {selectedMapRec && (
              <div className="text-xs font-semibold text-[#1d4ed8]">
                Selected on Map: {selectedMapRec.hospital.name}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-sky-50/60 text-[11px] font-semibold text-[#0b1f3a]">
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Hospital &amp; Record Source</th>
                  <th className="px-4 py-3">Suitability</th>
                  <th className="px-4 py-3">Specialty</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Road Dist / Travel Time</th>
                  <th className="px-4 py-3">Straight-Line Dist</th>
                  <th className="px-4 py-3">General Beds (Open/Total)</th>
                  <th className="px-4 py-3">ICU Beds (Open/Total)</th>
                  <th className="px-4 py-3">Facilities</th>
                  <th className="px-4 py-3">Acceptance Status</th>
                  <th className="px-4 py-3">Last Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recommendations.map((rec, idx) => {
                  const suit = getSuitabilityBadgeStyle(rec.suitabilityLabel);
                  const SuitIcon = suit.Icon;
                  const acc = rec.acceptanceWorkflowStatus ?? 'Not Contacted';
                  const accBadge = getAcceptanceBadgeStyle(acc);
                  const AccIcon = accBadge.Icon;
                  const isRowSelected = selectedMapHospitalId === rec.hospital.id;

                  return (
                    <tr
                      key={rec.hospital.id}
                      onClick={() => handleViewOnMap(rec.hospital.id)}
                      className={`cursor-pointer transition-colors ${
                        isRowSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="font-mono-tabular px-4 py-3 font-bold text-[#0b1f3a]">
                        #{idx + 1}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0b1f3a]">{rec.hospital.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {rec.isDemoData ? 'Demo Data' : 'Facility Registered'} · ED{' '}
                          {rec.emergencyDeptStatus}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${suit.cls}`}
                        >
                          <SuitIcon className="h-3 w-3 shrink-0" />
                          {suit.text}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[11px]">
                        <div className="font-semibold text-[#0b1f3a]">
                          {rec.requiredSpecialty ?? requiredSpecialty}
                        </div>
                        <div
                          className={
                            rec.specialistStatus === 'Available'
                              ? 'text-emerald-700'
                              : rec.specialistStatus === 'On Call'
                                ? 'text-amber-700'
                                : 'text-[#dc2626]'
                          }
                        >
                          {rec.specialistStatus ?? 'Unavailable'}
                        </div>
                      </td>
                      <td className="font-mono-tabular px-4 py-3 font-bold text-[#0b1f3a]">
                        {rec.scoreCalculable && rec.verifiedScore !== null && rec.verifiedScore !== undefined
                          ? `${rec.verifiedScore}/100`
                          : 'Unverified'}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-slate-700">
                        {rec.routeAvailable &&
                        rec.roadDistanceKm !== null &&
                        rec.roadDurationMinutes !== null ? (
                          <span>
                            {rec.roadDistanceKm} km · ~{rec.roadDurationMinutes} min
                          </span>
                        ) : (
                          <span className="text-slate-500">Travel time unavailable</span>
                        )}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-slate-700">
                        {rec.straightLineDistanceKm !== null && rec.straightLineDistanceKm !== undefined
                          ? `${rec.straightLineDistanceKm} km`
                          : 'Unavailable'}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 font-semibold text-slate-800">
                        {rec.hospital.availableGeneralBeds} / {rec.hospital.totalGeneralBeds}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 font-semibold text-slate-800">
                        {rec.hospital.availableIcuBeds} / {rec.hospital.totalIcuBeds}
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-slate-700">
                        {rec.facilityMatchPercent}% ({rec.matchedFacilities.length}/
                        {rec.facilityChecks?.length ?? rec.matchedFacilities.length + rec.missingFacilities.length})
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${accBadge.cls}`}
                        >
                          <AccIcon className="h-3 w-3 shrink-0" />
                          {acc}
                        </span>
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-[11px] text-slate-500">
                        {formatRecTimestamp(rec.lastUpdated)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Map Card */}
        <div
          ref={mapSectionRef}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-[#0b1f3a]">
                Patient &amp; Evaluated Hospital Map
              </h4>
              <p className="text-xs text-slate-500">
                Displays patient location, evaluated hospital markers, selected hospital highlight, and verified OSRM road route when available.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!selectedMapRec}
                onClick={() => selectedMapRec && handleViewOnMap(selectedMapRec.hospital.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#1d4ed8] hover:bg-sky-100 disabled:opacity-50"
              >
                <Crosshair className="h-3.5 w-3.5" />
                Focus Selected Hospital
              </button>
              <button
                type="button"
                disabled={!mapPatientCoords}
                onClick={handleCenterPatient}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-50 disabled:opacity-50"
              >
                <Navigation className="h-3.5 w-3.5 text-[#dc2626]" />
                Center on Patient
              </button>
              <button
                type="button"
                onClick={handleFitAllMarkers}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0b1f3a] hover:bg-slate-50"
              >
                <Maximize2 className="h-3.5 w-3.5 text-slate-600" />
                Fit All Visible Markers
              </button>
              <button
                type="button"
                onClick={() => setShowRouteOverlay((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  showRouteOverlay
                    ? 'border-teal-300 bg-teal-50 text-[#0d9488]'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <RouteIcon className="h-3.5 w-3.5" />
                {showRouteOverlay ? 'Hide Road Route' : 'Show Road Route'}
              </button>
            </div>
          </div>

          {!mapPatientCoords && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#d97706]" />
              <span>
                Patient pin is hidden because patient coordinates are missing or invalid. Enter valid coordinates above or reset to confirmed Module 2 coordinates.
              </span>
            </div>
          )}

          <LeafletMap
            hospitals={mapHospitals}
            ambulances={[]}
            requests={[]}
            selectedHospitalId={selectedMapHospitalId}
            customPin={mapPatientCoords}
            customPinLabel={`${patientName || activeRequest.patientName} (${evaluation?.locationLabel ?? activeRequest.locationLabel})`}
            confirmedPatientCoords={mapPatientCoords}
            primaryRoute={activeRouteLeg}
            showPatient={Boolean(mapPatientCoords)}
            showAmbulances={false}
            showHospitals={true}
            centerOnPatientTrigger={centerPatientSeq}
            fitAllMarkersTrigger={fitMarkersSeq}
            focusHospitalTrigger={focusHospitalTrigger}
            onSelectHospital={(id) => setSelectedMapHospitalId(id)}
            heightClass="h-[430px]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0b1f3a]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#dc2626]" />
                Patient Location ({mapPatientCoords ? 'Confirmed' : 'Unavailable'})
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0b1f3a]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#0d9488]" />
                Hospital (Accepting)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0b1f3a]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#d97706]" />
                Hospital (Busy / Conditional)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0b1f3a]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#64748b]" />
                Hospital (Unavailable / Diverting)
              </span>
              {activeRouteLeg && (
                <span className="inline-flex items-center gap-1.5 font-medium text-[#0d9488]">
                  <span className="h-1 w-4 rounded bg-[#0d9488]" />
                  Verified OSRM Route ({activeRouteLeg.distanceKm} km · ~{activeRouteLeg.durationMinutes} min)
                </span>
              )}
            </div>
            {selectedMapRec && !selectedMapRec.routeAvailable && showRouteOverlay && (
              <span className="text-[11px] font-medium text-amber-800">
                No OSRM route available for {selectedMapRec.hospital.name} (not drawn).
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Hospital Details Modal */}
      {detailModalRec && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setDetailModalHospitalId(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-sky-50/50 px-6 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#1d4ed8]">
                  <span>{detailModalRec.hospital.id}</span>
                  <span>·</span>
                  <span>{detailModalRec.hospital.hospitalType ?? 'Hospital'}</span>
                  <span>·</span>
                  <span>{detailModalRec.isDemoData ? 'Demo Data' : 'Facility Registered'}</span>
                </div>
                <h3 className="mt-1 text-lg font-bold text-[#0b1f3a]">
                  {detailModalRec.hospital.name}
                </h3>
                <p className="text-xs text-slate-600">
                  {detailModalRec.hospital.address}
                  {detailModalRec.hospital.city ? `, ${detailModalRec.hospital.city}` : ''}
                  {detailModalRec.hospital.state ? `, ${detailModalRec.hospital.state}` : ''}
                  {detailModalRec.hospital.pinCode ? ` ${detailModalRec.hospital.pinCode}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalHospitalId(null)}
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-[#0b1f3a]"
                aria-label="Close hospital details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <div className="space-y-2 sm:col-span-7">
                  <div className="font-semibold text-[#0b1f3a]">Contact &amp; Coordinates</div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Phone className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>{detailModalRec.hospital.contactNumber || 'Not on file'}</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Users className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>{detailModalRec.hospital.email || 'Dispatch intake email not on file'}</span>
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-600">
                    Lat {detailModalRec.hospital.lat.toFixed(5)} · Lng{' '}
                    {detailModalRec.hospital.lng.toFixed(5)}
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-600">
                    Bed Update: {formatRecTimestamp(detailModalRec.lastUpdated)}
                  </div>
                </div>
                <div className="sm:col-span-5">
                  <SectionVisualCard
                    src={HEALTHCARE_IMAGES.medicalTeam}
                    alt="Hospital medical care team"
                    caption="Hospital Clinical Intake Desk"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] text-slate-500">General Beds</div>
                  <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                    {detailModalRec.hospital.availableGeneralBeds} /{' '}
                    {detailModalRec.hospital.totalGeneralBeds} open
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">ICU Beds</div>
                  <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                    {detailModalRec.hospital.availableIcuBeds} /{' '}
                    {detailModalRec.hospital.totalIcuBeds} open
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Reserved</div>
                  <div className="font-mono-tabular font-semibold text-slate-700">
                    {detailModalRec.hospital.reservedGeneralBeds} Gen ·{' '}
                    {detailModalRec.hospital.reservedIcuBeds} ICU
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">ED Operational Status</div>
                  <div className="font-semibold text-[#0b1f3a]">
                    {detailModalRec.emergencyDeptStatus}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 font-semibold text-[#0b1f3a]">
                  Registered Capabilities &amp; Facilities
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detailModalRec.hospital.facilities.map((fac) => (
                    <span
                      key={fac}
                      className="rounded-md border border-blue-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-[#0b1f3a]"
                    >
                      {fac}
                    </span>
                  ))}
                </div>
              </div>

              {detailModalRec.acceptanceRequest && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="font-semibold text-[#0b1f3a]">
                    Acceptance Workflow History ({detailModalRec.acceptanceRequest.id})
                  </div>
                  <div className="mt-1 space-y-0.5 text-[11px] text-slate-600">
                    <div>
                      Status: <strong>{detailModalRec.acceptanceRequest.status}</strong>
                    </div>
                    <div>
                      Requested: {formatRecTimestamp(detailModalRec.acceptanceRequest.requestedAt)}
                    </div>
                    {detailModalRec.acceptanceRequest.respondedAt && (
                      <div>
                        Responded: {formatRecTimestamp(detailModalRec.acceptanceRequest.respondedAt)} by{' '}
                        {detailModalRec.acceptanceRequest.respondedBy ?? 'Hospital Desk'}
                      </div>
                    )}
                    {detailModalRec.acceptanceRequest.responseNote && (
                      <div>Note: {detailModalRec.acceptanceRequest.responseNote}</div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    const id = detailModalRec.hospital.id;
                    setDetailModalHospitalId(null);
                    handleViewOnMap(id);
                  }}
                  className="rounded-lg border border-blue-200 bg-sky-50 px-3.5 py-2 font-semibold text-[#1d4ed8] hover:bg-sky-100"
                >
                  Focus on Map
                </button>
                <button
                  type="button"
                  onClick={() => setDetailModalHospitalId(null)}
                  className="rounded-lg bg-[#0b1f3a] px-4 py-2 font-semibold text-white hover:bg-[#163661]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
