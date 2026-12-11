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

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

export const api = {
  getState: () => requestJson<AppStateSnapshot>('/api/state'),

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
