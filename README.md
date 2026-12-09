# 🎬 Clips

<div align="center">

**Autonomous AI-Powered Pipeline: Long-Form Videos → Viral Vertical Reels & Shorts**

[![Version](https://img.shields.io/badge/version-3.0.0-6366f1.svg?style=for-the-badge)](https://github.com/BKiran27/ClipForge)
[![Runtime](https://img.shields.io/badge/Bun-1.4+-black.svg?style=for-the-badge&logo=bun)](https://bun.sh/)
[![AI Engine](https://img.shields.io/badge/Google_Gemini-2.0_Flash-4285F4.svg?style=for-the-badge&logo=google)](https://aistudio.google.com/)
[![Video Engine](https://img.shields.io/badge/Remotion_+_FFmpeg-FF0050.svg?style=for-the-badge&logo=react)](https://www.remotion.dev/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED.svg?style=for-the-badge&logo=docker)](https://www.docker.com/)
[![CI](https://img.shields.io/badge/CI-Passing-10b981.svg?style=for-the-badge&logo=githubactions)](https://github.com/BKiran27/ClipForge/actions)

[Features](#-features) • [Quick Start](#-quick-start) • [Web Studio](#-clips-web-studio) • [CLI Usage](#-cli-usage) • [Cloud & Docker](#-docker--cloud-hosting) • [Architecture](#-architecture)

</div>

---

## 🌟 Overview

**Clips** is a production-grade, automated content generation pipeline that takes long-form YouTube videos (podcasts, lectures, commentaries, gaming, documentaries) and extracts high-retention, viral-ready vertical clips formatted for **TikTok, YouTube Shorts, and Instagram Reels**.

It combines **Google Gemini 2.0** for psychological hook identification, **FFmpeg** for frame-accurate silence removal and split-screen video compositing, **faster-whisper** for millisecond-precision word timestamps, and **Remotion** for animated karaoke-style subtitle overlays.

---

## ✨ Features

- 🎯 **Multi-Signal Viral Discovery & YouTube Heatmap**: Combines Gemini AI (or the zero-key Built-in Smart Heuristic Engine) with YouTube's **"Most Replayed"** retention heatmap, speech velocity, curiosity hooks, and topic filtering (`--topic`).
- 🧠 **5-Factor Virality Scorecard & Boundary Snapping**: Scores every clip across Hook, Flow, Engagement, Payoff, and Replay Boost, then snaps boundaries cleanly to sentence ends so clips never cut mid-word.
- 🔄 **Smart Overlap Deduplication**: Automatically resolves overlapping segments so you always get diverse, high-performing clips.
- ✂️ **Lossless Silence Removal & Broadcast Audio**: Detects pauses (`silencedetect`), preserves lip sync, and applies EBU R128 loudness normalization (`loudnorm -16 LUFS`).
- 🎨 **4 Layouts & 3 Aspect Ratios (`9:16`, `1:1`, `16:9`)**:
  - **✨ Blur Background (Studio Standard)**: Centers original video with smooth ambient blurred canvas.
  - **🎮 Split-Screen (Gameplay/Satisfying)**: Stacks source video with gameplay/procedural background.
  - **🎙️ Podcast Dual-Cam Split**: Splits left/right speakers cleanly into stacked portrait framing.
  - **📐 Center Crop**: Direct portrait/square/wide subject framing.
- 💬 **Kinetic Remotion Captions (Native VP9 Alpha)**: Zero-halo transparent overlay with spring word-pop animations, retention progress bar, 3-second hook banner, auto-emoji emphasis, and 4 presets (`hormozi`, `mrbeast`, `neon`, `minimal`).
- ⚡ **3-Tier Resilient Transcription Engine**:
  - **Tier 1**: Instant multi-language fetch via YouTube Transcript API.
  - **Tier 2**: Fallback to `yt-dlp` subtitle extraction (bypasses IP blocks).
  - **Tier 3**: Offline local transcription with `faster-whisper` CTranslate2 + ambient fallback for music/gaming.
- 🖥️ **Interactive Web Studio Pro**: Real-time stage progress, retention heatmap timeline, inline **Trim & Re-Render** editor, one-click **Publish Kit** copy, HTTP 206 seeking player, `.srt` download, and **Batch ZIP Export**.
- 💾 **SQLite Checkpoint Persistence**: Full state recovery across crashes or restarts via WAL-mode SQLite database (`clips resume <run-id>`).

---

## 🏗️ Pipeline Architecture

```mermaid
flowchart TD
    A["🎬 YouTube Video URL"] --> B["📥 Stage 1: Download Video & Metadata (yt-dlp)"]
    B --> C["📝 Stage 2: 3-Tier Transcription (API / yt-dlp / faster-whisper)"]
    C --> D["🧠 Stage 3: AI Viral Hook & Moment Detection (Gemini 2.0)"]
    D --> E["✂️ Stage 4: Frame-Accurate Clip Extraction"]
    E --> F["🔇 Stage 5: Dynamic Silence Removal (A/V sync concat)"]
    F --> G["💬 Stage 6: Word Timestamping & Remotion Animated Captions"]
    G --> H["🎨 Stage 7: Vertical Compositing (Blur / Split-Screen / Crop)"]
    H --> I["📱 Final 1080x1920 MP4 Shorts / Reels"]
```

---

## 🚀 Quick Start

### 1. Prerequisites

- **[Bun](https://bun.sh/)** (v1.1+)
- **[FFmpeg](https://ffmpeg.org/)** (installed and added to PATH)
- **[Python](https://www.python.org/)** (3.10+ with `pip`)
- **[Google Gemini API Key](https://aistudio.google.com/)**

### 2. Clone & Setup via Git

```bash
# Clone the repository
git clone https://github.com/BKiran27/ClipForge.git
cd ClipForge

# Install dependencies
bun install

# Install audio & transcription dependencies
pip install yt-dlp youtube-transcript-api faster-whisper
```

### 3. Set Environment Variable

Create a `.env` file in the project root:
```env
GEMINI_API_KEY=your_gemini_api_key_here
```
Or export it directly:
```bash
# Linux/macOS
export GEMINI_API_KEY="your_gemini_api_key_here"

# Windows PowerShell
$env:GEMINI_API_KEY = "your_gemini_api_key_here"
```

---

## 🖥️ Clips Web Studio

Launch the built-in visual web dashboard:

```bash
bun run serve
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser:

- 🔗 Paste any YouTube URL
- 🎨 Choose your layout style: **Blur Background**, **Split-Screen**, or **Center Crop**
- ⚡ Choose max clips and speed multiplier
- 📊 Track all 7 pipeline stages live with animated indicators
- 📱 Watch the generated vertical reels in the built-in mobile viewport player
- ⬇️ Download vertical 1080×1920 MP4 files directly

---

## 💻 CLI Usage

### Generate Clips from Video

```bash
# Run with default Blur-Background layout
bun run start pipeline "https://www.youtube.com/watch?v=VIDEO_ID"

# Generate up to 3 clips with blur-background
bun run start pipeline "https://www.youtube.com/watch?v=VIDEO_ID" --layout blur-background --max-clips 3

# Generate split-screen reels (top video + bottom gameplay)
bun run start pipeline "https://www.youtube.com/watch?v=VIDEO_ID" --layout split-screen --speed 1.2
```

### Batch Process an Entire YouTube Channel

```bash
# Process latest 5 videos from a channel (skipping already completed)
bun run start batch "https://www.youtube.com/@ChannelName" --limit 5 --skip-existing
```

### Ensure Gameplay Assets

```bash
# Automatically generates procedural gameplay footage for split-screen mode
bun run start setup-assets
```

### Inspect Runs & Resume

```bash
# List all pipeline runs from database
bun run start status

# Inspect specific run details
bun run start status <run-id>

# Resume an interrupted run from where it stopped
bun run start resume <run-id>

# Clean intermediate artifacts to save disk space
bun run start clean <run-id>
```

---

## 🚀 Deploy & Run Through Git

You can run and deploy **ClipForge** entirely through Git without running it on your personal computer:

### 1. Run Pipeline in the Cloud via GitHub Actions (Zero Local Setup)
You can extract clips directly using GitHub's cloud runners:
1. Go to your repository's **[Actions Tab](https://github.com/BKiran27/ClipForge/actions)**.
2. Select **"Run ClipForge Pipeline (Cloud Runner)"**.
3. Click **"Run workflow"** and enter your YouTube video URL, layout, and number of clips.
4. *(One-time)*: Add your `GEMINI_API_KEY` under **Repo Settings → Secrets and variables → Actions**.
5. Once complete, download the generated 9:16 vertical MP4 reels under the workflow **Artifacts** section!

### 2. 1-Click Cloud Web Studio Deployment (Render / Railway)
Deploy the live ClipForge Web Studio dashboard directly from your Git repository:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/BKiran27/ClipForge)

Or deploy with **Railway**:
1. Connect your GitHub account and import `https://github.com/BKiran27/ClipForge`.
2. Add environment variable `GEMINI_API_KEY`.
3. Railway automatically detects the [Dockerfile](file:///c:/Users/basav/OneDrive/Desktop/clips/Dockerfile) and provisions a live HTTPS dashboard.

### 3. Deploy via GitHub Container Registry (GHCR)
Every commit to `main` builds and publishes a multi-platform production image:

```bash
# Pull and run the latest container from GitHub Packages
docker run -p 3000:3000 -e GEMINI_API_KEY="your_api_key" ghcr.io/bkiran27/clipforge:latest
```

Access the studio at `http://localhost:3000`.

---

## ⚙️ Configuration Reference

| Variable | Default | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | *(required)* | Google Gemini API key |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model (`gemini-2.0-flash`, `gemini-1.5-flash`, `gemini-2.5-flash`) |
| `LAYOUT` | `auto` | Default layout (`blur-background`, `split-screen`, `center-crop`) |
| `WHISPER_MODEL` | `base` | Whisper model size (`tiny`, `base`, `small`, `medium`, `large`) |
| `MAX_PARALLEL_CLIPS` | `3` | Parallel clip rendering concurrency (1-10) |
| `SILENCE_THRESHOLD_DB` | `-35` | Silence detection threshold in dB |
| `SILENCE_MIN_DURATION` | `0.8` | Minimum silence length to cut (seconds) |
| `CLIP_SPEED` | `1.2` | Speed ramp multiplier (1.0 - 1.5) |
| `OUTPUT_WIDTH` | `1080` | Output reel width (pixels) |
| `OUTPUT_HEIGHT` | `1920` | Output reel height (pixels) |

---

## 🧪 Testing & Code Quality

```bash
# Run all unit, pipeline, and module tests
bun test

# Run linter
bun run lint

# Format code
bun run format
bun run format:check
```

---

## 📁 Repository Structure

```
clips/
├── src/
│   ├── index.ts                 # CLI entry point (commander)
│   ├── config.ts                # Configuration schema & validation (zod)
│   ├── server/
│   │   └── index.ts             # Web Studio Dashboard server (Bun.serve)
│   ├── pipeline/
│   │   ├── orchestrator.ts      # 7-stage orchestrator with concurrency control
│   │   ├── checkpoint.ts        # SQLite WAL checkpoint manager
│   │   └── types.ts             # Pipeline data contracts
│   ├── modules/
│   │   ├── downloader.ts        # yt-dlp downloader with cookie fallback
│   │   ├── transcriber.ts       # 3-tier transcription engine
│   │   ├── clip-identifier.ts   # Gemini viral extractor & deduplicator
│   │   ├── video-processor.ts   # FFmpeg cutting, silence removal, blur/split reels
│   │   └── caption-generator.ts # Word timestamps & Remotion rendering
│   ├── remotion/
│   │   ├── CaptionOverlay.tsx   # React animated karaoke caption component
│   │   └── Root.tsx             # Remotion composition entry
│   └── utils/
│       ├── exec.ts              # Cross-platform binary detector
│       ├── assets.ts            # Gameplay asset generator
│       ├── ffmpeg.ts            # FFmpeg & ffprobe process wrappers
│       ├── fs.ts                # File system helpers
│       └── logger.ts            # Colored terminal logger
├── Dockerfile                   # Production container definition
├── .github/workflows/ci.yml     # Automated CI testing pipeline
└── package.json                 # Project configuration
```

---

## 📄 License

MIT License © 2026 [BKiran27](https://github.com/BKiran27). Free for personal and commercial content creation.
