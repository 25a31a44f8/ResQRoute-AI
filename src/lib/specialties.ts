import type {
  AmbulanceCategory,
  AmbulanceEquipmentOption,
  EmergencyType,
  Hospital,
  HospitalCapabilityFlags,
  MedicalSpecialty,
  RequiredBedOption,
  RequiredFacilityOption,
  SeverityLevel,
} from '../types/mediroute';

export interface EmergencySpecialtyDefinition {
  emergencyType: EmergencyType;
  displayLabel: string;
  specialist: MedicalSpecialty;
  shortDesc: string;
  mandatoryFacilities: RequiredFacilityOption[];
  detailedCapabilities: string[];
  recommendedBedType: 'ICU' | 'General';
  recommendedModule4Bed: RequiredBedOption;
  recommendedAmbulanceCategory: AmbulanceCategory;
  requiredAmbulanceEquipment: AmbulanceEquipmentOption[];
  requiredCrewQualifications: string[];
}

export const ALL_MEDICAL_SPECIALTIES: MedicalSpecialty[] = [
  'Cardiologist',
  'Nephrologist',
  'Neurologist',
  'Trauma Surgeon',
  'Pulmonologist',
  'Burn Specialist',
  'Obstetrician',
  'Pediatrician',
  'Emergency Physician',
];

export const AMBULANCE_CATEGORY_OPTIONS: AmbulanceCategory[] = [
  'Basic Life Support',
  'Advanced Life Support',
  'Critical Care Ambulance',
  'Neonatal Ambulance',
];

export const EMERGENCY_SPECIALTY_CATALOG: EmergencySpecialtyDefinition[] = [
  {
    emergencyType: 'Cardiac Emergency',
    displayLabel: 'Cardiac Emergency – Cardiologist',
    specialist: 'Cardiologist',
    shortDesc: 'Chest pain, acute MI, cardiac arrest, severe arrhythmia',
    mandatoryFacilities: ['Emergency Department', 'ICU', 'Cardiac Care'],
    detailedCapabilities: ['Cardiac ICU', 'Cath Lab', 'Ventilator Support', 'Emergency Surgery'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Critical Care Ambulance',
    requiredAmbulanceEquipment: ['Defibrillator', 'Oxygen Support', 'ICU Support'],
    requiredCrewQualifications: ['ACLS Cardiac Monitoring', 'Paramedic'],
  },
  {
    emergencyType: 'Kidney Emergency',
    displayLabel: 'Kidney Emergency – Nephrologist',
    specialist: 'Nephrologist',
    shortDesc: 'Acute renal failure, hyperkalemia, urgent dialysis need',
    mandatoryFacilities: ['Emergency Department', 'ICU', 'Dialysis Facility'],
    detailedCapabilities: ['Dialysis Facilities', 'ICU', 'CT Scan'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Advanced Life Support',
    requiredAmbulanceEquipment: ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment'],
    requiredCrewQualifications: ['ALS Paramedic', 'Cardiac Monitoring'],
  },
  {
    emergencyType: 'Brain Stroke',
    displayLabel: 'Brain Stroke – Neurologist',
    specialist: 'Neurologist',
    shortDesc: 'Sudden weakness, slurred speech, acute neuro deficit',
    mandatoryFacilities: ['Emergency Department', 'ICU', 'Stroke Care', 'CT / MRI'],
    detailedCapabilities: ['Neuro ICU', 'CT Scan & MRI', 'Stroke Unit'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Critical Care Ambulance',
    requiredAmbulanceEquipment: ['Oxygen Support', 'Ventilator Support', 'ICU Support'],
    requiredCrewQualifications: ['Critical Care Crew', 'Stroke Protocol EMT'],
  },
  {
    emergencyType: 'Road Accident',
    displayLabel: 'Road Accident – Trauma Surgeon',
    specialist: 'Trauma Surgeon',
    shortDesc: 'Collision, polytrauma, internal bleeding, major fracture',
    mandatoryFacilities: ['Emergency Department', 'Trauma Care', 'Emergency Surgery', 'CT / MRI'],
    detailedCapabilities: ['Trauma Centre', 'Emergency Surgery', 'ICU', 'CT Scan'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Advanced Life Support',
    requiredAmbulanceEquipment: ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment'],
    requiredCrewQualifications: ['Trauma Stabilization Crew', 'ALS Paramedic'],
  },
  {
    emergencyType: 'Respiratory Emergency',
    displayLabel: 'Respiratory Emergency – Pulmonologist',
    specialist: 'Pulmonologist',
    shortDesc: 'Severe hypoxia, acute respiratory distress, airway failure',
    mandatoryFacilities: ['Emergency Department', 'ICU', 'Ventilator Support'],
    detailedCapabilities: ['Ventilator Availability', 'ICU', 'Pulmonary Care'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Critical Care Ambulance',
    requiredAmbulanceEquipment: ['Ventilator Support', 'Oxygen Support', 'ICU Support'],
    requiredCrewQualifications: ['Respiratory Airway Crew', 'Critical Care RN/Paramedic'],
  },
  {
    emergencyType: 'Severe Burns',
    displayLabel: 'Severe Burns – Burn Specialist',
    specialist: 'Burn Specialist',
    shortDesc: 'Thermal, chemical, or electrical burns requiring burn ICU',
    mandatoryFacilities: ['Emergency Department', 'ICU', 'Burn Care', 'Emergency Surgery'],
    detailedCapabilities: ['Burn Unit', 'ICU', 'Ventilator Availability', 'Emergency Surgery'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Critical Care Ambulance',
    requiredAmbulanceEquipment: ['Oxygen Support', 'ICU Support', 'Basic Emergency Equipment'],
    requiredCrewQualifications: ['Burn & Fluid Resuscitation Crew', 'Critical Care Paramedic'],
  },
  {
    emergencyType: 'Pregnancy Emergency',
    displayLabel: 'Pregnancy Emergency – Obstetrician',
    specialist: 'Obstetrician',
    shortDesc: 'Obstetric hemorrhage, eclampsia, urgent labor complications',
    mandatoryFacilities: ['Emergency Department', 'Obstetric Emergency', 'Emergency Surgery'],
    detailedCapabilities: ['Obstetric OT / Emergency Surgery', 'ICU', 'Neonatal Standby'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Advanced Life Support',
    requiredAmbulanceEquipment: ['Oxygen Support', 'Basic Emergency Equipment'],
    requiredCrewQualifications: ['Obstetric / Maternal Support Crew', 'ALS Paramedic'],
  },
  {
    emergencyType: "Children's Emergency",
    displayLabel: "Children's Emergency – Pediatrician",
    specialist: 'Pediatrician',
    shortDesc: 'Pediatric fever seizure, infant distress, child trauma',
    mandatoryFacilities: ['Emergency Department', 'Pediatric Care', 'ICU'],
    detailedCapabilities: ['Pediatric / Neonatal ICU', 'Ventilator Availability'],
    recommendedBedType: 'ICU',
    recommendedModule4Bed: 'ICU Bed',
    recommendedAmbulanceCategory: 'Neonatal Ambulance',
    requiredAmbulanceEquipment: ['Oxygen Support', 'Ventilator Support', 'Basic Emergency Equipment'],
    requiredCrewQualifications: ['Pediatric / Neonatal Transport Team', 'ALS Paramedic'],
  },
];

export function normalizeEmergencyTypeKey(raw: string): EmergencyType {
  switch (raw) {
    case 'Stroke':
      return 'Brain Stroke';
    case 'Accident':
    case 'Severe Injury':
      return 'Road Accident';
    case 'Breathing Difficulty':
      return 'Respiratory Emergency';
    default:
      return (raw as EmergencyType) || 'Other';
  }
}

export function getSpecialtyMappingForEmergency(
  emergencyType: string,
  severity: SeverityLevel = 'High',
  overrideSpecialty?: MedicalSpecialty | null
): EmergencySpecialtyDefinition {
  const normalized = normalizeEmergencyTypeKey(emergencyType);
  const found =
    EMERGENCY_SPECIALTY_CATALOG.find(
      (item) =>
        item.emergencyType === emergencyType ||
        item.emergencyType === normalized ||
        item.specialist === overrideSpecialty
    ) ?? null;

  if (found && !overrideSpecialty) {
    const highAcuity = severity === 'Critical' || severity === 'High';
    return {
      ...found,
      recommendedBedType: highAcuity ? found.recommendedBedType : 'General',
      recommendedModule4Bed: highAcuity ? found.recommendedModule4Bed : 'General Bed',
    };
  }

  if (overrideSpecialty) {
    const bySpec = EMERGENCY_SPECIALTY_CATALOG.find((item) => item.specialist === overrideSpecialty);
    if (bySpec) {
      return {
        ...bySpec,
        emergencyType: (emergencyType as EmergencyType) || bySpec.emergencyType,
        recommendedBedType: severity === 'Critical' || severity === 'High' ? 'ICU' : 'General',
        recommendedModule4Bed:
          severity === 'Critical' || severity === 'High' ? 'ICU Bed' : 'General Bed',
      };
    }
  }

  const highAcuity = severity === 'Critical' || severity === 'High';
  return {
    emergencyType: 'Other',
    displayLabel: 'General Emergency – Emergency Physician',
    specialist: 'Emergency Physician',
    shortDesc: 'General urgent clinical evaluation and stabilization',
    mandatoryFacilities: highAcuity
      ? ['Emergency Department', 'ICU']
      : ['Emergency Department'],
    detailedCapabilities: ['Emergency Department'],
    recommendedBedType: highAcuity ? 'ICU' : 'General',
    recommendedModule4Bed: highAcuity ? 'ICU Bed' : 'Emergency Stabilization',
    recommendedAmbulanceCategory: highAcuity ? 'Advanced Life Support' : 'Basic Life Support',
    requiredAmbulanceEquipment: highAcuity
      ? ['Oxygen Support', 'Defibrillator', 'Basic Emergency Equipment']
      : ['Basic Emergency Equipment'],
    requiredCrewQualifications: ['EMT / Paramedic Crew'],
  };
}

export function normalizeAmbulanceCategory(rawType: string): AmbulanceCategory {
  const t = rawType.toLowerCase();
  if (t.includes('neonatal')) return 'Neonatal Ambulance';
  if (t.includes('critical') || t.includes('micu') || t.includes('icu') || t.includes('cardiac')) {
    return 'Critical Care Ambulance';
  }
  if (t.includes('als') || t.includes('advanced')) return 'Advanced Life Support';
  return 'Basic Life Support';
}

export function deriveHospitalCapabilityFlags(h: Partial<Hospital>): HospitalCapabilityFlags {
  const existing = h.capabilityFlags;
  if (existing) return existing;
  const facs = (h.facilities ?? []).map((f) => f.toLowerCase());
  const hasAny = (...terms: string[]) => facs.some((f) => terms.some((t) => f.includes(t)));
  return {
    icuAvailable: (h.totalIcuBeds ?? 0) > 0 || hasAny('icu'),
    cardiacIcu: hasAny('cardiac icu', 'cath lab'),
    neuroIcu: hasAny('neuro icu', 'stroke center', 'stroke'),
    dialysisFacility: hasAny('dialysis', 'nephro', 'renal'),
    traumaCentre: hasAny('trauma'),
    ctScan: hasAny('ct', 'mri'),
    mriFacility: hasAny('mri'),
    ventilatorAvailable: hasAny('ventilator', 'pulmonary'),
    emergencySurgery: hasAny('surgical', 'surgery', 'trauma'),
    burnUnit: hasAny('burn'),
    obstetricsEmergency: hasAny('obstetric', 'maternity'),
    pediatricIcu: hasAny('pediatric', 'nicu'),
  };
}

export function deriveHospitalSpecialists(h: Partial<Hospital>): MedicalSpecialty[] {
  if (h.specialistsAvailable && h.specialistsAvailable.length > 0) {
    return h.specialistsAvailable;
  }
  const flags = deriveHospitalCapabilityFlags(h);
  const specs = new Set<MedicalSpecialty>(['Emergency Physician']);
  if (flags.cardiacIcu) specs.add('Cardiologist');
  if (flags.dialysisFacility) specs.add('Nephrologist');
  if (flags.neuroIcu) specs.add('Neurologist');
  if (flags.traumaCentre || flags.emergencySurgery) specs.add('Trauma Surgeon');
  if (flags.ventilatorAvailable) specs.add('Pulmonologist');
  if (flags.burnUnit) specs.add('Burn Specialist');
  if (flags.obstetricsEmergency) specs.add('Obstetrician');
  if (flags.pediatricIcu) specs.add('Pediatrician');
  return Array.from(specs);
}
