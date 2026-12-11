# MediRoute — AI-Powered Smart Emergency Ambulance & Hospital Bed Availability Router

> **DEMO MODE NOTICE**: MediRoute is an interactive hackathon prototype using simulated hospital telemetry, ambulance GPS positions, and sample emergency requests stored locally in SQLite. It is not connected to real 911/PSAP dispatch systems or clinical EHR networks, and its hospital recommendations are weighted logistics heuristics (not clinically validated).

## Features & Connected Modules

1. **Central Emergency Command Dashboard**: Live KPI overview (total requests, active ambulances, accepting hospitals, available ICU beds, pending dispatch, completed cases), interactive regional Leaflet/OpenStreetMap view, operational alert feed, analytics charts, and searchable request queue.
2. **Module 1 — Emergency Request Management**: Patient intake form with severity triage, auto-inferred bed/facility requirements, Simulated GPS coordinates or interactive map pin placement, unique request ID generation (`EMR-2026-...`), and instant confirmation view.
3. **Module 2 — Live Location Detection**: Interactive map displaying patient, hospital, and ambulance markers in distinct colors, manual coordinate pinning, simulated GPS refresh, and live proximity distance tables.
4. **Module 3 — Hospital Bed Availability Management**: Hospital admin interface distinguishing **Available**, **Reserved**, and **Occupied** General & ICU beds, facility capabilities, receiving status, stale telemetry warnings (`>= 30 min`), and explicit separation between physical bed availability and confirmed hospital acceptance.
5. **Module 4 — AI-Based Smart Hospital Recommendation**: Explainable weighted scoring engine evaluating Distance/ETA (`30%`), Required Bed Availability (`25%`), Emergency Facility Match (`25%`), and Readiness/Freshness (`20%`). Displays Top 3 ranked hospitals with plain-English score breakdowns and optional Gemini (`@google/genai`) dispatch brief generation when `GEMINI_API_KEY` is configured.
6. **Module 5 — Smart Ambulance Allocation**: Ranks available units by proximity and clinical capability (`Cardiac Care Unit`, `MICU`, `ALS`, `BLS`), enables one-click dispatch, and automatically updates unit status and request timeline.
7. **Module 6 — Smart Route Optimization**: Queries OSRM (`router.project-osrm.org`) over OpenStreetMap road geometry (with deterministic offline corridor fallback) to plot both Ambulance &rarr; Patient and Patient &rarr; Hospital legs, clearly labels travel times as static estimates (not live traffic), and supports previewing and switching to alternative hospitals.
8. **Module 7 — Real-Time Tracking & Automated Alerts**: 8-stage emergency journey timeline (`Emergency Request Received` through `Emergency Completed`), simulated GPS movement ticks, delayed ambulance simulation alerts, stale bed warnings, and full activity audit history.

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Leaflet + OpenStreetMap, Lucide Icons
- **Backend**: Node.js, Express (`server.ts`), built-in `node:sqlite` (`DatabaseSync`)
- **Routing & AI**: OSRM public road routing API (with offline fallback) + `@google/genai` (`gemini-4-hydrogen` optional coordinator brief)

## Setup & Execution

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment (optional)**:
   Copy `.env.example` to `.env` if you want to enable optional Gemini AI dispatch briefs (`GEMINI_API_KEY`). All core routing, bed management, and explainable scoring features work out-of-the-box in Demo Mode without an external API key.

3. **Run in development mode** (starts Express API + Vite frontend on port 3000):
   ```bash
   npm run dev
   ```

4. **Build & run in production mode**:
   ```bash
   npm run build
   npm start
   ```

5. **Type-check**:
   ```bash
   npm run lint
   ```
