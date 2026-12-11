import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BedDouble,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Eye,
  Hash,
  HeartPulse,
  History,
  Hospital as HospitalIcon,
  Info,
  Loader2,
  LocateFixed,
  Lock,
  Mail,
  MapPin,
  Phone,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Siren,
  SlidersHorizontal,
  Stethoscope,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AcceptanceStatus,
  AppStateSnapshot,
  EmergencyDeptStatus,
  Hospital,
  HospitalCapabilityFlags,
  HospitalType,
  MedicalSpecialty,
  ReceivingCapability,
  SpecialistAvailabilityState,
} from '../types/mediroute';
import { api, formatRelativeAge, minutesSince } from '../lib/api';
import {
  ALL_MEDICAL_SPECIALTIES,
  deriveHospitalCapabilityFlags,
  deriveHospitalSpecialists,
} from '../lib/specialties';

const CAPABILITY_FLAG_FIELDS: Array<{ key: keyof HospitalCapabilityFlags; label: string }> = [
  { key: 'icuAvailable', label: 'ICU Available' },
  { key: 'cardiacIcu', label: 'Cardiac ICU / Cath Lab' },
  { key: 'neuroIcu', label: 'Neuro ICU / Stroke Unit' },
  { key: 'dialysisFacility', label: 'Dialysis Facility' },
  { key: 'traumaCentre', label: 'Trauma Centre' },
  { key: 'ctScan', label: 'CT Scan' },
  { key: 'mriFacility', label: 'MRI Facility' },
  { key: 'ventilatorAvailable', label: 'Ventilator Support' },
  { key: 'emergencySurgery', label: 'Emergency Surgery / OT' },
  { key: 'burnUnit', label: 'Burn Unit' },
  { key: 'obstetricsEmergency', label: 'Obstetric Emergency' },
  { key: 'pediatricIcu', label: 'Pediatric / Neonatal ICU' },
];

const DEFAULT_CAPABILITY_FLAGS: HospitalCapabilityFlags = {
  icuAvailable: true,
  cardiacIcu: false,
  neuroIcu: false,
  dialysisFacility: false,
  traumaCentre: false,
  ctScan: false,
  mriFacility: false,
  ventilatorAvailable: false,
  emergencySurgery: false,
  burnUnit: false,
  obstetricsEmergency: false,
  pediatricIcu: false,
};

interface HospitalBedsModuleProps {
  state: AppStateSnapshot;
  onStateUpdated: (nextState: AppStateSnapshot) => void;
}

type HospitalFilterMode =
  | 'all'
  | 'avail_general'
  | 'avail_icu'
  | 'ed_available'
  | 'limited'
  | 'no_beds';
type HospitalSortMode = 'most_general' | 'most_icu' | 'recently_updated';
type ChartBedScope = 'all' | 'general' | 'icu';
type StaffAccessMode = 'staff' | 'readonly';

type AvailabilityHealth = 'available' | 'limited' | 'full' | 'unavailable';
type BedStatusCode = 'good' | 'limited' | 'none' | 'unavailable';
type RegGpsStatus = 'idle' | 'waiting' | 'detected' | 'permission_denied' | 'unavailable' | 'timeout';
type CoordEntryMode = 'manual' | 'gps';

interface RegistrationFormErrors {
  name?: string;
  registrationId?: string;
  hospitalType?: string;
  contactNumber?: string;
  email?: string;
  streetAddress?: string;
  city?: string;
  stateName?: string;
  pinCode?: string;
  lat?: string;
  lng?: string;
  totalGeneralBeds?: string;
  availableGeneralBeds?: string;
  totalIcuBeds?: string;
  availableIcuBeds?: string;
  emergencyStatus?: string;
}

const HOSPITAL_TYPE_OPTIONS: HospitalType[] = [
  'Government',
  'Private',
  'Multi-Speciality',
  'Specialty',
];

const EMERGENCY_STATUS_OPTIONS: EmergencyDeptStatus[] = [
  'Available',
  'Busy',
  'Unavailable',
];

const REG_ID_REGEX = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PIN_REGEX = /^[A-Za-z0-9\s-]{4,10}$/;

function formatReadableTimestamp(iso?: string): string {
  if (!iso) return 'Information Unavailable';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Information Unavailable';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function acceptanceToEmergencyStatus(status?: AcceptanceStatus): EmergencyDeptStatus {
  if (status === 'Accepting') return 'Available';
  if (status === 'Conditional') return 'Busy';
  return 'Unavailable';
}

function getSingleBedTypeStatus(
  available?: number | null,
  total?: number | null
): {
  code: BedStatusCode;
  label: string;
  textClass: string;
  dotClass: string;
  barClass: string;
  surfaceClass: string;
} {
  if (
    total == null ||
    available == null ||
    !Number.isFinite(total) ||
    !Number.isFinite(available) ||
    total <= 0 ||
    available < 0 ||
    available > total
  ) {
    return {
      code: 'unavailable',
      label: 'Information Unavailable',
      textClass: 'text-slate-600',
      dotClass: 'bg-slate-400',
      barClass: 'bg-slate-400',
      surfaceClass: 'border-slate-200 bg-slate-50',
    };
  }

  if (available === 0) {
    return {
      code: 'none',
      label: 'No Available Beds',
      textClass: 'text-[#dc2626]',
      dotClass: 'bg-[#dc2626]',
      barClass: 'bg-[#dc2626]',
      surfaceClass: 'border-red-200 bg-red-50/60',
    };
  }

  const openRatio = available / total;
  if (openRatio < 0.2 || available <= 3) {
    return {
      code: 'limited',
      label: 'Limited Availability',
      textClass: 'text-[#ea580c]',
      dotClass: 'bg-[#f97316]',
      barClass: 'bg-[#f97316]',
      surfaceClass: 'border-orange-200 bg-orange-50/60',
    };
  }

  return {
    code: 'good',
    label: 'Good Availability',
    textClass: 'text-[#16a34a]',
    dotClass: 'bg-[#16a34a]',
    barClass: 'bg-[#16a34a]',
    surfaceClass: 'border-emerald-200 bg-emerald-50/60',
  };
}

function getEdOperationalStatus(acceptanceStatus?: AcceptanceStatus): {
  edStatus: EmergencyDeptStatus | 'Information Unavailable';
  indicatorLabel: 'Available' | 'Busy' | 'Unavailable' | 'Information Unavailable';
  statusTag: string;
  operationalSummary: string;
  textClass: string;
  dotClass: string;
  surfaceClass: string;
} {
  if (acceptanceStatus === 'Accepting') {
    return {
      edStatus: 'Available',
      indicatorLabel: 'Available',
      statusTag: 'Good Availability',
      operationalSummary: 'Open and accepting incoming emergency ambulance arrivals',
      textClass: 'text-[#16a34a]',
      dotClass: 'bg-[#16a34a]',
      surfaceClass: 'border-emerald-200 bg-emerald-50/50',
    };
  }
  if (acceptanceStatus === 'Conditional') {
    return {
      edStatus: 'Busy',
      indicatorLabel: 'Busy',
      statusTag: 'Limited Availability',
      operationalSummary: 'Conditional triage intake; confirm capacity before critical handoff',
      textClass: 'text-[#ea580c]',
      dotClass: 'bg-[#f97316]',
      surfaceClass: 'border-orange-200 bg-orange-50/60',
    };
  }
  if (acceptanceStatus === 'Diverting') {
    return {
      edStatus: 'Unavailable',
      indicatorLabel: 'Unavailable',
      statusTag: 'No Available Beds',
      operationalSummary: 'Diverting new emergency arrivals until capacity opens',
      textClass: 'text-[#dc2626]',
      dotClass: 'bg-[#dc2626]',
      surfaceClass: 'border-red-200 bg-red-50/60',
    };
  }
  return {
    edStatus: 'Information Unavailable',
    indicatorLabel: 'Information Unavailable',
    statusTag: 'Information Unavailable',
    operationalSummary: 'Emergency department operational status has not been reported',
    textClass: 'text-slate-600',
    dotClass: 'bg-slate-400',
    surfaceClass: 'border-slate-200 bg-slate-50',
  };
}

function getHospitalAvailabilityHealth(h: Hospital): {
  health: AvailabilityHealth;
  label: string;
  textClass: string;
  barColor: string;
  surfaceClass: string;
} {
  const genStatus = getSingleBedTypeStatus(h.availableGeneralBeds, h.totalGeneralBeds);
  const icuStatus = getSingleBedTypeStatus(h.availableIcuBeds, h.totalIcuBeds);

  if (genStatus.code === 'unavailable' && icuStatus.code === 'unavailable') {
    return {
      health: 'unavailable',
      label: 'Information Unavailable',
      textClass: 'text-slate-600',
      barColor: '#94a3b8',
      surfaceClass: 'border-slate-200 bg-slate-50',
    };
  }

  const totalOpen = h.availableGeneralBeds + h.availableIcuBeds;

  if (h.acceptanceStatus === 'Diverting' || totalOpen <= 0) {
    return {
      health: 'full',
      label: 'No Available Beds',
      textClass: 'text-[#dc2626]',
      barColor: '#dc2626',
      surfaceClass: 'border-red-200 bg-red-50/60',
    };
  }

  if (
    h.acceptanceStatus === 'Conditional' ||
    genStatus.code === 'limited' ||
    icuStatus.code === 'limited' ||
    h.availableIcuBeds === 0
  ) {
    return {
      health: 'limited',
      label: 'Limited Availability',
      textClass: 'text-[#ea580c]',
      barColor: '#f97316',
      surfaceClass: 'border-orange-200 bg-orange-50/60',
    };
  }

  return {
    health: 'available',
    label: 'Good Availability',
    textClass: 'text-[#16a34a]',
    barColor: '#16a34a',
    surfaceClass: 'border-emerald-200 bg-emerald-50/50',
  };
}

function BedVisualAsset({
  src,
  alt,
  className,
  fallbackIcon: FallbackIcon,
}: {
  src: string;
  alt: string;
  className: string;
  fallbackIcon: typeof HospitalIcon;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-sky-50 via-white to-slate-100 text-[#0b1f3a] ${className}`}
      >
        <FallbackIcon className="h-5 w-5 text-[#0284c7]" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={className}
    />
  );
}

export function HospitalBedsModule({ state, onStateUpdated }: HospitalBedsModuleProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [availGen, setAvailGen] = useState(0);
  const [resGen, setResGen] = useState(0);
  const [availIcu, setAvailIcu] = useState(0);
  const [resIcu, setResIcu] = useState(0);
  const [acceptanceStatus, setAcceptanceStatus] = useState<AcceptanceStatus>('Accepting');
  const [receivingCap, setReceivingCap] = useState<ReceivingCapability>('Full Trauma & ALS');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<HospitalFilterMode>('all');
  const [sortMode, setSortMode] = useState<HospitalSortMode>('most_general');
  const [searchQuery, setSearchQuery] = useState('');
  const [chartScope, setChartScope] = useState<ChartBedScope>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [detailHospitalId, setDetailHospitalId] = useState<string | null>(null);

  // Dedicated Hospital Staff Management Panel state
  const staffPanelRef = useRef<HTMLElement | null>(null);
  const [staffAccessMode, setStaffAccessMode] = useState<StaffAccessMode>('staff');
  const [staffHospitalId, setStaffHospitalId] = useState<string>(
    () => state.hospitals[0]?.id ?? ''
  );
  const [staffTotalGenInput, setStaffTotalGenInput] = useState<string>(
    () => String(state.hospitals[0]?.totalGeneralBeds ?? '')
  );
  const [staffAvailGenInput, setStaffAvailGenInput] = useState<string>(
    () => String(state.hospitals[0]?.availableGeneralBeds ?? '')
  );
  const [staffTotalIcuInput, setStaffTotalIcuInput] = useState<string>(
    () => String(state.hospitals[0]?.totalIcuBeds ?? '')
  );
  const [staffAvailIcuInput, setStaffAvailIcuInput] = useState<string>(
    () => String(state.hospitals[0]?.availableIcuBeds ?? '')
  );
  const [staffEmergencyStatus, setStaffEmergencyStatus] = useState<EmergencyDeptStatus>(() =>
    acceptanceToEmergencyStatus(state.hospitals[0]?.acceptanceStatus)
  );
  const [staffSpecialists, setStaffSpecialists] = useState<MedicalSpecialty[]>(() =>
    state.hospitals[0] ? deriveHospitalSpecialists(state.hospitals[0]) : ['Emergency Physician']
  );
  const [staffSpecialistStatus, setStaffSpecialistStatus] = useState<
    Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>
  >(() => state.hospitals[0]?.specialistAvailabilityStatus ?? {});
  const [staffCapabilityFlags, setStaffCapabilityFlags] = useState<HospitalCapabilityFlags>(() =>
    state.hospitals[0]
      ? deriveHospitalCapabilityFlags(state.hospitals[0])
      : { ...DEFAULT_CAPABILITY_FLAGS }
  );
  const [staffIdentifier, setStaffIdentifier] = useState('Hospital Bed Coordinator');
  const [staffSaving, setStaffSaving] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffSuccess, setStaffSuccess] = useState<string | null>(null);
  const [historyScope, setHistoryScope] = useState<'selected' | 'all'>('selected');

  // Hospital Registration section state
  const [regExpanded, setRegExpanded] = useState(true);
  const [regName, setRegName] = useState('');
  const [regId, setRegId] = useState('');
  const [regType, setRegType] = useState<HospitalType>('Multi-Speciality');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regCity, setRegCity] = useState('');
  const [regStateName, setRegStateName] = useState('');
  const [regPinCode, setRegPinCode] = useState('');
  const [regLatInput, setRegLatInput] = useState('');
  const [regLngInput, setRegLngInput] = useState('');
  const [coordEntryMode, setCoordEntryMode] = useState<CoordEntryMode>('manual');
  const [regGpsStatus, setRegGpsStatus] = useState<RegGpsStatus>('idle');
  const [regGpsMessage, setRegGpsMessage] = useState<string | null>(null);
  const [regGpsAccuracy, setRegGpsAccuracy] = useState<number | null>(null);
  const [regTotalGenInput, setRegTotalGenInput] = useState('');
  const [regAvailGenInput, setRegAvailGenInput] = useState('');
  const [regTotalIcuInput, setRegTotalIcuInput] = useState('');
  const [regAvailIcuInput, setRegAvailIcuInput] = useState('');
  const [regEmergencyStatus, setRegEmergencyStatus] = useState<EmergencyDeptStatus>('Available');
  const [regSpecialists, setRegSpecialists] = useState<MedicalSpecialty[]>([
    'Emergency Physician',
  ]);
  const [regSpecialistStatus, setRegSpecialistStatus] = useState<
    Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>
  >({ 'Emergency Physician': 'Available' });
  const [regCapabilityFlags, setRegCapabilityFlags] = useState<HospitalCapabilityFlags>({
    ...DEFAULT_CAPABILITY_FLAGS,
  });

  const [regFieldErrors, setRegFieldErrors] = useState<RegistrationFormErrors>({});
  const [regSubmitError, setRegSubmitError] = useState<string | null>(null);
  const [regSuccessHospital, setRegSuccessHospital] = useState<Hospital | null>(null);
  const [registering, setRegistering] = useState(false);
  const submitLockRef = useRef(false);
  const regSectionRef = useRef<HTMLElement | null>(null);
  const regLatInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedRegId = regId.trim().toUpperCase();
  const isDuplicateRegIdLive = useMemo(() => {
    if (!normalizedRegId) return false;
    return state.hospitals.some((h) => h.id.toLowerCase() === normalizedRegId.toLowerCase());
  }, [normalizedRegId, state.hospitals]);

  const scrollToRegistration = () => {
    setRegExpanded(true);
    window.setTimeout(() => {
      regSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const clearFieldError = (field: keyof RegistrationFormErrors) => {
    setRegFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleDetectHospitalGps = () => {
    setCoordEntryMode('gps');
    setRegGpsMessage(null);
    setRegGpsAccuracy(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setRegGpsStatus('unavailable');
      setRegGpsMessage(
        'Browser geolocation is unavailable on this device. Please enter the hospital latitude and longitude manually.'
      );
      return;
    }

    setRegGpsStatus('waiting');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          setRegGpsStatus('unavailable');
          setRegGpsMessage(
            'GPS returned invalid coordinates. Please enter the hospital coordinates manually.'
          );
          return;
        }
        setRegLatInput(latitude.toFixed(6));
        setRegLngInput(longitude.toFixed(6));
        setRegGpsAccuracy(Number.isFinite(accuracy) ? Math.round(accuracy) : null);
        setRegGpsStatus('detected');
        setRegGpsMessage('Hospital GPS coordinates detected from your browser.');
        clearFieldError('lat');
        clearFieldError('lng');
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setRegGpsStatus('permission_denied');
          setRegGpsMessage(
            'Location permission was denied. Switch to manual entry below to type the hospital latitude and longitude.'
          );
        } else if (err.code === err.TIMEOUT) {
          setRegGpsStatus('timeout');
          setRegGpsMessage(
            'GPS request timed out. You can retry GPS detection or enter coordinates manually.'
          );
        } else {
          setRegGpsStatus('unavailable');
          setRegGpsMessage(
            'Unable to determine GPS position right now. Enter coordinates manually below.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  };

  const handleSwitchToManualCoords = () => {
    setCoordEntryMode('manual');
    setRegGpsStatus('idle');
    setRegGpsMessage(null);
    setRegGpsAccuracy(null);
    window.setTimeout(() => {
      regLatInputRef.current?.focus();
    }, 20);
  };

  const parseWholeBedCount = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  };

  const validateRegistrationForm = (): RegistrationFormErrors => {
    const errors: RegistrationFormErrors = {};
    const nameTrimmed = regName.trim();
    const idNormalized = regId.trim().toUpperCase();
    const phoneTrimmed = regPhone.trim();
    const phoneDigits = phoneTrimmed.replace(/\D/g, '');
    const emailTrimmed = regEmail.trim();
    const addressTrimmed = regAddress.trim();
    const cityTrimmed = regCity.trim();
    const stateTrimmed = regStateName.trim();
    const pinTrimmed = regPinCode.trim();

    if (!nameTrimmed || nameTrimmed.length < 2) {
      errors.name = 'Enter the official hospital name (at least 2 characters).';
    }
    if (!idNormalized) {
      errors.registrationId = 'Hospital Registration ID is required.';
    } else if (!REG_ID_REGEX.test(idNormalized)) {
      errors.registrationId =
        'Use 3–32 characters: letters, numbers, hyphens, or underscores (e.g., HOSP-BLR-06).';
    } else if (state.hospitals.some((h) => h.id.toLowerCase() === idNormalized.toLowerCase())) {
      errors.registrationId = `Registration ID "${idNormalized}" is already registered. Use a unique ID.`;
    }

    if (!HOSPITAL_TYPE_OPTIONS.includes(regType)) {
      errors.hospitalType = 'Select a valid hospital type.';
    }

    if (!phoneTrimmed) {
      errors.contactNumber = 'Contact number is required.';
    } else if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      errors.contactNumber = 'Enter a valid phone number containing 7 to 15 digits.';
    }

    if (!emailTrimmed) {
      errors.email = 'Hospital email address is required.';
    } else if (!EMAIL_REGEX.test(emailTrimmed)) {
      errors.email = 'Enter a valid email address (e.g., desk@hospital.org).';
    }

    if (!addressTrimmed || addressTrimmed.length < 5) {
      errors.streetAddress = 'Enter the complete street address (at least 5 characters).';
    }
    if (!cityTrimmed) {
      errors.city = 'City is required.';
    }
    if (!stateTrimmed) {
      errors.stateName = 'State is required.';
    }
    if (!pinTrimmed) {
      errors.pinCode = 'PIN / Postal code is required.';
    } else if (!PIN_REGEX.test(pinTrimmed)) {
      errors.pinCode = 'Enter a valid PIN code (4 to 10 letters or numbers).';
    }

    const parsedLat = regLatInput.trim() === '' ? NaN : Number(regLatInput.trim());
    const parsedLng = regLngInput.trim() === '' ? NaN : Number(regLngInput.trim());
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      errors.lat = 'Enter a valid latitude between -90 and 90.';
    }
    if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      errors.lng = 'Enter a valid longitude between -180 and 180.';
    }

    const totalGen = parseWholeBedCount(regTotalGenInput);
    const availGenCount = parseWholeBedCount(regAvailGenInput);
    const totalIcu = parseWholeBedCount(regTotalIcuInput);
    const availIcuCount = parseWholeBedCount(regAvailIcuInput);

    if (totalGen === null) {
      errors.totalGeneralBeds = 'Enter a non-negative whole number for Total General Beds.';
    }
    if (availGenCount === null) {
      errors.availableGeneralBeds = 'Enter a non-negative whole number for Available General Beds.';
    } else if (totalGen !== null && availGenCount > totalGen) {
      errors.availableGeneralBeds = `Available General Beds (${availGenCount}) cannot exceed Total General Beds (${totalGen}).`;
    }

    if (totalIcu === null) {
      errors.totalIcuBeds = 'Enter a non-negative whole number for Total ICU Beds.';
    }
    if (availIcuCount === null) {
      errors.availableIcuBeds = 'Enter a non-negative whole number for Available ICU Beds.';
    } else if (totalIcu !== null && availIcuCount > totalIcu) {
      errors.availableIcuBeds = `Available ICU Beds (${availIcuCount}) cannot exceed Total ICU Beds (${totalIcu}).`;
    }

    if (!EMERGENCY_STATUS_OPTIONS.includes(regEmergencyStatus)) {
      errors.emergencyStatus = 'Select a valid emergency department status.';
    }

    return errors;
  };

  const resetRegistrationForm = () => {
    setRegName('');
    setRegId('');
    setRegType('Multi-Speciality');
    setRegPhone('');
    setRegEmail('');
    setRegAddress('');
    setRegCity('');
    setRegStateName('');
    setRegPinCode('');
    setRegLatInput('');
    setRegLngInput('');
    setCoordEntryMode('manual');
    setRegGpsStatus('idle');
    setRegGpsMessage(null);
    setRegGpsAccuracy(null);
    setRegTotalGenInput('');
    setRegAvailGenInput('');
    setRegTotalIcuInput('');
    setRegAvailIcuInput('');
    setRegEmergencyStatus('Available');
    setRegSpecialists(['Emergency Physician']);
    setRegSpecialistStatus({ 'Emergency Physician': 'Available' });
    setRegCapabilityFlags({ ...DEFAULT_CAPABILITY_FLAGS });
    setRegFieldErrors({});
  };

  const handleRegisterHospital = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || registering) return;

    setRegSubmitError(null);
    setRegSuccessHospital(null);

    const errors = validateRegistrationForm();
    if (Object.keys(errors).length > 0) {
      setRegFieldErrors(errors);
      setRegSubmitError(
        'Please correct the highlighted fields before registering the hospital.'
      );
      return;
    }

    submitLockRef.current = true;
    setRegistering(true);
    setRegFieldErrors({});

    try {
      const res = await api.registerHospital({
        name: regName.trim(),
        registrationId: regId.trim().toUpperCase(),
        hospitalType: regType,
        contactNumber: regPhone.trim(),
        email: regEmail.trim(),
        streetAddress: regAddress.trim(),
        city: regCity.trim(),
        state: regStateName.trim(),
        pinCode: regPinCode.trim(),
        lat: Number(regLatInput.trim()),
        lng: Number(regLngInput.trim()),
        totalGeneralBeds: Number(regTotalGenInput.trim()),
        availableGeneralBeds: Number(regAvailGenInput.trim()),
        totalIcuBeds: Number(regTotalIcuInput.trim()),
        availableIcuBeds: Number(regAvailIcuInput.trim()),
        emergencyStatus: regEmergencyStatus,
        specialistsAvailable: regSpecialists,
        specialistAvailabilityStatus: regSpecialistStatus,
        capabilityFlags: regCapabilityFlags,
      });

      onStateUpdated(res.state);
      setRegSuccessHospital(res.hospital);
      resetRegistrationForm();
    } catch (err) {
      const message = (err as Error).message || 'Unable to register hospital.';
      setRegSubmitError(message);
      if (message.toLowerCase().includes('already exists') || message.toLowerCase().includes('duplicate')) {
        setRegFieldErrors((prev) => ({
          ...prev,
          registrationId: message,
        }));
      }
    } finally {
      submitLockRef.current = false;
      setRegistering(false);
    }
  };

  const selectedStaffHospital = useMemo(
    () => state.hospitals.find((h) => h.id === staffHospitalId) ?? state.hospitals[0] ?? null,
    [state.hospitals, staffHospitalId]
  );

  const detailHospital = useMemo(
    () =>
      detailHospitalId ? state.hospitals.find((h) => h.id === detailHospitalId) ?? null : null,
    [state.hospitals, detailHospitalId]
  );

  const syncStaffFormFromHospital = (h: Hospital) => {
    setStaffTotalGenInput(String(h.totalGeneralBeds));
    setStaffAvailGenInput(String(h.availableGeneralBeds));
    setStaffTotalIcuInput(String(h.totalIcuBeds));
    setStaffAvailIcuInput(String(h.availableIcuBeds));
    setStaffEmergencyStatus(acceptanceToEmergencyStatus(h.acceptanceStatus));
    const specs = deriveHospitalSpecialists(h);
    setStaffSpecialists(specs);
    const nextStatusMap: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>> = {
      ...(h.specialistAvailabilityStatus ?? {}),
    };
    for (const spec of specs) {
      if (!nextStatusMap[spec]) nextStatusMap[spec] = 'Available';
    }
    setStaffSpecialistStatus(nextStatusMap);
    setStaffCapabilityFlags(deriveHospitalCapabilityFlags(h));
  };

  useEffect(() => {
    if (!selectedStaffHospital) return;
    if (staffHospitalId !== selectedStaffHospital.id) {
      setStaffHospitalId(selectedStaffHospital.id);
    }
    syncStaffFormFromHospital(selectedStaffHospital);
  }, [selectedStaffHospital?.id, selectedStaffHospital?.lastUpdated]);

  useEffect(() => {
    if (!detailHospitalId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailHospitalId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailHospitalId]);

  const handleSelectStaffHospital = (nextId: string) => {
    setStaffHospitalId(nextId);
    setStaffError(null);
    setStaffSuccess(null);
    const found = state.hospitals.find((h) => h.id === nextId);
    if (found) {
      syncStaffFormFromHospital(found);
    }
  };

  const openStaffPanelForHospital = (h: Hospital) => {
    setStaffHospitalId(h.id);
    syncStaffFormFromHospital(h);
    setStaffError(null);
    setStaffSuccess(null);
    window.setTimeout(() => {
      staffPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleStaffReset = () => {
    if (!selectedStaffHospital) return;
    syncStaffFormFromHospital(selectedStaffHospital);
    setStaffError(null);
    setStaffSuccess(null);
  };

  const handleStaffSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedStaffHospital) return;

    setStaffError(null);
    setStaffSuccess(null);

    if (staffAccessMode !== 'staff') {
      setStaffError(
        'Updates are disabled in Read-Only Dispatcher View. Switch to Staff Update Mode to submit bed changes.'
      );
      return;
    }

    const totalGen = Number(staffTotalGenInput);
    const availGen = Number(staffAvailGenInput);
    const totalIcu = Number(staffTotalIcuInput);
    const availIcu = Number(staffAvailIcuInput);

    if (
      !Number.isInteger(totalGen) ||
      !Number.isInteger(availGen) ||
      !Number.isInteger(totalIcu) ||
      !Number.isInteger(availIcu) ||
      staffTotalGenInput.trim() === '' ||
      staffAvailGenInput.trim() === '' ||
      staffTotalIcuInput.trim() === '' ||
      staffAvailIcuInput.trim() === ''
    ) {
      setStaffError('All General and ICU bed counts must be whole integers.');
      return;
    }

    if (totalGen < 0 || availGen < 0 || totalIcu < 0 || availIcu < 0) {
      setStaffError('Bed counts cannot be negative.');
      return;
    }

    if (availGen > totalGen) {
      setStaffError(
        `Available General Beds (${availGen}) cannot exceed Total General Beds (${totalGen}).`
      );
      return;
    }

    if (availIcu > totalIcu) {
      setStaffError(
        `Available ICU Beds (${availIcu}) cannot exceed Total ICU Beds (${totalIcu}).`
      );
      return;
    }

    setStaffSaving(true);
    try {
      const cleanStaff = staffIdentifier.trim() || 'Hospital Staff Desk';
      const res = await api.updateHospitalBeds(selectedStaffHospital.id, {
        totalGeneralBeds: totalGen,
        availableGeneralBeds: availGen,
        reservedGeneralBeds: Math.min(selectedStaffHospital.reservedGeneralBeds, Math.max(0, totalGen - availGen)),
        totalIcuBeds: totalIcu,
        availableIcuBeds: availIcu,
        reservedIcuBeds: Math.min(selectedStaffHospital.reservedIcuBeds, Math.max(0, totalIcu - availIcu)),
        emergencyStatus: staffEmergencyStatus,
        staffIdentifier: cleanStaff,
        specialistsAvailable: staffSpecialists,
        specialistAvailabilityStatus: staffSpecialistStatus,
        capabilityFlags: staffCapabilityFlags,
      });
      onStateUpdated(res.state);
      const updated = res.state.hospitals.find((item) => item.id === selectedStaffHospital.id);
      setStaffSuccess(
        `Saved availability for ${selectedStaffHospital.name}: ${availGen}/${totalGen} General open, ${availIcu}/${totalIcu} ICU open, ED ${staffEmergencyStatus} (recorded ${formatReadableTimestamp(updated?.lastUpdated)}).`
      );
    } catch (err) {
      setStaffError((err as Error).message || 'Failed to save hospital availability changes.');
    } finally {
      setStaffSaving(false);
    }
  };

  const openEditor = (h: Hospital) => {
    setEditingId(h.id);
    setAvailGen(h.availableGeneralBeds);
    setResGen(h.reservedGeneralBeds);
    setAvailIcu(h.availableIcuBeds);
    setResIcu(h.reservedIcuBeds);
    setAcceptanceStatus(h.acceptanceStatus);
    setReceivingCap(h.receivingCapability);
    setErrorMsg(null);
    setSaveSuccessMsg(null);
  };

  const handleRefreshTelemetry = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const latest = await api.getState();
      onStateUpdated(latest);
    } catch (err) {
      setRefreshError((err as Error).message || 'Unable to refresh hospital bed data.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSave = async (hospital: Hospital) => {
    setErrorMsg(null);
    setSaveSuccessMsg(null);

    if (staffAccessMode !== 'staff') {
      setErrorMsg('Switch to Staff Update Mode in the Management Panel to save bed changes.');
      return;
    }

    if (
      !Number.isInteger(availGen) ||
      !Number.isInteger(resGen) ||
      !Number.isInteger(availIcu) ||
      !Number.isInteger(resIcu) ||
      availGen < 0 ||
      resGen < 0 ||
      availIcu < 0 ||
      resIcu < 0
    ) {
      setErrorMsg('Bed counts must be zero or positive whole integers.');
      return;
    }

    if (availGen > hospital.totalGeneralBeds) {
      setErrorMsg(
        `Available general beds (${availGen}) cannot exceed total capacity (${hospital.totalGeneralBeds}).`
      );
      return;
    }
    if (availGen + resGen > hospital.totalGeneralBeds) {
      setErrorMsg(
        `Available + Reserved general beds cannot exceed total capacity (${hospital.totalGeneralBeds}).`
      );
      return;
    }
    if (availIcu > hospital.totalIcuBeds) {
      setErrorMsg(
        `Available ICU beds (${availIcu}) cannot exceed total capacity (${hospital.totalIcuBeds}).`
      );
      return;
    }
    if (availIcu + resIcu > hospital.totalIcuBeds) {
      setErrorMsg(
        `Available + Reserved ICU beds cannot exceed total capacity (${hospital.totalIcuBeds}).`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateHospitalBeds(hospital.id, {
        availableGeneralBeds: availGen,
        reservedGeneralBeds: resGen,
        availableIcuBeds: availIcu,
        reservedIcuBeds: resIcu,
        acceptanceStatus,
        receivingCapability: receivingCap,
        staffIdentifier: staffIdentifier.trim() || 'Hospital Quick Editor',
      });
      onStateUpdated(res.state);
      setEditingId(null);
      setSaveSuccessMsg(
        `Updated bed telemetry for ${hospital.name} (${availGen} General open, ${availIcu} ICU open · ${acceptanceStatus}).`
      );
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to save hospital bed updates.');
    } finally {
      setSaving(false);
    }
  };

  const metrics = useMemo(() => {
    const hospitals = state.hospitals;
    const registeredCount = hospitals.length;
    const totalGeneral = hospitals.reduce((s, h) => s + h.totalGeneralBeds, 0);
    const totalIcu = hospitals.reduce((s, h) => s + h.totalIcuBeds, 0);
    const totalBeds = totalGeneral + totalIcu;

    const availGeneral = hospitals.reduce((s, h) => s + h.availableGeneralBeds, 0);
    const resGeneral = hospitals.reduce((s, h) => s + h.reservedGeneralBeds, 0);
    const occGeneral = Math.max(0, totalGeneral - availGeneral - resGeneral);

    const availIcu = hospitals.reduce((s, h) => s + h.availableIcuBeds, 0);
    const resIcu = hospitals.reduce((s, h) => s + h.reservedIcuBeds, 0);
    const occIcu = Math.max(0, totalIcu - availIcu - resIcu);

    const totalAvail = availGeneral + availIcu;
    const totalRes = resGeneral + resIcu;
    const totalOcc = occGeneral + occIcu;

    const erAccepting = hospitals.filter((h) => h.acceptanceStatus === 'Accepting').length;
    const erConditional = hospitals.filter((h) => h.acceptanceStatus === 'Conditional').length;
    const erDiverting = hospitals.filter((h) => h.acceptanceStatus === 'Diverting').length;
    const erAvailableAny = hospitals.filter((h) => h.acceptanceStatus !== 'Diverting').length;
    const withAvailGeneral = hospitals.filter(
      (h) => h.totalGeneralBeds > 0 && h.availableGeneralBeds > 0
    ).length;
    const withAvailIcu = hospitals.filter(
      (h) => h.totalIcuBeds > 0 && h.availableIcuBeds > 0
    ).length;
    const limitedCount = hospitals.filter((h) => {
      const gen = getSingleBedTypeStatus(h.availableGeneralBeds, h.totalGeneralBeds);
      const icu = getSingleBedTypeStatus(h.availableIcuBeds, h.totalIcuBeds);
      return gen.code === 'limited' || icu.code === 'limited' || h.acceptanceStatus === 'Conditional';
    }).length;
    const noBedsCount = hospitals.filter(
      (h) =>
        (h.availableGeneralBeds === 0 && h.availableIcuBeds === 0) ||
        h.acceptanceStatus === 'Diverting'
    ).length;

    const staleCount = hospitals.filter(
      (h) => minutesSince(h.lastUpdated) >= state.staleThresholdMinutes
    ).length;

    const availPct = totalBeds > 0 ? Math.round((totalAvail / totalBeds) * 100) : 0;
    const resPct = totalBeds > 0 ? Math.round((totalRes / totalBeds) * 100) : 0;
    const occPct = Math.max(0, 100 - availPct - resPct);
    const occupancyRate = totalBeds > 0 ? Math.round(((totalBeds - totalAvail) / totalBeds) * 100) : 0;

    return {
      registeredCount,
      totalGeneral,
      totalIcu,
      totalBeds,
      availGeneral,
      resGeneral,
      occGeneral,
      availIcu,
      resIcu,
      occIcu,
      totalAvail,
      totalRes,
      totalOcc,
      erAccepting,
      erConditional,
      erDiverting,
      erAvailableAny,
      withAvailGeneral,
      withAvailIcu,
      limitedCount,
      noBedsCount,
      staleCount,
      availPct,
      resPct,
      occPct,
      occupancyRate,
    };
  }, [state.hospitals, state.staleThresholdMinutes]);

  const filteredHospitals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = state.hospitals.filter((h) => {
      const genStatus = getSingleBedTypeStatus(h.availableGeneralBeds, h.totalGeneralBeds);
      const icuStatus = getSingleBedTypeStatus(h.availableIcuBeds, h.totalIcuBeds);

      if (filterMode === 'avail_general' && !(h.totalGeneralBeds > 0 && h.availableGeneralBeds > 0))
        return false;
      if (filterMode === 'avail_icu' && !(h.totalIcuBeds > 0 && h.availableIcuBeds > 0))
        return false;
      if (filterMode === 'ed_available' && h.acceptanceStatus !== 'Accepting') return false;
      if (
        filterMode === 'limited' &&
        !(
          genStatus.code === 'limited' ||
          icuStatus.code === 'limited' ||
          h.acceptanceStatus === 'Conditional'
        )
      )
        return false;
      if (
        filterMode === 'no_beds' &&
        !(
          (h.availableGeneralBeds === 0 && h.availableIcuBeds === 0) ||
          h.acceptanceStatus === 'Diverting'
        )
      )
        return false;

      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        h.id.toLowerCase().includes(q) ||
        (h.hospitalType?.toLowerCase().includes(q) ?? false) ||
        (h.city?.toLowerCase().includes(q) ?? false) ||
        (h.state?.toLowerCase().includes(q) ?? false) ||
        (h.pinCode?.toLowerCase().includes(q) ?? false) ||
        h.receivingCapability.toLowerCase().includes(q) ||
        h.facilities.some((f) => f.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'most_icu') {
        if (b.availableIcuBeds !== a.availableIcuBeds) {
          return b.availableIcuBeds - a.availableIcuBeds;
        }
        return b.availableGeneralBeds - a.availableGeneralBeds;
      }
      if (sortMode === 'recently_updated') {
        const tA = new Date(a.lastUpdated).getTime();
        const tB = new Date(b.lastUpdated).getTime();
        return (Number.isFinite(tB) ? tB : 0) - (Number.isFinite(tA) ? tA : 0);
      }
      // Default: 'most_general'
      if (b.availableGeneralBeds !== a.availableGeneralBeds) {
        return b.availableGeneralBeds - a.availableGeneralBeds;
      }
      return b.availableIcuBeds - a.availableIcuBeds;
    });
  }, [state.hospitals, filterMode, sortMode, searchQuery]);

  const visibleHistory = useMemo(() => {
    const entries = state.hospitalBedHistory ?? [];
    if (historyScope === 'all' || !selectedStaffHospital) return entries;
    return entries.filter((entry) => entry.hospitalId === selectedStaffHospital.id);
  }, [state.hospitalBedHistory, historyScope, selectedStaffHospital]);

  // SVG donut ring geometry (r = 54, circumference ≈ 339.29)
  const ringRadius = 54;
  const ringCirc = 2 * Math.PI * ringRadius;
  const availArc = metrics.totalBeds > 0 ? (metrics.totalAvail / metrics.totalBeds) * ringCirc : 0;
  const resArc = metrics.totalBeds > 0 ? (metrics.totalRes / metrics.totalBeds) * ringCirc : 0;
  const occArc = Math.max(0, ringCirc - availArc - resArc);

  return (
    <div className="space-y-6">
      {/* Header Section */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284c7]">
              <Building2 className="h-4 w-4 text-[#0b1f3a]" />
              <span>Hospital Registration &amp; Capacity Overview</span>
            </div>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-[#0b1f3a] sm:text-2xl">
              Hospital Bed Availability Management
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600 sm:text-sm">
              Monitor hospital capacity, ICU beds, and emergency department availability in real time.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span className="font-medium text-[#0b1f3a]">
                Network Occupancy:{' '}
                <span className="font-mono-tabular font-bold">{metrics.occupancyRate}%</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Stale threshold:{' '}
                <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                  &ge; {state.staleThresholdMinutes} min
                </span>
              </span>
              {metrics.staleCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#ea580c]">
                    {metrics.staleCount} facility telemetry alerts
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="aspect-[4/3] w-36 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-xs sm:w-44">
              <BedVisualAsset
                src="/src/assets/images/module3_hospital_building_1796798348616.jpg"
                alt="Modern registered hospital building with emergency ambulance entrance"
                fallbackIcon={Building2}
                className="h-full w-full object-cover"
              />
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={scrollToRegistration}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-semibold text-[#0b1f3a] shadow-xs transition-colors hover:border-[#0284c7] hover:bg-sky-100 whitespace-nowrap"
              >
                <PlusCircle className="h-3.5 w-3.5 text-[#0284c7]" />
                <span>Register Hospital</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshTelemetry()}
                disabled={refreshing}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#163661] disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
              >
                {refreshing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Refreshing Beds...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Refresh Bed Telemetry</span>
                  </>
                )}
              </button>
              <span className="text-center text-[11px] text-slate-500">
                Includes Demo Data · Timestamped Backend Records
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Feedback Alerts */}
      {refreshError && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#dc2626]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{refreshError}</span>
        </div>
      )}

      {saveSuccessMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-950"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16a34a]" />
            <span>{saveSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccessMsg(null)}
            className="text-[11px] font-semibold text-emerald-800 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 5 Required Dashboard Summary Cards */}
      <section
        aria-label="Hospital Bed Summary Metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        {/* 1. Registered Hospitals */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Registered Hospitals</div>
              <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
                {metrics.registeredCount}
              </div>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[#0b1f3a]">
              <Building2 className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
            <span className="font-semibold text-[#0b1f3a]">{metrics.erAvailableAny}</span> active ·{' '}
            <span className={metrics.erDiverting > 0 ? 'font-semibold text-[#dc2626]' : ''}>
              {metrics.erDiverting} diverting
            </span>
          </div>
        </div>

        {/* 2. Total Beds */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Total Beds</div>
              <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
                {metrics.totalBeds}
              </div>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-[#0284c7]">
              <BedDouble className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
            <span className="font-mono-tabular font-semibold text-[#0284c7]">
              {metrics.totalGeneral}
            </span>{' '}
            General ·{' '}
            <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
              {metrics.totalIcu}
            </span>{' '}
            ICU
          </div>
        </div>

        {/* 3. Available General Beds (Light Blue theme accent) */}
        <div className="flex flex-col justify-between rounded-xl border border-sky-200 bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#0284c7]">Available General Beds</div>
              <div
                className={`font-mono-tabular mt-2 text-2xl font-bold ${
                  metrics.availGeneral === 0
                    ? 'text-[#dc2626]'
                    : metrics.availGeneral < 15
                      ? 'text-[#ea580c]'
                      : 'text-[#16a34a]'
                }`}
              >
                {metrics.availGeneral}
              </div>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-[#0284c7]">
              <Stethoscope className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 border-t border-sky-100 pt-2.5 text-[11px] text-slate-600">
            <span className="font-mono-tabular font-semibold text-[#ea580c]">
              {metrics.resGeneral}
            </span>{' '}
            reserved ·{' '}
            <span className="font-mono-tabular">{metrics.totalGeneral}</span> total
          </div>
        </div>

        {/* 4. Available ICU Beds */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">Available ICU Beds</div>
              <div
                className={`font-mono-tabular mt-2 text-2xl font-bold ${
                  metrics.availIcu === 0
                    ? 'text-[#dc2626]'
                    : metrics.availIcu <= 6
                      ? 'text-[#ea580c]'
                      : 'text-[#16a34a]'
                }`}
              >
                {metrics.availIcu}
              </div>
            </div>
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                metrics.availIcu === 0
                  ? 'bg-red-50 text-[#dc2626]'
                  : metrics.availIcu <= 6
                    ? 'bg-orange-50 text-[#ea580c]'
                    : 'bg-emerald-50 text-[#16a34a]'
              }`}
            >
              <HeartPulse className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
            <span className="font-mono-tabular font-semibold text-[#ea580c]">
              {metrics.resIcu}
            </span>{' '}
            reserved ·{' '}
            <span className="font-mono-tabular">{metrics.totalIcu}</span> total ICU
          </div>
        </div>

        {/* 5. Emergency Departments Available */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-500">
                Emergency Departments Available
              </div>
              <div
                className={`font-mono-tabular mt-2 text-2xl font-bold ${
                  metrics.erAccepting === 0
                    ? 'text-[#dc2626]'
                    : metrics.erAccepting < metrics.registeredCount
                      ? 'text-[#16a34a]'
                      : 'text-[#16a34a]'
                }`}
              >
                {metrics.erAccepting}
                <span className="text-sm font-semibold text-slate-400">
                  /{metrics.registeredCount}
                </span>
              </div>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#16a34a]">
              <Siren className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
            <span className="font-semibold text-[#ea580c]">{metrics.erConditional}</span>{' '}
            conditional ·{' '}
            <span className="font-semibold text-[#dc2626]">{metrics.erDiverting}</span>{' '}
            diverting
          </div>
        </div>
      </section>

      {/* Data Visualizations Section */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Network Capacity Utilization Ring & Ward Breakdown */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
          <div>
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                  Network Bed Utilization Overview
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Current distribution of available, reserved, and occupied capacity
                </p>
              </div>
              <span className="font-mono-tabular shrink-0 text-xs font-bold text-[#0b1f3a]">
                {metrics.totalBeds} Beds
              </span>
            </div>

            <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row">
              {/* SVG Multi-Segment Capacity Ring */}
              <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
                <svg viewBox="0 0 140 140" className="h-36 w-36 -rotate-90">
                  <circle
                    cx="70"
                    cy="70"
                    r={ringRadius}
                    fill="none"
                    stroke="#e0f2fe"
                    strokeWidth="16"
                  />
                  {/* Occupied segment (Light Blue) */}
                  {metrics.totalBeds > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r={ringRadius}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="16"
                      strokeDasharray={`${occArc} ${ringCirc}`}
                      strokeDashoffset={0}
                    />
                  )}
                  {/* Reserved segment (Orange) */}
                  {metrics.totalBeds > 0 && resArc > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r={ringRadius}
                      fill="none"
                      stroke="#f97316"
                      strokeWidth="16"
                      strokeDasharray={`${resArc} ${ringCirc}`}
                      strokeDashoffset={-occArc}
                    />
                  )}
                  {/* Available segment (Green) */}
                  {metrics.totalBeds > 0 && availArc > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r={ringRadius}
                      fill="none"
                      stroke="#16a34a"
                      strokeWidth="16"
                      strokeDasharray={`${availArc} ${ringCirc}`}
                      strokeDashoffset={-(occArc + resArc)}
                    />
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono-tabular text-2xl font-bold text-[#0b1f3a]">
                    {metrics.availPct}%
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">Available</span>
                </div>
              </div>

              {/* Legend & Numeric Totals */}
              <div className="w-full flex-1 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#16a34a]" />
                    Available Now
                  </span>
                  <span className="font-mono-tabular font-bold text-[#16a34a]">
                    {metrics.totalAvail} ({metrics.availPct}%)
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#f97316]" />
                    Reserved / Incoming
                  </span>
                  <span className="font-mono-tabular font-bold text-[#ea580c]">
                    {metrics.totalRes} ({metrics.resPct}%)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#38bdf8]" />
                    Occupied Wards
                  </span>
                  <span className="font-mono-tabular font-bold text-[#0284c7]">
                    {metrics.totalOcc} ({metrics.occPct}%)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* General vs ICU Ward Availability Visual Rows */}
          <div className="mt-6 space-y-4 border-t border-slate-100 pt-4 text-xs">
            <div className="flex items-center gap-3">
              <div className="aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-lg border border-sky-200 bg-sky-50">
                <BedVisualAsset
                  src="/src/assets/images/module3_general_ward_1796798349657.jpg"
                  alt="Modern hospital general ward with inpatient beds"
                  fallbackIcon={BedDouble}
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0284c7]">
                    <BedDouble className="h-3.5 w-3.5" />
                    General Ward Capacity
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-600">
                    {metrics.availGeneral} open · {metrics.resGeneral} reserved · {metrics.occGeneral}{' '}
                    occupied
                  </span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    style={{
                      width: `${metrics.totalGeneral > 0 ? (metrics.availGeneral / metrics.totalGeneral) * 100 : 0}%`,
                    }}
                    className="bg-[#16a34a]"
                    title={`Available General: ${metrics.availGeneral}`}
                  />
                  <div
                    style={{
                      width: `${metrics.totalGeneral > 0 ? (metrics.resGeneral / metrics.totalGeneral) * 100 : 0}%`,
                    }}
                    className="bg-[#f97316]"
                    title={`Reserved General: ${metrics.resGeneral}`}
                  />
                  <div
                    style={{
                      width: `${metrics.totalGeneral > 0 ? (metrics.occGeneral / metrics.totalGeneral) * 100 : 0}%`,
                    }}
                    className="bg-[#38bdf8]"
                    title={`Occupied General: ${metrics.occGeneral}`}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <BedVisualAsset
                  src="/src/assets/images/module3_icu_room_1796798348480.jpg"
                  alt="Modern hospital Intensive Care Unit room with telemetry monitors"
                  fallbackIcon={HeartPulse}
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0b1f3a]">
                    <HeartPulse className="h-3.5 w-3.5 text-[#dc2626]" />
                    Intensive Care (ICU) Capacity
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-600">
                    {metrics.availIcu} open · {metrics.resIcu} reserved · {metrics.occIcu} occupied
                  </span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    style={{
                      width: `${metrics.totalIcu > 0 ? (metrics.availIcu / metrics.totalIcu) * 100 : 0}%`,
                    }}
                    className="bg-[#16a34a]"
                    title={`Available ICU: ${metrics.availIcu}`}
                  />
                  <div
                    style={{
                      width: `${metrics.totalIcu > 0 ? (metrics.resIcu / metrics.totalIcu) * 100 : 0}%`,
                    }}
                    className="bg-[#f97316]"
                    title={`Reserved ICU: ${metrics.resIcu}`}
                  />
                  <div
                    style={{
                      width: `${metrics.totalIcu > 0 ? (metrics.occIcu / metrics.totalIcu) * 100 : 0}%`,
                    }}
                    className="bg-[#0b1f3a]"
                    title={`Occupied ICU: ${metrics.occIcu}`}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Hospital-by-Hospital Capacity Chart */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7">
          <div>
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                  Facility Bed Availability Comparison
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Compare open, reserved, and occupied capacity across registered hospitals
                </p>
              </div>

              <div
                role="group"
                aria-label="Chart bed type filter"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 self-start"
              >
                {(
                  [
                    { key: 'all', label: 'All Beds' },
                    { key: 'general', label: 'General' },
                    { key: 'icu', label: 'ICU Only' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setChartScope(tab.key)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      chartScope === tab.key
                        ? 'bg-[#0b1f3a] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white hover:text-[#0b1f3a]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {state.hospitals.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No registered hospitals available to chart.
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {state.hospitals.map((h) => {
                  const health = getHospitalAvailabilityHealth(h);
                  const total =
                    chartScope === 'general'
                      ? h.totalGeneralBeds
                      : chartScope === 'icu'
                        ? h.totalIcuBeds
                        : h.totalGeneralBeds + h.totalIcuBeds;
                  const open =
                    chartScope === 'general'
                      ? h.availableGeneralBeds
                      : chartScope === 'icu'
                        ? h.availableIcuBeds
                        : h.availableGeneralBeds + h.availableIcuBeds;
                  const reserved =
                    chartScope === 'general'
                      ? h.reservedGeneralBeds
                      : chartScope === 'icu'
                        ? h.reservedIcuBeds
                        : h.reservedGeneralBeds + h.reservedIcuBeds;
                  const occupied = Math.max(0, total - open - reserved);

                  const openPct = total > 0 ? (open / total) * 100 : 0;
                  const resPct = total > 0 ? (reserved / total) * 100 : 0;
                  const occPct = total > 0 ? (occupied / total) * 100 : 0;

                  return (
                    <div key={h.id} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="font-mono-tabular shrink-0 font-semibold text-[#0b1f3a]">
                            {h.id}
                          </span>
                          <span className="truncate font-semibold text-slate-800">{h.name}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 text-[11px]">
                          <span className={`font-semibold ${health.textClass}`}>
                            {h.acceptanceStatus}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                            <span
                              className={
                                open === 0
                                  ? 'text-[#dc2626]'
                                  : open <= 4
                                    ? 'text-[#ea580c]'
                                    : 'text-[#16a34a]'
                              }
                            >
                              {open} open
                            </span>{' '}
                            / {total} total
                          </span>
                        </div>
                      </div>

                      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                        {openPct > 0 && (
                          <div
                            style={{ width: `${openPct}%` }}
                            className="bg-[#16a34a] transition-all duration-200"
                            title={`${h.name}: ${open} available`}
                          />
                        )}
                        {resPct > 0 && (
                          <div
                            style={{ width: `${resPct}%` }}
                            className="bg-[#f97316] transition-all duration-200"
                            title={`${h.name}: ${reserved} reserved`}
                          />
                        )}
                        {occPct > 0 && (
                          <div
                            style={{ width: `${occPct}%` }}
                            className={
                              chartScope === 'general' ? 'bg-[#38bdf8]' : 'bg-sky-400'
                            }
                            title={`${h.name}: ${occupied} occupied`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Color Key */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#16a34a]" />
                Available Beds
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#f97316]" />
                Reserved / Limited
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#38bdf8]" />
                Occupied General / Ward
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#dc2626]" />
                Full / Diverting
              </span>
            </div>
            <span className="text-slate-500">Click Update Beds below to adjust counts</span>
          </div>
        </div>
      </section>

      {/* Emergency Department Status & Hospital Staff Management Visual Strip */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Emergency Department Status Card */}
        <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:w-28">
            <BedVisualAsset
              src="/src/assets/images/module3_emergency_dept_1796798349695.jpg"
              alt="Hospital emergency department triage bay and ambulance arrival entrance"
              fallbackIcon={Siren}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
              <Siren className="h-3.5 w-3.5 text-[#dc2626]" />
              <span>Emergency Department Status</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              <span className="font-semibold text-[#16a34a]">{metrics.erAccepting} Accepting</span>
              {' · '}
              <span className="font-semibold text-[#ea580c]">{metrics.erConditional} Conditional</span>
              {' · '}
              <span className="font-semibold text-[#dc2626]">{metrics.erDiverting} Diverting</span>.
              ER desk confirmation is required before ambulance handoff.
            </p>
            <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <Info className="h-3.5 w-3.5 text-[#0284c7]" />
              <span>Stale telemetry threshold: &ge; {state.staleThresholdMinutes} min</span>
            </div>
          </div>
        </div>

        {/* Hospital Staff & Bed Management Card */}
        <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:w-28">
            <BedVisualAsset
              src="/src/assets/images/module3_hospital_staff_1796798349714.jpg"
              alt="Hospital administrator and medical staff reviewing bed availability telemetry"
              fallbackIcon={UserCheck}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
              <UserCheck className="h-3.5 w-3.5 text-[#0284c7]" />
              <span>Hospital Staff &amp; Capacity Administration</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Authorized administrators can onboard new hospitals below or update open General and ICU bed counts with timestamp verification.
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Activity className="h-3.5 w-3.5 text-[#16a34a]" />
                {metrics.registeredCount} registered facilities connected
              </span>
              <button
                type="button"
                onClick={scrollToRegistration}
                className="inline-flex items-center gap-1 font-semibold text-[#0284c7] hover:underline"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Onboard New Hospital
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Hospital Registration Section */}
      <section
        id="hospital-registration-section"
        ref={regSectionRef}
        aria-labelledby="hospital-registration-heading"
        className="rounded-xl border border-slate-200 bg-white shadow-xs"
      >
        <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284c7]">
              <PlusCircle className="h-4 w-4 text-[#0b1f3a]" />
              <span>Hospital Onboarding &amp; Registry</span>
            </div>
            <h3
              id="hospital-registration-heading"
              className="mt-1 text-lg font-bold tracking-tight text-[#0b1f3a]"
            >
              Hospital Registration
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Register a hospital with verified contact details, GPS or manual coordinates, and live General &amp; ICU bed capacity.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setRegExpanded((prev) => !prev)}
            aria-expanded={regExpanded}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#0b1f3a] transition-colors hover:border-sky-300 hover:bg-sky-50/70 sm:self-center"
          >
            {regExpanded ? (
              <>
                <ChevronUp className="h-4 w-4 text-[#0284c7]" />
                <span>Hide Form</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-4 w-4 text-[#0284c7]" />
                <span>Open Registration Form</span>
              </>
            )}
          </button>
        </div>

        {/* Registration Success Banner (always visible if just registered) */}
        {regSuccessHospital && (
          <div
            role="status"
            aria-live="polite"
            className="mx-5 mt-5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950 sm:mx-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#16a34a]" />
                <div>
                  <div className="text-sm font-bold text-[#0b1f3a]">
                    Hospital Registered Successfully
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-emerald-900">
                    <span className="font-semibold">{regSuccessHospital.name}</span> (
                    <span className="font-mono-tabular font-semibold">
                      {regSuccessHospital.id}
                    </span>
                    {regSuccessHospital.hospitalType
                      ? ` · ${regSuccessHospital.hospitalType}`
                      : ''}
                    ) has been saved to the MediRoute database and added to Module 3 &amp; Module 2 dispatch maps.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-medium text-emerald-900">
                    <span>
                      General Beds:{' '}
                      <span className="font-mono-tabular font-bold">
                        {regSuccessHospital.availableGeneralBeds}/{regSuccessHospital.totalGeneralBeds}
                      </span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      ICU Beds:{' '}
                      <span className="font-mono-tabular font-bold">
                        {regSuccessHospital.availableIcuBeds}/{regSuccessHospital.totalIcuBeds}
                      </span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      ER Status:{' '}
                      <span className="font-bold">{regSuccessHospital.acceptanceStatus}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      ({regSuccessHospital.lat.toFixed(4)}, {regSuccessHospital.lng.toFixed(4)})
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRegSuccessHospital(null)}
                className="shrink-0 text-[11px] font-semibold text-emerald-800 hover:underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {regExpanded && (
          <form onSubmit={(e) => void handleRegisterHospital(e)} noValidate className="p-5 sm:p-6">
            {regSubmitError && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#dc2626]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{regSubmitError}</span>
              </div>
            )}

            <div className="space-y-6">
              {/* Group 1: Hospital Information */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-2 border-b border-slate-200/80 pb-2.5">
                  <HospitalIcon className="h-4 w-4 text-[#0284c7]" />
                  <h4 className="text-sm font-bold text-[#0b1f3a]">1. Hospital Information</h4>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="sm:col-span-2 lg:col-span-1">
                    <label
                      htmlFor="reg-hospital-name"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Hospital Name <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-hospital-name"
                      type="text"
                      value={regName}
                      onChange={(e) => {
                        setRegName(e.target.value);
                        clearFieldError('name');
                      }}
                      placeholder="e.g., Apollo City Trauma Center"
                      aria-invalid={Boolean(regFieldErrors.name)}
                      className={`mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.name
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.name && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-hospital-id"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Hospital Registration ID <span className="text-[#dc2626]">*</span>
                    </label>
                    <div className="relative mt-1.5">
                      <Hash className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        id="reg-hospital-id"
                        type="text"
                        value={regId}
                        onChange={(e) => {
                          setRegId(e.target.value.toUpperCase());
                          clearFieldError('registrationId');
                        }}
                        placeholder="e.g., HOSP-BLR-06"
                        aria-invalid={Boolean(regFieldErrors.registrationId || isDuplicateRegIdLive)}
                        className={`font-mono-tabular min-h-[42px] w-full rounded-lg border bg-white py-2 pr-3 pl-8 text-xs text-slate-900 uppercase placeholder:normal-case placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                          regFieldErrors.registrationId || isDuplicateRegIdLive
                            ? 'border-red-400 focus-visible:border-red-500'
                            : 'border-slate-200 focus-visible:border-[#0284c7]'
                        }`}
                      />
                    </div>
                    {regFieldErrors.registrationId ? (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.registrationId}
                      </p>
                    ) : isDuplicateRegIdLive ? (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        This Registration ID is already in use. Enter a unique ID.
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Unique identifier (letters, numbers, hyphens).
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-hospital-type"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Hospital Type <span className="text-[#dc2626]">*</span>
                    </label>
                    <select
                      id="reg-hospital-type"
                      value={regType}
                      onChange={(e) => {
                        setRegType(e.target.value as HospitalType);
                        clearFieldError('hospitalType');
                      }}
                      className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                    >
                      {HOSPITAL_TYPE_OPTIONS.map((typeOpt) => (
                        <option key={typeOpt} value={typeOpt}>
                          {typeOpt}
                        </option>
                      ))}
                    </select>
                    {regFieldErrors.hospitalType && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.hospitalType}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-contact-number"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Contact Number <span className="text-[#dc2626]">*</span>
                    </label>
                    <div className="relative mt-1.5">
                      <Phone className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        id="reg-contact-number"
                        type="tel"
                        value={regPhone}
                        onChange={(e) => {
                          setRegPhone(e.target.value);
                          clearFieldError('contactNumber');
                        }}
                        placeholder="e.g., +91 80 2222 4444"
                        aria-invalid={Boolean(regFieldErrors.contactNumber)}
                        className={`font-mono-tabular min-h-[42px] w-full rounded-lg border bg-white py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                          regFieldErrors.contactNumber
                            ? 'border-red-400 focus-visible:border-red-500'
                            : 'border-slate-200 focus-visible:border-[#0284c7]'
                        }`}
                      />
                    </div>
                    {regFieldErrors.contactNumber && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.contactNumber}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Email Address <span className="text-[#dc2626]">*</span>
                    </label>
                    <div className="relative mt-1.5">
                      <Mail className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        id="reg-email"
                        type="email"
                        value={regEmail}
                        onChange={(e) => {
                          setRegEmail(e.target.value);
                          clearFieldError('email');
                        }}
                        placeholder="e.g., admissions@hospital.org"
                        aria-invalid={Boolean(regFieldErrors.email)}
                        className={`min-h-[42px] w-full rounded-lg border bg-white py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                          regFieldErrors.email
                            ? 'border-red-400 focus-visible:border-red-500'
                            : 'border-slate-200 focus-visible:border-[#0284c7]'
                        }`}
                      />
                    </div>
                    {regFieldErrors.email && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.email}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2 lg:col-span-3">
                    <label
                      htmlFor="reg-street-address"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Complete Hospital Address <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-street-address"
                      type="text"
                      value={regAddress}
                      onChange={(e) => {
                        setRegAddress(e.target.value);
                        clearFieldError('streetAddress');
                      }}
                      placeholder="Street name, landmark, area / locality"
                      aria-invalid={Boolean(regFieldErrors.streetAddress)}
                      className={`mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.streetAddress
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.streetAddress && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.streetAddress}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-city"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      City <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-city"
                      type="text"
                      value={regCity}
                      onChange={(e) => {
                        setRegCity(e.target.value);
                        clearFieldError('city');
                      }}
                      placeholder="e.g., Bengaluru"
                      aria-invalid={Boolean(regFieldErrors.city)}
                      className={`mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.city
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.city && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.city}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-state"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      State <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-state"
                      type="text"
                      value={regStateName}
                      onChange={(e) => {
                        setRegStateName(e.target.value);
                        clearFieldError('stateName');
                      }}
                      placeholder="e.g., Karnataka"
                      aria-invalid={Boolean(regFieldErrors.stateName)}
                      className={`mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.stateName
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.stateName && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.stateName}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-pincode"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      PIN Code <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-pincode"
                      type="text"
                      value={regPinCode}
                      onChange={(e) => {
                        setRegPinCode(e.target.value);
                        clearFieldError('pinCode');
                      }}
                      placeholder="e.g., 560001"
                      aria-invalid={Boolean(regFieldErrors.pinCode)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.pinCode
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.pinCode && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.pinCode}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Group 2: Location Information */}
              <div className="rounded-xl border border-sky-200/80 bg-sky-50/35 p-4 sm:p-5">
                <div className="mb-4 flex flex-col gap-3 border-b border-sky-200/70 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-[#0284c7]" />
                    <h4 className="text-sm font-bold text-[#0b1f3a]">2. Location Information</h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDetectHospitalGps}
                      disabled={regGpsStatus === 'waiting'}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#163661] disabled:opacity-60"
                    >
                      {regGpsStatus === 'waiting' ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Detecting GPS...</span>
                        </>
                      ) : (
                        <>
                          <LocateFixed className="h-3.5 w-3.5" />
                          <span>Detect Hospital Location (GPS)</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleSwitchToManualCoords}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        coordEntryMode === 'manual'
                          ? 'border-[#0284c7] bg-white text-[#0284c7] shadow-xs'
                          : 'border-slate-200 bg-white text-slate-600 hover:text-[#0b1f3a]'
                      }`}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Enter Coordinates Manually</span>
                    </button>
                  </div>
                </div>

                {regGpsMessage && (
                  <div
                    role={regGpsStatus === 'detected' ? 'status' : 'alert'}
                    className={`mb-4 flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                      regGpsStatus === 'detected'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        : 'border-orange-200 bg-orange-50 text-orange-950'
                    }`}
                  >
                    {regGpsStatus === 'detected' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16a34a]" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ea580c]" />
                    )}
                    <div>
                      <span className="font-medium">{regGpsMessage}</span>
                      {regGpsStatus === 'detected' && regGpsAccuracy !== null && (
                        <span className="ml-2 font-mono-tabular text-[11px] text-emerald-800">
                          (Accuracy ±{regGpsAccuracy}m)
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-latitude"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Hospital Latitude <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      ref={regLatInputRef}
                      id="reg-latitude"
                      type="number"
                      step="any"
                      min={-90}
                      max={90}
                      value={regLatInput}
                      onChange={(e) => {
                        setRegLatInput(e.target.value);
                        setCoordEntryMode('manual');
                        clearFieldError('lat');
                      }}
                      placeholder="e.g., 12.971599"
                      aria-invalid={Boolean(regFieldErrors.lat)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.lat
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.lat ? (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.lat}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">Range: -90 to 90 degrees</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-longitude"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Hospital Longitude <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-longitude"
                      type="number"
                      step="any"
                      min={-180}
                      max={180}
                      value={regLngInput}
                      onChange={(e) => {
                        setRegLngInput(e.target.value);
                        setCoordEntryMode('manual');
                        clearFieldError('lng');
                      }}
                      placeholder="e.g., 77.594566"
                      aria-invalid={Boolean(regFieldErrors.lng)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.lng
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.lng ? (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.lng}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">Range: -180 to 180 degrees</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Group 3: Hospital Capacity */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-2 border-b border-slate-200/80 pb-2.5">
                  <BedDouble className="h-4 w-4 text-[#0284c7]" />
                  <h4 className="text-sm font-bold text-[#0b1f3a]">3. Hospital Capacity</h4>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label
                      htmlFor="reg-total-general"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Total General Beds <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-total-general"
                      type="number"
                      min={0}
                      step={1}
                      value={regTotalGenInput}
                      onChange={(e) => {
                        setRegTotalGenInput(e.target.value);
                        clearFieldError('totalGeneralBeds');
                        clearFieldError('availableGeneralBeds');
                      }}
                      placeholder="e.g., 120"
                      aria-invalid={Boolean(regFieldErrors.totalGeneralBeds)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.totalGeneralBeds
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.totalGeneralBeds && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.totalGeneralBeds}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-avail-general"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Available General Beds <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-avail-general"
                      type="number"
                      min={0}
                      step={1}
                      value={regAvailGenInput}
                      onChange={(e) => {
                        setRegAvailGenInput(e.target.value);
                        clearFieldError('availableGeneralBeds');
                      }}
                      placeholder="e.g., 36"
                      aria-invalid={Boolean(regFieldErrors.availableGeneralBeds)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.availableGeneralBeds
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.availableGeneralBeds && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.availableGeneralBeds}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-total-icu"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Total ICU Beds <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-total-icu"
                      type="number"
                      min={0}
                      step={1}
                      value={regTotalIcuInput}
                      onChange={(e) => {
                        setRegTotalIcuInput(e.target.value);
                        clearFieldError('totalIcuBeds');
                        clearFieldError('availableIcuBeds');
                      }}
                      placeholder="e.g., 24"
                      aria-invalid={Boolean(regFieldErrors.totalIcuBeds)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.totalIcuBeds
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.totalIcuBeds && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.totalIcuBeds}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-avail-icu"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Available ICU Beds <span className="text-[#dc2626]">*</span>
                    </label>
                    <input
                      id="reg-avail-icu"
                      type="number"
                      min={0}
                      step={1}
                      value={regAvailIcuInput}
                      onChange={(e) => {
                        setRegAvailIcuInput(e.target.value);
                        clearFieldError('availableIcuBeds');
                      }}
                      placeholder="e.g., 8"
                      aria-invalid={Boolean(regFieldErrors.availableIcuBeds)}
                      className={`font-mono-tabular mt-1.5 min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 ${
                        regFieldErrors.availableIcuBeds
                          ? 'border-red-400 focus-visible:border-red-500'
                          : 'border-slate-200 focus-visible:border-[#0284c7]'
                      }`}
                    />
                    {regFieldErrors.availableIcuBeds && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.availableIcuBeds}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-ed-status"
                      className="block text-xs font-semibold text-[#0b1f3a]"
                    >
                      Emergency Dept. Status <span className="text-[#dc2626]">*</span>
                    </label>
                    <select
                      id="reg-ed-status"
                      value={regEmergencyStatus}
                      onChange={(e) => {
                        setRegEmergencyStatus(e.target.value as EmergencyDeptStatus);
                        clearFieldError('emergencyStatus');
                      }}
                      className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                    >
                      {EMERGENCY_STATUS_OPTIONS.map((statusOpt) => (
                        <option key={statusOpt} value={statusOpt}>
                          {statusOpt}
                        </option>
                      ))}
                    </select>
                    {regFieldErrors.emergencyStatus && (
                      <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                        {regFieldErrors.emergencyStatus}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* 4. Medical Specialists & Emergency Capabilities */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <Stethoscope className="h-3.5 w-3.5 text-[#0284c7]" />
                    4. Medical Specialists &amp; Clinical Capabilities
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Used for specialty-aware hospital matching
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                      Available Specialists
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {ALL_MEDICAL_SPECIALTIES.map((spec) => {
                        const checked = regSpecialists.includes(spec);
                        const stateVal = regSpecialistStatus[spec] ?? (checked ? 'Available' : 'Unavailable');
                        return (
                          <div
                            key={spec}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]"
                          >
                            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#0b1f3a]">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setRegSpecialists((prev) => Array.from(new Set([...prev, spec])));
                                    setRegSpecialistStatus((prev) => ({
                                      ...prev,
                                      [spec]: prev[spec] === 'On Call' ? 'On Call' : 'Available',
                                    }));
                                  } else {
                                    setRegSpecialists((prev) => prev.filter((s) => s !== spec));
                                    setRegSpecialistStatus((prev) => ({ ...prev, [spec]: 'Unavailable' }));
                                  }
                                }}
                                className="accent-[#0284c7]"
                              />
                              <span>{spec}</span>
                            </label>
                            {checked && (
                              <select
                                value={stateVal === 'Unavailable' ? 'Available' : stateVal}
                                onChange={(e) =>
                                  setRegSpecialistStatus((prev) => ({
                                    ...prev,
                                    [spec]: e.target.value as SpecialistAvailabilityState,
                                  }))
                                }
                                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0b1f3a]"
                              >
                                <option value="Available">Available</option>
                                <option value="On Call">On Call</option>
                              </select>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                      Hospital Clinical Facilities
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {CAPABILITY_FLAG_FIELDS.map((field) => (
                        <label
                          key={field.key}
                          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(regCapabilityFlags[field.key])}
                            onChange={(e) =>
                              setRegCapabilityFlags((prev) => ({
                                ...prev,
                                [field.key]: e.target.checked,
                              }))
                            }
                            className="accent-[#0284c7]"
                          />
                          <span className="truncate">{field.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[11px] text-slate-500">
                Required fields marked with <span className="text-[#dc2626]">*</span>. Available beds cannot exceed total capacity.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    resetRegistrationForm();
                    setRegSubmitError(null);
                  }}
                  disabled={registering}
                  className="min-h-[42px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  Clear Form
                </button>
                <button
                  type="submit"
                  disabled={registering}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#0b1f3a] px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#163661] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {registering ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Registering Hospital...</span>
                    </>
                  ) : (
                    <>
                      <PlusCircle className="h-4 w-4" />
                      <span>Register Hospital</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Dedicated Hospital Staff Bed Management Panel */}
      <section
        id="hospital-staff-management-panel"
        ref={staffPanelRef}
        aria-label="Hospital Staff Bed Management Panel"
        className="rounded-xl border border-slate-200 bg-white shadow-xs"
      >
        <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284c7]">
              <UserCheck className="h-4 w-4 text-[#0b1f3a]" />
              <span>Hospital Staff Capacity Console</span>
            </div>
            <h3 className="mt-0.5 text-base font-bold text-[#0b1f3a] sm:text-lg">
              Hospital Staff Bed Availability Management
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Update total and available General/ICU beds, adjust emergency department status, and audit timestamped change history.
            </p>
          </div>

          <div
            role="group"
            aria-label="Staff authorization mode"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              onClick={() => {
                setStaffAccessMode('staff');
                setStaffError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                staffAccessMode === 'staff'
                  ? 'border-[#0b1f3a] bg-[#0b1f3a] text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Unlock className="h-3.5 w-3.5" />
              <span>Staff Update Mode (Demo)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStaffAccessMode('readonly');
                setStaffError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                staffAccessMode === 'readonly'
                  ? 'border-[#0b1f3a] bg-[#0b1f3a] text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Read-Only View</span>
            </button>
          </div>
        </div>

        {/* Honest Authorization Scope Notice */}
        <div className="border-b border-slate-100 bg-sky-50/50 px-5 py-2.5 text-xs text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 text-[#0284c7]" />
              {staffAccessMode === 'staff' ? (
                <span>
                  <strong>Prototype Staff Session (Unauthenticated):</strong> MediRoute does not currently implement user login accounts; updates entered here persist directly to the backend SQLite database with a recorded operator label.
                </span>
              ) : (
                <span>
                  <strong>Read-Only View Active:</strong> Bed and emergency department updates are locked to prevent accidental edits.
                </span>
              )}
            </span>
          </div>
        </div>

        {selectedStaffHospital ? (
          <div className="grid grid-cols-1 gap-6 p-5 xl:grid-cols-12">
            {/* Left 7 columns: Hospital Info + Bed & ED Update Form */}
            <form onSubmit={handleStaffSave} className="space-y-5 xl:col-span-7">
              {staffError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#dc2626]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{staffError}</span>
                </div>
              )}

              {staffSuccess && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-950"
                >
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16a34a]" />
                    <span>{staffSuccess}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStaffSuccess(null)}
                    className="shrink-0 text-[11px] font-semibold text-emerald-800 hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* 1. Hospital Information */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <Building2 className="h-3.5 w-3.5 text-[#0284c7]" />
                    1. Hospital Information
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      selectedStaffHospital.isDemo !== false
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-sky-200 bg-sky-50 text-[#0284c7]'
                    }`}
                  >
                    {selectedStaffHospital.isDemo !== false ? 'Demo Data' : 'Facility Registered'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="staff-hospital-select"
                      className="block text-[11px] font-semibold text-slate-600"
                    >
                      Select Registered Hospital
                    </label>
                    <select
                      id="staff-hospital-select"
                      value={selectedStaffHospital.id}
                      onChange={(e) => handleSelectStaffHospital(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0b1f3a] focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                    >
                      {state.hospitals.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.name} ({h.id}){h.isDemo !== false ? ' · Demo' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="staff-operator-id"
                      className="block text-[11px] font-semibold text-slate-600"
                    >
                      Staff / Desk Identifier
                    </label>
                    <input
                      id="staff-operator-id"
                      type="text"
                      maxLength={60}
                      disabled={staffAccessMode !== 'staff'}
                      value={staffIdentifier}
                      onChange={(e) => setStaffIdentifier(e.target.value)}
                      placeholder="e.g., ER Bed Coordinator"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-200/80 pt-3 text-xs sm:grid-cols-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500">Hospital Name</div>
                    <div className="truncate font-semibold text-[#0b1f3a]">
                      {selectedStaffHospital.name}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Hospital ID</div>
                    <div className="font-mono-tabular font-semibold text-[#0b1f3a]">
                      {selectedStaffHospital.id}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500">Address</div>
                    <div className="truncate text-slate-700" title={selectedStaffHospital.address}>
                      {selectedStaffHospital.address}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Bed Availability Update */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <BedDouble className="h-3.5 w-3.5 text-[#0284c7]" />
                    2. Bed Availability Update
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Occupied = Total − Available (auto-calculated)
                  </span>
                </div>

                {(() => {
                  const previewTotGen = Number(staffTotalGenInput);
                  const previewAvailGen = Number(staffAvailGenInput);
                  const previewTotIcu = Number(staffTotalIcuInput);
                  const previewAvailIcu = Number(staffAvailIcuInput);

                  const validGenPreview =
                    Number.isFinite(previewTotGen) &&
                    Number.isFinite(previewAvailGen) &&
                    previewTotGen >= 0 &&
                    previewAvailGen >= 0 &&
                    previewAvailGen <= previewTotGen;
                  const validIcuPreview =
                    Number.isFinite(previewTotIcu) &&
                    Number.isFinite(previewAvailIcu) &&
                    previewTotIcu >= 0 &&
                    previewAvailIcu >= 0 &&
                    previewAvailIcu <= previewTotIcu;

                  const previewOccGen = validGenPreview ? previewTotGen - previewAvailGen : null;
                  const previewOccIcu = validIcuPreview ? previewTotIcu - previewAvailIcu : null;
                  const genOccPct =
                    validGenPreview && previewTotGen > 0
                      ? Math.round(((previewOccGen ?? 0) / previewTotGen) * 100)
                      : null;
                  const icuOccPct =
                    validIcuPreview && previewTotIcu > 0
                      ? Math.round(((previewOccIcu ?? 0) / previewTotIcu) * 100)
                      : null;

                  return (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {/* General Bed Inputs */}
                      <div className="rounded-lg border border-sky-200/80 bg-sky-50/40 p-3.5">
                        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#0b1f3a]">
                          <span className="inline-flex items-center gap-1.5">
                            <Stethoscope className="h-3.5 w-3.5 text-[#0284c7]" />
                            General Ward Beds
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[#0284c7]">
                            {previewOccGen !== null
                              ? `${previewOccGen} Occupied (${genOccPct ?? 0}%)`
                              : 'Invalid range'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor="staff-total-gen"
                              className="block text-[11px] font-semibold text-slate-600"
                            >
                              Total General Beds
                            </label>
                            <input
                              id="staff-total-gen"
                              type="number"
                              min={0}
                              step={1}
                              disabled={staffAccessMode !== 'staff'}
                              value={staffTotalGenInput}
                              onChange={(e) => setStaffTotalGenInput(e.target.value)}
                              className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 disabled:bg-slate-100"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="staff-avail-gen"
                              className="block text-[11px] font-semibold text-slate-600"
                            >
                              Available General Beds
                            </label>
                            <input
                              id="staff-avail-gen"
                              type="number"
                              min={0}
                              step={1}
                              disabled={staffAccessMode !== 'staff'}
                              value={staffAvailGenInput}
                              onChange={(e) => setStaffAvailGenInput(e.target.value)}
                              className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 disabled:bg-slate-100"
                            />
                          </div>
                        </div>
                      </div>

                      {/* ICU Bed Inputs */}
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#0b1f3a]">
                          <span className="inline-flex items-center gap-1.5">
                            <HeartPulse className="h-3.5 w-3.5 text-[#dc2626]" />
                            ICU Beds
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-700">
                            {previewOccIcu !== null
                              ? `${previewOccIcu} Occupied (${icuOccPct ?? 0}%)`
                              : 'Invalid range'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor="staff-total-icu"
                              className="block text-[11px] font-semibold text-slate-600"
                            >
                              Total ICU Beds
                            </label>
                            <input
                              id="staff-total-icu"
                              type="number"
                              min={0}
                              step={1}
                              disabled={staffAccessMode !== 'staff'}
                              value={staffTotalIcuInput}
                              onChange={(e) => setStaffTotalIcuInput(e.target.value)}
                              className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 disabled:bg-slate-100"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="staff-avail-icu"
                              className="block text-[11px] font-semibold text-slate-600"
                            >
                              Available ICU Beds
                            </label>
                            <input
                              id="staff-avail-icu"
                              type="number"
                              min={0}
                              step={1}
                              disabled={staffAccessMode !== 'staff'}
                              value={staffAvailIcuInput}
                              onChange={(e) => setStaffAvailIcuInput(e.target.value)}
                              className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 disabled:bg-slate-100"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* 3. Emergency Department Update */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <Siren className="h-3.5 w-3.5 text-[#dc2626]" />
                    3. Emergency Department Update
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Sets ER intake status for dispatch &amp; AI routing
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {EMERGENCY_STATUS_OPTIONS.map((opt) => {
                    const active = staffEmergencyStatus === opt;
                    const activeClasses =
                      opt === 'Available'
                        ? 'border-[#16a34a] bg-emerald-50 text-[#16a34a]'
                        : opt === 'Busy'
                          ? 'border-[#f97316] bg-orange-50 text-[#ea580c]'
                          : 'border-[#dc2626] bg-red-50 text-[#dc2626]';
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={staffAccessMode !== 'staff'}
                        onClick={() => setStaffEmergencyStatus(opt)}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                          active
                            ? activeClasses
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            opt === 'Available'
                              ? 'bg-[#16a34a]'
                              : opt === 'Busy'
                                ? 'bg-[#f97316]'
                                : 'bg-[#dc2626]'
                          }`}
                        />
                        <span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3B. Specialists & Clinical Facility Flags */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <Stethoscope className="h-3.5 w-3.5 text-[#0284c7]" />
                    3B. Specialists On Duty &amp; Clinical Facility Capabilities
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Controls specialty matching in Module 4
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Specialist Availability Matrix
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {ALL_MEDICAL_SPECIALTIES.map((spec) => {
                        const status =
                          staffSpecialistStatus[spec] ??
                          (staffSpecialists.includes(spec) ? 'Available' : 'Unavailable');
                        return (
                          <div
                            key={spec}
                            className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="truncate font-medium text-[#0b1f3a]">{spec}</span>
                            <select
                              disabled={staffAccessMode !== 'staff'}
                              value={status}
                              onChange={(e) => {
                                const nextStatus = e.target.value as SpecialistAvailabilityState;
                                setStaffSpecialistStatus((prev) => ({
                                  ...prev,
                                  [spec]: nextStatus,
                                }));
                                setStaffSpecialists((prev) =>
                                  nextStatus === 'Unavailable'
                                    ? prev.filter((item) => item !== spec)
                                    : Array.from(new Set([...prev, spec]))
                                );
                              }}
                              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#0b1f3a] disabled:bg-slate-100"
                            >
                              <option value="Available">Available</option>
                              <option value="On Call">On Call</option>
                              <option value="Unavailable">Unavailable</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      Verified Facility Capabilities
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {CAPABILITY_FLAG_FIELDS.map((field) => (
                        <label
                          key={field.key}
                          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
                        >
                          <input
                            type="checkbox"
                            disabled={staffAccessMode !== 'staff'}
                            checked={Boolean(staffCapabilityFlags[field.key])}
                            onChange={(e) =>
                              setStaffCapabilityFlags((prev) => ({
                                ...prev,
                                [field.key]: e.target.checked,
                              }))
                            }
                            className="accent-[#0284c7]"
                          />
                          <span className="truncate">{field.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. Update Controls */}
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    4. Last Updated Time (Backend Timestamp)
                  </div>
                  <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-[#0b1f3a]">
                    <Calendar className="h-3.5 w-3.5 text-[#0284c7]" />
                    <span>{formatReadableTimestamp(selectedStaffHospital.lastUpdated)}</span>
                    <span className="text-slate-500">
                      ({formatRelativeAge(selectedStaffHospital.lastUpdated)})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStaffReset}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset Changes</span>
                  </button>
                  <button
                    type="submit"
                    disabled={staffSaving || staffAccessMode !== 'staff'}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#163661] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {staffSaving ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Save Availability</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>

            {/* Right 5 columns: 5. Update History */}
            <div className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/40 p-4 xl:col-span-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                    <History className="h-3.5 w-3.5 text-[#0284c7]" />
                    <span>5. Update History</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Recorded availability changes persisted in database
                  </p>
                </div>

                <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setHistoryScope('selected')}
                    className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                      historyScope === 'selected'
                        ? 'bg-[#0b1f3a] text-white'
                        : 'text-slate-600 hover:text-[#0b1f3a]'
                    }`}
                  >
                    This Hospital
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryScope('all')}
                    className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                      historyScope === 'all'
                        ? 'bg-[#0b1f3a] text-white'
                        : 'text-slate-600 hover:text-[#0b1f3a]'
                    }`}
                  >
                    All Hospitals
                  </button>
                </div>
              </div>

              {visibleHistory.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white px-4 py-8 text-center">
                  <History className="h-6 w-6 text-slate-400" />
                  <div className="mt-2 text-xs font-semibold text-[#0b1f3a]">
                    No update history recorded yet
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Save an availability change on the left to log previous and updated bed counts here.
                  </p>
                </div>
              ) : (
                <div className="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
                  {visibleHistory.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-bold text-[#0b1f3a]">
                            {entry.hospitalName}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Staff: <span className="font-semibold text-slate-700">{entry.staffIdentifier}</span>
                          </div>
                        </div>
                        <span className="font-mono-tabular shrink-0 text-[11px] text-slate-500">
                          {formatReadableTimestamp(entry.updatedAt)}
                        </span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-[11px]">
                        <div className="rounded-md bg-slate-50 p-2">
                          <div className="font-semibold text-slate-500">Previous</div>
                          <div className="font-mono-tabular mt-0.5 text-slate-700">
                            Gen {entry.prevAvailableGeneral}/{entry.prevTotalGeneral} · ICU{' '}
                            {entry.prevAvailableIcu}/{entry.prevTotalIcu}
                          </div>
                          <div className="text-slate-500">
                            ED: {acceptanceToEmergencyStatus(entry.prevAcceptanceStatus)}
                          </div>
                        </div>

                        <div className="rounded-md bg-sky-50/70 p-2">
                          <div className="font-semibold text-[#0284c7]">New Availability</div>
                          <div className="font-mono-tabular mt-0.5 font-semibold text-[#0b1f3a]">
                            Gen {entry.newAvailableGeneral}/{entry.newTotalGeneral} · ICU{' '}
                            {entry.newAvailableIcu}/{entry.newTotalIcu}
                          </div>
                          <div className="font-medium text-[#0b1f3a]">
                            ED: {acceptanceToEmergencyStatus(entry.newAcceptanceStatus)}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 text-center text-xs text-slate-500">
            No registered hospitals available in the system. Register a hospital above to begin managing capacity.
          </div>
        )}
      </section>

      {/* Directory Search, Filter & Sort Toolbar */}
      <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="group"
            aria-label="Filter hospitals by availability"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { key: 'all', label: `All Hospitals (${state.hospitals.length})` },
                {
                  key: 'avail_general',
                  label: `Available General Beds (${metrics.withAvailGeneral})`,
                },
                { key: 'avail_icu', label: `Available ICU Beds (${metrics.withAvailIcu})` },
                {
                  key: 'ed_available',
                  label: `Emergency Dept. Available (${metrics.erAccepting})`,
                },
                { key: 'limited', label: `Limited Availability (${metrics.limitedCount})` },
                { key: 'no_beds', label: `No Available Beds (${metrics.noBedsCount})` },
              ] as const
            ).map((item) => {
              const active = filterMode === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setFilterMode(item.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#0b1f3a] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-[#0b1f3a]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search hospital name, city, type..."
                aria-label="Search hospitals by name, city, or type"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:border-[#0284c7] focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <select
                aria-label="Sort hospitals"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as HospitalSortMode)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0b1f3a] focus-visible:border-[#0284c7] focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 sm:w-auto"
              >
                <option value="most_general">Sort: Most available general beds</option>
                <option value="most_icu">Sort: Most available ICU beds</option>
                <option value="recently_updated">Sort: Recently updated hospitals</option>
              </select>
            </div>
          </div>
        </div>

        {/* Status Indicator Color Key (never color-only: icon + dot + explicit text) */}
        <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
          <span className="font-semibold text-[#0b1f3a]">Status Key:</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#16a34a]">
            <span className="h-2 w-2 rounded-full bg-[#16a34a]" />
            Good Availability
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#ea580c]">
            <span className="h-2 w-2 rounded-full bg-[#f97316]" />
            Limited Availability
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#dc2626]">
            <span className="h-2 w-2 rounded-full bg-[#dc2626]" />
            No Available Beds
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
            <span className="h-2 w-2 rounded-full bg-slate-400" />
            Information Unavailable
          </span>
        </div>
      </section>

      {/* Hospital Cards Grid */}
      {filteredHospitals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center shadow-xs">
          <ShieldAlert className="mx-auto h-7 w-7 text-slate-400" />
          <div className="mt-2 text-sm font-semibold text-[#0b1f3a]">
            No matching hospitals found
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Adjust your availability filter or search terms to view registered hospitals.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilterMode('all');
              setSearchQuery('');
            }}
            className="mt-4 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163661]"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {filteredHospitals.map((h) => {
            const ageMins = minutesSince(h.lastUpdated);
            const isStale = ageMins >= state.staleThresholdMinutes;

            // Required formula: Occupied Beds = Total Beds - Available Beds
            const hasValidGen =
              Number.isFinite(h.totalGeneralBeds) &&
              Number.isFinite(h.availableGeneralBeds) &&
              h.totalGeneralBeds > 0 &&
              h.availableGeneralBeds >= 0 &&
              h.availableGeneralBeds <= h.totalGeneralBeds;
            const hasValidIcu =
              Number.isFinite(h.totalIcuBeds) &&
              Number.isFinite(h.availableIcuBeds) &&
              h.totalIcuBeds > 0 &&
              h.availableIcuBeds >= 0 &&
              h.availableIcuBeds <= h.totalIcuBeds;

            const occupiedGen = hasValidGen
              ? Math.max(0, h.totalGeneralBeds - h.availableGeneralBeds)
              : null;
            const occupiedIcu = hasValidIcu
              ? Math.max(0, h.totalIcuBeds - h.availableIcuBeds)
              : null;

            const genOccupancyPct =
              hasValidGen && occupiedGen !== null
                ? Math.round((occupiedGen / h.totalGeneralBeds) * 100)
                : null;
            const icuOccupancyPct =
              hasValidIcu && occupiedIcu !== null
                ? Math.round((occupiedIcu / h.totalIcuBeds) * 100)
                : null;

            const genStatus = getSingleBedTypeStatus(h.availableGeneralBeds, h.totalGeneralBeds);
            const icuStatus = getSingleBedTypeStatus(h.availableIcuBeds, h.totalIcuBeds);
            const edInfo = getEdOperationalStatus(h.acceptanceStatus);
            const healthInfo = getHospitalAvailabilityHealth(h);
            const isEditing = editingId === h.id;

            return (
              <article
                key={h.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition-colors hover:border-slate-300"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono-tabular font-bold text-[#0b1f3a]">
                          <Building2 className="h-3.5 w-3.5 text-[#0284c7]" />
                          {h.id}
                        </span>
                        {h.hospitalType && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-700">{h.hospitalType}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            h.isDemo !== false ? 'text-amber-800' : 'text-[#0284c7]'
                          }`}
                        >
                          {h.isDemo !== false ? 'Demo Data' : 'Facility Registered'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`inline-flex items-center gap-1 font-semibold ${healthInfo.textClass}`}>
                          {healthInfo.health === 'available' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : healthInfo.health === 'limited' ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : healthInfo.health === 'full' ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <Info className="h-3.5 w-3.5" />
                          )}
                          {healthInfo.label}
                        </span>
                      </div>
                      <h3 className="mt-1 truncate text-base font-bold text-[#0b1f3a]">{h.name}</h3>
                      <p className="mt-0.5 text-xs text-slate-500">{h.address}</p>
                      {(h.contactNumber || h.email) && (
                        <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500">
                          {h.contactNumber && (
                            <span className="inline-flex items-center gap-1 font-mono-tabular">
                              <Phone className="h-3 w-3 text-[#0284c7]" />
                              {h.contactNumber}
                            </span>
                          )}
                          {h.contactNumber && h.email && <span aria-hidden="true">·</span>}
                          {h.email && (
                            <span className="inline-flex items-center gap-1">
                              <Mail className="h-3 w-3 text-[#0284c7]" />
                              {h.email}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => setDetailHospitalId(h.id)}
                        className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-[#0b1f3a] transition-colors hover:border-[#0284c7] hover:bg-sky-50 hover:text-[#0284c7] whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Hospital Details</span>
                      </button>
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => openEditor(h)}
                          className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0b1f3a] transition-colors hover:border-[#0284c7] hover:bg-sky-50/50 hover:text-[#0284c7] whitespace-nowrap"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Update Beds</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Stale Telemetry Warning */}
                  {isStale && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-950">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#ea580c]" />
                      <span>
                        Stale Availability Data: Last updated {formatReadableTimestamp(h.lastUpdated)} ({formatRelativeAge(h.lastUpdated)}). Verify with hospital desk before dispatch.
                      </span>
                    </div>
                  )}

                  {/* Bed Breakdown Grid: General Beds & ICU Beds */}
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {/* General Beds Panel */}
                    <div className="rounded-xl border border-sky-200/80 bg-sky-50/45 p-3.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0b1f3a]">
                          <BedDouble className="h-3.5 w-3.5 text-[#0284c7]" />
                          General Beds
                        </span>
                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${genStatus.textClass}`}>
                          <span className={`h-2 w-2 rounded-full ${genStatus.dotClass}`} />
                          {genStatus.label}
                        </span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-3 gap-2 text-center text-xs">
                        <div>
                          <div className="font-mono-tabular text-base font-bold text-[#0b1f3a]">
                            {hasValidGen ? h.totalGeneralBeds : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Total</div>
                        </div>
                        <div>
                          <div className={`font-mono-tabular text-base font-bold ${genStatus.textClass}`}>
                            {hasValidGen ? h.availableGeneralBeds : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Available</div>
                        </div>
                        <div>
                          <div className="font-mono-tabular text-base font-bold text-[#0284c7]">
                            {occupiedGen !== null ? occupiedGen : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Occupied</div>
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-600">
                          <span>General Bed Occupancy</span>
                          <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                            {genOccupancyPct !== null ? `${genOccupancyPct}% occupied` : 'Unavailable'}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-sky-100">
                          <div
                            style={{ width: `${genOccupancyPct ?? 0}%` }}
                            className={`h-full transition-all ${genStatus.barClass}`}
                          />
                        </div>
                        {h.reservedGeneralBeds > 0 && (
                          <div className="mt-1 text-[10px] text-slate-500">
                            Includes {h.reservedGeneralBeds} incoming EMS reserved
                          </div>
                        )}
                      </div>
                    </div>

                    {/* ICU Beds Panel */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0b1f3a]">
                          <HeartPulse className="h-3.5 w-3.5 text-[#dc2626]" />
                          ICU Beds
                        </span>
                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${icuStatus.textClass}`}>
                          <span className={`h-2 w-2 rounded-full ${icuStatus.dotClass}`} />
                          {icuStatus.label}
                        </span>
                      </div>

                      <div className="mt-2.5 grid grid-cols-3 gap-2 text-center text-xs">
                        <div>
                          <div className="font-mono-tabular text-base font-bold text-[#0b1f3a]">
                            {hasValidIcu ? h.totalIcuBeds : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Total</div>
                        </div>
                        <div>
                          <div className={`font-mono-tabular text-base font-bold ${icuStatus.textClass}`}>
                            {hasValidIcu ? h.availableIcuBeds : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Available</div>
                        </div>
                        <div>
                          <div className="font-mono-tabular text-base font-bold text-slate-700">
                            {occupiedIcu !== null ? occupiedIcu : '—'}
                          </div>
                          <div className="text-[11px] text-slate-600">Occupied</div>
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-600">
                          <span>ICU Bed Occupancy</span>
                          <span className="font-mono-tabular font-semibold text-[#0b1f3a]">
                            {icuOccupancyPct !== null ? `${icuOccupancyPct}% occupied` : 'Unavailable'}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            style={{ width: `${icuOccupancyPct ?? 0}%` }}
                            className={`h-full transition-all ${icuStatus.barClass}`}
                          />
                        </div>
                        {h.reservedIcuBeds > 0 && (
                          <div className="mt-1 text-[10px] text-slate-500">
                            Includes {h.reservedIcuBeds} incoming EMS reserved
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Emergency Department Status Row */}
                  <div className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs ${edInfo.surfaceClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0b1f3a]">
                        <Siren className="h-3.5 w-3.5 text-[#dc2626]" />
                        Emergency Department:
                      </span>
                      <span className={`inline-flex items-center gap-1.5 font-bold ${edInfo.textClass}`}>
                        <span className={`h-2 w-2 rounded-full ${edInfo.dotClass}`} />
                        {edInfo.indicatorLabel} ({h.acceptanceStatus})
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      Operational status: {edInfo.operationalSummary} · {h.receivingCapability}
                    </p>
                  </div>
                </div>

                {/* Readable Timestamp & Quick Staff Console Link */}
                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[#0b1f3a]">Specialists: </span>
                    {deriveHospitalSpecialists(h).map((spec) => {
                      const st = h.specialistAvailabilityStatus?.[spec] ?? 'Available';
                      return (
                        <span
                          key={spec}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            st === 'Available'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : st === 'On Call'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-slate-200 bg-slate-100 text-slate-500'
                          }`}
                        >
                          {spec}: {st}
                        </span>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-[#0b1f3a]">Capabilities: </span>
                      {h.facilities.join(' · ')}
                    </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`font-mono-tabular inline-flex shrink-0 items-center gap-1 text-[11px] ${
                        isStale ? 'font-semibold text-[#ea580c]' : 'text-slate-600'
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      {formatReadableTimestamp(h.lastUpdated)} ({formatRelativeAge(h.lastUpdated)})
                    </span>
                    <button
                      type="button"
                      onClick={() => openStaffPanelForHospital(h)}
                      className="text-[11px] font-semibold text-[#0284c7] hover:underline"
                    >
                      Staff Panel
                    </button>
                  </div>
                  </div>
                </div>

                {/* Inline Quick Bed Editor */}
                {isEditing && (
                  <div className="mt-4 border-t border-slate-200 pt-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1f3a]">
                        <UserCheck className="h-3.5 w-3.5 text-[#0284c7]" />
                        Quick Bed Availability Update
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {h.id}
                      </span>
                    </div>

                    {errorMsg && (
                      <div
                        role="alert"
                        className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#dc2626]"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Avail. General
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={h.totalGeneralBeds}
                          value={availGen}
                          onChange={(e) => setAvailGen(Number(e.target.value))}
                          className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Res. General
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={h.totalGeneralBeds}
                          value={resGen}
                          onChange={(e) => setResGen(Number(e.target.value))}
                          className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Avail. ICU
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={h.totalIcuBeds}
                          value={availIcu}
                          onChange={(e) => setAvailIcu(Number(e.target.value))}
                          className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">Res. ICU</label>
                        <input
                          type="number"
                          min={0}
                          max={h.totalIcuBeds}
                          value={resIcu}
                          onChange={(e) => setResIcu(Number(e.target.value))}
                          className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        />
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Emergency Dept. Acceptance
                        </label>
                        <select
                          value={acceptanceStatus}
                          onChange={(e) =>
                            setAcceptanceStatus(e.target.value as AcceptanceStatus)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        >
                          <option value="Accepting">Accepting (Available)</option>
                          <option value="Conditional">Conditional (Busy)</option>
                          <option value="Diverting">Diverting (Unavailable)</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Receiving Capability
                        </label>
                        <select
                          value={receivingCap}
                          onChange={(e) =>
                            setReceivingCap(e.target.value as ReceivingCapability)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus-visible:border-[#0284c7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20"
                        >
                          <option value="Full Trauma & ALS">Full Trauma & ALS</option>
                          <option value="Cardiac & Stroke Priority">Cardiac & Stroke Priority</option>
                          <option value="Standard ER & BLS">Standard ER & BLS</option>
                          <option value="Limited Diversion">Limited Diversion</option>
                        </select>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setErrorMsg(null);
                        }}
                        className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSave(h)}
                        disabled={saving || staffAccessMode !== 'staff'}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#16a34a] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] disabled:opacity-60"
                      >
                        {saving ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Saving...</span>
                          </>
                        ) : (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Save &amp; Record History</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Hospital Details Modal */}
      {detailHospital && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hospital-detail-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setDetailHospitalId(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-6 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono-tabular font-bold text-[#0b1f3a]">
                    {detailHospital.id}
                  </span>
                  {detailHospital.hospitalType && (
                    <>
                      <span>·</span>
                      <span className="font-semibold text-slate-700">
                        {detailHospital.hospitalType}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span
                    className={`font-semibold ${
                      detailHospital.isDemo !== false ? 'text-amber-800' : 'text-[#0284c7]'
                    }`}
                  >
                    {detailHospital.isDemo !== false ? 'Demo Data' : 'Facility Registered'}
                  </span>
                </div>
                <h3
                  id="hospital-detail-modal-title"
                  className="mt-1 text-lg font-bold text-[#0b1f3a]"
                >
                  {detailHospital.name}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">{detailHospital.address}</p>
              </div>
              <button
                type="button"
                aria-label="Close hospital details"
                onClick={() => setDetailHospitalId(null)}
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#0b1f3a]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 p-6 text-xs">
              {/* Contact & Location Summary */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">Contact Phone</div>
                  <div className="font-mono-tabular mt-0.5 font-semibold text-[#0b1f3a]">
                    {detailHospital.contactNumber || 'Not provided'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">Contact Email</div>
                  <div className="mt-0.5 font-semibold text-[#0b1f3a]">
                    {detailHospital.email || 'Not provided'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">Coordinates</div>
                  <div className="font-mono-tabular mt-0.5 font-semibold text-[#0284c7]">
                    Lat {detailHospital.lat.toFixed(5)} · Lng {detailHospital.lng.toFixed(5)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">Last Updated</div>
                  <div className="font-mono-tabular mt-0.5 font-semibold text-[#0b1f3a]">
                    {formatReadableTimestamp(detailHospital.lastUpdated)} (
                    {formatRelativeAge(detailHospital.lastUpdated)})
                  </div>
                </div>
              </div>

              {/* Bed Capacity Breakdown */}
              {(() => {
                const occGen = Math.max(
                  0,
                  detailHospital.totalGeneralBeds - detailHospital.availableGeneralBeds
                );
                const occIcu = Math.max(
                  0,
                  detailHospital.totalIcuBeds - detailHospital.availableIcuBeds
                );
                const genPct =
                  detailHospital.totalGeneralBeds > 0
                    ? Math.round((occGen / detailHospital.totalGeneralBeds) * 100)
                    : 0;
                const icuPct =
                  detailHospital.totalIcuBeds > 0
                    ? Math.round((occIcu / detailHospital.totalIcuBeds) * 100)
                    : 0;
                const genStatus = getSingleBedTypeStatus(
                  detailHospital.availableGeneralBeds,
                  detailHospital.totalGeneralBeds
                );
                const icuStatus = getSingleBedTypeStatus(
                  detailHospital.availableIcuBeds,
                  detailHospital.totalIcuBeds
                );
                const edInfo = getEdOperationalStatus(detailHospital.acceptanceStatus);

                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#0b1f3a]">General Ward Beds</span>
                          <span className={`font-semibold ${genStatus.textClass}`}>
                            {genStatus.label}
                          </span>
                        </div>
                        <div className="mt-2 font-mono-tabular text-slate-700">
                          Total: <strong>{detailHospital.totalGeneralBeds}</strong> · Available:{' '}
                          <strong className={genStatus.textClass}>
                            {detailHospital.availableGeneralBeds}
                          </strong>{' '}
                          · Occupied: <strong>{occGen}</strong> ({genPct}%)
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-sky-100">
                          <div style={{ width: `${genPct}%` }} className={`h-full ${genStatus.barClass}`} />
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#0b1f3a]">ICU Beds</span>
                          <span className={`font-semibold ${icuStatus.textClass}`}>
                            {icuStatus.label}
                          </span>
                        </div>
                        <div className="mt-2 font-mono-tabular text-slate-700">
                          Total: <strong>{detailHospital.totalIcuBeds}</strong> · Available:{' '}
                          <strong className={icuStatus.textClass}>
                            {detailHospital.availableIcuBeds}
                          </strong>{' '}
                          · Occupied: <strong>{occIcu}</strong> ({icuPct}%)
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                          <div style={{ width: `${icuPct}%` }} className={`h-full ${icuStatus.barClass}`} />
                        </div>
                      </div>
                    </div>

                    <div className={`rounded-xl border p-4 ${edInfo.surfaceClass}`}>
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#0b1f3a]">
                          Emergency Department Status
                        </span>
                        <span className={`font-bold ${edInfo.textClass}`}>
                          {edInfo.indicatorLabel} ({detailHospital.acceptanceStatus})
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">
                        {edInfo.operationalSummary} · Capabilities: {detailHospital.facilities.join(', ')}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {deriveHospitalSpecialists(detailHospital).map((spec) => {
                          const st =
                            detailHospital.specialistAvailabilityStatus?.[spec] ?? 'Available';
                          return (
                            <span
                              key={spec}
                              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#0b1f3a]"
                            >
                              {spec} ({st})
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Recent Bed History for this Hospital */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#0b1f3a]">
                    <History className="h-3.5 w-3.5 text-[#0284c7]" />
                    Recent Availability Changes
                  </span>
                </div>
                {(() => {
                  const entries = (state.hospitalBedHistory ?? []).filter(
                    (e) => e.hospitalId === detailHospital.id
                  );
                  if (entries.length === 0) {
                    return (
                      <p className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-center text-slate-500">
                        No recorded bed updates yet for this hospital.
                      </p>
                    );
                  }
                  return (
                    <div className="max-h-48 space-y-2 overflow-y-auto">
                      {entries.slice(0, 6).map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]"
                        >
                          <div>
                            <span className="font-semibold text-[#0b1f3a]">
                              {entry.staffIdentifier}
                            </span>
                            <span className="text-slate-500">
                              {' '}
                              · Gen {entry.prevAvailableGeneral}→{entry.newAvailableGeneral} · ICU{' '}
                              {entry.prevAvailableIcu}→{entry.newAvailableIcu} · ED{' '}
                              {acceptanceToEmergencyStatus(entry.newAcceptanceStatus)}
                            </span>
                          </div>
                          <span className="font-mono-tabular text-slate-500">
                            {formatReadableTimestamp(entry.updatedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
              <button
                type="button"
                onClick={() => {
                  const target = detailHospital;
                  setDetailHospitalId(null);
                  openStaffPanelForHospital(target);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163661]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Manage in Staff Panel</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailHospitalId(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

