import type {
  Hospital,
  HospitalAcceptanceRequest,
  HospitalAcceptanceWorkflowStatus,
  HospitalSuitabilityLabel,
  MedicalSpecialty,
  SpecialistAvailabilityState,
  Ambulance,
  AmbulanceAssignmentRecord,
  AmbulanceCategory,
  AmbulanceEquipmentOption,
  EmergencyRequest,
  FacilityCheckResult,
  HospitalRecommendation,
  AmbulanceRecommendation,
  AlternativeHospitalPreview,
  JourneyMilestoneKey,
  JourneyMilestoneRecord,
  JourneyStageItem,
  Module4EvaluationResult,
  Module5EvaluationResult,
  Module6OptimizationResult,
  Module7TrackingPayload,
  PatientPickupTrackingStatus,
  RequiredBedOption,
  RequiredFacilityOption,
  RouteDeviationStatus,
  RouteLeg,
  RouteLegOptimization,
  RouteNavigationStep,
  RouteOption,
  SeverityLevel,
  TrackingNotification,
  TrackingNotificationRole,
  TrackingRole,
  TrackingTransitionAction,
  TrafficStatusSummary,
  WeightedFactorSubscore,
} from '../src/types/mediroute.ts';
import {
  deriveHospitalCapabilityFlags,
  deriveHospitalSpecialists,
  getSpecialtyMappingForEmergency,
  normalizeAmbulanceCategory,
  normalizeEmergencyTypeKey,
} from '../src/lib/specialties.ts';
import { recordRouteDeviationEvent, STALE_THRESHOLD_MINUTES } from './db.ts';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export function estimateUrbanTravelMinutes(distanceKm: number): number {
  // Assumes urban emergency corridor factor (1.32x road distance at ~34 km/h average)
  const roadKm = distanceKm * 1.32;
  return Math.max(2, Math.round((roadKm / 34) * 60));
}

export function rankHospitalsForRequest(
  request: EmergencyRequest,
  hospitals: Hospital[]
): HospitalRecommendation[] {
  const nowMs = Date.now();

  const recommendations = hospitals.map((hospital): HospitalRecommendation => {
    const hasValidCoords =
      Number.isFinite(hospital.lat) &&
      Number.isFinite(hospital.lng) &&
      hospital.lat >= -90 &&
      hospital.lat <= 90 &&
      hospital.lng >= -180 &&
      hospital.lng <= 180;

    const distanceKm = hasValidCoords
      ? haversineKm(request.lat, request.lng, hospital.lat, hospital.lng)
      : 999;
    const estimatedArrivalMinutes = hasValidCoords ? estimateUrbanTravelMinutes(distanceKm) : 999;

    const lastUpdatedMs = new Date(hospital.lastUpdated).getTime();
    const hasValidTimestamp = Number.isFinite(lastUpdatedMs);
    const staleMinutes = hasValidTimestamp
      ? Math.max(0, Math.round((nowMs - lastUpdatedMs) / 60_000))
      : 999;
    const isStaleBedData = !hasValidTimestamp || staleMinutes >= STALE_THRESHOLD_MINUTES;
    const isDemoData = hospital.isDemo !== false;

    const emergencyDeptStatus =
      hospital.acceptanceStatus === 'Accepting'
        ? 'Available'
        : hospital.acceptanceStatus === 'Conditional'
          ? 'Busy'
          : 'Unavailable';

    const requiredBedType = request.requiredBedType;
    const requiredTotalBeds =
      requiredBedType === 'ICU' ? hospital.totalIcuBeds : hospital.totalGeneralBeds;
    const availableBedCount =
      requiredBedType === 'ICU' ? hospital.availableIcuBeds : hospital.availableGeneralBeds;

    const isMissingCapacity = !Number.isFinite(requiredTotalBeds) || requiredTotalBeds <= 0;
    const isUnavailableData =
      isMissingCapacity || hospital.acceptanceStatus === 'Diverting' || !hasValidCoords;

    // 1. Distance & Travel Time (30 pts max): 0 km -> 30, 12+ km -> 0
    const distancePoints = hasValidCoords
      ? Math.max(0, Math.round(30 * Math.max(0, 1 - distanceKm / 12)))
      : 0;

    // 2. Bed Availability (25 pts max) — stale or unavailable beds cannot earn full points
    let rawBedPoints = 0;
    if (!isUnavailableData) {
      if (availableBedCount >= 5) rawBedPoints = 25;
      else if (availableBedCount >= 3) rawBedPoints = 21;
      else if (availableBedCount === 2) rawBedPoints = 16;
      else if (availableBedCount === 1) rawBedPoints = 10;
    }
    const bedPoints = isStaleBedData ? Math.round(rawBedPoints * 0.4) : rawBedPoints;

    // 3. Facility Match (25 pts max)
    const reqFacs = request.requiredFacilities.length > 0 ? request.requiredFacilities : ['Emergency Care'];
    const matchedFacilities = reqFacs.filter((f) => hospital.facilities.includes(f));
    const missingFacilities = reqFacs.filter((f) => !hospital.facilities.includes(f));
    const facilityRatio = matchedFacilities.length / reqFacs.length;
    const facilityMatchPercent = Math.round(facilityRatio * 100);
    const facilityPoints = Math.round(facilityRatio * 25);

    // 4. Hospital Readiness & Freshness (20 pts max)
    let readinessPoints = 0;
    if (hospital.acceptanceStatus === 'Accepting') readinessPoints += 10;
    else if (hospital.acceptanceStatus === 'Conditional') readinessPoints += 5;

    if (hospital.receivingCapability === 'Full Trauma & ALS') readinessPoints += 5;
    else if (hospital.receivingCapability === 'Cardiac & Stroke Priority') readinessPoints += 4;
    else if (hospital.receivingCapability === 'Standard ER & BLS') readinessPoints += 2;

    if (!isStaleBedData && !isUnavailableData) readinessPoints += 5;
    readinessPoints = Math.min(20, readinessPoints);

    const isConfirmedForThisRequest =
      request.selectedHospitalId === hospital.id && request.hospitalAcceptanceConfirmed;

    const hasConfirmedAvailability =
      !isStaleBedData &&
      !isUnavailableData &&
      availableBedCount > 0 &&
      (isConfirmedForThisRequest || hospital.acceptanceStatus === 'Accepting');

    const totalScore = Math.min(
      100,
      distancePoints + bedPoints + facilityPoints + readinessPoints
    );

    const explanations: string[] = [];
    explanations.push(
      hasValidCoords
        ? `${distanceKm} km away (~${estimatedArrivalMinutes} min estimated drive) scoring ${distancePoints}/30 for proximity.`
        : 'Hospital coordinates are unavailable or invalid (0/30 proximity score).'
    );
    if (isUnavailableData) {
      explanations.push(
        hospital.acceptanceStatus === 'Diverting'
          ? 'Emergency department is Unavailable / Diverting — cannot treat as confirmed bed capacity (0/25 bed score).'
          : `No ${requiredBedType} bed capacity reported on record (0/25 bed score).`
      );
    } else if (isStaleBedData) {
      explanations.push(
        `Reported ${availableBedCount} ${requiredBedType} bed${availableBedCount === 1 ? '' : 's'}, but telemetry is ${staleMinutes} min old (stale — downgraded to ${bedPoints}/25; availability NOT confirmed).`
      );
    } else if (availableBedCount > 0) {
      explanations.push(
        `${availableBedCount} ${requiredBedType} bed${availableBedCount === 1 ? '' : 's'} reported available (${bedPoints}/25 bed score).`
      );
    } else {
      explanations.push(
        `0 ${requiredBedType} beds currently open — requires diversion clearance (0/25 bed score).`
      );
    }
    explanations.push(
      `Matches ${matchedFacilities.length}/${reqFacs.length} required capabilities (${matchedFacilities.join(', ') || 'Basic ER'}).`
    );
    if (isStaleBedData) {
      explanations.push(
        `Warning: Hospital availability was last updated ${staleMinutes} min ago; do not assume live capacity without direct ER desk confirmation.`
      );
    } else if (isConfirmedForThisRequest) {
      explanations.push(`Hospital ER desk has explicitly confirmed acceptance for ${request.id}.`);
    } else {
      explanations.push(
        `ED Status: ${emergencyDeptStatus} (${hospital.acceptanceStatus}) · Source: ${
          isDemoData ? 'Demo Data (simulated record)' : 'Registered Facility Record'
        }.`
      );
    }

    const readinessStatus = isUnavailableData
      ? 'Unavailable / Diverting'
      : isStaleBedData
        ? 'Unconfirmed (Stale Data)'
        : isConfirmedForThisRequest
          ? 'Acceptance Confirmed'
          : `${hospital.acceptanceStatus} (${emergencyDeptStatus})`;

    return {
      hospital,
      distanceKm,
      estimatedArrivalMinutes,
      availableBedType: requiredBedType,
      availableBedCount,
      facilityMatchPercent,
      matchedFacilities,
      missingFacilities,
      readinessStatus,
      emergencyDeptStatus,
      isStaleBedData,
      isUnavailableData,
      isDemoData,
      hasConfirmedAvailability,
      staleMinutes,
      lastUpdated: hospital.lastUpdated,
      score: totalScore,
      scoreBreakdown: {
        distancePoints,
        bedPoints,
        facilityPoints,
        readinessPoints,
      },
      explanations,
      clinicalDisclaimer:
        'Advisory weighted score for dispatch coordination only; not clinically validated.',
    };
  });

  return recommendations.sort((a, b) => b.score - a.score);
}

export function rankAmbulancesForRequest(
  request: EmergencyRequest,
  ambulances: Ambulance[]
): AmbulanceRecommendation[] {
  const available = ambulances.filter((a) => a.status === 'Available');

  const ranked = available.map((amb): AmbulanceRecommendation => {
    const distanceKm = haversineKm(request.lat, request.lng, amb.lat, amb.lng);
    const estimatedArrivalMinutes = estimateUrbanTravelMinutes(distanceKm);

    let typeBonus = 0;
    let typeReason = 'Standard response capability';

    if (request.emergencyType === 'Cardiac Emergency') {
      if (amb.type === 'Cardiac Care Unit') {
        typeBonus = 30;
        typeReason = 'Dedicated Cardiac Care telemetry & defibrillation unit';
      } else if (amb.type === 'MICU (Mobile ICU)' || amb.type === 'ALS (Advanced Life Support)') {
        typeBonus = 24;
        typeReason = 'ALS/MICU equipped for cardiac stabilization';
      } else {
        typeBonus = 8;
        typeReason = 'BLS unit (ALS/Cardiac unit preferred for cardiac emergencies)';
      }
    } else if (request.severity === 'Critical' || request.severity === 'High') {
      if (amb.type === 'MICU (Mobile ICU)' || amb.type === 'ALS (Advanced Life Support)') {
        typeBonus = 28;
        typeReason = `${amb.type} matches ${request.severity} acuity`;
      } else if (amb.type === 'Cardiac Care Unit') {
        typeBonus = 22;
        typeReason = 'Advanced monitoring capable';
      } else {
        typeBonus = 10;
        typeReason = 'BLS unit; ALS/MICU preferred for high acuity';
      }
    } else {
      typeBonus = amb.type === 'BLS (Basic Life Support)' ? 25 : 22;
      typeReason = 'Appropriate equipment match for moderate/low acuity';
    }

    const proximityScore = Math.max(0, Math.round(70 * Math.max(0, 1 - distanceKm / 10)));
    const suitabilityScore = Math.min(100, proximityScore + typeBonus);

    return {
      ambulance: amb,
      distanceKm,
      estimatedArrivalMinutes,
      suitabilityScore,
      reason: `${distanceKm} km away (~${estimatedArrivalMinutes} min est.) · ${typeReason}`,
    };
  });

  return ranked.sort((a, b) => b.suitabilityScore - a.suitabilityScore);
}

export async function computeRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<RouteLeg> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'MediRoute-Demo/1.0' },
    });
    clearTimeout(timer);

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.includes('json')) {
      const data = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      const route = data.routes?.[0];
      if (data.code === 'Ok' && route?.geometry?.coordinates?.length) {
        const coordinates: [number, number][] = route.geometry.coordinates.map(([lng, lat]) => [
          lat,
          lng,
        ]);
        return {
          coordinates,
          distanceKm: Number((route.distance / 1000).toFixed(2)),
          durationMinutes: Math.max(2, Math.round(route.duration / 60)),
          source: 'OSRM OpenStreetMap Road Network (Estimated — Not Live Traffic)',
        };
      }
    }
  } catch {
    clearTimeout(timer);
  }

  // Deterministic multi-waypoint urban grid fallback if OSRM is unreachable
  const directKm = haversineKm(fromLat, fromLng, toLat, toLng);
  const midLat = (fromLat + toLat) / 2;
  const midLng = (fromLng + toLng) / 2;
  const offsetLat = (toLng - fromLng) * 0.12;
  const offsetLng = (fromLat - toLat) * 0.12;

  const coordinates: [number, number][] = [
    [fromLat, fromLng],
    [(fromLat + midLat) / 2 + offsetLat * 0.5, (fromLng + midLng) / 2 + offsetLng * 0.5],
    [midLat + offsetLat, midLng + offsetLng],
    [(midLat + toLat) / 2 + offsetLat * 0.4, (midLng + toLng) / 2 + offsetLng * 0.4],
    [toLat, toLng],
  ];

  const roadKm = Number((directKm * 1.32).toFixed(2));
  return {
    coordinates,
    distanceKm: roadKm,
    durationMinutes: estimateUrbanTravelMinutes(directKm),
    source: 'Estimated Road Corridor (Offline Fallback — Not Live Traffic)',
  };
}

function isValidCoordPair(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export async function fetchOsrmRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  timeoutMs = 3200
): Promise<{ available: boolean; leg: RouteLeg | null; reason?: string }> {
  if (!isValidCoordPair(fromLat, fromLng) || !isValidCoordPair(toLat, toLng)) {
    return { available: false, leg: null, reason: 'Invalid origin or destination coordinates' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'MediRoute-Demo/1.0' },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { available: false, leg: null, reason: `OSRM HTTP ${res.status}` };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('json')) {
      return {
        available: false,
        leg: null,
        reason: `OSRM returned non-JSON content-type (${contentType || 'unknown'})`,
      };
    }

    const data = (await res.json()) as {
      code?: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry?: { coordinates?: [number, number][] };
      }>;
    };
    const route = data.routes?.[0];
    if (data.code === 'Ok' && route?.geometry?.coordinates?.length) {
      const coordinates: [number, number][] = route.geometry.coordinates.map(([lng, lat]) => [
        lat,
        lng,
      ]);
      return {
        available: true,
        leg: {
          coordinates,
          distanceKm: Number((route.distance / 1000).toFixed(2)),
          durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          source: 'OSRM OpenStreetMap Road Network (Estimated — Not Live Traffic)',
        },
      };
    }

    return { available: false, leg: null, reason: 'OSRM returned no drivable route' };
  } catch {
    clearTimeout(timer);
    return { available: false, leg: null, reason: 'OSRM routing service unreachable' };
  }
}

function checkRequiredFacility(
  facility: RequiredFacilityOption,
  hospital: Hospital
): FacilityCheckResult {
  const facs = Array.isArray(hospital.facilities) ? hospital.facilities : [];
  const flags = deriveHospitalCapabilityFlags(hospital);
  const hasCapacityRecord =
    Number.isFinite(hospital.totalGeneralBeds) &&
    Number.isFinite(hospital.totalIcuBeds) &&
    (hospital.totalGeneralBeds > 0 || hospital.totalIcuBeds > 0);

  if (facs.length === 0 && !hasCapacityRecord) {
    return {
      facility,
      status: 'Unknown',
      detail: 'Facility registry information is unavailable for this hospital.',
    };
  }

  switch (facility) {
    case 'Emergency Department': {
      if (hospital.acceptanceStatus === 'Diverting') {
        return {
          facility,
          status: 'Missing',
          detail: 'Emergency Department is currently Unavailable / Diverting.',
        };
      }
      if (
        facs.some((f) => ['Emergency Care', 'Surgical ER', 'Trauma Level I'].includes(f)) ||
        hospital.acceptanceStatus === 'Accepting' ||
        hospital.acceptanceStatus === 'Conditional'
      ) {
        return {
          facility,
          status: 'Available',
          detail:
            hospital.acceptanceStatus === 'Accepting'
              ? 'Emergency Department open and accepting arrivals.'
              : 'Emergency Department open (Busy / Conditional intake).',
        };
      }
      return { facility, status: 'Unknown', detail: 'Emergency Department status unknown.' };
    }
    case 'ICU': {
      if (!Number.isFinite(hospital.totalIcuBeds)) {
        return { facility, status: 'Unknown', detail: 'ICU capacity data missing.' };
      }
      if (
        flags.icuAvailable ||
        hospital.totalIcuBeds > 0 ||
        facs.some((f) => ['Ventilator ICU', 'Cardiac ICU', 'Neuro ICU'].includes(f))
      ) {
        return {
          facility,
          status: 'Available',
          detail: `ICU unit on record (${hospital.availableIcuBeds}/${hospital.totalIcuBeds} ICU beds open).`,
        };
      }
      return { facility, status: 'Missing', detail: 'No ICU facility reported on record.' };
    }
    case 'Cardiac Care': {
      if (
        flags.cardiacIcu ||
        facs.some((f) => ['Cath Lab', 'Cardiac ICU'].includes(f)) ||
        hospital.receivingCapability === 'Cardiac & Stroke Priority'
      ) {
        return {
          facility,
          status: 'Available',
          detail: `Cardiac ICU / Cath Lab capabilities on record.`,
        };
      }
      return { facility, status: 'Missing', detail: 'Cath Lab / Cardiac ICU not listed.' };
    }
    case 'Trauma Care': {
      if (
        flags.traumaCentre ||
        facs.some((f) => ['Trauma Level I', 'Surgical ER'].includes(f)) ||
        hospital.receivingCapability === 'Full Trauma & ALS'
      ) {
        return {
          facility,
          status: 'Available',
          detail: `Trauma Centre & Surgical capabilities on record.`,
        };
      }
      return { facility, status: 'Missing', detail: 'Trauma Level I / Surgical ER not listed.' };
    }
    case 'Stroke Care': {
      if (flags.neuroIcu || facs.some((f) => ['Stroke Center', 'Neuro ICU'].includes(f))) {
        return {
          facility,
          status: 'Available',
          detail: `Stroke Center & Neuro ICU capabilities on record.`,
        };
      }
      return { facility, status: 'Missing', detail: 'Stroke Center / Neuro ICU not listed.' };
    }
    case 'Ventilator Support': {
      if (
        flags.ventilatorAvailable ||
        facs.some((f) => ['Ventilator ICU', 'Pulmonary Care'].includes(f))
      ) {
        return {
          facility,
          status: 'Available',
          detail: `Ventilator / respiratory support on record.`,
        };
      }
      return {
        facility,
        status: 'Missing',
        detail: 'Ventilator ICU / Pulmonary Care not listed.',
      };
    }
    case 'Dialysis Facility': {
      if (flags.dialysisFacility || facs.some((f) => f.toLowerCase().includes('dialysis'))) {
        return {
          facility,
          status: 'Available',
          detail: 'Emergency Dialysis / Nephrology support on record.',
        };
      }
      return { facility, status: 'Missing', detail: 'Dialysis facility not listed.' };
    }
    case 'CT / MRI': {
      if (flags.ctScan || flags.mriFacility || facs.some((f) => f.toLowerCase().includes('ct'))) {
        const mods = [flags.ctScan ? 'CT Scan' : null, flags.mriFacility ? 'MRI' : null]
          .filter(Boolean)
          .join(' & ');
        return {
          facility,
          status: 'Available',
          detail: `${mods || 'CT/MRI 24x7'} imaging facility available.`,
        };
      }
      return { facility, status: 'Missing', detail: 'CT Scan / MRI facility not listed.' };
    }
    case 'Emergency Surgery': {
      if (flags.emergencySurgery || facs.some((f) => f.toLowerCase().includes('surgical'))) {
        return {
          facility,
          status: 'Available',
          detail: '24x7 Emergency Surgery theatre available.',
        };
      }
      return { facility, status: 'Missing', detail: 'Emergency Surgery capability not listed.' };
    }
    case 'Burn Care': {
      if (flags.burnUnit || facs.some((f) => f.toLowerCase().includes('burn'))) {
        return {
          facility,
          status: 'Available',
          detail: 'Specialized Burn Unit & resuscitation care on record.',
        };
      }
      return { facility, status: 'Missing', detail: 'Dedicated Burn Unit not listed.' };
    }
    case 'Obstetric Emergency': {
      if (flags.obstetricsEmergency || facs.some((f) => f.toLowerCase().includes('obstetric'))) {
        return {
          facility,
          status: 'Available',
          detail: 'Obstetric Emergency & maternal theatre on record.',
        };
      }
      return { facility, status: 'Missing', detail: 'Obstetric Emergency unit not listed.' };
    }
    case 'Pediatric Care': {
      if (flags.pediatricIcu || facs.some((f) => f.toLowerCase().includes('pediatric'))) {
        return {
          facility,
          status: 'Available',
          detail: 'Pediatric / Neonatal ICU support on record.',
        };
      }
      return { facility, status: 'Missing', detail: 'Pediatric / Neonatal ICU not listed.' };
    }
    default:
      return { facility, status: 'Unknown', detail: 'Unknown facility requirement.' };
  }
}

export function inferModule4Defaults(
  emergencyType: string,
  severity: SeverityLevel,
  overrideSpecialty?: MedicalSpecialty
): {
  requiredBedType: RequiredBedOption;
  requiredFacilities: RequiredFacilityOption[];
  requiredSpecialty: MedicalSpecialty;
} {
  const mapping = getSpecialtyMappingForEmergency(emergencyType, severity, overrideSpecialty);
  return {
    requiredBedType: mapping.recommendedModule4Bed,
    requiredFacilities: mapping.mandatoryFacilities,
    requiredSpecialty: mapping.specialist,
  };
}

export async function evaluateHospitalsForRequirements(params: {
  request: EmergencyRequest;
  patientName?: string;
  patientLat?: number | null;
  patientLng?: number | null;
  locationLabel?: string;
  emergencyType?: string;
  severity?: SeverityLevel;
  requiredSpecialty?: MedicalSpecialty;
  requiredBedType?: RequiredBedOption;
  requiredFacilities?: RequiredFacilityOption[];
  hospitals: Hospital[];
  acceptanceRequests: HospitalAcceptanceRequest[];
}): Promise<Module4EvaluationResult> {
  const {
    request,
    hospitals,
    acceptanceRequests,
  } = params;

  const patientName = params.patientName?.trim() || request.patientName;
  const emergencyType = params.emergencyType?.trim() || request.emergencyType;
  const severity = params.severity ?? request.severity;
  const targetSpecialtyInput = params.requiredSpecialty ?? request.requiredSpecialty;
  const defaults = inferModule4Defaults(emergencyType, severity, targetSpecialtyInput);
  const requiredSpecialty = params.requiredSpecialty ?? defaults.requiredSpecialty;
  const requiredBedType = params.requiredBedType ?? defaults.requiredBedType;
  const requiredFacilities: RequiredFacilityOption[] =
    params.requiredFacilities && params.requiredFacilities.length > 0
      ? params.requiredFacilities
      : defaults.requiredFacilities;

  const patientLat = params.patientLat !== undefined ? params.patientLat : request.lat;
  const patientLng = params.patientLng !== undefined ? params.patientLng : request.lng;
  const patientCoordsValid = isValidCoordPair(patientLat, patientLng);
  const locationLabel = params.locationLabel?.trim() || request.locationLabel;

  // Query OSRM in parallel only when patient coordinates are valid
  const routeMap = new Map<string, { available: boolean; leg: RouteLeg | null; reason?: string }>();
  if (patientCoordsValid) {
    await Promise.all(
      hospitals.map(async (h) => {
        if (!isValidCoordPair(h.lat, h.lng)) {
          routeMap.set(h.id, { available: false, leg: null, reason: 'Invalid hospital coordinates' });
          return;
        }
        const res = await fetchOsrmRoute(patientLat as number, patientLng as number, h.lat, h.lng);
        routeMap.set(h.id, res);
      })
    );
  }

  const osrmServiceAvailable = Array.from(routeMap.values()).some((r) => r.available);
  const nowMs = Date.now();

  const evaluated = hospitals.map((hospital): HospitalRecommendation => {
    const hasValidHospitalCoords = isValidCoordPair(hospital.lat, hospital.lng);
    const straightLineDistanceKm =
      patientCoordsValid && hasValidHospitalCoords
        ? haversineKm(patientLat as number, patientLng as number, hospital.lat, hospital.lng)
        : null;

    const routeResult = routeMap.get(hospital.id);
    const routeAvailable = Boolean(routeResult?.available && routeResult.leg);
    const roadDistanceKm = routeAvailable ? routeResult!.leg!.distanceKm : null;
    const roadDurationMinutes = routeAvailable ? routeResult!.leg!.durationMinutes : null;
    const routeSource = routeAvailable ? routeResult!.leg!.source : routeResult?.reason ?? null;

    const lastUpdatedMs = new Date(hospital.lastUpdated).getTime();
    const hasValidTimestamp = Number.isFinite(lastUpdatedMs);
    const staleMinutes = hasValidTimestamp
      ? Math.max(0, Math.round((nowMs - lastUpdatedMs) / 60_000))
      : 999;
    const isStaleBedData = !hasValidTimestamp || staleMinutes >= STALE_THRESHOLD_MINUTES;
    const isDemoData = hospital.isDemo !== false;

    const emergencyDeptStatus =
      hospital.acceptanceStatus === 'Accepting'
        ? 'Available'
        : hospital.acceptanceStatus === 'Conditional'
          ? 'Busy'
          : 'Unavailable';

    // Determine required bed numbers strictly from Module 3 fields
    const mappedLegacyBedType = requiredBedType === 'ICU Bed' ? 'ICU' : 'General';
    let requiredTotalBeds = 0;
    let availableBedCount = 0;
    let bedLabel = '';

    if (requiredBedType === 'ICU Bed') {
      requiredTotalBeds = hospital.totalIcuBeds;
      availableBedCount = hospital.availableIcuBeds;
      bedLabel = 'ICU Bed';
    } else if (requiredBedType === 'General Bed') {
      requiredTotalBeds = hospital.totalGeneralBeds;
      availableBedCount = hospital.availableGeneralBeds;
      bedLabel = 'General Bed';
    } else {
      requiredTotalBeds = hospital.totalGeneralBeds + hospital.totalIcuBeds;
      availableBedCount = hospital.availableGeneralBeds + hospital.availableIcuBeds;
      bedLabel =
        requiredBedType === 'Emergency Stabilization'
          ? 'Emergency Stabilization Capacity'
          : 'Any Open Bed';
    }

    const hasValidCapacityNumbers =
      Number.isFinite(requiredTotalBeds) &&
      Number.isFinite(availableBedCount) &&
      requiredTotalBeds > 0 &&
      availableBedCount >= 0 &&
      availableBedCount <= requiredTotalBeds;

    // Acceptance workflow status (kept separate from recommendation score!)
    const accRecord =
      acceptanceRequests.find(
        (a) => a.requestId === request.id && a.hospitalId === hospital.id
      ) ?? null;

    let acceptanceWorkflowStatus: HospitalAcceptanceWorkflowStatus = 'Not Contacted';
    if (accRecord) {
      acceptanceWorkflowStatus = accRecord.status;
    } else if (request.selectedHospitalId === hospital.id) {
      acceptanceWorkflowStatus = request.hospitalAcceptanceConfirmed
        ? 'Accepted'
        : 'Acceptance Pending';
    }

    // Required facility checks
    const facilityChecks = requiredFacilities.map((fac) => checkRequiredFacility(fac, hospital));
    const matchedFacilities = facilityChecks
      .filter((c) => c.status === 'Available')
      .map((c) => c.facility);
    const missingFacilities = facilityChecks
      .filter((c) => c.status === 'Missing')
      .map((c) => c.facility);
    const unknownFacilities = facilityChecks
      .filter((c) => c.status === 'Unknown')
      .map((c) => c.facility);
    const facilityMatchPercent =
      requiredFacilities.length > 0
        ? Math.round((matchedFacilities.length / requiredFacilities.length) * 100)
        : 100;

    // Specialist availability evaluation
    const hospitalSpecs = deriveHospitalSpecialists(hospital);
    const rawSpecStatus = hospital.specialistAvailabilityStatus?.[requiredSpecialty];
    const specialistStatus: SpecialistAvailabilityState =
      rawSpecStatus ??
      (hospitalSpecs.includes(requiredSpecialty)
        ? hospital.acceptanceStatus === 'Diverting'
          ? 'Unavailable'
          : 'Available'
        : requiredSpecialty === 'Emergency Physician' && hospital.acceptanceStatus !== 'Diverting'
          ? 'Available'
          : 'Unavailable');
    const specialtyMatch = specialistStatus === 'Available' || specialistStatus === 'On Call';

    // Determine suitability gatekeeping label
    const confirmedZeroBeds = hasValidCapacityNumbers && availableBedCount === 0;
    const isDiverting = hospital.acceptanceStatus === 'Diverting';
    const isRejected =
      acceptanceWorkflowStatus === 'Rejected' || acceptanceWorkflowStatus === 'Unable to Contact';

    let suitabilityLabel: HospitalSuitabilityLabel;
    if (isDiverting || confirmedZeroBeds || isRejected) {
      suitabilityLabel = 'Not Suitable';
    } else if (
      !patientCoordsValid ||
      !hasValidHospitalCoords ||
      !hasValidCapacityNumbers ||
      isStaleBedData
    ) {
      suitabilityLabel = 'Availability Unconfirmed';
    } else if (
      requiredFacilities.length > 0 &&
      matchedFacilities.length === 0 &&
      unknownFacilities.length === 0
    ) {
      suitabilityLabel = 'Not Suitable';
    } else if (
      !specialtyMatch ||
      missingFacilities.length > 0 ||
      unknownFacilities.length > 0 ||
      hospital.acceptanceStatus === 'Conditional'
    ) {
      suitabilityLabel = 'Partially Suitable';
    } else {
      suitabilityLabel = 'Suitable';
    }

    // Score calculability: NEVER fabricate a score when data is unconfirmed/stale/invalid or unsuitable
    const scoreCalculable =
      (suitabilityLabel === 'Suitable' || suitabilityLabel === 'Partially Suitable') &&
      patientCoordsValid &&
      hasValidHospitalCoords &&
      hasValidCapacityNumbers &&
      !isStaleBedData;

    // Factor 1: Bed Availability (30%) -> normalized 0-100
    const openRatio = hasValidCapacityNumbers ? availableBedCount / requiredTotalBeds : 0;
    const bedNorm = hasValidCapacityNumbers
      ? Math.min(
          100,
          Math.round(Math.min(1, availableBedCount / 6) * 70 + Math.min(1, openRatio / 0.25) * 30)
        )
      : null;

    // Factor 2: Required Emergency Facilities & Specialist Support (25%) -> normalized 0-100
    const specialistFactor =
      specialistStatus === 'Available' ? 100 : specialistStatus === 'On Call' ? 75 : 20;
    const facNorm = Math.round(facilityMatchPercent * 0.7 + specialistFactor * 0.3);

    // Factor 3: Estimated Travel Time (20%) -> normalized 0-100 ONLY when OSRM route succeeded
    const travelNorm =
      routeAvailable && roadDurationMinutes !== null
        ? Math.max(0, Math.round(100 * Math.max(0, 1 - roadDurationMinutes / 45)))
        : null;

    // Factor 4: Distance (15%) -> normalized 0-100 using road distance if available else straight-line Haversine
    const effectiveDistanceKm = roadDistanceKm ?? straightLineDistanceKm;
    const distNorm =
      effectiveDistanceKm !== null
        ? Math.max(0, Math.round(100 * Math.max(0, 1 - effectiveDistanceKm / 15)))
        : null;

    // Factor 5: Hospital Acceptance Confirmation (10%) -> normalized 0-100
    let accNorm = 25;
    if (acceptanceWorkflowStatus === 'Accepted') accNorm = 100;
    else if (
      acceptanceWorkflowStatus === 'Acceptance Requested' ||
      acceptanceWorkflowStatus === 'Acceptance Pending'
    )
      accNorm = 50;
    else if (acceptanceWorkflowStatus === 'Not Contacted') {
      accNorm = hospital.acceptanceStatus === 'Accepting' ? 25 : 10;
    } else {
      accNorm = 0;
    }

    let verifiedScore: number | null = null;
    let bedWeighted = 0;
    let facWeighted = 0;
    let travelWeighted = 0;
    let distWeighted = 0;
    let accWeighted = 0;

    if (scoreCalculable && bedNorm !== null && distNorm !== null) {
      if (travelNorm !== null) {
        bedWeighted = Number((bedNorm * 0.3).toFixed(1));
        facWeighted = Number((facNorm * 0.25).toFixed(1));
        travelWeighted = Number((travelNorm * 0.2).toFixed(1));
        distWeighted = Number((distNorm * 0.15).toFixed(1));
        accWeighted = Number((accNorm * 0.1).toFixed(1));
        verifiedScore = Math.min(
          100,
          Math.round(bedWeighted + facWeighted + travelWeighted + distWeighted + accWeighted)
        );
      } else {
        // OSRM unavailable: never invent travel time; scale verified weights cleanly out of 80 -> 100
        const scale = 100 / 80;
        bedWeighted = Number((bedNorm * 0.3 * scale).toFixed(1));
        facWeighted = Number((facNorm * 0.25 * scale).toFixed(1));
        travelWeighted = 0;
        distWeighted = Number((distNorm * 0.15 * scale).toFixed(1));
        accWeighted = Number((accNorm * 0.1 * scale).toFixed(1));
        verifiedScore = Math.min(
          100,
          Math.round(bedWeighted + facWeighted + distWeighted + accWeighted)
        );
      }
    }

    const bedCheckMsg = !hasValidCapacityNumbers
      ? `Capacity information unavailable for ${bedLabel}.`
      : isStaleBedData
        ? `Reported ${availableBedCount}/${requiredTotalBeds} ${bedLabel} open, but telemetry is ${staleMinutes} min old (stale — unconfirmed).`
        : availableBedCount > 0
          ? `${availableBedCount} of ${requiredTotalBeds} ${bedLabel} available (updated ${staleMinutes}m ago).`
          : `Confirmed 0 ${bedLabel} currently open.`;

    const specialtyCheckMsg =
      specialistStatus === 'Available'
        ? `${requiredSpecialty} is Available on site.`
        : specialistStatus === 'On Call'
          ? `${requiredSpecialty} is On Call (confirm response time before transfer).`
          : `${requiredSpecialty} is currently Unavailable / not listed on staff roster.`;

    const facilityCheckMsg =
      missingFacilities.length === 0 && unknownFacilities.length === 0
        ? `Supports all ${requiredFacilities.length} required facilities (${matchedFacilities.join(', ')}).`
        : `Supports ${matchedFacilities.length}/${requiredFacilities.length} required facilities${
            missingFacilities.length > 0 ? ` · Missing: ${missingFacilities.join(', ')}` : ''
          }${unknownFacilities.length > 0 ? ` · Unknown: ${unknownFacilities.join(', ')}` : ''}.`;

    const distanceAndTravelCheckMsg = !patientCoordsValid
      ? 'Patient coordinates unavailable — distance and travel time cannot be calculated.'
      : !hasValidHospitalCoords
        ? 'Hospital coordinates missing or invalid.'
        : routeAvailable && roadDistanceKm !== null && roadDurationMinutes !== null
          ? `Straight-line: ${straightLineDistanceKm} km · Road distance: ${roadDistanceKm} km (~${roadDurationMinutes} min via OSRM).`
          : `Straight-line distance: ${straightLineDistanceKm} km · Road travel time unavailable (OSRM routing unreachable).`;

    const acceptanceCheckMsg =
      acceptanceWorkflowStatus === 'Accepted'
        ? `Acceptance Confirmed by hospital desk${accRecord?.respondedBy ? ` (${accRecord.respondedBy})` : ''}.`
        : acceptanceWorkflowStatus === 'Acceptance Pending' ||
            acceptanceWorkflowStatus === 'Acceptance Requested'
          ? `${acceptanceWorkflowStatus} — awaiting explicit hospital staff confirmation. Recommendation score does not guarantee admission.`
          : acceptanceWorkflowStatus === 'Rejected' ||
              acceptanceWorkflowStatus === 'Unable to Contact'
            ? `Acceptance ${acceptanceWorkflowStatus}${accRecord?.responseNote ? ` — ${accRecord.responseNote}` : ''}.`
            : 'Not Contacted — requires explicit hospital acceptance request before dispatch confirmation.';

    const suitabilitySummary =
      suitabilityLabel === 'Suitable'
        ? `Suitable match: ${requiredSpecialty} (${specialistStatus}), verified ${bedLabel} capacity, full facility support, and active Emergency Department.`
        : suitabilityLabel === 'Partially Suitable'
          ? `Partially Suitable: ${
              !specialtyMatch
                ? `${requiredSpecialty} is ${specialistStatus}`
                : hospital.acceptanceStatus === 'Conditional'
                  ? 'Emergency Department is Busy (Conditional)'
                  : 'some requested facilities are missing or unconfirmed'
            }.`
          : suitabilityLabel === 'Availability Unconfirmed'
            ? `Availability Unconfirmed: ${
                !patientCoordsValid || !hasValidHospitalCoords
                  ? 'missing valid location coordinates'
                  : isStaleBedData
                    ? `bed telemetry is ${staleMinutes} minutes old (stale)`
                    : 'capacity data missing'
              }.`
            : `Not Suitable: ${
                isRejected
                  ? `hospital ${acceptanceWorkflowStatus.toLowerCase()}`
                  : isDiverting
                    ? 'Emergency Department is Unavailable / Diverting'
                    : confirmedZeroBeds
                      ? `0 ${bedLabel} available`
                      : 'required emergency facilities are not supported'
              }.`;

    const hasConfirmedAvailability =
      suitabilityLabel === 'Suitable' && !isStaleBedData && availableBedCount > 0;

    const readinessStatus =
      suitabilityLabel === 'Not Suitable'
        ? isRejected
          ? acceptanceWorkflowStatus
          : 'Not Suitable'
        : suitabilityLabel === 'Availability Unconfirmed'
          ? 'Availability Unconfirmed'
          : acceptanceWorkflowStatus === 'Accepted'
            ? 'Accepted'
            : acceptanceWorkflowStatus === 'Acceptance Pending' ||
                acceptanceWorkflowStatus === 'Acceptance Requested'
              ? acceptanceWorkflowStatus
              : `${hospital.acceptanceStatus} (${emergencyDeptStatus})`;

    return {
      hospital,
      distanceKm: roadDistanceKm ?? straightLineDistanceKm ?? 999,
      estimatedArrivalMinutes: roadDurationMinutes ?? 999,
      availableBedType: mappedLegacyBedType,
      availableBedCount,
      facilityMatchPercent,
      matchedFacilities,
      missingFacilities,
      readinessStatus,
      emergencyDeptStatus,
      isStaleBedData,
      isUnavailableData: suitabilityLabel === 'Not Suitable',
      isDemoData,
      hasConfirmedAvailability,
      staleMinutes,
      lastUpdated: hospital.lastUpdated,
      score: verifiedScore ?? 0,
      scoreBreakdown: {
        distancePoints: Math.round((distWeighted + travelWeighted) * 0.85),
        bedPoints: Math.round(bedWeighted * 0.8),
        facilityPoints: Math.round(facWeighted),
        readinessPoints: Math.round(accWeighted * 2),
      },
      explanations: [
        suitabilitySummary,
        specialtyCheckMsg,
        bedCheckMsg,
        facilityCheckMsg,
        distanceAndTravelCheckMsg,
        acceptanceCheckMsg,
      ],
      clinicalDisclaimer:
        'Advisory weighted score for dispatch coordination only; not clinically validated.',
      suitabilityLabel,
      acceptanceWorkflowStatus,
      acceptanceRequest: accRecord,
      scoreCalculable,
      verifiedScore,
      weightedBreakdown: {
        bedAvailability: {
          normalized: bedNorm,
          weighted: bedWeighted,
          maxWeight: 30,
          detail: bedCheckMsg,
        },
        emergencyFacilities: {
          normalized: facNorm,
          weighted: facWeighted,
          maxWeight: 25,
          detail: `${specialtyCheckMsg} ${facilityCheckMsg}`,
        },
        travelTime: {
          normalized: travelNorm,
          weighted: travelWeighted,
          maxWeight: 20,
          detail:
            routeAvailable && roadDurationMinutes !== null
              ? `~${roadDurationMinutes} min road travel via OSRM`
              : 'Travel time unavailable',
        },
        distance: {
          normalized: distNorm,
          weighted: distWeighted,
          maxWeight: 15,
          detail:
            roadDistanceKm !== null
              ? `${roadDistanceKm} km road (${straightLineDistanceKm} km straight-line)`
              : straightLineDistanceKm !== null
                ? `${straightLineDistanceKm} km straight-line`
                : 'Distance unavailable',
        },
        acceptanceConfirmation: {
          normalized: accNorm,
          weighted: accWeighted,
          maxWeight: 10,
          detail: acceptanceWorkflowStatus,
        },
      },
      straightLineDistanceKm,
      roadDistanceKm,
      roadDurationMinutes,
      routeAvailable,
      routeSource,
      routeLeg: routeResult?.leg ?? null,
      facilityChecks,
      requiredSpecialty,
      specialistStatus,
      specialtyMatch,
      whyThisHospital: {
        suitabilitySummary,
        specialtyCheck: specialtyCheckMsg,
        bedCheck: bedCheckMsg,
        facilityCheck: facilityCheckMsg,
        distanceAndTravelCheck: distanceAndTravelCheckMsg,
        acceptanceCheck: acceptanceCheckMsg,
      },
    };
  });

  const labelOrder: Record<HospitalSuitabilityLabel, number> = {
    Suitable: 0,
    'Partially Suitable': 1,
    'Availability Unconfirmed': 2,
    'Not Suitable': 3,
  };

  evaluated.sort((a, b) => {
    const rankA = labelOrder[a.suitabilityLabel ?? 'Not Suitable'];
    const rankB = labelOrder[b.suitabilityLabel ?? 'Not Suitable'];
    if (rankA !== rankB) return rankA - rankB;

    const scoreA = a.verifiedScore ?? -1;
    const scoreB = b.verifiedScore ?? -1;
    if (scoreB !== scoreA) return scoreB - scoreA;

    const distA = a.straightLineDistanceKm ?? 9999;
    const distB = b.straightLineDistanceKm ?? 9999;
    return distA - distB;
  });

  const suitableCount = evaluated.filter((r) => r.suitabilityLabel === 'Suitable').length;
  const partiallySuitableCount = evaluated.filter(
    (r) => r.suitabilityLabel === 'Partially Suitable'
  ).length;
  const unconfirmedCount = evaluated.filter(
    (r) => r.suitabilityLabel === 'Availability Unconfirmed'
  ).length;
  const notSuitableCount = evaluated.filter((r) => r.suitabilityLabel === 'Not Suitable').length;

  const topThreeEligible = evaluated
    .filter(
      (r) =>
        r.suitabilityLabel === 'Suitable' || r.suitabilityLabel === 'Partially Suitable'
    )
    .slice(0, 3);

  const coordinatorInterventionRequired = suitableCount === 0;
  let coordinatorInterventionReason: string | null = null;
  if (coordinatorInterventionRequired) {
    coordinatorInterventionReason =
      partiallySuitableCount > 0
        ? `No fully suitable hospital with ${requiredSpecialty} + ${requiredBedType} + fresh capacity was confirmed. Emergency Coordinator review is required before routing to a partially suitable alternative.`
        : `No suitable hospital is currently available for ${emergencyType} (${requiredSpecialty} · ${requiredBedType}). Immediate Emergency Coordinator intervention is required (contact regional transfer desk or override requirements).`;
  }

  let summaryBanner: string | null = null;
  if (!patientCoordsValid) {
    summaryBanner =
      'Patient location coordinates are unavailable or invalid. Confirm patient location in Module 2 to compute distances, routes, and suitability scores.';
  } else if (suitableCount === 0 && partiallySuitableCount === 0 && unconfirmedCount > 0) {
    summaryBanner =
      'Coordinator Intervention Required: No verified hospital match found. Remaining facilities have stale or unconfirmed capacity telemetry.';
  } else if (suitableCount === 0 && partiallySuitableCount === 0) {
    summaryBanner =
      'Coordinator Intervention Required: No registered hospital currently meets the required specialty, bed, and emergency facility criteria.';
  } else if (suitableCount === 0 && partiallySuitableCount > 0) {
    summaryBanner =
      'Coordinator Intervention Required: No fully suitable hospital confirmed; verify partially suitable facilities before dispatch.';
  }

  return {
    evaluatedAt: new Date().toISOString(),
    requestId: request.id,
    patientName,
    patientCoords: patientCoordsValid
      ? { lat: patientLat as number, lng: patientLng as number }
      : null,
    patientCoordsValid,
    locationLabel,
    emergencyType,
    severity,
    requiredSpecialty,
    requiredBedType,
    requiredFacilities,
    osrmServiceAvailable,
    routingMessage: !patientCoordsValid
      ? 'Travel time unavailable until valid patient coordinates are confirmed.'
      : osrmServiceAvailable
        ? 'Road distance and estimated travel time retrieved via OSRM OpenStreetMap routing.'
        : 'Travel time is currently unavailable — OSRM routing service could not be reached. Straight-line Haversine distance is shown instead.',
    suitableCount,
    partiallySuitableCount,
    unconfirmedCount,
    notSuitableCount,
    coordinatorInterventionRequired,
    coordinatorInterventionReason,
    topThreeEligible,
    summaryBanner,
    recommendations: evaluated,
  };
}

export function inferRequiredAmbulanceCapabilities(
  emergencyType: string,
  severity: SeverityLevel
): AmbulanceEquipmentOption[] {
  const mapping = getSpecialtyMappingForEmergency(emergencyType, severity);
  if (severity === 'Moderate' || severity === 'Low') {
    const normalized = normalizeEmergencyTypeKey(emergencyType);
    if (normalized === 'Cardiac Emergency') {
      return ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment'];
    }
    if (normalized === 'Respiratory Emergency') {
      return ['Oxygen Support', 'Ventilator Support', 'Basic Emergency Equipment'];
    }
    if (normalized === 'Other') {
      return ['Basic Emergency Equipment'];
    }
  }
  return mapping.requiredAmbulanceEquipment;
}

export function getAmbulanceCapabilities(amb: Ambulance): AmbulanceEquipmentOption[] {
  if (amb.equipment && amb.equipment.length > 0) {
    return amb.equipment;
  }
  const cat = normalizeAmbulanceCategory(amb.type);
  switch (cat) {
    case 'Critical Care Ambulance':
      return [
        'Oxygen Support',
        'Ventilator Support',
        'Defibrillator',
        'Basic Emergency Equipment',
        'ICU Support',
      ];
    case 'Neonatal Ambulance':
      return [
        'Oxygen Support',
        'Ventilator Support',
        'Defibrillator',
        'Basic Emergency Equipment',
        'ICU Support',
      ];
    case 'Advanced Life Support':
      return ['Oxygen Support', 'Ventilator Support', 'Defibrillator', 'Basic Emergency Equipment'];
    case 'Basic Life Support':
    default:
      return ['Oxygen Support', 'Basic Emergency Equipment'];
  }
}

export function checkAmbulanceCrewAndClinicalMatch(
  amb: Ambulance,
  emergencyType: string,
  severity: SeverityLevel
): { crewCompatible: boolean; crewMatchDetail: string; ambulanceCategory: AmbulanceCategory } {
  const ambulanceCategory = normalizeAmbulanceCategory(amb.type);
  const normalizedType = normalizeEmergencyTypeKey(emergencyType);
  const crew = (amb.crewQualifications ?? []).map((c) => c.toLowerCase());
  const caps = getAmbulanceCapabilities(amb);
  const hasCardiacMon = Boolean(amb.cardiacMonitoring) || caps.includes('Defibrillator');
  const hasRespSupport = Boolean(amb.respiratorySupport) || caps.includes('Ventilator Support');
  const hasNeonatal = Boolean(amb.neonatalIncubator) || ambulanceCategory === 'Neonatal Ambulance';
  const isCriticalOrHigh = severity === 'Critical' || severity === 'High';

  if (normalizedType === 'Cardiac Emergency') {
    const hasCardiacCrew =
      crew.length === 0 ||
      crew.some((c) => c.includes('acls') || c.includes('cardiac') || c.includes('critical'));
    if (!hasCardiacMon || (isCriticalOrHigh && ambulanceCategory === 'Basic Life Support')) {
      return {
        ambulanceCategory,
        crewCompatible: false,
        crewMatchDetail: 'Lacks continuous cardiac monitoring / ACLS crew required for Cardiac Emergency.',
      };
    }
    return {
      ambulanceCategory,
      crewCompatible: hasCardiacCrew,
      crewMatchDetail: hasCardiacCrew
        ? 'Cardiac monitoring & ACLS/Critical Care crew verified.'
        : 'Cardiac telemetry equipped; verify ACLS crew credentials.',
    };
  }

  if (normalizedType === 'Respiratory Emergency' || normalizedType === 'Brain Stroke' || normalizedType === 'Severe Burns') {
    if (!hasRespSupport || (severity === 'Critical' && ambulanceCategory === 'Basic Life Support')) {
      return {
        ambulanceCategory,
        crewCompatible: false,
        crewMatchDetail: `Lacks respiratory/ventilator support required for ${normalizedType}.`,
      };
    }
    return {
      ambulanceCategory,
      crewCompatible: true,
      crewMatchDetail: 'Respiratory / airway support & specialized EMS crew verified.',
    };
  }

  if (normalizedType === "Children's Emergency") {
    const hasPedCrew =
      hasNeonatal ||
      crew.some((c) => c.includes('pediatric') || c.includes('neonatal') || c.includes('als'));
    if (severity === 'Critical' && ambulanceCategory === 'Basic Life Support') {
      return {
        ambulanceCategory,
        crewCompatible: false,
        crewMatchDetail: "Critical Children's Emergency requires Neonatal or ALS/Critical Care crew.",
      };
    }
    return {
      ambulanceCategory,
      crewCompatible: hasPedCrew,
      crewMatchDetail: hasNeonatal
        ? 'Neonatal incubator & pediatric transport team matched.'
        : hasPedCrew
          ? 'ALS/pediatric-capable EMS crew matched.'
          : 'General EMT crew; pediatric/neonatal unit preferred.',
    };
  }

  if (isCriticalOrHigh && ambulanceCategory === 'Basic Life Support') {
    return {
      ambulanceCategory,
      crewCompatible: false,
      crewMatchDetail: `${severity} ${normalizedType} requires ALS or Critical Care crew & monitoring.`,
    };
  }

  return {
    ambulanceCategory,
    crewCompatible: true,
    crewMatchDetail:
      amb.crewQualifications && amb.crewQualifications.length > 0
        ? `Crew matched: ${amb.crewQualifications.slice(0, 2).join(', ')}.`
        : `${ambulanceCategory} crew compatible.`,
  };
}

export async function evaluateAmbulancesForRequest(params: {
  request: EmergencyRequest;
  ambulances: Ambulance[];
  requiredCapabilities?: AmbulanceEquipmentOption[];
}): Promise<Module5EvaluationResult> {
  const { request, ambulances } = params;
  const requiredCapabilities: AmbulanceEquipmentOption[] =
    params.requiredCapabilities && params.requiredCapabilities.length > 0
      ? params.requiredCapabilities
      : inferRequiredAmbulanceCapabilities(request.emergencyType, request.severity);

  const patientCoordsValid = isValidCoordPair(request.lat, request.lng);
  const availableUnits = ambulances.filter(
    (a) => a.status === 'Available' && !a.assignedRequestId
  );
  const excludedCount = ambulances.length - availableUnits.length;

  const routeMap = new Map<string, { available: boolean; leg: RouteLeg | null; reason?: string }>();
  if (patientCoordsValid) {
    await Promise.all(
      availableUnits.map(async (amb) => {
        if (!isValidCoordPair(amb.lat, amb.lng)) {
          routeMap.set(amb.id, {
            available: false,
            leg: null,
            reason: 'Invalid ambulance coordinates',
          });
          return;
        }
        const res = await fetchOsrmRoute(amb.lat, amb.lng, request.lat, request.lng);
        routeMap.set(amb.id, res);
      })
    );
  }

  const osrmServiceAvailable = Array.from(routeMap.values()).some((r) => r.available);
  const nowMs = Date.now();

  const evaluated = availableUnits.map((amb): AmbulanceRecommendation => {
    const validAmbCoords = isValidCoordPair(amb.lat, amb.lng);
    const straightLineDistanceKm =
      patientCoordsValid && validAmbCoords
        ? haversineKm(request.lat, request.lng, amb.lat, amb.lng)
        : null;

    const routeResult = routeMap.get(amb.id);
    const routeAvailable = Boolean(routeResult?.available && routeResult.leg);
    const roadDistanceKm = routeAvailable ? routeResult!.leg!.distanceKm : null;
    const roadDurationMinutes = routeAvailable ? routeResult!.leg!.durationMinutes : null;
    const routeSource = routeAvailable ? routeResult!.leg!.source : routeResult?.reason ?? null;

    const caps = getAmbulanceCapabilities(amb);
    const matchedCapabilities = requiredCapabilities.filter((c) => caps.includes(c));
    const missingCapabilities = requiredCapabilities.filter((c) => !caps.includes(c));
    const hasCriticalGap = missingCapabilities.some(
      (m) => m === 'ICU Support' || m === 'Ventilator Support' || m === 'Defibrillator'
    );
    const equipmentCompatibility: AmbulanceRecommendation['equipmentCompatibility'] =
      missingCapabilities.length === 0
        ? 'Full Match'
        : hasCriticalGap
          ? 'Incompatible'
          : matchedCapabilities.length > 0
            ? 'Partial Match'
            : 'Basic Support';

    const crewEval = checkAmbulanceCrewAndClinicalMatch(amb, request.emergencyType, request.severity);
    const isCompatible = equipmentCompatibility !== 'Incompatible' && crewEval.crewCompatible;

    let locationAgeMinutes: number | null = null;
    let locationFreshness: AmbulanceRecommendation['locationFreshness'] = 'Unavailable';
    if (amb.lastUpdated) {
      const parsed = new Date(amb.lastUpdated).getTime();
      if (Number.isFinite(parsed)) {
        locationAgeMinutes = Math.max(0, Math.round((nowMs - parsed) / 60_000));
        locationFreshness =
          locationAgeMinutes < STALE_THRESHOLD_MINUTES ? 'Current' : 'Stale';
      }
    }

    const capRatio =
      requiredCapabilities.length > 0
        ? matchedCapabilities.length / requiredCapabilities.length
        : 1;
    const capabilityPts = Math.round(capRatio * 34) + (crewEval.crewCompatible ? 6 : 0);
    const travelPts =
      routeAvailable && roadDurationMinutes !== null
        ? Math.max(0, Math.round(35 * Math.max(0, 1 - roadDurationMinutes / 35)))
        : straightLineDistanceKm !== null
          ? Math.max(0, Math.round(28 * Math.max(0, 1 - straightLineDistanceKm / 12)))
          : 0;
    const distancePts =
      straightLineDistanceKm !== null
        ? Math.max(0, Math.round(15 * Math.max(0, 1 - straightLineDistanceKm / 12)))
        : 0;
    const freshnessPts =
      locationFreshness === 'Current' ? 10 : locationFreshness === 'Stale' ? 4 : 0;

    const rawScore = capabilityPts + travelPts + distancePts + freshnessPts;
    const suitabilityScore = isCompatible ? Math.min(100, rawScore) : Math.min(35, rawScore);

    const distPhrase =
      straightLineDistanceKm !== null
        ? routeAvailable && roadDistanceKm !== null && roadDurationMinutes !== null
          ? `${roadDistanceKm} km road (~${roadDurationMinutes} min via OSRM, ${straightLineDistanceKm} km straight-line)`
          : `${straightLineDistanceKm} km straight-line (road travel time unavailable)`
        : 'Coordinates unavailable';

    const capPhrase =
      missingCapabilities.length === 0
        ? `Supports all ${requiredCapabilities.length} required capabilities (${matchedCapabilities.join(', ')})`
        : `${equipmentCompatibility}: missing ${missingCapabilities.join(', ')}`;

    const freshPhrase =
      locationFreshness === 'Current'
        ? `Location updated ${locationAgeMinutes}m ago`
        : locationFreshness === 'Stale'
          ? `Location telemetry stale (${locationAgeMinutes}m old)`
          : 'Location timestamp unverified';

    return {
      ambulance: amb,
      distanceKm: roadDistanceKm ?? straightLineDistanceKm ?? 999,
      estimatedArrivalMinutes: roadDurationMinutes ?? 999,
      suitabilityScore,
      reason: `${capPhrase} · ${crewEval.crewMatchDetail} · ${distPhrase} · ${freshPhrase}.`,
      straightLineDistanceKm,
      roadDistanceKm,
      roadDurationMinutes,
      routeAvailable,
      routeSource,
      routeLeg: routeResult?.leg ?? null,
      equipmentCompatibility,
      requiredCapabilities,
      matchedCapabilities,
      missingCapabilities,
      ambulanceCategory: crewEval.ambulanceCategory,
      crewCompatible: crewEval.crewCompatible,
      crewMatchDetail: crewEval.crewMatchDetail,
      locationFreshness,
      locationAgeMinutes,
      isDemoData: amb.isDemo !== false,
      isCompatible,
    };
  });

  evaluated.sort((a, b) => {
    if (Boolean(b.isCompatible) !== Boolean(a.isCompatible)) {
      return b.isCompatible ? 1 : -1;
    }
    if (b.suitabilityScore !== a.suitabilityScore) {
      return b.suitabilityScore - a.suitabilityScore;
    }
    return (a.straightLineDistanceKm ?? 9999) - (b.straightLineDistanceKm ?? 9999);
  });

  const compatibleCount = evaluated.filter((r) => r.isCompatible).length;
  let message: string | null = null;
  if (!patientCoordsValid) {
    message =
      'Patient location coordinates are unavailable or invalid. Confirm patient coordinates in Module 2 before calculating distances.';
  } else if (availableUnits.length === 0) {
    message = 'No suitable available ambulance found. All registered units are currently Assigned, Busy, or Out of Service.';
  } else if (compatibleCount === 0) {
    message =
      'No suitable available ambulance found matching both medical equipment and specialized crew requirements.';
  }

  return {
    evaluatedAt: new Date().toISOString(),
    requestId: request.id,
    patientName: request.patientName,
    emergencyType: request.emergencyType,
    severity: request.severity,
    requiredCapabilities,
    patientCoords: patientCoordsValid ? { lat: request.lat, lng: request.lng } : null,
    patientCoordsValid,
    pickupLocation: request.locationLabel,
    osrmServiceAvailable,
    routingMessage: !patientCoordsValid
      ? 'Travel time unavailable until valid patient coordinates are confirmed.'
      : osrmServiceAvailable
        ? 'Road distance and estimated travel time retrieved via OSRM OpenStreetMap routing.'
        : 'Road travel time is currently unavailable — showing straight-line Haversine distance only.',
    message,
    recommendations: evaluated,
    excludedCount,
  };
}

interface OsrmRawStep {
  distance?: number;
  duration?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    exit?: number;
  };
}

function formatOsrmStepInstruction(step: OsrmRawStep, stepIndex: number): RouteNavigationStep {
  const mType = step.maneuver?.type ?? 'continue';
  const mMod = step.maneuver?.modifier ? step.maneuver.modifier.replace(/_/g, ' ') : '';
  const roadName = typeof step.name === 'string' && step.name.trim() ? step.name.trim() : null;
  const roadSuffix = roadName ? ` onto ${roadName}` : '';

  let actionText = 'Continue';
  if (mType === 'depart') {
    actionText = `Depart${roadSuffix}`;
  } else if (mType === 'arrive') {
    actionText = 'Arrive at destination';
  } else if (mType === 'turn' || mType === 'end of road' || mType === 'fork') {
    actionText = `${mType === 'fork' ? 'Keep' : 'Turn'} ${mMod || 'ahead'}${roadSuffix}`;
  } else if (mType === 'merge') {
    actionText = `Merge ${mMod || ''}${roadSuffix}`.trim();
  } else if (mType === 'roundabout' || mType === 'rotary') {
    const exitText = step.maneuver?.exit ? ` (take exit ${step.maneuver.exit})` : '';
    actionText = `Enter roundabout${exitText}${roadSuffix}`;
  } else if (mType === 'new name' || mType === 'continue') {
    actionText = `Continue ${mMod ? `${mMod} ` : ''}${roadName ? `on ${roadName}` : ''}`.trim();
  } else {
    actionText = `${mType.replace(/_/g, ' ')} ${mMod}${roadSuffix}`.trim();
    actionText = actionText.charAt(0).toUpperCase() + actionText.slice(1);
  }

  return {
    index: stepIndex + 1,
    instruction: actionText,
    roadName,
    distanceMeters: Math.round(Number(step.distance ?? 0)),
    durationSeconds: Math.round(Number(step.duration ?? 0)),
  };
}

export async function fetchOsrmRoutesWithAlternatives(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  timeoutMs = 4500
): Promise<{
  osrmAvailable: boolean;
  routes: RouteOption[];
  errorReason: string | null;
}> {
  if (!isValidCoordPair(fromLat, fromLng) || !isValidCoordPair(toLat, toLng)) {
    return {
      osrmAvailable: false,
      routes: [],
      errorReason: 'Missing or invalid origin/destination coordinates.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&alternatives=true&steps=true`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'MediRoute-Demo/1.0' },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        osrmAvailable: false,
        routes: [],
        errorReason: `OSRM OpenStreetMap routing returned HTTP ${res.status}.`,
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('json')) {
      return {
        osrmAvailable: false,
        routes: [],
        errorReason: `OSRM returned unexpected content type (${contentType || 'unknown'}).`,
      };
    }

    const data = (await res.json()) as {
      code?: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry?: { coordinates?: [number, number][] };
        legs?: Array<{ steps?: OsrmRawStep[] }>;
      }>;
    };

    const validRawRoutes = (data.routes ?? []).filter(
      (r) => Array.isArray(r.geometry?.coordinates) && r.geometry.coordinates.length >= 2
    );

    if (data.code !== 'Ok' || validRawRoutes.length === 0) {
      return {
        osrmAvailable: false,
        routes: [],
        errorReason: 'OSRM returned no drivable road route between these coordinates.',
      };
    }

    // Sort by shortest estimated OSRM duration first
    const sorted = [...validRawRoutes].sort((a, b) => a.duration - b.duration).slice(0, 3);
    const fastestMinutes = Math.max(1, Math.round(sorted[0].duration / 60));

    const routes: RouteOption[] = sorted.map((raw, idx) => {
      const roadDistanceKm = Number((raw.distance / 1000).toFixed(2));
      const durationMinutes = Math.max(1, Math.round(raw.duration / 60));
      const coordinates: [number, number][] = (raw.geometry?.coordinates ?? []).map(
        ([lng, lat]) => [lat, lng]
      );
      const rawSteps = raw.legs?.flatMap((leg) => leg.steps ?? []) ?? [];
      const steps = rawSteps.map((st, sIdx) => formatOsrmStepInstruction(st, sIdx));

      const isRecommended = idx === 0;
      const deltaMin = durationMinutes - fastestMinutes;
      const reason = isRecommended
        ? `Recommended fastest OSRM road route (${roadDistanceKm} km · ${durationMinutes} min static road estimate; live traffic not included).`
        : `Alternative OSRM road corridor (${deltaMin >= 0 ? `+${deltaMin}` : deltaMin} min vs. recommended route).`;

      return {
        id: isRecommended ? 'recommended' : `alt-${idx}`,
        label: isRecommended ? 'Recommended Route' : `Alternative Route ${idx}`,
        isRecommended,
        reason,
        coordinates,
        roadDistanceKm,
        durationMinutes,
        source: 'OSRM OpenStreetMap Road Network (Static Estimate — Traffic Unavailable)',
        steps,
      };
    });

    return {
      osrmAvailable: true,
      routes,
      errorReason: null,
    };
  } catch {
    clearTimeout(timer);
    return {
      osrmAvailable: false,
      routes: [],
      errorReason: 'OSRM OpenStreetMap routing service is currently unreachable.',
    };
  }
}

export function pointToPolylineMinDistanceKm(
  lat: number,
  lng: number,
  coordinates: [number, number][]
): number | null {
  if (!isValidCoordPair(lat, lng) || coordinates.length === 0) return null;
  if (coordinates.length === 1) {
    return haversineKm(lat, lng, coordinates[0][0], coordinates[0][1]);
  }

  // Local tangent-plane projection (km) centered on point for fast accurate segment distance
  const rad = Math.PI / 180;
  const cosLat = Math.cos(lat * rad);
  const kmPerDegLat = 111.32;
  const kmPerDegLng = 111.32 * cosLat;

  let minKm = Infinity;
  for (let i = 0; i < coordinates.length - 1; i++) {
    const [aLat, aLng] = coordinates[i];
    const [bLat, bLng] = coordinates[i + 1];
    if (!isValidCoordPair(aLat, aLng) || !isValidCoordPair(bLat, bLng)) continue;

    const ax = (aLng - lng) * kmPerDegLng;
    const ay = (aLat - lat) * kmPerDegLat;
    const bx = (bLng - lng) * kmPerDegLng;
    const by = (bLat - lat) * kmPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 1e-12) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    const dist = Math.sqrt(projX * projX + projY * projY);
    if (dist < minKm) minKm = dist;
  }

  return Number.isFinite(minKm) ? Number(minKm.toFixed(3)) : null;
}

export async function evaluateModule6Routes(params: {
  request: EmergencyRequest;
  ambulances: Ambulance[];
  hospitals: Hospital[];
  acceptanceRequests: HospitalAcceptanceRequest[];
  deviationThresholdKm?: number;
  activeRouteCoordinates?: [number, number][];
}): Promise<Module6OptimizationResult> {
  const { request, ambulances, hospitals, acceptanceRequests } = params;
  const thresholdKm =
    typeof params.deviationThresholdKm === 'number' &&
    Number.isFinite(params.deviationThresholdKm) &&
    params.deviationThresholdKm >= 0.1 &&
    params.deviationThresholdKm <= 10
      ? Number(params.deviationThresholdKm.toFixed(2))
      : 0.35;

  const patientCoordsValid = isValidCoordPair(request.lat, request.lng);
  const assignedAmbulance = request.assignedAmbulanceId
    ? ambulances.find((a) => a.id === request.assignedAmbulanceId) ?? null
    : null;
  const selectedHospital = request.selectedHospitalId
    ? hospitals.find((h) => h.id === request.selectedHospitalId) ?? null
    : null;

  const acceptanceRecord = selectedHospital
    ? acceptanceRequests.find(
        (ar) => ar.requestId === request.id && ar.hospitalId === selectedHospital.id
      ) ?? null
    : null;
  const hospitalAcceptanceStatus = !selectedHospital
    ? 'No Hospital Selected'
    : acceptanceRecord
      ? acceptanceRecord.status
      : request.hospitalAcceptanceConfirmed
        ? 'Accepted'
        : 'Acceptance Pending';
  const hospitalAcceptanceConfirmed =
    Boolean(selectedHospital) && hospitalAcceptanceStatus === 'Accepted';

  // Leg 1: Ambulance -> Patient
  let ambulanceToPatient: RouteLegOptimization;
  if (!assignedAmbulance) {
    ambulanceToPatient = {
      legType: 'ambulance-to-patient',
      originLabel: 'No Ambulance Assigned',
      originCoords: null,
      destinationLabel: request.locationLabel,
      destinationCoords: patientCoordsValid ? { lat: request.lat, lng: request.lng } : null,
      available: false,
      errorReason:
        'No ambulance is currently assigned to this request in Module 5. Assign an ambulance to compute the pickup route.',
      straightLineDistanceKm: null,
      osrmAvailable: false,
      routes: [],
    };
  } else {
    const ambCoordsValid = isValidCoordPair(assignedAmbulance.lat, assignedAmbulance.lng);
    const straightAmbKm =
      ambCoordsValid && patientCoordsValid
        ? haversineKm(assignedAmbulance.lat, assignedAmbulance.lng, request.lat, request.lng)
        : null;

    if (!ambCoordsValid || !patientCoordsValid) {
      ambulanceToPatient = {
        legType: 'ambulance-to-patient',
        originLabel: `${assignedAmbulance.id} · ${assignedAmbulance.locationLabel}`,
        originCoords: ambCoordsValid
          ? { lat: assignedAmbulance.lat, lng: assignedAmbulance.lng }
          : null,
        destinationLabel: request.locationLabel,
        destinationCoords: patientCoordsValid ? { lat: request.lat, lng: request.lng } : null,
        available: false,
        errorReason: !ambCoordsValid
          ? 'Assigned ambulance coordinates are missing or invalid.'
          : 'Confirmed patient coordinates are missing or invalid.',
        straightLineDistanceKm: straightAmbKm,
        osrmAvailable: false,
        routes: [],
      };
    } else {
      const osrmRes = await fetchOsrmRoutesWithAlternatives(
        assignedAmbulance.lat,
        assignedAmbulance.lng,
        request.lat,
        request.lng
      );
      ambulanceToPatient = {
        legType: 'ambulance-to-patient',
        originLabel: `${assignedAmbulance.id} · ${assignedAmbulance.locationLabel}`,
        originCoords: { lat: assignedAmbulance.lat, lng: assignedAmbulance.lng },
        destinationLabel: request.locationLabel,
        destinationCoords: { lat: request.lat, lng: request.lng },
        available: osrmRes.osrmAvailable && osrmRes.routes.length > 0,
        errorReason: osrmRes.errorReason,
        straightLineDistanceKm: straightAmbKm,
        osrmAvailable: osrmRes.osrmAvailable,
        routes: osrmRes.routes,
      };
    }
  }

  // Leg 2: Patient -> Selected Hospital
  let patientToHospital: RouteLegOptimization;
  if (!selectedHospital) {
    patientToHospital = {
      legType: 'patient-to-hospital',
      originLabel: request.locationLabel,
      originCoords: patientCoordsValid ? { lat: request.lat, lng: request.lng } : null,
      destinationLabel: 'No Hospital Selected in Module 4',
      destinationCoords: null,
      available: false,
      errorReason:
        'No destination hospital has been selected in Module 4 yet. Select a hospital in Module 4 before routing.',
      straightLineDistanceKm: null,
      osrmAvailable: false,
      routes: [],
    };
  } else {
    const hospCoordsValid = isValidCoordPair(selectedHospital.lat, selectedHospital.lng);
    const straightHospKm =
      patientCoordsValid && hospCoordsValid
        ? haversineKm(request.lat, request.lng, selectedHospital.lat, selectedHospital.lng)
        : null;

    if (!patientCoordsValid || !hospCoordsValid) {
      patientToHospital = {
        legType: 'patient-to-hospital',
        originLabel: request.locationLabel,
        originCoords: patientCoordsValid ? { lat: request.lat, lng: request.lng } : null,
        destinationLabel: selectedHospital.name,
        destinationCoords: hospCoordsValid
          ? { lat: selectedHospital.lat, lng: selectedHospital.lng }
          : null,
        available: false,
        errorReason: !patientCoordsValid
          ? 'Confirmed patient coordinates are missing or invalid.'
          : 'Selected hospital coordinates are missing or invalid.',
        straightLineDistanceKm: straightHospKm,
        osrmAvailable: false,
        routes: [],
      };
    } else {
      const osrmRes = await fetchOsrmRoutesWithAlternatives(
        request.lat,
        request.lng,
        selectedHospital.lat,
        selectedHospital.lng
      );
      patientToHospital = {
        legType: 'patient-to-hospital',
        originLabel: request.locationLabel,
        originCoords: { lat: request.lat, lng: request.lng },
        destinationLabel: selectedHospital.name,
        destinationCoords: { lat: selectedHospital.lat, lng: selectedHospital.lng },
        available: osrmRes.osrmAvailable && osrmRes.routes.length > 0,
        errorReason: osrmRes.errorReason,
        straightLineDistanceKm: straightHospKm,
        osrmAvailable: osrmRes.osrmAvailable,
        routes: osrmRes.routes,
      };
    }
  }

  // Optional alternate hospital route previews (read-only; never auto-changes destination)
  const alternativeHospitalPreviews: AlternativeHospitalPreview[] = [];
  if (patientCoordsValid) {
    const candidateHospitals = hospitals
      .filter((h) => h.id !== selectedHospital?.id && h.acceptanceStatus !== 'Diverting')
      .slice(0, 2);

    await Promise.all(
      candidateHospitals.map(async (hosp) => {
        const validH = isValidCoordPair(hosp.lat, hosp.lng);
        const straightKm = validH ? haversineKm(request.lat, request.lng, hosp.lat, hosp.lng) : null;
        if (!validH) {
          alternativeHospitalPreviews.push({
            hospitalId: hosp.id,
            hospitalName: hosp.name,
            acceptanceStatus: hosp.acceptanceStatus,
            straightLineDistanceKm: null,
            availableGeneralBeds: hosp.availableGeneralBeds,
            availableIcuBeds: hosp.availableIcuBeds,
            route: null,
            errorReason: 'Hospital coordinates invalid.',
          });
          return;
        }
        const osrmRes = await fetchOsrmRoutesWithAlternatives(
          request.lat,
          request.lng,
          hosp.lat,
          hosp.lng,
          3500
        );
        const recAcc = acceptanceRequests.find(
          (ar) => ar.requestId === request.id && ar.hospitalId === hosp.id
        );
        alternativeHospitalPreviews.push({
          hospitalId: hosp.id,
          hospitalName: hosp.name,
          acceptanceStatus: recAcc ? recAcc.status : `${hosp.acceptanceStatus} (Not Selected)`,
          straightLineDistanceKm: straightKm,
          availableGeneralBeds: hosp.availableGeneralBeds,
          availableIcuBeds: hosp.availableIcuBeds,
          route: osrmRes.routes[0] ?? null,
          errorReason: osrmRes.errorReason,
        });
      })
    );
  }

  // Traffic provider check (never invent traffic or claim OSRM has live traffic)
  const trafficStatus: TrafficStatusSummary = {
    providerConnected: false,
    condition: 'Traffic Information Unavailable',
    source: 'No external live traffic provider connected',
    lastUpdated: null,
    trafficEtaMinutes: null,
    note: 'Traffic data unavailable — standard OSRM routing estimate is shown separately. Standard OSRM estimates use road speed limits without live congestion.',
  };

  // Route Deviation Detection
  const checkedAt = new Date().toISOString();
  let deviation: RouteDeviationStatus;
  const referenceCoords =
    params.activeRouteCoordinates && params.activeRouteCoordinates.length >= 2
      ? params.activeRouteCoordinates
      : request.stage >= 4 && patientToHospital.routes[0]?.coordinates.length
        ? patientToHospital.routes[0].coordinates
        : ambulanceToPatient.routes[0]?.coordinates ?? [];

  if (!assignedAmbulance || referenceCoords.length < 2) {
    deviation = {
      checkedAt,
      status: 'Unavailable (Unassigned or No Route)',
      distanceFromRouteKm: null,
      thresholdKm,
      lastKnownAmbulanceLocation: assignedAmbulance
        ? {
            lat: assignedAmbulance.lat,
            lng: assignedAmbulance.lng,
            label: assignedAmbulance.locationLabel,
            updatedAt: assignedAmbulance.lastUpdated ?? null,
          }
        : null,
      isDemoData: assignedAmbulance ? assignedAmbulance.isDemo !== false : true,
      message: !assignedAmbulance
        ? 'No ambulance assigned — route deviation monitoring inactive.'
        : 'No verified route geometry available to measure ambulance deviation.',
    };
  } else {
    const validAmbCoords = isValidCoordPair(assignedAmbulance.lat, assignedAmbulance.lng);
    const ambUpdatedMs = assignedAmbulance.lastUpdated
      ? new Date(assignedAmbulance.lastUpdated).getTime()
      : NaN;
    const isFresh =
      Number.isFinite(ambUpdatedMs) &&
      (Date.now() - ambUpdatedMs) / 60_000 < STALE_THRESHOLD_MINUTES;

    if (!validAmbCoords || !isFresh) {
      deviation = {
        checkedAt,
        status: 'Unavailable (Stale or Missing Coordinates)',
        distanceFromRouteKm: null,
        thresholdKm,
        lastKnownAmbulanceLocation: {
          lat: assignedAmbulance.lat,
          lng: assignedAmbulance.lng,
          label: assignedAmbulance.locationLabel,
          updatedAt: assignedAmbulance.lastUpdated ?? null,
        },
        isDemoData: assignedAmbulance.isDemo !== false,
        message: !validAmbCoords
          ? 'Deviation detection paused: ambulance coordinates are missing or invalid.'
          : 'Deviation detection paused: ambulance location telemetry is stale (> 30 min old).',
      };
    } else {
      const distOffRouteKm = pointToPolylineMinDistanceKm(
        assignedAmbulance.lat,
        assignedAmbulance.lng,
        referenceCoords
      );
      const isDeviating = distOffRouteKm !== null && distOffRouteKm > thresholdKm;

      if (isDeviating && distOffRouteKm !== null) {
        recordRouteDeviationEvent({
          requestId: request.id,
          ambulanceId: assignedAmbulance.id,
          distanceFromRouteKm: distOffRouteKm,
          thresholdKm,
          ambulanceLat: assignedAmbulance.lat,
          ambulanceLng: assignedAmbulance.lng,
          isDemo: assignedAmbulance.isDemo !== false,
        });
      }

      deviation = {
        checkedAt,
        status: isDeviating ? 'Deviation Detected' : 'On Route',
        distanceFromRouteKm: distOffRouteKm,
        thresholdKm,
        lastKnownAmbulanceLocation: {
          lat: assignedAmbulance.lat,
          lng: assignedAmbulance.lng,
          label: assignedAmbulance.locationLabel,
          updatedAt: assignedAmbulance.lastUpdated ?? null,
        },
        isDemoData: assignedAmbulance.isDemo !== false,
        message: isDeviating
          ? `Route deviation warning (Demo Data): ${assignedAmbulance.id} is ${distOffRouteKm?.toFixed(2)} km off the selected route (threshold ${thresholdKm} km). Confirm recalculation to update route.`
          : `Ambulance ${assignedAmbulance.id} is within ${distOffRouteKm?.toFixed(2) ?? '0.00'} km of the selected route corridor (threshold ${thresholdKm} km).`,
      };
    }
  }

  return {
    evaluatedAt: new Date().toISOString(),
    requestId: request.id,
    patientName: request.patientName,
    emergencyType: request.emergencyType,
    severity: request.severity,
    patientLocationSource: request.locationSource,
    assignedAmbulance,
    ambulanceLocationSource: !assignedAmbulance
      ? 'Unassigned'
      : assignedAmbulance.isDemo !== false
        ? 'Demo Data'
        : 'Registered Unit',
    selectedHospital,
    hospitalAcceptanceStatus,
    hospitalAcceptanceConfirmed,
    ambulanceToPatient,
    patientToHospital,
    trafficStatus,
    deviation,
    alternativeHospitalPreviews,
  };
}

function maskPhoneNumber(raw: string | null | undefined, label: string): string {
  if (!raw || !raw.trim()) return `Masked (${label})`;
  const digits = raw.replace(/\D/g, '');
  const tail = digits.length >= 2 ? digits.slice(-2) : '••';
  return `Masked (•••-••${tail} · ${label})`;
}

const ELEVEN_STAGE_DEFINITIONS: Array<{
  stepNumber: number;
  key: JourneyMilestoneKey;
  title: string;
}> = [
  { stepNumber: 1, key: 'request_submitted', title: 'Emergency Request Submitted' },
  { stepNumber: 2, key: 'request_confirmed', title: 'Emergency Request Confirmed' },
  { stepNumber: 3, key: 'hospital_identified', title: 'Suitable Hospital Identified' },
  { stepNumber: 4, key: 'ambulance_assigned', title: 'Ambulance Assigned' },
  { stepNumber: 5, key: 'driver_accepted', title: 'Driver Accepted Assignment' },
  { stepNumber: 6, key: 'ambulance_started', title: 'Ambulance Started Journey' },
  { stepNumber: 7, key: 'arrived_at_patient', title: 'Ambulance Arrived at Patient Location' },
  { stepNumber: 8, key: 'patient_picked_up', title: 'Patient Picked Up' },
  { stepNumber: 9, key: 'patient_transporting', title: 'Patient Transporting to Hospital' },
  { stepNumber: 10, key: 'arrived_at_hospital', title: 'Ambulance Arrived at Hospital' },
  { stepNumber: 11, key: 'journey_completed', title: 'Emergency Journey Completed' },
];

export function buildModule7TrackingPayload(params: {
  role: TrackingRole;
  request: EmergencyRequest;
  ambulances: Ambulance[];
  hospitals: Hospital[];
  assignments: AmbulanceAssignmentRecord[];
  acceptanceRequests: HospitalAcceptanceRequest[];
  milestones: JourneyMilestoneRecord[];
  trackingNotifications: TrackingNotification[];
}): Module7TrackingPayload {
  const {
    role,
    request,
    ambulances,
    hospitals,
    assignments,
    acceptanceRequests,
    milestones,
    trackingNotifications,
  } = params;

  const assignedAmbulanceRaw = request.assignedAmbulanceId
    ? ambulances.find((a) => a.id === request.assignedAmbulanceId) ?? null
    : null;

  const reqAssignments = assignments
    .filter((a) => a.requestId === request.id)
    .sort((a, b) => new Date(b.assignedAt).getTime() - new Date(a.assignedAt).getTime());
  const latestAssignmentRaw = reqAssignments[0] ?? null;

  const selectedHospital = request.selectedHospitalId
    ? hospitals.find((h) => h.id === request.selectedHospitalId) ?? null
    : null;

  const matchingAcceptance = selectedHospital
    ? acceptanceRequests.find(
        (ar) => ar.requestId === request.id && ar.hospitalId === selectedHospital.id
      ) ?? null
    : null;

  const hospitalAcceptanceConfirmed =
    Boolean(request.hospitalAcceptanceConfirmed) ||
    matchingAcceptance?.status === 'Accepted';

  const hospitalAcceptanceStatus = !selectedHospital
    ? 'No Hospital Selected'
    : matchingAcceptance
      ? matchingAcceptance.status
      : request.hospitalAcceptanceConfirmed
        ? 'Accepted'
        : 'Acceptance Pending';

  const hospitalAcceptanceRespondedAt = matchingAcceptance?.respondedAt ?? null;

  const milestoneByKey = new Map<JourneyMilestoneKey, JourneyMilestoneRecord>();
  for (const m of milestones) {
    if (m.requestId === request.id) {
      milestoneByKey.set(m.milestoneKey, m);
    }
  }

  // Fallback only for Step 1 (request createdAt is genuine DB record timestamp)
  const hasMilestone = (k: JourneyMilestoneKey) => milestoneByKey.has(k);

  const driverRejected =
    latestAssignmentRaw &&
    (latestAssignmentRaw.driverAcceptanceStatus === 'Rejected' ||
      latestAssignmentRaw.driverAcceptanceStatus === 'Response Timeout') &&
    !assignedAmbulanceRaw;

  const hospitalRejected = matchingAcceptance?.status === 'Rejected';

  // Determine exact recorded completion per step without ever fabricating timestamps
  const isCompletedByStep = new Map<number, boolean>();
  isCompletedByStep.set(1, true);
  isCompletedByStep.set(2, hasMilestone('request_confirmed') || request.stage >= 1);
  isCompletedByStep.set(
    3,
    Boolean(selectedHospital) && (hospitalAcceptanceConfirmed || hasMilestone('hospital_identified'))
  );
  isCompletedByStep.set(
    4,
    Boolean(assignedAmbulanceRaw) || hasMilestone('ambulance_assigned')
  );
  isCompletedByStep.set(
    5,
    (latestAssignmentRaw?.driverAcceptanceStatus === 'Accepted' && Boolean(assignedAmbulanceRaw)) ||
      hasMilestone('driver_accepted')
  );
  isCompletedByStep.set(
    6,
    hasMilestone('ambulance_started') ||
      (Boolean(assignedAmbulanceRaw) &&
        (assignedAmbulanceRaw?.status === 'En Route to Patient' ||
          assignedAmbulanceRaw?.status === 'On the Way' ||
          request.stage >= 3))
  );
  isCompletedByStep.set(7, hasMilestone('arrived_at_patient') || request.stage >= 4);
  isCompletedByStep.set(8, hasMilestone('patient_picked_up') || request.stage >= 4);
  isCompletedByStep.set(
    9,
    hasMilestone('patient_transporting') ||
      (request.stage >= 5 && request.stage < 8) ||
      request.stage >= 7
  );
  isCompletedByStep.set(10, hasMilestone('arrived_at_hospital') || request.stage >= 7);
  isCompletedByStep.set(11, hasMilestone('journey_completed') || request.stage >= 8);

  // Determine highest contiguous completed step
  let highestCompleted = 0;
  for (let step = 1; step <= 11; step++) {
    if (isCompletedByStep.get(step)) {
      highestCompleted = step;
    } else {
      break;
    }
  }
  const currentStep = highestCompleted < 11 ? highestCompleted + 1 : null;

  const journeyStages: JourneyStageItem[] = ELEVEN_STAGE_DEFINITIONS.map((def) => {
    const rec = milestoneByKey.get(def.key);
    const completed = Boolean(isCompletedByStep.get(def.stepNumber));

    // Special rejected/pending overrides that accurately reflect DB workflow state
    if (def.stepNumber === 3 && hospitalRejected) {
      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'rejected',
        statusLabel: 'Hospital Rejected Acceptance',
        recordedAt: matchingAcceptance?.respondedAt ?? rec?.timestamp ?? null,
        actor: matchingAcceptance?.respondedBy ?? selectedHospital?.name ?? null,
        details:
          matchingAcceptance?.responseNote ||
          `${selectedHospital?.name ?? 'Selected hospital'} rejected admission. Select an alternate hospital in Module 4.`,
      };
    }

    if (
      def.stepNumber === 3 &&
      selectedHospital &&
      !hospitalAcceptanceConfirmed &&
      !hospitalRejected
    ) {
      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'pending',
        statusLabel: 'Hospital Acceptance Pending',
        recordedAt: rec?.timestamp ?? matchingAcceptance?.requestedAt ?? null,
        actor: rec?.actor ?? 'Module 4 Hospital Coordination',
        details: `${selectedHospital.name} is selected (${hospitalAcceptanceStatus}). Awaiting explicit hospital bed acceptance.`,
      };
    }

    if (def.stepNumber === 5 && driverRejected) {
      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'rejected',
        statusLabel: `Driver ${latestAssignmentRaw?.driverAcceptanceStatus ?? 'Rejected'}`,
        recordedAt: latestAssignmentRaw?.respondedAt ?? null,
        actor: latestAssignmentRaw?.driverName ?? null,
        details:
          latestAssignmentRaw?.rejectionReason ||
          `${latestAssignmentRaw?.driverName ?? 'Driver'} did not accept dispatch. Assign another ambulance in Module 5.`,
      };
    }

    if (
      def.stepNumber === 5 &&
      assignedAmbulanceRaw &&
      latestAssignmentRaw &&
      latestAssignmentRaw.driverAcceptanceStatus === 'Awaiting Driver Response'
    ) {
      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'pending',
        statusLabel: 'Driver Acceptance Pending',
        recordedAt: latestAssignmentRaw.assignedAt,
        actor: latestAssignmentRaw.driverName,
        details: `Assigned ${assignedAmbulanceRaw.id} (${assignedAmbulanceRaw.driverName}). Awaiting explicit driver acceptance.`,
      };
    }

    if (completed) {
      let recordedAt: string | null = rec?.timestamp ?? null;
      let actor: string | null = rec?.actor ?? null;
      let details = rec?.details ?? `${def.title} recorded.`;

      if (!recordedAt && def.stepNumber === 1) {
        recordedAt = request.createdAt;
        actor = 'Dispatch Intake';
        details = `${request.emergencyType} (${request.severity}) logged at ${request.locationLabel}.`;
      } else if (!recordedAt && def.stepNumber === 2) {
        recordedAt = request.createdAt;
        actor = 'Triage Intake';
        details = `Patient pickup coordinates verified (${request.locationSource}).`;
      } else if (!recordedAt && def.stepNumber === 3 && selectedHospital) {
        recordedAt = matchingAcceptance?.respondedAt ?? null;
        actor = matchingAcceptance?.respondedBy ?? selectedHospital.name;
        details = `${selectedHospital.name} confirmed (${hospitalAcceptanceStatus}).`;
      } else if (!recordedAt && def.stepNumber === 4 && latestAssignmentRaw) {
        recordedAt = latestAssignmentRaw.assignedAt;
        actor = 'Smart Allocator';
        details = `Assigned ${latestAssignmentRaw.ambulanceId} (${latestAssignmentRaw.driverName}).`;
      } else if (!recordedAt && def.stepNumber === 5 && latestAssignmentRaw) {
        recordedAt = latestAssignmentRaw.respondedAt ?? null;
        actor = latestAssignmentRaw.driverName;
        details = `Driver ${latestAssignmentRaw.driverName} accepted dispatch.`;
      }

      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'completed',
        statusLabel: 'Completed',
        recordedAt,
        actor,
        details,
      };
    }

    if (currentStep === def.stepNumber) {
      return {
        stepNumber: def.stepNumber,
        key: def.key,
        title: def.title,
        status: 'current',
        statusLabel: 'Current / Awaiting Confirmation',
        recordedAt: null,
        actor: null,
        details: `Current stage awaiting operator or driver confirmation for ${def.title.toLowerCase()}.`,
      };
    }

    return {
      stepNumber: def.stepNumber,
      key: def.key,
      title: def.title,
      status: 'upcoming',
      statusLabel: 'Upcoming',
      recordedAt: null,
      actor: null,
      details: 'Not recorded yet.',
    };
  });

  // Patient Pickup Status strictly derived from confirmed milestones/DB stages
  let pickupStatus: PatientPickupTrackingStatus = 'Waiting for Ambulance';
  if (isCompletedByStep.get(11)) {
    pickupStatus = 'Journey Completed';
  } else if (isCompletedByStep.get(10)) {
    pickupStatus = 'Hospital Arrived';
  } else if (isCompletedByStep.get(9)) {
    pickupStatus = 'Patient Transporting';
  } else if (isCompletedByStep.get(8)) {
    pickupStatus = 'Patient Pickup Confirmed';
  } else if (isCompletedByStep.get(7)) {
    pickupStatus = 'Ambulance Arrived';
  }

  // Ambulance location status (never represent stale or simulated telemetry as live)
  let ambulanceLocationStatus: Module7TrackingPayload['ambulanceLocationStatus'] =
    'Ambulance location unavailable';
  let ambulanceLocationFresh = false;
  if (assignedAmbulanceRaw) {
    const validCoords = isValidCoordPair(assignedAmbulanceRaw.lat, assignedAmbulanceRaw.lng);
    if (!validCoords) {
      ambulanceLocationStatus = 'Ambulance location unavailable';
    } else {
      const updatedMs = assignedAmbulanceRaw.lastUpdated
        ? new Date(assignedAmbulanceRaw.lastUpdated).getTime()
        : NaN;
      const ageMinutes = Number.isFinite(updatedMs)
        ? (Date.now() - updatedMs) / 60_000
        : Infinity;
      ambulanceLocationFresh = ageMinutes < STALE_THRESHOLD_MINUTES;
      if (!ambulanceLocationFresh) {
        ambulanceLocationStatus = 'Last Known (Stale)';
      } else if (assignedAmbulanceRaw.isDemo !== false) {
        ambulanceLocationStatus = 'Demo Data (Simulated)';
      } else {
        ambulanceLocationStatus = 'Registered Unit';
      }
    }
  }

  // Sequential allowed transitions (strictly restricted by role)
  const allowedActions: TrackingTransitionAction[] = [];
  const driverAccepted =
    Boolean(assignedAmbulanceRaw) &&
    (!latestAssignmentRaw || latestAssignmentRaw.driverAcceptanceStatus === 'Accepted');

  if (role !== 'requester' && request.stage < 8 && assignedAmbulanceRaw && driverAccepted) {
    if (!isCompletedByStep.get(6)) {
      allowedActions.push('start_journey');
    } else if (!isCompletedByStep.get(7)) {
      allowedActions.push('arrive_at_patient');
    } else if (!isCompletedByStep.get(8)) {
      allowedActions.push('confirm_pickup');
    } else if (!isCompletedByStep.get(9)) {
      allowedActions.push('start_transport');
    } else if (!isCompletedByStep.get(10) && selectedHospital) {
      allowedActions.push('confirm_hospital_arrival');
    } else if (isCompletedByStep.get(10) && !isCompletedByStep.get(11)) {
      allowedActions.push('complete_journey');
    }
  }

  // Role-based field redaction
  const driverContactMasked = role === 'requester';
  const driverCannotSeePatientPhone =
    role === 'driver' && (!assignedAmbulanceRaw || !driverAccepted);

  const redactedRequest: Module7TrackingPayload['request'] = {
    ...request,
    contactNumber: driverCannotSeePatientPhone
      ? maskPhoneNumber(request.contactNumber, 'Visible After Assignment Acceptance')
      : request.contactNumber,
    alternateContactNumber: driverCannotSeePatientPhone
      ? undefined
      : request.alternateContactNumber,
    contactMasked: driverCannotSeePatientPhone,
  };

  const redactedAmbulance: Module7TrackingPayload['assignedAmbulance'] =
    assignedAmbulanceRaw
      ? {
          ...assignedAmbulanceRaw,
          driverContactNumber: driverContactMasked
            ? maskPhoneNumber(
                assignedAmbulanceRaw.driverContactNumber,
                'Coordinator & Driver Only'
              )
            : assignedAmbulanceRaw.driverContactNumber,
          contactNumber: driverContactMasked
            ? maskPhoneNumber(
                assignedAmbulanceRaw.contactNumber,
                'Coordinator & Driver Only'
              )
            : assignedAmbulanceRaw.contactNumber,
          driverContactMasked,
        }
      : null;

  const redactedAssignment: Module7TrackingPayload['activeAssignment'] =
    latestAssignmentRaw
      ? {
          ...latestAssignmentRaw,
          driverContactNumber: driverContactMasked
            ? maskPhoneNumber(
                latestAssignmentRaw.driverContactNumber,
                'Coordinator & Driver Only'
              )
            : latestAssignmentRaw.driverContactNumber,
          driverContactMasked,
        }
      : null;

  const roleNameMap: Record<TrackingRole, TrackingNotificationRole> = {
    coordinator: 'Coordinator',
    driver: 'Driver',
    requester: 'Requester',
  };
  const targetNotifRole = roleNameMap[role];
  const notifications = trackingNotifications.filter((n) =>
    role === 'coordinator'
      ? n.recipientRole === 'Coordinator'
      : n.recipientRole === targetNotifRole && n.requestId === request.id
  );

  return {
    evaluatedAt: new Date().toISOString(),
    role,
    authDisclosure:
      'Demo Role Switcher (no sign-in server configured). Server enforces role field masking and transition permissions per selected operational role.',
    request: redactedRequest,
    assignedAmbulance: redactedAmbulance,
    activeAssignment: redactedAssignment,
    selectedHospital,
    hospitalAcceptanceStatus,
    hospitalAcceptanceConfirmed,
    hospitalAcceptanceRespondedAt,
    pickupStatus,
    ambulanceLocationStatus,
    ambulanceLocationFresh,
    journeyStages,
    allowedActions,
    notifications,
  };
}




