import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Ambulance as AmbulanceIcon,
  ArrowRight,
  Baby,
  BedDouble,
  Building,
  Calendar,
  CarFront,
  Check,
  CheckCircle2,
  Compass,
  Crosshair,
  Flame,
  HeartPulse,
  Loader2,
  LocateFixed,
  MapPin,
  MapPinned,
  Move,
  Navigation,
  Phone,
  PhoneCall,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Stethoscope,
  User,
  UserCheck,
  UserRound,
  Users,
  Wind,
  X,
} from 'lucide-react';
import {
  getStageLabel,
  inferRequirements,
  type AppStateSnapshot,
  type EmergencyRequest,
  type EmergencyType,
  type HospitalRecommendation,
  type MedicalSpecialty,
  type SeverityLevel,
} from '../types/mediroute';
import { api, calcDistanceKm, formatRelativeAge } from '../lib/api';
import {
  ALL_MEDICAL_SPECIALTIES,
  EMERGENCY_SPECIALTY_CATALOG,
  getSpecialtyMappingForEmergency,
} from '../lib/specialties';
import { LeafletMap } from './LeafletMap';

interface EmergencyIntakeModuleProps {
  state: AppStateSnapshot;
  onStateUpdated: (nextState: AppStateSnapshot, focusRequestId?: string) => void;
  onNavigateModule: (moduleKey: string, requestId?: string) => void;
}

const DEMO_METRO_PRESETS = [
  {
    address: '895 Market St',
    area: 'Downtown / Union Square',
    city: 'San Francisco',
    landmark: 'Near 5th St Transit Plaza',
    lat: 37.7833,
    lng: -122.4077,
  },
  {
    address: '2010 Mission St',
    area: 'Mission District',
    city: 'San Francisco',
    landmark: '16th St BART Station',
    lat: 37.7651,
    lng: -122.4197,
  },
  {
    address: '101 Presidio Blvd',
    area: 'Presidio Heights',
    city: 'San Francisco',
    landmark: 'Lombard Gate Entrance',
    lat: 37.7989,
    lng: -122.4488,
  },
];

const SPECIALTY_ICON_MAP: Record<EmergencyType, typeof HeartPulse> = {
  'Cardiac Emergency': HeartPulse,
  'Kidney Emergency': Activity,
  'Brain Stroke': Activity,
  'Road Accident': CarFront,
  'Respiratory Emergency': Wind,
  'Severe Burns': Flame,
  'Pregnancy Emergency': Users,
  "Children's Emergency": Baby,
  Accident: CarFront,
  Stroke: Activity,
  'Breathing Difficulty': Wind,
  'Severe Injury': ShieldAlert,
  Other: Stethoscope,
};

const EMERGENCY_TYPES: Array<{
  type: EmergencyType;
  label: string;
  specialist: MedicalSpecialty;
  desc: string;
  icon: typeof HeartPulse;
}> = [
  ...EMERGENCY_SPECIALTY_CATALOG.map((item) => ({
    type: item.emergencyType,
    label: item.displayLabel,
    specialist: item.specialist,
    desc: item.shortDesc,
    icon: SPECIALTY_ICON_MAP[item.emergencyType] ?? Stethoscope,
  })),
  {
    type: 'Other',
    label: 'Other – Emergency Physician',
    specialist: 'Emergency Physician',
    desc: 'General acute medical urgency',
    icon: Stethoscope,
  },
];

const SOS_PROTOCOLS: Array<{
  id: string;
  title: string;
  emergencyType: EmergencyType;
  severity: SeverityLevel;
  defaultNotes: string;
}> = [
  {
    id: 'sos-cardiac',
    title: 'Cardiac Arrest SOS',
    emergencyType: 'Cardiac Emergency',
    severity: 'Critical',
    defaultNotes:
      'SOS Priority: Acute cardiac event / unresponsive. Immediate ALS or Cardiac Care dispatch requested.',
  },
  {
    id: 'sos-trauma',
    title: 'Severe Trauma SOS',
    emergencyType: 'Severe Injury',
    severity: 'Critical',
    defaultNotes:
      'SOS Priority: Severe trauma injury. Level I trauma bay & surgical ER readiness requested.',
  },
  {
    id: 'sos-stroke',
    title: 'Acute Stroke SOS',
    emergencyType: 'Stroke',
    severity: 'Critical',
    defaultNotes:
      'SOS Priority: Sudden neurological deficit (FAST positive). Direct CT/Stroke Center routing requested.',
  },
  {
    id: 'sos-resp',
    title: 'Breathing SOS',
    emergencyType: 'Breathing Difficulty',
    severity: 'Critical',
    defaultNotes:
      'SOS Priority: Severe breathing difficulty / low SpO2. Ventilator-capable ICU standby requested.',
  },
];

const QUICK_CLINICAL_TAGS = [
  'Unconscious / Unresponsive',
  'Severe Chest Pain',
  'Active Bleeding',
  'Shortness of Breath',
  'Suspected Fracture',
];

type FieldErrors = Partial<
  Record<
    | 'patientName'
    | 'contactNumber'
    | 'alternateContactNumber'
    | 'patientAge'
    | 'gender'
    | 'address'
    | 'area'
    | 'city'
    | 'coordinates',
    string
  >
>;

interface ConfirmedLocationSnapshot {
  address: string;
  area: string;
  city: string;
  landmark: string;
  lat: number;
  lng: number;
  source: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
  confirmedAt: string;
}

interface PendingSubmissionSnapshot {
  patientName: string;
  contactNumber: string;
  alternateContactNumber?: string;
  patientAge: number;
  gender: string;
  emergencyType: EmergencyType;
  severity: SeverityLevel;
  requiredSpecialty: MedicalSpecialty;
  coordinatorVerified: boolean;
  coordinatorName?: string;
  locationLabel: string;
  address: string;
  area: string;
  city: string;
  landmark?: string;
  lat: number;
  lng: number;
  locationSource: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
  locationExplicitlyConfirmed: boolean;
  notes: string;
}

function HealthcareAsset({
  src,
  alt,
  className,
  fallbackIcon: FallbackIcon,
}: {
  src: string;
  alt: string;
  className: string;
  fallbackIcon: typeof Activity;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-red-50 text-[#1d4ed8] ${className}`}
      >
        <FallbackIcon className="h-6 w-6" />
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

export function EmergencyIntakeModule({
  state,
  onStateUpdated,
  onNavigateModule,
}: EmergencyIntakeModuleProps) {
  // Section 1: Patient Information
  const [patientName, setPatientName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [alternateContactNumber, setAlternateContactNumber] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [gender, setGender] = useState('Male');

  // Section 2: Emergency Information & Specialty Classification
  const [emergencyType, setEmergencyType] = useState<EmergencyType>('Cardiac Emergency');
  const [severity, setSeverity] = useState<SeverityLevel>('Critical');
  const [overrideSpecialty, setOverrideSpecialty] = useState<MedicalSpecialty | ''>('');
  const [coordinatorVerified, setCoordinatorVerified] = useState(false);
  const [coordinatorName, setCoordinatorName] = useState('Dispatch Coordinator');
  const [notes, setNotes] = useState('');

  // Inline Coordinator Verification state for existing intakes
  const [verifyingRequestId, setVerifyingRequestId] = useState<string | null>(null);
  const [queueOverrideSpecialty, setQueueOverrideSpecialty] =
    useState<MedicalSpecialty>('Emergency Physician');
  const [queueVerifyNote, setQueueVerifyNote] = useState('');
  const [queueVerifyBusy, setQueueVerifyBusy] = useState(false);
  const [queueVerifyMsg, setQueueVerifyMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Section 3: Location Information & Interactive Map Pin
  const [address, setAddress] = useState(DEMO_METRO_PRESETS[0].address);
  const [area, setArea] = useState(DEMO_METRO_PRESETS[0].area);
  const [city, setCity] = useState(DEMO_METRO_PRESETS[0].city);
  const [landmark, setLandmark] = useState(DEMO_METRO_PRESETS[0].landmark);
  const [lat, setLat] = useState(DEMO_METRO_PRESETS[0].lat);
  const [lng, setLng] = useState(DEMO_METRO_PRESETS[0].lng);
  const [latInput, setLatInput] = useState(String(DEMO_METRO_PRESETS[0].lat));
  const [lngInput, setLngInput] = useState(String(DEMO_METRO_PRESETS[0].lng));
  const [locationSource, setLocationSource] = useState<
    'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS'
  >('Simulated GPS');
  const [gpsState, setGpsState] = useState<
    'idle' | 'requesting' | 'detected' | 'denied' | 'unavailable'
  >('idle');
  const [gpsFeedback, setGpsFeedback] = useState<string | null>(null);
  const [centerOnPinTrigger, setCenterOnPinTrigger] = useState(0);
  const [confirmedLocation, setConfirmedLocation] =
    useState<ConfirmedLocationSnapshot | null>(null);

  // Submission & validation state
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [sosDispatching, setSosDispatching] = useState(false);
  const [activeSosPreset, setActiveSosPreset] = useState<string>(SOS_PROTOCOLS[0].id);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingSubmissionSnapshot | null>(null);
  const [modalErrorMsg, setModalErrorMsg] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    request: EmergencyRequest;
    topHospitals: HospitalRecommendation[];
  } | null>(null);

  const submitLockRef = useRef(false);
  const confirmationCardRef = useRef<HTMLDivElement | null>(null);
  const formAlertRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (submittedResult && confirmationCardRef.current) {
      confirmationCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [submittedResult]);

  useEffect(() => {
    if (!pendingConfirmation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        setPendingConfirmation(null);
        setModalErrorMsg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingConfirmation, submitting]);

  const handleDetectCurrentLocation = () => {
    setErrorMsg(null);
    setGpsFeedback(null);

    if (!('geolocation' in navigator)) {
      setGpsState('unavailable');
      setGpsFeedback(
        'Location services are not supported by this browser. Please drag or click the map marker, or type your address manually below.'
      );
      return;
    }

    setGpsState('requesting');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const detectedLat = Number(position.coords.latitude.toFixed(5));
        const detectedLng = Number(position.coords.longitude.toFixed(5));
        setLat(detectedLat);
        setLng(detectedLng);
        setLatInput(String(detectedLat));
        setLngInput(String(detectedLng));
        setLocationSource('Live Browser GPS');
        setGpsState('detected');
        setConfirmedLocation(null);
        setCenterOnPinTrigger((n) => n + 1);
        setGpsFeedback(
          `Browser GPS detected (${detectedLat}, ${detectedLng}). Drag the red map marker if needed, enter/verify your street address, then click Confirm Location.`
        );
        setFieldErrors((p) => ({ ...p, coordinates: undefined }));
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsState('denied');
          setGpsFeedback(
            'Location permission was denied. No worries—click anywhere on the map, drag the marker, or enter your address and landmark manually below.'
          );
        } else {
          setGpsState('unavailable');
          setGpsFeedback(
            'Unable to obtain a live GPS fix right now. You can place the marker manually on the map or enter your address details below.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  };

  const handleMarkerMoved = (
    nextLat: number,
    nextLng: number,
    interactionType: 'drag' | 'click'
  ) => {
    const roundedLat = Number(nextLat.toFixed(5));
    const roundedLng = Number(nextLng.toFixed(5));
    setLat(roundedLat);
    setLng(roundedLng);
    setLatInput(String(roundedLat));
    setLngInput(String(roundedLng));
    setLocationSource('Manual Pin');
    setConfirmedLocation(null);
    setGpsFeedback(
      interactionType === 'drag'
        ? `Marker moved to ${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)}. Click "Confirm Location" to lock this position into the form.`
        : `Pin placed at ${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)}. Drag to fine-tune or click "Confirm Location".`
    );
    setFieldErrors((p) => ({ ...p, coordinates: undefined }));
  };

  const handleUseDemoMetroPreset = (preset: (typeof DEMO_METRO_PRESETS)[number]) => {
    setAddress(preset.address);
    setArea(preset.area);
    setCity(preset.city);
    setLandmark(preset.landmark);
    setLat(preset.lat);
    setLng(preset.lng);
    setLatInput(String(preset.lat));
    setLngInput(String(preset.lng));
    setLocationSource('Simulated GPS');
    setGpsState('idle');
    setConfirmedLocation(null);
    setCenterOnPinTrigger((n) => n + 1);
    setGpsFeedback(
      `Loaded simulated demo location: ${preset.address}, ${preset.area}. Click "Confirm Location" to confirm.`
    );
    setFieldErrors((p) => ({
      ...p,
      address: undefined,
      area: undefined,
      city: undefined,
      coordinates: undefined,
    }));
  };

  const handleConfirmLocation = () => {
    const locErrors: FieldErrors = {};
    const parsedLat = Number(latInput);
    const parsedLng = Number(lngInput);
    if (!address.trim()) {
      locErrors.address = 'Enter a street address or building before confirming location.';
    }
    if (!area.trim()) {
      locErrors.area = 'Enter an area or neighborhood before confirming location.';
    }
    if (!city.trim()) {
      locErrors.city = 'Enter a city name before confirming location.';
    }
    if (
      !latInput.trim() ||
      !lngInput.trim() ||
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      locErrors.coordinates = 'Enter valid latitude (-90 to 90) and longitude (-180 to 180).';
    }

    if (Object.keys(locErrors).length > 0) {
      setFieldErrors((prev) => ({ ...prev, ...locErrors }));
      setErrorMsg('Please fill in the required address, area, and city fields to confirm location.');
      return;
    }

    setErrorMsg(null);
    setConfirmedLocation({
      address: address.trim(),
      area: area.trim(),
      city: city.trim(),
      landmark: landmark.trim(),
      lat,
      lng,
      source: locationSource,
      confirmedAt: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
  };

  const previewRequirements = inferRequirements(emergencyType, severity);
  const specialtyPlan = getSpecialtyMappingForEmergency(
    emergencyType,
    severity,
    overrideSpecialty || undefined
  );

  const pendingCount = state.requests.filter((r) => r.stage === 1).length;
  const activeCount = state.requests.filter((r) => r.stage > 1 && r.stage < 8).length;
  const readyAmbulances = state.ambulances.filter((a) => a.status === 'Available');
  const acceptingHospitals = state.hospitals.filter((h) => h.acceptanceStatus === 'Accepting');
  const openIcuBeds = state.hospitals.reduce((sum, h) => sum + h.availableIcuBeds, 0);

  const activeLat = confirmedLocation ? confirmedLocation.lat : lat;
  const activeLng = confirmedLocation ? confirmedLocation.lng : lng;

  const nearestAmbulance =
    readyAmbulances
      .map((a) => ({
        ambulance: a,
        distanceKm: calcDistanceKm(activeLat, activeLng, a.lat, a.lng),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)[0] ?? null;

  const nearestHospital =
    acceptingHospitals
      .map((h) => ({
        hospital: h,
        distanceKm: calcDistanceKm(activeLat, activeLng, h.lat, h.lng),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)[0] ?? null;

  const composedLocationLabel = [address.trim(), area.trim(), city.trim()]
    .filter(Boolean)
    .join(', ');

  const handleSelectSosPreset = (protocolId: string) => {
    const proto = SOS_PROTOCOLS.find((p) => p.id === protocolId);
    if (!proto) return;
    setActiveSosPreset(protocolId);
    setEmergencyType(proto.emergencyType);
    setSeverity(proto.severity);
    setNotes(proto.defaultNotes);
    setErrorMsg(null);
  };

  const handleInstantSosSubmit = async () => {
    if (submitLockRef.current || sosDispatching || submitting) return;

    const proto = SOS_PROTOCOLS.find((p) => p.id === activeSosPreset) ?? SOS_PROTOCOLS[0];
    const resolvedName = patientName.trim() || 'Emergency SOS Caller';
    const resolvedPhone = contactNumber.trim() || '+1 (415) 555-0911';
    const useLoc = confirmedLocation
      ? `${confirmedLocation.address}, ${confirmedLocation.area}, ${confirmedLocation.city}`
      : composedLocationLabel || `${DEMO_METRO_PRESETS[0].address}, ${DEMO_METRO_PRESETS[0].city}`;
    const resolvedNotes = notes.trim() || proto.defaultNotes;

    submitLockRef.current = true;
    setErrorMsg(null);
    setModalErrorMsg(null);
    setFieldErrors({});
    setSosDispatching(true);
    try {
      const res = await api.createRequest({
        patientName: resolvedName,
        contactNumber: resolvedPhone,
        alternateContactNumber: alternateContactNumber.trim() || undefined,
        patientAge: patientAge.trim() ? Number(patientAge) : undefined,
        gender: gender || undefined,
        emergencyType: proto.emergencyType,
        severity: proto.severity,
        requiredSpecialty: getSpecialtyMappingForEmergency(proto.emergencyType, proto.severity)
          .specialist,
        coordinatorVerified,
        coordinatorName: coordinatorVerified
          ? coordinatorName.trim() || 'Dispatch Coordinator'
          : undefined,
        locationLabel: useLoc,
        address: confirmedLocation?.address ?? address.trim(),
        area: confirmedLocation?.area ?? area.trim(),
        city: confirmedLocation?.city ?? city.trim(),
        landmark: confirmedLocation?.landmark ?? landmark.trim(),
        lat: activeLat,
        lng: activeLng,
        locationSource: confirmedLocation?.source ?? locationSource,
        notes: resolvedNotes,
      });
      onStateUpdated(res.state, res.request.id);
      setSubmittedResult({
        request: res.request,
        topHospitals: res.hospitalRecommendations.slice(0, 3),
      });
      setPatientName('');
      setContactNumber('');
      setAlternateContactNumber('');
      setPatientAge('');
      setNotes('');
    } catch (err) {
      setErrorMsg(
        `Emergency SOS submission failed: ${(err as Error).message}. Please verify connection and try again.`
      );
    } finally {
      setSosDispatching(false);
      submitLockRef.current = false;
    }
  };

  const handleAppendClinicalTag = (tag: string) => {
    setNotes((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return tag;
      if (trimmed.toLowerCase().includes(tag.toLowerCase())) return prev;
      return `${trimmed}; ${tag}`;
    });
  };

  const validateForm = (): boolean => {
    const errors: FieldErrors = {};
    const phoneDigits = contactNumber.replace(/\D/g, '');
    const altDigits = alternateContactNumber.replace(/\D/g, '');

    if (!patientName.trim() || patientName.trim().length < 2) {
      errors.patientName = 'Enter patient full name (minimum 2 characters).';
    }
    if (!contactNumber.trim() || phoneDigits.length < 7 || phoneDigits.length > 15) {
      errors.contactNumber = 'Enter a valid primary phone number (7–15 digits).';
    }
    if (alternateContactNumber.trim() && (altDigits.length < 7 || altDigits.length > 15)) {
      errors.alternateContactNumber = 'Alternate phone must be 7–15 digits if provided.';
    }

    const parsedAge = Number(patientAge);
    if (!patientAge.trim() || Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 120) {
      errors.patientAge = 'Enter a valid patient age between 0 and 120.';
    }
    if (!gender.trim()) {
      errors.gender = 'Select patient gender.';
    }

    if (!address.trim()) {
      errors.address = 'Street address or house/building number is required.';
    }
    if (!area.trim()) {
      errors.area = 'Area / neighborhood is required for dispatch routing.';
    }
    if (!city.trim()) {
      errors.city = 'City name is required.';
    }
    const parsedLat = Number(latInput);
    const parsedLng = Number(lngInput);
    if (
      !latInput.trim() ||
      !lngInput.trim() ||
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      errors.coordinates = 'Enter valid latitude (-90 to 90) and longitude (-180 to 180).';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setErrorMsg('Please review and correct the highlighted required fields below.');
      setTimeout(() => {
        formAlertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 40);
      return false;
    }
    return true;
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || sosDispatching) return;

    setErrorMsg(null);
    setModalErrorMsg(null);

    if (!validateForm()) return;

    const finalAddr = confirmedLocation?.address ?? address.trim();
    const finalArea = confirmedLocation?.area ?? area.trim();
    const finalCity = confirmedLocation?.city ?? city.trim();
    const finalLandmark = confirmedLocation?.landmark ?? landmark.trim();
    const finalLat = confirmedLocation?.lat ?? lat;
    const finalLng = confirmedLocation?.lng ?? lng;
    const finalSource = confirmedLocation?.source ?? locationSource;
    const finalLabel = [finalAddr, finalArea, finalCity].filter(Boolean).join(', ');

    setPendingConfirmation({
      patientName: patientName.trim(),
      contactNumber: contactNumber.trim(),
      alternateContactNumber: alternateContactNumber.trim() || undefined,
      patientAge: Number(patientAge),
      gender,
      emergencyType,
      severity,
      requiredSpecialty: overrideSpecialty || specialtyPlan.specialist,
      coordinatorVerified,
      coordinatorName: coordinatorVerified
        ? coordinatorName.trim() || 'Dispatch Coordinator'
        : undefined,
      locationLabel: finalLabel,
      address: finalAddr,
      area: finalArea,
      city: finalCity,
      landmark: finalLandmark || undefined,
      lat: finalLat,
      lng: finalLng,
      locationSource: finalSource,
      locationExplicitlyConfirmed: Boolean(confirmedLocation),
      notes: notes.trim(),
    });
  };

  const executeConfirmedSubmit = async () => {
    if (!pendingConfirmation) return;
    if (submitLockRef.current || submitting) return;

    submitLockRef.current = true;
    setSubmitting(true);
    setModalErrorMsg(null);
    setErrorMsg(null);

    try {
      const res = await api.createRequest({
        patientName: pendingConfirmation.patientName,
        contactNumber: pendingConfirmation.contactNumber,
        alternateContactNumber: pendingConfirmation.alternateContactNumber,
        patientAge: pendingConfirmation.patientAge,
        gender: pendingConfirmation.gender,
        emergencyType: pendingConfirmation.emergencyType,
        severity: pendingConfirmation.severity,
        requiredSpecialty: pendingConfirmation.requiredSpecialty,
        coordinatorVerified: pendingConfirmation.coordinatorVerified,
        coordinatorName: pendingConfirmation.coordinatorName,
        locationLabel: pendingConfirmation.locationLabel,
        address: pendingConfirmation.address,
        area: pendingConfirmation.area,
        city: pendingConfirmation.city,
        landmark: pendingConfirmation.landmark,
        lat: pendingConfirmation.lat,
        lng: pendingConfirmation.lng,
        locationSource: pendingConfirmation.locationSource,
        notes: pendingConfirmation.notes,
      });

      onStateUpdated(res.state, res.request.id);
      setSubmittedResult({
        request: res.request,
        topHospitals: res.hospitalRecommendations.slice(0, 3),
      });
      setPendingConfirmation(null);
      setPatientName('');
      setContactNumber('');
      setAlternateContactNumber('');
      setPatientAge('');
      setNotes('');
      setOverrideSpecialty('');
      setCoordinatorVerified(false);
      setFieldErrors({});
    } catch (err) {
      const msg =
        (err as Error).message || 'Unable to submit emergency request to the server.';
      setModalErrorMsg(msg);
      setErrorMsg(`Submission failed: ${msg}`);
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  };

  const handleVerifyQueueRequest = async (
    req: EmergencyRequest,
    approvalStatus: 'Verified' | 'Overridden'
  ) => {
    setQueueVerifyBusy(true);
    setQueueVerifyMsg(null);
    try {
      const res = await api.verifyRequestSpecialty(req.id, {
        requiredSpecialty:
          approvalStatus === 'Overridden' ? queueOverrideSpecialty : req.requiredSpecialty,
        approvalStatus,
        coordinatorName: coordinatorName.trim() || 'Dispatch Coordinator',
        note: queueVerifyNote.trim() || undefined,
      });
      onStateUpdated(res.state, req.id);
      setVerifyingRequestId(null);
      setQueueVerifyNote('');
      setQueueVerifyMsg({
        type: 'success',
        text: `${req.id} classification ${approvalStatus.toLowerCase()} (${res.request.requiredSpecialty}).`,
      });
    } catch (err) {
      setQueueVerifyMsg({ type: 'error', text: (err as Error).message });
    } finally {
      setQueueVerifyBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Emergency Assistance Banner */}
      <section className="overflow-hidden rounded-xl border border-blue-200/80 bg-white shadow-sm">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-8">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1d4ed8]">
                  <HeartPulse className="h-4 w-4 text-[#dc2626]" />
                  <span>MediRoute Emergency Assistance Network</span>
                </div>
                <span className="text-[11px] font-medium text-slate-500">
                  Demo Mode · Simulated Emergency Dispatch
                </span>
              </div>

              <h2 className="mt-1.5 text-lg font-bold text-[#0b1f3a] sm:text-xl">
                Immediate Medical Dispatch &amp; Critical Triage Assistance
              </h2>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
                Detect your current GPS location or pin it on the interactive OpenStreetMap, confirm the address, and submit the emergency request for instant hospital and ambulance matching.
              </p>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
              <div>
                <div className="font-mono-tabular text-lg font-bold text-[#0b1f3a]">
                  {pendingCount}
                </div>
                <div className="text-[11px] text-slate-500">Pending Queue</div>
              </div>
              <div>
                <div className="font-mono-tabular text-lg font-bold text-[#1d4ed8]">
                  {readyAmbulances.length}/{state.ambulances.length}
                </div>
                <div className="text-[11px] text-slate-500">Ready Ambulances</div>
              </div>
              <div>
                <div className="font-mono-tabular text-lg font-bold text-[#0b1f3a]">
                  {acceptingHospitals.length}/{state.hospitals.length}
                </div>
                <div className="text-[11px] text-slate-500">Accepting Hospitals</div>
              </div>
              <div>
                <div className="font-mono-tabular text-lg font-bold text-[#dc2626]">
                  {openIcuBeds}
                </div>
                <div className="text-[11px] text-slate-500">Open ICU Beds</div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-center border-t border-slate-100 bg-gradient-to-br from-slate-50 via-blue-50/40 to-white p-4 sm:p-5 lg:col-span-4 lg:border-t-0 lg:border-l">
            <div className="w-full max-w-sm overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs lg:max-w-none">
              <HealthcareAsset
                src="/src/assets/images/module1_assistance_banner_1796795710096.jpg"
                alt="MediRoute emergency assistance emblem featuring ambulance and medical cross beacon"
                fallbackIcon={ShieldAlert}
                className="aspect-video w-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Emergency SOS Rapid Dispatch Section */}
      <section className="overflow-hidden rounded-xl border border-red-200 bg-white shadow-sm">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-8">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#dc2626]">
                  <Siren className="h-4 w-4" />
                  <span>Emergency SOS Quick Dispatch</span>
                </div>
                <span className="text-[11px] font-medium text-slate-500">
                  {activeCount} active emergencies currently in transit
                </span>
              </div>

              <h3 className="mt-1.5 text-base font-bold text-[#0b1f3a] sm:text-lg">
                One-Tap Priority SOS Triage Protocols
              </h3>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-600">
                Choose a critical SOS preset to pre-fill emergency fields immediately, or dispatch an instant SOS request at your active coordinates.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {SOS_PROTOCOLS.map((proto) => {
                  const isSelected = activeSosPreset === proto.id;
                  return (
                    <button
                      type="button"
                      key={proto.id}
                      onClick={() => handleSelectSosPreset(proto.id)}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-[#dc2626] bg-red-50/80 text-[#0b1f3a]'
                          : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:border-red-200 hover:bg-red-50/40'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#0b1f3a]">{proto.title}</div>
                      <div className="mt-0.5 text-[11px] font-medium text-[#dc2626]">
                        {proto.severity} · {proto.emergencyType}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-[#0b1f3a]">Active Pin: </span>
                <span className="font-mono-tabular">
                  {composedLocationLabel || 'No street address entered'}
                </span>
              </div>

              <button
                type="button"
                onClick={handleInstantSosSubmit}
                disabled={sosDispatching || submitting || Boolean(pendingConfirmation)}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-[#dc2626] px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#b91c1c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dc2626]/35 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:text-sm"
              >
                {sosDispatching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Logging SOS Request...</span>
                  </>
                ) : (
                  <>
                    <Siren className="h-4 w-4" />
                    <span>Trigger Instant SOS Request</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-col justify-between border-t border-red-100 bg-[#0b1f3a] p-5 text-white lg:col-span-4 lg:border-t-0 lg:border-l">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-200">
                <AmbulanceIcon className="h-3.5 w-3.5" />
                <span>Proximity Dispatch Snapshot</span>
              </div>
              <div className="mt-1 text-sm font-bold text-white">Nearest Ready Resources</div>

              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-white/10 bg-white/5 p-3">
                  <div className="text-[11px] text-slate-300">Closest Available Ambulance</div>
                  {nearestAmbulance ? (
                    <>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs font-semibold text-white">
                        <span className="truncate">{nearestAmbulance.ambulance.callsign}</span>
                        <span className="font-mono-tabular shrink-0 text-blue-200">
                          {nearestAmbulance.distanceKm} km
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-300">
                        {nearestAmbulance.ambulance.type} · {nearestAmbulance.ambulance.driverName}
                      </div>
                    </>
                  ) : (
                    <div className="mt-1 text-xs text-amber-200">
                      No idle ambulances currently available
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-white/10 bg-white/5 p-3">
                  <div className="text-[11px] text-slate-300">Closest Accepting Hospital</div>
                  {nearestHospital ? (
                    <>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs font-semibold text-white">
                        <span className="truncate">{nearestHospital.hospital.name}</span>
                        <span className="font-mono-tabular shrink-0 text-blue-200">
                          {nearestHospital.distanceKm} km
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-300">
                        {nearestHospital.hospital.availableIcuBeds} ICU ·{' '}
                        {nearestHospital.hospital.availableGeneralBeds} General open
                      </div>
                    </>
                  ) : (
                    <div className="mt-1 text-xs text-amber-200">
                      No accepting hospitals currently flagged
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-white/10 pt-3 text-[11px] text-slate-300">
              Coordinates ({activeLat.toFixed(4)}, {activeLng.toFixed(4)}) ·{' '}
              {confirmedLocation ? `Confirmed (${confirmedLocation.source})` : locationSource}
            </div>
          </div>
        </div>
      </section>

      {/* Successful Submission Confirmation Screen */}
      {submittedResult && (
        <section
          ref={confirmationCardRef}
          aria-live="polite"
          className="overflow-hidden rounded-xl border border-emerald-200 bg-white shadow-md"
        >
          <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
            <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-8">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                      <CheckCircle2 className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                        Emergency Request Submitted Successfully
                      </div>
                      <h2 className="font-mono-tabular mt-0.5 text-xl font-bold text-[#0b1f3a] sm:text-2xl">
                        {submittedResult.request.id}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {submittedResult.request.patientName} ·{' '}
                        {submittedResult.request.emergencyType} ({submittedResult.request.severity})
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono-tabular rounded-md border border-red-200 bg-red-50 px-3 py-1 text-xs font-bold tracking-wide text-[#dc2626]">
                      STATUS: REQUESTED
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubmittedResult(null)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-[#0b1f3a]"
                    >
                      New Request
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-xs sm:grid-cols-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Selected Patient Location
                    </div>
                    <div className="mt-1 font-semibold text-[#0b1f3a]">
                      {submittedResult.request.locationLabel}
                    </div>
                    {submittedResult.request.landmark && (
                      <div className="mt-0.5 text-[11px] text-slate-600">
                        Landmark: {submittedResult.request.landmark}
                      </div>
                    )}
                    <div className="font-mono-tabular mt-1 text-[11px] text-[#1d4ed8]">
                      Coordinates: {submittedResult.request.lat.toFixed(5)},{' '}
                      {submittedResult.request.lng.toFixed(5)} ({submittedResult.request.locationSource})
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Dispatch Workflow Stage
                    </div>
                    <div className="mt-1 font-semibold text-[#0b1f3a]">
                      REQUESTED — Stage {submittedResult.request.stage}/8 (
                      {getStageLabel(submittedResult.request.stage)})
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Required Care: {submittedResult.request.requiredBedType} Bed ·{' '}
                      {submittedResult.request.requiredFacilities.join(', ')}
                    </div>
                    {submittedResult.request.notes && (
                      <div className="mt-1 truncate text-[11px] text-slate-500">
                        Notes: {submittedResult.request.notes}
                      </div>
                    )}
                  </div>
                </div>

                {submittedResult.topHospitals.length > 0 && (
                  <div className="mt-4">
                    <div className="mb-2 text-xs font-semibold text-[#0b1f3a]">
                      Top AI-Matched Hospitals Ready for Allocation
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {submittedResult.topHospitals.map((rec, idx) => (
                        <div
                          key={rec.hospital.id}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold text-[#0b1f3a]">
                              #{idx + 1} {rec.hospital.name}
                            </span>
                            <span className="font-mono-tabular shrink-0 font-bold text-[#1d4ed8]">
                              {rec.score}/100
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {rec.distanceKm} km · ~{rec.estimatedArrivalMinutes} min ·{' '}
                            {rec.availableBedCount} {rec.availableBedType} beds
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => onNavigateModule('tracking', submittedResult.request.id)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#dc2626] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#b91c1c] sm:text-sm"
                >
                  <Navigation className="h-4 w-4" />
                  Go to Emergency Tracking Dashboard
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('recommendations', submittedResult.request.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1d4ed8] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1e40af]"
                >
                  AI Hospital Match
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('ambulances', submittedResult.request.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0b1f3a] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#163661]"
                >
                  Allocate Ambulance
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-col justify-between border-t border-slate-100 bg-gradient-to-br from-blue-50 via-white to-slate-50 p-5 lg:col-span-4 lg:border-t-0 lg:border-l">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                <HealthcareAsset
                  src="/src/assets/images/module1_submission_confirmed_1796796194324.jpg"
                  alt="MediRoute ambulance and medical emergency dispatch confirmation illustration"
                  fallbackIcon={AmbulanceIcon}
                  className="aspect-video w-full object-cover"
                />
              </div>
              <div className="mt-4 rounded-lg border border-blue-200/80 bg-white p-3.5 text-xs">
                <div className="font-semibold text-[#0b1f3a]">
                  Request Logged in Central Dispatch Queue
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                  Your emergency case is active with status <strong className="text-[#dc2626]">REQUESTED</strong>. Open the Emergency Tracking Dashboard to monitor ambulance assignment and live transit stages.
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Main Split: 3-Card Structured Intake Form + Interactive Location Map & Recent Intakes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form onSubmit={handleSubmit} noValidate className="space-y-5 lg:col-span-7">
          {/* Form Heading Card */}
          <div ref={formAlertRef} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d4ed8]">
                  <BedDouble className="h-3.5 w-3.5" />
                  <span>Structured Emergency Intake</span>
                </div>
                <h2 className="mt-1 text-lg font-bold text-[#0b1f3a] sm:text-xl">
                  New Emergency Request Registration
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Fields marked with <span className="font-semibold text-[#dc2626]">*</span> are required for dispatch triage and hospital routing.
                </p>
              </div>
              <div className="w-28 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:w-36">
                <HealthcareAsset
                  src="/src/assets/images/module1_ambulance_header_1796795711020.jpg"
                  alt="3D medical illustration of a white, navy blue, and red emergency ambulance"
                  fallbackIcon={AmbulanceIcon}
                  className="aspect-[4/3] w-full object-cover"
                />
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#dc2626]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* CARD 1: PATIENT INFORMATION */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#1d4ed8]">
                  <UserRound className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#0b1f3a]">01. Patient Information</h3>
                  <p className="text-xs text-slate-500">
                    Identity, demographics, and emergency callback details
                  </p>
                </div>
              </div>
              <span className="text-xs font-medium text-slate-500">Required Section</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <UserRound className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      Patient Full Name <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={patientName}
                    onChange={(e) => {
                      setPatientName(e.target.value);
                      if (fieldErrors.patientName) {
                        setFieldErrors((p) => ({ ...p, patientName: undefined }));
                      }
                    }}
                    placeholder="Enter patient's full legal name (e.g. Jordan Alvarez)"
                    className={`w-full rounded-lg border bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                      fieldErrors.patientName
                        ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                        : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                    }`}
                  />
                </div>
                {fieldErrors.patientName && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.patientName}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <PhoneCall className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      Contact Number <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <input
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => {
                      setContactNumber(e.target.value);
                      if (fieldErrors.contactNumber) {
                        setFieldErrors((p) => ({ ...p, contactNumber: undefined }));
                      }
                    }}
                    placeholder="+1 (415) 555-0182"
                    className={`w-full rounded-lg border bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                      fieldErrors.contactNumber
                        ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                        : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                    }`}
                  />
                </div>
                {fieldErrors.contactNumber && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.contactNumber}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-slate-500" />
                    <span>Alternate Contact</span>
                  </span>
                  <span className="text-[11px] font-normal text-slate-500">Optional</span>
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <input
                    type="tel"
                    value={alternateContactNumber}
                    onChange={(e) => {
                      setAlternateContactNumber(e.target.value);
                      if (fieldErrors.alternateContactNumber) {
                        setFieldErrors((p) => ({ ...p, alternateContactNumber: undefined }));
                      }
                    }}
                    placeholder="Family or bystander phone"
                    className={`w-full rounded-lg border bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                      fieldErrors.alternateContactNumber
                        ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                        : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                    }`}
                  />
                </div>
                {fieldErrors.alternateContactNumber && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.alternateContactNumber}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      Patient Age (Years) <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={patientAge}
                  onChange={(e) => {
                    setPatientAge(e.target.value);
                    if (fieldErrors.patientAge) {
                      setFieldErrors((p) => ({ ...p, patientAge: undefined }));
                    }
                  }}
                  placeholder="e.g. 54"
                  className={`font-mono-tabular w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                    fieldErrors.patientAge
                      ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                      : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                  }`}
                />
                {fieldErrors.patientAge && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.patientAge}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      Gender <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <select
                  value={gender}
                  onChange={(e) => {
                    setGender(e.target.value);
                    if (fieldErrors.gender) {
                      setFieldErrors((p) => ({ ...p, gender: undefined }));
                    }
                  }}
                  className={`w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                    fieldErrors.gender
                      ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                      : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                  }`}
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-Binary / Other">Non-Binary / Other</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
                {fieldErrors.gender && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.gender}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* CARD 2: EMERGENCY INFORMATION */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#dc2626]">
                  <Stethoscope className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                    02. Emergency Information
                  </h3>
                  <p className="text-xs text-slate-500">
                    Category, severity triage, and clinical scene description
                  </p>
                </div>
              </div>
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <HealthcareAsset
                  src="/src/assets/images/module1_triage_emblem_1796795711194.jpg"
                  alt="Medical emergency kit and heartbeat pulse illustration"
                  fallbackIcon={Stethoscope}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Medical Emergency Classification <span className="text-[#dc2626]">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {EMERGENCY_TYPES.map((item) => {
                    const Icon = item.icon;
                    const active = emergencyType === item.type;
                    return (
                      <button
                        type="button"
                        key={item.type}
                        onClick={() => {
                          setEmergencyType(item.type);
                          setOverrideSpecialty('');
                        }}
                        className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                          active
                            ? 'border-[#1d4ed8] bg-blue-50/70 text-[#0b1f3a] ring-1 ring-[#1d4ed8]/20'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 ${active ? 'text-[#1d4ed8]' : 'text-slate-500'}`}
                        />
                        <span className="mt-2 text-xs font-semibold leading-snug">
                          {item.label}
                        </span>
                        <span className="mt-0.5 text-[10px] leading-tight text-slate-500">
                          {item.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Emergency Severity <span className="text-[#dc2626]">*</span>
                </label>
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-100 p-1">
                  {(['Critical', 'High', 'Moderate'] as const).map((lvl) => (
                    <button
                      type="button"
                      key={lvl}
                      onClick={() => setSeverity(lvl)}
                      className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                        severity === lvl
                          ? lvl === 'Critical'
                            ? 'bg-[#dc2626] text-white shadow-xs'
                            : lvl === 'High'
                              ? 'bg-[#1d4ed8] text-white shadow-xs'
                              : 'bg-[#0b1f3a] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Specialty Requirements & Coordinator Verification Panel */}
              <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 text-xs text-[#0b1f3a]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-bold text-[#0b1f3a]">
                    <ShieldCheck className="h-4 w-4 text-[#1d4ed8]" />
                    <span>Specialty &amp; Facility Routing Requirements</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#1d4ed8]">
                    Specialist: {overrideSpecialty || specialtyPlan.specialist}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[11px]">
                  <div>
                    <span className="font-semibold text-slate-600">Required Bed: </span>
                    <span className="font-semibold text-[#0b1f3a]">
                      {specialtyPlan.recommendedBedType} Bed
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-600">Recommended Unit: </span>
                    <span className="font-semibold text-[#0b1f3a]">
                      {specialtyPlan.recommendedAmbulanceCategory}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-600">Fallback Bed: </span>
                    <span className="text-slate-700">
                      {previewRequirements.requiredBedType} Bed
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-700">
                  <span className="font-semibold text-slate-600">Mandatory Facilities: </span>
                  {specialtyPlan.mandatoryFacilities.join(' · ')}
                </div>

                <div className="grid grid-cols-1 gap-2.5 border-t border-blue-200/80 pt-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Coordinator Specialty Override
                    </label>
                    <select
                      value={overrideSpecialty}
                      onChange={(e) =>
                        setOverrideSpecialty(e.target.value as MedicalSpecialty | '')
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                    >
                      <option value="">
                        Auto-mapped ({getSpecialtyMappingForEmergency(emergencyType, severity).specialist})
                      </option>
                      {ALL_MEDICAL_SPECIALTIES.map((spec) => (
                        <option key={spec} value={spec}>
                          {spec}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Coordinator Name
                    </label>
                    <input
                      type="text"
                      value={coordinatorName}
                      onChange={(e) => setCoordinatorName(e.target.value)}
                      placeholder="Dispatch Coordinator"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#0b1f3a] focus:border-[#1d4ed8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-[#0b1f3a]">
                    <input
                      type="checkbox"
                      checked={coordinatorVerified}
                      onChange={(e) => setCoordinatorVerified(e.target.checked)}
                      className="accent-[#1d4ed8]"
                    />
                    <span>Trained Emergency Coordinator verified this classification</span>
                  </label>
                </div>

                <p className="text-[11px] leading-snug text-slate-600">
                  Routing support notice: Specialty classification maps selected categories to required hospital capabilities and does not diagnose patients automatically from symptoms.
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Additional Emergency Description
                  </label>
                  <span className="text-[11px] text-slate-500">Optional</span>
                </div>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Describe symptoms, consciousness level, vital signs, hazards, or access instructions..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                />
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {QUICK_CLINICAL_TAGS.map((tag) => (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => handleAppendClinicalTag(tag)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-[#1d4ed8] hover:text-[#1d4ed8]"
                    >
                      <Plus className="h-3 w-3" />
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* CARD 3: LOCATION INFORMATION */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="aspect-[4/3] w-[74px] shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                  <HealthcareAsset
                    src="/src/assets/images/module1_gps_pin_1796795709932.jpg"
                    alt="3D crimson GPS pin over a medical blue navigation map"
                    fallbackIcon={MapPinned}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div>
                  <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-[#0b1f3a]">
                    <MapPinned className="h-4 w-4 text-[#dc2626]" />
                    <span>03. Location Information</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Detect browser GPS, adjust map pin, or enter address &amp; landmark manually
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDetectCurrentLocation}
                disabled={gpsState === 'requesting'}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1e40af] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/35 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
              >
                {gpsState === 'requesting' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Requesting GPS...</span>
                  </>
                ) : (
                  <>
                    <LocateFixed className="h-3.5 w-3.5" />
                    <span>Detect My Current Location</span>
                  </>
                )}
              </button>
            </div>

            {/* Friendly GPS Permission / Feedback Banner */}
            {gpsFeedback && (
              <div
                className={`mb-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                  gpsState === 'denied' || gpsState === 'unavailable'
                    ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                    : gpsState === 'detected'
                      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
                      : 'border-blue-200 bg-blue-50/70 text-[#0b1f3a]'
                }`}
              >
                <Crosshair className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{gpsFeedback}</span>
              </div>
            )}

            {/* Confirmed Location Display inside the Form */}
            {confirmedLocation ? (
              <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-[#0f766e]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Confirmed Incident Location (Ready for Submission)</span>
                  </div>
                  <span className="font-mono-tabular text-[11px] font-semibold text-slate-600">
                    Confirmed at {confirmedLocation.confirmedAt} · {confirmedLocation.source}
                  </span>
                </div>
                <div className="mt-2 font-medium text-[#0b1f3a]">
                  {confirmedLocation.address}, {confirmedLocation.area}, {confirmedLocation.city}
                  {confirmedLocation.landmark ? ` (Landmark: ${confirmedLocation.landmark})` : ''}
                </div>
                <div className="font-mono-tabular mt-1 text-[11px] text-slate-600">
                  Latitude: {confirmedLocation.lat.toFixed(5)} · Longitude:{' '}
                  {confirmedLocation.lng.toFixed(5)}
                </div>
              </div>
            ) : (
              <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                Use <strong>Detect My Current Location</strong>, click or drag the red marker on the map, or enter your address below and click <strong>Confirm Location</strong>.
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#dc2626]" />
                    <span>
                      Street Address <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    setLocationSource('Address Lookup');
                    setConfirmedLocation(null);
                    if (fieldErrors.address) {
                      setFieldErrors((p) => ({ ...p, address: undefined }));
                    }
                  }}
                  placeholder="House/Building number and street name"
                  className={`w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                    fieldErrors.address
                      ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                      : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                  }`}
                />
                {fieldErrors.address && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.address}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Building className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      Area / Neighborhood <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <input
                  type="text"
                  value={area}
                  onChange={(e) => {
                    setArea(e.target.value);
                    setConfirmedLocation(null);
                    if (fieldErrors.area) {
                      setFieldErrors((p) => ({ ...p, area: undefined }));
                    }
                  }}
                  placeholder="e.g. Downtown, Mission District"
                  className={`w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                    fieldErrors.area
                      ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                      : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                  }`}
                />
                {fieldErrors.area && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.area}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Compass className="h-3.5 w-3.5 text-[#1d4ed8]" />
                    <span>
                      City <span className="text-[#dc2626]">*</span>
                    </span>
                  </span>
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setConfirmedLocation(null);
                    if (fieldErrors.city) {
                      setFieldErrors((p) => ({ ...p, city: undefined }));
                    }
                  }}
                  placeholder="e.g. San Francisco"
                  className={`w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                    fieldErrors.city
                      ? 'border-[#dc2626] focus-visible:border-[#dc2626] focus-visible:ring-[#dc2626]/20'
                      : 'border-slate-200 focus-visible:border-[#1d4ed8] focus-visible:ring-[#1d4ed8]/20'
                  }`}
                />
                {fieldErrors.city && (
                  <p className="mt-1 text-[11px] font-medium text-[#dc2626]">
                    {fieldErrors.city}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span>Nearest Landmark</span>
                  <span className="text-[11px] font-normal text-slate-500">Optional</span>
                </label>
                <input
                  type="text"
                  value={landmark}
                  onChange={(e) => {
                    setLandmark(e.target.value);
                    setConfirmedLocation(null);
                  }}
                  placeholder="e.g. Opposite Metro Station Gate B, Next to City Pharmacy"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                />
              </div>
            </div>

            {/* Clearly Labeled Demo Metro Presets */}
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500">
                Demo Metro Test Pins:
              </span>
              {DEMO_METRO_PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.address}
                  onClick={() => handleUseDemoMetroPreset(preset)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-[#1d4ed8] hover:text-[#1d4ed8]"
                >
                  <Compass className="h-3 w-3" />
                  {preset.area}
                </button>
              ))}
            </div>

            {/* Latitude & Longitude Display + Confirm Location Button */}
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#0b1f3a]">
                  Selected Coordinates ({locationSource})
                </span>
                <span className="font-mono-tabular text-[11px] font-semibold text-[#1d4ed8]">
                  Lat: {lat.toFixed(5)} · Lng: {lng.toFixed(5)}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Latitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={latInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLatInput(val);
                      setLocationSource('Manual Pin');
                      setConfirmedLocation(null);
                      const parsed = Number(val);
                      if (val.trim() && Number.isFinite(parsed) && parsed >= -90 && parsed <= 90) {
                        setLat(parsed);
                        setCenterOnPinTrigger((n) => n + 1);
                        if (fieldErrors.coordinates) {
                          setFieldErrors((p) => ({ ...p, coordinates: undefined }));
                        }
                      }
                    }}
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 transition-colors focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Longitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={lngInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLngInput(val);
                      setLocationSource('Manual Pin');
                      setConfirmedLocation(null);
                      const parsed = Number(val);
                      if (
                        val.trim() &&
                        Number.isFinite(parsed) &&
                        parsed >= -180 &&
                        parsed <= 180
                      ) {
                        setLng(parsed);
                        setCenterOnPinTrigger((n) => n + 1);
                        if (fieldErrors.coordinates) {
                          setFieldErrors((p) => ({ ...p, coordinates: undefined }));
                        }
                      }
                    }}
                    className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 transition-colors focus-visible:border-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/20"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={handleConfirmLocation}
                    className={`inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 ${
                      confirmedLocation
                        ? 'border border-teal-300 bg-teal-50 text-[#0f766e] focus-visible:ring-teal-500/25'
                        : 'bg-[#0d9488] text-white hover:bg-[#0f766e] focus-visible:ring-[#0d9488]/35'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {confirmedLocation ? 'Location Confirmed' : 'Confirm Location'}
                  </button>
                </div>
              </div>
              {fieldErrors.coordinates && (
                <p className="mt-2 text-[11px] font-medium text-[#dc2626]">
                  {fieldErrors.coordinates}
                </p>
              )}
            </div>

            {Object.values(fieldErrors).some(Boolean) && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50/80 px-3.5 py-2 text-xs font-medium text-[#dc2626]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Some required fields need attention before dispatching an ambulance.</span>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldAlert className="h-3.5 w-3.5 text-[#dc2626]" />
                DEMO MODE — Simulated intake, not connected to live 911 PSAP
              </span>
              <button
                type="submit"
                disabled={submitting || sosDispatching || Boolean(pendingConfirmation)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#dc2626] px-6 py-3 text-sm font-bold tracking-wide text-white shadow-sm transition-colors hover:bg-[#b91c1c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dc2626]/40 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>REQUESTING AMBULANCE...</span>
                  </>
                ) : (
                  <>
                    <AmbulanceIcon className="h-4 w-4" />
                    <span>REQUEST AMBULANCE</span>
                  </>
                )}
              </button>
            </div>
          </section>
        </form>

        {/* Right Column: Interactive Location Selection Map & Recent Intakes */}
        <div className="space-y-6 lg:col-span-5 lg:sticky lg:top-6 self-start">

          {/* Interactive Location Selection Map */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                  Interactive Location Selection Map
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Click anywhere on OpenStreetMap or drag the red marker to adjust exact patient position.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDetectCurrentLocation}
                disabled={gpsState === 'requesting'}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-[#1d4ed8] transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
              >
                {gpsState === 'requesting' ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Detecting...</span>
                  </>
                ) : (
                  <>
                    <LocateFixed className="h-3 w-3" />
                    <span>Detect GPS</span>
                  </>
                )}
              </button>
            </div>

            <LeafletMap
              hospitals={state.hospitals}
              ambulances={state.ambulances}
              interactivePinMode={true}
              draggablePin={true}
              customPin={{ lat, lng }}
              customPinLabel={
                locationSource === 'Live Browser GPS'
                  ? 'Detected GPS Location'
                  : 'Selected Patient Location'
              }
              centerOnPinTrigger={centerOnPinTrigger}
              onMapClick={(clickedLat, clickedLng) =>
                handleMarkerMoved(clickedLat, clickedLng, 'click')
              }
              onPinDragEnd={(dragLat, dragLng) =>
                handleMarkerMoved(dragLat, dragLng, 'drag')
              }
              heightClass="h-[340px]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
              <div>
                <div className="flex items-center gap-1.5 font-medium text-[#0b1f3a]">
                  <Move className="h-3.5 w-3.5 text-[#1d4ed8]" />
                  <span>
                    {locationSource} ·{' '}
                    <span className="font-mono-tabular">
                      {lat.toFixed(5)}, {lng.toFixed(5)}
                    </span>
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Drag marker or click map to reposition
                </div>
              </div>

              <button
                type="button"
                onClick={handleConfirmLocation}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  confirmedLocation
                    ? 'border border-teal-300 bg-teal-50 text-[#0f766e]'
                    : 'bg-[#0d9488] text-white hover:bg-[#0f766e]'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                {confirmedLocation ? 'Location Confirmed' : 'Confirm Location'}
              </button>
            </div>
          </div>

          {/* Recent Intakes & Coordinator Verification */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-[#0b1f3a]">
                Recent Emergency Intakes
              </h3>
              <span className="text-[11px] font-medium text-slate-500">
                Showing latest {Math.min(5, state.requests.length)}
              </span>
            </div>

            {queueVerifyMsg && (
              <div
                className={`mb-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  queueVerifyMsg.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-[#dc2626]'
                }`}
              >
                <span>{queueVerifyMsg.text}</span>
                <button
                  type="button"
                  onClick={() => setQueueVerifyMsg(null)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {state.requests.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                No emergency intakes logged yet. Submit a request on the left to start tracking.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {state.requests.slice(0, 5).map((r) => {
                  const isEditingVerify = verifyingRequestId === r.id;
                  const approvalStatus =
                    r.coordinatorApprovalStatus ?? 'Pending Coordinator Review';
                  return (
                    <div key={r.id} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate font-semibold text-[#0b1f3a]">
                            <span className="font-mono-tabular">{r.id}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{r.patientName}</span>
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            <span
                              className={
                                r.severity === 'Critical'
                                  ? 'font-semibold text-[#dc2626]'
                                  : 'text-slate-600'
                              }
                            >
                              {r.severity}
                            </span>{' '}
                            · {r.emergencyType} ({r.requiredSpecialty ?? 'Emergency Physician'}) ·{' '}
                            <span
                              className={
                                approvalStatus === 'Pending Coordinator Review'
                                  ? 'font-semibold text-amber-700'
                                  : 'font-semibold text-emerald-700'
                              }
                            >
                              {approvalStatus}
                            </span>{' '}
                            · Stage {r.stage}/8 · {formatRelativeAge(r.createdAt)}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingVerify) {
                                setVerifyingRequestId(null);
                              } else {
                                setVerifyingRequestId(r.id);
                                setQueueOverrideSpecialty(
                                  r.requiredSpecialty ?? 'Emergency Physician'
                                );
                              }
                            }}
                            className="rounded-md border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                          >
                            {isEditingVerify ? 'Close' : 'Verify'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigateModule('recommendations', r.id)}
                            className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-[#1d4ed8] transition-colors hover:bg-blue-50 whitespace-nowrap"
                          >
                            AI Match
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigateModule('tracking', r.id)}
                            className="rounded-md bg-[#0b1f3a] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#163661] whitespace-nowrap"
                          >
                            Track
                          </button>
                        </div>
                      </div>

                      {isEditingVerify && (
                        <div className="mt-2.5 space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-[#0b1f3a]">
                              Coordinator Specialty Verification ({r.id})
                            </span>
                            <span className="text-slate-500">
                              Current: {r.requiredSpecialty ?? 'Emergency Physician'} ({approvalStatus})
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              value={queueOverrideSpecialty}
                              onChange={(e) =>
                                setQueueOverrideSpecialty(e.target.value as MedicalSpecialty)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-[#0b1f3a]"
                            >
                              {ALL_MEDICAL_SPECIALTIES.map((spec) => (
                                <option key={spec} value={spec}>
                                  {spec}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={queueVerifyNote}
                              onChange={(e) => setQueueVerifyNote(e.target.value)}
                              placeholder="Optional coordinator note..."
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-[#0b1f3a]"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={queueVerifyBusy}
                              onClick={() => void handleVerifyQueueRequest(r, 'Verified')}
                              className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <UserCheck className="h-3 w-3" />
                              Verify Current
                            </button>
                            <button
                              type="button"
                              disabled={queueVerifyBusy}
                              onClick={() => void handleVerifyQueueRequest(r, 'Overridden')}
                              className="inline-flex items-center gap-1 rounded-md bg-[#1d4ed8] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                            >
                              Override Specialty
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pre-Submission Confirmation Step Modal */}
      {pendingConfirmation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-emergency-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) {
              setPendingConfirmation(null);
              setModalErrorMsg(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-[#0b1f3a] px-6 py-4 text-white">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#dc2626] text-white">
                  <Siren className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-200">
                    Confirm Emergency Request
                  </div>
                  <h3 id="confirm-emergency-title" className="text-base font-bold">
                    Verify Patient &amp; Location Before Dispatch
                  </h3>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setPendingConfirmation(null);
                  setModalErrorMsg(null);
                }}
                aria-label="Close confirmation dialog"
                className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              {modalErrorMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#dc2626]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Request failed: {modalErrorMsg}. Nothing was submitted—review details or retry.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Patient</div>
                  <div className="mt-0.5 font-bold text-[#0b1f3a]">
                    {pendingConfirmation.patientName}
                  </div>
                  <div className="mt-0.5 text-slate-600">
                    Age {pendingConfirmation.patientAge} · {pendingConfirmation.gender}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Contact Numbers</div>
                  <div className="font-mono-tabular mt-0.5 font-semibold text-[#0b1f3a]">
                    {pendingConfirmation.contactNumber}
                  </div>
                  {pendingConfirmation.alternateContactNumber && (
                    <div className="font-mono-tabular mt-0.5 text-slate-600">
                      Alt: {pendingConfirmation.alternateContactNumber}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-red-200/80 bg-red-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">
                      Emergency Category, Specialist &amp; Severity
                    </div>
                    <div className="mt-0.5 font-bold text-[#0b1f3a]">
                      {pendingConfirmation.emergencyType} · {pendingConfirmation.requiredSpecialty}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {pendingConfirmation.coordinatorVerified
                        ? `Coordinator Verified (${pendingConfirmation.coordinatorName ?? 'Dispatch Coordinator'})`
                        : 'Pending Coordinator Verification'}
                    </div>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-[11px] font-bold text-white ${
                      pendingConfirmation.severity === 'Critical'
                        ? 'bg-[#dc2626]'
                        : pendingConfirmation.severity === 'High'
                          ? 'bg-[#1d4ed8]'
                          : 'bg-[#0b1f3a]'
                    }`}
                  >
                    {pendingConfirmation.severity} Priority
                  </span>
                </div>
                {pendingConfirmation.notes && (
                  <div className="mt-2 border-t border-red-100 pt-2 text-[11px] text-slate-700">
                    <span className="font-semibold">Notes: </span>
                    {pendingConfirmation.notes}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[#1d4ed8]">
                    Selected Incident Location
                  </div>
                  <span className="text-[11px] font-medium text-slate-600">
                    {pendingConfirmation.locationExplicitlyConfirmed
                      ? 'Location Confirmed'
                      : 'Active Map / Address Selection'}
                  </span>
                </div>
                <div className="mt-1 font-semibold text-[#0b1f3a]">
                  {pendingConfirmation.locationLabel}
                </div>
                {pendingConfirmation.landmark && (
                  <div className="mt-0.5 text-[11px] text-slate-600">
                    Landmark: {pendingConfirmation.landmark}
                  </div>
                )}
                <div className="font-mono-tabular mt-1 text-[11px] text-slate-600">
                  Coordinates: {pendingConfirmation.lat.toFixed(5)},{' '}
                  {pendingConfirmation.lng.toFixed(5)} ({pendingConfirmation.locationSource})
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setPendingConfirmation(null);
                    setModalErrorMsg(null);
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  Back &amp; Edit
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={executeConfirmedSubmit}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#dc2626] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Submitting Emergency Request...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Confirm &amp; Request Ambulance</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
