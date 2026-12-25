<img src="assets/icon.svg" width="64" height="64" alt="Swole Goal">

# Swole Goal

A personal, local-first, AI-assisted fitness application built for **iPhone (installable PWA)** and **Desktop Web**, hosted locally and accessed privately over **Tailscale**. Powered by **Google Gemini** (`gemini-2.5-flash` & `gemini-2.5-pro`).

## Features
- **AI Photo Calorie & Macro Logging:** Snap a meal photo, nutrition label, or type/dictate what you ate -> Gemini Flash returns structured items, macros, and explicit assumptions -> refine conversationally (*"half the rice, chicken thigh"*) -> save frequent meals to **My Meals** for 1-tap logging.
- **Alcohol-Free Savings Tracker:** Live dollars saved, empty calories avoided (and equivalent lbs of body fat), current/longest streaks, custom reward milestones, and a 35-day visual calendar.
- **AI Weightlifting Plan Generator & Gym Mode:** Tell Gemini Pro your goal, days/week, equipment, session length, and injuries -> generates an 8–12 week program mapped to your exercise library -> tweak via chat -> track week-by-week with **"Up Next"** sessions, inline previous weights/reps, automatic double-progression targets, 1-tap substitute swaps, rest timer with audio cue, PR detection, AI set dictation, and **IndexedDB offline gym sync**.
- **GE Smart Scale Body Composition Sync:** Automatically ingests weigh-ins from **GE Fit Profile -> Apple Health -> iOS Shortcut webhook** over Tailscale, plus a **Gemini Fit Profile screenshot parser** for full BIA metrics (Body Fat %, Lean/Muscle Mass, Water %, Bone Mass, Visceral Fat, BMR, Metabolic Age) and **EWMA trend weight** smoothing.
- **Streaming AI Coach & Adaptive TDEE Check-Ins:** Gemini Pro coach grounded in your real 14-day logs + weekly adaptive calorie/macro adjustments with 1-tap approval.

---

## Quick Start (Local)

### 1. Configure Environment
```bash
cp .env.example .env
```
Edit `.env` and add your Gemini API key (`GOOGLE_GENERATIVE_AI_API_KEY`, available at [aistudio.google.com/apikey](https://aistudio.google.com/apikey)).

### 2. Run Locally (Node.js)
```bash
npm install
npm rebuild better-sqlite3 sharp esbuild
npm run build
npm run start
```
*(Or use `npm run dev` for development.)* The app listens strictly on `http://127.0.0.1:3000` and automatically initializes `./data/swole-goal.db` and `./data/uploads/` on first boot.

### 3. Or Run with Docker Compose
```bash
docker compose up -d --build
```
All data (SQLite database + compressed meal/scale photos + backups) is persisted in `./data`.

### 4. Deploy to Local k3s Cluster (OpenRouter + Tailscale)
Manifests live in [k8s/](k8s/). Build/push to the local registry and roll out:
```bash
docker build -t 127.0.0.1:31999/swole-goal:latest .
docker push 127.0.0.1:31999/swole-goal:latest
kubectl apply -f k8s/
kubectl rollout restart statefulset/swole-goal -n swole-goal
```
Expose over Tailscale HTTPS:
```bash
tailscale serve --bg --https=8448 http://127.0.0.1:30862
```

---

## Private Access Over Tailscale (iPhone + Desktop)

Expose Swole Goal privately over your tailnet with automatic trusted HTTPS (required by iOS Safari for PWA installation, Service Workers, and camera access):

```bash
tailscale serve --bg http://127.0.0.1:3000
tailscale serve status
```

1. **Install on iPhone:** Open your Tailscale HTTPS URL (`https://<host>.<tailnet>.ts.net`) in **Safari**, tap **Share -> Add to Home Screen**.
2. **Optional Tailscale Lock-Down:** Set `ALLOWED_TAILSCALE_LOGIN=your@email.com` in `.env` so only your Tailscale identity can access the app.
3. **Gym & Restaurant Access:** Enable **VPN On Demand** in the Tailscale iOS app so your PWA and iOS Shortcuts work automatically anywhere.

---

## GE Smart Scale (Fit Profile -> Apple Health -> iOS Shortcut)

1. In the **Fit Profile** app on iPhone, go to **Profile -> Settings -> Apple Health** and enable write access for all body measurements.
2. Open **Swole Goal -> Settings -> GE Scale + iOS Shortcuts** and click **Generate Token**.
3. Follow the on-screen step-by-step instructions to create an iOS Shortcuts **Personal Automation** triggered **"When Fit Profile is Closed"** that posts your latest Apple Health body measurements to `/api/webhooks/health-sync`.
4. To capture extra BIA metrics Apple Health doesn't store (Visceral Fat, Metabolic Age, BMR), snap a screenshot in Fit Profile and upload it via **Quick Capture -> GE Scale Sync**—it merges cleanly into that day's weigh-in.

---

## Backups & Data Export
- **In-app:** Download full JSON or CSV exports anytime from **Progress** or **Settings**.
- **Automated SQLite Backup:** Run `./scripts/backup-db.sh` (or add it to `crontab` nightly) to create safe online WAL backups in `./data/backups/` (retains 30 backups).

---

## Architecture Reference
See [docs/technical-design.md](docs/technical-design.md) for the full technical design, database schema, AI contracts, and calculations.
