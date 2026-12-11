import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { Ambulance, EmergencyRequest, Hospital, RouteLeg } from '../types/mediroute';

interface LeafletMapProps {
  hospitals: Hospital[];
  ambulances: Ambulance[];
  requests?: EmergencyRequest[];
  selectedRequest?: EmergencyRequest | null;
  selectedHospitalId?: string | null;
  selectedAmbulanceId?: string | null;
  primaryRoute?: RouteLeg | null;
  secondaryRoute?: RouteLeg | null;
  alternativeRoute?: RouteLeg | null;
  interactivePinMode?: boolean;
  draggablePin?: boolean;
  customPin?: { lat: number; lng: number } | null;
  customPinLabel?: string;
  centerOnPinTrigger?: number;
  centerOnPatientTrigger?: number;
  fitAllMarkersTrigger?: number;
  focusRouteTrigger?: number;
  focusHospitalTrigger?: { id: string; seq: number } | null;
  focusAmbulanceTrigger?: { id: string; seq: number } | null;
  distinctEntityTheme?: boolean;
  fleetStatusColorMode?: boolean;
  routeOptimizationMode?: boolean;
  showPatient?: boolean;
  showAmbulances?: boolean;
  showHospitals?: boolean;
  confirmedPatientCoords?: { lat: number; lng: number } | null;
  patientCoordsForAmbulances?: { lat: number; lng: number } | null;
  snapshotUpdatedAt?: string | null;
  onMapClick?: (lat: number, lng: number) => void;
  onPinDragEnd?: (lat: number, lng: number) => void;
  onSelectHospital?: (hospitalId: string) => void;
  onSelectAmbulance?: (ambulanceId: string) => void;
  onSelectRequest?: (requestId: string) => void;
  heightClass?: string;
}

function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function calculateMapHaversineKm(
  lat1: unknown,
  lng1: unknown,
  lat2: unknown,
  lng2: unknown
): number | null {
  if (!isValidLatLng(lat1, lng1) || !isValidLatLng(lat2, lng2)) {
    return null;
  }
  const nLat1 = lat1 as number;
  const nLng1 = lng1 as number;
  const nLat2 = lat2 as number;
  const nLng2 = lng2 as number;
  const R = 6371;
  const dLat = ((nLat2 - nLat1) * Math.PI) / 180;
  const dLng = ((nLng2 - nLng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((nLat1 * Math.PI) / 180) *
      Math.cos((nLat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatMapDistanceLabel(km: number | null): string {
  if (km === null || !Number.isFinite(km)) return 'Unavailable';
  return km < 10 ? `${km.toFixed(2)} km` : `${km.toFixed(1)} km`;
}

function formatAmbulanceDisplayStatus(status: Ambulance['status']): string {
  if (status === 'En Route to Patient') return 'On the Way · En Route to Patient';
  if (status === 'Transporting') return 'On the Way · Transporting';
  return status;
}

function getFleetStatusColor(status: Ambulance['status']): string {
  if (status === 'Available') return '#16a34a';
  if (status === 'Assigned') return '#d97706';
  if (status === 'Busy' || status === 'Out of Service' || status === 'Maintenance') return '#dc2626';
  return '#1d4ed8';
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return 'Prototype seed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Prototype seed';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createPinIcon(color: string, label: string, ring = false): L.DivIcon {
  const ringMarkup = ring
    ? `<span style="position:absolute;inset:-5px;border-radius:9999px;border:2px solid ${color};opacity:0.45;"></span>`
    : '';
  return L.divIcon({
    className: 'mediroute-map-pin',
    html: `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${color};color:#ffffff;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.32);">${ringMarkup}${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function createDistinctSvgPin(
  kind: 'patient' | 'ambulance' | 'hospital',
  color: string,
  highlighted = false
): L.DivIcon {
  const ringMarkup = highlighted
    ? `<span style="position:absolute;inset:-6px;border-radius:9999px;border:2.5px solid ${color};opacity:0.5;"></span>`
    : '';

  const svg =
    kind === 'patient'
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`
      : kind === 'ambulance'
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><path d="M9 18h6"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6v4"/><path d="M14 14h-4"/><path d="M14 18h-4"/><path d="M14 8h-4"/><path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18"/></svg>`;

  const size = kind === 'patient' ? 34 : 32;
  const anchor = size / 2;

  return L.divIcon({
    className: 'mediroute-map-pin',
    html: `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.34);">${ringMarkup}${svg}</div>`,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
    popupAnchor: [0, -anchor],
  });
}

export function LeafletMap({
  hospitals,
  ambulances,
  requests = [],
  selectedRequest = null,
  selectedHospitalId = null,
  selectedAmbulanceId = null,
  primaryRoute = null,
  secondaryRoute = null,
  alternativeRoute = null,
  interactivePinMode = false,
  draggablePin = false,
  customPin = null,
  customPinLabel = 'Selected Patient Location',
  centerOnPinTrigger = 0,
  centerOnPatientTrigger = 0,
  fitAllMarkersTrigger = 0,
  focusRouteTrigger = 0,
  focusHospitalTrigger = null,
  focusAmbulanceTrigger = null,
  distinctEntityTheme = false,
  fleetStatusColorMode = false,
  routeOptimizationMode = false,
  showPatient = true,
  showAmbulances = true,
  showHospitals = true,
  confirmedPatientCoords = null,
  patientCoordsForAmbulances = null,
  snapshotUpdatedAt = null,
  onMapClick,
  onPinDragEnd,
  onSelectHospital,
  onSelectAmbulance,
  onSelectRequest,
  heightClass = 'h-[420px]',
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onPinDragEndRef = useRef(onPinDragEnd);
  const onSelectHospitalRef = useRef(onSelectHospital);
  const onSelectAmbulanceRef = useRef(onSelectAmbulance);
  const onSelectRequestRef = useRef(onSelectRequest);
  const interactivePinModeRef = useRef(interactivePinMode);
  const markerEntriesRef = useRef<Array<{ key: string; marker: L.Marker }>>([]);
  const clickedMarkerKeyRef = useRef<string | null>(null);
  const lastCenterTriggerRef = useRef(0);
  const lastCenterPatientTriggerRef = useRef(0);
  const lastFitAllTriggerRef = useRef(0);
  const lastFocusRouteTriggerRef = useRef(0);
  const lastFocusHospitalSeqRef = useRef(0);
  const lastFocusAmbulanceSeqRef = useRef(0);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onPinDragEndRef.current = onPinDragEnd;
    onSelectHospitalRef.current = onSelectHospital;
    onSelectAmbulanceRef.current = onSelectAmbulance;
    onSelectRequestRef.current = onSelectRequest;
    interactivePinModeRef.current = interactivePinMode;
  }, [
    onMapClick,
    onPinDragEnd,
    onSelectHospital,
    onSelectAmbulance,
    onSelectRequest,
    interactivePinMode,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [37.768, -122.432],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (interactivePinModeRef.current && onMapClickRef.current) {
        onMapClickRef.current(
          Number(e.latlng.lat.toFixed(5)),
          Number(e.latlng.lng.toFixed(5))
        );
      }
    });

    // Ensure tiles & viewport resize properly when container dimensions change
    const invalidateTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 100);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      observer.observe(el);
    }

    const handleWindowResize = () => {
      map.invalidateSize({ animate: false });
    };
    window.addEventListener('resize', handleWindowResize);

    return () => {
      window.clearTimeout(invalidateTimer);
      observer?.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    const openPopupEntry = markerEntriesRef.current.find((entry) => entry.marker.isPopupOpen());
    const popupKeyToRestore = clickedMarkerKeyRef.current ?? openPopupEntry?.key ?? null;
    clickedMarkerKeyRef.current = null;
    markerEntriesRef.current = [];

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    // Secondary route (Ambulance -> Patient)
    if (secondaryRoute && secondaryRoute.coordinates.length > 1) {
      const secondaryLine = L.polyline(secondaryRoute.coordinates, {
        color: '#1d4ed8',
        weight: routeOptimizationMode ? 5 : 4,
        dashArray: routeOptimizationMode ? undefined : '8 6',
        opacity: routeOptimizationMode ? 0.9 : 0.85,
      }).addTo(group);
      secondaryLine.bindPopup(
        `<div style="min-width:190px;"><strong style="color:#1d4ed8;">Ambulance → Patient Route</strong><br/><span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#0b1f3a;">${secondaryRoute.distanceKm.toFixed(2)} km · ~${secondaryRoute.durationMinutes} min</span><br/><span style="font-size:10px;color:#64748b;">${escapeHtml(secondaryRoute.source)}</span></div>`
      );
      secondaryRoute.coordinates.forEach((pt) => boundsPoints.push(pt));
    }

    // Alternative route
    if (alternativeRoute && alternativeRoute.coordinates.length > 1) {
      const altLine = L.polyline(alternativeRoute.coordinates, {
        color: routeOptimizationMode ? '#d97706' : '#64748b',
        weight: routeOptimizationMode ? 4 : 3,
        dashArray: '7 6',
        opacity: routeOptimizationMode ? 0.88 : 0.7,
      }).addTo(group);
      altLine.bindPopup(
        `<div style="min-width:190px;"><strong style="color:#d97706;">Alternative Route Preview</strong><br/><span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#0b1f3a;">${alternativeRoute.distanceKm.toFixed(2)} km · ~${alternativeRoute.durationMinutes} min</span><br/><span style="font-size:10px;color:#64748b;">${escapeHtml(alternativeRoute.source)}</span></div>`
      );
      alternativeRoute.coordinates.forEach((pt) => boundsPoints.push(pt));
    }

    // Primary route (Patient -> Selected Hospital)
    if (primaryRoute && primaryRoute.coordinates.length > 1) {
      const primaryLine = L.polyline(primaryRoute.coordinates, {
        color: routeOptimizationMode ? '#16a34a' : '#0d9488',
        weight: 5,
        opacity: 0.92,
      }).addTo(group);
      primaryLine.bindPopup(
        `<div style="min-width:190px;"><strong style="color:#16a34a;">Patient → Hospital Route</strong><br/><span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#0b1f3a;">${primaryRoute.distanceKm.toFixed(2)} km · ~${primaryRoute.durationMinutes} min</span><br/><span style="font-size:10px;color:#64748b;">${escapeHtml(primaryRoute.source)}</span></div>`
      );
      primaryRoute.coordinates.forEach((pt) => boundsPoints.push(pt));
    }

    // Hospitals
    if (showHospitals) {
      for (const h of hospitals) {
        if (!isValidLatLng(h.lat, h.lng)) continue;
        const isSelected =
          selectedHospitalId === h.id || selectedRequest?.selectedHospitalId === h.id;
        const color =
          distinctEntityTheme || routeOptimizationMode
            ? '#16a34a'
            : h.acceptanceStatus === 'Diverting'
              ? '#64748b'
              : h.acceptanceStatus === 'Conditional'
                ? '#d97706'
                : '#0d9488';

        const distKm = confirmedPatientCoords
          ? calculateMapHaversineKm(confirmedPatientCoords.lat, confirmedPatientCoords.lng, h.lat, h.lng)
          : null;

        const marker = L.marker([h.lat, h.lng], {
          icon:
            distinctEntityTheme || routeOptimizationMode
              ? createDistinctSvgPin('hospital', color, isSelected)
              : createPinIcon(color, 'H', isSelected),
        }).addTo(group);

        const sourceTag = h.isDemo !== false ? 'Demo Data' : 'Facility Registered';
        const typeSuffix = h.hospitalType ? ` · ${escapeHtml(h.hospitalType)}` : '';

        marker.bindPopup(`
          <div style="min-width:235px;">
            <div style="font-size:10px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.04em;margin-bottom:2px;">Hospital · ${sourceTag}${typeSuffix}</div>
            <div style="font-weight:700;color:#0b1f3a;margin-bottom:2px;">${escapeHtml(h.name)}</div>
            <div style="font-size:11px;color:#475569;margin-bottom:4px;">${escapeHtml(h.address)}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#1d4ed8;margin-bottom:4px;">Lat ${h.lat.toFixed(5)} · Lng ${h.lng.toFixed(5)}</div>
            ${
              confirmedPatientCoords
                ? `<div style="font-size:11px;font-weight:600;color:#0b1f3a;margin-bottom:4px;">Straight-line distance (confirmed): ${escapeHtml(formatMapDistanceLabel(distKm))}</div>`
                : ''
            }
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:12px;margin-bottom:4px;">
              <div><strong>Avail. General:</strong> ${h.availableGeneralBeds}/${h.totalGeneralBeds}</div>
              <div><strong>Avail. ICU:</strong> ${h.availableIcuBeds}/${h.totalIcuBeds}</div>
            </div>
            <div style="font-size:11px;color:${color};font-weight:600;">ED Status: ${escapeHtml(h.acceptanceStatus)} · ${escapeHtml(h.receivingCapability)}</div>
            <div style="font-size:10px;color:#64748b;margin-top:3px;">Last Updated: ${escapeHtml(formatShortTime(h.lastUpdated))}</div>
          </div>
        `);

        const hospitalKey = `hospital:${h.id}`;
        marker.on('click', () => {
          clickedMarkerKeyRef.current = hospitalKey;
          onSelectHospitalRef.current?.(h.id);
        });
        markerEntriesRef.current.push({ key: hospitalKey, marker });
        if (popupKeyToRestore === hospitalKey) {
          marker.openPopup();
        }
        boundsPoints.push([h.lat, h.lng]);
      }
    }

    // Ambulances
    if (showAmbulances) {
      for (const a of ambulances) {
        if (!isValidLatLng(a.lat, a.lng)) continue;
        const isSelected =
          selectedAmbulanceId === a.id || selectedRequest?.assignedAmbulanceId === a.id;
        const color = fleetStatusColorMode
          ? getFleetStatusColor(a.status)
          : distinctEntityTheme || routeOptimizationMode
            ? '#1d4ed8'
            : a.status === 'Available'
              ? '#16a34a'
              : '#0b1f3a';
        const marker = L.marker([a.lat, a.lng], {
          icon:
            distinctEntityTheme || fleetStatusColorMode || routeOptimizationMode
              ? createDistinctSvgPin('ambulance', color, isSelected)
              : createPinIcon(color, 'A', isSelected),
        }).addTo(group);

        const linkedReq = a.assignedRequestId
          ? requests.find((req) => req.id === a.assignedRequestId)
          : undefined;
        const updatedLabel = a.lastUpdated
          ? formatShortTime(a.lastUpdated)
          : linkedReq
            ? formatShortTime(linkedReq.updatedAt)
            : formatShortTime(snapshotUpdatedAt);
        const displayStatus = formatAmbulanceDisplayStatus(a.status);
        const ambulanceRefCoords = patientCoordsForAmbulances ?? confirmedPatientCoords;
        const distKm = ambulanceRefCoords
          ? calculateMapHaversineKm(ambulanceRefCoords.lat, ambulanceRefCoords.lng, a.lat, a.lng)
          : null;
        const ageMins = a.lastUpdated
          ? Math.max(0, Math.round((Date.now() - new Date(a.lastUpdated).getTime()) / 60_000))
          : null;
        const isStaleCoords = ageMins !== null && ageMins >= 30;
        const baseSourceTag = a.isDemo === false ? 'Registered Unit' : 'Demo Data (Simulated)';
        const sourceTag = isStaleCoords ? `Last Known · Stale (${ageMins}m) · ${baseSourceTag}` : baseSourceTag;
        const regLine = a.vehicleRegistrationNumber
          ? ` · ${escapeHtml(a.vehicleRegistrationNumber)}`
          : '';

        marker.bindPopup(`
          <div style="min-width:230px;">
            <div style="font-size:10px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.04em;margin-bottom:2px;">Ambulance · ${sourceTag}</div>
            <div style="font-weight:700;color:#0b1f3a;">${escapeHtml(a.id)} · ${escapeHtml(a.callsign)}${regLine}</div>
            <div style="font-size:11px;color:#475569;margin:2px 0;">${escapeHtml(a.type)} · ${escapeHtml(a.locationLabel)}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#1d4ed8;margin:4px 0;">Lat ${a.lat.toFixed(5)} · Lng ${a.lng.toFixed(5)}</div>
            ${
              ambulanceRefCoords
                ? `<div style="font-size:11px;font-weight:600;color:#0b1f3a;margin-bottom:3px;">Straight-line distance: ${escapeHtml(formatMapDistanceLabel(distKm))}</div>`
                : ''
            }
            <div style="font-size:11px;color:#334155;">Location updated: ${escapeHtml(updatedLabel)}</div>
            <div style="font-size:11px;color:#334155;">Driver: ${escapeHtml(a.driverName)}</div>
            <div style="font-size:12px;font-weight:600;color:${color};margin-top:2px;">${escapeHtml(displayStatus)}${a.assignedRequestId ? ` · ${escapeHtml(a.assignedRequestId)}` : ''}</div>
          </div>
        `);

        const ambulanceKey = `ambulance:${a.id}`;
        marker.on('click', () => {
          clickedMarkerKeyRef.current = ambulanceKey;
          onSelectAmbulanceRef.current?.(a.id);
        });
        markerEntriesRef.current.push({ key: ambulanceKey, marker });
        if (popupKeyToRestore === ambulanceKey) {
          marker.openPopup();
        }
        boundsPoints.push([a.lat, a.lng]);
      }
    }

    // Active / selected requests
    if (showPatient) {
      const visibleRequests = distinctEntityTheme
        ? selectedRequest
          ? [selectedRequest]
          : requests.slice(0, 1)
        : selectedRequest
          ? [selectedRequest, ...requests.filter((r) => r.id !== selectedRequest.id && r.stage < 8)]
          : requests.filter((r) => r.stage < 8);

      for (const r of visibleRequests) {
        if (!isValidLatLng(r.lat, r.lng)) continue;
        const isFocused = selectedRequest?.id === r.id;
        const color =
          distinctEntityTheme || routeOptimizationMode
            ? '#dc2626'
            : r.severity === 'Critical'
              ? '#dc2626'
              : '#1d4ed8';
        const marker = L.marker([r.lat, r.lng], {
          icon:
            distinctEntityTheme || routeOptimizationMode
              ? createDistinctSvgPin('patient', color, isFocused)
              : createPinIcon(color, 'P', isFocused),
        }).addTo(group);

        const sourceNote =
          r.locationSource === 'Simulated GPS' ? 'Demo Data (Simulated GPS)' : r.locationSource;

        marker.bindPopup(`
          <div style="min-width:210px;">
            <div style="font-size:10px;font-weight:700;color:#dc2626;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:2px;">Patient · ${escapeHtml(sourceNote)}</div>
            <div style="font-weight:700;color:#0b1f3a;">${escapeHtml(r.patientName)} (${escapeHtml(r.id)})</div>
            <div style="font-size:12px;color:#334155;">${escapeHtml(r.emergencyType)} · ${escapeHtml(r.severity)}</div>
            <div style="font-size:11px;color:#475569;margin:4px 0;">${escapeHtml(r.locationLabel)}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#1d4ed8;">Lat ${r.lat.toFixed(5)} · Lng ${r.lng.toFixed(5)}</div>
            <div style="font-size:11px;color:#0d9488;font-weight:600;margin-top:4px;">Stage ${r.stage}/8</div>
          </div>
        `);

        const patientKey = `patient:${r.id}`;
        marker.on('click', () => {
          clickedMarkerKeyRef.current = patientKey;
          onSelectRequestRef.current?.(r.id);
        });
        markerEntriesRef.current.push({ key: patientKey, marker });
        if (popupKeyToRestore === patientKey) {
          marker.openPopup();
        }
        boundsPoints.push([r.lat, r.lng]);
      }

      // Custom interactive pin (for intake or staged location override)
      if (customPin && isValidLatLng(customPin.lat, customPin.lng)) {
        const pinMarker = L.marker([customPin.lat, customPin.lng], {
          icon: distinctEntityTheme
            ? createDistinctSvgPin('patient', '#dc2626', true)
            : createPinIcon('#dc2626', '★', true),
          draggable: draggablePin,
        }).addTo(group);
        pinMarker.bindPopup(
          `<div style="min-width:190px;"><strong style="color:#0b1f3a;">${escapeHtml(customPinLabel)}</strong><br/><span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#1d4ed8;">Lat ${customPin.lat.toFixed(5)} · Lng ${customPin.lng.toFixed(5)}</span>${
            draggablePin
              ? '<br/><span style="color:#64748b;font-size:11px;">Drag marker to adjust position</span>'
              : ''
          }</div>`
        );
        const customPinKey = 'custom:pin';
        pinMarker.on('click', () => {
          clickedMarkerKeyRef.current = customPinKey;
        });
        markerEntriesRef.current.push({ key: customPinKey, marker: pinMarker });
        if (popupKeyToRestore === customPinKey) {
          pinMarker.openPopup();
        }
        if (draggablePin) {
          pinMarker.on('dragend', () => {
            const pos = pinMarker.getLatLng();
            if (onPinDragEndRef.current) {
              onPinDragEndRef.current(
                Number(pos.lat.toFixed(5)),
                Number(pos.lng.toFixed(5))
              );
            }
          });
        }
        boundsPoints.push([customPin.lat, customPin.lng]);

        if (centerOnPinTrigger > 0 && centerOnPinTrigger !== lastCenterTriggerRef.current) {
          lastCenterTriggerRef.current = centerOnPinTrigger;
          map.setView([customPin.lat, customPin.lng], Math.max(map.getZoom(), 15), {
            animate: true,
          });
        }
      }
    }

    // Center on patient action (works for customPin or selectedRequest)
    if (
      centerOnPatientTrigger > 0 &&
      centerOnPatientTrigger !== lastCenterPatientTriggerRef.current
    ) {
      lastCenterPatientTriggerRef.current = centerOnPatientTrigger;
      const target =
        customPin && isValidLatLng(customPin.lat, customPin.lng)
          ? customPin
          : selectedRequest && isValidLatLng(selectedRequest.lat, selectedRequest.lng)
            ? { lat: selectedRequest.lat, lng: selectedRequest.lng }
            : null;
      if (target) {
        map.setView([target.lat, target.lng], 15, { animate: true });
      }
    }

    const fitAllTriggered = Boolean(
      fitAllMarkersTrigger > 0 &&
        fitAllMarkersTrigger !== lastFitAllTriggerRef.current &&
        boundsPoints.length >= 1
    );

    if (fitAllTriggered) {
      lastFitAllTriggerRef.current = fitAllMarkersTrigger;
      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [42, 42],
        maxZoom: 15,
        animate: true,
      });
    }

    const focusHospitalTriggered = Boolean(
      focusHospitalTrigger &&
        focusHospitalTrigger.seq > 0 &&
        focusHospitalTrigger.seq !== lastFocusHospitalSeqRef.current
    );

    const focusAmbulanceTriggered = Boolean(
      focusAmbulanceTrigger &&
        focusAmbulanceTrigger.seq > 0 &&
        focusAmbulanceTrigger.seq !== lastFocusAmbulanceSeqRef.current
    );

    const focusRouteTriggered = Boolean(
      focusRouteTrigger > 0 && focusRouteTrigger !== lastFocusRouteTriggerRef.current
    );

    if (
      !fitAllTriggered &&
      (focusRouteTriggered ||
        ((primaryRoute?.coordinates.length || secondaryRoute?.coordinates.length) &&
          !focusHospitalTriggered &&
          !focusAmbulanceTriggered)) &&
      boundsPoints.length >= 2
    ) {
      if (focusRouteTriggered) {
        lastFocusRouteTriggerRef.current = focusRouteTrigger;
      }
      const routePts: L.LatLngExpression[] = [
        ...(primaryRoute?.coordinates ?? []),
        ...(secondaryRoute?.coordinates ?? []),
        ...(alternativeRoute?.coordinates ?? []),
        ...boundsPoints,
      ];
      if (routePts.length >= 2) {
        map.fitBounds(L.latLngBounds(routePts), { padding: [36, 36], maxZoom: 14, animate: true });
      }
    }

    if (focusHospitalTriggered && focusHospitalTrigger) {
      lastFocusHospitalSeqRef.current = focusHospitalTrigger.seq;
      const targetHospital = hospitals.find((h) => h.id === focusHospitalTrigger.id);
      if (targetHospital && isValidLatLng(targetHospital.lat, targetHospital.lng)) {
        map.setView([targetHospital.lat, targetHospital.lng], Math.max(map.getZoom(), 14), {
          animate: true,
        });
        const entry = markerEntriesRef.current.find(
          (item) => item.key === `hospital:${targetHospital.id}`
        );
        entry?.marker.openPopup();
      }
    }

    if (focusAmbulanceTriggered && focusAmbulanceTrigger) {
      lastFocusAmbulanceSeqRef.current = focusAmbulanceTrigger.seq;
      const targetAmbulance = ambulances.find((a) => a.id === focusAmbulanceTrigger.id);
      if (targetAmbulance && isValidLatLng(targetAmbulance.lat, targetAmbulance.lng)) {
        map.setView([targetAmbulance.lat, targetAmbulance.lng], Math.max(map.getZoom(), 14), {
          animate: true,
        });
        const entry = markerEntriesRef.current.find(
          (item) => item.key === `ambulance:${targetAmbulance.id}`
        );
        entry?.marker.openPopup();
      }
    }
  }, [
    hospitals,
    ambulances,
    requests,
    selectedRequest,
    selectedHospitalId,
    selectedAmbulanceId,
    primaryRoute,
    secondaryRoute,
    alternativeRoute,
    customPin,
    customPinLabel,
    draggablePin,
    distinctEntityTheme,
    fleetStatusColorMode,
    routeOptimizationMode,
    showPatient,
    showAmbulances,
    showHospitals,
    confirmedPatientCoords,
    patientCoordsForAmbulances,
    snapshotUpdatedAt,
    centerOnPinTrigger,
    centerOnPatientTrigger,
    fitAllMarkersTrigger,
    focusRouteTrigger,
    focusHospitalTrigger,
    focusAmbulanceTrigger,
  ]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <div
        ref={containerRef}
        className={`w-full ${heightClass} ${interactivePinMode ? 'cursor-crosshair' : ''}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        {routeOptimizationMode ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#1d4ed8]" />
              Ambulance (Demo Data)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#dc2626]" />
              Patient Location
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#16a34a]" />
              Hospital (Demo Data)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-1 w-5 rounded bg-[#1d4ed8]" />
              Ambulance → Patient Leg
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-1 w-5 rounded bg-[#16a34a]" />
              Recommended / Hospital Route
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-1 w-5 border-t-2 border-dashed border-[#d97706]" />
              Alternative Route
            </span>
          </div>
        ) : fleetStatusColorMode ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#16a34a]" />
              Available
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#d97706]" />
              Assigned
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#1d4ed8]" />
              On the Way / Transporting
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-3 w-3 rounded-full bg-[#dc2626]" />
              Busy / Out of Service / Patient
            </span>
          </div>
        ) : distinctEntityTheme ? (
          <div className="flex flex-wrap items-center gap-4">
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                showPatient ? 'text-slate-700' : 'text-slate-400 line-through'
              }`}
            >
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#dc2626] text-white">
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </span>
              Patient Marker
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                showAmbulances ? 'text-slate-700' : 'text-slate-400 line-through'
              }`}
            >
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#1d4ed8] text-white">
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                >
                  <path d="M10 10H6" />
                  <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
                  <circle cx="17" cy="18" r="2" />
                  <circle cx="7" cy="18" r="2" />
                </svg>
              </span>
              Ambulance (Demo Data)
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                showHospitals ? 'text-slate-700' : 'text-slate-400 line-through'
              }`}
            >
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#16a34a] text-white">
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                >
                  <path d="M12 6v4" />
                  <path d="M14 8h-4" />
                  <path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18" />
                </svg>
              </span>
              Hospital (Demo Data)
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#dc2626] font-mono text-[9px] font-bold text-white">
                P
              </span>
              Patient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#0d9488] font-mono text-[9px] font-bold text-white">
                H
              </span>
              Hospital (Accepting)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#d97706] font-mono text-[9px] font-bold text-white">
                H
              </span>
              Hospital (Conditional)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#16a34a] font-mono text-[9px] font-bold text-white">
                A
              </span>
              Ambulance (Available)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#0b1f3a] font-mono text-[9px] font-bold text-white">
                A
              </span>
              Ambulance (Active)
            </span>
          </div>
        )}
        {interactivePinMode && (
          <span className="font-medium text-[#1d4ed8]">
            Click anywhere on map to place patient pin
          </span>
        )}
      </div>
    </div>
  );
}
