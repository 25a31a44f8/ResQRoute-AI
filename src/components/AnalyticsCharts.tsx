import type { Ambulance, EmergencyRequest, Hospital } from '../types/mediroute';
import {
  ALL_MEDICAL_SPECIALTIES,
  AMBULANCE_CATEGORY_OPTIONS,
  normalizeAmbulanceCategory,
  normalizeEmergencyTypeKey,
} from '../lib/specialties';

interface AnalyticsChartsProps {
  hospitals: Hospital[];
  requests: EmergencyRequest[];
  ambulances?: Ambulance[];
}

export function AnalyticsCharts({
  hospitals,
  requests,
  ambulances = [],
}: AnalyticsChartsProps) {
  const emergencyTypes: Array<{ label: string; count: number; color: string }> = [
    {
      label: 'Cardiac Emergency',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Cardiac Emergency').length,
      color: '#dc2626',
    },
    {
      label: 'Brain Stroke / Neurological',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Brain Stroke').length,
      color: '#0d9488',
    },
    {
      label: 'Kidney Emergency',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Kidney Emergency').length,
      color: '#7c3aed',
    },
    {
      label: 'Road Accident / Trauma',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Road Accident').length,
      color: '#1d4ed8',
    },
    {
      label: 'Respiratory Emergency',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Respiratory Emergency').length,
      color: '#d97706',
    },
    {
      label: 'Severe Burns',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Severe Burns').length,
      color: '#ea580c',
    },
    {
      label: 'Pregnancy Emergency',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Pregnancy Emergency').length,
      color: '#db2777',
    },
    {
      label: "Children's Emergency",
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === "Children's Emergency").length,
      color: '#0284c7',
    },
    {
      label: 'Other',
      count: requests.filter((r) => normalizeEmergencyTypeKey(r.emergencyType) === 'Other').length,
      color: '#64748b',
    },
  ];

  const maxTypeCount = Math.max(1, ...emergencyTypes.map((t) => t.count));

  const specialtyAvailability = ALL_MEDICAL_SPECIALTIES.filter(
    (spec) => spec !== 'Emergency Physician'
  ).map((spec) => {
    const matchingHospitals = hospitals.filter((h) => h.specialistsAvailable?.includes(spec));
    const availableCount = matchingHospitals.filter(
      (h) => (h.specialistAvailabilityStatus?.[spec] ?? 'Available') === 'Available'
    ).length;
    const onCallCount = matchingHospitals.filter(
      (h) => h.specialistAvailabilityStatus?.[spec] === 'On Call'
    ).length;
    const icuOpen = matchingHospitals.reduce((sum, h) => sum + h.availableIcuBeds, 0);
    return {
      spec,
      availableCount,
      onCallCount,
      icuOpen,
    };
  });

  const ambulanceCategoryStats = AMBULANCE_CATEGORY_OPTIONS.map((category) => {
    const units = ambulances.filter(
      (a) => normalizeAmbulanceCategory(a.type) === category
    );
    const availableUnits = units.filter((a) => a.status === 'Available').length;
    return {
      category,
      total: units.length,
      available: availableUnits,
    };
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Hospital ICU & General Capacity Stacked Bars */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#0b1f3a]">
                ICU Bed Capacity Breakdown by Hospital
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Available vs. reserved vs. occupied ICU capacity across network
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#0d9488]" /> Available
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#d97706]" /> Reserved
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-200" /> Occupied
              </span>
            </div>
          </div>

          <div className="space-y-3.5">
            {hospitals.map((h) => {
              const occupied = Math.max(
                0,
                h.totalIcuBeds - h.availableIcuBeds - h.reservedIcuBeds
              );
              const availPct = (h.availableIcuBeds / Math.max(1, h.totalIcuBeds)) * 100;
              const resPct = (h.reservedIcuBeds / Math.max(1, h.totalIcuBeds)) * 100;
              const occPct = Math.max(0, 100 - availPct - resPct);

              return (
                <div key={h.id}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="truncate font-medium text-slate-800">{h.name}</span>
                    <span className="font-mono-tabular shrink-0 text-slate-600">
                      {h.availableIcuBeds} open · {h.reservedIcuBeds} res · {occupied} occ /{' '}
                      {h.totalIcuBeds}
                    </span>
                  </div>
                  <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full bg-[#0d9488] transition-all duration-300"
                      style={{ width: `${availPct}%` }}
                    />
                    <div
                      className="h-full bg-[#d97706] transition-all duration-300"
                      style={{ width: `${resPct}%` }}
                    />
                    <div
                      className="h-full bg-slate-200 transition-all duration-300"
                      style={{ width: `${occPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Emergency Case Mix & Acuity Distribution */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#0b1f3a]">
                Specialty Emergency Requests &amp; Acuity Load
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Cardiac, Neurological, Kidney, Trauma, Respiratory, Burns, Obstetric, and Pediatric load
              </p>
            </div>
            <span className="font-mono-tabular text-xs font-medium text-slate-500">
              {requests.length} total cases
            </span>
          </div>

          <div className="space-y-2.5">
            {emergencyTypes.map((item) => {
              const widthPct = Math.round((item.count / maxTypeCount) * 100);
              return (
                <div key={item.label} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <span className="col-span-5 truncate font-medium text-slate-700">
                    {item.label}
                  </span>
                  <div className="col-span-5 h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${widthPct}%`, backgroundColor: item.color }}
                    />
                  </div>
                  <span className="font-mono-tabular col-span-2 text-right font-semibold text-slate-800">
                    {item.count}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-4 grid grid-cols-4 gap-3 border-t border-slate-100 pt-4 text-center">
            {(['Critical', 'High', 'Moderate', 'Low'] as const).map((sev) => {
              const cnt = requests.filter((r) => r.severity === sev).length;
              const colorClass =
                sev === 'Critical'
                  ? 'text-[#dc2626]'
                  : sev === 'High'
                    ? 'text-[#d97706]'
                    : sev === 'Moderate'
                      ? 'text-[#1d4ed8]'
                      : 'text-slate-600';
              return (
                <div key={sev} className="rounded-lg bg-slate-50 py-2">
                  <div className={`font-mono-tabular text-base font-bold ${colorClass}`}>{cnt}</div>
                  <div className="text-[11px] font-medium text-slate-500">{sev}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Specialty-wise Hospital Coverage & Ambulance Category Readiness */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0b1f3a]">
                Specialty-Wise Hospital Availability
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Active specialists on duty vs. on-call across registered hospitals
              </p>
            </div>
            <span className="font-mono-tabular text-xs font-medium text-slate-500">
              {hospitals.length} hospitals
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
            {specialtyAvailability.map((row) => (
              <div
                key={row.spec}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
              >
                <div className="truncate font-semibold text-[#0b1f3a]" title={row.spec}>
                  {row.spec}
                </div>
                <div className="font-mono-tabular mt-1 text-xs font-bold text-[#0d9488]">
                  {row.availableCount} Available
                </div>
                <div className="font-mono-tabular text-[11px] text-slate-500">
                  {row.onCallCount} On Call · {row.icuOpen} ICU
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0b1f3a]">
                Ambulance Fleet Readiness by Category
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Available ALS, BLS, Critical Care, and Neonatal dispatch units
              </p>
            </div>
            <span className="font-mono-tabular text-xs font-medium text-slate-500">
              {ambulances.length} total units
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
            {ambulanceCategoryStats.map((stat) => {
              const pct = stat.total > 0 ? Math.round((stat.available / stat.total) * 100) : 0;
              return (
                <div
                  key={stat.category}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0b1f3a]">{stat.category}</span>
                    <span className="font-mono-tabular font-bold text-[#1d4ed8]">
                      {stat.available}/{stat.total} ready
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-[#1d4ed8] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

