<img src="assets/icon.svg" width="64" height="64" alt="Swole Goal">

# Swole Goal

A personal, local-first, AI-assisted fitness application built for **iPhone (installable PWA)** and **Desktop Web**, deployed on a local **k3s** cluster and accessed privately over **Tailscale**. Powered by **Google Gemini via OpenRouter** (**`google/gemini-4-neon`** for coaching & weekly adaptive check-ins, and **`google/gemini-3.8-flash`** for fast multimodal vision parsing & lifting plan generation/edits; direct Google Gemini API keys are also supported).

## Screenshots

### Today Dashboard (Dark & Light Themes)
| Dark Mode | Light Mode |
| :---: | :---: |
| ![Today Dashboard — Dark Mode](assets/screenshots/today-dark.png) | ![Today Dashboard — Light Mode](assets/screenshots/today-light.png) |

### Lifting Hub, Progress & GE Smart Scale, and AI Coach
| Gym Mode & Weekly Muscle Volume | Progress, GE Scale & Adaptive TDEE |
| :---: | :---: |
| ![Lift Hub](assets/screenshots/lift-dark.png) | ![Progress & GE Smart Scale](assets/screenshots/progress-dark.png) |

![AI Coach & Weekly Adaptive Check-In](assets/screenshots/coach-dark.png)

### iPhone PWA (Mobile)
<p align="center">
  <img src="assets/screenshots/mobile-today-dark.png" width="300" alt="iPhone PWA Today Dashboard (Dark Mode)" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="assets/screenshots/mobile-lift-light.png" width="300" alt="iPhone PWA Lift Hub (Light Mode)" />
</p>

## Features
- **AI Photo Calorie & Macro Logging:** Snap a meal photo, nutrition label, or type/dictate what you ate -> `google/gemini-3.8-flash` returns structured items, macros, and explicit assumptions -> refine conversationally (*"half the rice, chicken thigh"*) -> save frequent meals to **My Meals** for 1-tap logging.
- **Hydration Tracking:** 1-tap quick pours (`+8 / +16 / +24 / +32 oz` or `+250 / +500 / +750 ml / +1 L`), custom beverage & electrolyte logging, 1-tap undo, customizable daily water goal, hydration streak tracking, and Progress consistency charts.
- **Supplement Stack Tracking:** 1-tap daily checklist (Creatine, Multivitamin, Vitamin D3, Omega-3, Magnesium, or custom items) with optional timing tags, 1-tap **Mark all taken**, stack streaks, 30-day adherence bars in Progress, and AI Coach context.
- **AI Weightlifting Plan Generator & Gym Mode:** Tell Gemini your goal, days/week, equipment, session length, and injuries -> generates an 8–12 week program mapped to your exercise library -> tweak in plain language (with NDJSON keepalive streaming for mobile reliability) -> track week-by-week with **"Up Next"** sessions, inline previous weights/reps, automatic double-progression targets, 1-tap substitute swaps, rest timer with audio cue, PR detection, AI set dictation, and **IndexedDB offline gym sync**.
- **GE Smart Scale Body Composition Sync:** Automatically ingests weigh-ins from **GE Fit Profile -> Apple Health -> iOS Shortcut webhook** over Tailscale, plus a **Gemini Fit Profile screenshot parser** for full BIA metrics (Body Fat %, Lean/Muscle Mass, Water %, Bone Mass, Visceral Fat, BMR, Metabolic Age) and **EWMA trend weight** smoothing.
- **Streaming AI Coach & Adaptive TDEE Check-Ins:** **`google/gemini-4-neon`** coach grounded in your real 14-day logs + weekly adaptive calorie/macro adjustments with 1-tap approval.
- **Light, Blue Night & System Themes:** 1-tap Sun/Moon toggle in the header/sidebar and Light/Dark/System selector in Settings, with zero-flash boot and iOS status bar `theme-color` sync.

---

## AI Models & Provider Configuration

Configured via environment variables (see [.env.example](.env.example)):

| Role | Default (OpenRouter) | Used For |
| :--- | :--- | :--- |
| **`OPENROUTER_PRO_MODEL`** | `google/gemini-4-neon` | Streaming AI Coach (`/coach`), Weekly Adaptive TDEE Check-In |
| **`OPENROUTER_FLASH_MODEL`** | `google/gemini-3.8-flash` | Meal & label photo analysis/refinement, GE Fit Profile screenshot OCR, AI lifting plan generation & tweaks, workout set dictation |

If `OPENROUTER_API_KEY` is unset, Swole Goal automatically falls back to direct Google Gemini via `GOOGLE_GENERATIVE_AI_API_KEY`.

---

## Deployment (Local k3s + Tailscale)

Kubernetes manifests live in [k8s/](k8s/) (`swole-goal` namespace, 1-replica `StatefulSet` backed by a `5Gi` `local-path` PVC with `Retain` reclaim policy at `/app/data`, private `ClusterIP 10.43.30.43`—never exposed on LAN NodePorts—`OPENROUTER_API_KEY` from `swole-goal-secrets`, and a nightly off-node backup `CronJob`).

### Build, Push & Roll Out
```bash
docker build -t 127.0.0.1:31999/swole-goal:latest .
docker push 127.0.0.1:31999/swole-goal:latest
kubectl apply -f k8s/
kubectl rollout restart statefulset/swole-goal -n swole-goal
kubectl rollout status statefulset/swole-goal -n swole-goal
```

### Expose Privately Over Tailscale HTTPS
```bash
tailscale serve --bg --https=8448 http://10.43.30.43:3000
tailscale serve status
```

1. **Install on iPhone:** Open your Tailscale HTTPS URL (`https://<host>.<tailnet>.ts.net:8448`) in **Safari**, tap **Share -> Add to Home Screen**.
2. **Optional Tailscale Lock-Down:** Set `ALLOWED_TAILSCALE_LOGIN=your@email.com` to restrict access to a single Tailscale identity.
3. **Gym & Restaurant Access:** Enable **VPN On Demand** in the Tailscale iOS app so your PWA and iOS Shortcuts work automatically anywhere.

---

## Local Development (Node.js or Docker Compose)

```bash
cp .env.example .env
# Add OPENROUTER_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY) to .env

npm install
npm rebuild better-sqlite3 sharp esbuild
npm run dev
```

Or run with Docker Compose:
```bash
docker compose up -d --build
```
The server listens on `http://127.0.0.1:3000` and automatically initializes `./data/swole-goal.db` (SQLite WAL) and `./data/uploads/` on first boot.

---

## GE Smart Scale (Fit Profile -> Apple Health -> iOS Shortcut)

1. In the **Fit Profile** app on iPhone, go to **Profile -> Settings -> Apple Health** and enable write access for all body measurements.
2. Open **Swole Goal -> Settings -> GE Scale + iOS Shortcuts** and click **Generate Token**.
3. Follow the on-screen step-by-step instructions to create an iOS Shortcuts **Personal Automation** triggered **"When Fit Profile is Closed"** that posts your latest Apple Health body measurements to `/api/webhooks/health-sync`.
4. To capture extra BIA metrics Apple Health doesn't store (Visceral Fat, Metabolic Age, BMR), snap a screenshot in Fit Profile and upload it via **Quick Capture -> GE Scale Sync**—it merges cleanly into that day's weigh-in.

---

## Backups & Data Export
- **Automated Nightly Off-Node Backups (k3s):** [k8s/backup-cronjob.yaml](k8s/backup-cronjob.yaml) runs `/app/scripts/backup-db.sh` nightly at `02:30`, creating a WAL-safe `sqlite3 .backup` snapshot (verified with `PRAGMA integrity_check`) and rsyncing both the database and `/app/data/uploads/` to a configured off-node rsync target.
- **In-app Export:** Download portable JSON/CSV exports anytime from **Progress** or **Settings**.

---

## Architecture Reference
See [docs/technical-design.md](docs/technical-design.md) for the technical design, database schema, AI contracts, and calculations.
