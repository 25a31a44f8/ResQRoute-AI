import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  ArrowRight,
  BedDouble,
  Building2,
  CheckCircle2,
  Clock,
  Search,
} from 'lucide-react';
import {
  getStageLabel,
  type AppNotification,
  type AppStateSnapshot,
  type EmergencyRequest,
} from '../types/mediroute';
import { formatRelativeAge, minutesSince } from '../lib/api';
import { LeafletMap } from './LeafletMap';
import { AnalyticsCharts } from './AnalyticsCharts';
import { VisualBanner } from './VisualBanner';

interface CommandDashboardProps {
  state: AppStateSnapshot;
  selectedRequestId: string | null;
  onSelectRequest: (id: string) => void;
  onNavigateModule: (moduleKey: string, requestId?: string) => void;
  onMarkNotificationsRead: () => void;
}

export function CommandDashboard({
  state,
  selectedRequestId,
  onSelectRequest,
  onNavigateModule,
  onMarkNotificationsRead,
}: CommandDashboardProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'pending' | 'completed'>('all');

  const { hospitals, ambulances, requests, notifications, hospitalAcceptanceRequests, staleThresholdMinutes } = state;

  const awaitingAcceptanceItems = requests
    .filter((r) => r.stage < 8 && !r.hospitalAcceptanceConfirmed)
    .map((r) => {
      const pendingWorkflow = hospitalAcceptanceRequests.find(
        (ar) =>
          ar.requestId === r.id &&
          (ar.status === 'Acceptance Requested' || ar.status === 'Acceptance Pending')
      );
      const targetHospital = r.selectedHospitalId
        ? hospitals.find((h) => h.id === r.selectedHospitalId)
        : pendingWorkflow
          ? hospitals.find((h) => h.id === pendingWorkflow.hospitalId)
          : undefined;
      return {
        request: r,
        pendingWorkflow,
        targetHospital,
      };
    });

  const totalRequests = requests.length;
  const activeAmbulances = ambulances.filter(
    (a) => a.status !== 'Available' && a.status !== 'Maintenance'
  ).length;
  const availableAmbulances = ambulances.filter((a) => a.status === 'Available').length;
  const availableHospitals = hospitals.filter((h) => h.acceptanceStatus === 'Accepting').length;
  const availableIcuBeds = hospitals.reduce((sum, h) => sum + h.availableIcuBeds, 0);
  const pendingRequests = requests.filter((r) => r.stage === 1).length;
  const completedEmergencies = requests.filter((r) => r.stage === 8).length;

  const staleHospitals = hospitals.filter(
    (h) => minutesSince(h.lastUpdated) >= staleThresholdMinutes
  );
  const delayedRequests = requests.filter((r) => r.delayedAlert && r.stage < 8);

  const filteredRequests = requests.filter((r) => {
    const matchesSearch =
      r.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.patientName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.emergencyType.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.locationLabel.toLowerCase().includes(searchTerm.toLowerCase());

    if (!matchesSearch) return false;
    if (statusFilter === 'pending') return r.stage === 1;
    if (statusFilter === 'active') return r.stage > 1 && r.stage < 8;
    if (statusFilter === 'completed') return r.stage === 8;
    return true;
  });

  const selectedRequest: EmergencyRequest | null =
    requests.find((r) => r.id === selectedRequestId) ?? null;

  const kpis = [
    {
      label: 'Total Emergency Requests',
      value: totalRequests,
      sub: `${requests.filter((r) => r.stage < 8).length} active in pipeline`,
      icon: Activity,
      tone: 'text-[#0b1f3a]',
    },
    {
      label: 'Active Ambulances',
      value: activeAmbulances,
      sub: `${availableAmbulances} units ready for dispatch`,
      icon: AmbulanceIcon,
      tone: 'text-[#1d4ed8]',
    },
    {
      label: 'Accepting Hospitals',
      value: availableHospitals,
      sub: `${hospitals.length} total network facilities`,
      icon: Building2,
      tone: 'text-[#0d9488]',
    },
    {
      label: 'Available ICU Beds',
      value: availableIcuBeds,
      sub: `${hospitals.reduce((s, h) => s + h.totalIcuBeds, 0)} total ICU capacity`,
      icon: BedDouble,
      tone: availableIcuBeds < 5 ? 'text-[#d97706]' : 'text-[#0d9488]',
    },
    {
      label: 'Pending Dispatch',
      value: pendingRequests,
      sub: 'Awaiting ambulance or hospital route',
      icon: Clock,
      tone: pendingRequests > 0 ? 'text-[#dc2626]' : 'text-slate-700',
    },
    {
      label: 'Completed Emergencies',
      value: completedEmergencies,
      sub: 'Handed off to receiving ER',
      icon: CheckCircle2,
      tone: 'text-[#16a34a]',
    },
  ];

  const getSeverityTextStyle = (severity: EmergencyRequest['severity']) => {
    switch (severity) {
      case 'Critical':
        return 'text-[#dc2626] font-semibold';
      case 'High':
        return 'text-[#d97706] font-semibold';
      case 'Moderate':
        return 'text-[#1d4ed8] font-medium';
      default:
        return 'text-slate-600 font-medium';
    }
  };

  const getNotifTone = (sev: AppNotification['severity']) => {
    switch (sev) {
      case 'critical':
        return 'text-[#dc2626]';
      case 'warning':
        return 'text-[#d97706]';
      case 'success':
        return 'text-[#16a34a]';
      default:
        return 'text-[#1d4ed8]';
    }
  };

  return (
    <div className="space-y-6">
      <VisualBanner
        eyebrow="MediRoute Coordinated Emergency Operations"
        title="Connect Patients, Ambulances, and Hospital Capacity in One Intelligent Loop"
        subtitle="Identify the nearest suitable hospital with verified bed availability, dispatch an equipped ambulance, and monitor optimal corridors to reduce critical emergency delays."
        imageSrc="/src/assets/images/mediroute_hero_dispatch_1796794689127.jpg"
        imageAlt="3D isometric MediRoute emergency ambulance navigating a glowing digital city dispatch map toward a hospital pin"
        metrics={[
          { label: 'Network Hospitals', value: String(hospitals.length) },
          { label: 'Available Ambulances', value: String(availableAmbulances) },
          { label: 'Open ICU Beds', value: String(availableIcuBeds) },
        ]}
        actions={
          <>
            <button
              onClick={() => onNavigateModule('request')}
              className="rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e40af] whitespace-nowrap"
            >
              Submit Emergency
            </button>
            <button
              onClick={() => onNavigateModule('recommendations')}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0b1f3a] transition-colors hover:border-[#0d9488] hover:text-[#0d9488] whitespace-nowrap"
            >
              Run AI Hospital Match
            </button>
          </>
        }
      />

      {/* Operational Warning Banner if stale beds or delayed units exist */}
      {(staleHospitals.length > 0 || delayedRequests.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#d97706]" />
            <div>
              <span className="font-semibold">Operational Attention Required: </span>
              <span>
                {delayedRequests.length > 0 &&
                  `${delayedRequests.length} delayed ambulance dispatch (${delayedRequests.map((d) => d.id).join(', ')})`}
                {delayedRequests.length > 0 && staleHospitals.length > 0 && ' · '}
                {staleHospitals.length > 0 &&
                  `${staleHospitals.length} hospital(s) with stale bed telemetry (>${staleThresholdMinutes}m)`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigateModule('beds')}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              Review Hospital Beds
            </button>
            <button
              onClick={() => onNavigateModule('tracking')}
              className="rounded-lg bg-[#0b1f3a] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#132f54] whitespace-nowrap shrink-0"
            >
              Open Live Tracking
            </button>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span className="truncate">{kpi.label}</span>
                <Icon className={`h-4 w-4 shrink-0 ${kpi.tone}`} />
              </div>
              <div className={`font-mono-tabular mt-2 text-2xl font-bold ${kpi.tone}`}>
                {kpi.value}
              </div>
              <div className="mt-1 truncate text-[11px] text-slate-500">{kpi.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Live Map + Notifications Split */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#0b1f3a]">
                Regional Emergency Operations Map
              </h2>
              <p className="text-xs text-slate-500">
                Simulated metropolitan telemetry · Click any patient, ambulance, or hospital marker to inspect
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onNavigateModule('request')}
                className="rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e40af] whitespace-nowrap shrink-0"
              >
                New Emergency Request
              </button>
            </div>
          </div>

          <LeafletMap
            hospitals={hospitals}
            ambulances={ambulances}
            requests={requests}
            selectedRequest={selectedRequest}
            onSelectRequest={(id) => onSelectRequest(id)}
            heightClass="h-[400px]"
          />
        </div>

        {/* Notifications Panel */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white xl:col-span-4">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#0b1f3a]">Recent Notifications</h2>
              <p className="text-[11px] text-slate-500">
                {notifications.filter((n) => !n.read).length} unread dispatch alerts
              </p>
            </div>
            <button
              onClick={onMarkNotificationsRead}
              className="text-xs font-medium text-[#1d4ed8] hover:underline whitespace-nowrap shrink-0"
            >
              Mark all read
            </button>
          </div>

          <div className="max-h-[395px] flex-1 divide-y divide-slate-100 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No notifications logged yet.
              </div>
            ) : (
              notifications.slice(0, 12).map((n) => (
                <div
                  key={n.id}
                  className={`px-4 py-3 transition-colors hover:bg-slate-50 ${
                    !n.read ? 'bg-blue-50/30' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={`text-xs font-semibold ${getNotifTone(n.severity)}`}>
                      {n.title}
                    </span>
                    <span className="font-mono-tabular shrink-0 text-[11px] text-slate-400">
                      {formatRelativeAge(n.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{n.message}</p>
                  {n.requestId && (
                    <button
                      onClick={() => {
                        onSelectRequest(n.requestId!);
                        onNavigateModule('tracking', n.requestId!);
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#0d9488] hover:underline"
                    >
                      Track {n.requestId}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Analytics Charts */}
      <AnalyticsCharts hospitals={hospitals} requests={requests} ambulances={ambulances} />

      {/* Hospitals Awaiting Acceptance */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#0b1f3a]">
              Hospitals Awaiting Acceptance
            </h2>
            <p className="text-xs text-slate-500">
              Active emergency cases without confirmed hospital acceptance yet — never auto-marked confirmed
            </p>
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-[#d97706]">
            {awaitingAcceptanceItems.length} awaiting confirmation
          </span>
        </div>

        {awaitingAcceptanceItems.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            All active emergency requests have confirmed receiving hospital acceptance.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {awaitingAcceptanceItems.slice(0, 6).map(({ request, pendingWorkflow, targetHospital }) => (
              <div
                key={request.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/40 p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono-tabular font-bold text-[#0b1f3a]">
                    {request.id} · {request.patientName}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-700">
                    {request.emergencyType} ({request.requiredSpecialty ?? 'Emergency Physician'})
                  </div>
                  <div className="mt-1 truncate text-[11px] font-medium text-amber-900">
                    {targetHospital
                      ? `${targetHospital.name} — ${pendingWorkflow?.status ?? 'Acceptance Pending'}`
                      : 'No receiving hospital contacted yet'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateModule('recommendations', request.id)}
                  className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  Open Match
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Emergency Request Table */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0b1f3a]">Emergency Request Queue</h2>
            <p className="text-xs text-slate-500">
              Select any incident to run AI hospital recommendations, allocate an ambulance, or inspect routes
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search ID, patient, location..."
                className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1d4ed8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'active', label: 'In Progress' },
                  { id: 'completed', label: 'Completed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === tab.id
                      ? 'bg-white text-[#0b1f3a] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="px-4 py-2.5">Request ID</th>
                <th className="px-4 py-2.5">Patient</th>
                <th className="px-4 py-2.5">Emergency & Severity</th>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Ambulance</th>
                <th className="px-4 py-2.5">Target Hospital</th>
                <th className="px-4 py-2.5">Journey Stage</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No emergency requests match the current filter.
                  </td>
                </tr>
              ) : (
                filteredRequests.map((req) => {
                  const hosp = hospitals.find((h) => h.id === req.selectedHospitalId);
                  const amb = ambulances.find((a) => a.id === req.assignedAmbulanceId);
                  const isSelected = selectedRequestId === req.id;

                  return (
                    <tr
                      key={req.id}
                      onClick={() => onSelectRequest(req.id)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                        isSelected ? 'bg-blue-50/50' : ''
                      }`}
                    >
                      <td className="font-mono-tabular px-4 py-2.5 font-semibold text-[#0b1f3a]">
                        {req.id}
                        {req.delayedAlert && (
                          <div className="mt-0.5 font-sans text-[10px] font-semibold text-[#dc2626]">
                            Delay Flagged
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{req.patientName}</div>
                        <div className="font-mono-tabular text-[11px] text-slate-500">
                          {req.contactNumber}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-800">{req.emergencyType}</div>
                        <div className={`text-[11px] ${getSeverityTextStyle(req.severity)}`}>
                          {req.severity} · {req.requiredSpecialty ?? 'Emergency Physician'} · {req.requiredBedType} Bed
                        </div>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-2.5 text-slate-600">
                        {req.locationLabel}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {amb ? (
                          <div>
                            <span className="font-mono-tabular font-medium text-[#0b1f3a]">
                              {amb.id}
                            </span>
                            <div className="text-[11px] text-slate-500">{amb.driverName}</div>
                          </div>
                        ) : (
                          <span className="font-medium text-[#d97706]">Unassigned</span>
                        )}
                      </td>
                      <td className="max-w-[180px] truncate px-4 py-2.5 text-slate-700">
                        {hosp ? (
                          <div>
                            <div className="truncate font-medium">{hosp.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {req.hospitalAcceptanceConfirmed
                                ? 'Acceptance Confirmed'
                                : 'Acceptance Pending'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">Not routed</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-mono-tabular text-[11px] font-semibold text-[#0d9488]">
                          Stage {req.stage}/8
                        </div>
                        <div className="max-w-[155px] truncate text-[11px] text-slate-600">
                          {getStageLabel(req.stage)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div
                          className="inline-flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            onClick={() => onNavigateModule('recommendations', req.id)}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0b1f3a] hover:border-[#0d9488] hover:text-[#0d9488] whitespace-nowrap"
                          >
                            AI Match
                          </button>
                          <button
                            onClick={() => onNavigateModule('tracking', req.id)}
                            className="rounded-md bg-[#0b1f3a] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#163661] whitespace-nowrap"
                          >
                            Track
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
