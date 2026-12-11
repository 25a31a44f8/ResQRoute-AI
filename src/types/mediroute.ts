export type MedicalSpecialty =
  | 'Cardiologist'
  | 'Nephrologist'
  | 'Neurologist'
  | 'Trauma Surgeon'
  | 'Pulmonologist'
  | 'Burn Specialist'
  | 'Obstetrician'
  | 'Pediatrician'
  | 'Emergency Physician';

export type SpecialistAvailabilityState = 'Available' | 'On Call' | 'Unavailable';

export type EmergencyType =
  | 'Cardiac Emergency'
  | 'Kidney Emergency'
  | 'Brain Stroke'
  | 'Road Accident'
  | 'Respiratory Emergency'
  | 'Severe Burns'
  | 'Pregnancy Emergency'
  | "Children's Emergency"
  | 'Accident'
  | 'Stroke'
  | 'Breathing Difficulty'
  | 'Severe Injury'
  | 'Other';

export type SeverityLevel = 'Critical' | 'High' | 'Moderate' | 'Low';

export type BedType = 'ICU' | 'General';

export type ReceivingCapability =
  | 'Full Trauma & ALS'
  | 'Cardiac & Stroke Priority'
  | 'Standard ER & BLS'
  | 'Limited Diversion';

export type AcceptanceStatus = 'Accepting' | 'Conditional' | 'Diverting';

export type HospitalType = 'Government' | 'Private' | 'Multi-Speciality' | 'Specialty';
export type EmergencyDeptStatus = 'Available' | 'Busy' | 'Unavailable';

export type AmbulanceCategory =
  | 'Basic Life Support'
  | 'Advanced Life Support'
  | 'Critical Care Ambulance'
  | 'Neonatal Ambulance';

export type AmbulanceType =
  | 'Basic Life Support'
  | 'Advanced Life Support'
  | 'Critical Care Ambulance'
  | 'Neonatal Ambulance'
  | 'ALS (Advanced Life Support)'
  | 'BLS (Basic Life Support)'
  | 'MICU (Mobile ICU)'
  | 'Cardiac Care Unit'
  | 'ICU Ambulance'
  | 'Patient Transport';

export type AmbulanceStatus =
  | 'Available'
  | 'Assigned'
  | 'On the Way'
  | 'At Patient Location'
  | 'Transporting Patient'
  | 'En Route to Patient'
  | 'Transporting'
  | 'At Hospital'
  | 'Busy'
  | 'Out of Service'
  | 'Maintenance';

export type AmbulanceEquipmentOption =
  | 'Oxygen Support'
  | 'Ventilator Support'
  | 'Defibrillator'
  | 'Basic Emergency Equipment'
  | 'ICU Support';

export interface HospitalCapabilityFlags {
  icuAvailable: boolean;
  cardiacIcu: boolean;
  neuroIcu: boolean;
  dialysisFacility: boolean;
  traumaCentre: boolean;
  ctScan: boolean;
  mriFacility: boolean;
  ventilatorAvailable: boolean;
  emergencySurgery: boolean;
  burnUnit: boolean;
  obstetricsEmergency: boolean;
  pediatricIcu: boolean;
}

export interface Hospital {
  id: string;
  name: string;
  address: string;
  hospitalType?: HospitalType;
  contactNumber?: string;
  email?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  isDemo?: boolean;
  lat: number;
  lng: number;
  totalGeneralBeds: number;
  availableGeneralBeds: number;
  reservedGeneralBeds: number;
  totalIcuBeds: number;
  availableIcuBeds: number;
  reservedIcuBeds: number;
  facilities: string[];
  specialistsAvailable?: MedicalSpecialty[];
  specialistAvailabilityStatus?: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
  capabilityFlags?: HospitalCapabilityFlags;
  receivingCapability: ReceivingCapability;
  acceptanceStatus: AcceptanceStatus;
  lastUpdated: string;
}

export interface HospitalBedHistoryEntry {
  id: string;
  hospitalId: string;
  hospitalName: string;
  prevAvailableGeneral: number;
  prevTotalGeneral: number;
  prevAvailableIcu: number;
  prevTotalIcu: number;
  prevAcceptanceStatus: AcceptanceStatus;
  newAvailableGeneral: number;
  newTotalGeneral: number;
  newAvailableIcu: number;
  newTotalIcu: number;
  newAcceptanceStatus: AcceptanceStatus;
  staffIdentifier: string;
  updatedAt: string;
}

export interface Ambulance {
  id: string;
  callsign: string;
  vehicleRegistrationNumber?: string;
  vehicleModel?: string;
  operatingProvider?: string;
  contactNumber?: string;
  driverId?: string;
  driverName: string;
  driverContactNumber?: string;
  driverLicenseNumber?: string;
  type: AmbulanceType;
  status: AmbulanceStatus;
  lat: number;
  lng: number;
  locationLabel: string;
  baseLocation?: string;
  equipment?: AmbulanceEquipmentOption[];
  crewQualifications?: string[];
  cardiacMonitoring?: boolean;
  respiratorySupport?: boolean;
  neonatalIncubator?: boolean;
  assignedRequestId: string | null;
  speedKmh: number;
  lastUpdated?: string;
  isDemo?: boolean;
}

export interface TimelineEntry {
  stage: number;
  label: string;
  timestamp: string;
  actor: string;
  note: string;
}

export interface EmergencyRequest {
  id: string;
  patientName: string;
  contactNumber: string;
  emergencyType: EmergencyType;
  severity: SeverityLevel;
  requiredBedType: BedType;
  requiredFacilities: string[];
  requiredSpecialty?: MedicalSpecialty;
  coordinatorApprovalStatus?: 'Pending Coordinator Review' | 'Verified' | 'Overridden';
  coordinatorVerifiedBy?: string | null;
  coordinatorVerifiedAt?: string | null;
  locationLabel: string;
  lat: number;
  lng: number;
  locationSource: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
  alternateContactNumber?: string;
  patientAge?: number;
  gender?: string;
  address?: string;
  area?: string;
  city?: string;
  landmark?: string;
  notes: string;
  stage: number;
  assignedAmbulanceId: string | null;
  selectedHospitalId: string | null;
  hospitalAcceptanceConfirmed: boolean;
  etaMinutes: number | null;
  distanceKm: number | null;
  delayedAlert: boolean;
  createdAt: string;
  updatedAt: string;
  timeline: TimelineEntry[];
}

export interface AppNotification {
  id: string;
  requestId: string | null;
  hospitalId: string | null;
  severity: 'critical' | 'warning' | 'info' | 'success';
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
}

export type RecommendationEmergencyType =
  | 'Cardiac Emergency'
  | 'Kidney Emergency'
  | 'Brain Stroke'
  | 'Road Accident'
  | 'Respiratory Emergency'
  | 'Severe Burns'
  | 'Pregnancy Emergency'
  | "Children's Emergency"
  | 'Accident'
  | 'Stroke'
  | 'Breathing Difficulty'
  | 'Severe Injury'
  | 'Other Emergency';

export type RequiredBedOption =
  | 'General Bed'
  | 'ICU Bed'
  | 'Emergency Stabilization'
  | 'No Specific Bed Requirement';

export type RequiredFacilityOption =
  | 'Emergency Department'
  | 'ICU'
  | 'Cardiac Care'
  | 'Trauma Care'
  | 'Stroke Care'
  | 'Ventilator Support'
  | 'Dialysis Facility'
  | 'CT / MRI'
  | 'Emergency Surgery'
  | 'Burn Care'
  | 'Obstetric Emergency'
  | 'Pediatric Care';

export type HospitalAcceptanceWorkflowStatus =
  | 'Not Contacted'
  | 'Acceptance Requested'
  | 'Acceptance Pending'
  | 'Accepted'
  | 'Rejected'
  | 'Unable to Contact';

export type HospitalSuitabilityLabel =
  | 'Suitable'
  | 'Partially Suitable'
  | 'Not Suitable'
  | 'Availability Unconfirmed';

export interface HospitalAcceptanceRequest {
  id: string;
  requestId: string;
  hospitalId: string;
  hospitalName: string;
  patientName: string;
  emergencyType: string;
  severity: SeverityLevel;
  requiredBedType: RequiredBedOption;
  requiredFacilities: RequiredFacilityOption[];
  status: HospitalAcceptanceWorkflowStatus;
  requestedAt: string;
  respondedAt: string | null;
  respondedBy: string | null;
  responseNote: string | null;
  isDemoWorkflow: boolean;
}

export interface HospitalScoreBreakdown {
  distancePoints: number; // max 30 (legacy / Module 1-7)
  bedPoints: number; // max 25
  facilityPoints: number; // max 25
  readinessPoints: number; // max 20
}

export interface WeightedFactorSubscore {
  normalized: number | null; // 0-100 scale, null if unavailable
  weighted: number;
  maxWeight: number;
  detail: string;
}

export interface FacilityCheckResult {
  facility: RequiredFacilityOption;
  status: 'Available' | 'Missing' | 'Unknown';
  detail: string;
}

export interface HospitalRecommendation {
  hospital: Hospital;
  distanceKm: number;
  estimatedArrivalMinutes: number;
  availableBedType: BedType;
  availableBedCount: number;
  facilityMatchPercent: number;
  matchedFacilities: string[];
  missingFacilities: string[];
  readinessStatus: string;
  emergencyDeptStatus: EmergencyDeptStatus;
  isStaleBedData: boolean;
  isUnavailableData: boolean;
  isDemoData: boolean;
  hasConfirmedAvailability: boolean;
  staleMinutes: number;
  lastUpdated: string;
  score: number;
  scoreBreakdown: HospitalScoreBreakdown;
  explanations: string[];
  clinicalDisclaimer: string;
  // Enhanced Module 4 fields
  suitabilityLabel?: HospitalSuitabilityLabel;
  acceptanceWorkflowStatus?: HospitalAcceptanceWorkflowStatus;
  acceptanceRequest?: HospitalAcceptanceRequest | null;
  scoreCalculable?: boolean;
  verifiedScore?: number | null;
  weightedBreakdown?: {
    bedAvailability: WeightedFactorSubscore; // 30%
    emergencyFacilities: WeightedFactorSubscore; // 25%
    travelTime: WeightedFactorSubscore; // 20%
    distance: WeightedFactorSubscore; // 15%
    acceptanceConfirmation: WeightedFactorSubscore; // 10%
  };
  straightLineDistanceKm?: number | null;
  roadDistanceKm?: number | null;
  roadDurationMinutes?: number | null;
  routeAvailable?: boolean;
  routeSource?: string | null;
  routeLeg?: RouteLeg | null;
  facilityChecks?: FacilityCheckResult[];
  requiredSpecialty?: MedicalSpecialty;
  specialistStatus?: SpecialistAvailabilityState;
  specialtyMatch?: boolean;
  whyThisHospital?: {
    suitabilitySummary: string;
    specialtyCheck?: string;
    bedCheck: string;
    facilityCheck: string;
    distanceAndTravelCheck: string;
    acceptanceCheck: string;
  };
}

export interface AmbulanceRecommendation {
  ambulance: Ambulance;
  distanceKm: number;
  estimatedArrivalMinutes: number;
  suitabilityScore: number;
  reason: string;
  // Enhanced Module 5 fields
  straightLineDistanceKm?: number | null;
  roadDistanceKm?: number | null;
  roadDurationMinutes?: number | null;
  routeAvailable?: boolean;
  routeSource?: string | null;
  routeLeg?: RouteLeg | null;
  equipmentCompatibility?: 'Full Match' | 'Partial Match' | 'Basic Support' | 'Incompatible';
  requiredCapabilities?: AmbulanceEquipmentOption[];
  matchedCapabilities?: AmbulanceEquipmentOption[];
  missingCapabilities?: AmbulanceEquipmentOption[];
  ambulanceCategory?: AmbulanceCategory;
  crewCompatible?: boolean;
  crewMatchDetail?: string;
  locationFreshness?: 'Current' | 'Stale' | 'Unavailable';
  locationAgeMinutes?: number | null;
  isDemoData?: boolean;
  isCompatible?: boolean;
}

export type DriverAcceptanceStatus =
  | 'Awaiting Driver Response'
  | 'Accepted'
  | 'Rejected'
  | 'Response Timeout';

export interface AssignmentStageEntry {
  stage: number;
  label: string;
  timestamp: string;
  actor: string;
  note: string;
  isSimulated: boolean;
}

export interface AmbulanceAssignmentRecord {
  id: string;
  requestId: string;
  ambulanceId: string;
  vehicleRegistrationNumber: string;
  driverId: string;
  driverName: string;
  driverContactNumber: string;
  hospitalId: string | null;
  hospitalName: string | null;
  hospitalAcceptanceStatus: string;
  patientName: string;
  pickupLocation: string;
  emergencyType: string;
  severity: SeverityLevel;
  driverAcceptanceStatus: DriverAcceptanceStatus;
  ambulanceCurrentStatus: AmbulanceStatus;
  trackingStage: number;
  stageHistory: AssignmentStageEntry[];
  distanceKm: number | null;
  estimatedTravelMinutes: number | null;
  routeSource: string | null;
  assignedAt: string;
  respondedAt: string | null;
  rejectionReason: string | null;
  coordinatorApproved?: boolean;
  coordinatorApprovedBy?: string | null;
  coordinatorApprovedAt?: string | null;
  lastUpdated: string;
  isDemoWorkflow: boolean;
}

export interface AmbulanceAssignmentNotification {
  id: string;
  assignmentId: string;
  eventKey: string;
  requestId: string;
  ambulanceId: string;
  vehicleRegistrationNumber: string;
  driverName: string;
  pickupLocation: string;
  assignedAt: string;
  emergencyType: string;
  recipientRole: 'Dispatcher' | 'Driver';
  channelLabel: 'In-App Dispatch Notification';
  deliveryStatus: 'Sent' | 'Delivered' | 'Read' | 'Failed';
  message: string;
  createdAt: string;
}

export interface Module5EvaluationResult {
  evaluatedAt: string;
  requestId: string;
  patientName: string;
  emergencyType: string;
  severity: SeverityLevel;
  requiredCapabilities: AmbulanceEquipmentOption[];
  patientCoords: { lat: number; lng: number } | null;
  patientCoordsValid: boolean;
  pickupLocation: string;
  osrmServiceAvailable: boolean;
  routingMessage: string;
  message: string | null;
  recommendations: AmbulanceRecommendation[];
  excludedCount: number;
}

export interface RouteLeg {
  coordinates: [number, number][]; // [lat, lng]
  distanceKm: number;
  durationMinutes: number;
  source: string;
}

export interface RouteNavigationStep {
  index: number;
  instruction: string;
  roadName: string | null;
  distanceMeters: number;
  durationSeconds: number;
}

export interface RouteOption {
  id: string;
  label: string;
  isRecommended: boolean;
  reason: string;
  coordinates: [number, number][];
  roadDistanceKm: number;
  durationMinutes: number;
  source: string;
  steps: RouteNavigationStep[];
}

export interface RouteLegOptimization {
  legType: 'ambulance-to-patient' | 'patient-to-hospital';
  originLabel: string;
  originCoords: { lat: number; lng: number } | null;
  destinationLabel: string;
  destinationCoords: { lat: number; lng: number } | null;
  available: boolean;
  errorReason: string | null;
  straightLineDistanceKm: number | null;
  osrmAvailable: boolean;
  routes: RouteOption[];
}

export interface TrafficStatusSummary {
  providerConnected: boolean;
  condition:
    | 'Low Traffic'
    | 'Moderate Traffic'
    | 'Heavy Traffic'
    | 'Traffic Information Unavailable';
  source: string;
  lastUpdated: string | null;
  trafficEtaMinutes: number | null;
  note: string;
}

export interface RouteDeviationStatus {
  checkedAt: string;
  status:
    | 'On Route'
    | 'Deviation Detected'
    | 'Unavailable (Unassigned or No Route)'
    | 'Unavailable (Stale or Missing Coordinates)';
  distanceFromRouteKm: number | null;
  thresholdKm: number;
  lastKnownAmbulanceLocation: {
    lat: number;
    lng: number;
    label: string;
    updatedAt: string | null;
  } | null;
  isDemoData: boolean;
  message: string;
}

export interface RouteDeviationEvent {
  id: string;
  requestId: string;
  ambulanceId: string;
  distanceFromRouteKm: number;
  thresholdKm: number;
  ambulanceLat: number;
  ambulanceLng: number;
  acknowledged: boolean;
  recalculatedAt: string | null;
  createdAt: string;
  isDemo: boolean;
}

export interface AlternativeHospitalPreview {
  hospitalId: string;
  hospitalName: string;
  acceptanceStatus: HospitalAcceptanceWorkflowStatus | string;
  straightLineDistanceKm: number | null;
  availableGeneralBeds: number;
  availableIcuBeds: number;
  route: RouteOption | null;
  errorReason: string | null;
}

export interface Module6OptimizationResult {
  evaluatedAt: string;
  requestId: string;
  patientName: string;
  emergencyType: string;
  severity: SeverityLevel;
  patientLocationSource: string;
  assignedAmbulance: Ambulance | null;
  ambulanceLocationSource: 'Demo Data' | 'Registered Unit' | 'Unassigned';
  selectedHospital: Hospital | null;
  hospitalAcceptanceStatus: string;
  hospitalAcceptanceConfirmed: boolean;
  ambulanceToPatient: RouteLegOptimization;
  patientToHospital: RouteLegOptimization;
  trafficStatus: TrafficStatusSummary;
  deviation: RouteDeviationStatus;
  alternativeHospitalPreviews: AlternativeHospitalPreview[];
}

export interface Module4EvaluationResult {
  evaluatedAt: string;
  requestId: string;
  patientName: string;
  patientCoords: { lat: number; lng: number } | null;
  patientCoordsValid: boolean;
  locationLabel: string;
  emergencyType: string;
  severity: SeverityLevel;
  requiredSpecialty?: MedicalSpecialty;
  requiredBedType: RequiredBedOption;
  requiredFacilities: RequiredFacilityOption[];
  osrmServiceAvailable: boolean;
  routingMessage: string;
  suitableCount: number;
  partiallySuitableCount: number;
  unconfirmedCount: number;
  notSuitableCount: number;
  coordinatorInterventionRequired?: boolean;
  coordinatorInterventionReason?: string | null;
  topThreeEligible?: HospitalRecommendation[];
  summaryBanner: string | null;
  recommendations: HospitalRecommendation[];
}

export type TrackingRole = 'coordinator' | 'driver' | 'requester';

export type JourneyMilestoneKey =
  | 'request_submitted'
  | 'request_confirmed'
  | 'hospital_identified'
  | 'ambulance_assigned'
  | 'driver_accepted'
  | 'ambulance_started'
  | 'arrived_at_patient'
  | 'patient_picked_up'
  | 'patient_transporting'
  | 'arrived_at_hospital'
  | 'journey_completed';

export type JourneyStageVisualStatus =
  | 'completed'
  | 'current'
  | 'pending'
  | 'upcoming'
  | 'rejected';

export interface JourneyMilestoneRecord {
  id: string;
  requestId: string;
  milestoneKey: JourneyMilestoneKey;
  stepNumber: number;
  title: string;
  timestamp: string;
  actor: string;
  details: string;
  isSimulated: boolean;
}

export interface JourneyStageItem {
  stepNumber: number;
  key: JourneyMilestoneKey;
  title: string;
  status: JourneyStageVisualStatus;
  statusLabel: string;
  recordedAt: string | null;
  actor: string | null;
  details: string;
}

export type TrackingNotificationRole = 'Requester' | 'Driver' | 'Coordinator';

export interface TrackingNotification {
  id: string;
  eventKey: string;
  requestId: string;
  eventName: string;
  message: string;
  severity: 'critical' | 'warning' | 'info' | 'success';
  recipientRole: TrackingNotificationRole;
  channelLabel: 'In-App Notification (External SMS/Push Not Connected)';
  read: boolean;
  createdAt: string;
}

export type PatientPickupTrackingStatus =
  | 'Waiting for Ambulance'
  | 'Ambulance Arrived'
  | 'Patient Pickup Confirmed'
  | 'Patient Transporting'
  | 'Hospital Arrived'
  | 'Journey Completed';

export type TrackingTransitionAction =
  | 'start_journey'
  | 'arrive_at_patient'
  | 'confirm_pickup'
  | 'start_transport'
  | 'confirm_hospital_arrival'
  | 'complete_journey';

export interface Module7TrackingPayload {
  evaluatedAt: string;
  role: TrackingRole;
  authDisclosure: string;
  request: EmergencyRequest & {
    contactMasked: boolean;
  };
  assignedAmbulance: (Ambulance & {
    driverContactMasked: boolean;
  }) | null;
  activeAssignment: (AmbulanceAssignmentRecord & {
    driverContactMasked: boolean;
  }) | null;
  selectedHospital: Hospital | null;
  hospitalAcceptanceStatus: string;
  hospitalAcceptanceConfirmed: boolean;
  hospitalAcceptanceRespondedAt: string | null;
  pickupStatus: PatientPickupTrackingStatus;
  ambulanceLocationStatus:
    | 'Live Browser GPS'
    | 'Registered Unit'
    | 'Last Known (Stale)'
    | 'Demo Data (Simulated)'
    | 'Ambulance location unavailable';
  ambulanceLocationFresh: boolean;
  journeyStages: JourneyStageItem[];
  allowedActions: TrackingTransitionAction[];
  notifications: TrackingNotification[];
}

export type AlertCategory = 'Emergency' | 'Ambulance' | 'Hospital' | 'Patient' | 'System';

export type AlertPriority = 'Critical' | 'High' | 'Normal' | 'Informational';

export type AlertRecipientRole =
  | 'Coordinator'
  | 'Driver'
  | 'Hospital Staff'
  | 'Patient / Requester';

export type AlertDeliveryStatus =
  | 'Created'
  | 'Sent to In-App Notification Center'
  | 'Read'
  | 'Pending';

export type AlertStatusTrigger =
  | 'REQUESTED'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'AVAILABLE'
  | 'ASSIGNED'
  | 'DRIVER ACCEPTED'
  | 'DRIVER REJECTED'
  | 'ON THE WAY'
  | 'AT PATIENT LOCATION'
  | 'PATIENT PICKED UP'
  | 'TRANSPORTING'
  | 'AT HOSPITAL'
  | 'COMPLETED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'PENDING'
  | 'UNABLE TO ACCEPT'
  | 'AVAILABILITY UPDATED'
  | 'DEVIATION DETECTED'
  | 'SYSTEM';

export interface AutomatedAlertMetadata {
  patientName?: string;
  emergencyType?: string;
  severity?: SeverityLevel;
  requestStatus?: string;
  locationLabel?: string;
  ambulanceId?: string;
  vehicleRegistrationNumber?: string;
  ambulanceType?: string;
  driverName?: string;
  driverContactNumber?: string;
  driverContactRedacted?: boolean;
  assignmentStatus?: string;
  hospitalId?: string;
  hospitalName?: string;
  hospitalResponseStatus?: string;
  confirmedBedType?: string;
  hospitalAvailabilitySummary?: string;
  triggerModule?: string;
  previousStatus?: string;
  newStatus?: string;
  targetModule?: 'command' | 'request' | 'location' | 'beds' | 'recommendations' | 'ambulances' | 'routing' | 'tracking';
}

export interface AutomatedAlertRecord {
  id: string;
  eventKey: string;
  requestId: string | null;
  hospitalId: string | null;
  ambulanceId: string | null;
  category: AlertCategory;
  priority: AlertPriority;
  statusTrigger: AlertStatusTrigger;
  eventType: string;
  title: string;
  message: string;
  recipientRole: AlertRecipientRole;
  channelLabel: 'In-App Notification Center';
  deliveryStatus: AlertDeliveryStatus;
  read: boolean;
  readAt: string | null;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  isSimulated: boolean;
  metadata: AutomatedAlertMetadata;
  createdAt: string;
}

export interface NotificationPreferenceSettings {
  role: AlertRecipientRole;
  inAppEnabled: boolean;
  browserNotificationsEnabled: boolean;
  emergencyAlerts: boolean;
  ambulanceAssignmentAlerts: boolean;
  hospitalResponseAlerts: boolean;
  patientPickupAlerts: boolean;
  ambulanceArrivalAlerts: boolean;
  generalStatusUpdates: boolean;
  updatedAt: string;
}

export interface ExternalChannelStatus {
  channel: 'SMS Gateway' | 'Email Service' | 'WhatsApp Alerting' | 'Mobile Push (FCM/APNs)';
  status: 'Not Configured';
  note: string;
}

export interface Module8AlertsPayload {
  evaluatedAt: string;
  role: AlertRecipientRole;
  authDisclosure: string;
  externalChannels: ExternalChannelStatus[];
  summary: {
    totalAlerts: number;
    unreadAlerts: number;
    criticalEmergencyAlerts: number;
    inAppDeliveredAlerts: number;
    unacknowledgedCoordinatorAlerts: number;
  };
  alerts: AutomatedAlertRecord[];
  preferences: NotificationPreferenceSettings;
}

export interface AppStateSnapshot {
  hospitals: Hospital[];
  hospitalBedHistory: HospitalBedHistoryEntry[];
  hospitalAcceptanceRequests: HospitalAcceptanceRequest[];
  ambulances: Ambulance[];
  ambulanceAssignments: AmbulanceAssignmentRecord[];
  ambulanceNotifications: AmbulanceAssignmentNotification[];
  routeDeviationEvents: RouteDeviationEvent[];
  trackingMilestones: JourneyMilestoneRecord[];
  trackingNotifications: TrackingNotification[];
  automatedAlerts: AutomatedAlertRecord[];
  notificationPreferences: NotificationPreferenceSettings[];
  requests: EmergencyRequest[];
  notifications: AppNotification[];
  staleThresholdMinutes: number;
  demoMode: boolean;
}

export const AMBULANCE_TRACKING_STAGES = [
  { stage: 1, label: 'Request Received' },
  { stage: 2, label: 'Ambulance Assigned' },
  { stage: 3, label: 'Driver Accepted' },
  { stage: 4, label: 'Ambulance On the Way' },
  { stage: 5, label: 'Ambulance Arrived at Patient Location' },
  { stage: 6, label: 'Patient Picked Up' },
  { stage: 7, label: 'Patient Transporting' },
  { stage: 8, label: 'Assignment Completed' },
] as const;

export function getAmbulanceTrackingStageLabel(stage: number): string {
  return (
    AMBULANCE_TRACKING_STAGES.find((s) => s.stage === stage)?.label ?? 'Request Received'
  );
}

export const EMERGENCY_STAGES = [
  { stage: 1, label: 'Emergency Request Received' },
  { stage: 2, label: 'Ambulance Assigned' },
  { stage: 3, label: 'Ambulance Moving Towards Patient' },
  { stage: 4, label: 'Patient Picked Up' },
  { stage: 5, label: 'Hospital Notified' },
  { stage: 6, label: 'Hospital Acceptance Confirmed' },
  { stage: 7, label: 'Ambulance Reached Hospital' },
  { stage: 8, label: 'Emergency Completed' },
] as const;

export function getStageLabel(stage: number): string {
  return EMERGENCY_STAGES.find((s) => s.stage === stage)?.label ?? 'Emergency Request Received';
}

export function inferRequirements(
  emergencyType: EmergencyType,
  severity: SeverityLevel
): { requiredBedType: BedType; requiredFacilities: string[]; requiredSpecialty: MedicalSpecialty } {
  const isCriticalOrHigh = severity === 'Critical' || severity === 'High';

  switch (emergencyType) {
    case 'Cardiac Emergency':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Cath Lab', 'Cardiac ICU', 'CT/MRI 24x7'],
        requiredSpecialty: 'Cardiologist',
      };
    case 'Kidney Emergency':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Dialysis Unit', 'Emergency Care', 'CT/MRI 24x7'],
        requiredSpecialty: 'Nephrologist',
      };
    case 'Brain Stroke':
    case 'Stroke':
      return {
        requiredBedType: 'ICU',
        requiredFacilities: ['Stroke Center', 'CT/MRI 24x7', 'Neuro ICU'],
        requiredSpecialty: 'Neurologist',
      };
    case 'Road Accident':
    case 'Accident':
    case 'Severe Injury':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Trauma Level I', 'Surgical ER', 'CT/MRI 24x7'],
        requiredSpecialty: 'Trauma Surgeon',
      };
    case 'Respiratory Emergency':
    case 'Breathing Difficulty':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Ventilator ICU', 'Pulmonary Care'],
        requiredSpecialty: 'Pulmonologist',
      };
    case 'Severe Burns':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Burn Unit', 'Surgical ER', 'Ventilator ICU'],
        requiredSpecialty: 'Burn Specialist',
      };
    case 'Pregnancy Emergency':
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Obstetric ER', 'Surgical ER'],
        requiredSpecialty: 'Obstetrician',
      };
    case "Children's Emergency":
      return {
        requiredBedType: isCriticalOrHigh ? 'ICU' : 'General',
        requiredFacilities: ['Pediatric ICU', 'Ventilator ICU'],
        requiredSpecialty: 'Pediatrician',
      };
    default:
      return {
        requiredBedType: severity === 'Critical' ? 'ICU' : 'General',
        requiredFacilities: ['Emergency Care'],
        requiredSpecialty: 'Emergency Physician',
      };
  }
}
