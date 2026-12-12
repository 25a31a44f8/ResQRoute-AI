import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type {
  Hospital,
  HospitalAcceptanceRequest,
  HospitalAcceptanceWorkflowStatus,
  HospitalBedHistoryEntry,
  HospitalCapabilityFlags,
  MedicalSpecialty,
  SpecialistAvailabilityState,
  Ambulance,
  AmbulanceAssignmentNotification,
  AmbulanceAssignmentRecord,
  AmbulanceEquipmentOption,
  AmbulanceStatus,
  DriverAcceptanceStatus,
  EmergencyRequest,
  AppNotification,
  JourneyMilestoneKey,
  JourneyMilestoneRecord,
  RequiredBedOption,
  RequiredFacilityOption,
  RouteDeviationEvent,
  SeverityLevel,
  TrackingNotification,
  TrackingNotificationRole,
  AlertCategory,
  AlertDeliveryStatus,
  AlertPriority,
  AlertRecipientRole,
  AlertStatusTrigger,
  AutomatedAlertMetadata,
  AutomatedAlertRecord,
  NotificationPreferenceSettings,
} from '../src/types/mediroute.ts';
import {
  deriveHospitalCapabilityFlags,
  deriveHospitalSpecialists,
  getSpecialtyMappingForEmergency,
} from '../src/lib/specialties.ts';

const DB_PATH = path.resolve(process.cwd(), 'mediroute.sqlite');
export const db = new DatabaseSync(DB_PATH);

export const STALE_THRESHOLD_MINUTES = 30;

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS hospitals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      total_general_beds INTEGER NOT NULL,
      available_general_beds INTEGER NOT NULL,
      reserved_general_beds INTEGER NOT NULL,
      total_icu_beds INTEGER NOT NULL,
      available_icu_beds INTEGER NOT NULL,
      reserved_icu_beds INTEGER NOT NULL,
      facilities TEXT NOT NULL,
      receiving_capability TEXT NOT NULL,
      acceptance_status TEXT NOT NULL,
      last_updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ambulances (
      id TEXT PRIMARY KEY,
      callsign TEXT NOT NULL,
      driver_name TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      location_label TEXT NOT NULL,
      assigned_request_id TEXT,
      speed_kmh REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS emergency_requests (
      id TEXT PRIMARY KEY,
      patient_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      emergency_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      required_bed_type TEXT NOT NULL,
      required_facilities TEXT NOT NULL,
      location_label TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      location_source TEXT NOT NULL,
      notes TEXT NOT NULL,
      stage INTEGER NOT NULL,
      assigned_ambulance_id TEXT,
      selected_hospital_id TEXT,
      hospital_acceptance_confirmed INTEGER NOT NULL DEFAULT 0,
      eta_minutes INTEGER,
      distance_km REAL,
      delayed_alert INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      timeline TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      request_id TEXT,
      hospital_id TEXT,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS hospital_bed_history (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      prev_available_general INTEGER NOT NULL,
      prev_total_general INTEGER NOT NULL,
      prev_available_icu INTEGER NOT NULL,
      prev_total_icu INTEGER NOT NULL,
      prev_acceptance_status TEXT NOT NULL,
      new_available_general INTEGER NOT NULL,
      new_total_general INTEGER NOT NULL,
      new_available_icu INTEGER NOT NULL,
      new_total_icu INTEGER NOT NULL,
      new_acceptance_status TEXT NOT NULL,
      staff_identifier TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hospital_acceptance_requests (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      hospital_id TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      emergency_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      required_bed_type TEXT NOT NULL,
      required_facilities TEXT NOT NULL,
      status TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      responded_at TEXT,
      responded_by TEXT,
      response_note TEXT,
      is_demo_workflow INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS ambulance_assignments (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      ambulance_id TEXT NOT NULL,
      vehicle_registration_number TEXT NOT NULL,
      driver_id TEXT NOT NULL,
      driver_name TEXT NOT NULL,
      driver_contact_number TEXT NOT NULL,
      hospital_id TEXT,
      hospital_name TEXT,
      hospital_acceptance_status TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      pickup_location TEXT NOT NULL,
      emergency_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      driver_acceptance_status TEXT NOT NULL,
      ambulance_current_status TEXT NOT NULL,
      tracking_stage INTEGER NOT NULL,
      stage_history TEXT NOT NULL,
      distance_km REAL,
      estimated_travel_minutes INTEGER,
      route_source TEXT,
      assigned_at TEXT NOT NULL,
      responded_at TEXT,
      rejection_reason TEXT,
      last_updated TEXT NOT NULL,
      is_demo_workflow INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS ambulance_notifications (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE,
      request_id TEXT NOT NULL,
      ambulance_id TEXT NOT NULL,
      vehicle_registration_number TEXT NOT NULL,
      driver_name TEXT NOT NULL,
      pickup_location TEXT NOT NULL,
      assigned_at TEXT NOT NULL,
      emergency_type TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      channel_label TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS route_deviation_events (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      ambulance_id TEXT NOT NULL,
      distance_from_route_km REAL NOT NULL,
      threshold_km REAL NOT NULL,
      ambulance_lat REAL NOT NULL,
      ambulance_lng REAL NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      recalculated_at TEXT,
      created_at TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tracking_milestones (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      milestone_key TEXT NOT NULL,
      step_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      actor TEXT NOT NULL,
      details TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      UNIQUE(request_id, milestone_key)
    );

    CREATE TABLE IF NOT EXISTS tracking_notifications (
      id TEXT PRIMARY KEY,
      event_key TEXT NOT NULL UNIQUE,
      request_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      channel_label TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automated_alerts (
      id TEXT PRIMARY KEY,
      event_key TEXT NOT NULL UNIQUE,
      request_id TEXT,
      hospital_id TEXT,
      ambulance_id TEXT,
      category TEXT NOT NULL,
      priority TEXT NOT NULL,
      status_trigger TEXT NOT NULL,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      channel_label TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_at TEXT,
      acknowledged_by TEXT,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      metadata TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      role TEXT PRIMARY KEY,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      browser_notifications_enabled INTEGER NOT NULL DEFAULT 0,
      emergency_alerts INTEGER NOT NULL DEFAULT 1,
      ambulance_assignment_alerts INTEGER NOT NULL DEFAULT 1,
      hospital_response_alerts INTEGER NOT NULL DEFAULT 1,
      patient_pickup_alerts INTEGER NOT NULL DEFAULT 1,
      ambulance_arrival_alerts INTEGER NOT NULL DEFAULT 1,
      general_status_updates INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      alternate_contact_number TEXT,
      age INTEGER,
      gender TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const existingHospitalCols = (
    db.prepare('PRAGMA table_info(hospitals)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  const extraHospitalCols: Array<[string, string]> = [
    ['hospital_type', 'TEXT'],
    ['contact_number', 'TEXT'],
    ['email', 'TEXT'],
    ['city', 'TEXT'],
    ['state', 'TEXT'],
    ['pin_code', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 1'],
    ['specialists_available', 'TEXT'],
    ['specialist_availability_status', 'TEXT'],
    ['capability_flags', 'TEXT'],
  ];
  for (const [colName, colType] of extraHospitalCols) {
    if (!existingHospitalCols.includes(colName)) {
      db.exec(`ALTER TABLE hospitals ADD COLUMN ${colName} ${colType}`);
    }
  }

  const existingAmbulanceCols = (
    db.prepare('PRAGMA table_info(ambulances)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  const extraAmbulanceCols: Array<[string, string]> = [
    ['vehicle_registration_number', 'TEXT'],
    ['vehicle_model', 'TEXT'],
    ['operating_provider', 'TEXT'],
    ['contact_number', 'TEXT'],
    ['driver_id', 'TEXT'],
    ['driver_contact_number', 'TEXT'],
    ['driver_license_number', 'TEXT'],
    ['equipment', 'TEXT'],
    ['base_location', 'TEXT'],
    ['last_updated', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 1'],
    ['crew_qualifications', 'TEXT'],
    ['cardiac_monitoring', 'INTEGER NOT NULL DEFAULT 0'],
    ['respiratory_support', 'INTEGER NOT NULL DEFAULT 0'],
    ['neonatal_incubator', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [colName, colType] of extraAmbulanceCols) {
    if (!existingAmbulanceCols.includes(colName)) {
      db.exec(`ALTER TABLE ambulances ADD COLUMN ${colName} ${colType}`);
    }
  }

  const existingRequestCols = (
    db.prepare('PRAGMA table_info(emergency_requests)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  const extraRequestCols: Array<[string, string]> = [
    ['required_specialty', 'TEXT'],
    ['coordinator_approval_status', 'TEXT'],
    ['coordinator_verified_by', 'TEXT'],
    ['coordinator_verified_at', 'TEXT'],
    ['patient_id', 'TEXT'],
  ];
  for (const [colName, colType] of extraRequestCols) {
    if (!existingRequestCols.includes(colName)) {
      db.exec(`ALTER TABLE emergency_requests ADD COLUMN ${colName} ${colType}`);
    }
  }

  const existingAssignmentCols = (
    db.prepare('PRAGMA table_info(ambulance_assignments)').all() as Array<{ name: string }>
  ).map((c) => c.name);
  const extraAssignmentCols: Array<[string, string]> = [
    ['coordinator_approved', 'INTEGER NOT NULL DEFAULT 0'],
    ['coordinator_approved_by', 'TEXT'],
    ['coordinator_approved_at', 'TEXT'],
  ];
  for (const [colName, colType] of extraAssignmentCols) {
    if (!existingAssignmentCols.includes(colName)) {
      db.exec(`ALTER TABLE ambulance_assignments ADD COLUMN ${colName} ${colType}`);
    }
  }

  // Ensure seeded HSP-01..HSP-05 have hospital_type and city populated for search/filtering if upgrading existing DB
  const seededMetadata: Array<{ id: string; hospitalType: string; city: string; state: string }> = [
    { id: 'HSP-01', hospitalType: 'Multi-Speciality', city: 'San Francisco', state: 'CA' },
    { id: 'HSP-02', hospitalType: 'Government', city: 'San Francisco', state: 'CA' },
    { id: 'HSP-03', hospitalType: 'Specialty', city: 'San Francisco', state: 'CA' },
    { id: 'HSP-04', hospitalType: 'Specialty', city: 'San Francisco', state: 'CA' },
    { id: 'HSP-05', hospitalType: 'Private', city: 'San Francisco', state: 'CA' },
  ];
  const fillMetaStmt = db.prepare(`
    UPDATE hospitals
    SET hospital_type = COALESCE(hospital_type, ?),
        city = COALESCE(city, ?),
        state = COALESCE(state, ?)
    WHERE id = ?
  `);
  for (const m of seededMetadata) {
    fillMetaStmt.run(m.hospitalType, m.city, m.state, m.id);
  }

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM hospitals').get() as { cnt: number };
  if (countRow.cnt === 0) {
    seedDemoData();
  } else {
    backfillSeededHospitalSpecialties();
    backfillSeededAmbulanceDetails();
    backfillPatientsFromRequests();
    const accCount = db
      .prepare('SELECT COUNT(*) as cnt FROM hospital_acceptance_requests')
      .get() as { cnt: number };
    if (accCount.cnt === 0) {
      const emr2 = db
        .prepare('SELECT id, patient_name, emergency_type, severity, hospital_acceptance_confirmed FROM emergency_requests WHERE id = ?')
        .get('EMR-2026-002') as Record<string, unknown> | undefined;
      const hsp3 = db
        .prepare('SELECT id, name FROM hospitals WHERE id = ?')
        .get('HSP-03') as Record<string, unknown> | undefined;
      if (emr2 && hsp3 && Boolean(emr2.hospital_acceptance_confirmed)) {
        const now = Date.now();
        db.prepare(`
          INSERT OR IGNORE INTO hospital_acceptance_requests (
            id, request_id, hospital_id, hospital_name, patient_name,
            emergency_type, severity, required_bed_type, required_facilities,
            status, requested_at, responded_at, responded_by, response_note, is_demo_workflow
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(
          'ACC-DEMO-001',
          'EMR-2026-002',
          'HSP-03',
          String(hsp3.name),
          String(emr2.patient_name),
          String(emr2.emergency_type),
          String(emr2.severity),
          'ICU Bed',
          JSON.stringify(['Emergency Department', 'ICU', 'Stroke Care']),
          'Accepted',
          new Date(now - 7 * 60_000).toISOString(),
          new Date(now - 4 * 60_000).toISOString(),
          'Neuro ICU Charge Desk (Demo Seed)',
          'Neuro ICU Bay 3 reserved and stroke team alerted.',
        );
      }
    }

    const asnCount = db
      .prepare('SELECT COUNT(*) as cnt FROM ambulance_assignments')
      .get() as { cnt: number };
    if (asnCount.cnt === 0) {
      seedDemoAmbulanceAssignments();
    }

    const msCount = db
      .prepare('SELECT COUNT(*) as cnt FROM tracking_milestones')
      .get() as { cnt: number };
    if (msCount.cnt === 0) {
      seedDemoTrackingData();
    }

    const prefCount = db
      .prepare('SELECT COUNT(*) as cnt FROM notification_preferences')
      .get() as { cnt: number };
    if (prefCount.cnt === 0) {
      seedDefaultNotificationPreferences();
    }

    const alertCount = db
      .prepare('SELECT COUNT(*) as cnt FROM automated_alerts')
      .get() as { cnt: number };
    if (alertCount.cnt === 0) {
      seedDemoAutomatedAlerts();
    }
  }
}

function backfillSeededHospitalSpecialties(): void {
  const specs: Array<{
    id: string;
    specialists: MedicalSpecialty[];
    status: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
    flags: HospitalCapabilityFlags;
  }> = [
    {
      id: 'HSP-01',
      specialists: ['Cardiologist', 'Trauma Surgeon', 'Nephrologist', 'Pulmonologist', 'Emergency Physician'],
      status: {
        Cardiologist: 'Available',
        'Trauma Surgeon': 'Available',
        Nephrologist: 'Available',
        Pulmonologist: 'On Call',
        'Emergency Physician': 'Available',
      },
      flags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: false,
        dialysisFacility: true,
        traumaCentre: true,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: true,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: false,
      },
    },
    {
      id: 'HSP-02',
      specialists: ['Trauma Surgeon', 'Burn Specialist', 'Pulmonologist', 'Obstetrician', 'Pediatrician', 'Emergency Physician'],
      status: {
        'Trauma Surgeon': 'Available',
        'Burn Specialist': 'Available',
        Pulmonologist: 'Available',
        Obstetrician: 'Available',
        Pediatrician: 'On Call',
        'Emergency Physician': 'Available',
      },
      flags: {
        icuAvailable: true,
        cardiacIcu: false,
        neuroIcu: false,
        dialysisFacility: false,
        traumaCentre: true,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: true,
        burnUnit: true,
        obstetricsEmergency: true,
        pediatricIcu: true,
      },
    },
    {
      id: 'HSP-03',
      specialists: ['Neurologist', 'Cardiologist', 'Pulmonologist', 'Pediatrician', 'Emergency Physician'],
      status: {
        Neurologist: 'Available',
        Cardiologist: 'On Call',
        Pulmonologist: 'Available',
        Pediatrician: 'Available',
        'Emergency Physician': 'Available',
      },
      flags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: true,
        dialysisFacility: false,
        traumaCentre: false,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: true,
      },
    },
    {
      id: 'HSP-04',
      specialists: ['Pulmonologist', 'Nephrologist', 'Cardiologist', 'Emergency Physician'],
      status: {
        Pulmonologist: 'Available',
        Nephrologist: 'On Call',
        Cardiologist: 'On Call',
        'Emergency Physician': 'Available',
      },
      flags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: false,
        dialysisFacility: true,
        traumaCentre: false,
        ctScan: false,
        mriFacility: false,
        ventilatorAvailable: true,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: false,
      },
    },
    {
      id: 'HSP-05',
      specialists: ['Emergency Physician', 'Obstetrician'],
      status: {
        'Emergency Physician': 'Available',
        Obstetrician: 'Unavailable',
      },
      flags: {
        icuAvailable: false,
        cardiacIcu: false,
        neuroIcu: false,
        dialysisFacility: false,
        traumaCentre: false,
        ctScan: true,
        mriFacility: false,
        ventilatorAvailable: false,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: true,
        pediatricIcu: false,
      },
    },
  ];

  const stmt = db.prepare(`
    UPDATE hospitals
    SET specialists_available = COALESCE(specialists_available, ?),
        specialist_availability_status = COALESCE(specialist_availability_status, ?),
        capability_flags = COALESCE(capability_flags, ?)
    WHERE id = ?
  `);
  for (const s of specs) {
    stmt.run(JSON.stringify(s.specialists), JSON.stringify(s.status), JSON.stringify(s.flags), s.id);
  }
}

function backfillSeededAmbulanceDetails(): void {
  const nowIso = new Date(Date.now() - 4 * 60_000).toISOString();
  const seededAmbMeta: Array<{
    id: string;
    reg: string;
    model: string;
    provider: string;
    contact: string;
    driverId: string;
    driverContact: string;
    license: string;
    equipment: AmbulanceEquipmentOption[];
    base: string;
    crew: string[];
    cardiacMonitoring: boolean;
    respiratorySupport: boolean;
    neonatalIncubator: boolean;
  }> = [
    {
      id: 'AMB-101',
      reg: 'CA-EMS-101',
      model: 'Mercedes-Benz Sprinter 3500 ALS',
      provider: 'Metro EMS Rescue Fleet (Demo)',
      contact: '+1 (415) 555-0201',
      driverId: 'DRV-101',
      driverContact: '+1 (415) 555-0301',
      license: 'CA-DL-884101',
      equipment: ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment', 'Ventilator Support'],
      base: 'Civic Center Station 1',
      crew: ['ACLS Paramedic', 'Cardiac Monitoring', 'Trauma Stabilization Crew'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-102',
      reg: 'CA-EMS-102',
      model: 'Ford E-450 Type III Cardiac Unit',
      provider: 'Bay Area Cardiac Transport (Demo)',
      contact: '+1 (415) 555-0202',
      driverId: 'DRV-102',
      driverContact: '+1 (415) 555-0302',
      license: 'CA-DL-884102',
      equipment: ['Oxygen Support', 'Ventilator Support', 'Defibrillator', 'Basic Emergency Equipment', 'ICU Support'],
      base: 'Pacific Neuro & Heart Hub',
      crew: ['ACLS Cardiac Monitoring', 'Critical Care RN/Paramedic', 'Stroke Protocol EMT'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-103',
      reg: 'CA-EMS-103',
      model: 'Freightliner M2 Mobile ICU',
      provider: 'Metro EMS Rescue Fleet (Demo)',
      contact: '+1 (415) 555-0203',
      driverId: 'DRV-103',
      driverContact: '+1 (415) 555-0303',
      license: 'CA-DL-884103',
      equipment: ['Oxygen Support', 'Ventilator Support', 'Defibrillator', 'Basic Emergency Equipment', 'ICU Support'],
      base: 'Nob Hill Station',
      crew: ['ACLS Cardiac Monitoring', 'Respiratory Airway Crew', 'Critical Care RN/Paramedic', 'Stroke Protocol EMT', 'Burn & Fluid Resuscitation Crew'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-104',
      reg: 'CA-EMS-104',
      model: 'Mercedes-Benz Sprinter ALS',
      provider: 'Metro EMS Rescue Fleet (Demo)',
      contact: '+1 (415) 555-0204',
      driverId: 'DRV-104',
      driverContact: '+1 (415) 555-0304',
      license: 'CA-DL-884104',
      equipment: ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment', 'Ventilator Support'],
      base: 'Mission Dolores Hub',
      crew: ['ALS Paramedic', 'Cardiac Monitoring', 'Trauma Stabilization Crew', 'Obstetric / Maternal Support Crew'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-105',
      reg: 'CA-EMS-105',
      model: 'Ford Transit Type II BLS',
      provider: 'Sunset Community EMS (Demo)',
      contact: '+1 (415) 555-0205',
      driverId: 'DRV-105',
      driverContact: '+1 (415) 555-0305',
      license: 'CA-DL-884105',
      equipment: ['Oxygen Support', 'Basic Emergency Equipment'],
      base: 'Sunset Parkside Depot',
      crew: ['EMT Basic Crew', 'First Responder Oxygen'],
      cardiacMonitoring: false,
      respiratorySupport: false,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-106',
      reg: 'CA-EMS-106',
      model: 'Freightliner Mobile ICU',
      provider: 'Metro EMS Rescue Fleet (Demo)',
      contact: '+1 (415) 555-0206',
      driverId: 'DRV-106',
      driverContact: '+1 (415) 555-0306',
      license: 'CA-DL-884106',
      equipment: ['Oxygen Support', 'Ventilator Support', 'Defibrillator', 'Basic Emergency Equipment', 'ICU Support'],
      base: 'Bernal Heights Dispatch',
      crew: ['Critical Care Paramedic', 'Trauma Stabilization Crew', 'ACLS Cardiac Monitoring'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-107',
      reg: 'CA-EMS-107',
      model: 'Ford Transit Type II BLS',
      provider: 'Harbor EMS Partners (Demo)',
      contact: '+1 (415) 555-0207',
      driverId: 'DRV-107',
      driverContact: '+1 (415) 555-0307',
      license: 'CA-DL-884107',
      equipment: ['Oxygen Support', 'Basic Emergency Equipment', 'Defibrillator'],
      base: 'SoMa Rincon Point',
      crew: ['EMT Basic Crew', 'AED Certified'],
      cardiacMonitoring: false,
      respiratorySupport: false,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-108',
      reg: 'CA-EMS-108',
      model: 'Mercedes-Benz Sprinter ALS',
      provider: 'Bayview General EMS (Demo)',
      contact: '+1 (415) 555-0208',
      driverId: 'DRV-108',
      driverContact: '+1 (415) 555-0308',
      license: 'CA-DL-884108',
      equipment: ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment', 'Ventilator Support'],
      base: 'Bayview General ER Bay 2',
      crew: ['ALS Paramedic', 'Respiratory Airway Crew', 'Cardiac Monitoring'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: false,
    },
    {
      id: 'AMB-109',
      reg: 'CA-EMS-109',
      model: 'Mercedes-Benz Sprinter Neonatal NICU',
      provider: 'Bay Area Pediatric & Maternal EMS (Demo)',
      contact: '+1 (415) 555-0209',
      driverId: 'DRV-109',
      driverContact: '+1 (415) 555-0309',
      license: 'CA-DL-884109',
      equipment: ['Oxygen Support', 'Ventilator Support', 'Defibrillator', 'Basic Emergency Equipment', 'ICU Support'],
      base: 'Parnassus Pediatric Hub',
      crew: ['Pediatric / Neonatal Transport Team', 'Obstetric / Maternal Support Crew', 'ALS Paramedic'],
      cardiacMonitoring: true,
      respiratorySupport: true,
      neonatalIncubator: true,
    },
  ];

  const stmt = db.prepare(`
    UPDATE ambulances
    SET vehicle_registration_number = COALESCE(vehicle_registration_number, ?),
        vehicle_model = COALESCE(vehicle_model, ?),
        operating_provider = COALESCE(operating_provider, ?),
        contact_number = COALESCE(contact_number, ?),
        driver_id = COALESCE(driver_id, ?),
        driver_contact_number = COALESCE(driver_contact_number, ?),
        driver_license_number = COALESCE(driver_license_number, ?),
        equipment = COALESCE(equipment, ?),
        base_location = COALESCE(base_location, ?),
        last_updated = COALESCE(last_updated, ?),
        crew_qualifications = COALESCE(crew_qualifications, ?),
        cardiac_monitoring = CASE WHEN crew_qualifications IS NULL THEN ? ELSE cardiac_monitoring END,
        respiratory_support = CASE WHEN crew_qualifications IS NULL THEN ? ELSE respiratory_support END,
        neonatal_incubator = CASE WHEN crew_qualifications IS NULL THEN ? ELSE neonatal_incubator END,
        is_demo = COALESCE(is_demo, 1)
    WHERE id = ?
  `);

  for (const m of seededAmbMeta) {
    stmt.run(
      m.reg,
      m.model,
      m.provider,
      m.contact,
      m.driverId,
      m.driverContact,
      m.license,
      JSON.stringify(m.equipment),
      m.base,
      nowIso,
      JSON.stringify(m.crew),
      m.cardiacMonitoring ? 1 : 0,
      m.respiratorySupport ? 1 : 0,
      m.neonatalIncubator ? 1 : 0,
      m.id
    );
  }
}

function seedDemoAmbulanceAssignments(): void {
  const now = Date.now();
  const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  const seeds: Array<{
    id: string;
    reqId: string;
    ambId: string;
    reg: string;
    drvId: string;
    drvName: string;
    drvPhone: string;
    hospId: string | null;
    hospName: string | null;
    hospAcc: string;
    patient: string;
    pickup: string;
    emgType: string;
    sev: SeverityLevel;
    drvStatus: DriverAcceptanceStatus;
    ambStatus: AmbulanceStatus;
    stage: number;
    assignedMinsAgo: number;
    respondedMinsAgo: number | null;
    distKm: number;
    etaMin: number;
    history: Array<{ stage: number; label: string; timestamp: string; actor: string; note: string; isSimulated: boolean }>;
  }> = [
    {
      id: 'ASN-DEMO-001',
      reqId: 'EMR-2026-001',
      ambId: 'AMB-101',
      reg: 'CA-EMS-101',
      drvId: 'DRV-101',
      drvName: 'Marcus Vance',
      drvPhone: '+1 (415) 555-0301',
      hospId: 'HSP-01',
      hospName: 'St. Jude Trauma & Heart Center',
      hospAcc: 'Accepted',
      patient: 'Arthur Pendelton',
      pickup: 'Market & 7th St Intersection',
      emgType: 'Cardiac Emergency',
      sev: 'Critical',
      drvStatus: 'Accepted',
      ambStatus: 'En Route to Patient',
      stage: 4,
      assignedMinsAgo: 11,
      respondedMinsAgo: 10,
      distKm: 1.2,
      etaMin: 6,
      history: [
        { stage: 1, label: 'Request Received', timestamp: minsAgo(14), actor: 'Dispatch Intake', note: 'Critical Cardiac Emergency logged.', isSimulated: true },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(11), actor: 'Dispatch Coordinator (Demo)', note: 'Assigned Unit 101 · ALS-Alpha.', isSimulated: true },
        { stage: 3, label: 'Driver Accepted', timestamp: minsAgo(10), actor: 'Marcus Vance (DRV-101)', note: 'Driver acknowledged cardiac dispatch.', isSimulated: true },
        { stage: 4, label: 'Ambulance On the Way', timestamp: minsAgo(9), actor: 'Marcus Vance (DRV-101)', note: 'Moving toward Market & 7th St.', isSimulated: true },
      ],
    },
    {
      id: 'ASN-DEMO-002',
      reqId: 'EMR-2026-002',
      ambId: 'AMB-102',
      reg: 'CA-EMS-102',
      drvId: 'DRV-102',
      drvName: 'Priya Nair',
      drvPhone: '+1 (415) 555-0302',
      hospId: 'HSP-03',
      hospName: 'Pacific Neuro & Stroke Institute',
      hospAcc: 'Accepted',
      patient: 'Lina Takahashi',
      pickup: 'Golden Gate Park East Concourse',
      emgType: 'Stroke',
      sev: 'Critical',
      drvStatus: 'Accepted',
      ambStatus: 'Transporting',
      stage: 7,
      assignedMinsAgo: 20,
      respondedMinsAgo: 19,
      distKm: 1.5,
      etaMin: 4,
      history: [
        { stage: 1, label: 'Request Received', timestamp: minsAgo(22), actor: 'Dispatch Intake', note: 'Stroke priority logged.', isSimulated: true },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(20), actor: 'Dispatch Coordinator (Demo)', note: 'Assigned Unit 102 · Cardiac-1.', isSimulated: true },
        { stage: 3, label: 'Driver Accepted', timestamp: minsAgo(19), actor: 'Priya Nair (DRV-102)', note: 'Driver accepted stroke pickup.', isSimulated: true },
        { stage: 4, label: 'Ambulance On the Way', timestamp: minsAgo(18), actor: 'Priya Nair (DRV-102)', note: 'Approaching patient pickup point.', isSimulated: true },
        { stage: 5, label: 'Ambulance Arrived at Patient Location', timestamp: minsAgo(13), actor: 'Priya Nair (DRV-102)', note: 'Arrived on scene.', isSimulated: true },
        { stage: 6, label: 'Patient Picked Up', timestamp: minsAgo(11), actor: 'Priya Nair (DRV-102)', note: 'Patient loaded & vitals monitored.', isSimulated: true },
        { stage: 7, label: 'Patient Transporting', timestamp: minsAgo(9), actor: 'Priya Nair (DRV-102)', note: 'En route to Pacific Neuro & Stroke Institute.', isSimulated: true },
      ],
    },
    {
      id: 'ASN-DEMO-003',
      reqId: 'EMR-2026-003',
      ambId: 'AMB-106',
      reg: 'CA-EMS-106',
      drvId: 'DRV-106',
      drvName: 'Carlos Mendez',
      drvPhone: '+1 (415) 555-0306',
      hospId: 'HSP-02',
      hospName: 'Bayview General Medical Center',
      hospAcc: 'Acceptance Pending',
      patient: 'Devon Morales',
      pickup: 'US-101 Cesar Chavez Ramp',
      emgType: 'Accident',
      sev: 'High',
      drvStatus: 'Awaiting Driver Response',
      ambStatus: 'Assigned',
      stage: 2,
      assignedMinsAgo: 15,
      respondedMinsAgo: null,
      distKm: 1.9,
      etaMin: 14,
      history: [
        { stage: 1, label: 'Request Received', timestamp: minsAgo(19), actor: 'Highway Patrol Relay', note: 'High-severity MVA logged.', isSimulated: true },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(15), actor: 'Dispatch Coordinator (Demo)', note: 'Assigned Unit 106 · MICU-South. Awaiting driver acceptance.', isSimulated: true },
      ],
    },
  ];

  const insertAsn = db.prepare(`
    INSERT OR IGNORE INTO ambulance_assignments (
      id, request_id, ambulance_id, vehicle_registration_number, driver_id, driver_name, driver_contact_number,
      hospital_id, hospital_name, hospital_acceptance_status, patient_name, pickup_location, emergency_type, severity,
      driver_acceptance_status, ambulance_current_status, tracking_stage, stage_history,
      distance_km, estimated_travel_minutes, route_source, assigned_at, responded_at, rejection_reason, last_updated, is_demo_workflow
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1)
  `);

  const insertNotif = db.prepare(`
    INSERT OR IGNORE INTO ambulance_notifications (
      id, assignment_id, event_key, request_id, ambulance_id, vehicle_registration_number,
      driver_name, pickup_location, assigned_at, emergency_type, recipient_role,
      channel_label, delivery_status, message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of seeds) {
    const assignedIso = minsAgo(s.assignedMinsAgo);
    const respondedIso = s.respondedMinsAgo !== null ? minsAgo(s.respondedMinsAgo) : null;
    insertAsn.run(
      s.id,
      s.reqId,
      s.ambId,
      s.reg,
      s.drvId,
      s.drvName,
      s.drvPhone,
      s.hospId,
      s.hospName,
      s.hospAcc,
      s.patient,
      s.pickup,
      s.emgType,
      s.sev,
      s.drvStatus,
      s.ambStatus,
      s.stage,
      JSON.stringify(s.history),
      s.distKm,
      s.etaMin,
      'Demo Seed Baseline',
      assignedIso,
      respondedIso,
      respondedIso ?? assignedIso
    );

    insertNotif.run(
      `ANF-${s.id}-D`,
      s.id,
      `${s.id}:assigned:Dispatcher`,
      s.reqId,
      s.ambId,
      s.reg,
      s.drvName,
      s.pickup,
      assignedIso,
      s.emgType,
      'Dispatcher',
      'In-App Dispatch Notification',
      'Delivered',
      `Assigned ${s.ambId} (${s.reg}) driven by ${s.drvName} to ${s.reqId} (${s.emgType}) at ${s.pickup}.`,
      assignedIso
    );
    insertNotif.run(
      `ANF-${s.id}-V`,
      s.id,
      `${s.id}:assigned:Driver`,
      s.reqId,
      s.ambId,
      s.reg,
      s.drvName,
      s.pickup,
      assignedIso,
      s.emgType,
      'Driver',
      'In-App Dispatch Notification',
      s.drvStatus === 'Accepted' ? 'Read' : 'Delivered',
      `Dispatch alert for ${s.drvName}: Respond to ${s.reqId} (${s.emgType}) pickup at ${s.pickup}.`,
      assignedIso
    );
  }
}

export function upsertPatientRecord(payload: {
  id?: string;
  fullName: string;
  contactNumber: string;
  alternateContactNumber?: string | null;
  age?: number | null;
  gender?: string | null;
  timestamp?: string;
}): string {
  const nowIso = payload.timestamp ?? new Date().toISOString();
  const normalizedPhone = payload.contactNumber.trim();
  const normalizedName = payload.fullName.trim();
  const existing = db
    .prepare('SELECT id FROM patients WHERE LOWER(full_name) = LOWER(?) AND contact_number = ? LIMIT 1')
    .get(normalizedName, normalizedPhone) as { id?: string } | undefined;

  const patientId =
    existing?.id ??
    payload.id ??
    `PAT-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;

  if (existing?.id) {
    db.prepare(`
      UPDATE patients
      SET alternate_contact_number = COALESCE(?, alternate_contact_number),
          age = COALESCE(?, age),
          gender = COALESCE(?, gender),
          updated_at = ?
      WHERE id = ?
    `).run(
      payload.alternateContactNumber ?? null,
      typeof payload.age === 'number' && Number.isFinite(payload.age) ? payload.age : null,
      payload.gender ?? null,
      nowIso,
      patientId
    );
  } else {
    db.prepare(`
      INSERT OR IGNORE INTO patients (
        id, full_name, contact_number, alternate_contact_number, age, gender, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      patientId,
      normalizedName,
      normalizedPhone,
      payload.alternateContactNumber ?? null,
      typeof payload.age === 'number' && Number.isFinite(payload.age) ? payload.age : null,
      payload.gender ?? null,
      nowIso,
      nowIso
    );
  }
  return patientId;
}

export function backfillPatientsFromRequests(): void {
  const rows = db
    .prepare('SELECT id, patient_id, patient_name, contact_number, created_at, updated_at FROM emergency_requests')
    .all() as Array<Record<string, unknown>>;
  const updateReqStmt = db.prepare('UPDATE emergency_requests SET patient_id = ? WHERE id = ?');
  for (const row of rows) {
    const reqId = String(row.id);
    const existingPatientId = row.patient_id ? String(row.patient_id) : undefined;
    const patientId = upsertPatientRecord({
      id: existingPatientId || `PAT-${reqId.replace(/^EMR-/, '')}`,
      fullName: String(row.patient_name || 'Unknown Patient'),
      contactNumber: String(row.contact_number || 'N/A'),
      timestamp: String(row.created_at || new Date().toISOString()),
    });
    if (!existingPatientId) {
      updateReqStmt.run(patientId, reqId);
    }
  }
}

export function seedDemoData(): void {
  const now = Date.now();
  const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  db.exec(`
    DELETE FROM automated_alerts;
    DELETE FROM notification_preferences;
    DELETE FROM tracking_notifications;
    DELETE FROM tracking_milestones;
    DELETE FROM route_deviation_events;
    DELETE FROM ambulance_notifications;
    DELETE FROM ambulance_assignments;
    DELETE FROM hospital_acceptance_requests;
    DELETE FROM hospital_bed_history;
    DELETE FROM notifications;
    DELETE FROM emergency_requests;
    DELETE FROM patients;
    DELETE FROM ambulances;
    DELETE FROM hospitals;
  `);

  const hospitals: Hospital[] = [
    {
      id: 'HSP-01',
      name: 'St. Jude Trauma & Heart Center',
      address: '1420 Divisadero Medical Pkwy, Metro West, San Francisco',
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
      facilities: ['Trauma Level I', 'Cath Lab', 'Cardiac ICU', 'Surgical ER', 'CT/MRI 24x7', 'Ventilator ICU', 'Dialysis Unit'],
      specialistsAvailable: ['Cardiologist', 'Trauma Surgeon', 'Nephrologist', 'Pulmonologist', 'Emergency Physician'],
      specialistAvailabilityStatus: {
        Cardiologist: 'Available',
        'Trauma Surgeon': 'Available',
        Nephrologist: 'Available',
        Pulmonologist: 'On Call',
        'Emergency Physician': 'Available',
      },
      capabilityFlags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: false,
        dialysisFacility: true,
        traumaCentre: true,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: true,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: false,
      },
      receivingCapability: 'Full Trauma & ALS',
      acceptanceStatus: 'Accepting',
      lastUpdated: minsAgo(4),
    },
    {
      id: 'HSP-02',
      name: 'Bayview General Medical Center',
      address: '890 Potrero Ave, South Corridor, San Francisco',
      hospitalType: 'Government',
      city: 'San Francisco',
      state: 'CA',
      isDemo: true,
      lat: 37.7565,
      lng: -122.4048,
      totalGeneralBeds: 150,
      availableGeneralBeds: 27,
      reservedGeneralBeds: 11,
      totalIcuBeds: 28,
      availableIcuBeds: 4,
      reservedIcuBeds: 3,
      facilities: ['Trauma Level I', 'Surgical ER', 'CT/MRI 24x7', 'Pulmonary Care', 'Emergency Care', 'Burn Unit', 'Obstetric ER', 'Pediatric ICU'],
      specialistsAvailable: ['Trauma Surgeon', 'Burn Specialist', 'Pulmonologist', 'Obstetrician', 'Pediatrician', 'Emergency Physician'],
      specialistAvailabilityStatus: {
        'Trauma Surgeon': 'Available',
        'Burn Specialist': 'Available',
        Pulmonologist: 'Available',
        Obstetrician: 'Available',
        Pediatrician: 'On Call',
        'Emergency Physician': 'Available',
      },
      capabilityFlags: {
        icuAvailable: true,
        cardiacIcu: false,
        neuroIcu: false,
        dialysisFacility: false,
        traumaCentre: true,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: true,
        burnUnit: true,
        obstetricsEmergency: true,
        pediatricIcu: true,
      },
      receivingCapability: 'Full Trauma & ALS',
      acceptanceStatus: 'Accepting',
      lastUpdated: minsAgo(8),
    },
    {
      id: 'HSP-03',
      name: 'Pacific Neuro & Stroke Institute',
      address: '505 Parnassus Heights Blvd, Westside, San Francisco',
      hospitalType: 'Specialty',
      city: 'San Francisco',
      state: 'CA',
      isDemo: true,
      lat: 37.7631,
      lng: -122.4586,
      totalGeneralBeds: 90,
      availableGeneralBeds: 12,
      reservedGeneralBeds: 6,
      totalIcuBeds: 24,
      availableIcuBeds: 5,
      reservedIcuBeds: 2,
      facilities: ['Stroke Center', 'Neuro ICU', 'CT/MRI 24x7', 'Cath Lab', 'Ventilator ICU', 'Pediatric ICU'],
      specialistsAvailable: ['Neurologist', 'Cardiologist', 'Pulmonologist', 'Pediatrician', 'Emergency Physician'],
      specialistAvailabilityStatus: {
        Neurologist: 'Available',
        Cardiologist: 'On Call',
        Pulmonologist: 'Available',
        Pediatrician: 'Available',
        'Emergency Physician': 'Available',
      },
      capabilityFlags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: true,
        dialysisFacility: false,
        traumaCentre: false,
        ctScan: true,
        mriFacility: true,
        ventilatorAvailable: true,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: true,
      },
      receivingCapability: 'Cardiac & Stroke Priority',
      acceptanceStatus: 'Accepting',
      lastUpdated: minsAgo(11),
    },
    {
      id: 'HSP-04',
      name: 'Harborfront Pulmonary & ICU Hospital',
      address: '215 Embarcadero Health Way, North Bay, San Francisco',
      hospitalType: 'Specialty',
      city: 'San Francisco',
      state: 'CA',
      isDemo: true,
      lat: 37.7965,
      lng: -122.4062,
      totalGeneralBeds: 85,
      availableGeneralBeds: 9,
      reservedGeneralBeds: 5,
      totalIcuBeds: 22,
      availableIcuBeds: 1,
      reservedIcuBeds: 3,
      facilities: ['Ventilator ICU', 'Pulmonary Care', 'Cardiac ICU', 'Dialysis Unit', 'Emergency Care'],
      specialistsAvailable: ['Pulmonologist', 'Nephrologist', 'Cardiologist', 'Emergency Physician'],
      specialistAvailabilityStatus: {
        Pulmonologist: 'Available',
        Nephrologist: 'On Call',
        Cardiologist: 'On Call',
        'Emergency Physician': 'Available',
      },
      capabilityFlags: {
        icuAvailable: true,
        cardiacIcu: true,
        neuroIcu: false,
        dialysisFacility: true,
        traumaCentre: false,
        ctScan: false,
        mriFacility: false,
        ventilatorAvailable: true,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: false,
        pediatricIcu: false,
      },
      receivingCapability: 'Standard ER & BLS',
      acceptanceStatus: 'Conditional',
      lastUpdated: minsAgo(47), // Intentionally stale (> 30 min) to demonstrate stale bed warning
    },
    {
      id: 'HSP-05',
      name: 'Westgate Community Emergency Clinic',
      address: '1750 Lake Merced Blvd, Southwest, San Francisco',
      hospitalType: 'Private',
      city: 'San Francisco',
      state: 'CA',
      isDemo: true,
      lat: 37.7284,
      lng: -122.473,
      totalGeneralBeds: 64,
      availableGeneralBeds: 19,
      reservedGeneralBeds: 4,
      totalIcuBeds: 10,
      availableIcuBeds: 0,
      reservedIcuBeds: 2,
      facilities: ['Emergency Care', 'CT/MRI 24x7', 'Obstetric ER'],
      specialistsAvailable: ['Emergency Physician', 'Obstetrician'],
      specialistAvailabilityStatus: {
        'Emergency Physician': 'Available',
        Obstetrician: 'Unavailable',
      },
      capabilityFlags: {
        icuAvailable: false,
        cardiacIcu: false,
        neuroIcu: false,
        dialysisFacility: false,
        traumaCentre: false,
        ctScan: true,
        mriFacility: false,
        ventilatorAvailable: false,
        emergencySurgery: false,
        burnUnit: false,
        obstetricsEmergency: true,
        pediatricIcu: false,
      },
      receivingCapability: 'Limited Diversion',
      acceptanceStatus: 'Diverting',
      lastUpdated: minsAgo(56), // Intentionally stale (> 30 min)
    },
  ];

  const insertHospital = db.prepare(`
    INSERT INTO hospitals (
      id, name, address, lat, lng,
      total_general_beds, available_general_beds, reserved_general_beds,
      total_icu_beds, available_icu_beds, reserved_icu_beds,
      facilities, receiving_capability, acceptance_status, last_updated,
      hospital_type, city, state, is_demo,
      specialists_available, specialist_availability_status, capability_flags
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const h of hospitals) {
    insertHospital.run(
      h.id,
      h.name,
      h.address,
      h.lat,
      h.lng,
      h.totalGeneralBeds,
      h.availableGeneralBeds,
      h.reservedGeneralBeds,
      h.totalIcuBeds,
      h.availableIcuBeds,
      h.reservedIcuBeds,
      JSON.stringify(h.facilities),
      h.receivingCapability,
      h.acceptanceStatus,
      h.lastUpdated,
      h.hospitalType ?? null,
      h.city ?? null,
      h.state ?? null,
      h.isDemo ? 1 : 0,
      JSON.stringify(h.specialistsAvailable ?? []),
      JSON.stringify(h.specialistAvailabilityStatus ?? {}),
      JSON.stringify(h.capabilityFlags ?? deriveHospitalCapabilityFlags(h))
    );
  }

  const insertHistory = db.prepare(`
    INSERT INTO hospital_bed_history (
      id, hospital_id, hospital_name,
      prev_available_general, prev_total_general, prev_available_icu, prev_total_icu, prev_acceptance_status,
      new_available_general, new_total_general, new_available_icu, new_total_icu, new_acceptance_status,
      staff_identifier, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertHistory.run(
    'HBH-DEMO-01',
    'HSP-01',
    'St. Jude Trauma & Heart Center',
    16,
    120,
    5,
    32,
    'Accepting',
    18,
    120,
    6,
    32,
    'Accepting',
    'ER Bed Desk (Demo Seed)',
    minsAgo(4)
  );
  insertHistory.run(
    'HBH-DEMO-02',
    'HSP-04',
    'Harborfront Pulmonary & ICU Hospital',
    12,
    85,
    3,
    22,
    'Accepting',
    9,
    85,
    1,
    22,
    'Conditional',
    'ICU Charge Nurse (Demo Seed)',
    minsAgo(47)
  );

  const ambulances: Ambulance[] = [
    {
      id: 'AMB-101',
      callsign: 'Unit 101 · ALS-Alpha',
      driverName: 'Marcus Vance',
      type: 'ALS (Advanced Life Support)',
      status: 'En Route to Patient',
      lat: 37.7792,
      lng: -122.4265,
      locationLabel: 'Civic Center / Hayes Valley',
      assignedRequestId: 'EMR-2026-001',
      speedKmh: 42,
    },
    {
      id: 'AMB-102',
      callsign: 'Unit 102 · Cardiac-1',
      driverName: 'Priya Nair',
      type: 'Cardiac Care Unit',
      status: 'Transporting',
      lat: 37.7715,
      lng: -122.4435,
      locationLabel: 'Haight & Masonic Corridor',
      assignedRequestId: 'EMR-2026-002',
      speedKmh: 38,
    },
    {
      id: 'AMB-103',
      callsign: 'Unit 103 · MICU-North',
      driverName: 'Elena Rostova',
      type: 'MICU (Mobile ICU)',
      status: 'Available',
      lat: 37.7895,
      lng: -122.4182,
      locationLabel: 'Nob Hill Station',
      assignedRequestId: null,
      speedKmh: 0,
    },
    {
      id: 'AMB-104',
      callsign: 'Unit 104 · ALS-Bravo',
      driverName: 'David Kim',
      type: 'ALS (Advanced Life Support)',
      status: 'Available',
      lat: 37.7628,
      lng: -122.4198,
      locationLabel: 'Mission Dolores Hub',
      assignedRequestId: null,
      speedKmh: 0,
    },
    {
      id: 'AMB-105',
      callsign: 'Unit 105 · BLS-West',
      driverName: 'Sarah Jenkins',
      type: 'BLS (Basic Life Support)',
      status: 'Available',
      lat: 37.7524,
      lng: -122.4682,
      locationLabel: 'Sunset Parkside Depot',
      assignedRequestId: null,
      speedKmh: 0,
    },
    {
      id: 'AMB-106',
      callsign: 'Unit 106 · MICU-South',
      driverName: 'Carlos Mendez',
      type: 'MICU (Mobile ICU)',
      status: 'Assigned',
      lat: 37.7448,
      lng: -122.4152,
      locationLabel: 'Bernal Heights Overpass',
      assignedRequestId: 'EMR-2026-003',
      speedKmh: 34,
    },
    {
      id: 'AMB-107',
      callsign: 'Unit 107 · BLS-Harbor',
      driverName: 'Hannah Brooks',
      type: 'BLS (Basic Life Support)',
      status: 'Available',
      lat: 37.7852,
      lng: -122.3982,
      locationLabel: 'SoMa Rincon Point',
      assignedRequestId: null,
      speedKmh: 0,
    },
    {
      id: 'AMB-108',
      callsign: 'Unit 108 · ALS-Reserve',
      driverName: 'Tariq Al-Mansoor',
      type: 'ALS (Advanced Life Support)',
      status: 'At Hospital',
      lat: 37.7568,
      lng: -122.4051,
      locationLabel: 'Bayview General ER Bay 2',
      assignedRequestId: 'EMR-2026-004',
      speedKmh: 0,
    },
    {
      id: 'AMB-109',
      callsign: 'Unit 109 · Neonatal-1',
      driverName: 'Meera Patel',
      type: 'Neonatal Ambulance',
      status: 'Available',
      lat: 37.7642,
      lng: -122.4561,
      locationLabel: 'Parnassus Pediatric Hub',
      assignedRequestId: null,
      speedKmh: 0,
    },
  ];

  const insertAmbulance = db.prepare(`
    INSERT INTO ambulances (
      id, callsign, driver_name, type, status, lat, lng, location_label, assigned_request_id, speed_kmh
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const a of ambulances) {
    insertAmbulance.run(
      a.id,
      a.callsign,
      a.driverName,
      a.type,
      a.status,
      a.lat,
      a.lng,
      a.locationLabel,
      a.assignedRequestId,
      a.speedKmh
    );
  }
  backfillSeededAmbulanceDetails();

  const requests: EmergencyRequest[] = [
    {
      id: 'EMR-2026-001',
      patientName: 'Arthur Pendelton',
      contactNumber: '+1 (415) 555-0142',
      emergencyType: 'Cardiac Emergency',
      severity: 'Critical',
      requiredBedType: 'ICU',
      requiredFacilities: ['Cath Lab', 'Cardiac ICU', 'CT/MRI 24x7'],
      locationLabel: 'Market & 7th St Intersection',
      lat: 37.7798,
      lng: -122.4132,
      locationSource: 'Simulated GPS',
      notes: '64yo male, acute substernal chest pain, diaphoresis, ECG ST elevation suspected.',
      stage: 3,
      assignedAmbulanceId: 'AMB-101',
      selectedHospitalId: 'HSP-01',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 6,
      distanceKm: 2.8,
      delayedAlert: false,
      createdAt: minsAgo(14),
      updatedAt: minsAgo(2),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(14), actor: 'Dispatch Intake', note: '911 relay intake logged with Critical priority.' },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(11), actor: 'Smart Allocator', note: 'Assigned Unit 101 · ALS-Alpha (1.2 km away).' },
        { stage: 3, label: 'Ambulance Moving Towards Patient', timestamp: minsAgo(9), actor: 'Marcus Vance (AMB-101)', note: 'En route via Market St corridor.' },
      ],
    },
    {
      id: 'EMR-2026-002',
      patientName: 'Lina Takahashi',
      contactNumber: '+1 (415) 555-0189',
      emergencyType: 'Stroke',
      severity: 'Critical',
      requiredBedType: 'ICU',
      requiredFacilities: ['Stroke Center', 'CT/MRI 24x7', 'Neuro ICU'],
      locationLabel: 'Golden Gate Park East Concourse',
      lat: 37.7712,
      lng: -122.4545,
      locationSource: 'Simulated GPS',
      notes: 'Sudden left-sided weakness and slurred speech; onset 25 mins ago.',
      stage: 6,
      assignedAmbulanceId: 'AMB-102',
      selectedHospitalId: 'HSP-03',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 4,
      distanceKm: 1.5,
      delayedAlert: false,
      createdAt: minsAgo(22),
      updatedAt: minsAgo(1),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(22), actor: 'Dispatch Intake', note: 'FAST stroke protocol initiated.' },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(20), actor: 'Smart Allocator', note: 'Assigned Unit 102 · Cardiac-1.' },
        { stage: 3, label: 'Ambulance Moving Towards Patient', timestamp: minsAgo(18), actor: 'Priya Nair (AMB-102)', note: 'Approaching patient pin.' },
        { stage: 4, label: 'Patient Picked Up', timestamp: minsAgo(11), actor: 'Priya Nair (AMB-102)', note: 'Vitals stabilized; IV access established.' },
        { stage: 5, label: 'Hospital Notified', timestamp: minsAgo(9), actor: 'MediRoute Coordinator', note: 'Pre-arrival stroke alert transmitted to Pacific Neuro.' },
        { stage: 6, label: 'Hospital Acceptance Confirmed', timestamp: minsAgo(4), actor: 'Pacific Neuro ER Desk', note: 'Neuro ICU Bay 3 & CT suite cleared.' },
      ],
    },
    {
      id: 'EMR-2026-003',
      patientName: 'Devon Morales',
      contactNumber: '+1 (415) 555-0194',
      emergencyType: 'Accident',
      severity: 'High',
      requiredBedType: 'ICU',
      requiredFacilities: ['Trauma Level I', 'Surgical ER', 'CT/MRI 24x7'],
      locationLabel: 'US-101 Cesar Chavez Ramp',
      lat: 37.7485,
      lng: -122.4068,
      locationSource: 'Manual Pin',
      notes: 'Multi-vehicle collision; suspected femur fracture and chest contusion.',
      stage: 2,
      assignedAmbulanceId: 'AMB-106',
      selectedHospitalId: 'HSP-02',
      hospitalAcceptanceConfirmed: false,
      etaMinutes: 14,
      distanceKm: 1.9,
      delayedAlert: true,
      createdAt: minsAgo(19),
      updatedAt: minsAgo(3),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(19), actor: 'Highway Patrol Relay', note: 'High-priority MVA trauma logged.' },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(15), actor: 'Smart Allocator', note: 'Assigned Unit 106 · MICU-South (traffic congestion delay flagged).' },
      ],
    },
    {
      id: 'EMR-2026-004',
      patientName: 'Eleanor Vance',
      contactNumber: '+1 (415) 555-0117',
      emergencyType: 'Respiratory Emergency',
      severity: 'High',
      requiredBedType: 'ICU',
      requiredFacilities: ['Ventilator ICU', 'Pulmonary Care'],
      locationLabel: '24th St & Mission BART Plaza',
      lat: 37.7525,
      lng: -122.4184,
      locationSource: 'Simulated GPS',
      notes: 'Severe status asthmaticus, SpO2 84% on room air.',
      stage: 7,
      assignedAmbulanceId: 'AMB-108',
      selectedHospitalId: 'HSP-02',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 0,
      distanceKm: 1.4,
      delayedAlert: false,
      createdAt: minsAgo(38),
      updatedAt: minsAgo(2),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(38), actor: 'Dispatch Intake', note: 'Respiratory distress logged.' },
        { stage: 2, label: 'Ambulance Assigned', timestamp: minsAgo(36), actor: 'Smart Allocator', note: 'Assigned Unit 108 · ALS-Reserve.' },
        { stage: 3, label: 'Ambulance Moving Towards Patient', timestamp: minsAgo(34), actor: 'Tariq Al-Mansoor', note: 'En route.' },
        { stage: 4, label: 'Patient Picked Up', timestamp: minsAgo(26), actor: 'Tariq Al-Mansoor', note: 'Nebulizer & high-flow O2 started.' },
        { stage: 5, label: 'Hospital Notified', timestamp: minsAgo(22), actor: 'MediRoute Coordinator', note: 'Bayview General notified.' },
        { stage: 6, label: 'Hospital Acceptance Confirmed', timestamp: minsAgo(16), actor: 'Bayview General ER', note: 'Respiratory bay confirmed.' },
        { stage: 7, label: 'Ambulance Reached Hospital', timestamp: minsAgo(2), actor: 'Tariq Al-Mansoor', note: 'Arrived at ER Bay 2; handoff underway.' },
      ],
    },
    {
      id: 'EMR-2026-005',
      patientName: 'Samuel Okafor',
      contactNumber: '+1 (415) 555-0165',
      emergencyType: 'Cardiac Emergency',
      severity: 'Critical',
      requiredBedType: 'ICU',
      requiredFacilities: ['Cath Lab', 'Cardiac ICU', 'CT/MRI 24x7'],
      locationLabel: 'Fillmore & Geary St',
      lat: 37.7841,
      lng: -122.4328,
      locationSource: 'Address Lookup',
      notes: 'Syncopal episode with bradycardia (HR 38 bpm). Pending ambulance dispatch.',
      stage: 1,
      assignedAmbulanceId: null,
      selectedHospitalId: null,
      hospitalAcceptanceConfirmed: false,
      etaMinutes: null,
      distanceKm: null,
      delayedAlert: false,
      createdAt: minsAgo(3),
      updatedAt: minsAgo(3),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(3), actor: 'Dispatch Intake', note: 'Awaiting hospital recommendation & ambulance allocation.' },
      ],
    },
    {
      id: 'EMR-2026-006',
      patientName: 'Claire Moreau',
      contactNumber: '+1 (415) 555-0131',
      emergencyType: 'Accident',
      severity: 'Moderate',
      requiredBedType: 'General',
      requiredFacilities: ['Trauma Level I', 'Surgical ER', 'CT/MRI 24x7'],
      locationLabel: 'Marina Green Walkway',
      lat: 37.8042,
      lng: -122.4385,
      locationSource: 'Simulated GPS',
      notes: 'Cyclist fall; suspected clavicle fracture, alert & oriented.',
      stage: 1,
      assignedAmbulanceId: null,
      selectedHospitalId: null,
      hospitalAcceptanceConfirmed: false,
      etaMinutes: null,
      distanceKm: null,
      delayedAlert: false,
      createdAt: minsAgo(6),
      updatedAt: minsAgo(6),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(6), actor: 'Dispatch Intake', note: 'Pending ambulance assignment.' },
      ],
    },
    {
      id: 'EMR-2026-007',
      patientName: 'Rajesh Kulkarni',
      contactNumber: '+1 (415) 555-0173',
      emergencyType: 'Stroke',
      severity: 'High',
      requiredBedType: 'ICU',
      requiredFacilities: ['Stroke Center', 'CT/MRI 24x7', 'Neuro ICU'],
      locationLabel: 'Inner Sunset 9th & Irving',
      lat: 37.7638,
      lng: -122.4663,
      locationSource: 'Simulated GPS',
      notes: 'Acute aphasia, BP 195/105. Completed transport earlier shift.',
      stage: 8,
      assignedAmbulanceId: null,
      selectedHospitalId: 'HSP-03',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 0,
      distanceKm: 0.9,
      delayedAlert: false,
      createdAt: minsAgo(115),
      updatedAt: minsAgo(78),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(115), actor: 'Dispatch Intake', note: 'Stroke alert received.' },
        { stage: 4, label: 'Patient Picked Up', timestamp: minsAgo(102), actor: 'Unit 105', note: 'Patient loaded.' },
        { stage: 6, label: 'Hospital Acceptance Confirmed', timestamp: minsAgo(94), actor: 'Pacific Neuro', note: 'Accepted.' },
        { stage: 8, label: 'Emergency Completed', timestamp: minsAgo(78), actor: 'Pacific Neuro ER', note: 'Patient admitted to Neuro ICU.' },
      ],
    },
    {
      id: 'EMR-2026-008',
      patientName: 'Monica Alvarez',
      contactNumber: '+1 (415) 555-0158',
      emergencyType: 'Respiratory Emergency',
      severity: 'Moderate',
      requiredBedType: 'General',
      requiredFacilities: ['Ventilator ICU', 'Pulmonary Care'],
      locationLabel: 'North Beach Columbus Ave',
      lat: 37.8005,
      lng: -122.4112,
      locationSource: 'Address Lookup',
      notes: 'COPD exacerbation; stable on portable oxygen.',
      stage: 8,
      assignedAmbulanceId: null,
      selectedHospitalId: 'HSP-01',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 0,
      distanceKm: 3.1,
      delayedAlert: false,
      createdAt: minsAgo(160),
      updatedAt: minsAgo(124),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(160), actor: 'Dispatch Intake', note: 'Logged.' },
        { stage: 8, label: 'Emergency Completed', timestamp: minsAgo(124), actor: 'St. Jude Medical', note: 'Admitted to General Pulmonary Ward.' },
      ],
    },
    {
      id: 'EMR-2026-009',
      patientName: 'Kenneth Wu',
      contactNumber: '+1 (415) 555-0120',
      emergencyType: 'Other',
      severity: 'Low',
      requiredBedType: 'General',
      requiredFacilities: ['Emergency Care'],
      locationLabel: 'Stonestown Galleria North',
      lat: 37.7289,
      lng: -122.4765,
      locationSource: 'Simulated GPS',
      notes: 'Severe allergic reaction (urticaria), no airway compromise.',
      stage: 8,
      assignedAmbulanceId: null,
      selectedHospitalId: 'HSP-02',
      hospitalAcceptanceConfirmed: true,
      etaMinutes: 0,
      distanceKm: 7.2,
      delayedAlert: false,
      createdAt: minsAgo(210),
      updatedAt: minsAgo(172),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(210), actor: 'Dispatch Intake', note: 'Logged.' },
        { stage: 8, label: 'Emergency Completed', timestamp: minsAgo(172), actor: 'Bayview General', note: 'Treated and discharged.' },
      ],
    },
    {
      id: 'EMR-2026-010',
      patientName: 'Beatrice Holloway',
      contactNumber: '+1 (415) 555-0199',
      emergencyType: 'Road Accident',
      severity: 'High',
      requiredBedType: 'ICU',
      requiredFacilities: ['Trauma Level I', 'Surgical ER', 'CT/MRI 24x7'],
      requiredSpecialty: 'Trauma Surgeon',
      coordinatorApprovalStatus: 'Pending Coordinator Review',
      locationLabel: 'Van Ness & Geary Blvd',
      lat: 37.7852,
      lng: -122.4216,
      locationSource: 'Simulated GPS',
      notes: 'Pedestrian strike at crosswalk; conscious with pelvic pain.',
      stage: 1,
      assignedAmbulanceId: null,
      selectedHospitalId: null,
      hospitalAcceptanceConfirmed: false,
      etaMinutes: null,
      distanceKm: null,
      delayedAlert: false,
      createdAt: minsAgo(1),
      updatedAt: minsAgo(1),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(1), actor: 'Dispatch Intake', note: 'New trauma incident awaiting triage & routing.' },
      ],
    },
    {
      id: 'EMR-2026-011',
      patientName: 'Harish Deshmukh',
      contactNumber: '+1 (415) 555-0148',
      emergencyType: 'Kidney Emergency',
      severity: 'High',
      requiredBedType: 'ICU',
      requiredFacilities: ['Dialysis Unit', 'Emergency Care', 'CT/MRI 24x7'],
      requiredSpecialty: 'Nephrologist',
      coordinatorApprovalStatus: 'Pending Coordinator Review',
      locationLabel: 'Japantown Peace Plaza',
      lat: 37.7854,
      lng: -122.4297,
      locationSource: 'Address Lookup',
      notes: 'Missed dialysis session; acute fluid overload and elevated potassium reported.',
      stage: 1,
      assignedAmbulanceId: null,
      selectedHospitalId: null,
      hospitalAcceptanceConfirmed: false,
      etaMinutes: null,
      distanceKm: null,
      delayedAlert: false,
      createdAt: minsAgo(5),
      updatedAt: minsAgo(5),
      timeline: [
        { stage: 1, label: 'Emergency Request Received', timestamp: minsAgo(5), actor: 'Dispatch Intake', note: 'Kidney Emergency mapped to Nephrologist; awaiting coordinator review.' },
      ],
    },
  ];

  const insertRequest = db.prepare(`
    INSERT INTO emergency_requests (
      id, patient_name, contact_number, emergency_type, severity,
      required_bed_type, required_facilities, location_label, lat, lng,
      location_source, notes, stage, assigned_ambulance_id, selected_hospital_id,
      hospital_acceptance_confirmed, eta_minutes, distance_km, delayed_alert,
      created_at, updated_at, timeline,
      required_specialty, coordinator_approval_status, coordinator_verified_by, coordinator_verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const r of requests) {
    const mappedSpec =
      r.requiredSpecialty ?? getSpecialtyMappingForEmergency(r.emergencyType, r.severity).specialist;
    const coordStatus =
      r.coordinatorApprovalStatus ?? (r.stage >= 2 ? 'Verified' : 'Pending Coordinator Review');
    insertRequest.run(
      r.id,
      r.patientName,
      r.contactNumber,
      r.emergencyType,
      r.severity,
      r.requiredBedType,
      JSON.stringify(r.requiredFacilities),
      r.locationLabel,
      r.lat,
      r.lng,
      r.locationSource,
      r.notes,
      r.stage,
      r.assignedAmbulanceId,
      r.selectedHospitalId,
      r.hospitalAcceptanceConfirmed ? 1 : 0,
      r.etaMinutes,
      r.distanceKm,
      r.delayedAlert ? 1 : 0,
      r.createdAt,
      r.updatedAt,
      JSON.stringify(r.timeline),
      mappedSpec,
      coordStatus,
      coordStatus === 'Verified' ? 'Lead Coordinator (Demo)' : null,
      coordStatus === 'Verified' ? r.createdAt : null
    );
  }

  const notifications: AppNotification[] = [
    {
      id: 'NTF-001',
      requestId: 'EMR-2026-010',
      hospitalId: null,
      severity: 'critical',
      title: 'New Trauma Intake: EMR-2026-010',
      message: 'Beatrice Holloway (High severity Accident) at Van Ness & Geary requires immediate ambulance & hospital routing.',
      createdAt: minsAgo(1),
      read: false,
    },
    {
      id: 'NTF-002',
      requestId: 'EMR-2026-003',
      hospitalId: 'HSP-02',
      severity: 'warning',
      title: 'Delayed Ambulance Alert: Unit 106',
      message: 'AMB-106 en route to EMR-2026-003 is experiencing congestion near US-101 Cesar Chavez (+6 min delay).',
      createdAt: minsAgo(3),
      read: false,
    },
    {
      id: 'NTF-003',
      requestId: null,
      hospitalId: 'HSP-04',
      severity: 'warning',
      title: 'Stale Bed Telemetry: Harborfront Pulmonary',
      message: 'Harborfront Pulmonary & ICU Hospital bed count has not been updated in 47 minutes. Confirm availability before routing.',
      createdAt: minsAgo(5),
      read: false,
    },
    {
      id: 'NTF-004',
      requestId: 'EMR-2026-002',
      hospitalId: 'HSP-03',
      severity: 'success',
      title: 'Hospital Acceptance Confirmed',
      message: 'Pacific Neuro & Stroke Institute confirmed Neuro ICU Bay 3 for Lina Takahashi (EMR-2026-002).',
      createdAt: minsAgo(4),
      read: false,
    },
    {
      id: 'NTF-005',
      requestId: 'EMR-2026-005',
      hospitalId: null,
      severity: 'critical',
      title: 'Critical Cardiac Pending: EMR-2026-005',
      message: 'Samuel Okafor requires Cardiac Care / ALS unit and Cath Lab hospital confirmation.',
      createdAt: minsAgo(3),
      read: false,
    },
  ];

  const insertNotification = db.prepare(`
    INSERT INTO notifications (id, request_id, hospital_id, severity, title, message, created_at, read)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const n of notifications) {
    insertNotification.run(
      n.id,
      n.requestId,
      n.hospitalId,
      n.severity,
      n.title,
      n.message,
      n.createdAt,
      n.read ? 1 : 0
    );
  }

  db.prepare(`
    INSERT INTO hospital_acceptance_requests (
      id, request_id, hospital_id, hospital_name, patient_name,
      emergency_type, severity, required_bed_type, required_facilities,
      status, requested_at, responded_at, responded_by, response_note, is_demo_workflow
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    'ACC-DEMO-001',
    'EMR-2026-002',
    'HSP-03',
    'Pacific Neuro & Stroke Institute',
    'Lina Takahashi',
    'Stroke',
    'Critical',
    'ICU Bed',
    JSON.stringify(['Emergency Department', 'ICU', 'Stroke Care']),
    'Accepted',
    minsAgo(7),
    minsAgo(4),
    'Neuro ICU Charge Desk (Demo Seed)',
    'Neuro ICU Bay 3 reserved and stroke team alerted.',
  );

  backfillSeededAmbulanceDetails();
  seedDemoAmbulanceAssignments();
  seedDemoTrackingData();
  seedDefaultNotificationPreferences();
  seedDemoAutomatedAlerts();
}

export function seedDemoTrackingData(): void {
  const now = Date.now();
  const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  const insertMilestone = db.prepare(`
    INSERT OR IGNORE INTO tracking_milestones (
      id, request_id, milestone_key, step_number, title, timestamp, actor, details, is_simulated
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  const seedMilestone = (
    reqId: string,
    key: JourneyMilestoneKey,
    step: number,
    title: string,
    ts: string,
    actor: string,
    details: string
  ) => {
    insertMilestone.run(
      `MS-${reqId}-${step}`,
      reqId,
      key,
      step,
      title,
      ts,
      actor,
      details
    );
  };

  // EMR-2026-001 (En route to patient, Hospital confirmed)
  seedMilestone('EMR-2026-001', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(14), 'Dispatch Intake', 'Cardiac Emergency logged for Arthur Pendelton.');
  seedMilestone('EMR-2026-001', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(13), 'Triage Verification', 'Critical priority validated and patient pin confirmed.');
  seedMilestone('EMR-2026-001', 'hospital_identified', 3, 'Suitable Hospital Identified', minsAgo(12), 'Smart Hospital Match', 'St. Jude Trauma & Heart Center selected and confirmed.');
  seedMilestone('EMR-2026-001', 'ambulance_assigned', 4, 'Ambulance Assigned', minsAgo(11), 'Dispatch Coordinator (Demo)', 'Assigned Unit 101 (AMB-101 · CA-EMS-101).');
  seedMilestone('EMR-2026-001', 'driver_accepted', 5, 'Driver Accepted Assignment', minsAgo(10), 'Marcus Vance (DRV-101)', 'Driver accepted cardiac dispatch.');
  seedMilestone('EMR-2026-001', 'ambulance_started', 6, 'Ambulance Started Journey', minsAgo(9), 'Marcus Vance (DRV-101)', 'Moving toward Market & 7th St Intersection.');

  // EMR-2026-002 (Picked up & Transporting to HSP-03)
  seedMilestone('EMR-2026-002', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(22), 'Dispatch Intake', 'Stroke protocol initiated for Lina Takahashi.');
  seedMilestone('EMR-2026-002', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(21), 'Triage Verification', 'Critical stroke priority confirmed.');
  seedMilestone('EMR-2026-002', 'hospital_identified', 3, 'Suitable Hospital Identified', minsAgo(20), 'Pacific Neuro ER Desk', 'Pacific Neuro & Stroke Institute confirmed Neuro ICU Bay 3.');
  seedMilestone('EMR-2026-002', 'ambulance_assigned', 4, 'Ambulance Assigned', minsAgo(20), 'Dispatch Coordinator (Demo)', 'Assigned Unit 102 (AMB-102 · CA-EMS-102).');
  seedMilestone('EMR-2026-002', 'driver_accepted', 5, 'Driver Accepted Assignment', minsAgo(19), 'Priya Nair (DRV-102)', 'Driver accepted stroke pickup.');
  seedMilestone('EMR-2026-002', 'ambulance_started', 6, 'Ambulance Started Journey', minsAgo(18), 'Priya Nair (DRV-102)', 'Departed toward Golden Gate Park East Concourse.');
  seedMilestone('EMR-2026-002', 'arrived_at_patient', 7, 'Ambulance Arrived at Patient Location', minsAgo(13), 'Priya Nair (DRV-102)', 'Arrived on scene at Golden Gate Park East Concourse.');
  seedMilestone('EMR-2026-002', 'patient_picked_up', 8, 'Patient Picked Up', minsAgo(11), 'Priya Nair (DRV-102)', 'Patient loaded and vitals stabilized.');
  seedMilestone('EMR-2026-002', 'patient_transporting', 9, 'Patient Transporting to Hospital', minsAgo(9), 'Priya Nair (DRV-102)', 'Transporting to Pacific Neuro & Stroke Institute.');

  // EMR-2026-003 (Assigned, awaiting driver response; HSP-02 pending)
  seedMilestone('EMR-2026-003', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(19), 'Highway Patrol Relay', 'Accident MVA trauma logged for Devon Morales.');
  seedMilestone('EMR-2026-003', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(18), 'Triage Verification', 'High severity trauma validated at US-101 Cesar Chavez Ramp.');
  seedMilestone('EMR-2026-003', 'hospital_identified', 3, 'Suitable Hospital Identified', minsAgo(16), 'Smart Hospital Match', 'Bayview General Medical Center selected (acceptance pending).');
  seedMilestone('EMR-2026-003', 'ambulance_assigned', 4, 'Ambulance Assigned', minsAgo(15), 'Dispatch Coordinator (Demo)', 'Assigned Unit 106 (AMB-106). Awaiting driver acceptance.');

  // EMR-2026-004 (Arrived at Hospital ER Bay 2)
  seedMilestone('EMR-2026-004', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(38), 'Dispatch Intake', 'Respiratory emergency logged for Eleanor Vance.');
  seedMilestone('EMR-2026-004', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(37), 'Triage Verification', 'High priority respiratory distress confirmed.');
  seedMilestone('EMR-2026-004', 'hospital_identified', 3, 'Suitable Hospital Identified', minsAgo(16), 'Bayview General ER', 'Bayview General Medical Center confirmed respiratory bay.');
  seedMilestone('EMR-2026-004', 'ambulance_assigned', 4, 'Ambulance Assigned', minsAgo(36), 'Smart Allocator', 'Assigned Unit 108 (AMB-108).');
  seedMilestone('EMR-2026-004', 'driver_accepted', 5, 'Driver Accepted Assignment', minsAgo(35), 'Tariq Al-Mansoor', 'Driver accepted dispatch.');
  seedMilestone('EMR-2026-004', 'ambulance_started', 6, 'Ambulance Started Journey', minsAgo(34), 'Tariq Al-Mansoor', 'En route to 24th St & Mission BART Plaza.');
  seedMilestone('EMR-2026-004', 'arrived_at_patient', 7, 'Ambulance Arrived at Patient Location', minsAgo(28), 'Tariq Al-Mansoor', 'Arrived at patient pickup point.');
  seedMilestone('EMR-2026-004', 'patient_picked_up', 8, 'Patient Picked Up', minsAgo(26), 'Tariq Al-Mansoor', 'Patient loaded; high-flow O2 initiated.');
  seedMilestone('EMR-2026-004', 'patient_transporting', 9, 'Patient Transporting to Hospital', minsAgo(24), 'Tariq Al-Mansoor', 'Transporting toward Bayview General Medical Center.');
  seedMilestone('EMR-2026-004', 'arrived_at_hospital', 10, 'Ambulance Arrived at Hospital', minsAgo(2), 'Tariq Al-Mansoor', 'Arrived at Bayview General ER Bay 2; clinical handoff underway.');

  // EMR-2026-005, 006, 010 (Submitted & Confirmed intake)
  seedMilestone('EMR-2026-005', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(3), 'Dispatch Intake', 'Critical cardiac request logged for Samuel Okafor.');
  seedMilestone('EMR-2026-005', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(3), 'Triage Verification', 'Fillmore & Geary St location confirmed.');

  seedMilestone('EMR-2026-006', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(6), 'Dispatch Intake', 'Accident request logged for Claire Moreau.');
  seedMilestone('EMR-2026-006', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(6), 'Triage Verification', 'Marina Green Walkway location confirmed.');

  seedMilestone('EMR-2026-010', 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(1), 'Dispatch Intake', 'High trauma request logged for Beatrice Holloway.');
  seedMilestone('EMR-2026-010', 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(1), 'Triage Verification', 'Van Ness & Geary Blvd location confirmed.');

  // EMR-2026-007, 008, 009 (Completed earlier shift)
  for (const c of [
    { id: 'EMR-2026-007', start: 115, end: 78, hosp: 'Pacific Neuro & Stroke Institute' },
    { id: 'EMR-2026-008', start: 160, end: 124, hosp: 'St. Jude Trauma & Heart Center' },
    { id: 'EMR-2026-009', start: 210, end: 172, hosp: 'Bayview General Medical Center' },
  ]) {
    seedMilestone(c.id, 'request_submitted', 1, 'Emergency Request Submitted', minsAgo(c.start), 'Dispatch Intake', 'Request submitted.');
    seedMilestone(c.id, 'request_confirmed', 2, 'Emergency Request Confirmed', minsAgo(c.start - 1), 'Dispatch Intake', 'Request confirmed.');
    seedMilestone(c.id, 'hospital_identified', 3, 'Suitable Hospital Identified', minsAgo(c.start - 4), c.hosp, `${c.hosp} confirmed.`);
    seedMilestone(c.id, 'ambulance_assigned', 4, 'Ambulance Assigned', minsAgo(c.start - 5), 'Smart Allocator', 'Ambulance assigned.');
    seedMilestone(c.id, 'driver_accepted', 5, 'Driver Accepted Assignment', minsAgo(c.start - 6), 'Assigned Crew', 'Driver accepted assignment.');
    seedMilestone(c.id, 'ambulance_started', 6, 'Ambulance Started Journey', minsAgo(c.start - 8), 'Assigned Crew', 'En route to patient.');
    seedMilestone(c.id, 'arrived_at_patient', 7, 'Ambulance Arrived at Patient Location', minsAgo(c.start - 12), 'Assigned Crew', 'Arrived at patient location.');
    seedMilestone(c.id, 'patient_picked_up', 8, 'Patient Picked Up', minsAgo(c.start - 14), 'Assigned Crew', 'Patient picked up.');
    seedMilestone(c.id, 'patient_transporting', 9, 'Patient Transporting to Hospital', minsAgo(c.start - 16), 'Assigned Crew', `Transporting to ${c.hosp}.`);
    seedMilestone(c.id, 'arrived_at_hospital', 10, 'Ambulance Arrived at Hospital', minsAgo(c.end + 4), 'Assigned Crew', `Arrived at ${c.hosp}.`);
    seedMilestone(c.id, 'journey_completed', 11, 'Emergency Journey Completed', minsAgo(c.end), c.hosp, 'Patient care handoff completed.');
  }

  // Seed deduplicated role-scoped in-app notifications matching initial events
  const seedNotif = (
    eventKey: string,
    requestId: string,
    eventName: string,
    message: string,
    severity: TrackingNotification['severity'],
    role: TrackingNotificationRole,
    createdAt: string,
    read: boolean
  ) => {
    db.prepare(`
      INSERT OR IGNORE INTO tracking_notifications (
        id, event_key, request_id, event_name, message, severity, recipient_role, channel_label, read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'In-App Notification (External SMS/Push Not Connected)', ?, ?)
    `).run(
      `TNF-${eventKey}`,
      eventKey,
      requestId,
      eventName,
      message,
      severity,
      role,
      read ? 1 : 0,
      createdAt
    );
  };

  seedNotif('EMR-2026-001:request_received:Requester', 'EMR-2026-001', 'Emergency Request Received', 'Cardiac Emergency request EMR-2026-001 received at Market & 7th St Intersection.', 'info', 'Requester', minsAgo(14), true);
  seedNotif('EMR-2026-001:ambulance_assigned:Requester', 'EMR-2026-001', 'Ambulance Assigned', 'Unit 101 (AMB-101) assigned to EMR-2026-001.', 'info', 'Requester', minsAgo(11), true);
  seedNotif('EMR-2026-001:driver_accepted:Requester', 'EMR-2026-001', 'Driver Accepted Assignment', 'Driver Marcus Vance accepted dispatch for EMR-2026-001.', 'success', 'Requester', minsAgo(10), true);
  seedNotif('EMR-2026-001:ambulance_started:Requester', 'EMR-2026-001', 'Ambulance Started', 'AMB-101 is en route to Market & 7th St Intersection.', 'info', 'Requester', minsAgo(9), false);
  seedNotif('EMR-2026-001:ambulance_started:Coordinator', 'EMR-2026-001', 'Ambulance Started', 'AMB-101 started pickup corridor for EMR-2026-001 (Arthur Pendelton).', 'info', 'Coordinator', minsAgo(9), false);
  seedNotif('EMR-2026-001:driver_accepted:Driver', 'EMR-2026-001', 'Driver Accepted Assignment', 'Active assignment EMR-2026-001 confirmed; proceed to Market & 7th St Intersection.', 'info', 'Driver', minsAgo(10), true);

  seedNotif('EMR-2026-002:patient_picked_up:Requester', 'EMR-2026-002', 'Patient Pickup Confirmed', 'Patient Lina Takahashi picked up by AMB-102.', 'success', 'Requester', minsAgo(11), true);
  seedNotif('EMR-2026-002:patient_transporting:Requester', 'EMR-2026-002', 'Patient Transporting to Hospital', 'AMB-102 is transporting Lina Takahashi to Pacific Neuro & Stroke Institute.', 'info', 'Requester', minsAgo(9), false);
  seedNotif('EMR-2026-002:patient_transporting:Coordinator', 'EMR-2026-002', 'Patient Transporting to Hospital', 'AMB-102 transporting EMR-2026-002 to Pacific Neuro & Stroke Institute.', 'info', 'Coordinator', minsAgo(9), false);
  seedNotif('EMR-2026-002:patient_transporting:Driver', 'EMR-2026-002', 'Patient Transporting to Hospital', 'Destination confirmed: Pacific Neuro & Stroke Institute (Neuro ICU Bay 3).', 'success', 'Driver', minsAgo(9), true);

  seedNotif('EMR-2026-003:ambulance_assigned:Driver', 'EMR-2026-003', 'Ambulance Assigned', 'Pending acceptance: AMB-106 assigned to EMR-2026-003 at US-101 Cesar Chavez Ramp.', 'warning', 'Driver', minsAgo(15), false);
  seedNotif('EMR-2026-003:ambulance_assigned:Coordinator', 'EMR-2026-003', 'Ambulance Assigned', 'AMB-106 assigned to EMR-2026-003; awaiting driver acceptance & hospital confirmation.', 'warning', 'Coordinator', minsAgo(15), false);

  seedNotif('EMR-2026-004:hospital_arrived:Requester', 'EMR-2026-004', 'Hospital Arrived', 'AMB-108 arrived at Bayview General Medical Center with Eleanor Vance.', 'success', 'Requester', minsAgo(2), false);
  seedNotif('EMR-2026-004:hospital_arrived:Coordinator', 'EMR-2026-004', 'Hospital Arrived', 'AMB-108 arrived at Bayview General ER Bay 2 for EMR-2026-004.', 'success', 'Coordinator', minsAgo(2), false);

  seedNotif('EMR-2026-010:request_received:Coordinator', 'EMR-2026-010', 'Emergency Request Received', 'New High trauma request EMR-2026-010 awaiting ambulance & hospital assignment.', 'critical', 'Coordinator', minsAgo(1), false);
  seedNotif('EMR-2026-010:request_received:Requester', 'EMR-2026-010', 'Emergency Request Received', 'Emergency request EMR-2026-010 received; coordinator reviewing nearby units.', 'info', 'Requester', minsAgo(1), false);
}

export function getAllHospitals(): Hospital[] {
  const rows = db.prepare('SELECT * FROM hospitals ORDER BY id ASC').all() as Record<string, unknown>[];
  return rows.map((row) => {
    const facilities = safeJsonParse<string[]>(row.facilities, []);
    const totalIcuBeds = Number(row.total_icu_beds);
    let capabilityFlags: HospitalCapabilityFlags | undefined;
    if (row.capability_flags) {
      try {
        capabilityFlags = JSON.parse(String(row.capability_flags)) as HospitalCapabilityFlags;
      } catch {
        capabilityFlags = undefined;
      }
    }
    let specialistsAvailable: MedicalSpecialty[] | undefined;
    if (row.specialists_available) {
      try {
        specialistsAvailable = JSON.parse(String(row.specialists_available)) as MedicalSpecialty[];
      } catch {
        specialistsAvailable = undefined;
      }
    }
    let specialistAvailabilityStatus: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>> | undefined;
    if (row.specialist_availability_status) {
      try {
        specialistAvailabilityStatus = JSON.parse(
          String(row.specialist_availability_status)
        ) as Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
      } catch {
        specialistAvailabilityStatus = undefined;
      }
    }
    const baseHospital: Hospital = {
      id: String(row.id),
      name: String(row.name),
      address: String(row.address),
      hospitalType: row.hospital_type ? (String(row.hospital_type) as Hospital['hospitalType']) : undefined,
      contactNumber: row.contact_number ? String(row.contact_number) : undefined,
      email: row.email ? String(row.email) : undefined,
      city: row.city ? String(row.city) : undefined,
      state: row.state ? String(row.state) : undefined,
      pinCode: row.pin_code ? String(row.pin_code) : undefined,
      isDemo: row.is_demo === undefined || row.is_demo === null ? true : Number(row.is_demo) !== 0,
      lat: Number(row.lat),
      lng: Number(row.lng),
      totalGeneralBeds: Number(row.total_general_beds),
      availableGeneralBeds: Number(row.available_general_beds),
      reservedGeneralBeds: Number(row.reserved_general_beds),
      totalIcuBeds,
      availableIcuBeds: Number(row.available_icu_beds),
      reservedIcuBeds: Number(row.reserved_icu_beds),
      facilities,
      receivingCapability: row.receiving_capability as Hospital['receivingCapability'],
      acceptanceStatus: row.acceptance_status as Hospital['acceptanceStatus'],
      lastUpdated: String(row.last_updated),
      capabilityFlags,
      specialistsAvailable,
      specialistAvailabilityStatus,
    };
    const resolvedFlags = capabilityFlags ?? deriveHospitalCapabilityFlags(baseHospital);
    const resolvedSpecs = specialistsAvailable ?? deriveHospitalSpecialists({ ...baseHospital, capabilityFlags: resolvedFlags });
    const resolvedStatus: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>> =
      specialistAvailabilityStatus ??
      Object.fromEntries(resolvedSpecs.map((s) => [s, baseHospital.acceptanceStatus === 'Diverting' ? 'Unavailable' : 'Available']));
    return {
      ...baseHospital,
      capabilityFlags: resolvedFlags,
      specialistsAvailable: resolvedSpecs,
      specialistAvailabilityStatus: resolvedStatus,
    };
  });
}

export function getAllHospitalBedHistory(): HospitalBedHistoryEntry[] {
  const rows = db
    .prepare('SELECT * FROM hospital_bed_history ORDER BY updated_at DESC LIMIT 60')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    hospitalId: String(row.hospital_id),
    hospitalName: String(row.hospital_name),
    prevAvailableGeneral: Number(row.prev_available_general),
    prevTotalGeneral: Number(row.prev_total_general),
    prevAvailableIcu: Number(row.prev_available_icu),
    prevTotalIcu: Number(row.prev_total_icu),
    prevAcceptanceStatus: row.prev_acceptance_status as Hospital['acceptanceStatus'],
    newAvailableGeneral: Number(row.new_available_general),
    newTotalGeneral: Number(row.new_total_general),
    newAvailableIcu: Number(row.new_available_icu),
    newTotalIcu: Number(row.new_total_icu),
    newAcceptanceStatus: row.new_acceptance_status as Hospital['acceptanceStatus'],
    staffIdentifier: String(row.staff_identifier),
    updatedAt: String(row.updated_at),
  }));
}

export function addHospitalBedHistory(
  entry: Omit<HospitalBedHistoryEntry, 'id'>
): HospitalBedHistoryEntry {
  const id = `HBH-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  db.prepare(`
    INSERT INTO hospital_bed_history (
      id, hospital_id, hospital_name,
      prev_available_general, prev_total_general, prev_available_icu, prev_total_icu, prev_acceptance_status,
      new_available_general, new_total_general, new_available_icu, new_total_icu, new_acceptance_status,
      staff_identifier, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.hospitalId,
    entry.hospitalName,
    entry.prevAvailableGeneral,
    entry.prevTotalGeneral,
    entry.prevAvailableIcu,
    entry.prevTotalIcu,
    entry.prevAcceptanceStatus,
    entry.newAvailableGeneral,
    entry.newTotalGeneral,
    entry.newAvailableIcu,
    entry.newTotalIcu,
    entry.newAcceptanceStatus,
    entry.staffIdentifier,
    entry.updatedAt
  );
  return { id, ...entry };
}

export function getAllAmbulances(): Ambulance[] {
  const rows = db.prepare('SELECT * FROM ambulances ORDER BY id ASC').all() as Record<string, unknown>[];
  return rows.map((row) => {
    let equipment: AmbulanceEquipmentOption[] = [];
    if (row.equipment) {
      try {
        equipment = JSON.parse(String(row.equipment)) as AmbulanceEquipmentOption[];
      } catch {
        equipment = [];
      }
    }
    let crewQualifications: string[] = [];
    if (row.crew_qualifications) {
      try {
        crewQualifications = JSON.parse(String(row.crew_qualifications)) as string[];
      } catch {
        crewQualifications = [];
      }
    }
    return {
      id: String(row.id),
      callsign: String(row.callsign),
      vehicleRegistrationNumber: row.vehicle_registration_number
        ? String(row.vehicle_registration_number)
        : undefined,
      vehicleModel: row.vehicle_model ? String(row.vehicle_model) : undefined,
      operatingProvider: row.operating_provider ? String(row.operating_provider) : undefined,
      contactNumber: row.contact_number ? String(row.contact_number) : undefined,
      driverId: row.driver_id ? String(row.driver_id) : undefined,
      driverName: String(row.driver_name),
      driverContactNumber: row.driver_contact_number
        ? String(row.driver_contact_number)
        : undefined,
      driverLicenseNumber: row.driver_license_number
        ? String(row.driver_license_number)
        : undefined,
      type: row.type as Ambulance['type'],
      status: row.status as Ambulance['status'],
      lat: Number(row.lat),
      lng: Number(row.lng),
      locationLabel: String(row.location_label),
      baseLocation: row.base_location ? String(row.base_location) : undefined,
      equipment,
      crewQualifications,
      cardiacMonitoring: Boolean(row.cardiac_monitoring),
      respiratorySupport: Boolean(row.respiratory_support),
      neonatalIncubator: Boolean(row.neonatal_incubator),
      assignedRequestId: row.assigned_request_id ? String(row.assigned_request_id) : null,
      speedKmh: Number(row.speed_kmh),
      lastUpdated: row.last_updated ? String(row.last_updated) : undefined,
      isDemo: row.is_demo === undefined || row.is_demo === null ? true : Number(row.is_demo) !== 0,
    };
  });
}

export function getAllRequests(): EmergencyRequest[] {
  const rows = db.prepare('SELECT * FROM emergency_requests ORDER BY created_at DESC').all() as Record<string, unknown>[];
  return rows.map((row) => {
    const emergencyType = row.emergency_type as EmergencyRequest['emergencyType'];
    const severity = row.severity as EmergencyRequest['severity'];
    const fallbackSpec = getSpecialtyMappingForEmergency(emergencyType, severity).specialist;
    return {
      id: String(row.id),
      patientName: String(row.patient_name),
      contactNumber: String(row.contact_number),
      emergencyType,
      severity,
      requiredBedType: row.required_bed_type as EmergencyRequest['requiredBedType'],
      requiredFacilities: safeJsonParse<string[]>(row.required_facilities, []),
      requiredSpecialty: row.required_specialty
        ? (String(row.required_specialty) as MedicalSpecialty)
        : fallbackSpec,
      coordinatorApprovalStatus: row.coordinator_approval_status
        ? (String(row.coordinator_approval_status) as EmergencyRequest['coordinatorApprovalStatus'])
        : Number(row.stage) >= 2
          ? 'Verified'
          : 'Pending Coordinator Review',
      coordinatorVerifiedBy: row.coordinator_verified_by ? String(row.coordinator_verified_by) : null,
      coordinatorVerifiedAt: row.coordinator_verified_at ? String(row.coordinator_verified_at) : null,
      locationLabel: String(row.location_label),
      lat: Number(row.lat),
      lng: Number(row.lng),
      locationSource: row.location_source as EmergencyRequest['locationSource'],
      notes: String(row.notes),
      stage: Number(row.stage),
      assignedAmbulanceId: row.assigned_ambulance_id ? String(row.assigned_ambulance_id) : null,
      selectedHospitalId: row.selected_hospital_id ? String(row.selected_hospital_id) : null,
      hospitalAcceptanceConfirmed: Boolean(row.hospital_acceptance_confirmed),
      etaMinutes: row.eta_minutes !== null && row.eta_minutes !== undefined ? Number(row.eta_minutes) : null,
      distanceKm: row.distance_km !== null && row.distance_km !== undefined ? Number(row.distance_km) : null,
      delayedAlert: Boolean(row.delayed_alert),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      timeline: safeJsonParse(row.timeline, []),
    };
  });
}

export function getAllNotifications(): AppNotification[] {
  const rows = db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 40').all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    requestId: row.request_id ? String(row.request_id) : null,
    hospitalId: row.hospital_id ? String(row.hospital_id) : null,
    severity: row.severity as AppNotification['severity'],
    title: String(row.title),
    message: String(row.message),
    createdAt: String(row.created_at),
    read: Boolean(row.read),
  }));
}

export function addNotification(
  payload: Omit<AppNotification, 'id' | 'createdAt' | 'read'>
): AppNotification {
  const id = `NTF-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (id, request_id, hospital_id, severity, title, message, created_at, read)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `).run(id, payload.requestId, payload.hospitalId, payload.severity, payload.title, payload.message, createdAt);
  return { ...payload, id, createdAt, read: false };
}

function mapAcceptanceRow(row: Record<string, unknown>): HospitalAcceptanceRequest {
  let facilities: RequiredFacilityOption[] = [];
  try {
    facilities = JSON.parse(String(row.required_facilities)) as RequiredFacilityOption[];
  } catch {
    facilities = [];
  }
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    hospitalId: String(row.hospital_id),
    hospitalName: String(row.hospital_name),
    patientName: String(row.patient_name),
    emergencyType: String(row.emergency_type),
    severity: row.severity as SeverityLevel,
    requiredBedType: row.required_bed_type as RequiredBedOption,
    requiredFacilities: facilities,
    status: row.status as HospitalAcceptanceWorkflowStatus,
    requestedAt: String(row.requested_at),
    respondedAt: row.responded_at ? String(row.responded_at) : null,
    respondedBy: row.responded_by ? String(row.responded_by) : null,
    responseNote: row.response_note ? String(row.response_note) : null,
    isDemoWorkflow: Number(row.is_demo_workflow) !== 0,
  };
}

export function getAllHospitalAcceptanceRequests(): HospitalAcceptanceRequest[] {
  const rows = db
    .prepare('SELECT * FROM hospital_acceptance_requests ORDER BY requested_at DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map(mapAcceptanceRow);
}

export function createOrUpdateAcceptanceRequest(payload: {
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
}): HospitalAcceptanceRequest {
  const existing = db
    .prepare(
      'SELECT * FROM hospital_acceptance_requests WHERE request_id = ? AND hospital_id = ? LIMIT 1'
    )
    .get(payload.requestId, payload.hospitalId) as Record<string, unknown> | undefined;

  if (existing) {
    db.prepare(`
      UPDATE hospital_acceptance_requests
      SET hospital_name = ?, patient_name = ?, emergency_type = ?, severity = ?,
          required_bed_type = ?, required_facilities = ?, status = ?,
          requested_at = ?, responded_at = NULL, responded_by = NULL, response_note = NULL,
          is_demo_workflow = 1
      WHERE id = ?
    `).run(
      payload.hospitalName,
      payload.patientName,
      payload.emergencyType,
      payload.severity,
      payload.requiredBedType,
      JSON.stringify(payload.requiredFacilities),
      payload.status,
      payload.requestedAt,
      String(existing.id)
    );
    const updated = db
      .prepare('SELECT * FROM hospital_acceptance_requests WHERE id = ?')
      .get(String(existing.id)) as Record<string, unknown>;
    return mapAcceptanceRow(updated);
  }

  const id = `ACC-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  db.prepare(`
    INSERT INTO hospital_acceptance_requests (
      id, request_id, hospital_id, hospital_name, patient_name,
      emergency_type, severity, required_bed_type, required_facilities,
      status, requested_at, responded_at, responded_by, response_note, is_demo_workflow
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 1)
  `).run(
    id,
    payload.requestId,
    payload.hospitalId,
    payload.hospitalName,
    payload.patientName,
    payload.emergencyType,
    payload.severity,
    payload.requiredBedType,
    JSON.stringify(payload.requiredFacilities),
    payload.status,
    payload.requestedAt
  );
  const created = db
    .prepare('SELECT * FROM hospital_acceptance_requests WHERE id = ?')
    .get(id) as Record<string, unknown>;
  return mapAcceptanceRow(created);
}

export function updateHospitalAcceptanceRequestStatus(
  id: string,
  status: HospitalAcceptanceWorkflowStatus,
  respondedBy: string | null,
  responseNote: string | null,
  respondedAt: string | null
): HospitalAcceptanceRequest | null {
  const existing = db
    .prepare('SELECT * FROM hospital_acceptance_requests WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) return null;

  db.prepare(`
    UPDATE hospital_acceptance_requests
    SET status = ?, responded_by = ?, response_note = ?, responded_at = ?
    WHERE id = ?
  `).run(status, respondedBy, responseNote, respondedAt, id);

  const updated = db
    .prepare('SELECT * FROM hospital_acceptance_requests WHERE id = ?')
    .get(id) as Record<string, unknown>;
  return mapAcceptanceRow(updated);
}

function mapAssignmentRow(row: Record<string, unknown>): AmbulanceAssignmentRecord {
  let stageHistory: AmbulanceAssignmentRecord['stageHistory'] = [];
  try {
    stageHistory = JSON.parse(String(row.stage_history)) as AmbulanceAssignmentRecord['stageHistory'];
  } catch {
    stageHistory = [];
  }
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    ambulanceId: String(row.ambulance_id),
    vehicleRegistrationNumber: String(row.vehicle_registration_number),
    driverId: String(row.driver_id),
    driverName: String(row.driver_name),
    driverContactNumber: String(row.driver_contact_number),
    hospitalId: row.hospital_id ? String(row.hospital_id) : null,
    hospitalName: row.hospital_name ? String(row.hospital_name) : null,
    hospitalAcceptanceStatus: String(row.hospital_acceptance_status),
    patientName: String(row.patient_name),
    pickupLocation: String(row.pickup_location),
    emergencyType: String(row.emergency_type),
    severity: row.severity as SeverityLevel,
    driverAcceptanceStatus: row.driver_acceptance_status as DriverAcceptanceStatus,
    ambulanceCurrentStatus: row.ambulance_current_status as AmbulanceStatus,
    trackingStage: Number(row.tracking_stage),
    stageHistory,
    distanceKm: row.distance_km !== null && row.distance_km !== undefined ? Number(row.distance_km) : null,
    estimatedTravelMinutes:
      row.estimated_travel_minutes !== null && row.estimated_travel_minutes !== undefined
        ? Number(row.estimated_travel_minutes)
        : null,
    routeSource: row.route_source ? String(row.route_source) : null,
    assignedAt: String(row.assigned_at),
    respondedAt: row.responded_at ? String(row.responded_at) : null,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    coordinatorApproved: Boolean(row.coordinator_approved),
    coordinatorApprovedBy: row.coordinator_approved_by ? String(row.coordinator_approved_by) : null,
    coordinatorApprovedAt: row.coordinator_approved_at ? String(row.coordinator_approved_at) : null,
    lastUpdated: String(row.last_updated),
    isDemoWorkflow: Number(row.is_demo_workflow) !== 0,
  };
}

export function getAllAmbulanceAssignments(): AmbulanceAssignmentRecord[] {
  const rows = db
    .prepare('SELECT * FROM ambulance_assignments ORDER BY assigned_at DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map(mapAssignmentRow);
}

export function getAllAmbulanceNotifications(): AmbulanceAssignmentNotification[] {
  const rows = db
    .prepare('SELECT * FROM ambulance_notifications ORDER BY created_at DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    eventKey: String(row.event_key),
    requestId: String(row.request_id),
    ambulanceId: String(row.ambulance_id),
    vehicleRegistrationNumber: String(row.vehicle_registration_number),
    driverName: String(row.driver_name),
    pickupLocation: String(row.pickup_location),
    assignedAt: String(row.assigned_at),
    emergencyType: String(row.emergency_type),
    recipientRole: row.recipient_role as AmbulanceAssignmentNotification['recipientRole'],
    channelLabel: 'In-App Dispatch Notification',
    deliveryStatus: row.delivery_status as AmbulanceAssignmentNotification['deliveryStatus'],
    message: String(row.message),
    createdAt: String(row.created_at),
  }));
}

export function addAmbulanceAssignmentNotification(
  payload: Omit<AmbulanceAssignmentNotification, 'id' | 'createdAt'>
): AmbulanceAssignmentNotification | null {
  const existing = db
    .prepare('SELECT id FROM ambulance_notifications WHERE event_key = ?')
    .get(payload.eventKey) as { id?: string } | undefined;
  if (existing?.id) return null;

  const id = `ANF-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO ambulance_notifications (
      id, assignment_id, event_key, request_id, ambulance_id, vehicle_registration_number,
      driver_name, pickup_location, assigned_at, emergency_type, recipient_role,
      channel_label, delivery_status, message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    payload.assignmentId,
    payload.eventKey,
    payload.requestId,
    payload.ambulanceId,
    payload.vehicleRegistrationNumber,
    payload.driverName,
    payload.pickupLocation,
    payload.assignedAt,
    payload.emergencyType,
    payload.recipientRole,
    payload.channelLabel,
    payload.deliveryStatus,
    payload.message,
    createdAt
  );
  return { id, ...payload, createdAt };
}

export function createAmbulanceAssignmentRecord(
  entry: Omit<AmbulanceAssignmentRecord, 'id'>
): AmbulanceAssignmentRecord {
  const id = `ASN-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  db.prepare(`
    INSERT INTO ambulance_assignments (
      id, request_id, ambulance_id, vehicle_registration_number, driver_id, driver_name, driver_contact_number,
      hospital_id, hospital_name, hospital_acceptance_status, patient_name, pickup_location, emergency_type, severity,
      driver_acceptance_status, ambulance_current_status, tracking_stage, stage_history,
      distance_km, estimated_travel_minutes, route_source, assigned_at, responded_at, rejection_reason, last_updated, is_demo_workflow
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.requestId,
    entry.ambulanceId,
    entry.vehicleRegistrationNumber,
    entry.driverId,
    entry.driverName,
    entry.driverContactNumber,
    entry.hospitalId,
    entry.hospitalName,
    entry.hospitalAcceptanceStatus,
    entry.patientName,
    entry.pickupLocation,
    entry.emergencyType,
    entry.severity,
    entry.driverAcceptanceStatus,
    entry.ambulanceCurrentStatus,
    entry.trackingStage,
    JSON.stringify(entry.stageHistory),
    entry.distanceKm,
    entry.estimatedTravelMinutes,
    entry.routeSource,
    entry.assignedAt,
    entry.respondedAt,
    entry.rejectionReason,
    entry.lastUpdated,
    entry.isDemoWorkflow ? 1 : 0
  );
  return { id, ...entry };
}

export function getAllRouteDeviationEvents(): RouteDeviationEvent[] {
  const rows = db
    .prepare('SELECT * FROM route_deviation_events ORDER BY created_at DESC LIMIT 60')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    requestId: String(row.request_id),
    ambulanceId: String(row.ambulance_id),
    distanceFromRouteKm: Number(row.distance_from_route_km),
    thresholdKm: Number(row.threshold_km),
    ambulanceLat: Number(row.ambulance_lat),
    ambulanceLng: Number(row.ambulance_lng),
    acknowledged: Boolean(row.acknowledged),
    recalculatedAt: row.recalculated_at ? String(row.recalculated_at) : null,
    createdAt: String(row.created_at),
    isDemo: Number(row.is_demo) !== 0,
  }));
}

export function recordRouteDeviationEvent(entry: {
  requestId: string;
  ambulanceId: string;
  distanceFromRouteKm: number;
  thresholdKm: number;
  ambulanceLat: number;
  ambulanceLng: number;
  isDemo: boolean;
}): RouteDeviationEvent {
  // Avoid duplicating identical unacknowledged deviation events within 60 seconds
  const recent = db
    .prepare(
      `SELECT * FROM route_deviation_events
       WHERE request_id = ? AND ambulance_id = ? AND acknowledged = 0
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(entry.requestId, entry.ambulanceId) as Record<string, unknown> | undefined;

  if (recent) {
    const ageMs = Date.now() - new Date(String(recent.created_at)).getTime();
    if (Number.isFinite(ageMs) && ageMs < 60_000) {
      return {
        id: String(recent.id),
        requestId: String(recent.request_id),
        ambulanceId: String(recent.ambulance_id),
        distanceFromRouteKm: Number(recent.distance_from_route_km),
        thresholdKm: Number(recent.threshold_km),
        ambulanceLat: Number(recent.ambulance_lat),
        ambulanceLng: Number(recent.ambulance_lng),
        acknowledged: Boolean(recent.acknowledged),
        recalculatedAt: recent.recalculated_at ? String(recent.recalculated_at) : null,
        createdAt: String(recent.created_at),
        isDemo: Number(recent.is_demo) !== 0,
      };
    }
  }

  const id = `DEV-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO route_deviation_events (
      id, request_id, ambulance_id, distance_from_route_km, threshold_km,
      ambulance_lat, ambulance_lng, acknowledged, recalculated_at, created_at, is_demo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
  `).run(
    id,
    entry.requestId,
    entry.ambulanceId,
    entry.distanceFromRouteKm,
    entry.thresholdKm,
    entry.ambulanceLat,
    entry.ambulanceLng,
    createdAt,
    entry.isDemo ? 1 : 0
  );

  emitAutomatedAlertsForRoles({
    baseEventKey: `DEVIATION:${id}`,
    requestId: entry.requestId,
    ambulanceId: entry.ambulanceId,
    category: 'Ambulance',
    priority: 'Critical',
    statusTrigger: 'DEVIATION DETECTED',
    eventType: 'Ambulance Route Deviation Detected',
    title: `Route Deviation Detected: ${entry.ambulanceId} (${entry.requestId})`,
    isSimulated: entry.isDemo,
    createdAt,
    messageByRole: {
      Coordinator: `Route deviation alert (${entry.isDemo ? 'Demo Data' : 'Live Unit'}): ${entry.ambulanceId} is ${entry.distanceFromRouteKm.toFixed(2)} km off corridor (threshold ${entry.thresholdKm} km) for ${entry.requestId}.`,
      Driver: `Route deviation detected (${entry.distanceFromRouteKm.toFixed(2)} km off route). Recalculate path in Route Optimizer.`,
    },
    metadata: {
      ambulanceId: entry.ambulanceId,
      triggerModule: 'Module 6: Smart Route Optimization',
      newStatus: 'DEVIATION DETECTED',
      targetModule: 'routing',
    },
  });

  return {
    id,
    ...entry,
    acknowledged: false,
    recalculatedAt: null,
    createdAt,
  };
}

export function acknowledgeRouteDeviationEvent(requestId: string): void {
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE route_deviation_events
    SET acknowledged = 1, recalculated_at = COALESCE(recalculated_at, ?)
    WHERE request_id = ? AND acknowledged = 0
  `).run(nowIso, requestId);
}

export function getAllTrackingMilestones(): JourneyMilestoneRecord[] {
  const rows = db
    .prepare('SELECT * FROM tracking_milestones ORDER BY step_number ASC, timestamp ASC')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    requestId: String(row.request_id),
    milestoneKey: row.milestone_key as JourneyMilestoneKey,
    stepNumber: Number(row.step_number),
    title: String(row.title),
    timestamp: String(row.timestamp),
    actor: String(row.actor),
    details: String(row.details),
    isSimulated: Number(row.is_simulated) !== 0,
  }));
}

export function getTrackingMilestonesForRequest(requestId: string): JourneyMilestoneRecord[] {
  const rows = db
    .prepare(
      'SELECT * FROM tracking_milestones WHERE request_id = ? ORDER BY step_number ASC, timestamp ASC'
    )
    .all(requestId) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    requestId: String(row.request_id),
    milestoneKey: row.milestone_key as JourneyMilestoneKey,
    stepNumber: Number(row.step_number),
    title: String(row.title),
    timestamp: String(row.timestamp),
    actor: String(row.actor),
    details: String(row.details),
    isSimulated: Number(row.is_simulated) !== 0,
  }));
}

export function recordTrackingMilestone(entry: {
  requestId: string;
  milestoneKey: JourneyMilestoneKey;
  stepNumber: number;
  title: string;
  actor: string;
  details: string;
  timestamp?: string;
  isSimulated?: boolean;
}): JourneyMilestoneRecord {
  const existing = db
    .prepare(
      'SELECT * FROM tracking_milestones WHERE request_id = ? AND milestone_key = ? LIMIT 1'
    )
    .get(entry.requestId, entry.milestoneKey) as Record<string, unknown> | undefined;

  if (existing) {
    return {
      id: String(existing.id),
      requestId: String(existing.request_id),
      milestoneKey: existing.milestone_key as JourneyMilestoneKey,
      stepNumber: Number(existing.step_number),
      title: String(existing.title),
      timestamp: String(existing.timestamp),
      actor: String(existing.actor),
      details: String(existing.details),
      isSimulated: Number(existing.is_simulated) !== 0,
    };
  }

  const id = `MS-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const ts = entry.timestamp ?? new Date().toISOString();
  const isSim = entry.isSimulated !== false;
  db.prepare(`
    INSERT INTO tracking_milestones (
      id, request_id, milestone_key, step_number, title, timestamp, actor, details, is_simulated
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.requestId,
    entry.milestoneKey,
    entry.stepNumber,
    entry.title,
    ts,
    entry.actor,
    entry.details,
    isSim ? 1 : 0
  );

  return {
    id,
    requestId: entry.requestId,
    milestoneKey: entry.milestoneKey,
    stepNumber: entry.stepNumber,
    title: entry.title,
    timestamp: ts,
    actor: entry.actor,
    details: entry.details,
    isSimulated: isSim,
  };
}

export function clearTrackingMilestonesFromStep(requestId: string, fromStep: number): void {
  db.prepare('DELETE FROM tracking_milestones WHERE request_id = ? AND step_number >= ?').run(
    requestId,
    fromStep
  );
}

export function getAllTrackingNotifications(): TrackingNotification[] {
  const rows = db
    .prepare('SELECT * FROM tracking_notifications ORDER BY created_at DESC LIMIT 160')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    eventKey: String(row.event_key),
    requestId: String(row.request_id),
    eventName: String(row.event_name),
    message: String(row.message),
    severity: row.severity as TrackingNotification['severity'],
    recipientRole: row.recipient_role as TrackingNotificationRole,
    channelLabel: 'In-App Notification (External SMS/Push Not Connected)',
    read: Boolean(row.read),
    createdAt: String(row.created_at),
  }));
}

export function addTrackingNotification(payload: {
  eventKey: string;
  requestId: string;
  eventName: string;
  message: string;
  severity: TrackingNotification['severity'];
  recipientRole: TrackingNotificationRole;
}): TrackingNotification | null {
  const existing = db
    .prepare('SELECT id FROM tracking_notifications WHERE event_key = ? LIMIT 1')
    .get(payload.eventKey) as { id?: string } | undefined;
  if (existing?.id) return null;

  const id = `TNF-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO tracking_notifications (
      id, event_key, request_id, event_name, message, severity, recipient_role, channel_label, read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'In-App Notification (External SMS/Push Not Connected)', 0, ?)
  `).run(
    id,
    payload.eventKey,
    payload.requestId,
    payload.eventName,
    payload.message,
    payload.severity,
    payload.recipientRole,
    createdAt
  );

  return {
    id,
    eventKey: payload.eventKey,
    requestId: payload.requestId,
    eventName: payload.eventName,
    message: payload.message,
    severity: payload.severity,
    recipientRole: payload.recipientRole,
    channelLabel: 'In-App Notification (External SMS/Push Not Connected)',
    read: false,
    createdAt,
  };
}

export function emitJourneyTrackingNotifications(params: {
  requestId: string;
  eventCode: string;
  eventName: string;
  messageByRole: Partial<Record<TrackingNotificationRole, string>>;
  severity: TrackingNotification['severity'];
  uniqueSuffix?: string;
}): void {
  const roles: TrackingNotificationRole[] = ['Requester', 'Coordinator', 'Driver'];
  for (const role of roles) {
    const msg = params.messageByRole[role];
    if (!msg) continue;
    const key = `${params.requestId}:${params.eventCode}${params.uniqueSuffix ? `:${params.uniqueSuffix}` : ''}:${role}`;
    addTrackingNotification({
      eventKey: key,
      requestId: params.requestId,
      eventName: params.eventName,
      message: msg,
      severity: params.severity,
      recipientRole: role,
    });
  }
}

export function markTrackingNotificationRead(id: string): boolean {
  const res = db.prepare('UPDATE tracking_notifications SET read = 1 WHERE id = ?').run(id);
  return res.changes > 0;
}

export function markAllTrackingNotificationsRead(
  role?: TrackingNotificationRole,
  requestId?: string
): void {
  if (role && requestId) {
    db.prepare(
      'UPDATE tracking_notifications SET read = 1 WHERE recipient_role = ? AND request_id = ?'
    ).run(role, requestId);
  } else if (role) {
    db.prepare('UPDATE tracking_notifications SET read = 1 WHERE recipient_role = ?').run(role);
  } else if (requestId) {
    db.prepare('UPDATE tracking_notifications SET read = 1 WHERE request_id = ?').run(requestId);
  } else {
    db.prepare('UPDATE tracking_notifications SET read = 1').run();
  }
}

const ALL_ALERT_ROLES: AlertRecipientRole[] = [
  'Coordinator',
  'Driver',
  'Hospital Staff',
  'Patient / Requester',
];

export function seedDefaultNotificationPreferences(): void {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO notification_preferences (
      role, in_app_enabled, browser_notifications_enabled,
      emergency_alerts, ambulance_assignment_alerts, hospital_response_alerts,
      patient_pickup_alerts, ambulance_arrival_alerts, general_status_updates, updated_at
    ) VALUES (?, 1, 0, 1, 1, 1, 1, 1, 1, ?)
  `);
  for (const role of ALL_ALERT_ROLES) {
    stmt.run(role, nowIso);
  }
}

export function getAllNotificationPreferences(): NotificationPreferenceSettings[] {
  const rows = db
    .prepare('SELECT * FROM notification_preferences ORDER BY role ASC')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    role: row.role as AlertRecipientRole,
    inAppEnabled: Number(row.in_app_enabled) !== 0,
    browserNotificationsEnabled: Number(row.browser_notifications_enabled) !== 0,
    emergencyAlerts: Number(row.emergency_alerts) !== 0,
    ambulanceAssignmentAlerts: Number(row.ambulance_assignment_alerts) !== 0,
    hospitalResponseAlerts: Number(row.hospital_response_alerts) !== 0,
    patientPickupAlerts: Number(row.patient_pickup_alerts) !== 0,
    ambulanceArrivalAlerts: Number(row.ambulance_arrival_alerts) !== 0,
    generalStatusUpdates: Number(row.general_status_updates) !== 0,
    updatedAt: String(row.updated_at),
  }));
}

export function getNotificationPreferencesForRole(
  role: AlertRecipientRole
): NotificationPreferenceSettings {
  const existing = getAllNotificationPreferences().find((p) => p.role === role);
  if (existing) return existing;
  seedDefaultNotificationPreferences();
  return (
    getAllNotificationPreferences().find((p) => p.role === role) ?? {
      role,
      inAppEnabled: true,
      browserNotificationsEnabled: false,
      emergencyAlerts: true,
      ambulanceAssignmentAlerts: true,
      hospitalResponseAlerts: true,
      patientPickupAlerts: true,
      ambulanceArrivalAlerts: true,
      generalStatusUpdates: true,
      updatedAt: new Date().toISOString(),
    }
  );
}

export function updateNotificationPreferencesForRole(
  role: AlertRecipientRole,
  patch: Partial<Omit<NotificationPreferenceSettings, 'role' | 'updatedAt'>>
): NotificationPreferenceSettings {
  const current = getNotificationPreferencesForRole(role);
  const nowIso = new Date().toISOString();
  const next: NotificationPreferenceSettings = {
    role,
    inAppEnabled: patch.inAppEnabled ?? current.inAppEnabled,
    browserNotificationsEnabled:
      patch.browserNotificationsEnabled ?? current.browserNotificationsEnabled,
    emergencyAlerts: patch.emergencyAlerts ?? current.emergencyAlerts,
    ambulanceAssignmentAlerts:
      patch.ambulanceAssignmentAlerts ?? current.ambulanceAssignmentAlerts,
    hospitalResponseAlerts: patch.hospitalResponseAlerts ?? current.hospitalResponseAlerts,
    patientPickupAlerts: patch.patientPickupAlerts ?? current.patientPickupAlerts,
    ambulanceArrivalAlerts: patch.ambulanceArrivalAlerts ?? current.ambulanceArrivalAlerts,
    generalStatusUpdates: patch.generalStatusUpdates ?? current.generalStatusUpdates,
    updatedAt: nowIso,
  };

  db.prepare(`
    INSERT INTO notification_preferences (
      role, in_app_enabled, browser_notifications_enabled,
      emergency_alerts, ambulance_assignment_alerts, hospital_response_alerts,
      patient_pickup_alerts, ambulance_arrival_alerts, general_status_updates, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(role) DO UPDATE SET
      in_app_enabled = excluded.in_app_enabled,
      browser_notifications_enabled = excluded.browser_notifications_enabled,
      emergency_alerts = excluded.emergency_alerts,
      ambulance_assignment_alerts = excluded.ambulance_assignment_alerts,
      hospital_response_alerts = excluded.hospital_response_alerts,
      patient_pickup_alerts = excluded.patient_pickup_alerts,
      ambulance_arrival_alerts = excluded.ambulance_arrival_alerts,
      general_status_updates = excluded.general_status_updates,
      updated_at = excluded.updated_at
  `).run(
    next.role,
    next.inAppEnabled ? 1 : 0,
    next.browserNotificationsEnabled ? 1 : 0,
    next.emergencyAlerts ? 1 : 0,
    next.ambulanceAssignmentAlerts ? 1 : 0,
    next.hospitalResponseAlerts ? 1 : 0,
    next.patientPickupAlerts ? 1 : 0,
    next.ambulanceArrivalAlerts ? 1 : 0,
    next.generalStatusUpdates ? 1 : 0,
    next.updatedAt
  );

  return next;
}

function isPreferenceEnabledForEvent(
  prefs: NotificationPreferenceSettings,
  priority: AlertPriority,
  category: AlertCategory,
  trigger: AlertStatusTrigger
): boolean {
  if (!prefs.inAppEnabled) return priority === 'Critical';
  if (priority === 'Critical') return true;
  if (trigger === 'PATIENT PICKED UP') return prefs.patientPickupAlerts;
  if (trigger === 'AT PATIENT LOCATION' || trigger === 'AT HOSPITAL') {
    return prefs.ambulanceArrivalAlerts;
  }
  if (category === 'Emergency') return prefs.emergencyAlerts;
  if (category === 'Ambulance') return prefs.ambulanceAssignmentAlerts;
  if (category === 'Hospital') return prefs.hospitalResponseAlerts;
  return prefs.generalStatusUpdates;
}

export function getAllAutomatedAlerts(): AutomatedAlertRecord[] {
  const rows = db
    .prepare('SELECT * FROM automated_alerts ORDER BY created_at DESC LIMIT 300')
    .all() as Record<string, unknown>[];
  return rows.map((row) => {
    let metadata: AutomatedAlertMetadata = {};
    try {
      metadata = JSON.parse(String(row.metadata)) as AutomatedAlertMetadata;
    } catch {
      metadata = {};
    }
    return {
      id: String(row.id),
      eventKey: String(row.event_key),
      requestId: row.request_id ? String(row.request_id) : null,
      hospitalId: row.hospital_id ? String(row.hospital_id) : null,
      ambulanceId: row.ambulance_id ? String(row.ambulance_id) : null,
      category: row.category as AlertCategory,
      priority: row.priority as AlertPriority,
      statusTrigger: row.status_trigger as AlertStatusTrigger,
      eventType: String(row.event_type),
      title: String(row.title),
      message: String(row.message),
      recipientRole: row.recipient_role as AlertRecipientRole,
      channelLabel: 'In-App Notification Center',
      deliveryStatus: row.delivery_status as AlertDeliveryStatus,
      read: Number(row.read) !== 0,
      readAt: row.read_at ? String(row.read_at) : null,
      acknowledged: Number(row.acknowledged) !== 0,
      acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
      acknowledgedBy: row.acknowledged_by ? String(row.acknowledged_by) : null,
      isSimulated: Number(row.is_simulated) !== 0,
      metadata,
      createdAt: String(row.created_at),
    };
  });
}

export function addAutomatedAlert(payload: {
  eventKey: string;
  requestId?: string | null;
  hospitalId?: string | null;
  ambulanceId?: string | null;
  category: AlertCategory;
  priority: AlertPriority;
  statusTrigger: AlertStatusTrigger;
  eventType: string;
  title: string;
  message: string;
  recipientRole: AlertRecipientRole;
  isSimulated?: boolean;
  metadata?: AutomatedAlertMetadata;
  createdAt?: string;
  read?: boolean;
  acknowledged?: boolean;
}): AutomatedAlertRecord | null {
  const existing = db
    .prepare('SELECT id FROM automated_alerts WHERE event_key = ? LIMIT 1')
    .get(payload.eventKey) as { id?: string } | undefined;
  if (existing?.id) return null;

  const prefs = getNotificationPreferencesForRole(payload.recipientRole);
  const delivered = isPreferenceEnabledForEvent(
    prefs,
    payload.priority,
    payload.category,
    payload.statusTrigger
  );

  const isRead = payload.read === true;
  const deliveryStatus: AlertDeliveryStatus = isRead
    ? 'Read'
    : delivered
      ? 'Sent to In-App Notification Center'
      : 'Pending';

  const id = `ALT-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const createdAt = payload.createdAt ?? new Date().toISOString();
  const readAt = isRead ? createdAt : null;
  const ack = payload.acknowledged === true;
  const ackAt = ack ? createdAt : null;
  const ackBy = ack ? 'Demo Baseline' : null;
  const isSimulated = payload.isSimulated !== false;

  db.prepare(`
    INSERT INTO automated_alerts (
      id, event_key, request_id, hospital_id, ambulance_id,
      category, priority, status_trigger, event_type, title, message,
      recipient_role, channel_label, delivery_status,
      read, read_at, acknowledged, acknowledged_at, acknowledged_by,
      is_simulated, metadata, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'In-App Notification Center', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    payload.eventKey,
    payload.requestId ?? null,
    payload.hospitalId ?? null,
    payload.ambulanceId ?? null,
    payload.category,
    payload.priority,
    payload.statusTrigger,
    payload.eventType,
    payload.title,
    payload.message,
    payload.recipientRole,
    deliveryStatus,
    isRead ? 1 : 0,
    readAt,
    ack ? 1 : 0,
    ackAt,
    ackBy,
    isSimulated ? 1 : 0,
    JSON.stringify(payload.metadata ?? {}),
    createdAt
  );

  return {
    id,
    eventKey: payload.eventKey,
    requestId: payload.requestId ?? null,
    hospitalId: payload.hospitalId ?? null,
    ambulanceId: payload.ambulanceId ?? null,
    category: payload.category,
    priority: payload.priority,
    statusTrigger: payload.statusTrigger,
    eventType: payload.eventType,
    title: payload.title,
    message: payload.message,
    recipientRole: payload.recipientRole,
    channelLabel: 'In-App Notification Center',
    deliveryStatus,
    read: isRead,
    readAt,
    acknowledged: ack,
    acknowledgedAt: ackAt,
    acknowledgedBy: ackBy,
    isSimulated,
    metadata: payload.metadata ?? {},
    createdAt,
  };
}

export function emitAutomatedAlertsForRoles(params: {
  baseEventKey: string;
  requestId?: string | null;
  hospitalId?: string | null;
  ambulanceId?: string | null;
  category: AlertCategory;
  priority: AlertPriority;
  statusTrigger: AlertStatusTrigger;
  eventType: string;
  title: string;
  messageByRole: Partial<Record<AlertRecipientRole, string>>;
  isSimulated?: boolean;
  metadata?: AutomatedAlertMetadata;
  createdAt?: string;
}): AutomatedAlertRecord[] {
  const created: AutomatedAlertRecord[] = [];
  for (const role of ALL_ALERT_ROLES) {
    const msg = params.messageByRole[role];
    if (!msg) continue;
    const item = addAutomatedAlert({
      eventKey: `${params.baseEventKey}:${role}`,
      requestId: params.requestId,
      hospitalId: params.hospitalId,
      ambulanceId: params.ambulanceId,
      category: params.category,
      priority: params.priority,
      statusTrigger: params.statusTrigger,
      eventType: params.eventType,
      title: params.title,
      message: msg,
      recipientRole: role,
      isSimulated: params.isSimulated,
      metadata: params.metadata,
      createdAt: params.createdAt,
    });
    if (item) created.push(item);
  }
  return created;
}

export function markAutomatedAlertRead(id: string): boolean {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE automated_alerts
       SET read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'
       WHERE id = ?`
    )
    .run(nowIso, id);
  return res.changes > 0;
}

export function markAllAutomatedAlertsRead(
  role?: AlertRecipientRole,
  requestId?: string
): void {
  const nowIso = new Date().toISOString();
  if (role && requestId) {
    db.prepare(
      `UPDATE automated_alerts
       SET read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'
       WHERE recipient_role = ? AND request_id = ?`
    ).run(nowIso, role, requestId);
  } else if (role) {
    db.prepare(
      `UPDATE automated_alerts
       SET read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'
       WHERE recipient_role = ?`
    ).run(nowIso, role);
  } else if (requestId) {
    db.prepare(
      `UPDATE automated_alerts
       SET read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'
       WHERE request_id = ?`
    ).run(nowIso, requestId);
  } else {
    db.prepare(
      `UPDATE automated_alerts
       SET read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'`
    ).run(nowIso);
  }
}

export function acknowledgeAutomatedAlert(
  id: string,
  acknowledgedBy = 'Emergency Coordinator'
): boolean {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE automated_alerts
       SET acknowledged = 1, acknowledged_at = COALESCE(acknowledged_at, ?),
           acknowledged_by = COALESCE(acknowledged_by, ?),
           read = 1, read_at = COALESCE(read_at, ?), delivery_status = 'Read'
       WHERE id = ?`
    )
    .run(nowIso, acknowledgedBy, nowIso, id);
  return res.changes > 0;
}

export function seedDemoAutomatedAlerts(): void {
  const now = Date.now();
  const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  // 1. Critical New Request (EMR-2026-005 & EMR-2026-010)
  addAutomatedAlert({
    eventKey: 'REQ-REQUESTED:EMR-2026-010:Coordinator',
    requestId: 'EMR-2026-010',
    category: 'Emergency',
    priority: 'High',
    statusTrigger: 'REQUESTED',
    eventType: 'Emergency Request Confirmation',
    title: 'Emergency Request Confirmed: EMR-2026-010 (REQUESTED)',
    message: 'Beatrice Holloway — High Accident at Van Ness & Geary Blvd submitted at REQUESTED status. Awaiting ambulance & hospital assignment.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(1),
    metadata: {
      patientName: 'Beatrice Holloway',
      emergencyType: 'Accident',
      severity: 'High',
      requestStatus: 'REQUESTED',
      locationLabel: 'Van Ness & Geary Blvd',
      triggerModule: 'Module 1: Emergency Request Management',
      newStatus: 'REQUESTED',
      targetModule: 'request',
    },
  });
  addAutomatedAlert({
    eventKey: 'REQ-REQUESTED:EMR-2026-010:Patient / Requester',
    requestId: 'EMR-2026-010',
    category: 'Patient',
    priority: 'Normal',
    statusTrigger: 'REQUESTED',
    eventType: 'Emergency Request Confirmation',
    title: 'Request Submitted: EMR-2026-010',
    message: 'Your High priority Accident request (EMR-2026-010) for Beatrice Holloway at Van Ness & Geary Blvd has been registered (Status: REQUESTED).',
    recipientRole: 'Patient / Requester',
    isSimulated: true,
    createdAt: minsAgo(1),
    metadata: {
      patientName: 'Beatrice Holloway',
      emergencyType: 'Accident',
      severity: 'High',
      requestStatus: 'REQUESTED',
      locationLabel: 'Van Ness & Geary Blvd',
      triggerModule: 'Module 1: Emergency Request Management',
      newStatus: 'REQUESTED',
      targetModule: 'tracking',
    },
  });

  addAutomatedAlert({
    eventKey: 'REQ-REQUESTED:EMR-2026-005:Coordinator',
    requestId: 'EMR-2026-005',
    category: 'Emergency',
    priority: 'Critical',
    statusTrigger: 'REQUESTED',
    eventType: 'Critical Emergency Request',
    title: 'Critical Emergency Request: EMR-2026-005',
    message: 'Samuel Okafor — Critical Cardiac Emergency at Fillmore & Geary St requires immediate ALS/Cardiac ambulance & Cath Lab assignment.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(3),
    metadata: {
      patientName: 'Samuel Okafor',
      emergencyType: 'Cardiac Emergency',
      severity: 'Critical',
      requestStatus: 'REQUESTED',
      locationLabel: 'Fillmore & Geary St',
      triggerModule: 'Module 1: Emergency Request Management',
      newStatus: 'REQUESTED',
      targetModule: 'ambulances',
    },
  });

  // 2. Ambulance Assignment & Pending Driver Response (EMR-2026-003)
  addAutomatedAlert({
    eventKey: 'ASN-CREATED:ASN-DEMO-003:Coordinator',
    requestId: 'EMR-2026-003',
    ambulanceId: 'AMB-106',
    hospitalId: 'HSP-02',
    category: 'Ambulance',
    priority: 'High',
    statusTrigger: 'ASSIGNED',
    eventType: 'Ambulance Assignment Alert',
    title: 'Ambulance Assigned: AMB-106 -> EMR-2026-003',
    message: 'Unit AMB-106 (CA-EMS-106 · MICU (Mobile ICU)), Driver Carlos Mendez (+1 (415) 555-0306), assigned to US-101 Cesar Chavez Ramp. Status: Awaiting Driver Response.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(15),
    metadata: {
      patientName: 'Devon Morales',
      emergencyType: 'Accident',
      severity: 'High',
      locationLabel: 'US-101 Cesar Chavez Ramp',
      ambulanceId: 'AMB-106',
      vehicleRegistrationNumber: 'CA-EMS-106',
      ambulanceType: 'MICU (Mobile ICU)',
      driverName: 'Carlos Mendez',
      driverContactNumber: '+1 (415) 555-0306',
      assignmentStatus: 'Awaiting Driver Response',
      triggerModule: 'Module 5: Smart Ambulance Allocation',
      newStatus: 'ASSIGNED',
      targetModule: 'ambulances',
    },
  });
  addAutomatedAlert({
    eventKey: 'ASN-CREATED:ASN-DEMO-003:Driver',
    requestId: 'EMR-2026-003',
    ambulanceId: 'AMB-106',
    hospitalId: 'HSP-02',
    category: 'Ambulance',
    priority: 'High',
    statusTrigger: 'ASSIGNED',
    eventType: 'New Ambulance Assignment',
    title: 'New Dispatch Assignment: EMR-2026-003',
    message: 'Carlos Mendez (AMB-106 · CA-EMS-106): High Accident pickup at US-101 Cesar Chavez Ramp. Destination candidate: Bayview General Medical Center (Acceptance Pending).',
    recipientRole: 'Driver',
    isSimulated: true,
    createdAt: minsAgo(15),
    metadata: {
      patientName: 'Devon Morales',
      emergencyType: 'Accident',
      severity: 'High',
      locationLabel: 'US-101 Cesar Chavez Ramp',
      ambulanceId: 'AMB-106',
      vehicleRegistrationNumber: 'CA-EMS-106',
      ambulanceType: 'MICU (Mobile ICU)',
      driverName: 'Carlos Mendez',
      driverContactNumber: '+1 (415) 555-0306',
      assignmentStatus: 'Awaiting Driver Response',
      hospitalName: 'Bayview General Medical Center',
      triggerModule: 'Module 5: Smart Ambulance Allocation',
      newStatus: 'ASSIGNED',
      targetModule: 'tracking',
    },
  });
  addAutomatedAlert({
    eventKey: 'ASN-CREATED:ASN-DEMO-003:Patient / Requester',
    requestId: 'EMR-2026-003',
    ambulanceId: 'AMB-106',
    category: 'Patient',
    priority: 'Normal',
    statusTrigger: 'ASSIGNED',
    eventType: 'Ambulance Assignment Update',
    title: 'Ambulance Assigned to EMR-2026-003',
    message: 'Ambulance AMB-106 (MICU · CA-EMS-106) has been assigned for pickup at US-101 Cesar Chavez Ramp. Awaiting driver confirmation.',
    recipientRole: 'Patient / Requester',
    isSimulated: true,
    createdAt: minsAgo(15),
    metadata: {
      locationLabel: 'US-101 Cesar Chavez Ramp',
      ambulanceId: 'AMB-106',
      vehicleRegistrationNumber: 'CA-EMS-106',
      ambulanceType: 'MICU (Mobile ICU)',
      driverName: 'Carlos Mendez',
      driverContactRedacted: true,
      assignmentStatus: 'Awaiting Driver Response',
      triggerModule: 'Module 5: Smart Ambulance Allocation',
      newStatus: 'ASSIGNED',
      targetModule: 'tracking',
    },
  });

  // 3. Hospital Acceptance (EMR-2026-002 -> HSP-03) + Patient Pickup + Transporting
  addAutomatedAlert({
    eventKey: 'HOSP-ACC:ACC-DEMO-001:Coordinator',
    requestId: 'EMR-2026-002',
    hospitalId: 'HSP-03',
    category: 'Hospital',
    priority: 'Normal',
    statusTrigger: 'ACCEPTED',
    eventType: 'Hospital Acceptance Confirmed',
    title: 'Hospital Accepted: Pacific Neuro & Stroke Institute (EMR-2026-002)',
    message: 'Pacific Neuro & Stroke Institute confirmed acceptance for Critical Stroke (ICU Bed reserved · 5 ICU beds open).',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(4),
    read: true,
    metadata: {
      patientName: 'Lina Takahashi',
      emergencyType: 'Stroke',
      severity: 'Critical',
      hospitalId: 'HSP-03',
      hospitalName: 'Pacific Neuro & Stroke Institute',
      hospitalResponseStatus: 'Accepted',
      confirmedBedType: 'ICU Bed',
      hospitalAvailabilitySummary: '5/24 ICU beds · 12/90 General beds',
      triggerModule: 'Module 4: Smart Hospital Recommendation',
      newStatus: 'ACCEPTED',
      targetModule: 'recommendations',
    },
  });
  addAutomatedAlert({
    eventKey: 'HOSP-ACC:ACC-DEMO-001:Hospital Staff',
    requestId: 'EMR-2026-002',
    hospitalId: 'HSP-03',
    category: 'Hospital',
    priority: 'Normal',
    statusTrigger: 'ACCEPTED',
    eventType: 'Hospital Acceptance Recorded',
    title: 'Incoming Stroke Acceptance Confirmed: EMR-2026-002',
    message: 'Pacific Neuro & Stroke Institute confirmed ICU Bed for Lina Takahashi (EMR-2026-002). Prepare Neuro ICU Bay 3.',
    recipientRole: 'Hospital Staff',
    isSimulated: true,
    createdAt: minsAgo(4),
    metadata: {
      patientName: 'Lina Takahashi',
      hospitalId: 'HSP-03',
      hospitalName: 'Pacific Neuro & Stroke Institute',
      hospitalResponseStatus: 'Accepted',
      confirmedBedType: 'ICU Bed',
      hospitalAvailabilitySummary: '5/24 ICU beds · 12/90 General beds',
      triggerModule: 'Module 4: Smart Hospital Recommendation',
      newStatus: 'ACCEPTED',
      targetModule: 'beds',
    },
  });
  addAutomatedAlert({
    eventKey: 'PICKUP:EMR-2026-002:Coordinator',
    requestId: 'EMR-2026-002',
    ambulanceId: 'AMB-102',
    hospitalId: 'HSP-03',
    category: 'Ambulance',
    priority: 'Normal',
    statusTrigger: 'PATIENT PICKED UP',
    eventType: 'Patient Pickup Confirmed',
    title: 'Patient Picked Up: EMR-2026-002',
    message: 'Patient picked up successfully. Ambulance AMB-102 (CA-EMS-102, Priya Nair) is now proceeding to Pacific Neuro & Stroke Institute.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(11),
    read: true,
    metadata: {
      patientName: 'Lina Takahashi',
      ambulanceId: 'AMB-102',
      vehicleRegistrationNumber: 'CA-EMS-102',
      driverName: 'Priya Nair',
      hospitalName: 'Pacific Neuro & Stroke Institute',
      triggerModule: 'Module 7: Real-Time Tracking',
      newStatus: 'PATIENT PICKED UP',
      targetModule: 'tracking',
    },
  });
  addAutomatedAlert({
    eventKey: 'PICKUP:EMR-2026-002:Patient / Requester',
    requestId: 'EMR-2026-002',
    ambulanceId: 'AMB-102',
    hospitalId: 'HSP-03',
    category: 'Patient',
    priority: 'Normal',
    statusTrigger: 'PATIENT PICKED UP',
    eventType: 'Patient Pickup Confirmation',
    title: 'Patient Picked Up: EMR-2026-002',
    message: 'Patient picked up successfully. Ambulance AMB-102 (CA-EMS-102) is now proceeding to Pacific Neuro & Stroke Institute.',
    recipientRole: 'Patient / Requester',
    isSimulated: true,
    createdAt: minsAgo(11),
    metadata: {
      ambulanceId: 'AMB-102',
      vehicleRegistrationNumber: 'CA-EMS-102',
      driverName: 'Priya Nair',
      driverContactRedacted: true,
      hospitalName: 'Pacific Neuro & Stroke Institute',
      triggerModule: 'Module 7: Real-Time Tracking',
      newStatus: 'PATIENT PICKED UP',
      targetModule: 'tracking',
    },
  });

  // 4. Ambulance Arrival at Hospital (EMR-2026-004)
  addAutomatedAlert({
    eventKey: 'ARR-HOSP:EMR-2026-004:Coordinator',
    requestId: 'EMR-2026-004',
    ambulanceId: 'AMB-108',
    hospitalId: 'HSP-02',
    category: 'Hospital',
    priority: 'High',
    statusTrigger: 'AT HOSPITAL',
    eventType: 'Ambulance Arrival at Hospital',
    title: 'Hospital Arrival Confirmed: EMR-2026-004',
    message: 'Ambulance has arrived at the selected hospital (Bayview General Medical Center · AMB-108) with Eleanor Vance.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(2),
    metadata: {
      patientName: 'Eleanor Vance',
      ambulanceId: 'AMB-108',
      vehicleRegistrationNumber: 'CA-EMS-108',
      hospitalId: 'HSP-02',
      hospitalName: 'Bayview General Medical Center',
      triggerModule: 'Module 7: Real-Time Tracking',
      newStatus: 'AT HOSPITAL',
      targetModule: 'tracking',
    },
  });
  addAutomatedAlert({
    eventKey: 'ARR-HOSP:EMR-2026-004:Hospital Staff',
    requestId: 'EMR-2026-004',
    ambulanceId: 'AMB-108',
    hospitalId: 'HSP-02',
    category: 'Hospital',
    priority: 'High',
    statusTrigger: 'AT HOSPITAL',
    eventType: 'Patient Arrival Notification',
    title: 'Patient Arrived at ER Bay 2: EMR-2026-004',
    message: 'Ambulance AMB-108 has arrived at Bayview General Medical Center with Respiratory Emergency patient Eleanor Vance.',
    recipientRole: 'Hospital Staff',
    isSimulated: true,
    createdAt: minsAgo(2),
    metadata: {
      patientName: 'Eleanor Vance',
      ambulanceId: 'AMB-108',
      hospitalId: 'HSP-02',
      hospitalName: 'Bayview General Medical Center',
      triggerModule: 'Module 7: Real-Time Tracking',
      newStatus: 'AT HOSPITAL',
      targetModule: 'tracking',
    },
  });
  addAutomatedAlert({
    eventKey: 'ARR-HOSP:EMR-2026-004:Patient / Requester',
    requestId: 'EMR-2026-004',
    ambulanceId: 'AMB-108',
    hospitalId: 'HSP-02',
    category: 'Patient',
    priority: 'High',
    statusTrigger: 'AT HOSPITAL',
    eventType: 'Ambulance Arrival Notification',
    title: 'Arrived at Bayview General Medical Center',
    message: 'Ambulance has arrived at the selected hospital (Bayview General Medical Center) for EMR-2026-004.',
    recipientRole: 'Patient / Requester',
    isSimulated: true,
    createdAt: minsAgo(2),
    metadata: {
      ambulanceId: 'AMB-108',
      hospitalName: 'Bayview General Medical Center',
      driverContactRedacted: true,
      triggerModule: 'Module 7: Real-Time Tracking',
      newStatus: 'AT HOSPITAL',
      targetModule: 'tracking',
    },
  });

  // 5. Hospital Availability Unavailable / Diverting Warning (HSP-05)
  addAutomatedAlert({
    eventKey: 'HOSP-UNAVAIL:HSP-05:Coordinator',
    hospitalId: 'HSP-05',
    category: 'Hospital',
    priority: 'Critical',
    statusTrigger: 'AVAILABILITY UPDATED',
    eventType: 'Hospital Availability Critical',
    title: 'Hospital Diverting & ICU Full: Westgate Community Emergency Clinic',
    message: 'Westgate Community Emergency Clinic (HSP-05) is marked Diverting with 0/10 ICU beds available (last updated 56m ago).',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(18),
    metadata: {
      hospitalId: 'HSP-05',
      hospitalName: 'Westgate Community Emergency Clinic',
      hospitalResponseStatus: 'Diverting',
      hospitalAvailabilitySummary: '0/10 ICU beds · 19/64 General beds',
      triggerModule: 'Module 3: Hospital Bed Availability',
      newStatus: 'AVAILABILITY UPDATED',
      targetModule: 'beds',
    },
  });
  addAutomatedAlert({
    eventKey: 'HOSP-UNAVAIL:HSP-05:Hospital Staff',
    hospitalId: 'HSP-05',
    category: 'Hospital',
    priority: 'Critical',
    statusTrigger: 'AVAILABILITY UPDATED',
    eventType: 'Hospital ICU Capacity Alert',
    title: 'ICU Capacity Depleted: Westgate Community Emergency Clinic',
    message: 'HSP-05 ICU availability is 0/10 and ED status is Diverting. Update bed telemetry in Module 3 when capacity changes.',
    recipientRole: 'Hospital Staff',
    isSimulated: true,
    createdAt: minsAgo(18),
    metadata: {
      hospitalId: 'HSP-05',
      hospitalName: 'Westgate Community Emergency Clinic',
      hospitalAvailabilitySummary: '0/10 ICU beds · 19/64 General beds',
      triggerModule: 'Module 3: Hospital Bed Availability',
      newStatus: 'AVAILABILITY UPDATED',
      targetModule: 'beds',
    },
  });

  // 6. System Initialization Entry (Informational)
  addAutomatedAlert({
    eventKey: 'SYS-DEMO-INIT:Coordinator',
    category: 'System',
    priority: 'Informational',
    statusTrigger: 'SYSTEM',
    eventType: 'System Notification Baseline',
    title: 'In-App Automated Notification Engine Active (Demo Mode)',
    message: 'Module 8 automated alerts active for Modules 1–7 events. External SMS, Email, WhatsApp, and Push services are Not Configured.',
    recipientRole: 'Coordinator',
    isSimulated: true,
    createdAt: minsAgo(30),
    read: true,
    acknowledged: true,
    metadata: {
      triggerModule: 'Module 8: Automated Alerts',
      newStatus: 'SYSTEM',
      targetModule: 'command',
    },
  });
}

export function verifyRequestSpecialtyClassification(params: {
  requestId: string;
  emergencyType: EmergencyRequest['emergencyType'];
  requiredSpecialty: MedicalSpecialty;
  requiredBedType: EmergencyRequest['requiredBedType'];
  requiredFacilities: string[];
  approvalStatus: 'Verified' | 'Overridden';
  coordinatorName: string;
  note?: string;
}): EmergencyRequest | null {
  const existing = getAllRequests().find((r) => r.id === params.requestId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const updatedTimeline = [
    ...existing.timeline,
    {
      stage: existing.stage,
      label:
        params.approvalStatus === 'Overridden'
          ? 'Coordinator Overrode Specialty Routing'
          : 'Coordinator Verified Specialty Routing',
      timestamp: nowIso,
      actor: params.coordinatorName,
      note:
        params.note?.trim() ||
        `${params.approvalStatus}: ${params.emergencyType} -> ${params.requiredSpecialty} (${params.requiredBedType}).`,
    },
  ];

  db.prepare(`
    UPDATE emergency_requests
    SET emergency_type = ?,
        required_specialty = ?,
        required_bed_type = ?,
        required_facilities = ?,
        coordinator_approval_status = ?,
        coordinator_verified_by = ?,
        coordinator_verified_at = ?,
        updated_at = ?,
        timeline = ?
    WHERE id = ?
  `).run(
    params.emergencyType,
    params.requiredSpecialty,
    params.requiredBedType,
    JSON.stringify(params.requiredFacilities),
    params.approvalStatus,
    params.coordinatorName,
    nowIso,
    nowIso,
    JSON.stringify(updatedTimeline),
    params.requestId
  );

  return getAllRequests().find((r) => r.id === params.requestId) ?? null;
}

export function approveAmbulanceAssignmentCoordinator(params: {
  assignmentId: string;
  coordinatorName: string;
}): AmbulanceAssignmentRecord | null {
  const existing = getAllAmbulanceAssignments().find((a) => a.id === params.assignmentId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const nextHistory = [
    ...existing.stageHistory,
    {
      stage: existing.trackingStage,
      label: 'Coordinator Approved Allocation',
      timestamp: nowIso,
      actor: params.coordinatorName,
      note: `Coordinator approved ${existing.ambulanceId} (${existing.driverName}) for ${existing.requestId}.`,
      isSimulated: existing.isDemoWorkflow,
    },
  ];

  db.prepare(`
    UPDATE ambulance_assignments
    SET coordinator_approved = 1,
        coordinator_approved_by = ?,
        coordinator_approved_at = ?,
        stage_history = ?,
        last_updated = ?
    WHERE id = ?
  `).run(
    params.coordinatorName,
    nowIso,
    JSON.stringify(nextHistory),
    nowIso,
    params.assignmentId
  );

  return getAllAmbulanceAssignments().find((a) => a.id === params.assignmentId) ?? null;
}
