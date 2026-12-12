import type {
  AcceptanceStatus,
  AlertRecipientRole,
  Ambulance,
  AmbulanceAssignmentRecord,
  AmbulanceEquipmentOption,
  AmbulanceRecommendation,
  AmbulanceStatus,
  AmbulanceType,
  AppStateSnapshot,
  EmergencyDeptStatus,
  EmergencyRequest,
  EmergencyType,
  ExternalChannelStatus,
  Hospital,
  HospitalAcceptanceRequest,
  HospitalAcceptanceWorkflowStatus,
  HospitalCapabilityFlags,
  HospitalRecommendation,
  HospitalType,
  MedicalSpecialty,
  Module4EvaluationResult,
  Module5EvaluationResult,
  Module6OptimizationResult,
  Module7TrackingPayload,
  Module8AlertsPayload,
  NotificationPreferenceSettings,
  ReceivingCapability,
  RequiredBedOption,
  RequiredFacilityOption,
  RouteDeviationEvent,
  RouteLeg,
  SeverityLevel,
  SpecialistAvailabilityState,
  TrackingRole,
  TrackingTransitionAction,
} from '../types/mediroute';

const RAW_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const LAST_SYNCED_STATE_KEY = 'mediroute_last_synced_state_v1';

export type AppRole = 'Coordinator' | 'Hospital' | 'Driver' | 'Requester';

let activeApiRole: AppRole = 'Coordinator';

export function setActiveApiRole(role: AppRole): void {
  activeApiRole = role;
}

export function getActiveApiRole(): AppRole {
  return activeApiRole;
}

export type ApiErrorCode =
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'NON_JSON_RESPONSE'
  | 'INVALID_JSON';

export class ApiRequestError extends Error {
  readonly status?: number;
  readonly code: ApiErrorCode;
  readonly contentType?: string;

  constructor(
    message: string,
    opts: { status?: number; code: ApiErrorCode; contentType?: string }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = opts.status;
    this.code = opts.code;
    this.contentType = opts.contentType;
  }
}

function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return RAW_API_BASE_URL ? `${RAW_API_BASE_URL}${normalizedPath}` : normalizedPath;
}

function summarizeNonJsonBody(rawText: string): string {
  const cleaned = rawText
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Empty response body';
  return cleaned.length > 140 ? `${cleaned.slice(0, 140)}...` : cleaned;
}

function isJsonMimeType(contentType: string): boolean {
  const normalized = contentType.toLowerCase();
  return normalized.includes('application/json') || normalized.includes('+json');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isRetryableApiError(err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return false;
  if (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT') return true;
  if (err.code === 'HTTP_ERROR' && err.status && [502, 503, 504].includes(err.status)) return true;
  return false;
}

async function performSingleRequest<T>(
  url: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, headers: optionHeaders, ...restOptions } =
    options ?? {};
  const targetUrl = buildApiUrl(url);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      cache: 'no-store',
      ...restOptions,
      signal: restOptions.signal ?? controller.signal,
      headers: {
        Accept: 'application/json',
        'X-MediRoute-Role': activeApiRole,
        ...(restOptions.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(optionHeaders ?? {}),
      },
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new ApiRequestError(
        `Request to ${url} timed out after ${Math.round(timeoutMs / 1000)}s. Verify the MediRoute backend server is running and retry.`,
        { code: 'TIMEOUT' }
      );
    }
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new ApiRequestError(
      `Network error: unable to reach the MediRoute backend server at ${targetUrl}${detail}. Confirm the server is running and retry.`,
      { code: 'NETWORK_ERROR' }
    );
  } finally {
    window.clearTimeout(timeoutId);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const hasJsonContentType = isJsonMimeType(contentType);

  let rawText = '';
  try {
    rawText = await res.text();
  } catch (err) {
    throw new ApiRequestError(
      `Failed reading server response from ${url} (HTTP ${res.status}): ${
        err instanceof Error ? err.message : 'Unknown stream error'
      }`,
      { status: res.status, code: 'NETWORK_ERROR', contentType }
    );
  }

  if (!res.ok) {
    if (hasJsonContentType && rawText.trim().length > 0) {
      try {
        const parsedErr = JSON.parse(rawText) as { error?: unknown; message?: unknown };
        const serverMsg =
          typeof parsedErr.error === 'string'
            ? parsedErr.error
            : typeof parsedErr.message === 'string'
              ? parsedErr.message
              : null;
        if (serverMsg) {
          throw new ApiRequestError(serverMsg, {
            status: res.status,
            code: 'HTTP_ERROR',
            contentType,
          });
        }
      } catch (parseErr) {
        if (parseErr instanceof ApiRequestError) throw parseErr;
      }
    }

    const snippet = summarizeNonJsonBody(rawText);
    const statusLabel = res.statusText ? ` ${res.statusText}` : '';
    throw new ApiRequestError(
      `Backend returned HTTP ${res.status}${statusLabel} for ${url}: ${snippet}`,
      { status: res.status, code: 'HTTP_ERROR', contentType }
    );
  }

  if (!hasJsonContentType) {
    const snippet = summarizeNonJsonBody(rawText);
    throw new ApiRequestError(
      `Unexpected non-JSON response from ${url} (HTTP ${res.status}, Content-Type: "${
        contentType || 'missing'
      }"): ${snippet}. Verify the backend server is running and handling /api requests.`,
      { status: res.status, code: 'NON_JSON_RESPONSE', contentType }
    );
  }

  if (!rawText.trim()) {
    throw new ApiRequestError(
      `Backend returned an empty JSON body (HTTP ${res.status}) for ${url}.`,
      { status: res.status, code: 'INVALID_JSON', contentType }
    );
  }

  try {
    return JSON.parse(rawText) as T;
  } catch (err) {
    throw new ApiRequestError(
      `Invalid JSON received from ${url}: ${
        err instanceof Error ? err.message : 'Malformed JSON payload'
      }`,
      { status: res.status, code: 'INVALID_JSON', contentType }
    );
  }
}

async function requestJson<T>(
  url: string,
  options?: RequestInit & { timeoutMs?: number; maxRetries?: number }
): Promise<T> {
  const method = (options?.method ?? 'GET').toUpperCase();
  const isIdempotentRead = method === 'GET' || method === 'HEAD';
  const maxRetries = options?.maxRetries ?? (isIdempotentRead ? 2 : 0);

  let attempt = 0;
  let lastError: unknown;
  while (attempt <= maxRetries) {
    try {
      return await performSingleRequest<T>(url, options);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isIdempotentRead || !isRetryableApiError(err)) {
        throw err;
      }
      const backoffMs = 450 * (attempt + 1);
      await sleepMs(backoffMs);
      attempt += 1;
    }
  }
  throw lastError;
}

export function normalizeStateSnapshot(raw: unknown): AppStateSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiRequestError(
      'Invalid MediRoute operations state payload received from backend.',
      { code: 'INVALID_JSON' }
    );
  }
  const obj = raw as Record<string, unknown>;
  const safeArray = <T>(val: unknown): T[] => (Array.isArray(val) ? (val as T[]) : []);

  return {
    hospitals: safeArray<Hospital>(obj.hospitals),
    hospitalBedHistory: safeArray(obj.hospitalBedHistory),
    hospitalAcceptanceRequests: safeArray(obj.hospitalAcceptanceRequests),
    ambulances: safeArray<Ambulance>(obj.ambulances),
    ambulanceAssignments: safeArray(obj.ambulanceAssignments),
    ambulanceNotifications: safeArray(obj.ambulanceNotifications),
    routeDeviationEvents: safeArray(obj.routeDeviationEvents),
    trackingMilestones: safeArray(obj.trackingMilestones),
    trackingNotifications: safeArray(obj.trackingNotifications),
    automatedAlerts: safeArray(obj.automatedAlerts),
    notificationPreferences: safeArray(obj.notificationPreferences),
    requests: safeArray<EmergencyRequest>(obj.requests),
    notifications: safeArray(obj.notifications),
    staleThresholdMinutes:
      typeof obj.staleThresholdMinutes === 'number' &&
      Number.isFinite(obj.staleThresholdMinutes) &&
      obj.staleThresholdMinutes > 0
        ? obj.staleThresholdMinutes
        : 30,
    demoMode: typeof obj.demoMode === 'boolean' ? obj.demoMode : true,
  };
}

export function saveLastSyncedState(snapshot: AppStateSnapshot): void {
  try {
    window.localStorage.setItem(
      LAST_SYNCED_STATE_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), snapshot })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastSyncedState(): { savedAt: string; snapshot: AppStateSnapshot } | null {
  try {
    const raw = window.localStorage.getItem(LAST_SYNCED_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; snapshot?: unknown };
    if (!parsed || typeof parsed !== 'object' || !parsed.snapshot) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      snapshot: normalizeStateSnapshot(parsed.snapshot),
    };
  } catch {
    return null;
  }
}

export function createOfflineDemoFallbackSnapshot(): {
  savedAt: string | null;
  snapshot: AppStateSnapshot;
} {
  const cached = loadLastSyncedState();
  if (cached) {
    return { savedAt: cached.savedAt, snapshot: cached.snapshot };
  }
  const nowIso = new Date().toISOString();
  return {
    savedAt: null,
    snapshot: {
      hospitals: [
        {
          id: 'HSP-01',
          name: 'St. Jude Trauma & Heart Center (Offline Snapshot)',
          address: '1420 Divisadero Medical Pkwy, San Francisco',
          hospitalType: 'Multi-Speciality',
          city: 'San Francisco',
          state: 'CA',
          isDemo: true,
          lat: 37.7849,
          lng: -122.4394,
          totalGeneralBeds: 120,
          availableGeneralBeds: 18,
          reservedGeneralBeds: 9,
          totalIcuBeds: 32,
          availableIcuBeds: 6,
          reservedIcuBeds: 4,
          facilities: ['Trauma Level I', 'Cath Lab', 'Cardiac ICU', 'Surgical ER', 'CT/MRI 24x7'],
          specialistsAvailable: ['Cardiologist', 'Trauma Surgeon', 'Emergency Physician'],
          receivingCapability: 'Full Trauma & ALS',
          acceptanceStatus: 'Accepting',
          lastUpdated: nowIso,
        },
      ],
      hospitalBedHistory: [],
      hospitalAcceptanceRequests: [],
      ambulances: [
        {
          id: 'AMB-101',
          callsign: 'MEDIC-101',
          driverName: 'Marcus Reed',
          type: 'Critical Care Ambulance',
          status: 'Available',
          lat: 37.779,
          lng: -122.429,
          locationLabel: 'Civic Center Staging Post',
          equipment: ['Defibrillator', 'Oxygen Support', 'ICU Support'],
          cardiacMonitoring: true,
          respiratorySupport: true,
          assignedRequestId: null,
          speedKmh: 48,
          lastUpdated: nowIso,
          isDemo: true,
        },
      ],
      ambulanceAssignments: [],
      ambulanceNotifications: [],
      routeDeviationEvents: [],
      trackingMilestones: [],
      trackingNotifications: [],
      automatedAlerts: [],
      notificationPreferences: [],
      requests: [
        {
          id: 'EMR-OFFLINE-001',
          patientName: 'Offline Demo Case',
          contactNumber: '(415) 555-0199',
          emergencyType: 'Cardiac Emergency',
          severity: 'Critical',
          requiredBedType: 'ICU',
          requiredFacilities: ['Cath Lab', 'Cardiac ICU'],
          requiredSpecialty: 'Cardiologist',
          coordinatorApprovalStatus: 'Pending Coordinator Review',
          locationLabel: 'Market St & 7th, San Francisco',
          lat: 37.7786,
          lng: -122.4126,
          locationSource: 'Simulated GPS',
          notes: 'Read-only offline fallback record shown because backend is disconnected.',
          stage: 1,
          assignedAmbulanceId: null,
          selectedHospitalId: null,
          hospitalAcceptanceConfirmed: false,
          etaMinutes: null,
          distanceKm: null,
          delayedAlert: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          timeline: [
            {
              stage: 1,
              label: 'Emergency Request Received',
              timestamp: nowIso,
              actor: 'Offline Fallback',
              note: 'Reconnect to MediRoute backend to submit or dispatch live requests.',
            },
          ],
        },
      ],
      notifications: [],
      staleThresholdMinutes: 30,
      demoMode: true,
    },
  };
}

export const api = {
  checkHealth: () =>
    requestJson<{
      ok: boolean;
      status: string;
      database: string;
      counts?: Record<string, number>;
      timestamp: string;
    }>('/api/health', { timeoutMs: 8000, maxRetries: 1 }),

  getState: async (): Promise<AppStateSnapshot> => {
    const raw = await requestJson<unknown>('/api/state', { maxRetries: 2 });
    const normalized = normalizeStateSnapshot(raw);
    saveLastSyncedState(normalized);
    return normalized;
  },

  createRequest: (payload: {
    patientName: string;
    contactNumber: string;
    alternateContactNumber?: string;
    patientAge?: number;
    gender?: string;
    emergencyType: EmergencyType;
    severity: SeverityLevel;
    requiredSpecialty?: MedicalSpecialty;
    coordinatorVerified?: boolean;
    coordinatorName?: string;
    locationLabel: string;
    address?: string;
    area?: string;
    city?: string;
    landmark?: string;
    lat: number;
    lng: number;
    locationSource: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
    notes: string;
  }) =>
    requestJson<{
      request: EmergencyRequest;
      hospitalRecommendations: HospitalRecommendation[];
      ambulanceRecommendations: AmbulanceRecommendation[];
      state: AppStateSnapshot;
    }>('/api/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyRequestSpecialty: (
    id: string,
    payload: {
      emergencyType?: EmergencyType;
      requiredSpecialty?: MedicalSpecialty;
      requiredBedType?: 'ICU' | 'General';
      requiredFacilities?: string[];
      approvalStatus?: 'Verified' | 'Overridden';
      coordinatorName?: string;
      note?: string;
    }
  ) =>
    requestJson<{ request: EmergencyRequest; state: AppStateSnapshot }>(
      `/api/requests/${id}/verify-specialty`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  updateLocation: (
    id: string,
    payload: {
      lat: number;
      lng: number;
      locationLabel: string;
      locationSource: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
    }
  ) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/location`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getRecommendations: (id: string) =>
    requestJson<{
      request: EmergencyRequest;
      hospitalRecommendations: HospitalRecommendation[];
      ambulanceRecommendations: AmbulanceRecommendation[];
    }>(`/api/requests/${id}/recommendations`),

  assignAmbulance: (id: string, ambulanceId?: string) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/assign-ambulance`, {
      method: 'POST',
      body: JSON.stringify({ ambulanceId }),
    }),

  selectHospital: (id: string, hospitalId: string) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/select-hospital`, {
      method: 'POST',
      body: JSON.stringify({ hospitalId }),
    }),

  confirmHospitalAcceptance: (id: string) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/confirm-acceptance`, {
      method: 'POST',
    }),

  advanceStage: (id: string, targetStage?: number) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/advance-stage`, {
      method: 'POST',
      body: JSON.stringify({ targetStage }),
    }),

  toggleDelay: (id: string) =>
    requestJson<{ state: AppStateSnapshot }>(`/api/requests/${id}/toggle-delay`, {
      method: 'POST',
    }),

  updateHospitalBeds: (
    hospitalId: string,
    payload: {
      totalGeneralBeds?: number;
      availableGeneralBeds?: number;
      reservedGeneralBeds?: number;
      totalIcuBeds?: number;
      availableIcuBeds?: number;
      reservedIcuBeds?: number;
      acceptanceStatus?: AcceptanceStatus;
      emergencyStatus?: EmergencyDeptStatus;
      receivingCapability?: ReceivingCapability;
      staffIdentifier?: string;
      specialistsAvailable?: MedicalSpecialty[];
      specialistAvailabilityStatus?: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
      capabilityFlags?: Partial<HospitalCapabilityFlags>;
    }
  ) =>
    requestJson<{ hospital?: Hospital; state: AppStateSnapshot }>(`/api/hospitals/${hospitalId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  registerHospital: (payload: {
    name: string;
    registrationId: string;
    hospitalType: HospitalType;
    contactNumber: string;
    email: string;
    streetAddress: string;
    city: string;
    state: string;
    pinCode: string;
    lat: number;
    lng: number;
    totalGeneralBeds: number;
    availableGeneralBeds: number;
    totalIcuBeds: number;
    availableIcuBeds: number;
    emergencyStatus: EmergencyDeptStatus;
    specialistsAvailable?: MedicalSpecialty[];
    specialistAvailabilityStatus?: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
    capabilityFlags?: Partial<HospitalCapabilityFlags>;
  }) =>
    requestJson<{ hospital: Hospital; state: AppStateSnapshot }>('/api/hospitals', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  simulateTick: () =>
    requestJson<{ state: AppStateSnapshot }>('/api/simulate-tick', {
      method: 'POST',
    }),

  getRoute: (fromLat: number, fromLng: number, toLat: number, toLng: number) =>
    requestJson<RouteLeg>(
      `/api/route?fromLat=${fromLat}&fromLng=${fromLng}&toLat=${toLat}&toLng=${toLng}`
    ),

  markNotificationsRead: () =>
    requestJson<{ state: AppStateSnapshot }>('/api/notifications/read-all', {
      method: 'POST',
    }),

  resetDemo: () =>
    requestJson<{ state: AppStateSnapshot }>('/api/demo/reset', {
      method: 'POST',
    }),

  getAiTriageBrief: (requestId: string) =>
    requestJson<{ brief: string }>('/api/ai/triage-brief', {
      method: 'POST',
      body: JSON.stringify({ requestId }),
    }),

  evaluateModule4: (payload: {
    requestId: string;
    patientName?: string;
    patientLat?: number | null;
    patientLng?: number | null;
    locationLabel?: string;
    emergencyType?: string;
    severity?: SeverityLevel;
    requiredSpecialty?: MedicalSpecialty;
    requiredBedType?: RequiredBedOption;
    requiredFacilities?: RequiredFacilityOption[];
  }) =>
    requestJson<Module4EvaluationResult>('/api/module4/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestHospitalAcceptance: (payload: {
    requestId: string;
    hospitalId: string;
    patientName: string;
    emergencyType: string;
    severity: SeverityLevel;
    requiredBedType: RequiredBedOption;
    requiredFacilities: RequiredFacilityOption[];
  }) =>
    requestJson<{ acceptanceRequest: HospitalAcceptanceRequest; state: AppStateSnapshot }>(
      '/api/acceptance-requests',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  respondHospitalAcceptance: (
    acceptanceRequestId: string,
    payload: {
      status: Exclude<HospitalAcceptanceWorkflowStatus, 'Not Contacted' | 'Acceptance Requested'>;
      respondedBy?: string;
      responseNote?: string;
    }
  ) =>
    requestJson<{ acceptanceRequest: HospitalAcceptanceRequest; state: AppStateSnapshot }>(
      `/api/acceptance-requests/${acceptanceRequestId}/respond`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  registerAmbulance: (payload: {
    id: string;
    vehicleRegistrationNumber: string;
    type: AmbulanceType;
    vehicleModel: string;
    operatingProvider: string;
    contactNumber: string;
    driverName: string;
    driverId: string;
    driverContactNumber: string;
    driverLicenseNumber?: string;
    equipment: AmbulanceEquipmentOption[];
    crewQualifications?: string[];
    cardiacMonitoring?: boolean;
    respiratorySupport?: boolean;
    neonatalIncubator?: boolean;
    lat: number;
    lng: number;
    baseLocation: string;
    locationLabel?: string;
    status: AmbulanceStatus;
  }) =>
    requestJson<{ ambulance: Ambulance; state: AppStateSnapshot }>('/api/ambulances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAmbulance: (
    ambulanceId: string,
    payload: Partial<{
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
      crewQualifications: string[];
      cardiacMonitoring: boolean;
      respiratorySupport: boolean;
      neonatalIncubator: boolean;
      lat: number;
      lng: number;
      baseLocation: string;
      locationLabel: string;
      status: AmbulanceStatus;
    }>
  ) =>
    requestJson<{ ambulance?: Ambulance; state: AppStateSnapshot }>(
      `/api/ambulances/${ambulanceId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  evaluateModule5: (payload: {
    requestId: string;
    requiredCapabilities?: AmbulanceEquipmentOption[];
  }) =>
    requestJson<Module5EvaluationResult>('/api/module5/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createAmbulanceAssignment: (payload: {
    requestId: string;
    ambulanceId: string;
    distanceKm?: number | null;
    estimatedTravelMinutes?: number | null;
    routeSource?: string | null;
    requiredCapabilities?: AmbulanceEquipmentOption[];
  }) =>
    requestJson<{ assignment: AmbulanceAssignmentRecord; state: AppStateSnapshot }>(
      '/api/ambulance-assignments',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  respondAmbulanceAssignment: (
    assignmentId: string,
    payload: {
      status: 'Accepted' | 'Rejected' | 'Response Timeout';
      rejectionReason?: string;
    }
  ) =>
    requestJson<{ assignment: AmbulanceAssignmentRecord; state: AppStateSnapshot }>(
      `/api/ambulance-assignments/${assignmentId}/respond`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  advanceAmbulanceAssignmentStatus: (
    assignmentId: string,
    payload: {
      targetStage: number;
      note?: string;
    }
  ) =>
    requestJson<{ assignment: AmbulanceAssignmentRecord; state: AppStateSnapshot }>(
      `/api/ambulance-assignments/${assignmentId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  approveAmbulanceAssignment: (assignmentId: string, coordinatorName?: string) =>
    requestJson<{ assignment: AmbulanceAssignmentRecord; state: AppStateSnapshot }>(
      `/api/ambulance-assignments/${assignmentId}/approve`,
      {
        method: 'PATCH',
        body: JSON.stringify({ coordinatorName }),
      }
    ),

  markAmbulanceNotificationRead: (notificationId: string) =>
    requestJson<{ state: AppStateSnapshot }>(
      `/api/ambulance-notifications/${notificationId}/read`,
      {
        method: 'PATCH',
      }
    ),

  optimizeModule6Routes: (payload: {
    requestId: string;
    deviationThresholdKm?: number;
    confirmDeviationRecalculation?: boolean;
    activeRouteCoordinates?: [number, number][];
  }) =>
    requestJson<{
      optimization: Module6OptimizationResult;
      routeDeviationEvents: RouteDeviationEvent[];
    }>('/api/module6/optimize', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  switchModule6Hospital: (payload: {
    requestId: string;
    hospitalId: string;
    coordinatorName?: string;
  }) =>
    requestJson<{
      state: AppStateSnapshot;
      optimization: Module6OptimizationResult;
      routeDeviationEvents: RouteDeviationEvent[];
    }>('/api/module6/switch-hospital', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getModule7Tracking: (requestId: string, role: TrackingRole) =>
    requestJson<Module7TrackingPayload>(
      `/api/module7/tracking?requestId=${encodeURIComponent(requestId)}&role=${encodeURIComponent(role)}`,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-MediRoute-Role': role,
        },
      }
    ),

  transitionModule7Journey: (payload: {
    requestId: string;
    action: TrackingTransitionAction;
    role: TrackingRole;
    note?: string;
  }) =>
    requestJson<{
      tracking: Module7TrackingPayload;
      state: AppStateSnapshot;
    }>('/api/module7/transition', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MediRoute-Role': payload.role,
      },
      body: JSON.stringify(payload),
    }),

  markTrackingNotificationRead: (notificationId: string) =>
    requestJson<{ state: AppStateSnapshot }>(
      `/api/module7/notifications/${encodeURIComponent(notificationId)}/read`,
      {
        method: 'PATCH',
      }
    ),

  markAllTrackingNotificationsRead: (payload: {
    role?: TrackingRole;
    requestId?: string;
  }) =>
    requestJson<{ state: AppStateSnapshot }>('/api/module7/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getModule8Alerts: (role: AlertRecipientRole) =>
    requestJson<Module8AlertsPayload>(
      `/api/module8/alerts?role=${encodeURIComponent(role)}`,
      {
        headers: {
          'Content-Type': 'application/json',
          'X-MediRoute-Role': role,
        },
      }
    ),

  markModule8AlertRead: (alertId: string, role: AlertRecipientRole) =>
    requestJson<{ state: AppStateSnapshot }>(
      `/api/module8/alerts/${encodeURIComponent(alertId)}/read`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-MediRoute-Role': role,
        },
        body: JSON.stringify({ role }),
      }
    ),

  markAllModule8AlertsRead: (payload: { role?: AlertRecipientRole; requestId?: string }) =>
    requestJson<{ state: AppStateSnapshot }>('/api/module8/alerts/read-all', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(payload.role ? { 'X-MediRoute-Role': payload.role } : {}),
      },
      body: JSON.stringify(payload),
    }),

  acknowledgeModule8Alert: (
    alertId: string,
    role: AlertRecipientRole,
    acknowledgedBy?: string
  ) =>
    requestJson<{ state: AppStateSnapshot }>(
      `/api/module8/alerts/${encodeURIComponent(alertId)}/acknowledge`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-MediRoute-Role': role,
        },
        body: JSON.stringify({ role, acknowledgedBy }),
      }
    ),

  getModule8Preferences: (role: AlertRecipientRole) =>
    requestJson<{
      role: AlertRecipientRole;
      preferences: NotificationPreferenceSettings;
      externalChannels: ExternalChannelStatus[];
    }>(`/api/module8/preferences?role=${encodeURIComponent(role)}`, {
      headers: {
        'Content-Type': 'application/json',
        'X-MediRoute-Role': role,
      },
    }),

  updateModule8Preferences: (
    payload: Partial<Omit<NotificationPreferenceSettings, 'updatedAt'>> & {
      role: AlertRecipientRole;
    }
  ) =>
    requestJson<{
      preferences: NotificationPreferenceSettings;
      state: AppStateSnapshot;
    }>('/api/module8/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-MediRoute-Role': payload.role,
      },
      body: JSON.stringify(payload),
    }),
};

export function calcDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function minutesSince(iso: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
}

export function formatRelativeAge(iso: string): string {
  const mins = minutesSince(iso);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}
