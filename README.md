<div align="center">

<img src="public/og.png" alt="NBox TV — Bangla + International Live TV" width="820" />

# NBox TV

**A set-top box, in your browser.** 📺
Bangla + international live TV channels — best available quality, real-TV behavior, no pause button.

[![Live](https://img.shields.io/badge/Live-nbox--tv.vercel.app-red?style=for-the-badge)](https://nbox-tv.vercel.app/)
[![Channels](https://img.shields.io/badge/Channels-1%2C631%20verified-success?style=for-the-badge)](#-channel-catalogue)

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8?logo=tailwindcss&logoColor=white)
![HLS.js](https://img.shields.io/badge/HLS.js-1.7-orange)
![PWA](https://img.shields.io/badge/PWA-installable-purple)
![Vercel](https://img.shields.io/badge/Deployed_on-Vercel-black?logo=vercel)
![License](https://img.shields.io/badge/License-private-lightgrey)

**[▶ Watch live: nbox-tv.vercel.app](https://nbox-tv.vercel.app/)**

</div>


> 🔄 **Updated weekly:** NBox TV is actively maintained and may be updated week by week — channels are re-checked, dead streams are removed, and new working channels are added, so the channel count and catalogue can change over time.

---

## 📑 Table of Contents

- [What is NBox TV?](#-what-is-nbox-tv)
- [Features](#-features)
- [Channel Catalogue](#-channel-catalogue)
- [How It Works](#-how-it-works)
- [Quick Start](#-quick-start)
- [Scripts](#-scripts)
- [Environment Variables](#-environment-variables)
- [Project Structure](#-project-structure)
- [Deployment](#-deployment-vercel)
- [Install as an App (PWA)](#-install-as-an-app-pwa)
- [Screenshots](#-screenshots)
- [Disclaimer](#️-disclaimer)
- [Author](#-author)

---

## 📺 What is NBox TV?

NBox TV turns any browser into a **set-top box**: channel numbers, a TV Guide, an on-screen remote, CH +/− zapping, an info banner, standby/power — the whole living-room TV experience, on phone and PC.

- 🇧🇩 **Bangla-first** — the UI defaults to বাংলা, with a one-tap **বাংলা | EN** toggle.
- ✅ **Only channels that actually play** — every listed channel passed a real stream audit (see [verification](#-how-channels-are-verified)).
- 🎬 **Best quality by default** — the player always picks the highest resolution the source provides (1080p where available).
- 🚫⏸️ **No pause, ever** — it's live TV. Just like a real television.
- 📱 **Installable PWA** — add it to your phone's home screen and it opens like an app.

> **First visit** starts on **Somoy TV**. After that, NBox TV remembers the last channel you watched and resumes it next time — exactly like switching a real TV back on.

---

## ✨ Features

| Area | What you get |
|---|---|
| **Player** | HLS.js playback (Safari native HLS fallback), Best/Auto/manual quality, live resolution badge, aspect Fit/Fill/Stretch, volume memory rules, auto-hiding controls |
| **TV Guide** | Full-screen guide with category tabs, search, arrow-key navigation, Enter to watch |
| **Remote** | On-screen set-top-box remote: number pad, CH +/−, VOL +/−, mute, favorite, back, fullscreen |
| **Menu** | Quality, aspect ratio, sleep timer (15/30/60 min), working-only filter, app install, TV Mode, power |
| **Power / Standby** | Standby clock screen — click or press any key to wake |
| **Info banner** | Channel number, logo, name, category, LIVE pill, resolution and clock on every tune |
| **Favorites & Recent** | ♥ any channel; last 20 watched channels, saved on your device |
| **Search** | Live search across all categories by name or channel number, exact matches first |
| **Working-only filter** | Channels that failed on your device are marked and can be hidden/skipped |
| **Language** | বাংলা (default) ⇄ English toggle, remembered between visits |
| **Phone UI** | Compact header, scrollable category chips, sticky player, channel tiles, bottom navigation |
| **Desktop UI** | Category tabs + search row, large player, channel info, full keyboard remote |
| **PWA** | Installable, custom logo/icons, offline shell (streams are never cached) |
| **Loading** | Animated SignalLoader — the logo's signal waves blink while channels load |

<details>
<summary><b>⌨️ Keyboard shortcuts (desktop)</b></summary>

<br/>

| Key | Action |
|---|---|
| `↑` / `↓` or `PageUp` / `PageDown` | Channel + / − (skips channels marked offline) |
| `←` / `→` | Volume − / + |
| `0`–`9` | Type a channel number to jump |
| `Enter` | Quick channel list (OK button) |
| `G` | TV Guide |
| `I` or `Space` / `K` | Info banner (no pause — it's live TV) |
| `M` | Mute / unmute |
| `F` | TV Mode (fullscreen) |
| `B` or `Backspace` | Previous channel |
| `P` | Power off (standby) |
| `Esc` | Close guide / menu / remote |

</details>

---

## 📡 Channel Catalogue

**1,631 verified-working channels**, grouped by genre (there is deliberately **no "India" tab** — Indian channels live in their genre categories, like a real set-top box):

| Category | Channels |
|---|---:|
| 🇧🇩 Bangla | 103 |
| 📰 News | 233 |
| 🏏 Sports | 128 |
| 🎥 Movies | 192 |
| 🎵 Music | 184 |
| 🧒 Kids | 92 |
| 🎭 Entertainment | 476 |
| 🌍 International | 223 |
| **Total** | **1,631** |

Sources:

- **[iptv-org](https://github.com/iptv-org/iptv)** public playlists (free-to-air streams)
- **Official YouTube Live** of major channels (e.g. Somoy TV, Jamuna TV, Channel 24, NTV, T Sports)

<details>
<summary><b>✅ How channels are verified</b></summary>

<br/>

Free public streams die often, so NBox TV does **not** list everything it finds. A full audit tested all 2,678 candidate channels (2,722 stream URLs) by fetching master playlist → highest variant → a real media segment:

| Result | Count |
|---|---:|
| ✅ Working | 1,587 |
| ❌ Dead | 586 |
| ❓ Uncertain (timeout / geo-block) | 477 |

The verified set is stored as a snapshot in [`src/lib/verified.ts`](src/lib/verified.ts). A channel is listed only if at least one of its stream URLs is verified, and the verified URL is tried first. Bangla-category "uncertain" channels are kept (they are often Bangladesh-only streams that play fine for the home audience), and curated official YouTube channels are always kept. Known browser-incompatible streams (e.g. interlaced video that black-screens in browsers) are denylisted so they never come back.

**Re-audit anytime** (takes ~15–25 minutes):

```bash
node scripts/audit-channels.mjs
```

This regenerates `src/lib/verified.ts`. New channels from the playlists only appear after a re-audit confirms they work.

</details>

---

## 🧭 How It Works

```mermaid
flowchart TD
    U["👤 Viewer<br/>(phone / PC)"] --> APP["Next.js app<br/>TvApp + Player"]
    APP --> API["/api/channels"]
    API --> IPTV["iptv-org<br/>public playlists"]
    API --> YT["Curated official<br/>YouTube Live channels"]
    IPTV --> FILTER{"Verified filter<br/>src/lib/verified.ts"}
    YT --> FILTER
    FILTER -->|"1,631 working channels"| APP
    APP --> HLS["HLS.js player<br/>(Best quality)"]
    APP --> EMBED["YouTube embed<br/>(controls hidden, HD)"]
    HLS -->|"direct stream"| SRC["Channel stream source"]
    HLS -->|"CORS / HTTP fallback"| PROXY["/api/stream proxy<br/>(signed URLs only)"]
    PROXY --> SRC
```

<details>
<summary><b>🔀 How the stream proxy works</b></summary>

<br/>

Some free streams are served over plain HTTP or without CORS headers, so browsers refuse to play them directly. For those, the player falls back to the built-in **`/api/stream`** proxy:

- Only **catalogue URLs** or **server-signed sub-resources** (segments, keys, sub-playlists) are proxied — it is not an open proxy. Unsigned non-catalogue URLs get `403`.
- HLS playlist URIs are rewritten so segments and keys flow through the proxy with valid signatures.
- Signing uses the `STREAM_PROXY_SECRET` environment variable (see below).
- Each channel can have up to **3 alternate stream URLs**; the player tries direct → proxy across alternates before giving up and marking the channel offline on your device.

</details>

<details>
<summary><b>❓ FAQ</b></summary>

<br/>

**Why aren't Star Plus / Sony SAB / Zee TV / Star Sports here?**
Those are paid/premium channels. There is no legal free stream for them, so they are not included — NBox TV only carries free public streams and official YouTube Live.

**Why does a channel sometimes not play?**
The streams belong to third parties and can go down, get geo-blocked, or change without notice. NBox TV verifies channels by audit, tries alternate URLs and the proxy, and marks failures on your device so CH +/− skips them — but no free stream comes with an uptime guarantee.

**What does "Best" quality mean?**
The player requests the highest-resolution rendition the channel's own source provides. If a channel broadcasts in 1080p, you get 1080p; an SD source cannot magically become HD. The badge on the player shows the real playing resolution.

**Why is there no pause button?**
Because it's live TV — like a real television, you can't pause the broadcast. `Space` shows the info banner instead.

**Why did the channel count drop from 2,678 to 1,631?**
Dead and unverifiable channels were removed on purpose: *only channels that actually play stay listed.*

</details>

<details>
<summary><b>🇧🇩 বাংলায় সংক্ষেপে</b></summary>

<br/>

**NBox TV** হলো ব্রাউজারেই সেট-টপ বক্সের মতো লাইভ টিভি — বাংলা ও আন্তর্জাতিক মিলিয়ে **১,৬৩১টি যাচাই করা চলমান চ্যানেল**।

- প্রথমবার খুললে **সময় টিভি** চলবে; এরপর শেষ দেখা চ্যানেলটাই আবার চালু হবে, ঠিক আসল টিভির মতো।
- সবসময় **সেরা (Best) quality**-তে চলবে — সোর্সে যতটুকু resolution আছে, ততটুকুই।
- **Pause নেই** — লাইভ টিভিতে pause হয় না।
- Guide, Remote, Menu, Power/standby, প্রিয় (Favorites), সাম্প্রতিক (Recent), search — সব আছে।
- Phone-এ app-এর মতো install করা যায় (PWA)।
- শুধু ফ্রি public stream আর অফিসিয়াল YouTube Live — কোনো পেইড/প্রিমিয়াম চ্যানেল নেই।

👉 **লাইভ দেখুন:** https://nbox-tv.vercel.app/

</details>

---

## 🚀 Quick Start

```bash
git clone https://github.com/Naimur131251/NBox-TV.git
cd nbox-tv
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) — that's it. No database, no backend service, no API keys required to run.

> **Stack:** Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · HLS.js · Lucide icons. There is no separate backend or database — the two API routes (`/api/channels`, `/api/stream`) run inside Next.js.

## 🛠️ Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `node scripts/audit-channels.mjs` | Re-audit all channels, regenerate `src/lib/verified.ts` |

## 🔐 Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `STREAM_PROXY_SECRET` | Recommended in production | Signs stream-proxy URLs so `/api/stream` can't be abused as an open proxy. A development fallback exists, but set your own secret when deploying. |

Create a `.env.local` for local overrides:

```bash
STREAM_PROXY_SECRET=your-own-long-random-secret
```

## 🗂️ Project Structure

```text
nbox-tv/
├── public/
│   ├── icons/                 # PWA icons (192 / 512 / maskable / apple-touch)
│   ├── og.png                 # Link preview image (WhatsApp/Facebook)
│   ├── manifest.webmanifest   # PWA manifest (বাংলা, standalone)
│   └── sw.js                  # Service worker (never caches streams)
├── scripts/
│   └── audit-channels.mjs     # Full channel re-audit → verified.ts
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── channels/route.ts   # Catalogue: iptv-org + curated YouTube
│   │   │   └── stream/route.ts     # Guarded stream proxy
│   │   ├── globals.css
│   │   ├── icon.svg           # Favicon (new logo)
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── TvApp.tsx          # Whole TV UI: header, tabs, guide, remote…
│   │   ├── Player.tsx         # HLS.js / YouTube player, quality, controls
│   │   ├── Logo.tsx           # NBox TV logo (SVG)
│   │   ├── SignalLoader.tsx   # Animated loading logo
│   │   ├── InspectGuard.tsx   # Blocks right-click / F12 inspect shortcuts
│   │   └── Pwa.tsx            # Install prompt / service worker
│   └── lib/
│       ├── channels.ts        # Catalogue building + verified filter
│       ├── verified.ts        # Verified-working stream snapshot
│       ├── i18n.ts            # বাংলা / English strings
│       └── types.ts           # Categories & channel types
└── README.md
```

## ☁️ Deployment (Vercel)

1. Push the project to GitHub.
2. Import it in [Vercel](https://vercel.com/) — framework preset **Next.js**, no special settings.
3. Add the environment variable **`STREAM_PROXY_SECRET`** (your own long random value) in *Project → Settings → Environment Variables*.
4. Deploy. Every push to the main branch redeploys automatically.

Live instance: **https://nbox-tv.vercel.app/**

## 📲 Install as an App (PWA)

- **Android (Chrome):** open the site → tap **Install** in the banner, or browser menu → *Add to Home screen*.
- **iPhone (Safari):** open the site → Share → *Add to Home Screen*.

The installed app opens full-screen with the NBox TV icon, like a real TV app.

## 🖼️ Screenshots

> 📸 Screenshots coming soon — add images under `docs/screenshots/` (e.g. `desktop.png`, `phone.png`, `guide.png`) and reference them here.

<!--
![Desktop](docs/screenshots/desktop.png)
![Phone](docs/screenshots/phone.png)
![Guide](docs/screenshots/guide.png)
-->

---

## ⚠️ Disclaimer

NBox TV is a player for **publicly available free streams** (iptv-org) and **official YouTube Live** broadcasts. It does not host, restream, or provide any paid/premium content, and no channel is guaranteed to be available: streams may be down, geo-blocked in your area, or not live at a given moment. Picture quality depends entirely on each channel's own source. All channel names and logos belong to their respective owners.

## 👨‍💻 Author

**[MD Naimur Rahman](https://github.com/Naimur131251)** — built as a set-top-box-style web TV: *"setopbox e jemon onk channel ache… setar moto webapp tv"* 📺

<div align="center">

**[▶ nbox-tv.vercel.app](https://nbox-tv.vercel.app/)** · বাংলা first · Best quality · No pause, it's live TV

</div>
