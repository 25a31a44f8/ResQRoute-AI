import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BedDouble,
  BellRing,
  BrainCircuit,
  Compass,
  FilePlus2,
  LayoutDashboard,
  Menu,
  Navigation,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Truck,
  X,
} from 'lucide-react';
import type { AppStateSnapshot } from './types/mediroute';
import { api } from './lib/api';
import { CommandDashboard } from './components/CommandDashboard';
import { EmergencyIntakeModule } from './components/EmergencyIntakeModule';
import { LocationDetectionModule } from './components/LocationDetectionModule';
import { HospitalBedsModule } from './components/HospitalBedsModule';
import { AiRecommendationsModule } from './components/AiRecommendationsModule';
import { AmbulanceAllocationModule } from './components/AmbulanceAllocationModule';
import { RouteOptimizationModule } from './components/RouteOptimizationModule';
import { LiveTrackingModule } from './components/LiveTrackingModule';
import { NotificationsAlertsModule } from './components/NotificationsAlertsModule';

type ModuleKey =
  | 'command'
  | 'request'
  | 'location'
  | 'beds'
  | 'recommendations'
  | 'ambulances'
  | 'routing'
  | 'tracking'
  | 'alerts';

const NAV_ITEMS: Array<{
  key: ModuleKey;
  label: string;
  shortDesc: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    key: 'command',
    label: 'Command Center',
    shortDesc: 'Overview & active queue',
    icon: LayoutDashboard,
  },
  {
    key: 'request',
    label: 'Emergency Intake',
    shortDesc: 'Module 1 · Log request',
    icon: FilePlus2,
  },
  {
    key: 'location',
    label: 'Live Location',
    shortDesc: 'Module 2 · GPS & pins',
    icon: Compass,
  },
  {
    key: 'beds',
    label: 'Hospital Beds',
    shortDesc: 'Module 3 · Capacity admin',
    icon: BedDouble,
  },
  {
    key: 'recommendations',
    label: 'AI Hospital Match',
    shortDesc: 'Module 4 · Weighted rank',
    icon: BrainCircuit,
  },
  {
    key: 'ambulances',
    label: 'Ambulance Fleet',
    shortDesc: 'Module 5 · Smart dispatch',
    icon: Truck,
  },
  {
    key: 'routing',
    label: 'Route Optimizer',
    shortDesc: 'Module 6 · OSRM corridors',
    icon: RouteIcon,
  },
  {
    key: 'tracking',
    label: 'Live Tracking',
    shortDesc: 'Module 7 · 8-stage timeline',
    icon: Navigation,
  },
  {
    key: 'alerts',
    label: 'Alerts & Notifications',
    shortDesc: 'Module 8 · Automated alerts',
    icon: BellRing,
  },
];

export default function App() {
  const [activeModule, setActiveModule] = useState<ModuleKey>('command');
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fetchState = useCallback(async (opts?: { isRetry?: boolean }) => {
    if (opts?.isRetry) {
      setRetrying(true);
    }
    try {
      const snapshot = await api.getState();
      setErrorMsg(null);
      setState(snapshot);
      setSelectedRequestId((prev) => {
        if (prev && snapshot.requests.some((r) => r.id === prev)) return prev;
        return snapshot.requests[0]?.id ?? null;
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to reach MediRoute backend API.'
      );
    } finally {
      setLoading(false);
      setRetrying(false);
    }
  }, []);

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  const handleStateUpdated = (nextState: AppStateSnapshot, focusRequestId?: string) => {
    setState(nextState);
    if (focusRequestId) {
      setSelectedRequestId(focusRequestId);
    }
  };

  const handleNavigateModule = (moduleKey: string, requestId?: string) => {
    if (requestId) {
      setSelectedRequestId(requestId);
    }
    setActiveModule(moduleKey as ModuleKey);
    setMobileMenuOpen(false);
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      const res = await api.resetDemo();
      setState(res.state);
      setSelectedRequestId(res.state.requests[0]?.id ?? null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setResetting(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    try {
      const res = await api.markNotificationsRead();
      setState(res.state);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.key === activeModule) ?? NAV_ITEMS[0];
  const selectedRequest =
    state?.requests.find((r) => r.id === selectedRequestId) ?? state?.requests[0] ?? null;

  const unreadAlerts =
    state?.automatedAlerts.filter((a) => !a.read && a.recipientRole === 'Coordinator').length ??
    state?.notifications.filter((n) => !n.read).length ??
    0;

  return (
    <div className="flex min-h-screen bg-[#f8fafc] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-[#0b1f3a] text-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0d9488] text-white">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="text-base font-bold tracking-tight text-white">MediRoute</div>
              <div className="text-[11px] text-slate-300">Emergency Dispatch</div>
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-md p-1 text-slate-300 hover:bg-white/10 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Clearly visible DEMO MODE banner in sidebar */}
        <div className="mx-4 mt-4 rounded-lg border border-amber-400/30 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-100">
          <div className="font-semibold tracking-wide text-amber-300">DEMO MODE</div>
          <div className="mt-0.5 leading-snug text-amber-100/90">
            Simulated hospital beds, GPS, and dispatch data for demonstration.
          </div>
        </div>

        <nav className="mt-4 flex-1 space-y-1 px-3 pb-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.key;
            return (
              <button
                key={item.key}
                onClick={() => handleNavigateModule(item.key)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                  isActive
                    ? 'bg-[#0d9488] text-white'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold">{item.label}</div>
                  <div
                    className={`truncate text-[10px] ${
                      isActive ? 'text-teal-50' : 'text-slate-400'
                    }`}
                  >
                    {item.shortDesc}
                  </div>
                </div>
                {item.key === 'alerts' && unreadAlerts > 0 && (
                  <span
                    className={`font-mono-tabular shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      isActive ? 'bg-white text-[#0d9488]' : 'bg-[#dc2626] text-white'
                    }`}
                  >
                    {unreadAlerts}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4">
          <button
            onClick={handleResetDemo}
            disabled={resetting}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
            {resetting ? 'Resetting Demo...' : 'Reset Demo Data'}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>MediRoute</span>
                <span aria-hidden="true">/</span>
                <span className="truncate font-medium text-[#0b1f3a]">{currentNav.label}</span>
              </div>
              <h1 className="truncate text-base font-bold text-[#0b1f3a] sm:text-lg">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigateModule('alerts')}
              className="hidden rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 sm:inline-flex sm:items-center sm:gap-1.5 whitespace-nowrap"
              title="Open Module 8 Automated Alerts & Notifications"
            >
              <BellRing className="h-3 w-3 text-[#dc2626]" />
              <span>DEMO MODE · {unreadAlerts} Alerts</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchState({ isRetry: true })}
              disabled={loading || retrying}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Refresh shared state"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{retrying ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button
              onClick={() => handleNavigateModule('request')}
              className="rounded-lg bg-[#1d4ed8] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1e40af] whitespace-nowrap shrink-0"
            >
              New Emergency
            </button>
          </div>
        </header>

        {/* Active Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {loading && !state ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div
                    key={i}
                    className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white"
                  />
                ))}
              </div>
              <div className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white" />
            </div>
          ) : !state && errorMsg ? (
            <div className="rounded-xl border border-red-200 bg-white p-6 text-sm text-[#dc2626]">
              <div className="font-semibold">Unable to load MediRoute operations state</div>
              <p className="mt-1 text-xs text-slate-600">{errorMsg}</p>
              <button
                type="button"
                onClick={() => void fetchState({ isRetry: true })}
                disabled={retrying}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#0b1f3a] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#13325c] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Retrying Connection...' : 'Retry Connection'}
              </button>
            </div>
          ) : state ? (
            <>
              {errorMsg && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#dc2626]">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">Backend sync error: </span>
                    <span className="text-slate-700">{errorMsg}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void fetchState({ isRetry: true })}
                      disabled={retrying}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b1f3a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#13325c] disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
                      {retrying ? 'Retrying...' : 'Retry Connection'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setErrorMsg(null)}
                      className="rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              {activeModule === 'command' && (
                <CommandDashboard
                  state={state}
                  selectedRequestId={selectedRequestId}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onNavigateModule={handleNavigateModule}
                  onMarkNotificationsRead={handleMarkNotificationsRead}
                />
              )}

              {activeModule === 'request' && (
                <EmergencyIntakeModule
                  state={state}
                  onStateUpdated={handleStateUpdated}
                  onNavigateModule={handleNavigateModule}
                />
              )}

              {activeModule === 'location' && (
                <LocationDetectionModule
                  state={state}
                  selectedRequest={selectedRequest}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onStateUpdated={handleStateUpdated}
                />
              )}

              {activeModule === 'beds' && (
                <HospitalBedsModule state={state} onStateUpdated={handleStateUpdated} />
              )}

              {activeModule === 'recommendations' && (
                <AiRecommendationsModule
                  state={state}
                  selectedRequest={selectedRequest}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onStateUpdated={handleStateUpdated}
                  onNavigateModule={handleNavigateModule}
                />
              )}

              {activeModule === 'ambulances' && (
                <AmbulanceAllocationModule
                  state={state}
                  selectedRequest={selectedRequest}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onStateUpdated={handleStateUpdated}
                  onNavigateModule={handleNavigateModule}
                />
              )}

              {activeModule === 'routing' && (
                <RouteOptimizationModule
                  state={state}
                  selectedRequest={selectedRequest}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onStateUpdated={handleStateUpdated}
                />
              )}

              {activeModule === 'tracking' && (
                <LiveTrackingModule
                  state={state}
                  selectedRequest={selectedRequest}
                  onSelectRequest={(id) => setSelectedRequestId(id)}
                  onStateUpdated={handleStateUpdated}
                />
              )}

              {activeModule === 'alerts' && (
                <NotificationsAlertsModule
                  state={state}
                  selectedRequestId={selectedRequestId}
                  onStateUpdated={handleStateUpdated}
                  onNavigateModule={handleNavigateModule}
                />
              )}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
