import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import {
  db,
  initDatabase,
  seedDemoData,
  getAllHospitals,
  getAllHospitalBedHistory,
  addHospitalBedHistory,
  getAllAmbulances,
  getAllRequests,
  getAllNotifications,
  addNotification,
  getAllHospitalAcceptanceRequests,
  createOrUpdateAcceptanceRequest,
  updateHospitalAcceptanceRequestStatus,
  getAllAmbulanceAssignments,
  getAllAmbulanceNotifications,
  addAmbulanceAssignmentNotification,
  createAmbulanceAssignmentRecord,
  getAllRouteDeviationEvents,
  acknowledgeRouteDeviationEvent,
  getAllTrackingMilestones,
  getTrackingMilestonesForRequest,
  recordTrackingMilestone,
  clearTrackingMilestonesFromStep,
  getAllTrackingNotifications,
  emitJourneyTrackingNotifications,
  markTrackingNotificationRead,
  markAllTrackingNotificationsRead,
  getAllAutomatedAlerts,
  addAutomatedAlert,
  emitAutomatedAlertsForRoles,
  markAutomatedAlertRead,
  markAllAutomatedAlertsRead,
  acknowledgeAutomatedAlert,
  getAllNotificationPreferences,
  getNotificationPreferencesForRole,
  updateNotificationPreferencesForRole,
  verifyRequestSpecialtyClassification,
  approveAmbulanceAssignmentCoordinator,
  upsertPatientRecord,
  backfillPatientsFromRequests,
  STALE_THRESHOLD_MINUTES,
} from './server/db.ts';
import {
  haversineKm,
  estimateUrbanTravelMinutes,
  rankHospitalsForRequest,
  rankAmbulancesForRequest,
  computeRoute,
  evaluateHospitalsForRequirements,
  evaluateAmbulancesForRequest,
  evaluateModule6Routes,
  buildModule7TrackingPayload,
  inferRequiredAmbulanceCapabilities,
  getAmbulanceCapabilities,
} from './server/engine.ts';
import {
  ALL_MEDICAL_SPECIALTIES,
  deriveHospitalCapabilityFlags,
  deriveHospitalSpecialists,
  getSpecialtyMappingForEmergency,
  normalizeAmbulanceCategory,
} from './src/lib/specialties.ts';
import {
  inferRequirements,
  getStageLabel,
  getAmbulanceTrackingStageLabel,
  type EmergencyType,
  type SeverityLevel,
  type TimelineEntry,
  type AcceptanceStatus,
  type ReceivingCapability,
  type HospitalCapabilityFlags,
  type HospitalType,
  type MedicalSpecialty,
  type SpecialistAvailabilityState,
  type EmergencyDeptStatus,
  type HospitalAcceptanceWorkflowStatus,
  type RequiredBedOption,
  type RequiredFacilityOption,
  type AmbulanceEquipmentOption,
  type AmbulanceStatus,
  type AmbulanceType,
  type AssignmentStageEntry,
  type TrackingNotificationRole,
  type TrackingRole,
  type TrackingTransitionAction,
  type AlertRecipientRole,
  type ExternalChannelStatus,
  type Module8AlertsPayload,
} from './src/types/mediroute.ts';

initDatabase();

const app = express();
app.use(express.json());

function parseAllowedAppOrigin(): string | null {
  const raw = process.env.APP_URL?.trim();
  if (!raw || raw === 'MY_APP_URL') return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  const appUrlOrigin = parseAllowedAppOrigin();
  const isAllowedOrigin =
    !origin ||
    origin === appUrlOrigin ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin);

  if (origin && isAllowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-MediRoute-Role');
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  // Enforce role-based access control on mutations when X-MediRoute-Role is supplied
  const rawRole = String(req.headers['x-mediroute-role'] ?? '').trim();
  if (rawRole && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    const normalizedRole = rawRole.toLowerCase();
    const apiPath = req.path;
    const isCommonMutation =
      apiPath === '/notifications/read-all' ||
      apiPath.startsWith('/module8/') ||
      apiPath.startsWith('/module7/notifications/');

    if (normalizedRole !== 'coordinator' && !isCommonMutation) {
      let permitted = false;
      if (normalizedRole === 'hospital') {
        permitted =
          apiPath.startsWith('/hospitals') ||
          apiPath.startsWith('/acceptance-requests') ||
          apiPath === '/module4/evaluate' ||
          /^\/requests\/[^/]+\/(select-hospital|confirm-acceptance)$/.test(apiPath) ||
          apiPath === '/module7/transition';
      } else if (normalizedRole === 'driver') {
        permitted =
          /^\/ambulance-assignments\/[^/]+\/(respond|status)$/.test(apiPath) ||
          apiPath.startsWith('/ambulance-notifications/') ||
          /^\/ambulances\/[^/]+$/.test(apiPath) ||
          apiPath.startsWith('/module6/') ||
          apiPath === '/module7/transition' ||
          /^\/requests\/[^/]+\/(advance-stage|toggle-delay)$/.test(apiPath);
      } else if (normalizedRole === 'requester' || normalizedRole === 'patient') {
        permitted =
          apiPath === '/requests' ||
          /^\/requests\/[^/]+\/location$/.test(apiPath) ||
          apiPath === '/module7/transition';
      }

      if (!permitted) {
        res.status(403).json({
          error: `Role '${rawRole}' is not authorized for ${req.method} /api${apiPath}. Switch to an authorized role in MediRoute.`,
        });
        return;
      }
    }
  }

  next();
});

function getStateSnapshot() {
  return {
    hospitals: getAllHospitals(),
    hospitalBedHistory: getAllHospitalBedHistory(),
    hospitalAcceptanceRequests: getAllHospitalAcceptanceRequests(),
    ambulances: getAllAmbulances(),
    ambulanceAssignments: getAllAmbulanceAssignments(),
    ambulanceNotifications: getAllAmbulanceNotifications(),
    routeDeviationEvents: getAllRouteDeviationEvents(),
    trackingMilestones: getAllTrackingMilestones(),
    trackingNotifications: getAllTrackingNotifications(),
    automatedAlerts: getAllAutomatedAlerts(),
    notificationPreferences: getAllNotificationPreferences(),
    requests: getAllRequests(),
    notifications: getAllNotifications(),
    staleThresholdMinutes: STALE_THRESHOLD_MINUTES,
    demoMode: true,
  };
}

app.get('/api/health', (_req, res) => {
  try {
    const check = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    if (!check || check.ok !== 1) {
      res.status(500).json({ ok: false, status: 'unhealthy', error: 'Database check failed.' });
      return;
    }
    const counts = {
      patients: (db.prepare('SELECT COUNT(*) AS cnt FROM patients').get() as { cnt: number }).cnt,
      hospitals: (db.prepare('SELECT COUNT(*) AS cnt FROM hospitals').get() as { cnt: number }).cnt,
      ambulances: (db.prepare('SELECT COUNT(*) AS cnt FROM ambulances').get() as { cnt: number }).cnt,
      emergencyRequests: (
        db.prepare('SELECT COUNT(*) AS cnt FROM emergency_requests').get() as { cnt: number }
      ).cnt,
      notifications: (
        db.prepare('SELECT COUNT(*) AS cnt FROM notifications').get() as { cnt: number }
      ).cnt,
      trackingHistory: (
        db.prepare('SELECT COUNT(*) AS cnt FROM tracking_milestones').get() as { cnt: number }
      ).cnt,
    };
    res.json({
      ok: true,
      status: 'healthy',
      database: 'sqlite',
      counts,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: 'unhealthy',
      error: err instanceof Error ? err.message : 'Database health check failed.',
    });
  }
});

app.get('/api/state', (_req, res) => {
  try {
    res.json(getStateSnapshot());
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load MediRoute operations state.',
    });
  }
});

app.post('/api/requests', (req, res) => {
  try {
    const {
      patientName,
      contactNumber,
      alternateContactNumber,
      patientAge,
      gender,
      emergencyType,
      severity,
      requiredSpecialty: overrideSpecialty,
      coordinatorVerified,
      coordinatorName,
      locationLabel,
      address,
      area,
      city,
      landmark,
      lat,
      lng,
      locationSource,
      notes,
    } = req.body as {
      patientName?: string;
      contactNumber?: string;
      alternateContactNumber?: string;
      patientAge?: number;
      gender?: string;
      emergencyType?: EmergencyType;
      severity?: SeverityLevel;
      requiredSpecialty?: MedicalSpecialty;
      coordinatorVerified?: boolean;
      coordinatorName?: string;
      locationLabel?: string;
      address?: string;
      area?: string;
      city?: string;
      landmark?: string;
      lat?: number;
      lng?: number;
      locationSource?: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
      notes?: string;
    };

    const composedLocation =
      locationLabel?.trim() ||
      [address?.trim(), area?.trim(), city?.trim()].filter(Boolean).join(', ');

    if (!patientName?.trim() || !contactNumber?.trim() || !composedLocation) {
      res.status(400).json({
        error: 'Patient name, contact number, and patient location are required.',
      });
      return;
    }

    const validType: EmergencyType = emergencyType ?? 'Other';
    const validSeverity: SeverityLevel = severity ?? 'High';

    // Guard against duplicate accidental submissions within 8 seconds
    const recentDuplicate = db
      .prepare(
        `SELECT id, created_at FROM emergency_requests
         WHERE LOWER(patient_name) = LOWER(?) AND contact_number = ? AND emergency_type = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(patientName.trim(), contactNumber.trim(), validType) as
      | { id?: string; created_at?: string }
      | undefined;

    if (
      recentDuplicate?.id &&
      recentDuplicate.created_at &&
      Date.now() - new Date(recentDuplicate.created_at).getTime() < 8_000
    ) {
      res.status(409).json({
        error: `Duplicate emergency submission blocked: request ${recentDuplicate.id} for ${patientName.trim()} was just logged seconds ago.`,
      });
      return;
    }

    const parsedLat = typeof lat === 'number' && !Number.isNaN(lat) ? lat : 37.7749;
    const parsedLng = typeof lng === 'number' && !Number.isNaN(lng) ? lng : -122.4194;
    const inferred = inferRequirements(validType, validSeverity);
    const chosenSpecialty: MedicalSpecialty =
      overrideSpecialty && ALL_MEDICAL_SPECIALTIES.includes(overrideSpecialty)
        ? overrideSpecialty
        : inferred.requiredSpecialty;
    const isOverridden = chosenSpecialty !== inferred.requiredSpecialty;
    const approvalStatus = coordinatorVerified
      ? isOverridden
        ? 'Overridden'
        : 'Verified'
      : 'Pending Coordinator Review';
    const verifier = coordinatorVerified
      ? coordinatorName?.trim() || 'Emergency Coordinator'
      : null;

    const demographicBits: string[] = [];
    if (typeof patientAge === 'number' && !Number.isNaN(patientAge)) {
      demographicBits.push(`Age ${patientAge}`);
    }
    if (gender?.trim()) {
      demographicBits.push(gender.trim());
    }
    if (alternateContactNumber?.trim()) {
      demographicBits.push(`Alt Contact: ${alternateContactNumber.trim()}`);
    }
    if (landmark?.trim()) {
      demographicBits.push(`Landmark: ${landmark.trim()}`);
    }
    const combinedNotes = [
      (notes ?? '').trim(),
      demographicBits.length > 0 ? `[${demographicBits.join(' · ')}]` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const existingCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM emergency_requests').get() as { cnt: number }
    ).cnt;
    const seq = String(existingCount + 1).padStart(3, '0');
    const randSuffix = Math.floor(Math.random() * 90 + 10);
    const id = `EMR-2026-${seq}-${randSuffix}`;
    const nowIso = new Date().toISOString();

    const patientId = upsertPatientRecord({
      fullName: patientName.trim(),
      contactNumber: contactNumber.trim(),
      alternateContactNumber: alternateContactNumber?.trim() || null,
      age: typeof patientAge === 'number' && Number.isFinite(patientAge) ? patientAge : null,
      gender: gender?.trim() || null,
      timestamp: nowIso,
    });

    const timeline: TimelineEntry[] = [
      {
        stage: 1,
        label: getStageLabel(1),
        timestamp: nowIso,
        actor: verifier ?? 'Dispatch Intake',
        note: `${validSeverity} ${validType} -> ${chosenSpecialty} (${approvalStatus}) logged via ${locationSource ?? 'Simulated GPS'}.`,
      },
    ];

    db.prepare(`
      INSERT INTO emergency_requests (
        id, patient_name, contact_number, emergency_type, severity,
        required_bed_type, required_facilities, location_label, lat, lng,
        location_source, notes, stage, assigned_ambulance_id, selected_hospital_id,
        hospital_acceptance_confirmed, eta_minutes, distance_km, delayed_alert,
        created_at, updated_at, timeline,
        required_specialty, coordinator_approval_status, coordinator_verified_by, coordinator_verified_at,
        patient_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      patientName.trim(),
      contactNumber.trim(),
      validType,
      validSeverity,
      inferred.requiredBedType,
      JSON.stringify(inferred.requiredFacilities),
      composedLocation,
      parsedLat,
      parsedLng,
      locationSource ?? 'Simulated GPS',
      combinedNotes,
      1,
      null,
      null,
      0,
      null,
      null,
      0,
      nowIso,
      nowIso,
      JSON.stringify(timeline),
      chosenSpecialty,
      approvalStatus,
      verifier,
      coordinatorVerified ? nowIso : null,
      patientId
    );

    addNotification({
      requestId: id,
      hospitalId: null,
      severity: validSeverity === 'Critical' ? 'critical' : 'warning',
      title: `Emergency Request Received: ${id}`,
      message: `${patientName.trim()} (${validSeverity} ${validType} · ${chosenSpecialty}) at ${composedLocation} awaits ambulance & hospital routing.`,
    });

    recordTrackingMilestone({
      requestId: id,
      milestoneKey: 'request_submitted',
      stepNumber: 1,
      title: 'Emergency Request Submitted',
      actor: 'Dispatch Intake',
      details: `${validType} (${validSeverity}) request logged at ${composedLocation}.`,
      timestamp: nowIso,
      isSimulated: (locationSource ?? 'Simulated GPS') === 'Simulated GPS',
    });
    recordTrackingMilestone({
      requestId: id,
      milestoneKey: 'request_confirmed',
      stepNumber: 2,
      title: 'Emergency Request Confirmed',
      actor: 'Triage Verification',
      details: `Pickup coordinates verified (${locationSource ?? 'Simulated GPS'}).`,
      timestamp: nowIso,
      isSimulated: (locationSource ?? 'Simulated GPS') === 'Simulated GPS',
    });
    emitJourneyTrackingNotifications({
      requestId: id,
      eventCode: 'request_received',
      eventName: 'Emergency Request Received',
      severity: validSeverity === 'Critical' ? 'critical' : 'info',
      messageByRole: {
        Requester: `Emergency request ${id} received at ${composedLocation}.`,
        Coordinator: `New ${validSeverity} ${validType} request ${id} logged for ${patientName.trim()}.`,
      },
    });

    const created = getAllRequests().find((r) => r.id === id)!;
    const hospitalRankings = rankHospitalsForRequest(created, getAllHospitals());
    const ambulanceRankings = rankAmbulancesForRequest(created, getAllAmbulances());
    const isSimulatedLoc = (locationSource ?? 'Simulated GPS') === 'Simulated GPS';

    emitAutomatedAlertsForRoles({
      baseEventKey: `REQ-REQUESTED:${id}`,
      requestId: id,
      category: 'Emergency',
      priority:
        validSeverity === 'Critical'
          ? 'Critical'
          : validSeverity === 'High'
            ? 'High'
            : 'Normal',
      statusTrigger: 'REQUESTED',
      eventType: 'Emergency Request Confirmation',
      title: `Emergency Request Confirmed: ${id} (REQUESTED)`,
      isSimulated: isSimulatedLoc,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `New ${validSeverity} ${validType} request ${id} submitted for ${patientName.trim()} at ${composedLocation} (Status: REQUESTED).`,
        'Patient / Requester': `Emergency request ${id} confirmed for ${patientName.trim()} (${validSeverity} ${validType}) at ${composedLocation}. Current status: REQUESTED.`,
      },
      metadata: {
        patientName: patientName.trim(),
        emergencyType: validType,
        severity: validSeverity,
        requestStatus: 'REQUESTED',
        locationLabel: composedLocation,
        triggerModule: 'Module 1: Emergency Request Management',
        newStatus: 'REQUESTED',
        targetModule: 'tracking',
      },
    });

    if (ambulanceRankings.length === 0) {
      addAutomatedAlert({
        eventKey: `NO-AMBULANCE:${id}:Coordinator`,
        requestId: id,
        category: 'Emergency',
        priority: 'Critical',
        statusTrigger: 'REQUESTED',
        eventType: 'No Ambulance Available',
        title: `No Available Ambulance for ${id}`,
        message: `Immediate coordinator attention needed: zero Available ambulances in fleet when ${id} (${validSeverity} ${validType}) was submitted.`,
        recipientRole: 'Coordinator',
        isSimulated: true,
        createdAt: nowIso,
        metadata: {
          patientName: patientName.trim(),
          emergencyType: validType,
          severity: validSeverity,
          requestStatus: 'REQUESTED',
          locationLabel: composedLocation,
          triggerModule: 'Module 1 & Module 5: Fleet Check',
          newStatus: 'REQUESTED',
          targetModule: 'ambulances',
        },
      });
    }

    res.status(201).json({
      request: created,
      hospitalRecommendations: hospitalRankings,
      ambulanceRecommendations: ambulanceRankings,
      state: getStateSnapshot(),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/requests/:id/location', (req, res) => {
  try {
    const { id } = req.params;
    const { lat, lng, locationLabel, locationSource } = req.body as {
      lat?: number;
      lng?: number;
      locationLabel?: string;
      locationSource?: 'Simulated GPS' | 'Manual Pin' | 'Address Lookup' | 'Live Browser GPS';
    };

    const existing = getAllRequests().find((r) => r.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    if (
      lat !== undefined &&
      (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90)
    ) {
      res.status(400).json({ error: 'Invalid latitude. Must be between -90 and 90.' });
      return;
    }
    if (
      lng !== undefined &&
      (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180)
    ) {
      res.status(400).json({ error: 'Invalid longitude. Must be between -180 and 180.' });
      return;
    }

    const nextLat = typeof lat === 'number' ? lat : existing.lat;
    const nextLng = typeof lng === 'number' ? lng : existing.lng;
    const nextLabel = locationLabel?.trim() || existing.locationLabel;
    const nextSource = locationSource ?? existing.locationSource;
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE emergency_requests
      SET lat = ?, lng = ?, location_label = ?, location_source = ?, updated_at = ?
      WHERE id = ?
    `).run(nextLat, nextLng, nextLabel, nextSource, nowIso, id);

    addNotification({
      requestId: id,
      hospitalId: null,
      severity: 'info',
      title: `Location Updated: ${id}`,
      message: `Patient pin updated to ${nextLabel} (${nextLat.toFixed(4)}, ${nextLng.toFixed(4)}).`,
    });

    if (
      nextLabel !== existing.locationLabel ||
      Math.abs(nextLat - existing.lat) > 0.0001 ||
      Math.abs(nextLng - existing.lng) > 0.0001
    ) {
      emitAutomatedAlertsForRoles({
        baseEventKey: `LOC-UPD:${id}:${nextLat.toFixed(4)}:${nextLng.toFixed(4)}`,
        requestId: id,
        category: 'Patient',
        priority: 'Informational',
        statusTrigger: 'CONFIRMED',
        eventType: 'Location Update',
        title: `Pickup Location Updated: ${id}`,
        isSimulated: nextSource === 'Simulated GPS',
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `Patient pickup location for ${id} updated to ${nextLabel} (${nextSource}).`,
          Driver: `Updated pickup coordinates for ${id}: ${nextLabel}.`,
          'Patient / Requester': `Your pickup location for ${id} is updated to ${nextLabel}.`,
        },
        metadata: {
          patientName: existing.patientName,
          locationLabel: nextLabel,
          triggerModule: 'Module 2: Live Location Detection',
          newStatus: 'CONFIRMED',
          targetModule: 'location',
        },
      });
    }

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/requests/:id/verify-specialty', (req, res) => {
  try {
    const { id } = req.params;
    const existing = getAllRequests().find((r) => r.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const body = (req.body ?? {}) as {
      emergencyType?: EmergencyType;
      requiredSpecialty?: MedicalSpecialty;
      requiredBedType?: 'ICU' | 'General';
      requiredFacilities?: string[];
      approvalStatus?: 'Verified' | 'Overridden';
      coordinatorName?: string;
      note?: string;
    };

    const nextEmergencyType = body.emergencyType ?? existing.emergencyType;
    const mapping = getSpecialtyMappingForEmergency(
      nextEmergencyType,
      existing.severity,
      body.requiredSpecialty
    );

    const nextSpecialty =
      body.requiredSpecialty && ALL_MEDICAL_SPECIALTIES.includes(body.requiredSpecialty)
        ? body.requiredSpecialty
        : mapping.specialist;

    const nextBedType: 'ICU' | 'General' =
      body.requiredBedType === 'ICU' || body.requiredBedType === 'General'
        ? body.requiredBedType
        : mapping.recommendedBedType;

    const nextFacilities =
      Array.isArray(body.requiredFacilities) && body.requiredFacilities.length > 0
        ? body.requiredFacilities.map((f) => String(f).slice(0, 60))
        : inferRequirements(nextEmergencyType, existing.severity).requiredFacilities;

    const approvalStatus: 'Verified' | 'Overridden' =
      body.approvalStatus === 'Overridden' ||
      nextEmergencyType !== existing.emergencyType ||
      nextSpecialty !== mapping.specialist
        ? 'Overridden'
        : 'Verified';

    const coordinatorName =
      typeof body.coordinatorName === 'string' && body.coordinatorName.trim()
        ? body.coordinatorName.trim().slice(0, 80)
        : 'Emergency Coordinator';

    const updated = verifyRequestSpecialtyClassification({
      requestId: id,
      emergencyType: nextEmergencyType,
      requiredSpecialty: nextSpecialty,
      requiredBedType: nextBedType,
      requiredFacilities: nextFacilities,
      approvalStatus,
      coordinatorName,
      note: typeof body.note === 'string' ? body.note.slice(0, 240) : undefined,
    });

    if (!updated) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    addNotification({
      requestId: id,
      hospitalId: updated.selectedHospitalId,
      severity: 'info',
      title: `Specialty Classification ${approvalStatus}: ${id}`,
      message: `${coordinatorName} ${approvalStatus.toLowerCase()} ${nextEmergencyType} -> ${nextSpecialty} (${nextBedType} Bed).`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `SPEC-VERIFY:${id}:${nextEmergencyType}:${nextSpecialty}:${nowIso}`,
      requestId: id,
      category: 'Emergency',
      priority: existing.severity === 'Critical' ? 'High' : 'Normal',
      statusTrigger: 'CONFIRMED',
      eventType: `Coordinator ${approvalStatus} Specialty Routing`,
      title: `Specialty Routing ${approvalStatus}: ${id} (${nextSpecialty})`,
      isSimulated: true,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${id} (${updated.patientName}) routing ${approvalStatus.toLowerCase()} by ${coordinatorName}: ${nextEmergencyType} requiring ${nextSpecialty} & ${nextBedType}.`,
      },
      metadata: {
        patientName: updated.patientName,
        emergencyType: nextEmergencyType,
        severity: updated.severity,
        triggerModule: 'Module 1: Specialty Classification',
        newStatus: 'CONFIRMED',
        targetModule: 'recommendations',
      },
    });

    res.json({ request: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/requests/:id/recommendations', (req, res) => {
  try {
    const { id } = req.params;
    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const hospitals = getAllHospitals();
    const ambulances = getAllAmbulances();

    res.json({
      request,
      hospitalRecommendations: rankHospitalsForRequest(request, hospitals),
      ambulanceRecommendations: rankAmbulancesForRequest(request, ambulances),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/requests/:id/assign-ambulance', (req, res) => {
  try {
    const { id } = req.params;
    const { ambulanceId } = req.body as { ambulanceId?: string };

    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const ambulances = getAllAmbulances();
    const chosen = ambulanceId
      ? ambulances.find((a) => a.id === ambulanceId)
      : rankAmbulancesForRequest(request, ambulances)[0]?.ambulance;

    if (!chosen) {
      res.status(400).json({ error: 'No available ambulance found to assign.' });
      return;
    }

    if (chosen.status !== 'Available' && chosen.assignedRequestId !== id) {
      res.status(400).json({ error: `Ambulance ${chosen.id} is currently ${chosen.status}.` });
      return;
    }

    // Release any previously assigned ambulance for this request
    if (request.assignedAmbulanceId && request.assignedAmbulanceId !== chosen.id) {
      db.prepare(`
        UPDATE ambulances
        SET status = 'Available', assigned_request_id = NULL, speed_kmh = 0
        WHERE id = ?
      `).run(request.assignedAmbulanceId);
    }

    const distanceKm = haversineKm(chosen.lat, chosen.lng, request.lat, request.lng);
    const etaMinutes = estimateUrbanTravelMinutes(distanceKm);
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE ambulances
      SET status = 'En Route to Patient', assigned_request_id = ?, speed_kmh = 40
      WHERE id = ?
    `).run(id, chosen.id);

    const nextStage = Math.max(request.stage, 3);
    const updatedTimeline = [...request.timeline];
    if (request.stage < 2) {
      updatedTimeline.push({
        stage: 2,
        label: getStageLabel(2),
        timestamp: nowIso,
        actor: 'Smart Allocator',
        note: `Assigned ${chosen.callsign} (${chosen.driverName}, ${distanceKm} km away).`,
      });
    }
    if (request.stage < 3) {
      updatedTimeline.push({
        stage: 3,
        label: getStageLabel(3),
        timestamp: nowIso,
        actor: chosen.driverName,
        note: `Unit ${chosen.id} dispatched toward ${request.locationLabel} (est. ${etaMinutes} min).`,
      });
    }

    db.prepare(`
      UPDATE emergency_requests
      SET assigned_ambulance_id = ?, stage = ?, eta_minutes = ?, distance_km = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(chosen.id, nextStage, etaMinutes, distanceKm, nowIso, JSON.stringify(updatedTimeline), id);

    addNotification({
      requestId: id,
      hospitalId: request.selectedHospitalId,
      severity: 'info',
      title: `Ambulance Assigned: ${chosen.callsign}`,
      message: `${chosen.id} (${chosen.driverName}) dispatched to ${request.patientName} (${id}). Est. arrival ${etaMinutes} min.`,
    });

    recordTrackingMilestone({
      requestId: id,
      milestoneKey: 'ambulance_assigned',
      stepNumber: 4,
      title: 'Ambulance Assigned',
      actor: 'Dispatch Operations',
      details: `Assigned ${chosen.id} (${chosen.driverName}). Est. ${etaMinutes} min.`,
      timestamp: nowIso,
    });
    emitJourneyTrackingNotifications({
      requestId: id,
      eventCode: 'ambulance_assigned',
      eventName: 'Ambulance Assigned',
      severity: 'info',
      uniqueSuffix: chosen.id,
      messageByRole: {
        Requester: `Ambulance ${chosen.id} (${chosen.driverName}) assigned to ${id}.`,
        Coordinator: `${chosen.id} assigned to ${id} (${request.patientName}).`,
        Driver: `Assigned to ${id} (${request.emergencyType}) at ${request.locationLabel}.`,
      },
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `LEGACY-ASN:${id}:${chosen.id}:${nowIso}`,
      requestId: id,
      hospitalId: request.selectedHospitalId,
      ambulanceId: chosen.id,
      category: 'Ambulance',
      priority: 'High',
      statusTrigger: 'ASSIGNED',
      eventType: 'Ambulance Assignment Alert',
      title: `Ambulance Assigned: ${chosen.id} -> ${id}`,
      isSimulated: chosen.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `Ambulance ${chosen.id} (${chosen.vehicleRegistrationNumber ?? chosen.callsign} · ${chosen.type}), Driver ${chosen.driverName}${chosen.driverContactNumber ? ` (${chosen.driverContactNumber})` : ''}, dispatched to ${request.locationLabel}.`,
        Driver: `Dispatched ${chosen.id} (${chosen.vehicleRegistrationNumber ?? chosen.callsign}) to ${id} (${request.emergencyType}) at ${request.locationLabel}.`,
        'Patient / Requester': `Ambulance ${chosen.id} (${chosen.type}) has been assigned for pickup at ${request.locationLabel}.`,
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        severity: request.severity,
        locationLabel: request.locationLabel,
        ambulanceId: chosen.id,
        vehicleRegistrationNumber: chosen.vehicleRegistrationNumber ?? chosen.callsign,
        ambulanceType: chosen.type,
        driverName: chosen.driverName,
        driverContactNumber: chosen.driverContactNumber,
        assignmentStatus: 'Dispatched',
        triggerModule: 'Module 5: Smart Ambulance Allocation',
        newStatus: 'ASSIGNED',
        targetModule: 'tracking',
      },
    });

    res.json({
      assignedAmbulance: getAllAmbulances().find((a) => a.id === chosen.id),
      state: getStateSnapshot(),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/requests/:id/select-hospital', (req, res) => {
  try {
    const { id } = req.params;
    const { hospitalId } = req.body as { hospitalId?: string };

    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const hospital = getAllHospitals().find((h) => h.id === hospitalId);
    if (!hospital) {
      res.status(404).json({ error: 'Hospital not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const distanceKm = haversineKm(request.lat, request.lng, hospital.lat, hospital.lng);
    const etaMinutes = estimateUrbanTravelMinutes(distanceKm);
    const nextStage = request.stage >= 4 ? Math.max(request.stage, 5) : request.stage;
    const updatedTimeline = [...request.timeline];

    if (request.stage >= 4 && request.stage < 5) {
      updatedTimeline.push({
        stage: 5,
        label: getStageLabel(5),
        timestamp: nowIso,
        actor: 'MediRoute Coordinator',
        note: `Pre-arrival notification sent to ${hospital.name}. Pending hospital confirmation.`,
      });
    } else {
      updatedTimeline.push({
        stage: request.stage,
        label: 'Target Hospital Selected',
        timestamp: nowIso,
        actor: 'MediRoute Coordinator',
        note: `Routed toward ${hospital.name} (${distanceKm} km). Note: Bed availability requires explicit ER acceptance.`,
      });
    }

    db.prepare(`
      UPDATE emergency_requests
      SET selected_hospital_id = ?, hospital_acceptance_confirmed = 0, distance_km = ?, eta_minutes = ?, stage = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(hospital.id, distanceKm, etaMinutes, nextStage, nowIso, JSON.stringify(updatedTimeline), id);

    addNotification({
      requestId: id,
      hospitalId: hospital.id,
      severity: 'info',
      title: `Hospital Routed: ${hospital.name}`,
      message: `${id} routed to ${hospital.name} (~${etaMinutes} min est.). Hospital ER acceptance pending confirmation.`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `HOSP-ROUTED:${id}:${hospital.id}`,
      requestId: id,
      hospitalId: hospital.id,
      category: 'Hospital',
      priority: 'Normal',
      statusTrigger: 'PENDING',
      eventType: 'Hospital Response Pending',
      title: `Hospital Acceptance Pending: ${hospital.name} (${id})`,
      isSimulated: hospital.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${id} routed toward ${hospital.name}. Hospital ER acceptance is currently Pending confirmation.`,
        'Hospital Staff': `Incoming emergency candidate ${id} (${request.severity} ${request.emergencyType}, ${request.requiredBedType} requested). Confirm availability and acceptance.`,
        'Patient / Requester': `Hospital destination ${hospital.name} selected; awaiting hospital ER acceptance confirmation.`,
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        severity: request.severity,
        hospitalId: hospital.id,
        hospitalName: hospital.name,
        hospitalResponseStatus: 'Acceptance Pending',
        confirmedBedType: request.requiredBedType,
        hospitalAvailabilitySummary: `${hospital.availableIcuBeds}/${hospital.totalIcuBeds} ICU · ${hospital.availableGeneralBeds}/${hospital.totalGeneralBeds} General`,
        triggerModule: 'Module 4: Smart Hospital Recommendation',
        newStatus: 'PENDING',
        targetModule: 'recommendations',
      },
    });

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/requests/:id/confirm-acceptance', (req, res) => {
  try {
    const { id } = req.params;
    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }
    if (!request.selectedHospitalId) {
      res.status(400).json({ error: 'Select a destination hospital before confirming acceptance.' });
      return;
    }

    const hospital = getAllHospitals().find((h) => h.id === request.selectedHospitalId);
    if (!hospital) {
      res.status(404).json({ error: 'Selected hospital not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextStage = Math.max(request.stage, 6);
    const updatedTimeline = [...request.timeline];

    if (request.stage < 5) {
      updatedTimeline.push({
        stage: 5,
        label: getStageLabel(5),
        timestamp: nowIso,
        actor: 'MediRoute Coordinator',
        note: `Notified ${hospital.name} emergency intake desk.`,
      });
    }
    if (request.stage < 6) {
      updatedTimeline.push({
        stage: 6,
        label: getStageLabel(6),
        timestamp: nowIso,
        actor: `${hospital.name} ER Desk`,
        note: `Confirmed ${request.requiredBedType} bed reservation & receiving team readiness.`,
      });
    }

    db.prepare(`
      UPDATE emergency_requests
      SET hospital_acceptance_confirmed = 1, stage = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(nextStage, nowIso, JSON.stringify(updatedTimeline), id);

    // Reserve 1 matching bed if available
    if (request.requiredBedType === 'ICU' && hospital.availableIcuBeds > 0) {
      db.prepare(`
        UPDATE hospitals
        SET available_icu_beds = available_icu_beds - 1, reserved_icu_beds = reserved_icu_beds + 1, last_updated = ?
        WHERE id = ?
      `).run(nowIso, hospital.id);
    } else if (request.requiredBedType === 'General' && hospital.availableGeneralBeds > 0) {
      db.prepare(`
        UPDATE hospitals
        SET available_general_beds = available_general_beds - 1, reserved_general_beds = reserved_general_beds + 1, last_updated = ?
        WHERE id = ?
      `).run(nowIso, hospital.id);
    }

    addNotification({
      requestId: id,
      hospitalId: hospital.id,
      severity: 'success',
      title: `Acceptance Confirmed: ${hospital.name}`,
      message: `${hospital.name} confirmed receiving readiness and reserved 1 ${request.requiredBedType} bed for ${request.patientName} (${id}).`,
    });

    recordTrackingMilestone({
      requestId: id,
      milestoneKey: 'hospital_identified',
      stepNumber: 3,
      title: 'Suitable Hospital Identified',
      actor: `${hospital.name} ER Desk`,
      details: `${hospital.name} confirmed bed & receiving readiness.`,
      timestamp: nowIso,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `HOSP-ACCEPTED-CONF:${id}:${hospital.id}`,
      requestId: id,
      hospitalId: hospital.id,
      category: 'Hospital',
      priority: 'Normal',
      statusTrigger: 'ACCEPTED',
      eventType: 'Hospital Acceptance Confirmed',
      title: `Hospital Accepted: ${hospital.name} (${id})`,
      isSimulated: hospital.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${hospital.name} confirmed acceptance and ${request.requiredBedType} bed readiness for ${request.patientName} (${id}).`,
        'Hospital Staff': `Acceptance confirmed at ${hospital.name} for ${id} (${request.requiredBedType}).`,
        Driver: `Confirmed receiving hospital for ${id}: ${hospital.name}.`,
        'Patient / Requester': `${hospital.name} has confirmed acceptance for your emergency request (${id}).`,
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        severity: request.severity,
        hospitalId: hospital.id,
        hospitalName: hospital.name,
        hospitalResponseStatus: 'Accepted',
        confirmedBedType: request.requiredBedType,
        hospitalAvailabilitySummary: `${hospital.availableIcuBeds}/${hospital.totalIcuBeds} ICU · ${hospital.availableGeneralBeds}/${hospital.totalGeneralBeds} General`,
        triggerModule: 'Module 4: Hospital Acceptance',
        newStatus: 'ACCEPTED',
        targetModule: 'recommendations',
      },
    });

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/requests/:id/advance-stage', (req, res) => {
  try {
    const { id } = req.params;
    const { targetStage } = req.body as { targetStage?: number };

    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const nextStage = targetStage ? Math.min(8, Math.max(1, targetStage)) : Math.min(8, request.stage + 1);
    if (nextStage === request.stage) {
      res.json({ state: getStateSnapshot() });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedTimeline = [...request.timeline];
    const hospital = request.selectedHospitalId
      ? getAllHospitals().find((h) => h.id === request.selectedHospitalId)
      : null;

    updatedTimeline.push({
      stage: nextStage,
      label: getStageLabel(nextStage),
      timestamp: nowIso,
      actor: nextStage >= 5 && nextStage <= 6 && hospital ? `${hospital.name} Desk` : 'Dispatch Operations',
      note: `Journey progressed to stage ${nextStage}: ${getStageLabel(nextStage)}.`,
    });

    let etaMinutes = request.etaMinutes;
    let hospitalConfirmed = request.hospitalAcceptanceConfirmed;

    if (request.assignedAmbulanceId) {
      if (nextStage === 3) {
        db.prepare(`UPDATE ambulances SET status = 'En Route to Patient', speed_kmh = 42 WHERE id = ?`).run(
          request.assignedAmbulanceId
        );
      } else if (nextStage === 4 || nextStage === 5 || nextStage === 6) {
        db.prepare(
          `UPDATE ambulances SET status = 'Transporting', lat = ?, lng = ?, location_label = ?, speed_kmh = 44 WHERE id = ?`
        ).run(request.lat, request.lng, `Picked up at ${request.locationLabel}`, request.assignedAmbulanceId);
        if (hospital) {
          const toHospitalKm = haversineKm(request.lat, request.lng, hospital.lat, hospital.lng);
          etaMinutes = estimateUrbanTravelMinutes(toHospitalKm);
        }
      } else if (nextStage === 7 && hospital) {
        db.prepare(
          `UPDATE ambulances SET status = 'At Hospital', lat = ?, lng = ?, location_label = ?, speed_kmh = 0 WHERE id = ?`
        ).run(hospital.lat, hospital.lng, `${hospital.name} ER Bay`, request.assignedAmbulanceId);
        etaMinutes = 0;
      } else if (nextStage === 8) {
        db.prepare(
          `UPDATE ambulances SET status = 'Available', assigned_request_id = NULL, speed_kmh = 0 WHERE id = ?`
        ).run(request.assignedAmbulanceId);
        etaMinutes = 0;
      }
    }

    if (nextStage >= 6 && hospital) {
      hospitalConfirmed = true;
    }

    // Convert reserved bed to occupied on completion
    if (nextStage === 8 && hospital) {
      if (request.requiredBedType === 'ICU' && hospital.reservedIcuBeds > 0) {
        db.prepare(`UPDATE hospitals SET reserved_icu_beds = reserved_icu_beds - 1, last_updated = ? WHERE id = ?`).run(
          nowIso,
          hospital.id
        );
      } else if (request.requiredBedType === 'General' && hospital.reservedGeneralBeds > 0) {
        db.prepare(
          `UPDATE hospitals SET reserved_general_beds = reserved_general_beds - 1, last_updated = ? WHERE id = ?`
        ).run(nowIso, hospital.id);
      }
    }

    db.prepare(`
      UPDATE emergency_requests
      SET stage = ?, hospital_acceptance_confirmed = ?, eta_minutes = ?, delayed_alert = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(
      nextStage,
      hospitalConfirmed ? 1 : 0,
      etaMinutes,
      nextStage >= 7 ? 0 : request.delayedAlert ? 1 : 0,
      nowIso,
      JSON.stringify(updatedTimeline),
      id
    );

    addNotification({
      requestId: id,
      hospitalId: request.selectedHospitalId,
      severity: nextStage === 8 ? 'success' : 'info',
      title: `${id}: ${getStageLabel(nextStage)}`,
      message: `${request.patientName} emergency updated to Stage ${nextStage}/8 (${getStageLabel(nextStage)}).`,
    });

    const stageMilestoneMap: Record<
      number,
      { key: 'ambulance_started' | 'patient_picked_up' | 'patient_transporting' | 'arrived_at_hospital' | 'journey_completed'; step: number; title: string; eventCode: string; eventName: string }
    > = {
      3: { key: 'ambulance_started', step: 6, title: 'Ambulance Started Journey', eventCode: 'ambulance_started', eventName: 'Ambulance Started' },
      4: { key: 'patient_picked_up', step: 8, title: 'Patient Picked Up', eventCode: 'patient_picked_up', eventName: 'Patient Pickup Confirmed' },
      5: { key: 'patient_transporting', step: 9, title: 'Patient Transporting to Hospital', eventCode: 'patient_transporting', eventName: 'Patient Transporting to Hospital' },
      7: { key: 'arrived_at_hospital', step: 10, title: 'Ambulance Arrived at Hospital', eventCode: 'hospital_arrived', eventName: 'Hospital Arrived' },
      8: { key: 'journey_completed', step: 11, title: 'Emergency Journey Completed', eventCode: 'journey_completed', eventName: 'Emergency Journey Completed' },
    };
    const mappedMs = stageMilestoneMap[nextStage];
    if (mappedMs) {
      if (nextStage === 4) {
        recordTrackingMilestone({
          requestId: id,
          milestoneKey: 'arrived_at_patient',
          stepNumber: 7,
          title: 'Ambulance Arrived at Patient Location',
          actor: 'Dispatch Operations',
          details: `Ambulance reached ${request.locationLabel}.`,
          timestamp: nowIso,
        });
      }
      recordTrackingMilestone({
        requestId: id,
        milestoneKey: mappedMs.key,
        stepNumber: mappedMs.step,
        title: mappedMs.title,
        actor: nextStage >= 5 && nextStage <= 6 && hospital ? `${hospital.name} Desk` : 'Dispatch Operations',
        details: `${mappedMs.title} recorded.`,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: id,
        eventCode: mappedMs.eventCode,
        eventName: mappedMs.eventName,
        severity: nextStage >= 7 ? 'success' : 'info',
        messageByRole: {
          Requester: `${id}: ${mappedMs.eventName} recorded.`,
          Coordinator: `${id} (${request.patientName}): ${mappedMs.eventName}.`,
          Driver: `${id}: ${mappedMs.eventName} status saved.`,
        },
      });

      const triggerByStage: Record<number, { trigger: 'ON THE WAY' | 'PATIENT PICKED UP' | 'TRANSPORTING' | 'AT HOSPITAL' | 'COMPLETED'; priority: 'High' | 'Normal'; title: string; msg: string }> = {
        3: { trigger: 'ON THE WAY', priority: 'Normal', title: `Ambulance En Route: ${id}`, msg: `Ambulance is on the way to ${request.locationLabel}.` },
        4: { trigger: 'PATIENT PICKED UP', priority: 'Normal', title: `Patient Picked Up: ${id}`, msg: `Patient picked up successfully. Ambulance is now proceeding to the selected hospital.` },
        5: { trigger: 'TRANSPORTING', priority: 'Normal', title: `Patient Transport Started: ${id}`, msg: `Patient transport has started${hospital ? ` toward ${hospital.name}` : ''}.` },
        7: { trigger: 'AT HOSPITAL', priority: 'High', title: `Hospital Arrival Confirmed: ${id}`, msg: `Ambulance has arrived at the selected hospital${hospital ? ` (${hospital.name})` : ''}.` },
        8: { trigger: 'COMPLETED', priority: 'Normal', title: `Emergency Journey Completed: ${id}`, msg: `Emergency journey completed.` },
      };
      const tInfo = triggerByStage[nextStage];
      if (tInfo) {
        emitAutomatedAlertsForRoles({
          baseEventKey: `STAGE-ADV:${id}:${tInfo.trigger}`,
          requestId: id,
          hospitalId: request.selectedHospitalId,
          ambulanceId: request.assignedAmbulanceId,
          category: nextStage >= 7 ? 'Hospital' : 'Ambulance',
          priority: tInfo.priority,
          statusTrigger: tInfo.trigger,
          eventType: mappedMs.eventName,
          title: tInfo.title,
          isSimulated: true,
          createdAt: nowIso,
          messageByRole: {
            Coordinator: `${id} (${request.patientName}): ${tInfo.msg}`,
            'Patient / Requester': `${id}: ${tInfo.msg}`,
            Driver: `${id}: ${tInfo.msg}`,
            ...(nextStage >= 7 && hospital
              ? { 'Hospital Staff': `${hospital.name}: ${tInfo.msg} (${request.patientName}).` }
              : {}),
          },
          metadata: {
            patientName: request.patientName,
            ambulanceId: request.assignedAmbulanceId ?? undefined,
            hospitalId: hospital?.id,
            hospitalName: hospital?.name,
            triggerModule: 'Module 7: Real-Time Tracking',
            newStatus: tInfo.trigger,
            targetModule: 'tracking',
          },
        });
      }
    }

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/requests/:id/toggle-delay', (req, res) => {
  try {
    const { id } = req.params;
    const request = getAllRequests().find((r) => r.id === id);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const nextDelayed = !request.delayedAlert;
    const nextEta = nextDelayed
      ? (request.etaMinutes ?? 6) + 7
      : Math.max(2, (request.etaMinutes ?? 8) - 7);
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE emergency_requests
      SET delayed_alert = ?, eta_minutes = ?, updated_at = ?
      WHERE id = ?
    `).run(nextDelayed ? 1 : 0, nextEta, nowIso, id);

    if (nextDelayed) {
      addNotification({
        requestId: id,
        hospitalId: request.selectedHospitalId,
        severity: 'warning',
        title: `Delay Alert: ${request.assignedAmbulanceId ?? id}`,
        message: `Estimated corridor delay (+7 min) flagged for ${request.patientName} (${id}). Consider alternative route.`,
      });
    }

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/hospitals', (req, res) => {
  try {
    const body = req.body as {
      name?: string;
      registrationId?: string;
      hospitalType?: HospitalType;
      contactNumber?: string;
      email?: string;
      streetAddress?: string;
      city?: string;
      state?: string;
      pinCode?: string;
      lat?: number;
      lng?: number;
      totalGeneralBeds?: number;
      availableGeneralBeds?: number;
      totalIcuBeds?: number;
      availableIcuBeds?: number;
      emergencyStatus?: EmergencyDeptStatus;
      specialistsAvailable?: MedicalSpecialty[];
      specialistAvailabilityStatus?: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>>;
      capabilityFlags?: Partial<HospitalCapabilityFlags>;
    };

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const registrationId =
      typeof body.registrationId === 'string' ? body.registrationId.trim().toUpperCase() : '';
    const hospitalType = body.hospitalType;
    const contactNumber = typeof body.contactNumber === 'string' ? body.contactNumber.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const streetAddress = typeof body.streetAddress === 'string' ? body.streetAddress.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const stateName = typeof body.state === 'string' ? body.state.trim() : '';
    const pinCode = typeof body.pinCode === 'string' ? body.pinCode.trim() : '';

    const validTypes: HospitalType[] = ['Government', 'Private', 'Multi-Speciality', 'Specialty'];
    const validEdStatuses: EmergencyDeptStatus[] = ['Available', 'Busy', 'Unavailable'];

    if (name.length < 2) {
      res.status(400).json({ error: 'Hospital Name must be at least 2 characters.' });
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(registrationId)) {
      res.status(400).json({
        error:
          'Hospital Registration ID must be 3–32 characters using letters, numbers, hyphens, or underscores (e.g., HSP-06).',
      });
      return;
    }
    if (!hospitalType || !validTypes.includes(hospitalType)) {
      res.status(400).json({ error: 'Select a valid Hospital Type.' });
      return;
    }

    const phoneDigits = contactNumber.replace(/\D/g, '');
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      res.status(400).json({ error: 'Contact Number must contain 7 to 15 digits.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      res.status(400).json({ error: 'Enter a valid Email Address.' });
      return;
    }
    if (streetAddress.length < 3 || !city || !stateName) {
      res.status(400).json({ error: 'Complete Hospital Address, City, and State are required.' });
      return;
    }
    if (!/^[A-Za-z0-9 -]{4,10}$/.test(pinCode)) {
      res.status(400).json({ error: 'Enter a valid PIN / Postal Code (4–10 characters).' });
      return;
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Valid Hospital Latitude (-90 to 90) and Longitude (-180 to 180) are required.' });
      return;
    }

    const totalGen = Number(body.totalGeneralBeds);
    const availGen = Number(body.availableGeneralBeds);
    const totalIcu = Number(body.totalIcuBeds);
    const availIcu = Number(body.availableIcuBeds);

    if (
      !Number.isInteger(totalGen) ||
      !Number.isInteger(availGen) ||
      !Number.isInteger(totalIcu) ||
      !Number.isInteger(availIcu) ||
      totalGen < 0 ||
      availGen < 0 ||
      totalIcu < 0 ||
      availIcu < 0
    ) {
      res.status(400).json({ error: 'All bed counts must be non-negative whole numbers.' });
      return;
    }
    if (availGen > totalGen) {
      res.status(400).json({ error: 'Available General Beds cannot exceed Total General Beds.' });
      return;
    }
    if (availIcu > totalIcu) {
      res.status(400).json({ error: 'Available ICU Beds cannot exceed Total ICU Beds.' });
      return;
    }
    if (!body.emergencyStatus || !validEdStatuses.includes(body.emergencyStatus)) {
      res.status(400).json({ error: 'Select a valid Emergency Department Status.' });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM hospitals WHERE LOWER(id) = LOWER(?)')
      .get(registrationId) as { id: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: `Duplicate Hospital Registration ID: "${duplicate.id}" is already registered.`,
      });
      return;
    }

    const acceptanceStatus: AcceptanceStatus =
      body.emergencyStatus === 'Available'
        ? 'Accepting'
        : body.emergencyStatus === 'Busy'
          ? 'Conditional'
          : 'Diverting';

    const receivingCapability: ReceivingCapability =
      body.emergencyStatus === 'Unavailable'
        ? 'Limited Diversion'
        : totalIcu > 0 && (hospitalType === 'Multi-Speciality' || hospitalType === 'Government')
          ? 'Full Trauma & ALS'
          : hospitalType === 'Specialty' && totalIcu > 0
            ? 'Cardiac & Stroke Priority'
            : 'Standard ER & BLS';

    const baseCapabilities: HospitalCapabilityFlags = {
      icuAvailable: totalIcu > 0,
      cardiacIcu: hospitalType === 'Specialty' && totalIcu > 0,
      neuroIcu: hospitalType === 'Specialty' && totalIcu > 0,
      dialysisFacility: false,
      traumaCentre: hospitalType === 'Multi-Speciality' || hospitalType === 'Government',
      ctScan: hospitalType === 'Multi-Speciality' || hospitalType === 'Government',
      mriFacility: hospitalType === 'Multi-Speciality',
      ventilatorAvailable: totalIcu > 0,
      emergencySurgery: hospitalType === 'Multi-Speciality' || hospitalType === 'Government',
      burnUnit: false,
      obstetricsEmergency: false,
      pediatricIcu: false,
      ...(body.capabilityFlags ?? {}),
    };

    const facilitiesSet = new Set<string>(['Emergency Care']);
    if (baseCapabilities.icuAvailable || baseCapabilities.ventilatorAvailable) facilitiesSet.add('Ventilator ICU');
    if (baseCapabilities.cardiacIcu) facilitiesSet.add('Cardiac ICU');
    if (baseCapabilities.neuroIcu) {
      facilitiesSet.add('Neuro ICU');
      facilitiesSet.add('Stroke Center');
    }
    if (baseCapabilities.dialysisFacility) facilitiesSet.add('Dialysis Unit');
    if (baseCapabilities.traumaCentre) facilitiesSet.add('Trauma Level I');
    if (baseCapabilities.ctScan || baseCapabilities.mriFacility) facilitiesSet.add('CT/MRI 24x7');
    if (baseCapabilities.emergencySurgery) facilitiesSet.add('Surgical ER');
    if (baseCapabilities.burnUnit) facilitiesSet.add('Burn Unit');
    if (baseCapabilities.obstetricsEmergency) facilitiesSet.add('Obstetric ER');
    if (baseCapabilities.pediatricIcu) facilitiesSet.add('Pediatric ICU');
    const facilities = Array.from(facilitiesSet);

    const specialistsList: MedicalSpecialty[] = Array.isArray(body.specialistsAvailable)
      ? body.specialistsAvailable.filter((s): s is MedicalSpecialty =>
          ALL_MEDICAL_SPECIALTIES.includes(s)
        )
      : deriveHospitalSpecialists({ capabilityFlags: baseCapabilities, facilities, totalIcuBeds: totalIcu });
    if (!specialistsList.includes('Emergency Physician')) {
      specialistsList.push('Emergency Physician');
    }

    const specStatusMap: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>> = {};
    for (const sp of specialistsList) {
      const provided = body.specialistAvailabilityStatus?.[sp];
      specStatusMap[sp] =
        provided && ['Available', 'On Call', 'Unavailable'].includes(provided)
          ? provided
          : acceptanceStatus === 'Diverting'
            ? 'Unavailable'
            : 'Available';
    }

    const composedAddress = `${streetAddress}, ${city}, ${stateName} - ${pinCode}`;
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO hospitals (
        id, name, address, lat, lng,
        total_general_beds, available_general_beds, reserved_general_beds,
        total_icu_beds, available_icu_beds, reserved_icu_beds,
        facilities, receiving_capability, acceptance_status, last_updated,
        hospital_type, contact_number, email, city, state, pin_code, is_demo,
        specialists_available, specialist_availability_status, capability_flags
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      registrationId,
      name,
      composedAddress,
      Number(lat.toFixed(5)),
      Number(lng.toFixed(5)),
      totalGen,
      availGen,
      totalIcu,
      availIcu,
      JSON.stringify(facilities),
      receivingCapability,
      acceptanceStatus,
      nowIso,
      hospitalType,
      contactNumber,
      email,
      city,
      stateName,
      pinCode,
      JSON.stringify(specialistsList),
      JSON.stringify(specStatusMap),
      JSON.stringify(baseCapabilities)
    );

    addHospitalBedHistory({
      hospitalId: registrationId,
      hospitalName: name,
      prevAvailableGeneral: 0,
      prevTotalGeneral: 0,
      prevAvailableIcu: 0,
      prevTotalIcu: 0,
      prevAcceptanceStatus: acceptanceStatus,
      newAvailableGeneral: availGen,
      newTotalGeneral: totalGen,
      newAvailableIcu: availIcu,
      newTotalIcu: totalIcu,
      newAcceptanceStatus: acceptanceStatus,
      staffIdentifier: 'Facility Registration',
      updatedAt: nowIso,
    });

    addNotification({
      requestId: null,
      hospitalId: registrationId,
      severity: 'success',
      title: `New Hospital Registered: ${name}`,
      message: `${registrationId} (${hospitalType}) in ${city}, ${stateName} registered with ${availGen}/${totalGen} General and ${availIcu}/${totalIcu} ICU beds (${body.emergencyStatus}).`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `HOSP-REG:${registrationId}`,
      hospitalId: registrationId,
      category: 'System',
      priority: 'Informational',
      statusTrigger: 'SYSTEM',
      eventType: 'Hospital Registered',
      title: `Hospital Registered: ${name} (${registrationId})`,
      isSimulated: false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${name} (${registrationId}, ${hospitalType}) in ${city}, ${stateName} registered with ${availGen}/${totalGen} General and ${availIcu}/${totalIcu} ICU beds.`,
        'Hospital Staff': `Facility profile ${registrationId} (${name}) is active in Module 3 Bed Management.`,
      },
      metadata: {
        hospitalId: registrationId,
        hospitalName: name,
        hospitalAvailabilitySummary: `${availIcu}/${totalIcu} ICU · ${availGen}/${totalGen} General`,
        triggerModule: 'Module 3: Hospital Bed Availability',
        newStatus: 'SYSTEM',
        targetModule: 'beds',
      },
    });

    const created = getAllHospitals().find((h) => h.id === registrationId)!;
    res.status(201).json({ hospital: created, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/hospitals/:id', (req, res) => {
  try {
    const { id } = req.params;
    const hospital = getAllHospitals().find((h) => h.id === id);
    if (!hospital) {
      res.status(404).json({ error: 'Hospital not found.' });
      return;
    }

    const {
      totalGeneralBeds,
      availableGeneralBeds,
      reservedGeneralBeds,
      totalIcuBeds,
      availableIcuBeds,
      reservedIcuBeds,
      acceptanceStatus,
      emergencyStatus,
      receivingCapability,
      staffIdentifier,
      specialistsAvailable,
      specialistAvailabilityStatus,
      capabilityFlags,
    } = req.body as {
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
    };

    const nextTotalGen =
      totalGeneralBeds !== undefined ? Number(totalGeneralBeds) : hospital.totalGeneralBeds;
    const nextAvailGen =
      availableGeneralBeds !== undefined
        ? Number(availableGeneralBeds)
        : hospital.availableGeneralBeds;
    const nextResGen =
      reservedGeneralBeds !== undefined
        ? Number(reservedGeneralBeds)
        : hospital.reservedGeneralBeds;

    const nextTotalIcu =
      totalIcuBeds !== undefined ? Number(totalIcuBeds) : hospital.totalIcuBeds;
    const nextAvailIcu =
      availableIcuBeds !== undefined ? Number(availableIcuBeds) : hospital.availableIcuBeds;
    const nextResIcu =
      reservedIcuBeds !== undefined ? Number(reservedIcuBeds) : hospital.reservedIcuBeds;

    const numericFields = [
      nextTotalGen,
      nextAvailGen,
      nextResGen,
      nextTotalIcu,
      nextAvailIcu,
      nextResIcu,
    ];
    if (numericFields.some((val) => !Number.isInteger(val) || val < 0)) {
      res.status(400).json({
        error: 'All bed counts must be non-negative whole numbers.',
      });
      return;
    }

    if (nextAvailGen > nextTotalGen) {
      res.status(400).json({
        error: `Available General Beds (${nextAvailGen}) cannot exceed Total General Beds (${nextTotalGen}).`,
      });
      return;
    }
    if (nextAvailGen + nextResGen > nextTotalGen) {
      res.status(400).json({
        error: `Available + Reserved General Beds (${nextAvailGen + nextResGen}) cannot exceed Total General Beds (${nextTotalGen}).`,
      });
      return;
    }
    if (nextAvailIcu > nextTotalIcu) {
      res.status(400).json({
        error: `Available ICU Beds (${nextAvailIcu}) cannot exceed Total ICU Beds (${nextTotalIcu}).`,
      });
      return;
    }
    if (nextAvailIcu + nextResIcu > nextTotalIcu) {
      res.status(400).json({
        error: `Available + Reserved ICU Beds (${nextAvailIcu + nextResIcu}) cannot exceed Total ICU Beds (${nextTotalIcu}).`,
      });
      return;
    }

    let nextAcceptance: AcceptanceStatus = hospital.acceptanceStatus;
    if (emergencyStatus !== undefined) {
      if (emergencyStatus === 'Available') nextAcceptance = 'Accepting';
      else if (emergencyStatus === 'Busy') nextAcceptance = 'Conditional';
      else if (emergencyStatus === 'Unavailable') nextAcceptance = 'Diverting';
      else {
        res.status(400).json({ error: 'Invalid emergency department status.' });
        return;
      }
    } else if (acceptanceStatus !== undefined) {
      if (!['Accepting', 'Conditional', 'Diverting'].includes(acceptanceStatus)) {
        res.status(400).json({ error: 'Invalid acceptance status.' });
        return;
      }
      nextAcceptance = acceptanceStatus;
    }

    const prevFlags = deriveHospitalCapabilityFlags(hospital);
    const nextFlags: HospitalCapabilityFlags = capabilityFlags
      ? { ...prevFlags, ...capabilityFlags }
      : prevFlags;

    const nextFacilitiesSet = new Set<string>(
      hospital.facilities.filter(
        (f) =>
          ![
            'Cardiac ICU',
            'Neuro ICU',
            'Stroke Center',
            'Dialysis Unit',
            'Trauma Level I',
            'CT/MRI 24x7',
            'Ventilator ICU',
            'Surgical ER',
            'Burn Unit',
            'Obstetric ER',
            'Pediatric ICU',
          ].includes(f)
      )
    );
    if (nextFlags.icuAvailable || nextFlags.ventilatorAvailable) nextFacilitiesSet.add('Ventilator ICU');
    if (nextFlags.cardiacIcu) nextFacilitiesSet.add('Cardiac ICU');
    if (nextFlags.neuroIcu) {
      nextFacilitiesSet.add('Neuro ICU');
      nextFacilitiesSet.add('Stroke Center');
    }
    if (nextFlags.dialysisFacility) nextFacilitiesSet.add('Dialysis Unit');
    if (nextFlags.traumaCentre) nextFacilitiesSet.add('Trauma Level I');
    if (nextFlags.ctScan || nextFlags.mriFacility) nextFacilitiesSet.add('CT/MRI 24x7');
    if (nextFlags.emergencySurgery) nextFacilitiesSet.add('Surgical ER');
    if (nextFlags.burnUnit) nextFacilitiesSet.add('Burn Unit');
    if (nextFlags.obstetricsEmergency) nextFacilitiesSet.add('Obstetric ER');
    if (nextFlags.pediatricIcu) nextFacilitiesSet.add('Pediatric ICU');
    const nextFacilities = capabilityFlags ? Array.from(nextFacilitiesSet) : hospital.facilities;

    const nextSpecialists: MedicalSpecialty[] = Array.isArray(specialistsAvailable)
      ? Array.from(
          new Set(
            specialistsAvailable.filter((s): s is MedicalSpecialty =>
              ALL_MEDICAL_SPECIALTIES.includes(s)
            )
          )
        )
      : hospital.specialistsAvailable ?? deriveHospitalSpecialists({ ...hospital, capabilityFlags: nextFlags });

    const nextSpecStatus: Partial<Record<MedicalSpecialty, SpecialistAvailabilityState>> = {
      ...(hospital.specialistAvailabilityStatus ?? {}),
    };
    if (specialistAvailabilityStatus) {
      for (const [k, v] of Object.entries(specialistAvailabilityStatus)) {
        if (
          ALL_MEDICAL_SPECIALTIES.includes(k as MedicalSpecialty) &&
          ['Available', 'On Call', 'Unavailable'].includes(String(v))
        ) {
          nextSpecStatus[k as MedicalSpecialty] = v as SpecialistAvailabilityState;
          if (v !== 'Unavailable' && !nextSpecialists.includes(k as MedicalSpecialty)) {
            nextSpecialists.push(k as MedicalSpecialty);
          }
        }
      }
    }

    const nextCap = receivingCapability ?? hospital.receivingCapability;
    const cleanStaffLabel =
      typeof staffIdentifier === 'string' && staffIdentifier.trim()
        ? staffIdentifier.trim().slice(0, 60)
        : 'Hospital Staff (Demo Mode)';
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE hospitals
      SET total_general_beds = ?, available_general_beds = ?, reserved_general_beds = ?,
          total_icu_beds = ?, available_icu_beds = ?, reserved_icu_beds = ?,
          acceptance_status = ?, receiving_capability = ?, facilities = ?,
          specialists_available = ?, specialist_availability_status = ?, capability_flags = ?,
          last_updated = ?
      WHERE id = ?
    `).run(
      nextTotalGen,
      nextAvailGen,
      nextResGen,
      nextTotalIcu,
      nextAvailIcu,
      nextResIcu,
      nextAcceptance,
      nextCap,
      JSON.stringify(nextFacilities),
      JSON.stringify(nextSpecialists),
      JSON.stringify(nextSpecStatus),
      JSON.stringify(nextFlags),
      nowIso,
      id
    );

    addHospitalBedHistory({
      hospitalId: id,
      hospitalName: hospital.name,
      prevAvailableGeneral: hospital.availableGeneralBeds,
      prevTotalGeneral: hospital.totalGeneralBeds,
      prevAvailableIcu: hospital.availableIcuBeds,
      prevTotalIcu: hospital.totalIcuBeds,
      prevAcceptanceStatus: hospital.acceptanceStatus,
      newAvailableGeneral: nextAvailGen,
      newTotalGeneral: nextTotalGen,
      newAvailableIcu: nextAvailIcu,
      newTotalIcu: nextTotalIcu,
      newAcceptanceStatus: nextAcceptance,
      staffIdentifier: cleanStaffLabel,
      updatedAt: nowIso,
    });

    addNotification({
      requestId: null,
      hospitalId: id,
      severity: nextAvailIcu === 0 || nextAcceptance === 'Diverting' ? 'warning' : 'info',
      title: `Bed & Specialty Availability Updated: ${hospital.name}`,
      message: `General: ${nextAvailGen}/${nextTotalGen} open · ICU: ${nextAvailIcu}/${nextTotalIcu} open · ED: ${nextAcceptance}.`,
    });

    const capacityChanged =
      nextAvailGen !== hospital.availableGeneralBeds ||
      nextTotalGen !== hospital.totalGeneralBeds ||
      nextAvailIcu !== hospital.availableIcuBeds ||
      nextTotalIcu !== hospital.totalIcuBeds ||
      nextAcceptance !== hospital.acceptanceStatus ||
      Boolean(specialistsAvailable || specialistAvailabilityStatus || capabilityFlags);

    if (capacityChanged) {
      const becameUnavailable =
        nextAcceptance === 'Diverting' || (nextAvailGen === 0 && nextAvailIcu === 0);
      emitAutomatedAlertsForRoles({
        baseEventKey: `HOSP-BEDS:${id}:${nextAvailGen}-${nextTotalGen}-${nextAvailIcu}-${nextTotalIcu}-${nextAcceptance}:${nowIso}`,
        hospitalId: id,
        category: 'Hospital',
        priority: becameUnavailable ? 'Critical' : nextAvailIcu === 0 ? 'High' : 'Normal',
        statusTrigger: 'AVAILABILITY UPDATED',
        eventType: becameUnavailable
          ? 'Hospital Availability Unavailable'
          : 'Hospital Availability Updated',
        title: becameUnavailable
          ? `Hospital Unavailable / Diverting: ${hospital.name}`
          : `Hospital Availability Updated: ${hospital.name}`,
        isSimulated: hospital.isDemo !== false,
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `${hospital.name} (${id}) updated by ${cleanStaffLabel}: ${nextAvailGen}/${nextTotalGen} General, ${nextAvailIcu}/${nextTotalIcu} ICU · ED Status: ${nextAcceptance}.`,
          'Hospital Staff': `Bed & specialty capabilities saved for ${hospital.name}: ${nextAvailGen}/${nextTotalGen} General, ${nextAvailIcu}/${nextTotalIcu} ICU (${nextAcceptance}).`,
        },
        metadata: {
          hospitalId: id,
          hospitalName: hospital.name,
          hospitalResponseStatus: nextAcceptance,
          hospitalAvailabilitySummary: `${nextAvailIcu}/${nextTotalIcu} ICU · ${nextAvailGen}/${nextTotalGen} General`,
          triggerModule: 'Module 3: Hospital Bed Availability',
          previousStatus: hospital.acceptanceStatus,
          newStatus: 'AVAILABILITY UPDATED',
          targetModule: 'beds',
        },
      });
    }

    const updatedHospital = getAllHospitals().find((h) => h.id === id)!;
    res.json({ hospital: updatedHospital, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/simulate-tick', (_req, res) => {
  try {
    const ambulances = getAllAmbulances();
    const requests = getAllRequests();
    const hospitals = getAllHospitals();
    const nowIso = new Date().toISOString();

    for (const amb of ambulances) {
      if (!amb.assignedRequestId) continue;
      const reqItem = requests.find((r) => r.id === amb.assignedRequestId);
      if (!reqItem || reqItem.stage >= 7) continue;

      let targetLat = reqItem.lat;
      let targetLng = reqItem.lng;

      if (reqItem.stage >= 4 && reqItem.selectedHospitalId) {
        const hosp = hospitals.find((h) => h.id === reqItem.selectedHospitalId);
        if (hosp) {
          targetLat = hosp.lat;
          targetLng = hosp.lng;
        }
      }

      const dLat = targetLat - amb.lat;
      const dLng = targetLng - amb.lng;
      const nextLat = amb.lat + dLat * 0.25;
      const nextLng = amb.lng + dLng * 0.25;
      const distKm = haversineKm(nextLat, nextLng, targetLat, targetLng);
      const nextEta = Math.max(1, estimateUrbanTravelMinutes(distKm));

      db.prepare(`UPDATE ambulances SET lat = ?, lng = ?, last_updated = ? WHERE id = ?`).run(
        nextLat,
        nextLng,
        nowIso,
        amb.id
      );
      db.prepare(`UPDATE emergency_requests SET eta_minutes = ?, distance_km = ?, updated_at = ? WHERE id = ?`).run(
        nextEta,
        distKm,
        nowIso,
        reqItem.id
      );
    }

    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/route', async (req, res) => {
  try {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);

    if ([fromLat, fromLng, toLat, toLng].some((v) => Number.isNaN(v))) {
      res.status(400).json({ error: 'Valid fromLat, fromLng, toLat, toLng coordinates are required.' });
      return;
    }

    const route = await computeRoute(fromLat, fromLng, toLat, toLng);
    res.json(route);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/notifications/read-all', (_req, res) => {
  try {
    db.prepare('UPDATE notifications SET read = 1').run();
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/demo/reset', (_req, res) => {
  try {
    seedDemoData();
    backfillPatientsFromRequests();
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

const ALLOWED_MODULE4_SEVERITIES: SeverityLevel[] = ['Critical', 'High', 'Moderate', 'Low'];
const ALLOWED_MODULE4_BEDS: RequiredBedOption[] = [
  'General Bed',
  'ICU Bed',
  'Emergency Stabilization',
  'No Specific Bed Requirement',
];
const ALLOWED_MODULE4_FACILITIES: RequiredFacilityOption[] = [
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
const ALLOWED_WORKFLOW_RESPONSES: HospitalAcceptanceWorkflowStatus[] = [
  'Acceptance Pending',
  'Accepted',
  'Rejected',
  'Unable to Contact',
];

app.post('/api/module4/evaluate', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      patientName?: unknown;
      patientLat?: unknown;
      patientLng?: unknown;
      locationLabel?: unknown;
      emergencyType?: unknown;
      severity?: unknown;
      requiredSpecialty?: unknown;
      requiredBedType?: unknown;
      requiredFacilities?: unknown;
    };

    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      res.status(400).json({ error: 'A valid requestId is required for evaluation.' });
      return;
    }

    const requestId = body.requestId.trim();
    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    if (
      body.severity !== undefined &&
      (typeof body.severity !== 'string' ||
        !ALLOWED_MODULE4_SEVERITIES.includes(body.severity as SeverityLevel))
    ) {
      res.status(400).json({ error: 'Invalid severity level supplied.' });
      return;
    }

    if (
      body.requiredBedType !== undefined &&
      (typeof body.requiredBedType !== 'string' ||
        !ALLOWED_MODULE4_BEDS.includes(body.requiredBedType as RequiredBedOption))
    ) {
      res.status(400).json({ error: 'Invalid required bed type supplied.' });
      return;
    }

    let validatedSpecialty: MedicalSpecialty | undefined;
    if (body.requiredSpecialty !== undefined) {
      if (
        typeof body.requiredSpecialty !== 'string' ||
        !ALL_MEDICAL_SPECIALTIES.includes(body.requiredSpecialty as MedicalSpecialty)
      ) {
        res.status(400).json({ error: 'Invalid required medical specialty supplied.' });
        return;
      }
      validatedSpecialty = body.requiredSpecialty as MedicalSpecialty;
    }

    let validatedFacilities: RequiredFacilityOption[] | undefined;
    if (body.requiredFacilities !== undefined) {
      if (!Array.isArray(body.requiredFacilities)) {
        res.status(400).json({ error: 'requiredFacilities must be an array.' });
        return;
      }
      for (const item of body.requiredFacilities) {
        if (
          typeof item !== 'string' ||
          !ALLOWED_MODULE4_FACILITIES.includes(item as RequiredFacilityOption)
        ) {
          res.status(400).json({ error: `Unsupported facility requirement: ${String(item)}` });
          return;
        }
      }
      validatedFacilities = Array.from(new Set(body.requiredFacilities)) as RequiredFacilityOption[];
    }

    if (
      body.patientLat !== undefined &&
      body.patientLat !== null &&
      typeof body.patientLat !== 'number'
    ) {
      res.status(400).json({ error: 'patientLat must be numeric or null.' });
      return;
    }
    if (
      body.patientLng !== undefined &&
      body.patientLng !== null &&
      typeof body.patientLng !== 'number'
    ) {
      res.status(400).json({ error: 'patientLng must be numeric or null.' });
      return;
    }

    const result = await evaluateHospitalsForRequirements({
      request,
      patientName: typeof body.patientName === 'string' ? body.patientName.slice(0, 100) : undefined,
      patientLat: body.patientLat as number | null | undefined,
      patientLng: body.patientLng as number | null | undefined,
      locationLabel:
        typeof body.locationLabel === 'string' ? body.locationLabel.slice(0, 160) : undefined,
      emergencyType:
        typeof body.emergencyType === 'string' ? body.emergencyType.slice(0, 80) : undefined,
      severity: body.severity as SeverityLevel | undefined,
      requiredSpecialty: validatedSpecialty,
      requiredBedType: body.requiredBedType as RequiredBedOption | undefined,
      requiredFacilities: validatedFacilities,
      hospitals: getAllHospitals(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/acceptance-requests', (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      hospitalId?: unknown;
      patientName?: unknown;
      emergencyType?: unknown;
      severity?: unknown;
      requiredBedType?: unknown;
      requiredFacilities?: unknown;
    };

    if (
      typeof body.requestId !== 'string' ||
      !body.requestId.trim() ||
      typeof body.hospitalId !== 'string' ||
      !body.hospitalId.trim()
    ) {
      res.status(400).json({ error: 'requestId and hospitalId are required.' });
      return;
    }

    const request = getAllRequests().find((r) => r.id === body.requestId!.toString().trim());
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const hospital = getAllHospitals().find((h) => h.id === body.hospitalId!.toString().trim());
    if (!hospital) {
      res.status(404).json({ error: 'Hospital not found.' });
      return;
    }

    const severity: SeverityLevel =
      typeof body.severity === 'string' &&
      ALLOWED_MODULE4_SEVERITIES.includes(body.severity as SeverityLevel)
        ? (body.severity as SeverityLevel)
        : request.severity;

    const requiredBedType: RequiredBedOption =
      typeof body.requiredBedType === 'string' &&
      ALLOWED_MODULE4_BEDS.includes(body.requiredBedType as RequiredBedOption)
        ? (body.requiredBedType as RequiredBedOption)
        : request.requiredBedType === 'ICU'
          ? 'ICU Bed'
          : 'General Bed';

    const requiredFacilities: RequiredFacilityOption[] = Array.isArray(body.requiredFacilities)
      ? (body.requiredFacilities.filter(
          (f): f is RequiredFacilityOption =>
            typeof f === 'string' && ALLOWED_MODULE4_FACILITIES.includes(f as RequiredFacilityOption)
        ) as RequiredFacilityOption[])
      : ['Emergency Department'];

    const patientName =
      typeof body.patientName === 'string' && body.patientName.trim()
        ? body.patientName.trim().slice(0, 100)
        : request.patientName;

    const emergencyType =
      typeof body.emergencyType === 'string' && body.emergencyType.trim()
        ? body.emergencyType.trim().slice(0, 80)
        : request.emergencyType;

    const nowIso = new Date().toISOString();
    const acceptanceRequest = createOrUpdateAcceptanceRequest({
      requestId: request.id,
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      patientName,
      emergencyType,
      severity,
      requiredBedType,
      requiredFacilities:
        requiredFacilities.length > 0 ? requiredFacilities : ['Emergency Department'],
      status: 'Acceptance Requested',
      requestedAt: nowIso,
    });

    const updatedTimeline = [...request.timeline];
    const nextStage = Math.max(request.stage, 5);
    if (request.stage < 5) {
      updatedTimeline.push({
        stage: 5,
        label: getStageLabel(5),
        timestamp: nowIso,
        actor: 'Smart Recommendation Desk',
        note: `Acceptance requested from ${hospital.name} for ${requiredBedType} (demo workflow — awaiting confirmation).`,
      });
    }

    db.prepare(`
      UPDATE emergency_requests
      SET selected_hospital_id = ?, hospital_acceptance_confirmed = 0, stage = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(hospital.id, nextStage, nowIso, JSON.stringify(updatedTimeline), request.id);

    addNotification({
      requestId: request.id,
      hospitalId: hospital.id,
      severity: 'info',
      title: `Acceptance Requested: ${hospital.name}`,
      message: `Demonstration workflow: requested ${requiredBedType} acceptance for ${patientName} (${request.id}). Awaiting hospital staff response.`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `HOSP-REQ:${acceptanceRequest.id}:${nowIso}`,
      requestId: request.id,
      hospitalId: hospital.id,
      category: 'Hospital',
      priority: severity === 'Critical' ? 'High' : 'Normal',
      statusTrigger: 'PENDING',
      eventType: 'Hospital Acceptance Pending',
      title: `Acceptance Requested from ${hospital.name} (${request.id})`,
      isSimulated: hospital.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `Sent acceptance request to ${hospital.name} for ${patientName} (${request.id}, ${requiredBedType}). Status: Acceptance Requested.`,
        'Hospital Staff': `Incoming emergency request ${request.id}: ${patientName} (${severity} ${emergencyType}, needs ${requiredBedType}). Please respond in Module 4.`,
        'Patient / Requester': `Hospital intake request sent to ${hospital.name} for ${request.id}. Awaiting confirmation.`,
      },
      metadata: {
        patientName,
        emergencyType,
        severity,
        hospitalId: hospital.id,
        hospitalName: hospital.name,
        hospitalResponseStatus: 'Acceptance Requested',
        confirmedBedType: requiredBedType,
        hospitalAvailabilitySummary: `${hospital.availableIcuBeds}/${hospital.totalIcuBeds} ICU · ${hospital.availableGeneralBeds}/${hospital.totalGeneralBeds} General`,
        triggerModule: 'Module 4: Smart Hospital Recommendation',
        newStatus: 'PENDING',
        targetModule: 'recommendations',
      },
    });

    res.status(201).json({ acceptanceRequest, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/acceptance-requests/:id/respond', (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body ?? {}) as {
      status?: unknown;
      respondedBy?: unknown;
      responseNote?: unknown;
    };

    if (
      typeof body.status !== 'string' ||
      !ALLOWED_WORKFLOW_RESPONSES.includes(body.status as HospitalAcceptanceWorkflowStatus)
    ) {
      res.status(400).json({
        error:
          'status must be one of Acceptance Pending, Accepted, Rejected, or Unable to Contact.',
      });
      return;
    }

    const previous = getAllHospitalAcceptanceRequests().find((a) => a.id === id);
    if (!previous) {
      res.status(404).json({ error: 'Hospital acceptance request not found.' });
      return;
    }

    const nextStatus = body.status as HospitalAcceptanceWorkflowStatus;
    const respondedBy =
      typeof body.respondedBy === 'string' && body.respondedBy.trim()
        ? body.respondedBy.trim().slice(0, 80)
        : 'Hospital ER Desk (Demo Workflow)';
    const responseNote =
      typeof body.responseNote === 'string' && body.responseNote.trim()
        ? body.responseNote.trim().slice(0, 300)
        : null;
    const nowIso = new Date().toISOString();

    const updated = updateHospitalAcceptanceRequestStatus(
      id,
      nextStatus,
      respondedBy,
      responseNote,
      nowIso
    );
    if (!updated) {
      res.status(404).json({ error: 'Hospital acceptance request not found.' });
      return;
    }

    const request = getAllRequests().find((r) => r.id === updated.requestId);
    const hospital = getAllHospitals().find((h) => h.id === updated.hospitalId);

    if (request && hospital) {
      const updatedTimeline = [...request.timeline];

      if (nextStatus === 'Accepted') {
        const nextStage = Math.max(request.stage, 6);
        if (request.stage < 6) {
          updatedTimeline.push({
            stage: 6,
            label: getStageLabel(6),
            timestamp: nowIso,
            actor: respondedBy,
            note:
              responseNote ||
              `${hospital.name} confirmed acceptance for ${updated.requiredBedType} (demo workflow).`,
          });
        }

        db.prepare(`
          UPDATE emergency_requests
          SET selected_hospital_id = ?, hospital_acceptance_confirmed = 1, stage = ?, updated_at = ?, timeline = ?
          WHERE id = ?
        `).run(hospital.id, nextStage, nowIso, JSON.stringify(updatedTimeline), request.id);

        if (previous.status !== 'Accepted') {
          if (updated.requiredBedType === 'ICU Bed' && hospital.availableIcuBeds > 0) {
            db.prepare(`
              UPDATE hospitals
              SET available_icu_beds = available_icu_beds - 1, reserved_icu_beds = reserved_icu_beds + 1, last_updated = ?
              WHERE id = ?
            `).run(nowIso, hospital.id);
            addHospitalBedHistory({
              hospitalId: hospital.id,
              hospitalName: hospital.name,
              prevAvailableGeneral: hospital.availableGeneralBeds,
              prevTotalGeneral: hospital.totalGeneralBeds,
              prevAvailableIcu: hospital.availableIcuBeds,
              prevTotalIcu: hospital.totalIcuBeds,
              prevAcceptanceStatus: hospital.acceptanceStatus,
              newAvailableGeneral: hospital.availableGeneralBeds,
              newTotalGeneral: hospital.totalGeneralBeds,
              newAvailableIcu: hospital.availableIcuBeds - 1,
              newTotalIcu: hospital.totalIcuBeds,
              newAcceptanceStatus: hospital.acceptanceStatus,
              staffIdentifier: respondedBy,
              updatedAt: nowIso,
            });
          } else if (
            (updated.requiredBedType === 'General Bed' ||
              updated.requiredBedType === 'Emergency Stabilization') &&
            hospital.availableGeneralBeds > 0
          ) {
            db.prepare(`
              UPDATE hospitals
              SET available_general_beds = available_general_beds - 1, reserved_general_beds = reserved_general_beds + 1, last_updated = ?
              WHERE id = ?
            `).run(nowIso, hospital.id);
            addHospitalBedHistory({
              hospitalId: hospital.id,
              hospitalName: hospital.name,
              prevAvailableGeneral: hospital.availableGeneralBeds,
              prevTotalGeneral: hospital.totalGeneralBeds,
              prevAvailableIcu: hospital.availableIcuBeds,
              prevTotalIcu: hospital.totalIcuBeds,
              prevAcceptanceStatus: hospital.acceptanceStatus,
              newAvailableGeneral: hospital.availableGeneralBeds - 1,
              newTotalGeneral: hospital.totalGeneralBeds,
              newAvailableIcu: hospital.availableIcuBeds,
              newTotalIcu: hospital.totalIcuBeds,
              newAcceptanceStatus: hospital.acceptanceStatus,
              staffIdentifier: respondedBy,
              updatedAt: nowIso,
            });
          }
        }

        addNotification({
          requestId: request.id,
          hospitalId: hospital.id,
          severity: 'success',
          title: `Hospital Acceptance Confirmed: ${hospital.name}`,
          message: `${respondedBy} accepted ${updated.patientName} (${request.id}) for ${updated.requiredBedType}.`,
        });

        recordTrackingMilestone({
          requestId: request.id,
          milestoneKey: 'hospital_identified',
          stepNumber: 3,
          title: 'Suitable Hospital Identified',
          actor: respondedBy,
          details: `${hospital.name} confirmed acceptance for ${updated.requiredBedType}.`,
          timestamp: nowIso,
        });

        if (previous.status !== 'Accepted') {
          const refreshedHosp = getAllHospitals().find((h) => h.id === hospital.id) ?? hospital;
          emitAutomatedAlertsForRoles({
            baseEventKey: `HOSP-RESP:${updated.id}:Accepted`,
            requestId: request.id,
            hospitalId: hospital.id,
            ambulanceId: request.assignedAmbulanceId,
            category: 'Hospital',
            priority: 'Normal',
            statusTrigger: 'ACCEPTED',
            eventType: 'Hospital Acceptance Confirmed',
            title: `Hospital Accepted: ${hospital.name} (${request.id})`,
            isSimulated: hospital.isDemo !== false,
            createdAt: nowIso,
            messageByRole: {
              Coordinator: `${hospital.name} ACCEPTED ${updated.patientName} (${request.id}) with ${updated.requiredBedType}. Remaining open: ${refreshedHosp.availableIcuBeds} ICU / ${refreshedHosp.availableGeneralBeds} General.`,
              'Hospital Staff': `Acceptance recorded for ${request.id} (${updated.patientName}, ${updated.requiredBedType}) by ${respondedBy}.`,
              Driver: `Destination hospital confirmed for ${request.id}: ${hospital.name}.`,
              'Patient / Requester': `${hospital.name} accepted emergency intake for ${request.id} (${updated.requiredBedType} ready).`,
            },
            metadata: {
              patientName: updated.patientName,
              emergencyType: updated.emergencyType,
              severity: updated.severity,
              hospitalId: hospital.id,
              hospitalName: hospital.name,
              hospitalResponseStatus: 'Accepted',
              confirmedBedType: updated.requiredBedType,
              hospitalAvailabilitySummary: `${refreshedHosp.availableIcuBeds}/${refreshedHosp.totalIcuBeds} ICU · ${refreshedHosp.availableGeneralBeds}/${refreshedHosp.totalGeneralBeds} General`,
              triggerModule: 'Module 4: Smart Hospital Recommendation',
              previousStatus: previous.status,
              newStatus: 'ACCEPTED',
              targetModule: 'recommendations',
            },
          });
        }
      } else if (nextStatus === 'Rejected' || nextStatus === 'Unable to Contact') {
        if (request.selectedHospitalId === hospital.id) {
          db.prepare(`
            UPDATE emergency_requests
            SET hospital_acceptance_confirmed = 0, updated_at = ?
            WHERE id = ?
          `).run(nowIso, request.id);
        }
        addNotification({
          requestId: request.id,
          hospitalId: hospital.id,
          severity: 'warning',
          title: `Acceptance ${nextStatus}: ${hospital.name}`,
          message: `${hospital.name} marked ${nextStatus} for ${updated.patientName} (${request.id}).${responseNote ? ` Note: ${responseNote}` : ''}`,
        });

        if (previous.status !== nextStatus) {
          const isReject = nextStatus === 'Rejected';
          emitAutomatedAlertsForRoles({
            baseEventKey: `HOSP-RESP:${updated.id}:${nextStatus}`,
            requestId: request.id,
            hospitalId: hospital.id,
            ambulanceId: request.assignedAmbulanceId,
            category: 'Hospital',
            priority: isReject ? 'Critical' : 'High',
            statusTrigger: isReject ? 'REJECTED' : 'UNABLE TO ACCEPT',
            eventType: isReject ? 'Hospital Rejection Alert' : 'Hospital Unable to Accept',
            title: isReject
              ? `Hospital Rejected Request: ${hospital.name} (${request.id})`
              : `Hospital Unable to Accept: ${hospital.name} (${request.id})`,
            isSimulated: hospital.isDemo !== false,
            createdAt: nowIso,
            messageByRole: {
              Coordinator: `${hospital.name} marked ${nextStatus} for ${updated.patientName} (${request.id}).${responseNote ? ` Reason: ${responseNote}` : ''} Select an alternate hospital in Module 4.`,
              'Hospital Staff': `${hospital.name} logged ${nextStatus} response for ${request.id} (${respondedBy}).`,
              'Patient / Requester': `${hospital.name} could not confirm intake for ${request.id}; coordinator is selecting another suitable hospital.`,
            },
            metadata: {
              patientName: updated.patientName,
              emergencyType: updated.emergencyType,
              severity: updated.severity,
              hospitalId: hospital.id,
              hospitalName: hospital.name,
              hospitalResponseStatus: nextStatus,
              hospitalAvailabilitySummary: `${hospital.availableIcuBeds}/${hospital.totalIcuBeds} ICU · ${hospital.availableGeneralBeds}/${hospital.totalGeneralBeds} General`,
              triggerModule: 'Module 4: Smart Hospital Recommendation',
              previousStatus: previous.status,
              newStatus: isReject ? 'REJECTED' : 'UNABLE TO ACCEPT',
              targetModule: 'recommendations',
            },
          });
        }
      } else {
        if (request.selectedHospitalId === hospital.id) {
          db.prepare(`
            UPDATE emergency_requests
            SET hospital_acceptance_confirmed = 0, updated_at = ?
            WHERE id = ?
          `).run(nowIso, request.id);
        }
        if (previous.status !== nextStatus) {
          emitAutomatedAlertsForRoles({
            baseEventKey: `HOSP-RESP:${updated.id}:Pending:${nowIso}`,
            requestId: request.id,
            hospitalId: hospital.id,
            category: 'Hospital',
            priority: 'High',
            statusTrigger: 'PENDING',
            eventType: 'Hospital Response Pending',
            title: `Hospital Response Pending: ${hospital.name} (${request.id})`,
            isSimulated: hospital.isDemo !== false,
            createdAt: nowIso,
            messageByRole: {
              Coordinator: `${hospital.name} marked Acceptance Pending for ${updated.patientName} (${request.id}).`,
              'Hospital Staff': `Acceptance Pending logged for ${request.id} at ${hospital.name}.`,
              'Patient / Requester': `${hospital.name} response is pending for ${request.id}.`,
            },
            metadata: {
              patientName: updated.patientName,
              hospitalId: hospital.id,
              hospitalName: hospital.name,
              hospitalResponseStatus: 'Acceptance Pending',
              triggerModule: 'Module 4: Smart Hospital Recommendation',
              previousStatus: previous.status,
              newStatus: 'PENDING',
              targetModule: 'recommendations',
            },
          });
        }
      }
    }

    res.json({ acceptanceRequest: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

const ALLOWED_AMBULANCE_TYPES: AmbulanceType[] = [
  'Basic Life Support',
  'Advanced Life Support',
  'Critical Care Ambulance',
  'Neonatal Ambulance',
  'ALS (Advanced Life Support)',
  'BLS (Basic Life Support)',
  'MICU (Mobile ICU)',
  'Cardiac Care Unit',
  'ICU Ambulance',
  'Patient Transport',
];

const ALLOWED_REGISTRATION_AMBULANCE_STATUSES: AmbulanceStatus[] = [
  'Available',
  'Busy',
  'Out of Service',
];

const ALLOWED_AMBULANCE_STATUSES: AmbulanceStatus[] = [
  'Available',
  'Assigned',
  'On the Way',
  'At Patient Location',
  'Transporting Patient',
  'En Route to Patient',
  'Transporting',
  'At Hospital',
  'Busy',
  'Out of Service',
  'Maintenance',
];

const ALLOWED_AMBULANCE_EQUIPMENT: AmbulanceEquipmentOption[] = [
  'Oxygen Support',
  'Ventilator Support',
  'Defibrillator',
  'Basic Emergency Equipment',
  'ICU Support',
];

app.post('/api/ambulances', (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim().toUpperCase() : '';
    const regNum =
      typeof body.vehicleRegistrationNumber === 'string'
        ? body.vehicleRegistrationNumber.trim().toUpperCase()
        : '';
    const ambType = typeof body.type === 'string' ? body.type.trim() : '';
    const vehicleModel = typeof body.vehicleModel === 'string' ? body.vehicleModel.trim() : '';
    const operatingProvider =
      typeof body.operatingProvider === 'string' ? body.operatingProvider.trim() : '';
    const contactNumber = typeof body.contactNumber === 'string' ? body.contactNumber.trim() : '';
    const driverName = typeof body.driverName === 'string' ? body.driverName.trim() : '';
    const driverId = typeof body.driverId === 'string' ? body.driverId.trim().toUpperCase() : '';
    const driverContactNumber =
      typeof body.driverContactNumber === 'string' ? body.driverContactNumber.trim() : '';
    const driverLicenseNumber =
      typeof body.driverLicenseNumber === 'string' ? body.driverLicenseNumber.trim() : '';
    const baseLocation = typeof body.baseLocation === 'string' ? body.baseLocation.trim() : '';
    const locationLabel =
      typeof body.locationLabel === 'string' && body.locationLabel.trim()
        ? body.locationLabel.trim()
        : baseLocation;
    const status = typeof body.status === 'string' ? body.status.trim() : 'Available';

    if (
      !id ||
      !regNum ||
      !ambType ||
      !vehicleModel ||
      !operatingProvider ||
      !contactNumber ||
      !driverName ||
      !driverId ||
      !driverContactNumber ||
      !baseLocation
    ) {
      res.status(400).json({
        error:
          'All required ambulance, driver, provider, and base location fields must be completed.',
      });
      return;
    }

    if (!ALLOWED_AMBULANCE_TYPES.includes(ambType as AmbulanceType)) {
      res.status(400).json({ error: 'Invalid ambulance type selected.' });
      return;
    }

    if (!ALLOWED_REGISTRATION_AMBULANCE_STATUSES.includes(status as AmbulanceStatus)) {
      res.status(400).json({
        error: 'Initial registration availability must be Available, Busy, or Out of Service.',
      });
      return;
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Valid geographic latitude (-90..90) and longitude (-180..180) are required.' });
      return;
    }

    const existingAmbulances = getAllAmbulances();
    if (existingAmbulances.some((a) => a.id.toUpperCase() === id)) {
      res.status(409).json({ error: `Duplicate Ambulance ID: ${id} is already registered.` });
      return;
    }
    if (
      existingAmbulances.some(
        (a) => (a.vehicleRegistrationNumber ?? '').toUpperCase() === regNum
      )
    ) {
      res.status(409).json({
        error: `Duplicate Vehicle Registration Number: ${regNum} is already registered.`,
      });
      return;
    }

    const equipment: AmbulanceEquipmentOption[] = Array.isArray(body.equipment)
      ? body.equipment.filter(
          (item): item is AmbulanceEquipmentOption =>
            typeof item === 'string' &&
            ALLOWED_AMBULANCE_EQUIPMENT.includes(item as AmbulanceEquipmentOption)
        )
      : [];

    if (equipment.length === 0) {
      res.status(400).json({ error: 'Select at least one equipment or medical support capability.' });
      return;
    }

    const category = normalizeAmbulanceCategory(ambType);
    const crewQualifications = Array.isArray(body.crewQualifications)
      ? body.crewQualifications
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .map((c) => c.trim().slice(0, 60))
      : category === 'Critical Care Ambulance'
        ? ['ACLS Cardiac Monitoring', 'Critical Care RN/Paramedic']
        : category === 'Neonatal Ambulance'
          ? ['Pediatric / Neonatal Transport Team', 'ALS Paramedic']
          : category === 'Advanced Life Support'
            ? ['ALS Paramedic', 'Cardiac Monitoring']
            : ['EMT Basic Crew'];
    const cardiacMonitoring =
      typeof body.cardiacMonitoring === 'boolean'
        ? body.cardiacMonitoring
        : equipment.includes('Defibrillator') || category !== 'Basic Life Support';
    const respiratorySupport =
      typeof body.respiratorySupport === 'boolean'
        ? body.respiratorySupport
        : equipment.includes('Ventilator Support') ||
          category === 'Critical Care Ambulance' ||
          category === 'Neonatal Ambulance';
    const neonatalIncubator =
      typeof body.neonatalIncubator === 'boolean'
        ? body.neonatalIncubator
        : category === 'Neonatal Ambulance';

    const nowIso = new Date().toISOString();
    const callsign = `${id} · ${ambType.split('(')[0].trim()}`;

    db.prepare(`
      INSERT INTO ambulances (
        id, callsign, driver_name, type, status, lat, lng, location_label, assigned_request_id, speed_kmh,
        vehicle_registration_number, vehicle_model, operating_provider, contact_number,
        driver_id, driver_contact_number, driver_license_number, equipment, base_location, last_updated, is_demo,
        crew_qualifications, cardiac_monitoring, respiratory_support, neonatal_incubator
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      id,
      callsign,
      driverName.slice(0, 80),
      ambType,
      status,
      lat,
      lng,
      locationLabel.slice(0, 140),
      regNum,
      vehicleModel.slice(0, 100),
      operatingProvider.slice(0, 100),
      contactNumber.slice(0, 40),
      driverId.slice(0, 40),
      driverContactNumber.slice(0, 40),
      driverLicenseNumber ? driverLicenseNumber.slice(0, 40) : null,
      JSON.stringify(Array.from(new Set(equipment))),
      baseLocation.slice(0, 140),
      nowIso,
      JSON.stringify(Array.from(new Set(crewQualifications))),
      cardiacMonitoring ? 1 : 0,
      respiratorySupport ? 1 : 0,
      neonatalIncubator ? 1 : 0
    );

    addNotification({
      requestId: null,
      hospitalId: null,
      severity: 'success',
      title: `Ambulance Registered: ${id}`,
      message: `${id} (${regNum}) operated by ${operatingProvider} added to the fleet (${status}).`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `AMB-REG:${id}`,
      ambulanceId: id,
      category: 'System',
      priority: 'Informational',
      statusTrigger: 'SYSTEM',
      eventType: 'Ambulance Registered',
      title: `Ambulance Unit Registered: ${id} (${regNum})`,
      isSimulated: false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `Ambulance ${id} (${regNum} · ${ambType}) with driver ${driverName} registered (${status}).`,
        Driver: `Driver ${driverName} assigned to unit ${id} (${regNum}, ${baseLocation}).`,
      },
      metadata: {
        ambulanceId: id,
        vehicleRegistrationNumber: regNum,
        ambulanceType: ambType,
        driverName,
        driverContactNumber,
        assignmentStatus: status,
        triggerModule: 'Module 5: Smart Ambulance Allocation',
        newStatus: 'SYSTEM',
        targetModule: 'ambulances',
      },
    });

    const created = getAllAmbulances().find((a) => a.id === id);
    res.status(201).json({ ambulance: created, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/ambulances/:id', (req, res) => {
  try {
    const { id } = req.params;
    const all = getAllAmbulances();
    const existing = all.find((a) => a.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Ambulance not found.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const activeAssignments = getAllAmbulanceAssignments().filter(
      (asn) =>
        asn.ambulanceId === id &&
        asn.driverAcceptanceStatus !== 'Rejected' &&
        asn.driverAcceptanceStatus !== 'Response Timeout' &&
        asn.trackingStage < 8
    );

    let nextStatus = existing.status;
    if (body.status !== undefined) {
      if (
        typeof body.status !== 'string' ||
        !ALLOWED_AMBULANCE_STATUSES.includes(body.status as AmbulanceStatus)
      ) {
        res.status(400).json({ error: 'Invalid ambulance availability status.' });
        return;
      }
      nextStatus = body.status as AmbulanceStatus;

      if (
        activeAssignments.length > 0 &&
        (nextStatus === 'Available' || nextStatus === 'Out of Service')
      ) {
        res.status(409).json({
          error: `Ambulance ${id} has an unresolved active assignment (${activeAssignments[0].id}). Complete or reject the assignment before marking ${nextStatus}.`,
        });
        return;
      }
    }

    const nextRegNum =
      typeof body.vehicleRegistrationNumber === 'string' && body.vehicleRegistrationNumber.trim()
        ? body.vehicleRegistrationNumber.trim().toUpperCase()
        : existing.vehicleRegistrationNumber ?? '';

    if (
      nextRegNum &&
      all.some(
        (a) =>
          a.id !== id &&
          (a.vehicleRegistrationNumber ?? '').toUpperCase() === nextRegNum
      )
    ) {
      res.status(409).json({
        error: `Duplicate Vehicle Registration Number: ${nextRegNum} belongs to another unit.`,
      });
      return;
    }

    const nextType =
      typeof body.type === 'string' && ALLOWED_AMBULANCE_TYPES.includes(body.type as AmbulanceType)
        ? (body.type as AmbulanceType)
        : existing.type;
    const nextModel =
      typeof body.vehicleModel === 'string' && body.vehicleModel.trim()
        ? body.vehicleModel.trim().slice(0, 100)
        : existing.vehicleModel ?? '';
    const nextProvider =
      typeof body.operatingProvider === 'string' && body.operatingProvider.trim()
        ? body.operatingProvider.trim().slice(0, 100)
        : existing.operatingProvider ?? '';
    const nextContact =
      typeof body.contactNumber === 'string' && body.contactNumber.trim()
        ? body.contactNumber.trim().slice(0, 40)
        : existing.contactNumber ?? '';
    const nextDriverName =
      typeof body.driverName === 'string' && body.driverName.trim()
        ? body.driverName.trim().slice(0, 80)
        : existing.driverName;
    const nextDriverId =
      typeof body.driverId === 'string' && body.driverId.trim()
        ? body.driverId.trim().toUpperCase().slice(0, 40)
        : existing.driverId ?? '';
    const nextDriverContact =
      typeof body.driverContactNumber === 'string' && body.driverContactNumber.trim()
        ? body.driverContactNumber.trim().slice(0, 40)
        : existing.driverContactNumber ?? '';
    const nextLicense =
      typeof body.driverLicenseNumber === 'string'
        ? body.driverLicenseNumber.trim().slice(0, 40) || null
        : existing.driverLicenseNumber ?? null;
    const nextLocationLabel =
      typeof body.locationLabel === 'string' && body.locationLabel.trim()
        ? body.locationLabel.trim().slice(0, 140)
        : existing.locationLabel;
    const nextBaseLocation =
      typeof body.baseLocation === 'string' && body.baseLocation.trim()
        ? body.baseLocation.trim().slice(0, 140)
        : existing.baseLocation ?? existing.locationLabel;

    let nextLat = existing.lat;
    let nextLng = existing.lng;
    if (body.lat !== undefined || body.lng !== undefined) {
      const pLat = Number(body.lat ?? existing.lat);
      const pLng = Number(body.lng ?? existing.lng);
      if (
        !Number.isFinite(pLat) ||
        !Number.isFinite(pLng) ||
        pLat < -90 ||
        pLat > 90 ||
        pLng < -180 ||
        pLng > 180
      ) {
        res.status(400).json({ error: 'Coordinates must be valid Latitude (-90..90) and Longitude (-180..180).' });
        return;
      }
      nextLat = pLat;
      nextLng = pLng;
    }

    const nextEquipment = Array.isArray(body.equipment)
      ? body.equipment.filter(
          (item): item is AmbulanceEquipmentOption =>
            typeof item === 'string' &&
            ALLOWED_AMBULANCE_EQUIPMENT.includes(item as AmbulanceEquipmentOption)
        )
      : existing.equipment ?? ['Basic Emergency Equipment'];

    const nextCrewQualifications = Array.isArray(body.crewQualifications)
      ? body.crewQualifications
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .map((c) => c.trim().slice(0, 60))
      : existing.crewQualifications ?? ['EMT / Paramedic Crew'];

    const nextCardiacMonitoring =
      typeof body.cardiacMonitoring === 'boolean'
        ? body.cardiacMonitoring
        : existing.cardiacMonitoring ??
          (nextEquipment.includes('Defibrillator') || normalizeAmbulanceCategory(nextType) !== 'Basic Life Support');

    const nextRespiratorySupport =
      typeof body.respiratorySupport === 'boolean'
        ? body.respiratorySupport
        : existing.respiratorySupport ??
          (nextEquipment.includes('Ventilator Support') ||
            normalizeAmbulanceCategory(nextType) === 'Critical Care Ambulance' ||
            normalizeAmbulanceCategory(nextType) === 'Neonatal Ambulance');

    const nextNeonatalIncubator =
      typeof body.neonatalIncubator === 'boolean'
        ? body.neonatalIncubator
        : existing.neonatalIncubator ??
          normalizeAmbulanceCategory(nextType) === 'Neonatal Ambulance';

    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE ambulances
      SET status = ?,
          type = ?,
          driver_name = ?,
          vehicle_registration_number = ?,
          vehicle_model = ?,
          operating_provider = ?,
          contact_number = ?,
          driver_id = ?,
          driver_contact_number = ?,
          driver_license_number = ?,
          location_label = ?,
          base_location = ?,
          lat = ?,
          lng = ?,
          equipment = ?,
          crew_qualifications = ?,
          cardiac_monitoring = ?,
          respiratory_support = ?,
          neonatal_incubator = ?,
          last_updated = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nextType,
      nextDriverName,
      nextRegNum,
      nextModel,
      nextProvider,
      nextContact,
      nextDriverId,
      nextDriverContact,
      nextLicense,
      nextLocationLabel,
      nextBaseLocation,
      nextLat,
      nextLng,
      JSON.stringify(Array.from(new Set(nextEquipment))),
      JSON.stringify(Array.from(new Set(nextCrewQualifications))),
      nextCardiacMonitoring ? 1 : 0,
      nextRespiratorySupport ? 1 : 0,
      nextNeonatalIncubator ? 1 : 0,
      nowIso,
      id
    );

    if (activeAssignments.length > 0 && body.status !== undefined) {
      db.prepare(`
        UPDATE ambulance_assignments
        SET ambulance_current_status = ?, last_updated = ?
        WHERE id = ?
      `).run(nextStatus, nowIso, activeAssignments[0].id);
    }

    if (body.status !== undefined && nextStatus !== existing.status) {
      emitAutomatedAlertsForRoles({
        baseEventKey: `AMB-STAT:${id}:${existing.status}->${nextStatus}:${nowIso}`,
        requestId: existing.assignedRequestId,
        ambulanceId: id,
        category: 'Ambulance',
        priority: nextStatus === 'Out of Service' ? 'High' : 'Informational',
        statusTrigger: nextStatus === 'Available' ? 'AVAILABLE' : 'SYSTEM',
        eventType: 'Ambulance Fleet Status Updated',
        title: `Ambulance Status Changed: ${id} -> ${nextStatus}`,
        isSimulated: existing.isDemo !== false,
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `Ambulance ${id} (${nextRegNum}) status updated from ${existing.status} to ${nextStatus}.`,
          Driver: `Unit ${id} status updated to ${nextStatus}.`,
        },
        metadata: {
          ambulanceId: id,
          vehicleRegistrationNumber: nextRegNum,
          ambulanceType: nextType,
          driverName: nextDriverName,
          driverContactNumber: nextDriverContact,
          triggerModule: 'Module 5: Smart Ambulance Allocation',
          previousStatus: existing.status,
          newStatus: nextStatus === 'Available' ? 'AVAILABLE' : 'SYSTEM',
          targetModule: 'ambulances',
        },
      });
    }

    const updated = getAllAmbulances().find((a) => a.id === id);
    res.json({ ambulance: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module5/evaluate', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      requiredCapabilities?: unknown;
    };

    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      res.status(400).json({ error: 'A valid requestId is required.' });
      return;
    }

    const requestId = body.requestId.trim();
    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    let validatedCaps: AmbulanceEquipmentOption[] | undefined;
    if (body.requiredCapabilities !== undefined) {
      if (!Array.isArray(body.requiredCapabilities)) {
        res.status(400).json({ error: 'requiredCapabilities must be an array.' });
        return;
      }
      for (const cap of body.requiredCapabilities) {
        if (
          typeof cap !== 'string' ||
          !ALLOWED_AMBULANCE_EQUIPMENT.includes(cap as AmbulanceEquipmentOption)
        ) {
          res.status(400).json({ error: `Unsupported equipment capability: ${String(cap)}` });
          return;
        }
      }
      validatedCaps = Array.from(new Set(body.requiredCapabilities)) as AmbulanceEquipmentOption[];
    }

    const result = await evaluateAmbulancesForRequest({
      request,
      ambulances: getAllAmbulances(),
      requiredCapabilities: validatedCaps,
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/ambulance-assignments', (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      ambulanceId?: unknown;
      distanceKm?: unknown;
      estimatedTravelMinutes?: unknown;
      routeSource?: unknown;
      requiredCapabilities?: unknown;
    };

    if (
      typeof body.requestId !== 'string' ||
      !body.requestId.trim() ||
      typeof body.ambulanceId !== 'string' ||
      !body.ambulanceId.trim()
    ) {
      res.status(400).json({ error: 'requestId and ambulanceId are required.' });
      return;
    }

    const requestId = body.requestId.trim();
    const ambulanceId = body.ambulanceId.trim();

    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }
    if (request.stage >= 8) {
      res.status(409).json({ error: `Emergency request ${requestId} is already completed.` });
      return;
    }

    const ambulance = getAllAmbulances().find((a) => a.id === ambulanceId);
    if (!ambulance) {
      res.status(404).json({ error: 'Ambulance not found.' });
      return;
    }

    const existingAssignments = getAllAmbulanceAssignments();
    const requestHasActive = existingAssignments.find(
      (asn) =>
        asn.requestId === requestId &&
        asn.driverAcceptanceStatus !== 'Rejected' &&
        asn.driverAcceptanceStatus !== 'Response Timeout' &&
        asn.trackingStage < 8
    );
    if (requestHasActive || request.assignedAmbulanceId) {
      res.status(409).json({
        error: `Request ${requestId} already has an active ambulance assignment (${request.assignedAmbulanceId ?? requestHasActive?.ambulanceId}). Resolve or reject the active assignment first.`,
      });
      return;
    }

    const ambHasActive = existingAssignments.find(
      (asn) =>
        asn.ambulanceId === ambulanceId &&
        asn.driverAcceptanceStatus !== 'Rejected' &&
        asn.driverAcceptanceStatus !== 'Response Timeout' &&
        asn.trackingStage < 8
    );
    if (
      ambulance.status !== 'Available' ||
      ambulance.assignedRequestId !== null ||
      ambHasActive
    ) {
      res.status(409).json({
        error: `Ambulance ${ambulanceId} is not available (current status: ${ambulance.status}). Only Available units without active assignments can be dispatched.`,
      });
      return;
    }

    const reqCaps: AmbulanceEquipmentOption[] = Array.isArray(body.requiredCapabilities)
      ? (body.requiredCapabilities.filter(
          (c): c is AmbulanceEquipmentOption =>
            typeof c === 'string' &&
            ALLOWED_AMBULANCE_EQUIPMENT.includes(c as AmbulanceEquipmentOption)
        ) as AmbulanceEquipmentOption[])
      : inferRequiredAmbulanceCapabilities(request.emergencyType, request.severity);

    const ambCaps = getAmbulanceCapabilities(ambulance);
    const missingCritical = reqCaps.filter(
      (c) =>
        !ambCaps.includes(c) &&
        (c === 'ICU Support' || c === 'Ventilator Support' || c === 'Defibrillator')
    );
    if (missingCritical.length > 0) {
      res.status(400).json({
        error: `Ambulance ${ambulanceId} lacks required capabilities (${missingCritical.join(', ')}) for ${request.emergencyType} (${request.severity}).`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const straightDist =
      Number.isFinite(request.lat) &&
      Number.isFinite(request.lng) &&
      Number.isFinite(ambulance.lat) &&
      Number.isFinite(ambulance.lng)
        ? haversineKm(ambulance.lat, ambulance.lng, request.lat, request.lng)
        : null;
    const distanceKm =
      typeof body.distanceKm === 'number' && Number.isFinite(body.distanceKm)
        ? body.distanceKm
        : straightDist;
    const estimatedTravelMinutes =
      typeof body.estimatedTravelMinutes === 'number' && Number.isFinite(body.estimatedTravelMinutes)
        ? body.estimatedTravelMinutes
        : null;
    const routeSource =
      typeof body.routeSource === 'string' && body.routeSource.trim()
        ? body.routeSource.trim().slice(0, 120)
        : null;

    const linkedHospital = request.selectedHospitalId
      ? getAllHospitals().find((h) => h.id === request.selectedHospitalId) ?? null
      : null;
    const hospitalAcceptanceRecord = linkedHospital
      ? getAllHospitalAcceptanceRequests().find(
          (a) => a.requestId === request.id && a.hospitalId === linkedHospital.id
        ) ?? null
      : null;
    const hospitalAcceptanceStatus = hospitalAcceptanceRecord
      ? hospitalAcceptanceRecord.status
      : linkedHospital
        ? request.hospitalAcceptanceConfirmed
          ? 'Accepted'
          : 'Acceptance Pending'
        : 'Not Selected';

    const regNum = ambulance.vehicleRegistrationNumber ?? ambulance.id;
    const driverId = ambulance.driverId ?? `DRV-${ambulance.id}`;
    const driverContact = ambulance.driverContactNumber ?? ambulance.contactNumber ?? 'On File';

    const stageHistory: AssignmentStageEntry[] = [
      {
        stage: 1,
        label: getAmbulanceTrackingStageLabel(1),
        timestamp: request.createdAt,
        actor: 'Module 1 Intake',
        note: `${request.severity} ${request.emergencyType} logged for ${request.patientName}.`,
        isSimulated: true,
      },
      {
        stage: 2,
        label: getAmbulanceTrackingStageLabel(2),
        timestamp: nowIso,
        actor: 'Module 5 Dispatch Coordinator',
        note: `Assigned ${ambulance.id} (${regNum}, Driver ${ambulance.driverName}). Awaiting driver acceptance.`,
        isSimulated: true,
      },
    ];

    const assignment = createAmbulanceAssignmentRecord({
      requestId: request.id,
      ambulanceId: ambulance.id,
      vehicleRegistrationNumber: regNum,
      driverId,
      driverName: ambulance.driverName,
      driverContactNumber: driverContact,
      hospitalId: linkedHospital?.id ?? null,
      hospitalName: linkedHospital?.name ?? null,
      hospitalAcceptanceStatus,
      patientName: request.patientName,
      pickupLocation: request.locationLabel,
      emergencyType: request.emergencyType,
      severity: request.severity,
      driverAcceptanceStatus: 'Awaiting Driver Response',
      ambulanceCurrentStatus: 'Assigned',
      trackingStage: 2,
      stageHistory,
      distanceKm,
      estimatedTravelMinutes,
      routeSource,
      assignedAt: nowIso,
      respondedAt: null,
      rejectionReason: null,
      lastUpdated: nowIso,
      isDemoWorkflow: true,
    });

    db.prepare(`
      UPDATE ambulances
      SET status = 'Assigned', assigned_request_id = ?, speed_kmh = 0, last_updated = ?
      WHERE id = ?
    `).run(request.id, nowIso, ambulance.id);

    const updatedRequestTimeline = [...request.timeline];
    const nextRequestStage = Math.max(request.stage, 2);
    if (request.stage < 2) {
      updatedRequestTimeline.push({
        stage: 2,
        label: getStageLabel(2),
        timestamp: nowIso,
        actor: 'Smart Ambulance Allocator',
        note: `Assigned ${ambulance.id} (${ambulance.driverName}). Awaiting driver acceptance.`,
      });
    }

    db.prepare(`
      UPDATE emergency_requests
      SET assigned_ambulance_id = ?, stage = ?, distance_km = ?, eta_minutes = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(
      ambulance.id,
      nextRequestStage,
      distanceKm,
      estimatedTravelMinutes,
      nowIso,
      JSON.stringify(updatedRequestTimeline),
      request.id
    );

    addAmbulanceAssignmentNotification({
      assignmentId: assignment.id,
      eventKey: `${assignment.id}:assigned:Dispatcher`,
      requestId: request.id,
      ambulanceId: ambulance.id,
      vehicleRegistrationNumber: regNum,
      driverName: ambulance.driverName,
      pickupLocation: request.locationLabel,
      assignedAt: nowIso,
      emergencyType: request.emergencyType,
      recipientRole: 'Dispatcher',
      channelLabel: 'In-App Dispatch Notification',
      deliveryStatus: 'Delivered',
      message: `Dispatched ${ambulance.id} (${regNum}) with driver ${ambulance.driverName} to ${request.id} (${request.emergencyType}) at ${request.locationLabel}.`,
    });

    addAmbulanceAssignmentNotification({
      assignmentId: assignment.id,
      eventKey: `${assignment.id}:assigned:Driver`,
      requestId: request.id,
      ambulanceId: ambulance.id,
      vehicleRegistrationNumber: regNum,
      driverName: ambulance.driverName,
      pickupLocation: request.locationLabel,
      assignedAt: nowIso,
      emergencyType: request.emergencyType,
      recipientRole: 'Driver',
      channelLabel: 'In-App Dispatch Notification',
      deliveryStatus: 'Delivered',
      message: `New assignment ${assignment.id} for ${ambulance.driverName} (${ambulance.id}): ${request.emergencyType} (${request.severity}) at ${request.locationLabel}. Please accept or reject.`,
    });

    addNotification({
      requestId: request.id,
      hospitalId: linkedHospital?.id ?? null,
      severity: 'info',
      title: `Ambulance Assigned: ${ambulance.id}`,
      message: `${ambulance.id} (${ambulance.driverName}) assigned to ${request.patientName} (${request.id}). Awaiting driver acceptance.`,
    });

    clearTrackingMilestonesFromStep(request.id, 4);
    recordTrackingMilestone({
      requestId: request.id,
      milestoneKey: 'ambulance_assigned',
      stepNumber: 4,
      title: 'Ambulance Assigned',
      actor: 'Dispatch Coordinator (Demo)',
      details: `Assigned ${ambulance.id} (${regNum}) with driver ${ambulance.driverName}.`,
      timestamp: nowIso,
    });
    emitJourneyTrackingNotifications({
      requestId: request.id,
      eventCode: 'ambulance_assigned',
      eventName: 'Ambulance Assigned',
      severity: 'info',
      uniqueSuffix: assignment.id,
      messageByRole: {
        Requester: `Ambulance ${ambulance.id} assigned to ${request.id}. Awaiting driver confirmation.`,
        Coordinator: `${ambulance.id} (${ambulance.driverName}) assigned to ${request.id}.`,
        Driver: `New dispatch ${assignment.id} for ${request.id} at ${request.locationLabel}.`,
      },
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `ASN-CREATED:${assignment.id}`,
      requestId: request.id,
      hospitalId: linkedHospital?.id ?? null,
      ambulanceId: ambulance.id,
      category: 'Ambulance',
      priority: 'High',
      statusTrigger: 'ASSIGNED',
      eventType: 'Ambulance Assignment Alert',
      title: `Ambulance Assigned: ${ambulance.id} -> ${request.id}`,
      isSimulated: true,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `Unit ${ambulance.id} (${regNum} · ${ambulance.type}), Driver ${ambulance.driverName} (${driverContact}), assigned to ${request.id} at ${request.locationLabel}. Status: Awaiting Driver Response.`,
        Driver: `New dispatch assignment ${assignment.id} for ${ambulance.driverName} (${ambulance.id} · ${regNum}): ${request.emergencyType} (${request.severity}) at ${request.locationLabel}. Hospital: ${linkedHospital?.name ?? 'Pending selection'}.`,
        'Patient / Requester': `Ambulance ${ambulance.id} (${regNum} · ${ambulance.type}) has been assigned for pickup at ${request.locationLabel}. Status: Awaiting Driver Response.`,
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        severity: request.severity,
        locationLabel: request.locationLabel,
        ambulanceId: ambulance.id,
        vehicleRegistrationNumber: regNum,
        ambulanceType: ambulance.type,
        driverName: ambulance.driverName,
        driverContactNumber: driverContact,
        assignmentStatus: 'Awaiting Driver Response',
        hospitalId: linkedHospital?.id,
        hospitalName: linkedHospital?.name,
        triggerModule: 'Module 5: Smart Ambulance Allocation',
        newStatus: 'ASSIGNED',
        targetModule: 'ambulances',
      },
    });

    res.status(201).json({ assignment, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/ambulance-assignments/:id/respond', (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body ?? {}) as { status?: unknown; rejectionReason?: unknown };
    if (
      typeof body.status !== 'string' ||
      !['Accepted', 'Rejected', 'Response Timeout'].includes(body.status)
    ) {
      res.status(400).json({
        error: 'Driver response status must be Accepted, Rejected, or Response Timeout.',
      });
      return;
    }

    const existing = getAllAmbulanceAssignments().find((a) => a.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Ambulance assignment record not found.' });
      return;
    }

    if (
      existing.driverAcceptanceStatus === 'Accepted' ||
      existing.driverAcceptanceStatus === 'Rejected'
    ) {
      res.status(409).json({
        error: `Assignment ${id} already has a finalized driver response (${existing.driverAcceptanceStatus}).`,
      });
      return;
    }

    const nextDriverStatus = body.status as 'Accepted' | 'Rejected' | 'Response Timeout';
    const rejectionReason =
      typeof body.rejectionReason === 'string' && body.rejectionReason.trim()
        ? body.rejectionReason.trim().slice(0, 240)
        : null;
    const nowIso = new Date().toISOString();
    const request = getAllRequests().find((r) => r.id === existing.requestId);
    const updatedHistory = [...existing.stageHistory];

    if (nextDriverStatus === 'Accepted') {
      updatedHistory.push({
        stage: 3,
        label: getAmbulanceTrackingStageLabel(3),
        timestamp: nowIso,
        actor: `${existing.driverName} (${existing.driverId})`,
        note: 'Driver accepted assignment in demonstration driver panel.',
        isSimulated: true,
      });

      db.prepare(`
        UPDATE ambulance_assignments
        SET driver_acceptance_status = 'Accepted',
            ambulance_current_status = 'On the Way',
            tracking_stage = 3,
            stage_history = ?,
            responded_at = ?,
            last_updated = ?
        WHERE id = ?
      `).run(JSON.stringify(updatedHistory), nowIso, nowIso, id);

      db.prepare(`
        UPDATE ambulances
        SET status = 'On the Way', speed_kmh = 40, last_updated = ?
        WHERE id = ?
      `).run(nowIso, existing.ambulanceId);

      if (request) {
        const nextReqStage = Math.max(request.stage, 3);
        const reqTimeline = [...request.timeline];
        if (request.stage < 3) {
          reqTimeline.push({
            stage: 3,
            label: getStageLabel(3),
            timestamp: nowIso,
            actor: existing.driverName,
            note: `Driver accepted assignment (${existing.ambulanceId}) and is On the Way to ${existing.pickupLocation}.`,
          });
        }
        db.prepare(`
          UPDATE emergency_requests
          SET stage = ?, updated_at = ?, timeline = ?
          WHERE id = ?
        `).run(nextReqStage, nowIso, JSON.stringify(reqTimeline), request.id);
      }

      db.prepare(`
        UPDATE ambulance_notifications
        SET delivery_status = 'Read'
        WHERE assignment_id = ? AND recipient_role = 'Driver'
      `).run(id);

      addAmbulanceAssignmentNotification({
        assignmentId: id,
        eventKey: `${id}:driver-accepted:Dispatcher`,
        requestId: existing.requestId,
        ambulanceId: existing.ambulanceId,
        vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
        driverName: existing.driverName,
        pickupLocation: existing.pickupLocation,
        assignedAt: existing.assignedAt,
        emergencyType: existing.emergencyType,
        recipientRole: 'Dispatcher',
        channelLabel: 'In-App Dispatch Notification',
        deliveryStatus: 'Delivered',
        message: `Driver ${existing.driverName} ACCEPTED assignment ${id} (${existing.ambulanceId}). Unit is now On the Way to ${existing.pickupLocation}.`,
      });

      addNotification({
        requestId: existing.requestId,
        hospitalId: existing.hospitalId,
        severity: 'success',
        title: `Driver Accepted: ${existing.ambulanceId}`,
        message: `${existing.driverName} accepted ${existing.requestId} pickup and changed status to On the Way.`,
      });

      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'driver_accepted',
        stepNumber: 5,
        title: 'Driver Accepted Assignment',
        actor: `${existing.driverName} (${existing.driverId})`,
        details: `Driver accepted dispatch for ${existing.ambulanceId}.`,
        timestamp: nowIso,
      });
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'ambulance_started',
        stepNumber: 6,
        title: 'Ambulance Started Journey',
        actor: `${existing.driverName} (${existing.driverId})`,
        details: `Unit ${existing.ambulanceId} is On the Way to ${existing.pickupLocation}.`,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'driver_accepted',
        eventName: 'Driver Accepted Assignment',
        severity: 'success',
        uniqueSuffix: id,
        messageByRole: {
          Requester: `Driver ${existing.driverName} (${existing.ambulanceId}) accepted dispatch for ${existing.requestId}.`,
          Coordinator: `Driver ${existing.driverName} accepted ${id} (${existing.ambulanceId}).`,
          Driver: `Assignment ${id} accepted. Navigate to ${existing.pickupLocation}.`,
        },
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'ambulance_started',
        eventName: 'Ambulance Started',
        severity: 'info',
        uniqueSuffix: id,
        messageByRole: {
          Requester: `Ambulance ${existing.ambulanceId} has started its journey toward ${existing.pickupLocation}.`,
          Coordinator: `${existing.ambulanceId} started pickup route for ${existing.requestId}.`,
        },
      });

      emitAutomatedAlertsForRoles({
        baseEventKey: `DRV-ACCEPT:${id}`,
        requestId: existing.requestId,
        hospitalId: existing.hospitalId,
        ambulanceId: existing.ambulanceId,
        category: 'Ambulance',
        priority: 'Normal',
        statusTrigger: 'DRIVER ACCEPTED',
        eventType: 'Driver Accepted Assignment',
        title: `Driver Accepted: ${existing.ambulanceId} (${existing.requestId})`,
        isSimulated: true,
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `Driver ${existing.driverName} (${existing.ambulanceId} · ${existing.vehicleRegistrationNumber}) accepted ${id} and is On the Way to ${existing.pickupLocation}.`,
          Driver: `Assignment ${id} accepted. Proceed to pickup at ${existing.pickupLocation}.`,
          'Patient / Requester': `Driver ${existing.driverName} (${existing.ambulanceId} · ${existing.vehicleRegistrationNumber}) accepted your dispatch and is On the Way.`,
        },
        metadata: {
          patientName: existing.patientName,
          emergencyType: existing.emergencyType,
          severity: existing.severity,
          locationLabel: existing.pickupLocation,
          ambulanceId: existing.ambulanceId,
          vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
          driverName: existing.driverName,
          driverContactNumber: existing.driverContactNumber,
          assignmentStatus: 'Accepted · On the Way',
          hospitalId: existing.hospitalId ?? undefined,
          hospitalName: existing.hospitalName ?? undefined,
          triggerModule: 'Module 5: Driver Acceptance',
          previousStatus: 'Awaiting Driver Response',
          newStatus: 'DRIVER ACCEPTED',
          targetModule: 'tracking',
        },
      });
    } else {
      updatedHistory.push({
        stage: existing.trackingStage,
        label: nextDriverStatus,
        timestamp: nowIso,
        actor: `${existing.driverName} (${existing.driverId})`,
        note:
          rejectionReason ||
          `Driver marked ${nextDriverStatus}. Ambulance released for alternate dispatch.`,
        isSimulated: true,
      });

      db.prepare(`
        UPDATE ambulance_assignments
        SET driver_acceptance_status = ?,
            ambulance_current_status = 'Available',
            stage_history = ?,
            responded_at = ?,
            rejection_reason = ?,
            last_updated = ?
        WHERE id = ?
      `).run(
        nextDriverStatus,
        JSON.stringify(updatedHistory),
        nowIso,
        rejectionReason,
        nowIso,
        id
      );

      db.prepare(`
        UPDATE ambulances
        SET status = 'Available', assigned_request_id = NULL, speed_kmh = 0, last_updated = ?
        WHERE id = ? AND assigned_request_id = ?
      `).run(nowIso, existing.ambulanceId, existing.requestId);

      if (request && request.assignedAmbulanceId === existing.ambulanceId) {
        const reqTimeline = [
          ...request.timeline,
          {
            stage: 1,
            label: `Driver ${nextDriverStatus}`,
            timestamp: nowIso,
            actor: existing.driverName,
            note: `${existing.ambulanceId} ${nextDriverStatus.toLowerCase()}${rejectionReason ? `: ${rejectionReason}` : ''}. Awaiting alternate ambulance assignment.`,
          },
        ];
        db.prepare(`
          UPDATE emergency_requests
          SET assigned_ambulance_id = NULL, stage = 1, updated_at = ?, timeline = ?
          WHERE id = ?
        `).run(nowIso, JSON.stringify(reqTimeline), request.id);
      }

      addAmbulanceAssignmentNotification({
        assignmentId: id,
        eventKey: `${id}:driver-${nextDriverStatus.toLowerCase().replace(/\s+/g, '-')}:Dispatcher`,
        requestId: existing.requestId,
        ambulanceId: existing.ambulanceId,
        vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
        driverName: existing.driverName,
        pickupLocation: existing.pickupLocation,
        assignedAt: existing.assignedAt,
        emergencyType: existing.emergencyType,
        recipientRole: 'Dispatcher',
        channelLabel: 'In-App Dispatch Notification',
        deliveryStatus: 'Delivered',
        message: `Driver ${existing.driverName} (${existing.ambulanceId}) ${nextDriverStatus.toUpperCase()} assignment ${id} for ${existing.requestId}.${rejectionReason ? ` Reason: ${rejectionReason}` : ''} Select another available ambulance.`,
      });

      addNotification({
        requestId: existing.requestId,
        hospitalId: existing.hospitalId,
        severity: 'warning',
        title: `Driver ${nextDriverStatus}: ${existing.ambulanceId}`,
        message: `${existing.driverName} could not accept ${existing.requestId}. Identify another available unit.`,
      });

      clearTrackingMilestonesFromStep(existing.requestId, 4);
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: `driver_${nextDriverStatus.toLowerCase().replace(/\s+/g, '_')}`,
        eventName: `Driver ${nextDriverStatus}`,
        severity: 'warning',
        uniqueSuffix: id,
        messageByRole: {
          Coordinator: `Driver ${existing.driverName} (${existing.ambulanceId}) marked ${nextDriverStatus} for ${existing.requestId}. Reassign an available ambulance.`,
          Requester: `Dispatch is reassigning an alternate ambulance for ${existing.requestId}.`,
        },
      });

      emitAutomatedAlertsForRoles({
        baseEventKey: `DRV-DECLINE:${id}:${nextDriverStatus}`,
        requestId: existing.requestId,
        hospitalId: existing.hospitalId,
        ambulanceId: existing.ambulanceId,
        category: 'Ambulance',
        priority: nextDriverStatus === 'Rejected' ? 'Critical' : 'High',
        statusTrigger: nextDriverStatus === 'Rejected' ? 'DRIVER REJECTED' : 'PENDING',
        eventType:
          nextDriverStatus === 'Rejected'
            ? 'Driver Rejected Assignment'
            : 'Driver Response Timeout',
        title: `Driver ${nextDriverStatus}: ${existing.ambulanceId} (${existing.requestId})`,
        isSimulated: true,
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `Driver ${existing.driverName} (${existing.ambulanceId}) marked ${nextDriverStatus} for ${existing.requestId}.${rejectionReason ? ` Reason: ${rejectionReason}` : ''} Reassign another unit immediately.`,
          Driver: `Assignment ${id} marked ${nextDriverStatus}. Unit returned to Available pool.`,
          'Patient / Requester': `Reassigning alternate ambulance for ${existing.requestId} because previous unit was unavailable.`,
        },
        metadata: {
          patientName: existing.patientName,
          emergencyType: existing.emergencyType,
          severity: existing.severity,
          locationLabel: existing.pickupLocation,
          ambulanceId: existing.ambulanceId,
          vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
          driverName: existing.driverName,
          assignmentStatus: nextDriverStatus,
          triggerModule: 'Module 5: Driver Acceptance',
          previousStatus: 'Awaiting Driver Response',
          newStatus: nextDriverStatus === 'Rejected' ? 'DRIVER REJECTED' : 'PENDING',
          targetModule: 'ambulances',
        },
      });
    }

    const updated = getAllAmbulanceAssignments().find((a) => a.id === id);
    res.json({ assignment: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/ambulance-assignments/:id/status', (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body ?? {}) as { targetStage?: unknown; note?: unknown };
    const targetStage = Number(body.targetStage);

    const existing = getAllAmbulanceAssignments().find((a) => a.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Ambulance assignment not found.' });
      return;
    }

    if (existing.driverAcceptanceStatus !== 'Accepted') {
      res.status(400).json({
        error: 'Driver must explicitly accept the assignment before advancing status stages.',
      });
      return;
    }

    if (
      !Number.isInteger(targetStage) ||
      targetStage <= existing.trackingStage ||
      targetStage > 8 ||
      targetStage < 4
    ) {
      res.status(400).json({
        error: `Invalid status transition from stage ${existing.trackingStage} to ${String(body.targetStage)}. Stages must advance forward between 4 and 8.`,
      });
      return;
    }

    const statusByStage: Record<number, AmbulanceStatus> = {
      4: 'On the Way',
      5: 'At Patient Location',
      6: 'Transporting Patient',
      7: 'Transporting Patient',
      8: 'Available',
    };

    const nextAmbStatus = statusByStage[targetStage] ?? 'On the Way';
    const nowIso = new Date().toISOString();
    const customNote =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 220)
        : `Updated status to ${getAmbulanceTrackingStageLabel(targetStage)} (Demo workflow).`;

    const updatedHistory: AssignmentStageEntry[] = [
      ...existing.stageHistory,
      {
        stage: targetStage,
        label: getAmbulanceTrackingStageLabel(targetStage),
        timestamp: nowIso,
        actor: `${existing.driverName} / Dispatch Desk (Demo)`,
        note: customNote,
        isSimulated: true,
      },
    ];

    db.prepare(`
      UPDATE ambulance_assignments
      SET tracking_stage = ?,
          ambulance_current_status = ?,
          stage_history = ?,
          last_updated = ?
      WHERE id = ?
    `).run(targetStage, nextAmbStatus, JSON.stringify(updatedHistory), nowIso, id);

    if (targetStage === 8) {
      db.prepare(`
        UPDATE ambulances
        SET status = 'Available', assigned_request_id = NULL, speed_kmh = 0, last_updated = ?
        WHERE id = ?
      `).run(nowIso, existing.ambulanceId);
    } else {
      db.prepare(`
        UPDATE ambulances
        SET status = ?, last_updated = ?
        WHERE id = ?
      `).run(nextAmbStatus, nowIso, existing.ambulanceId);
    }

    const request = getAllRequests().find((r) => r.id === existing.requestId);
    if (request) {
      const reqStageMap: Record<number, number> = { 4: 3, 5: 3, 6: 4, 7: 7, 8: 8 };
      const mappedReqStage = Math.max(request.stage, reqStageMap[targetStage] ?? request.stage);
      const reqTimeline = [
        ...request.timeline,
        {
          stage: mappedReqStage,
          label: getAmbulanceTrackingStageLabel(targetStage),
          timestamp: nowIso,
          actor: existing.driverName,
          note: customNote,
        },
      ];
      db.prepare(`
        UPDATE emergency_requests
        SET stage = ?, updated_at = ?, timeline = ?
        WHERE id = ?
      `).run(mappedReqStage, nowIso, JSON.stringify(reqTimeline), request.id);
    }

    if (targetStage === 5) {
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'arrived_at_patient',
        stepNumber: 7,
        title: 'Ambulance Arrived at Patient Location',
        actor: existing.driverName,
        details: `${existing.ambulanceId} arrived at ${existing.pickupLocation}.`,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'arrived_at_patient',
        eventName: 'Ambulance Arrived at Patient Location',
        severity: 'info',
        messageByRole: {
          Requester: `${existing.ambulanceId} has arrived at ${existing.pickupLocation}.`,
          Coordinator: `${existing.ambulanceId} arrived on scene for ${existing.requestId}.`,
        },
      });
    } else if (targetStage === 6) {
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'arrived_at_patient',
        stepNumber: 7,
        title: 'Ambulance Arrived at Patient Location',
        actor: existing.driverName,
        details: `${existing.ambulanceId} arrived at ${existing.pickupLocation}.`,
        timestamp: nowIso,
      });
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'patient_picked_up',
        stepNumber: 8,
        title: 'Patient Picked Up',
        actor: existing.driverName,
        details: customNote,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'patient_picked_up',
        eventName: 'Patient Pickup Confirmed',
        severity: 'success',
        messageByRole: {
          Requester: `Patient pickup confirmed by ${existing.ambulanceId} (${existing.driverName}).`,
          Coordinator: `${existing.requestId}: Patient pickup confirmed.`,
        },
      });
    } else if (targetStage === 7) {
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'patient_transporting',
        stepNumber: 9,
        title: 'Patient Transporting to Hospital',
        actor: existing.driverName,
        details: customNote,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'patient_transporting',
        eventName: 'Patient Transporting to Hospital',
        severity: 'info',
        messageByRole: {
          Requester: `${existing.ambulanceId} is transporting the patient to ${existing.hospitalName ?? 'the hospital'}.`,
          Coordinator: `${existing.requestId} transporting to ${existing.hospitalName ?? 'destination hospital'}.`,
        },
      });
    } else if (targetStage === 8) {
      recordTrackingMilestone({
        requestId: existing.requestId,
        milestoneKey: 'journey_completed',
        stepNumber: 11,
        title: 'Emergency Journey Completed',
        actor: existing.driverName,
        details: customNote,
        timestamp: nowIso,
      });
      emitJourneyTrackingNotifications({
        requestId: existing.requestId,
        eventCode: 'journey_completed',
        eventName: 'Emergency Journey Completed',
        severity: 'success',
        messageByRole: {
          Requester: `Emergency journey ${existing.requestId} marked completed.`,
          Coordinator: `Emergency journey ${existing.requestId} completed cleanly.`,
          Driver: `Assignment ${id} completed; vehicle marked Available.`,
        },
      });
    }

    if (targetStage === 8) {
      addAmbulanceAssignmentNotification({
        assignmentId: id,
        eventKey: `${id}:completed:Dispatcher`,
        requestId: existing.requestId,
        ambulanceId: existing.ambulanceId,
        vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
        driverName: existing.driverName,
        pickupLocation: existing.pickupLocation,
        assignedAt: existing.assignedAt,
        emergencyType: existing.emergencyType,
        recipientRole: 'Dispatcher',
        channelLabel: 'In-App Dispatch Notification',
        deliveryStatus: 'Delivered',
        message: `Assignment ${id} (${existing.ambulanceId}) explicitly marked Completed. Unit returned to Available pool.`,
      });
    }

    const asnStageAlerts: Record<number, { trigger: 'ON THE WAY' | 'AT PATIENT LOCATION' | 'PATIENT PICKED UP' | 'TRANSPORTING' | 'COMPLETED'; priority: 'High' | 'Normal'; title: string; msg: string }> = {
      4: { trigger: 'ON THE WAY', priority: 'Normal', title: `Ambulance On the Way: ${existing.requestId}`, msg: `${existing.ambulanceId} is on the way to ${existing.pickupLocation}.` },
      5: { trigger: 'AT PATIENT LOCATION', priority: 'High', title: `Ambulance Arrived at Patient: ${existing.requestId}`, msg: `Ambulance has arrived at the patient's location (${existing.pickupLocation}).` },
      6: { trigger: 'PATIENT PICKED UP', priority: 'Normal', title: `Patient Picked Up: ${existing.requestId}`, msg: `Patient picked up successfully. Ambulance is now proceeding to the selected hospital.` },
      7: { trigger: 'TRANSPORTING', priority: 'Normal', title: `Patient Transporting: ${existing.requestId}`, msg: `Patient transport has started toward ${existing.hospitalName ?? 'the selected hospital'}.` },
      8: { trigger: 'COMPLETED', priority: 'Normal', title: `Emergency Journey Completed: ${existing.requestId}`, msg: `Emergency journey completed.` },
    };
    const aMeta = asnStageAlerts[targetStage];
    if (aMeta) {
      emitAutomatedAlertsForRoles({
        baseEventKey: `ASN-STAGE:${id}:${targetStage}`,
        requestId: existing.requestId,
        hospitalId: existing.hospitalId,
        ambulanceId: existing.ambulanceId,
        category: targetStage === 6 ? 'Patient' : 'Ambulance',
        priority: aMeta.priority,
        statusTrigger: aMeta.trigger,
        eventType: getAmbulanceTrackingStageLabel(targetStage),
        title: aMeta.title,
        isSimulated: true,
        createdAt: nowIso,
        messageByRole: {
          Coordinator: `${existing.requestId} (${existing.ambulanceId} · ${existing.vehicleRegistrationNumber}): ${aMeta.msg}`,
          Driver: `${existing.requestId}: ${aMeta.msg}`,
          'Patient / Requester': `${existing.requestId}: ${aMeta.msg}`,
          ...(targetStage >= 6 && existing.hospitalId
            ? {
                'Hospital Staff': `${existing.hospitalName ?? 'Receiving Hospital'}: ${existing.ambulanceId} — ${aMeta.msg} (${existing.patientName}).`,
              }
            : {}),
        },
        metadata: {
          patientName: existing.patientName,
          locationLabel: existing.pickupLocation,
          ambulanceId: existing.ambulanceId,
          vehicleRegistrationNumber: existing.vehicleRegistrationNumber,
          driverName: existing.driverName,
          driverContactNumber: existing.driverContactNumber,
          hospitalId: existing.hospitalId ?? undefined,
          hospitalName: existing.hospitalName ?? undefined,
          triggerModule: 'Module 5 & Module 7: Journey Update',
          newStatus: aMeta.trigger,
          targetModule: 'tracking',
        },
      });
    }

    const updated = getAllAmbulanceAssignments().find((a) => a.id === id);
    res.json({ assignment: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/ambulance-assignments/:id/approve', (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body ?? {}) as { coordinatorName?: unknown };
    const coordinatorName =
      typeof body.coordinatorName === 'string' && body.coordinatorName.trim()
        ? body.coordinatorName.trim().slice(0, 80)
        : 'Emergency Coordinator';

    const updated = approveAmbulanceAssignmentCoordinator({
      assignmentId: id,
      coordinatorName,
    });
    if (!updated) {
      res.status(404).json({ error: 'Ambulance assignment not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    addNotification({
      requestId: updated.requestId,
      hospitalId: updated.hospitalId,
      severity: 'success',
      title: `Coordinator Approved Dispatch: ${updated.ambulanceId}`,
      message: `${coordinatorName} approved ${updated.ambulanceId} (${updated.driverName}) for ${updated.requestId}.`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `ASN-COORD-APP:${id}`,
      requestId: updated.requestId,
      hospitalId: updated.hospitalId,
      ambulanceId: updated.ambulanceId,
      category: 'Ambulance',
      priority: 'Normal',
      statusTrigger: 'CONFIRMED',
      eventType: 'Coordinator Approved Ambulance Allocation',
      title: `Coordinator Approved ${updated.ambulanceId} -> ${updated.requestId}`,
      isSimulated: updated.isDemoWorkflow,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${coordinatorName} approved allocation of ${updated.ambulanceId} (${updated.driverName}) for ${updated.requestId}.`,
        Driver: `Coordinator approved dispatch ${id} (${updated.ambulanceId}).`,
      },
      metadata: {
        patientName: updated.patientName,
        ambulanceId: updated.ambulanceId,
        driverName: updated.driverName,
        triggerModule: 'Module 5: Smart Ambulance Allocation',
        newStatus: 'CONFIRMED',
        targetModule: 'ambulances',
      },
    });

    res.json({ assignment: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/ambulance-notifications/:id/read', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db
      .prepare('SELECT id FROM ambulance_notifications WHERE id = ?')
      .get(id) as { id?: string } | undefined;
    if (!existing?.id) {
      res.status(404).json({ error: 'Assignment notification not found.' });
      return;
    }
    db.prepare(`UPDATE ambulance_notifications SET delivery_status = 'Read' WHERE id = ?`).run(id);
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module6/optimize', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      deviationThresholdKm?: unknown;
      confirmDeviationRecalculation?: unknown;
      activeRouteCoordinates?: unknown;
    };

    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      res.status(400).json({ error: 'A valid requestId is required for route optimization.' });
      return;
    }

    const requestId = body.requestId.trim();
    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    let thresholdKm: number | undefined;
    if (body.deviationThresholdKm !== undefined) {
      const parsed = Number(body.deviationThresholdKm);
      if (!Number.isFinite(parsed) || parsed < 0.1 || parsed > 10) {
        res.status(400).json({ error: 'deviationThresholdKm must be between 0.1 and 10 km.' });
        return;
      }
      thresholdKm = parsed;
    }

    let activeRouteCoordinates: [number, number][] | undefined;
    if (Array.isArray(body.activeRouteCoordinates)) {
      const validPts = body.activeRouteCoordinates
        .filter(
          (pt): pt is [number, number] =>
            Array.isArray(pt) &&
            pt.length === 2 &&
            typeof pt[0] === 'number' &&
            typeof pt[1] === 'number' &&
            Number.isFinite(pt[0]) &&
            Number.isFinite(pt[1])
        )
        .slice(0, 2000);
      if (validPts.length >= 2) {
        activeRouteCoordinates = validPts;
      }
    }

    if (body.confirmDeviationRecalculation === true) {
      acknowledgeRouteDeviationEvent(requestId);
    }

    const optimization = await evaluateModule6Routes({
      request,
      ambulances: getAllAmbulances(),
      hospitals: getAllHospitals(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
      deviationThresholdKm: thresholdKm,
      activeRouteCoordinates,
    });

    res.json({
      optimization,
      routeDeviationEvents: getAllRouteDeviationEvents(),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module6/switch-hospital', async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      hospitalId?: unknown;
      coordinatorName?: unknown;
    };

    if (
      typeof body.requestId !== 'string' ||
      !body.requestId.trim() ||
      typeof body.hospitalId !== 'string' ||
      !body.hospitalId.trim()
    ) {
      res.status(400).json({ error: 'requestId and hospitalId are required.' });
      return;
    }

    const requestId = body.requestId.trim();
    const hospitalId = body.hospitalId.trim();
    const coordinatorName =
      typeof body.coordinatorName === 'string' && body.coordinatorName.trim()
        ? body.coordinatorName.trim().slice(0, 80)
        : 'Emergency Coordinator';

    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const hospital = getAllHospitals().find((h) => h.id === hospitalId);
    if (!hospital) {
      res.status(404).json({ error: 'Target hospital not found.' });
      return;
    }

    if (hospital.acceptanceStatus === 'Diverting') {
      res.status(400).json({
        error: `${hospital.name} is currently Unavailable / Diverting and cannot be selected as receiving destination.`,
      });
      return;
    }

    const existingAcc = getAllHospitalAcceptanceRequests().find(
      (ar) => ar.requestId === requestId && ar.hospitalId === hospital.id
    );
    const alreadyAccepted = existingAcc?.status === 'Accepted';
    const nextHospitalAcceptanceStatus = existingAcc ? existingAcc.status : 'Acceptance Pending';

    const nowIso = new Date().toISOString();
    const distanceKm = haversineKm(request.lat, request.lng, hospital.lat, hospital.lng);
    const etaMinutes = estimateUrbanTravelMinutes(distanceKm);
    const updatedTimeline = [
      ...request.timeline,
      {
        stage: request.stage,
        label: 'Receiving Hospital Switched in Route Optimizer',
        timestamp: nowIso,
        actor: coordinatorName,
        note: `Switched destination to ${hospital.name} (${distanceKm} km). Acceptance status: ${alreadyAccepted ? 'Accepted' : 'Acceptance Pending confirmation'}.`,
      },
    ];

    db.prepare(`
      UPDATE emergency_requests
      SET selected_hospital_id = ?,
          hospital_acceptance_confirmed = ?,
          distance_km = ?,
          eta_minutes = ?,
          updated_at = ?,
          timeline = ?
      WHERE id = ?
    `).run(
      hospital.id,
      alreadyAccepted ? 1 : 0,
      distanceKm,
      etaMinutes,
      nowIso,
      JSON.stringify(updatedTimeline),
      requestId
    );

    db.prepare(`
      UPDATE ambulance_assignments
      SET hospital_id = ?, hospital_name = ?, hospital_acceptance_status = ?, last_updated = ?
      WHERE request_id = ? AND tracking_stage < 8
    `).run(hospital.id, hospital.name, nextHospitalAcceptanceStatus, nowIso, requestId);

    acknowledgeRouteDeviationEvent(requestId);

    addNotification({
      requestId,
      hospitalId: hospital.id,
      severity: alreadyAccepted ? 'info' : 'warning',
      title: `Destination Hospital Switched: ${hospital.name}`,
      message: `${coordinatorName} switched ${requestId} destination to ${hospital.name} and recalculated routes. ${alreadyAccepted ? 'Acceptance Confirmed.' : 'Hospital acceptance confirmation required.'}`,
    });

    emitAutomatedAlertsForRoles({
      baseEventKey: `MOD6-SWITCH:${requestId}:${hospital.id}:${nowIso}`,
      requestId,
      hospitalId: hospital.id,
      ambulanceId: request.assignedAmbulanceId,
      category: 'Hospital',
      priority: alreadyAccepted ? 'Normal' : 'High',
      statusTrigger: alreadyAccepted ? 'ACCEPTED' : 'PENDING',
      eventType: 'Receiving Hospital Switched',
      title: `Route Recalculated -> ${hospital.name} (${requestId})`,
      isSimulated: hospital.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${coordinatorName} switched receiving hospital for ${requestId} to ${hospital.name} and recalculated routes (${alreadyAccepted ? 'Accepted' : 'Pending Acceptance'}).`,
        Driver: `Destination hospital updated for ${requestId}: ${hospital.name}. Follow recalculated route.`,
        'Hospital Staff': `Incoming emergency ${requestId} rerouted to ${hospital.name} (${request.severity} ${request.emergencyType}).`,
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        hospitalId: hospital.id,
        hospitalName: hospital.name,
        hospitalResponseStatus: nextHospitalAcceptanceStatus,
        triggerModule: 'Module 6: Smart Route Optimization',
        newStatus: alreadyAccepted ? 'ACCEPTED' : 'PENDING',
        targetModule: 'routing',
      },
    });

    const refreshedRequest = getAllRequests().find((r) => r.id === requestId)!;
    const optimization = await evaluateModule6Routes({
      request: refreshedRequest,
      ambulances: getAllAmbulances(),
      hospitals: getAllHospitals(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
    });

    res.json({
      state: getStateSnapshot(),
      optimization,
      routeDeviationEvents: getAllRouteDeviationEvents(),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

function parseTrackingRole(raw: unknown): TrackingRole | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'coordinator' || val === 'driver' || val === 'requester') {
    return val;
  }
  return null;
}

app.get('/api/module7/tracking', (req, res) => {
  try {
    const requestId =
      typeof req.query.requestId === 'string' ? req.query.requestId.trim() : '';
    if (!requestId) {
      res.status(400).json({ error: 'A valid requestId query parameter is required.' });
      return;
    }

    const roleParam = req.header('x-mediroute-role') ?? req.query.role;
    const role = parseTrackingRole(roleParam) ?? 'coordinator';

    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const payload = buildModule7TrackingPayload({
      role,
      request,
      ambulances: getAllAmbulances(),
      hospitals: getAllHospitals(),
      assignments: getAllAmbulanceAssignments(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
      milestones: getTrackingMilestonesForRequest(requestId),
      trackingNotifications: getAllTrackingNotifications(),
    });

    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module7/transition', (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      requestId?: unknown;
      action?: unknown;
      role?: unknown;
      note?: unknown;
    };

    const roleRaw = req.header('x-mediroute-role') ?? body.role;
    const role = parseTrackingRole(roleRaw);
    if (!role) {
      res.status(400).json({ error: 'Specify a valid tracking role (coordinator, driver, or requester).' });
      return;
    }

    if (role === 'requester') {
      res.status(403).json({
        error: 'Requester view is read-only. Requesters cannot modify ambulance, pickup, or hospital arrival status.',
      });
      return;
    }

    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      res.status(400).json({ error: 'A valid requestId is required.' });
      return;
    }
    const requestId = body.requestId.trim();
    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const validActions: TrackingTransitionAction[] = [
      'start_journey',
      'arrive_at_patient',
      'confirm_pickup',
      'start_transport',
      'confirm_hospital_arrival',
      'complete_journey',
    ];
    if (
      typeof body.action !== 'string' ||
      !validActions.includes(body.action as TrackingTransitionAction)
    ) {
      res.status(400).json({ error: 'Invalid journey transition action requested.' });
      return;
    }
    const action = body.action as TrackingTransitionAction;

    const currentSnapshot = buildModule7TrackingPayload({
      role,
      request,
      ambulances: getAllAmbulances(),
      hospitals: getAllHospitals(),
      assignments: getAllAmbulanceAssignments(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
      milestones: getTrackingMilestonesForRequest(requestId),
      trackingNotifications: getAllTrackingNotifications(),
    });

    if (!currentSnapshot.allowedActions.includes(action)) {
      res.status(400).json({
        error: `Transition '${action}' is not valid for current journey state of ${requestId}. Ensure prior prerequisite stages and driver acceptance are confirmed.`,
      });
      return;
    }

    const assignedAmbulance = currentSnapshot.assignedAmbulance;
    const activeAssignment = currentSnapshot.activeAssignment;
    const hospital = currentSnapshot.selectedHospital;
    const nowIso = new Date().toISOString();
    const actorName =
      role === 'driver' && assignedAmbulance
        ? `${assignedAmbulance.driverName} (${assignedAmbulance.id})`
        : 'Emergency Coordinator';
    const customNote =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 240)
        : null;

    if (!assignedAmbulance) {
      res.status(400).json({ error: 'Assign an ambulance before updating journey milestones.' });
      return;
    }

    let nextReqStage = request.stage;
    let nextAmbStatus: AmbulanceStatus = assignedAmbulance.status;
    let nextAmbLat = assignedAmbulance.lat;
    let nextAmbLng = assignedAmbulance.lng;
    let nextAmbLabel = assignedAmbulance.locationLabel;
    let nextEtaMinutes = request.etaMinutes;
    let nextAssignStage = activeAssignment?.trackingStage ?? 3;
    const updatedTimeline = [...request.timeline];

    if (action === 'start_journey') {
      nextReqStage = Math.max(request.stage, 3);
      nextAmbStatus = 'En Route to Patient';
      nextAssignStage = Math.max(nextAssignStage, 4);
      const details = customNote || `${assignedAmbulance.id} started route to ${request.locationLabel}.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'ambulance_started',
        stepNumber: 6,
        title: 'Ambulance Started Journey',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: nextReqStage,
        label: getStageLabel(nextReqStage),
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });
      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'ambulance_started',
        eventName: 'Ambulance Started',
        severity: 'info',
        messageByRole: {
          Requester: `${assignedAmbulance.id} started its journey toward ${request.locationLabel}.`,
          Coordinator: `${assignedAmbulance.id} en route to patient for ${requestId}.`,
          Driver: `Journey started to ${request.locationLabel}.`,
        },
      });
    } else if (action === 'arrive_at_patient') {
      nextReqStage = Math.max(request.stage, 3);
      nextAmbStatus = 'At Patient Location';
      nextAmbLat = request.lat;
      nextAmbLng = request.lng;
      nextAmbLabel = `On Scene · ${request.locationLabel}`;
      nextAssignStage = Math.max(nextAssignStage, 5);
      const details = customNote || `${assignedAmbulance.id} arrived at ${request.locationLabel}.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'arrived_at_patient',
        stepNumber: 7,
        title: 'Ambulance Arrived at Patient Location',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: nextReqStage,
        label: 'Ambulance Arrived at Patient Location',
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });
      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'arrived_at_patient',
        eventName: 'Ambulance Arrived at Patient Location',
        severity: 'info',
        messageByRole: {
          Requester: `Ambulance ${assignedAmbulance.id} has arrived at ${request.locationLabel}.`,
          Coordinator: `${assignedAmbulance.id} arrived on scene for ${requestId}.`,
          Driver: `Arrival at patient pickup location recorded.`,
        },
      });
    } else if (action === 'confirm_pickup') {
      nextReqStage = Math.max(request.stage, 4);
      nextAmbStatus = 'Transporting';
      nextAmbLat = request.lat;
      nextAmbLng = request.lng;
      nextAmbLabel = `Patient Loaded · ${request.locationLabel}`;
      nextAssignStage = Math.max(nextAssignStage, 6);
      if (hospital) {
        const toHospKm = haversineKm(request.lat, request.lng, hospital.lat, hospital.lng);
        nextEtaMinutes = estimateUrbanTravelMinutes(toHospKm);
      }
      const details =
        customNote ||
        `Patient pickup confirmed by ${actorName}. Preparing hospital transport.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'patient_picked_up',
        stepNumber: 8,
        title: 'Patient Picked Up',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: nextReqStage,
        label: getStageLabel(nextReqStage),
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });
      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'patient_picked_up',
        eventName: 'Patient Pickup Confirmed',
        severity: 'success',
        messageByRole: {
          Requester: `Patient pickup confirmed by ${assignedAmbulance.id}.`,
          Coordinator: `${requestId}: Patient pickup confirmed by ${actorName}.`,
          Driver: `Patient pickup confirmed for ${requestId}.`,
        },
      });
    } else if (action === 'start_transport') {
      nextReqStage = Math.max(request.stage, 5);
      nextAmbStatus = 'Transporting';
      nextAssignStage = Math.max(nextAssignStage, 6);
      const hospDest = hospital ? hospital.name : 'selected hospital';
      const details =
        customNote ||
        `${assignedAmbulance.id} transporting ${request.patientName} to ${hospDest}.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'patient_transporting',
        stepNumber: 9,
        title: 'Patient Transporting to Hospital',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: nextReqStage,
        label: 'Patient Transporting to Hospital',
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });
      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'patient_transporting',
        eventName: 'Patient Transporting to Hospital',
        severity: 'info',
        messageByRole: {
          Requester: `${assignedAmbulance.id} is transporting the patient toward ${hospDest}.`,
          Coordinator: `${requestId} is now transporting toward ${hospDest}.`,
          Driver: `Transport status active toward ${hospDest}.`,
        },
      });
    } else if (action === 'confirm_hospital_arrival') {
      if (!hospital) {
        res.status(400).json({ error: 'Select a destination hospital before confirming hospital arrival.' });
        return;
      }
      nextReqStage = Math.max(request.stage, 7);
      nextAmbStatus = 'At Hospital';
      nextAmbLat = hospital.lat;
      nextAmbLng = hospital.lng;
      nextAmbLabel = `${hospital.name} ER Bay`;
      nextEtaMinutes = 0;
      nextAssignStage = Math.max(nextAssignStage, 7);
      const details =
        customNote ||
        `${assignedAmbulance.id} arrived at ${hospital.name}. Patient handoff initiated.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'arrived_at_hospital',
        stepNumber: 10,
        title: 'Ambulance Arrived at Hospital',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: nextReqStage,
        label: getStageLabel(nextReqStage),
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });
      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'hospital_arrived',
        eventName: 'Hospital Arrived',
        severity: 'success',
        messageByRole: {
          Requester: `Ambulance arrived at ${hospital.name}.`,
          Coordinator: `${assignedAmbulance.id} arrived at ${hospital.name} for ${requestId}.`,
          Driver: `Hospital arrival at ${hospital.name} recorded.`,
        },
      });
    } else if (action === 'complete_journey') {
      nextReqStage = 8;
      nextAmbStatus = 'Available';
      nextEtaMinutes = 0;
      nextAssignStage = 8;
      const details =
        customNote ||
        `Emergency care handoff completed${hospital ? ` at ${hospital.name}` : ''}. Unit released to Available pool.`;
      recordTrackingMilestone({
        requestId,
        milestoneKey: 'journey_completed',
        stepNumber: 11,
        title: 'Emergency Journey Completed',
        actor: actorName,
        details,
        timestamp: nowIso,
      });
      updatedTimeline.push({
        stage: 8,
        label: getStageLabel(8),
        timestamp: nowIso,
        actor: actorName,
        note: details,
      });

      if (hospital) {
        if (request.requiredBedType === 'ICU' && hospital.reservedIcuBeds > 0) {
          db.prepare(
            `UPDATE hospitals SET reserved_icu_beds = reserved_icu_beds - 1, last_updated = ? WHERE id = ?`
          ).run(nowIso, hospital.id);
        } else if (request.requiredBedType === 'General' && hospital.reservedGeneralBeds > 0) {
          db.prepare(
            `UPDATE hospitals SET reserved_general_beds = reserved_general_beds - 1, last_updated = ? WHERE id = ?`
          ).run(nowIso, hospital.id);
        }
      }

      emitJourneyTrackingNotifications({
        requestId,
        eventCode: 'journey_completed',
        eventName: 'Emergency Journey Completed',
        severity: 'success',
        messageByRole: {
          Requester: `Emergency journey ${requestId} is completed.`,
          Coordinator: `Emergency ${requestId} completed cleanly.`,
          Driver: `Journey ${requestId} completed; ambulance returned to Available status.`,
        },
      });
    }

    const mod7AlertConfig: Record<
      TrackingTransitionAction,
      {
        trigger: 'ON THE WAY' | 'AT PATIENT LOCATION' | 'PATIENT PICKED UP' | 'TRANSPORTING' | 'AT HOSPITAL' | 'COMPLETED';
        category: 'Ambulance' | 'Hospital' | 'Patient';
        priority: 'High' | 'Normal';
        eventType: string;
        title: string;
        msg: string;
        notifyHospital: boolean;
      }
    > = {
      start_journey: {
        trigger: 'ON THE WAY',
        category: 'Ambulance',
        priority: 'Normal',
        eventType: 'Ambulance On the Way',
        title: `Ambulance En Route: ${assignedAmbulance.id} -> ${requestId}`,
        msg: `${assignedAmbulance.id} is on the way to ${request.locationLabel}.`,
        notifyHospital: false,
      },
      arrive_at_patient: {
        trigger: 'AT PATIENT LOCATION',
        category: 'Ambulance',
        priority: 'High',
        eventType: 'Ambulance Arrival at Patient',
        title: `Ambulance Arrived at Patient Location: ${requestId}`,
        msg: `Ambulance has arrived at the patient's location (${request.locationLabel}).`,
        notifyHospital: false,
      },
      confirm_pickup: {
        trigger: 'PATIENT PICKED UP',
        category: 'Patient',
        priority: 'Normal',
        eventType: 'Patient Pickup Confirmed',
        title: `Patient Picked Up: ${requestId}`,
        msg: `Patient picked up successfully. Ambulance is now proceeding to the selected hospital${hospital ? ` (${hospital.name})` : ''}.`,
        notifyHospital: true,
      },
      start_transport: {
        trigger: 'TRANSPORTING',
        category: 'Ambulance',
        priority: 'Normal',
        eventType: 'Patient Transport Started',
        title: `Patient Transport Started: ${requestId}`,
        msg: `Patient transport has started${hospital ? ` toward ${hospital.name}` : ''}.`,
        notifyHospital: true,
      },
      confirm_hospital_arrival: {
        trigger: 'AT HOSPITAL',
        category: 'Hospital',
        priority: 'High',
        eventType: 'Ambulance Arrival at Hospital',
        title: `Ambulance Arrived at Hospital: ${requestId}`,
        msg: `Ambulance has arrived at the selected hospital${hospital ? ` (${hospital.name})` : ''}.`,
        notifyHospital: true,
      },
      complete_journey: {
        trigger: 'COMPLETED',
        category: 'Hospital',
        priority: 'Normal',
        eventType: 'Emergency Journey Completed',
        title: `Emergency Journey Completed: ${requestId}`,
        msg: `Emergency journey completed${hospital ? ` at ${hospital.name}` : ''}.`,
        notifyHospital: true,
      },
    };
    const cfg = mod7AlertConfig[action];
    const regDisplay = assignedAmbulance.vehicleRegistrationNumber ?? assignedAmbulance.callsign;
    emitAutomatedAlertsForRoles({
      baseEventKey: `MOD7:${requestId}:${action}`,
      requestId,
      hospitalId: hospital?.id ?? null,
      ambulanceId: assignedAmbulance.id,
      category: cfg.category,
      priority: cfg.priority,
      statusTrigger: cfg.trigger,
      eventType: cfg.eventType,
      title: cfg.title,
      isSimulated: assignedAmbulance.isDemo !== false,
      createdAt: nowIso,
      messageByRole: {
        Coordinator: `${requestId} (${assignedAmbulance.id} · ${regDisplay}, Driver ${assignedAmbulance.driverName}): ${cfg.msg}`,
        Driver: `${requestId} (${assignedAmbulance.id}): ${cfg.msg}`,
        'Patient / Requester': `${requestId}: ${cfg.msg}`,
        ...(cfg.notifyHospital && hospital
          ? {
              'Hospital Staff': `${hospital.name}: ${assignedAmbulance.id} (${request.patientName}) — ${cfg.msg}`,
            }
          : {}),
      },
      metadata: {
        patientName: request.patientName,
        emergencyType: request.emergencyType,
        severity: request.severity,
        locationLabel: request.locationLabel,
        ambulanceId: assignedAmbulance.id,
        vehicleRegistrationNumber: regDisplay,
        ambulanceType: assignedAmbulance.type,
        driverName: assignedAmbulance.driverName,
        driverContactNumber: assignedAmbulance.driverContactNumber,
        hospitalId: hospital?.id,
        hospitalName: hospital?.name,
        triggerModule: 'Module 7: Real-Time Tracking',
        newStatus: cfg.trigger,
        targetModule: 'tracking',
      },
    });

    if (action === 'complete_journey') {
      db.prepare(`
        UPDATE ambulances
        SET status = 'Available', assigned_request_id = NULL, speed_kmh = 0, last_updated = ?
        WHERE id = ?
      `).run(nowIso, assignedAmbulance.id);
    } else {
      db.prepare(`
        UPDATE ambulances
        SET status = ?, lat = ?, lng = ?, location_label = ?, last_updated = ?
        WHERE id = ?
      `).run(
        nextAmbStatus,
        nextAmbLat,
        nextAmbLng,
        nextAmbLabel,
        nowIso,
        assignedAmbulance.id
      );
    }

    db.prepare(`
      UPDATE emergency_requests
      SET stage = ?, eta_minutes = ?, delayed_alert = ?, updated_at = ?, timeline = ?
      WHERE id = ?
    `).run(
      nextReqStage,
      nextEtaMinutes,
      nextReqStage >= 7 ? 0 : request.delayedAlert ? 1 : 0,
      nowIso,
      JSON.stringify(updatedTimeline),
      requestId
    );

    if (activeAssignment) {
      const updatedHistory: AssignmentStageEntry[] = [
        ...activeAssignment.stageHistory,
        {
          stage: nextAssignStage,
          label: getAmbulanceTrackingStageLabel(nextAssignStage),
          timestamp: nowIso,
          actor: actorName,
          note: customNote || `Confirmed ${action.replace(/_/g, ' ')}.`,
          isSimulated: true,
        },
      ];
      db.prepare(`
        UPDATE ambulance_assignments
        SET tracking_stage = ?,
            ambulance_current_status = ?,
            stage_history = ?,
            last_updated = ?
        WHERE id = ?
      `).run(
        nextAssignStage,
        nextAmbStatus,
        JSON.stringify(updatedHistory),
        nowIso,
        activeAssignment.id
      );
    }

    addNotification({
      requestId,
      hospitalId: request.selectedHospitalId,
      severity: action === 'complete_journey' || action === 'confirm_hospital_arrival' ? 'success' : 'info',
      title: `${requestId}: ${action.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      message: `${actorName} confirmed ${action.replace(/_/g, ' ')} for ${request.patientName}.`,
    });

    const refreshedReq = getAllRequests().find((r) => r.id === requestId)!;
    const tracking = buildModule7TrackingPayload({
      role,
      request: refreshedReq,
      ambulances: getAllAmbulances(),
      hospitals: getAllHospitals(),
      assignments: getAllAmbulanceAssignments(),
      acceptanceRequests: getAllHospitalAcceptanceRequests(),
      milestones: getTrackingMilestonesForRequest(requestId),
      trackingNotifications: getAllTrackingNotifications(),
    });

    res.json({ tracking, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/module7/notifications/:id/read', (req, res) => {
  try {
    const { id } = req.params;
    const changed = markTrackingNotificationRead(id);
    if (!changed) {
      const exists = getAllTrackingNotifications().some((n) => n.id === id);
      if (!exists) {
        res.status(404).json({ error: 'Tracking notification not found.' });
        return;
      }
    }
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module7/notifications/read-all', (req, res) => {
  try {
    const body = (req.body ?? {}) as { role?: unknown; requestId?: unknown };
    let mappedRole: TrackingNotificationRole | undefined;
    if (typeof body.role === 'string') {
      const lower = body.role.trim().toLowerCase();
      if (lower === 'coordinator') mappedRole = 'Coordinator';
      else if (lower === 'driver') mappedRole = 'Driver';
      else if (lower === 'requester') mappedRole = 'Requester';
    }
    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim()
        : undefined;
    markAllTrackingNotificationsRead(mappedRole, requestId);
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

function parseAlertRole(raw: unknown): AlertRecipientRole | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'coordinator' || val === 'emergency coordinator') return 'Coordinator';
  if (val === 'driver' || val === 'ambulance driver') return 'Driver';
  if (val === 'hospital staff' || val === 'hospital') return 'Hospital Staff';
  if (val === 'patient / requester' || val === 'patient' || val === 'requester') {
    return 'Patient / Requester';
  }
  return null;
}

const EXTERNAL_CHANNELS_DISCLOSURE: ExternalChannelStatus[] = [
  {
    channel: 'SMS Gateway',
    status: 'Not Configured',
    note: 'External SMS provider not connected. Notifications are stored and surfaced in the In-App Notification Center.',
  },
  {
    channel: 'Email Service',
    status: 'Not Configured',
    note: 'External SMTP / Email provider not connected.',
  },
  {
    channel: 'WhatsApp Alerting',
    status: 'Not Configured',
    note: 'WhatsApp Business API not configured.',
  },
  {
    channel: 'Mobile Push (FCM/APNs)',
    status: 'Not Configured',
    note: 'Mobile push gateway not configured. Optional browser notifications are available only when permitted by the user.',
  },
];

app.get('/api/module8/alerts', (req, res) => {
  try {
    const roleParam = req.header('x-mediroute-role') ?? req.query.role;
    const role: AlertRecipientRole = parseAlertRole(roleParam) ?? 'Coordinator';
    const allAlerts = getAllAutomatedAlerts();
    const roleAlerts = allAlerts
      .filter((a) => a.recipientRole === role)
      .map((a) => {
        if (role === 'Patient / Requester') {
          const { driverContactNumber: _omit, ...restMeta } = a.metadata;
          return {
            ...a,
            metadata: {
              ...restMeta,
              driverContactRedacted: a.metadata.driverContactRedacted ?? Boolean(a.metadata.driverName),
            },
          };
        }
        return a;
      });

    const preferences = getNotificationPreferencesForRole(role);
    const payload: Module8AlertsPayload = {
      evaluatedAt: new Date().toISOString(),
      role,
      authDisclosure:
        'Demo Role Switcher · No Login Session Configured — Role selection scopes notification views and enforces contact redaction on the server, without user authentication credentials.',
      externalChannels: EXTERNAL_CHANNELS_DISCLOSURE,
      summary: {
        totalAlerts: roleAlerts.length,
        unreadAlerts: roleAlerts.filter((a) => !a.read).length,
        criticalEmergencyAlerts: roleAlerts.filter(
          (a) => a.priority === 'Critical' || a.priority === 'High'
        ).length,
        inAppDeliveredAlerts: roleAlerts.filter(
          (a) =>
            a.deliveryStatus === 'Sent to In-App Notification Center' ||
            a.deliveryStatus === 'Read'
        ).length,
        unacknowledgedCoordinatorAlerts:
          role === 'Coordinator'
            ? roleAlerts.filter((a) => a.priority === 'Critical' && !a.acknowledged).length
            : 0,
      },
      alerts: roleAlerts,
      preferences,
    };

    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/module8/alerts/:id/read', (req, res) => {
  try {
    const { id } = req.params;
    const roleParam = req.header('x-mediroute-role') ?? (req.body as { role?: unknown } | undefined)?.role;
    const role = parseAlertRole(roleParam);
    const existing = getAllAutomatedAlerts().find((a) => a.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Notification record not found.' });
      return;
    }
    if (role && existing.recipientRole !== role && role !== 'Coordinator') {
      res.status(403).json({
        error: `Role '${role}' cannot mark notifications scoped to '${existing.recipientRole}' as read.`,
      });
      return;
    }
    markAutomatedAlertRead(id);
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/module8/alerts/read-all', (req, res) => {
  try {
    const body = (req.body ?? {}) as { role?: unknown; requestId?: unknown };
    const role = parseAlertRole(req.header('x-mediroute-role') ?? body.role) ?? undefined;
    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim()
        : undefined;
    markAllAutomatedAlertsRead(role, requestId);
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/module8/alerts/:id/acknowledge', (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body ?? {}) as { role?: unknown; acknowledgedBy?: unknown };
    const role = parseAlertRole(req.header('x-mediroute-role') ?? body.role);
    if (role !== 'Coordinator') {
      res.status(403).json({
        error: 'Only Emergency Coordinator role can acknowledge priority coordinator alerts.',
      });
      return;
    }
    const existing = getAllAutomatedAlerts().find((a) => a.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Notification record not found.' });
      return;
    }
    const actor =
      typeof body.acknowledgedBy === 'string' && body.acknowledgedBy.trim()
        ? body.acknowledgedBy.trim().slice(0, 80)
        : 'Emergency Coordinator';
    acknowledgeAutomatedAlert(id, actor);
    res.json({ state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/module8/preferences', (req, res) => {
  try {
    const role = parseAlertRole(req.header('x-mediroute-role') ?? req.query.role) ?? 'Coordinator';
    res.json({
      role,
      preferences: getNotificationPreferencesForRole(role),
      externalChannels: EXTERNAL_CHANNELS_DISCLOSURE,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.put('/api/module8/preferences', (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const role = parseAlertRole(req.header('x-mediroute-role') ?? body.role);
    if (!role) {
      res.status(400).json({
        error: 'Specify a valid role (Coordinator, Driver, Hospital Staff, or Patient / Requester).',
      });
      return;
    }

    const booleanKeys = [
      'inAppEnabled',
      'browserNotificationsEnabled',
      'emergencyAlerts',
      'ambulanceAssignmentAlerts',
      'hospitalResponseAlerts',
      'patientPickupAlerts',
      'ambulanceArrivalAlerts',
      'generalStatusUpdates',
    ] as const;

    const patch: Record<string, boolean> = {};
    for (const k of booleanKeys) {
      if (body[k] !== undefined) {
        if (typeof body[k] !== 'boolean') {
          res.status(400).json({ error: `Preference field '${k}' must be a boolean.` });
          return;
        }
        patch[k] = body[k];
      }
    }

    const updated = updateNotificationPreferencesForRole(role, patch);
    res.json({ preferences: updated, state: getStateSnapshot() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/ai/triage-brief', async (req, res) => {
  try {
    const { requestId } = req.body as { requestId?: string };
    const request = getAllRequests().find((r) => r.id === requestId);
    if (!request) {
      res.status(404).json({ error: 'Emergency request not found.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'Gemini API key is not configured in environment secrets. Deterministic scoring remains active.',
      });
      return;
    }

    const topHospitals = rankHospitalsForRequest(request, getAllHospitals()).slice(0, 3);
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const prompt = `Provide a concise 3-sentence emergency dispatch coordination summary for a hackathon demo (do NOT claim clinical validation):
Patient: ${request.patientName} (${request.emergencyType}, Severity: ${request.severity}, Required Bed: ${request.requiredBedType})
Location: ${request.locationLabel}
Notes: ${request.notes || 'None'}
Top Scored Hospital Candidates:
${topHospitals
  .map(
    (h, idx) =>
      `${idx + 1}. ${h.hospital.name} (Score ${h.score}/100, ${h.distanceKm} km, ~${h.estimatedArrivalMinutes} min, ${h.availableBedCount} ${h.availableBedType} beds open, Status: ${h.readinessStatus})`
  )
  .join('\n')}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are an emergency dispatch logistics assistant. Summarize routing priorities clearly in plain text under 80 words. Always include a reminder that hospital acceptance must be confirmed directly.',
      },
    });

    res.json({ brief: response.text ?? 'No brief generated.' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Ensure unmatched /api/* routes always return valid JSON instead of SPA HTML
app.use('/api', (req, res) => {
  res.status(404).json({
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
});

// Ensure Express body-parse errors and unhandled route errors on /api/* return valid JSON
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const errObj = err as {
      status?: number;
      statusCode?: number;
      type?: string;
      message?: string;
    };
    const rawStatus =
      typeof errObj?.status === 'number'
        ? errObj.status
        : typeof errObj?.statusCode === 'number'
          ? errObj.statusCode
          : 500;
    const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    if (req.originalUrl.startsWith('/api')) {
      const message =
        errObj?.type === 'entity.parse.failed'
          ? 'Invalid JSON payload in API request.'
          : errObj?.message || 'Internal server error.';
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  }
);

async function startServer() {
  const PORT =
    process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;
  const distDir = path.resolve(process.cwd(), 'dist');

  if (process.env.NODE_ENV !== 'production' || !fs.existsSync(distDir)) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediRoute server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MediRoute server:', err);
  process.exit(1);
});
