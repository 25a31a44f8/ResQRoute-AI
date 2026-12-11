import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance as AmbulanceIcon,
  Bell,
  BellOff,
  BellRing,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  HeartPulse,
  Info,
  Mail,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  SlidersHorizontal,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  AlertCategory,
  AlertPriority,
  AlertRecipientRole,
  AppStateSnapshot,
  AutomatedAlertRecord,
  ExternalChannelStatus,
  NotificationPreferenceSettings,
} from '../types/mediroute';
import { api, formatRelativeAge } from '../lib/api';
import { VisualBanner } from './VisualBanner';

import alertsHeaderImg from '../assets/images/module8_alerts_header_1796807705955.jpg';
import hospitalResponseImg from '../assets/images/module8_hospital_response_1796807706129.jpg';
import driverCrewImg from '../assets/images/ambulance_driver_crew_1796806243224.jpg';
import patientPickupImg from '../assets/images/module7_patient_pickup_1796807106672.jpg';
import requestConfirmedImg from '../assets/images/module1_submission_confirmed_1796796194324.jpg';

interface NotificationsAlertsModuleProps {
  state: AppStateSnapshot;
  selectedRequestId: string | null;
  onStateUpdated: (nextState: AppStateSnapshot, focusRequestId?: string) => void;
  onNavigateModule: (moduleKey: string, requestId?: string) => void;
}

const ROLE_OPTIONS: Array<{
  role: AlertRecipientRole;
  label: string;
  desc: string;
}> = [
  {
    role: 'Coordinator',
    label: 'Emergency Coordinator',
    desc: 'Critical escalations, fleet dispatch, hospital responses & deviations',
  },
  {
    role: 'Driver',
    label: 'Ambulance Driver',
    desc: 'New unit assignments, route deviation warnings & pickup milestones',
  },
  {
    role: 'Hospital Staff',
    label: 'Hospital Staff',
    desc: 'Incoming triage requests, bed updates & ambulance arrivals',
  },
  {
    role: 'Patient / Requester',
    label: 'Patient / Requester',
    desc: 'Request confirmation, ETA milestones & privacy-masked updates',
  },
];

const CATEGORY_TABS: Array<{
  key: 'All' | AlertCategory;
  label: string;
  icon: typeof Bell;
}> = [
  { key: 'All', label: 'All Notifications', icon: Bell },
  { key: 'Emergency', label: 'Emergency', icon: AlertTriangle },
  { key: 'Ambulance', label: 'Ambulance', icon: AmbulanceIcon },
  { key: 'Hospital', label: 'Hospital', icon: Building2 },
  { key: 'Patient', label: 'Patient', icon: HeartPulse },
  { key: 'System', label: 'System', icon: Settings },
];

type BrowserPermissionState = NotificationPermission | 'unsupported';

function getBrowserPermission(): BrowserPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getPriorityStyles(priority: AlertPriority): {
  badge: string;
  borderLeft: string;
  iconBg: string;
  label: string;
} {
  switch (priority) {
    case 'Critical':
      return {
        badge: 'bg-red-50 text-[#dc2626] border-red-200',
        borderLeft: 'border-l-4 border-l-[#dc2626]',
        iconBg: 'bg-red-100 text-[#dc2626]',
        label: 'Critical',
      };
    case 'High':
      return {
        badge: 'bg-amber-50 text-[#d97706] border-amber-200',
        borderLeft: 'border-l-4 border-l-[#d97706]',
        iconBg: 'bg-amber-100 text-[#d97706]',
        label: 'High Priority',
      };
    case 'Normal':
      return {
        badge: 'bg-blue-50 text-[#1d4ed8] border-blue-200',
        borderLeft: 'border-l-4 border-l-[#1d4ed8]',
        iconBg: 'bg-blue-100 text-[#1d4ed8]',
        label: 'Normal',
      };
    default:
      return {
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        borderLeft: 'border-l-4 border-l-slate-400',
        iconBg: 'bg-slate-100 text-slate-600',
        label: 'Informational',
      };
  }
}

function getStatusTriggerBadge(trigger: string): string {
  switch (trigger) {
    case 'ACCEPTED':
    case 'DRIVER ACCEPTED':
    case 'CONFIRMED':
    case 'PATIENT PICKED UP':
    case 'AT HOSPITAL':
    case 'COMPLETED':
    case 'AVAILABLE':
      return 'bg-emerald-50 text-[#16a34a] border-emerald-200';
    case 'REJECTED':
    case 'DRIVER REJECTED':
    case 'CANCELLED':
    case 'DEVIATION DETECTED':
    case 'UNABLE TO ACCEPT':
      return 'bg-red-50 text-[#dc2626] border-red-200';
    case 'PENDING':
      return 'bg-amber-50 text-[#d97706] border-amber-200';
    case 'ASSIGNED':
    case 'ON THE WAY':
    case 'AT PATIENT LOCATION':
    case 'TRANSPORTING':
    case 'REQUESTED':
    case 'AVAILABILITY UPDATED':
      return 'bg-blue-50 text-[#1d4ed8] border-blue-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function getAlertIcon(alert: AutomatedAlertRecord) {
  if (alert.priority === 'Critical') return ShieldAlert;
  switch (alert.category) {
    case 'Emergency':
      return BellRing;
    case 'Ambulance':
      return alert.statusTrigger === 'AT PATIENT LOCATION' ? Navigation : Truck;
    case 'Hospital':
      return Building2;
    case 'Patient':
      return UserCheck;
    default:
      return Info;
  }
}

function getModuleDestinationLabel(
  targetModule?: AutomatedAlertRecord['metadata']['targetModule']
): string {
  switch (targetModule) {
    case 'tracking':
      return 'Open in Live Tracking (Module 7)';
    case 'routing':
      return 'Open in Route Optimizer (Module 6)';
    case 'ambulances':
      return 'Open in Ambulance Fleet (Module 5)';
    case 'recommendations':
      return 'Open in Hospital Match (Module 4)';
    case 'beds':
      return 'Open in Hospital Beds (Module 3)';
    case 'location':
      return 'Open in Live Location (Module 2)';
    case 'request':
      return 'Open in Emergency Intake (Module 1)';
    default:
      return 'Open Command Center';
  }
}

function CategoryIllustrationThumb({
  src,
  alt,
  title,
  subtitle,
  fallbackIcon: Icon,
  accentColor,
}: {
  src: string;
  alt: string;
  title: string;
  subtitle: string;
  fallbackIcon: typeof Bell;
  accentColor: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100">
        {!failed ? (
          <img
            src={src}
            alt={alt}
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className={`flex h-full w-full items-center justify-center ${accentColor}`}>
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="truncate text-xs font-bold text-[#0b1f3a]">{title}</div>
        <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-600">{subtitle}</div>
      </div>
    </div>
  );
}

export function NotificationsAlertsModule({
  state,
  selectedRequestId,
  onStateUpdated,
  onNavigateModule,
}: NotificationsAlertsModuleProps) {
  const [activeRole, setActiveRole] = useState<AlertRecipientRole>('Coordinator');
  const [roleAlerts, setRoleAlerts] = useState<AutomatedAlertRecord[]>([]);
  const [summary, setSummary] = useState({
    totalAlerts: 0,
    unreadAlerts: 0,
    criticalEmergencyAlerts: 0,
    inAppDeliveredAlerts: 0,
    unacknowledgedCoordinatorAlerts: 0,
  });
  const [authDisclosure, setAuthDisclosure] = useState<string>(
    'Demo Role Switcher · No Login Session Configured'
  );
  const [externalChannels, setExternalChannels] = useState<ExternalChannelStatus[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreferenceSettings | null>(null);
  const [loadingRoleView, setLoadingRoleView] = useState(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Filters & view state
  const [activeTab, setActiveTab] = useState<'feed' | 'settings'>('feed');
  const [categoryFilter, setCategoryFilter] = useState<'All' | AlertCategory>('All');
  const [priorityFilter, setPriorityFilter] = useState<'All' | AlertPriority>('All');
  const [readFilter, setReadFilter] = useState<'All' | 'Unread' | 'Read'>('All');
  const [dateFilter, setDateFilter] = useState<'All' | '24h' | '1h'>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);

  // Browser notification state (honest opt-in)
  const [browserPermission, setBrowserPermission] = useState<BrowserPermissionState>(() =>
    getBrowserPermission()
  );
  const lastNotifiedAlertIdsRef = useRef<Set<string>>(new Set());

  const loadRoleAlerts = useCallback(async (role: AlertRecipientRole) => {
    setLoadingRoleView(true);
    try {
      const payload = await api.getModule8Alerts(role);
      setRoleAlerts(payload.alerts);
      setSummary(payload.summary);
      setAuthDisclosure(payload.authDisclosure);
      setExternalChannels(payload.externalChannels);
      setPreferences(payload.preferences);
      setSelectedAlertId((prev) => {
        if (prev && payload.alerts.some((a) => a.id === prev)) return prev;
        return payload.alerts[0]?.id ?? null;
      });
    } catch (err) {
      setFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setLoadingRoleView(false);
    }
  }, []);

  // Re-fetch scoped role view whenever global state refreshes or role switches
  useEffect(() => {
    void loadRoleAlerts(activeRole);
  }, [activeRole, state.automatedAlerts, state.notificationPreferences, loadRoleAlerts]);

  // Seed seen alert IDs initially & dispatch optional browser notifications ONLY when explicitly enabled + granted
  useEffect(() => {
    if (roleAlerts.length === 0) return;

    if (lastNotifiedAlertIdsRef.current.size === 0) {
      roleAlerts.forEach((a) => lastNotifiedAlertIdsRef.current.add(a.id));
      return;
    }

    const canSendBrowserNotification =
      Boolean(preferences?.browserNotificationsEnabled) &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted';

    const newUnread = roleAlerts.filter(
      (a) => !a.read && !lastNotifiedAlertIdsRef.current.has(a.id)
    );
    newUnread.forEach((a) => lastNotifiedAlertIdsRef.current.add(a.id));

    if (canSendBrowserNotification && newUnread.length > 0) {
      const latest = newUnread[0];
      try {
        new window.Notification(`MediRoute · ${latest.title}`, {
          body: latest.message,
        });
      } catch {
        // Ignore browser notification runtime restrictions
      }
    }
  }, [roleAlerts, preferences?.browserNotificationsEnabled]);

  const categoryCounts = useMemo(() => {
    const counts: Record<'All' | AlertCategory, number> = {
      All: roleAlerts.length,
      Emergency: 0,
      Ambulance: 0,
      Hospital: 0,
      Patient: 0,
      System: 0,
    };
    for (const a of roleAlerts) {
      counts[a.category] = (counts[a.category] ?? 0) + 1;
    }
    return counts;
  }, [roleAlerts]);

  const filteredAlerts = useMemo(() => {
    const nowMs = Date.now();
    const q = searchQuery.trim().toLowerCase();

    return roleAlerts.filter((a) => {
      if (categoryFilter !== 'All' && a.category !== categoryFilter) return false;
      if (priorityFilter !== 'All' && a.priority !== priorityFilter) return false;
      if (readFilter === 'Unread' && a.read) return false;
      if (readFilter === 'Read' && !a.read) return false;

      if (dateFilter !== 'All') {
        const createdMs = new Date(a.createdAt).getTime();
        const ageMs = Math.max(0, nowMs - createdMs);
        if (dateFilter === '1h' && ageMs > 60 * 60_000) return false;
        if (dateFilter === '24h' && ageMs > 24 * 60 * 60_000) return false;
      }

      if (q) {
        const haystack = [
          a.requestId ?? '',
          a.hospitalId ?? '',
          a.ambulanceId ?? '',
          a.title,
          a.message,
          a.statusTrigger,
          a.metadata.patientName ?? '',
          a.metadata.hospitalName ?? '',
          a.metadata.vehicleRegistrationNumber ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [roleAlerts, categoryFilter, priorityFilter, readFilter, dateFilter, searchQuery]);

  const priorityEscalations = useMemo(() => {
    return roleAlerts
      .filter(
        (a) =>
          (a.priority === 'Critical' && !a.acknowledged) ||
          (a.priority === 'Critical' && !a.read)
      )
      .slice(0, 4);
  }, [roleAlerts]);

  const selectedAlert = useMemo(() => {
    return (
      filteredAlerts.find((a) => a.id === selectedAlertId) ??
      roleAlerts.find((a) => a.id === selectedAlertId) ??
      filteredAlerts[0] ??
      null
    );
  }, [filteredAlerts, roleAlerts, selectedAlertId]);

  const recentActivity = useMemo(() => roleAlerts.slice(0, 5), [roleAlerts]);

  const handleMarkRead = async (alert: AutomatedAlertRecord) => {
    setActionBusy(`read:${alert.id}`);
    setFeedback(null);
    try {
      const res = await api.markModule8AlertRead(alert.id, activeRole);
      onStateUpdated(res.state);
      setFeedback({ type: 'success', text: `Marked "${alert.title}" as read.` });
    } catch (err) {
      setFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setActionBusy(null);
    }
  };

  const handleMarkAllRead = async () => {
    setActionBusy('read-all');
    setFeedback(null);
    try {
      const res = await api.markAllModule8AlertsRead({ role: activeRole });
      onStateUpdated(res.state);
      setFeedback({
        type: 'success',
        text: `All ${activeRole} notifications marked as read and retained in history.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setActionBusy(null);
    }
  };

  const handleAcknowledge = async (alert: AutomatedAlertRecord) => {
    setActionBusy(`ack:${alert.id}`);
    setFeedback(null);
    try {
      const res = await api.acknowledgeModule8Alert(
        alert.id,
        activeRole,
        'Emergency Coordinator'
      );
      onStateUpdated(res.state);
      setFeedback({
        type: 'success',
        text: `Priority alert acknowledged by Coordinator.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setActionBusy(null);
    }
  };

  const handleTogglePreference = async (
    key: keyof Omit<NotificationPreferenceSettings, 'role' | 'updatedAt'>,
    nextValue: boolean
  ) => {
    if (!preferences) return;
    setFeedback(null);

    let resolvedValue = nextValue;
    if (key === 'browserNotificationsEnabled' && nextValue) {
      const currentPerm = getBrowserPermission();
      setBrowserPermission(currentPerm);
      if (currentPerm === 'unsupported') {
        setFeedback({
          type: 'error',
          text: 'Browser notifications are not supported in this browser environment.',
        });
        return;
      }
      if (currentPerm === 'denied') {
        setFeedback({
          type: 'error',
          text: 'Browser notifications are blocked by your browser settings. Enable notifications in site permissions to turn this on.',
        });
        resolvedValue = false;
      } else if (currentPerm === 'default') {
        try {
          const result = await window.Notification.requestPermission();
          setBrowserPermission(result);
          if (result !== 'granted') {
            setFeedback({
              type: 'error',
              text:
                result === 'denied'
                  ? 'Browser notification permission was denied. In-App Notification Center delivery remains active.'
                  : 'Browser notification prompt dismissed. Enable when ready.',
            });
            resolvedValue = false;
          }
        } catch {
          resolvedValue = false;
        }
      }
    }

    setActionBusy(`pref:${key}`);
    try {
      const res = await api.updateModule8Preferences({
        role: activeRole,
        [key]: resolvedValue,
      });
      setPreferences(res.preferences);
      onStateUpdated(res.state);
      setFeedback({
        type: 'success',
        text: `Updated ${activeRole} notification preferences.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: (err as Error).message });
    } finally {
      setActionBusy(null);
    }
  };

  const handleTestBrowserAlert = () => {
    const perm = getBrowserPermission();
    setBrowserPermission(perm);
    if (perm !== 'granted') {
      setFeedback({
        type: 'error',
        text: 'Browser notification permission is not granted.',
      });
      return;
    }
    new window.Notification('MediRoute Notification Center', {
      body: `Test browser alert active for ${activeRole} view.`,
    });
    setFeedback({
      type: 'success',
      text: 'Dispatched browser test notification.',
    });
  };

  const handleOpenRelatedModule = (alert: AutomatedAlertRecord) => {
    const target = alert.metadata.targetModule ?? (alert.requestId ? 'tracking' : 'command');
    onNavigateModule(target, alert.requestId ?? undefined);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <VisualBanner
        eyebrow="MODULE 8 · AUTOMATED ALERTS & NOTIFICATION CENTER"
        title="Automated Alerts & Notifications"
        subtitle="Centralized in-app dispatch alerting across Emergency Intake, Hospital Capacity, Acceptance Responses, Ambulance Dispatch, Route Deviations, and Live Journey Milestones."
        imageSrc={alertsHeaderImg}
        imageAlt="Emergency coordination notification monitors"
        metrics={[
          { label: 'Active View Role', value: activeRole },
          { label: 'Total Alerts', value: String(summary.totalAlerts) },
          { label: 'Unread', value: String(summary.unreadAlerts) },
          {
            label: 'Priority Alerts',
            value: String(summary.criticalEmergencyAlerts),
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveTab('feed')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'feed'
                  ? 'bg-[#0b1f3a] text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <BellRing className="h-3.5 w-3.5" />
              Alert Center
            </button>
            <button
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'settings'
                  ? 'bg-[#1d4ed8] text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Notification Settings
            </button>
          </div>
        }
      />

      {/* Role Switcher & Transparent Disclosure Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0b1f3a]">
                Recipient View Scope
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                <Shield className="h-3 w-3" />
                Demo Role Switcher · No Login Session Configured
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">{authDisclosure}</p>
          </div>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Notification recipient role">
            {ROLE_OPTIONS.map((opt) => {
              const active = activeRole === opt.role;
              return (
                <button
                  key={opt.role}
                  type="button"
                  onClick={() => setActiveRole(opt.role)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[#1d4ed8] bg-[#1d4ed8] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                  title={opt.desc}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {activeRole === 'Patient / Requester' && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            <Shield className="h-4 w-4 shrink-0 text-[#1d4ed8]" />
            <span>
              Privacy Protection Active: Direct ambulance driver phone numbers are automatically
              redacted on the server for Patient / Requester views.
            </span>
          </div>
        )}
      </section>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-[#dc2626]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16a34a]" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-[#dc2626]" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Total Notifications</span>
            <Bell className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {summary.totalAlerts}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Scoped to {activeRole}</div>
        </div>

        <div className="rounded-xl border border-blue-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Unread Notifications</span>
            <BellRing className="h-4 w-4 text-[#1d4ed8]" />
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#1d4ed8]">
            {summary.unreadAlerts}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Awaiting review</div>
        </div>

        <div className="rounded-xl border border-red-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Emergency Alerts</span>
            <ShieldAlert className="h-4 w-4 text-[#dc2626]" />
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#dc2626]">
            {summary.criticalEmergencyAlerts}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Critical & High priority</div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">In-App Delivered</span>
            <CheckCircle2 className="h-4 w-4 text-[#16a34a]" />
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#16a34a]">
            {summary.inAppDeliveredAlerts}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Saved & surfaced in-app</div>
        </div>

        <div className="col-span-2 rounded-xl border border-amber-200 bg-white p-4 lg:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              {activeRole === 'Coordinator' ? 'Needs Coordinator Ack' : 'External SMS/Push'}
            </span>
            {activeRole === 'Coordinator' ? (
              <AlertTriangle className="h-4 w-4 text-[#d97706]" />
            ) : (
              <Smartphone className="h-4 w-4 text-slate-500" />
            )}
          </div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#0b1f3a]">
            {activeRole === 'Coordinator' ? summary.unacknowledgedCoordinatorAlerts : 'Offline'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {activeRole === 'Coordinator'
              ? 'Unacknowledged critical events'
              : 'External gateways not configured'}
          </div>
        </div>
      </section>

      {/* Healthcare Visual Overview Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <CategoryIllustrationThumb
          src={requestConfirmedImg}
          alt="Emergency intake confirmation"
          title="Emergency Intake & Escalations"
          subtitle="Request submission confirmations and zero-ambulance escalation alerts."
          fallbackIcon={HeartPulse}
          accentColor="bg-red-100 text-[#dc2626]"
        />
        <CategoryIllustrationThumb
          src={driverCrewImg}
          alt="Ambulance crew dispatch"
          title="Ambulance & Driver Alerts"
          subtitle="Unit assignment, driver accept/reject notifications, and route deviation checks."
          fallbackIcon={Truck}
          accentColor="bg-blue-100 text-[#1d4ed8]"
        />
        <CategoryIllustrationThumb
          src={hospitalResponseImg}
          alt="Hospital triage coordination"
          title="Hospital Readiness & Responses"
          subtitle="Bed capacity updates and Accepted, Pending, or Rejected ER decisions."
          fallbackIcon={Building2}
          accentColor="bg-emerald-100 text-[#16a34a]"
        />
        <CategoryIllustrationThumb
          src={patientPickupImg}
          alt="Patient pickup and arrival milestones"
          title="Pickup & Arrival Milestones"
          subtitle="Stage-verified arrival at scene, patient pickup confirmation, and completion."
          fallbackIcon={UserCheck}
          accentColor="bg-amber-100 text-[#d97706]"
        />
      </section>

      {activeTab === 'feed' ? (
        <>
          {/* Priority Critical Alert Queue */}
          {priorityEscalations.length > 0 && (
            <section className="rounded-xl border border-red-200 bg-white p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-100 text-[#dc2626]">
                    <ShieldAlert className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f3a]">
                      Priority Escalation Queue ({priorityEscalations.length})
                    </h3>
                    <p className="text-xs text-slate-600">
                      Critical dispatch exceptions requiring immediate coordinator visibility or action.
                    </p>
                  </div>
                </div>
                {selectedRequestId && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery(selectedRequestId)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-[#0b1f3a] hover:bg-slate-100"
                  >
                    Filter Selected Case ({selectedRequestId})
                  </button>
                )}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {priorityEscalations.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex flex-col justify-between rounded-lg border border-red-200 bg-red-50/40 p-3.5"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-red-200 bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#dc2626]">
                            CRITICAL · {alert.statusTrigger}
                          </span>
                          {alert.requestId && (
                            <span className="font-mono-tabular rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#0b1f3a]">
                              {alert.requestId}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {formatRelativeAge(alert.createdAt)}
                        </span>
                      </div>
                      <h4 className="mt-2 text-xs font-bold text-[#0b1f3a]">{alert.title}</h4>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700">{alert.message}</p>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 pt-2">
                      {activeRole === 'Coordinator' && !alert.acknowledged && (
                        <button
                          type="button"
                          onClick={() => void handleAcknowledge(alert)}
                          disabled={actionBusy === `ack:${alert.id}`}
                          className="inline-flex items-center gap-1 rounded-md bg-[#dc2626] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />
                          {actionBusy === `ack:${alert.id}` ? 'Acknowledging...' : 'Acknowledge'}
                        </button>
                      )}
                      {alert.acknowledged && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#16a34a]">
                          <CheckCheck className="h-3 w-3" />
                          Acknowledged
                        </span>
                      )}
                      {!alert.read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(alert)}
                          disabled={actionBusy === `read:${alert.id}`}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Mark Read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenRelatedModule(alert)}
                        className="ml-auto inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-blue-50"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Inspect Case
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Category Filter Strip + Search / Filters */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORY_TABS.map((cat) => {
                  const Icon = cat.icon;
                  const active = categoryFilter === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setCategoryFilter(cat.key)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#0b1f3a] bg-[#0b1f3a] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{cat.label}</span>
                      <span
                        className={`font-mono-tabular rounded px-1.5 py-0.5 text-[10px] ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {categoryCounts[cat.key] ?? 0}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadRoleAlerts(activeRole)}
                  disabled={loadingRoleView}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingRoleView ? 'animate-spin' : ''}`} />
                  Sync
                </button>
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  disabled={summary.unreadAlerts === 0 || actionBusy === 'read-all'}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark All as Read
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Request ID, patient, hospital..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1d4ed8] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <select
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as 'All' | AlertPriority)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1d4ed8] focus:outline-none"
                >
                  <option value="All">All Priorities</option>
                  <option value="Critical">Critical Only</option>
                  <option value="High">High Priority</option>
                  <option value="Normal">Normal</option>
                  <option value="Informational">Informational</option>
                </select>
              </div>

              <div>
                <select
                  aria-label="Filter by read status"
                  value={readFilter}
                  onChange={(e) => setReadFilter(e.target.value as 'All' | 'Unread' | 'Read')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1d4ed8] focus:outline-none"
                >
                  <option value="All">All Read States</option>
                  <option value="Unread">Unread Only</option>
                  <option value="Read">Read History Only</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <select
                  aria-label="Filter by date range"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as 'All' | '24h' | '1h')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1d4ed8] focus:outline-none"
                >
                  <option value="All">All Dates</option>
                  <option value="24h">Last 24 Hours</option>
                  <option value="1h">Last 1 Hour</option>
                </select>
              </div>
            </div>
          </section>

          {/* Main Split Layout: Chronological Notification List + Detail Inspector & Recent Activity */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Notification History List */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0b1f3a]">
                    Notification History ({filteredAlerts.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Chronological event log persisted in database · Read records remain audit-retained.
                  </p>
                </div>
                {(categoryFilter !== 'All' ||
                  priorityFilter !== 'All' ||
                  readFilter !== 'All' ||
                  dateFilter !== 'All' ||
                  searchQuery.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter('All');
                      setPriorityFilter('All');
                      setReadFilter('All');
                      setDateFilter('All');
                      setSearchQuery('');
                    }}
                    className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                  >
                    Clear Filters
                  </button>
                )}
              </div>

              {loadingRoleView && roleAlerts.length === 0 ? (
                <div className="mt-4 space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100" />
                  ))}
                </div>
              ) : filteredAlerts.length === 0 ? (
                <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center">
                  <BellOff className="mx-auto h-7 w-7 text-slate-400" />
                  <div className="mt-2 text-xs font-bold text-[#0b1f3a]">
                    No matching notifications for {activeRole}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Trigger an emergency request, hospital response, ambulance dispatch, or stage update
                    to see automated notifications appear here.
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {filteredAlerts.map((alert) => {
                    const pStyles = getPriorityStyles(alert.priority);
                    const Icon = getAlertIcon(alert);
                    const isSelected = selectedAlert?.id === alert.id;
                    return (
                      <div
                        key={alert.id}
                        onClick={() => setSelectedAlertId(alert.id)}
                        className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                          !alert.read ? `${pStyles.borderLeft} bg-blue-50/30` : 'border-slate-200 bg-white'
                        } ${isSelected ? 'ring-2 ring-[#1d4ed8]/30 border-[#1d4ed8]' : 'hover:bg-slate-50/80'}`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${pStyles.iconBg}`}
                          >
                            <Icon className="h-4 w-4" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${pStyles.badge}`}
                                >
                                  {pStyles.label}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getStatusTriggerBadge(
                                    alert.statusTrigger
                                  )}`}
                                >
                                  {alert.statusTrigger}
                                </span>
                                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  {alert.category}
                                </span>
                                {alert.requestId && (
                                  <span className="font-mono-tabular rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#1d4ed8]">
                                    {alert.requestId}
                                  </span>
                                )}
                                {alert.isSimulated && (
                                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                    Simulated Demo
                                  </span>
                                )}
                              </div>

                              <span className="text-[11px] text-slate-500">
                                {formatRelativeAge(alert.createdAt)}
                              </span>
                            </div>

                            <div className="mt-1.5 flex items-center gap-2">
                              {!alert.read && (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-[#1d4ed8]"
                                  title="Unread notification"
                                />
                              )}
                              <h4 className="truncate text-xs font-bold text-[#0b1f3a]">
                                {alert.title}
                              </h4>
                            </div>

                            <p className="mt-1 text-xs leading-relaxed text-slate-600">
                              {alert.message}
                            </p>

                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                <span>{formatDateTime(alert.createdAt)}</span>
                                <span>·</span>
                                <span
                                  className={
                                    alert.read
                                      ? 'font-medium text-[#16a34a]'
                                      : 'font-semibold text-[#1d4ed8]'
                                  }
                                >
                                  {alert.deliveryStatus}
                                </span>
                              </div>

                              <div
                                className="flex flex-wrap items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!alert.read && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkRead(alert)}
                                    disabled={actionBusy === `read:${alert.id}`}
                                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Mark Read
                                  </button>
                                )}
                                {activeRole === 'Coordinator' &&
                                  alert.priority === 'Critical' &&
                                  !alert.acknowledged && (
                                    <button
                                      type="button"
                                      onClick={() => void handleAcknowledge(alert)}
                                      disabled={actionBusy === `ack:${alert.id}`}
                                      className="rounded-md bg-[#dc2626] px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                                    >
                                      Acknowledge
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenRelatedModule(alert)}
                                  className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-blue-100"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  Open
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column: Notification Detail Inspector + Recent Notification Activity */}
            <div className="space-y-6 lg:col-span-5">
              {/* Detail Panel */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#0b1f3a]">Notification Details</h3>
                    <p className="text-xs text-slate-500">
                      Structured metadata, privacy scope, and module deep link.
                    </p>
                  </div>
                  {selectedAlert && (
                    <span className="font-mono-tabular rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {selectedAlert.id}
                    </span>
                  )}
                </div>

                {selectedAlert ? (
                  <div className="mt-4 space-y-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                            getPriorityStyles(selectedAlert.priority).badge
                          }`}
                        >
                          {selectedAlert.priority}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${getStatusTriggerBadge(
                            selectedAlert.statusTrigger
                          )}`}
                        >
                          {selectedAlert.statusTrigger}
                        </span>
                        <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          {selectedAlert.recipientRole}
                        </span>
                      </div>
                      <h4 className="mt-2 text-sm font-bold text-[#0b1f3a]">
                        {selectedAlert.title}
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700">
                        {selectedAlert.message}
                      </p>
                    </div>

                    <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/70 text-xs">
                      <div className="flex justify-between gap-3 px-3 py-2">
                        <dt className="text-slate-500">Event Type</dt>
                        <dd className="font-semibold text-[#0b1f3a]">{selectedAlert.eventType}</dd>
                      </div>
                      <div className="flex justify-between gap-3 px-3 py-2">
                        <dt className="text-slate-500">Trigger Source</dt>
                        <dd className="text-right font-medium text-slate-800">
                          {selectedAlert.metadata.triggerModule ?? 'MediRoute Workflow'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3 px-3 py-2">
                        <dt className="text-slate-500">Delivery Channel</dt>
                        <dd className="font-medium text-slate-800">{selectedAlert.channelLabel}</dd>
                      </div>
                      <div className="flex justify-between gap-3 px-3 py-2">
                        <dt className="text-slate-500">Delivery Status</dt>
                        <dd className="font-semibold text-[#1d4ed8]">
                          {selectedAlert.deliveryStatus}
                        </dd>
                      </div>
                      {selectedAlert.requestId && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Emergency Request</dt>
                          <dd className="font-mono-tabular font-bold text-[#0b1f3a]">
                            {selectedAlert.requestId}
                          </dd>
                        </div>
                      )}
                      {selectedAlert.metadata.patientName && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Patient</dt>
                          <dd className="font-medium text-slate-800">
                            {selectedAlert.metadata.patientName}
                            {selectedAlert.metadata.emergencyType
                              ? ` · ${selectedAlert.metadata.emergencyType}`
                              : ''}
                          </dd>
                        </div>
                      )}
                      {selectedAlert.metadata.locationLabel && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="flex items-center gap-1 text-slate-500">
                            <MapPin className="h-3 w-3" />
                            Location
                          </dt>
                          <dd className="text-right font-medium text-slate-800">
                            {selectedAlert.metadata.locationLabel}
                          </dd>
                        </div>
                      )}
                      {(selectedAlert.ambulanceId || selectedAlert.metadata.driverName) && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Ambulance / Driver</dt>
                          <dd className="text-right font-medium text-slate-800">
                            {selectedAlert.ambulanceId ?? 'Assigned Unit'}
                            {selectedAlert.metadata.vehicleRegistrationNumber
                              ? ` (${selectedAlert.metadata.vehicleRegistrationNumber})`
                              : ''}
                            {selectedAlert.metadata.driverName
                              ? ` · ${selectedAlert.metadata.driverName}`
                              : ''}
                          </dd>
                        </div>
                      )}
                      {(selectedAlert.metadata.driverContactNumber ||
                        selectedAlert.metadata.driverContactRedacted) && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="flex items-center gap-1 text-slate-500">
                            <Phone className="h-3 w-3" />
                            Driver Contact
                          </dt>
                          <dd className="font-mono-tabular font-medium text-slate-800">
                            {selectedAlert.metadata.driverContactRedacted
                              ? 'Redacted for Requester Privacy'
                              : selectedAlert.metadata.driverContactNumber}
                          </dd>
                        </div>
                      )}
                      {selectedAlert.metadata.hospitalName && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Hospital</dt>
                          <dd className="text-right font-medium text-slate-800">
                            {selectedAlert.metadata.hospitalName}
                            {selectedAlert.metadata.hospitalResponseStatus
                              ? ` (${selectedAlert.metadata.hospitalResponseStatus})`
                              : ''}
                          </dd>
                        </div>
                      )}
                      {selectedAlert.metadata.hospitalAvailabilitySummary && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Bed Snapshot</dt>
                          <dd className="font-mono-tabular text-right font-medium text-slate-800">
                            {selectedAlert.metadata.hospitalAvailabilitySummary}
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-3 px-3 py-2">
                        <dt className="text-slate-500">Created At</dt>
                        <dd className="font-mono-tabular text-slate-700">
                          {formatDateTime(selectedAlert.createdAt)}
                        </dd>
                      </div>
                      {selectedAlert.readAt && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Read At</dt>
                          <dd className="font-mono-tabular text-[#16a34a]">
                            {formatDateTime(selectedAlert.readAt)}
                          </dd>
                        </div>
                      )}
                      {selectedAlert.acknowledgedAt && (
                        <div className="flex justify-between gap-3 px-3 py-2">
                          <dt className="text-slate-500">Acknowledged</dt>
                          <dd className="font-mono-tabular text-[#16a34a]">
                            {selectedAlert.acknowledgedBy ?? 'Coordinator'} ·{' '}
                            {formatDateTime(selectedAlert.acknowledgedAt)}
                          </dd>
                        </div>
                      )}
                    </dl>

                    <div className="flex flex-wrap items-center gap-2">
                      {!selectedAlert.read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(selectedAlert)}
                          disabled={actionBusy === `read:${selectedAlert.id}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Mark as Read
                        </button>
                      )}
                      {activeRole === 'Coordinator' &&
                        selectedAlert.priority === 'Critical' &&
                        !selectedAlert.acknowledged && (
                          <button
                            type="button"
                            onClick={() => void handleAcknowledge(selectedAlert)}
                            disabled={actionBusy === `ack:${selectedAlert.id}`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#dc2626] px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Acknowledge Alert
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => handleOpenRelatedModule(selectedAlert)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {getModuleDestinationLabel(selectedAlert.metadata.targetModule)}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-slate-500">
                    Select any notification item to inspect complete alert metadata.
                  </p>
                )}
              </div>

              {/* Recent Notification Activity Feed */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-[#1d4ed8]" />
                    <h3 className="text-sm font-bold text-[#0b1f3a]">Recent Activity</h3>
                  </div>
                  <span className="text-[11px] text-slate-500">Latest {recentActivity.length}</span>
                </div>

                <div className="mt-3 space-y-2.5">
                  {recentActivity.length === 0 ? (
                    <p className="text-xs text-slate-500">No recent alert activity recorded.</p>
                  ) : (
                    recentActivity.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedAlertId(item.id)}
                        className="flex w-full items-start justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-left hover:bg-slate-100/80"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                item.priority === 'Critical'
                                  ? 'bg-[#dc2626]'
                                  : item.priority === 'High'
                                    ? 'bg-[#d97706]'
                                    : 'bg-[#1d4ed8]'
                              }`}
                            />
                            <span className="truncate text-xs font-semibold text-[#0b1f3a]">
                              {item.title}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">
                            {item.statusTrigger} · {item.category}
                            {item.requestId ? ` · ${item.requestId}` : ''}
                          </div>
                        </div>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {formatRelativeAge(item.createdAt)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>
        </>
      ) : (
        /* Notification Settings & Channel Transparency Section */
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-[#0b1f3a]">
                Notification Preferences — {activeRole}
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Configure which automated status-change alerts are subscribed for {activeRole}. Saved
                directly to the MediRoute database.
              </p>
            </div>

            {preferences ? (
              <div className="mt-4 space-y-3">
                {(
                  [
                    {
                      key: 'inAppEnabled',
                      label: 'In-App Notification Center',
                      desc: 'Store and highlight automated operational notifications inside MediRoute.',
                    },
                    {
                      key: 'emergencyAlerts',
                      label: 'Emergency Alerts',
                      desc: 'Request confirmations, zero-ambulance alerts, and critical triage escalations.',
                    },
                    {
                      key: 'ambulanceAssignmentAlerts',
                      label: 'Ambulance Assignment & Driver Alerts',
                      desc: 'Unit assignments, driver accept/reject decisions, and route deviation alerts.',
                    },
                    {
                      key: 'hospitalResponseAlerts',
                      label: 'Hospital Response & Bed Capacity Alerts',
                      desc: 'Hospital acceptance confirmations, rejections, pending responses, and bed updates.',
                    },
                    {
                      key: 'patientPickupAlerts',
                      label: 'Patient Pickup Alerts',
                      desc: 'Confirmation when the patient is picked up and transport begins.',
                    },
                    {
                      key: 'ambulanceArrivalAlerts',
                      label: 'Ambulance Arrival Alerts',
                      desc: 'Arrival at patient scene and arrival at the receiving hospital.',
                    },
                    {
                      key: 'generalStatusUpdates',
                      label: 'General System & Registry Updates',
                      desc: 'New hospital or ambulance registrations and informational operational changes.',
                    },
                  ] as const
                ).map((item) => {
                  const enabled = preferences[item.key];
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 p-3.5"
                    >
                      <div>
                        <div className="text-xs font-bold text-[#0b1f3a]">{item.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-600">{item.desc}</div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        disabled={actionBusy === `pref:${item.key}`}
                        onClick={() => void handleTogglePreference(item.key, !enabled)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          enabled ? 'bg-[#1d4ed8]' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            enabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}

                {/* Browser Notifications (Honest Opt-in & Permission Handling) */}
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#0b1f3a]">
                          Browser Notifications (Optional)
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            browserPermission === 'granted'
                              ? 'border-emerald-200 bg-emerald-50 text-[#16a34a]'
                              : browserPermission === 'denied'
                                ? 'border-red-200 bg-red-50 text-[#dc2626]'
                                : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          Permission: {browserPermission}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        Only delivers browser alerts if explicitly permitted above. In-App alerts
                        always work even when browser permissions are denied.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={preferences.browserNotificationsEnabled}
                      disabled={actionBusy === 'pref:browserNotificationsEnabled'}
                      onClick={() =>
                        void handleTogglePreference(
                          'browserNotificationsEnabled',
                          !preferences.browserNotificationsEnabled
                        )
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        preferences.browserNotificationsEnabled && browserPermission === 'granted'
                          ? 'bg-[#16a34a]'
                          : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          preferences.browserNotificationsEnabled && browserPermission === 'granted'
                            ? 'translate-x-6'
                            : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {browserPermission === 'granted' && preferences.browserNotificationsEnabled && (
                    <div className="mt-2.5 flex items-center justify-between border-t border-blue-100 pt-2.5">
                      <span className="text-[11px] text-slate-600">
                        Browser permission granted for live tab alerts.
                      </span>
                      <button
                        type="button"
                        onClick={handleTestBrowserAlert}
                        className="rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] hover:bg-blue-50"
                      >
                        Send Test Browser Alert
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-900">
                  <strong>Safety Policy:</strong> Critical priority alerts (Zero ambulances available,
                  Driver rejection, Hospital rejection, Route deviation, or Hospital unavailability)
                  cannot be silently suppressed so critical emergency escalations remain visible.
                </div>
              </div>
            ) : (
              <div className="mt-4 h-48 animate-pulse rounded-lg bg-slate-100" />
            )}
          </div>

          {/* External Channels Transparency Disclosure */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-sm font-bold text-[#0b1f3a]">
                  External Messaging Gateways
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Transparent integration status for external carriers. MediRoute never claims SMS,
                  Email, WhatsApp, or Mobile Push delivery unless connected.
                </p>
              </div>

              <div className="mt-4 space-y-3">
                {externalChannels.map((ch) => {
                  const Icon =
                    ch.channel === 'SMS Gateway'
                      ? MessageSquare
                      : ch.channel === 'Email Service'
                        ? Mail
                        : ch.channel === 'WhatsApp Alerting'
                          ? Phone
                          : Smartphone;
                  return (
                    <div
                      key={ch.channel}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Icon className="h-4 w-4 text-slate-600" />
                          <span className="text-xs font-bold text-[#0b1f3a]">{ch.channel}</span>
                        </div>
                        <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          {ch.status}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-snug text-slate-600">{ch.note}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h4 className="text-xs font-bold text-[#0b1f3a]">Active In-App Delivery Channel</h4>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                All automated alerts across Modules 1–7 are persisted in SQLite with duplicate
                event-key protection and surfaced immediately in this In-App Notification Center.
              </p>
              <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                <span className="font-semibold text-[#16a34a]">In-App Notification Center</span>
                <span className="font-mono-tabular font-bold text-[#16a34a]">Active</span>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
