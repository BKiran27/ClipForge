import { CheckpointManager } from "../pipeline/checkpoint";
import { PipelineOrchestrator } from "../pipeline/orchestrator";
import { PipelineStage, type VideoMetadata } from "../pipeline/types";
import { loadConfig, type Config } from "../config";
import { listFiles, fileExists, cleanRunArtifacts } from "../utils/fs";
import { createLogger } from "../utils/logger";
import { getFfmpegBin, getPythonBin, getYtDlpCommand } from "../utils/exec";
import { buildZipArchive } from "../utils/zip";
import { basename, join, resolve, sep } from "path";

const log = createLogger("web-server");

export function startWebServer(port: number = 3000) {
  let config = loadConfig();
  const checkpoint = new CheckpointManager(config.paths.checkpointDb);
  let activeOrchestrator: PipelineOrchestrator | null = null;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ClipForge Studio - AI Viral Shorts Pipeline</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #090d16;
      --card: #111827;
      --card-hover: #172133;
      --card-border: #1f293d;
      --accent: #6366f1;
      --accent-hover: #4f46e5;
      --accent-glow: rgba(99, 102, 241, 0.25);
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
      --text: #f9fafb;
      --text-muted: #94a3b8;
      --font: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --mono: 'JetBrains Mono', monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background:
        radial-gradient(circle at 12% 0%, rgba(99, 102, 241, 0.12), transparent 36%),
        radial-gradient(circle at 88% 10%, rgba(236, 72, 153, 0.08), transparent 32%),
        var(--bg);
      color: var(--text);
      font-family: var(--font);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      overflow-x: hidden;
      -webkit-font-smoothing: antialiased;
    }
    header {
      background: rgba(17, 24, 39, 0.85);
      backdrop-filter: blur(16px);
      border-bottom: 1px solid var(--card-border);
      padding: 0.85rem 2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 50;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      font-size: 1.3rem;
      font-weight: 900;
      background: linear-gradient(135deg, #a5b4fc, #6366f1, #c084fc);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      letter-spacing: -0.02em;
    }
    .badge {
      background: rgba(99, 102, 241, 0.15);
      border: 1px solid rgba(99, 102, 241, 0.35);
      color: #a5b4fc;
      font-size: 0.72rem;
      padding: 0.2rem 0.55rem;
      border-radius: 999px;
      font-weight: 700;
    }
    .nav-actions {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.75rem;
      font-weight: 600;
      padding: 0.25rem 0.65rem;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.1);
      border: 1px solid rgba(16, 185, 129, 0.3);
      color: var(--success);
      cursor: pointer;
    }
    .status-pill.warning {
      background: rgba(245, 158, 11, 0.1);
      border-color: rgba(245, 158, 11, 0.3);
      color: var(--warning);
    }
    .btn-secondary {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--card-border);
      color: var(--text);
      padding: 0.45rem 0.85rem;
      border-radius: 8px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      transition: all 0.2s;
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.1);
      border-color: var(--accent);
    }
    main {
      max-width: 1400px;
      margin: 0 auto;
      padding: 2rem 1.5rem;
      width: 100%;
      display: grid;
      grid-template-columns: 1fr 400px;
      gap: 2rem;
      flex: 1;
    }
    @media (max-width: 1080px) {
      main { grid-template-columns: 1fr; }
    }
    .card {
      background: var(--card);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      padding: 1.75rem;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    }
    h2 {
      font-size: 1.25rem;
      font-weight: 800;
      margin-bottom: 1.25rem;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      letter-spacing: -0.01em;
    }
    .form-group { margin-bottom: 1.25rem; position: relative; }
    label {
      display: block;
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--text-muted);
      margin-bottom: 0.45rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    input[type="text"], select {
      width: 100%;
      padding: 0.85rem 1rem;
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      color: var(--text);
      font-family: var(--font);
      font-size: 0.95rem;
      outline: none;
      transition: all 0.2s;
    }
    input[type="text"]:focus, select:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-glow);
    }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    @media (max-width: 640px) {
      .row { grid-template-columns: 1fr; }
    }
    .video-preview-hint {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-top: 0.6rem;
      padding: 0.6rem;
      background: #0b1120;
      border-radius: 8px;
      border: 1px solid var(--card-border);
    }
    .video-preview-thumb {
      width: 68px;
      height: 48px;
      object-fit: cover;
      border-radius: 6px;
      background: #1e293b;
    }
    .quick-examples {
      display: flex;
      gap: 0.5rem;
      margin-top: 0.5rem;
      flex-wrap: wrap;
    }
    .quick-chip {
      font-size: 0.72rem;
      padding: 0.2rem 0.5rem;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--card-border);
      border-radius: 6px;
      color: var(--text-muted);
      cursor: pointer;
      transition: all 0.2s;
    }
    .quick-chip:hover {
      color: #a5b4fc;
      border-color: var(--accent);
      background: rgba(99, 102, 241, 0.1);
    }
    button.btn-primary {
      width: 100%;
      padding: 1rem;
      background: linear-gradient(135deg, #6366f1, #4f46e5);
      border: none;
      border-radius: 12px;
      color: white;
      font-family: var(--font);
      font-size: 1.05rem;
      font-weight: 800;
      cursor: pointer;
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 0.6rem;
      box-shadow: 0 8px 20px rgba(99, 102, 241, 0.35);
      transition: all 0.2s;
    }
    button.btn-primary:hover:not(:disabled) {
      opacity: 0.95;
      transform: translateY(-2px);
      box-shadow: 0 12px 28px rgba(99, 102, 241, 0.45);
    }
    button.btn-primary:active:not(:disabled) { transform: translateY(0); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    
    .stages-container {
      margin-top: 1.75rem;
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 1.25rem;
    }
    .stages-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.85rem;
      font-size: 0.85rem;
      font-weight: 700;
    }
    .stages {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 0.6rem;
    }
    .stage-pill {
      background: #111827;
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 0.65rem 0.5rem;
      text-align: center;
      font-size: 0.72rem;
      font-weight: 700;
      color: var(--text-muted);
      transition: all 0.3s;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .stage-pill.active {
      border-color: var(--accent);
      color: #a5b4fc;
      background: rgba(99, 102, 241, 0.15);
      box-shadow: 0 0 15px var(--accent-glow);
      animation: pulse 1.5s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.7; }
    }
    .stage-pill.completed {
      border-color: var(--success);
      color: var(--success);
      background: rgba(16, 185, 129, 0.12);
    }
    .stage-pill.failed {
      border-color: var(--danger);
      color: var(--danger);
      background: rgba(239, 68, 68, 0.12);
    }

    .progress-bar-bg {
      width: 100%;
      height: 8px;
      background: #172036;
      border-radius: 999px;
      overflow: hidden;
      margin-bottom: 1rem;
    }
    .progress-bar-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #6366f1, #a855f7, #ec4899);
      border-radius: 999px;
      transition: width 0.5s ease;
    }
    .status-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
      border-radius: 10px;
      background: rgba(99, 102, 241, 0.08);
      border: 1px solid rgba(99, 102, 241, 0.2);
      font-size: 0.84rem;
      font-weight: 600;
      color: #e2e8f0;
    }
    .status-banner.completed {
      background: rgba(16, 185, 129, 0.1);
      border-color: rgba(16, 185, 129, 0.3);
      color: #6ee7b7;
    }
    .status-banner.failed {
      background: rgba(239, 68, 68, 0.1);
      border-color: rgba(239, 68, 68, 0.3);
      color: #fca5a5;
    }
    .run-thumb {
      width: 48px;
      height: 36px;
      border-radius: 6px;
      object-fit: cover;
      background: #1e293b;
      flex-shrink: 0;
    }
    @media (max-width: 640px) {
      header { padding: 0.75rem 1rem; }
      .card { padding: 1.25rem; }
      main { padding: 1.25rem 0.9rem; gap: 1.25rem; }
      .nav-actions { gap: 0.5rem; }
      .btn-secondary span:last-child { display: none; }
    }

    .clips-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: 1.25rem;
      margin-top: 1rem;
    }
    .clip-card {
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
      transition: transform 0.2s, border-color 0.2s;
    }
    .clip-card:hover {
      border-color: var(--accent);
      transform: translateY(-2px);
    }
    .clip-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .viral-badge {
      background: linear-gradient(135deg, #f59e0b, #ef4444);
      color: white;
      font-size: 0.72rem;
      font-weight: 800;
      padding: 0.2rem 0.5rem;
      border-radius: 6px;
      box-shadow: 0 2px 8px rgba(245, 158, 11, 0.4);
    }
    .clip-title {
      font-size: 0.95rem;
      font-weight: 700;
      line-height: 1.3;
    }
    .clip-hook {
      font-size: 0.8rem;
      color: #cbd5e1;
      font-style: italic;
      background: rgba(255, 255, 255, 0.04);
      padding: 0.6rem;
      border-radius: 6px;
      border-left: 3px solid var(--accent);
    }
    .clip-meta {
      font-size: 0.75rem;
      color: var(--text-muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: auto;
    }
    .clip-actions {
      display: flex;
      gap: 0.5rem;
      margin-top: 0.5rem;
    }
    .btn-action {
      flex: 1;
      padding: 0.45rem;
      border-radius: 6px;
      font-size: 0.75rem;
      font-weight: 700;
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.3rem;
      transition: opacity 0.2s;
    }
    .btn-action.play {
      background: var(--accent);
      color: white;
    }
    .btn-action.dl {
      background: rgba(16, 185, 129, 0.15);
      color: var(--success);
      border: 1px solid rgba(16, 185, 129, 0.3);
    }

    /* Right column: 9:16 Video Mockup Player */
    .phone-mockup {
      width: 100%;
      max-width: 320px;
      aspect-ratio: 9/16;
      background: #000;
      border: 8px solid #1e293b;
      border-radius: 36px;
      margin: 0 auto;
      overflow: hidden;
      position: relative;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .phone-notch {
      position: absolute;
      top: 0;
      left: 50%;
      transform: translateX(-50%);
      width: 110px;
      height: 18px;
      background: #1e293b;
      border-bottom-left-radius: 12px;
      border-bottom-right-radius: 12px;
      z-index: 10;
    }
    video#player {
      width: 100%;
      height: 100%;
      object-fit: cover;
      background: #000;
    }
    .player-placeholder {
      position: absolute;
      text-align: center;
      padding: 1.5rem;
      color: var(--text-muted);
      font-size: 0.85rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.75rem;
    }

    .runs-list {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      max-height: 440px;
      overflow-y: auto;
    }
    .run-item {
      padding: 0.85rem;
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      cursor: pointer;
      transition: all 0.2s;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .run-item:hover {
      border-color: var(--accent);
      background: #111827;
    }
    .run-title {
      font-weight: 700;
      font-size: 0.85rem;
      margin-bottom: 0.2rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 250px;
    }
    .run-sub {
      font-size: 0.72rem;
      color: var(--text-muted);
      display: flex;
      gap: 0.5rem;
    }
    .run-badge {
      font-size: 0.68rem;
      font-weight: 700;
      padding: 0.15rem 0.45rem;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .run-badge.completed { background: rgba(16, 185, 129, 0.15); color: var(--success); }
    .run-badge.running { background: rgba(99, 102, 241, 0.15); color: #a5b4fc; }
    .run-badge.failed { background: rgba(239, 68, 68, 0.15); color: var(--danger); }

    /* Modal */
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.75);
      backdrop-filter: blur(8px);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 100;
      padding: 1rem;
    }
    .modal-box {
      background: var(--card);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      padding: 2rem;
      width: 100%;
      max-width: 480px;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
    }
    .toast {
      position: fixed;
      bottom: 2rem;
      right: 2rem;
      background: #111827;
      border: 1px solid var(--accent);
      color: white;
      padding: 0.85rem 1.25rem;
      border-radius: 10px;
      font-size: 0.85rem;
      font-weight: 600;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
      z-index: 200;
      display: none;
      align-items: center;
      gap: 0.5rem;
    }
    .toggle-row {
      display: flex;
      flex-wrap: wrap;
      gap: 1.25rem;
      margin-bottom: 1.25rem;
      padding: 0.75rem 1rem;
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 10px;
    }
    .toggle-label {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--text);
      margin-bottom: 0;
      cursor: pointer;
    }
    .toggle-label input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--accent);
      cursor: pointer;
    }
    .breakdown-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-bottom: 0.7rem;
    }
    .breakdown-pill {
      font-size: 0.65rem;
      font-weight: 700;
      padding: 0.16rem 0.45rem;
      border-radius: 5px;
      background: rgba(99, 102, 241, 0.12);
      border: 1px solid rgba(99, 102, 241, 0.25);
      color: #c7d2fe;
    }
    .timeline-card {
      margin-top: 1.25rem;
      background: #0b1120;
      border: 1px solid var(--card-border);
      border-radius: 10px;
      padding: 0.85rem 1rem;
      display: none;
    }
    .timeline-track {
      position: relative;
      height: 36px;
      background: #131c31;
      border-radius: 8px;
      overflow: hidden;
      display: flex;
      align-items: flex-end;
      margin-top: 0.5rem;
    }
    .heat-bar {
      flex: 1;
      background: rgba(99, 102, 241, 0.35);
      min-width: 2px;
    }
    .clip-marker {
      position: absolute;
      top: 0;
      bottom: 0;
      background: rgba(245, 158, 11, 0.32);
      border-left: 2px solid #f59e0b;
      border-right: 2px solid #f59e0b;
      cursor: pointer;
      transition: background 0.15s;
    }
    .clip-marker:hover {
      background: rgba(245, 158, 11, 0.52);
    }
    .phone-mockup.square {
      aspect-ratio: 1 / 1;
      max-width: 340px;
    }
    .phone-mockup.wide {
      aspect-ratio: 16 / 9;
      max-width: 100%;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>🎬</span>
      <span>ClipForge Studio</span>
      <span class="badge">v3.0 Final Boss</span>
    </div>
    <div class="nav-actions">
      <div id="aiStatusPill" class="status-pill" onclick="openSettingsModal()">
        <span>●</span>
        <span id="aiStatusText">Checking AI...</span>
      </div>
      <button class="btn-secondary" onclick="openSettingsModal()">
        <span>⚙️</span>
        <span>Settings</span>
      </button>
      <a href="https://github.com/BKiran27/ClipForge" target="_blank" class="btn-secondary" style="text-decoration: none;">
        <span>⭐</span>
        <span>GitHub</span>
      </a>
    </div>
  </header>

  <main>
    <div>
      <!-- Pipeline Generator Form -->
      <div class="card">
        <h2>⚡ Convert Long Video into Viral Vertical Clips</h2>
        <div class="form-group">
          <label for="url">YouTube Video URL</label>
          <input type="text" id="url" placeholder="https://www.youtube.com/watch?v=..." value="https://www.youtube.com/watch?v=dQw4w9WgXcQ" oninput="handleUrlChange()">
          
          <div class="quick-examples">
            <span style="font-size: 0.72rem; color: var(--text-muted); align-self: center;">Examples:</span>
            <span class="quick-chip" onclick="setUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')">Rick Astley</span>
            <span class="quick-chip" onclick="setUrl('https://www.youtube.com/watch?v=kGgD_p7jFvE')">Huberman Podcast</span>
            <span class="quick-chip" onclick="setUrl('https://www.youtube.com/watch?v=21X5lGlDOfg')">NASA Documentary</span>
          </div>

          <div id="thumbPreview" class="video-preview-hint" style="display: none;">
            <img id="thumbImg" class="video-preview-thumb" src="" alt="Thumbnail">
            <div>
              <div id="thumbVideoId" style="font-weight: 700; font-size: 0.85rem;"></div>
              <div style="font-size: 0.72rem; color: var(--text-muted);">Verified YouTube video stream</div>
            </div>
          </div>
        </div>

        <div class="row">
          <div class="form-group">
            <label for="layout">Composition Layout</label>
            <select id="layout">
              <option value="blur-background" selected>✨ Blur Background (Studio Standard)</option>
              <option value="split-screen">🎮 Split-Screen (Gameplay Overlay)</option>
              <option value="podcast-split">🎙️ Podcast Dual-Cam Split (Left/Right)</option>
              <option value="center-crop">📐 Center Crop (Subject Focus)</option>
            </select>
          </div>
          <div class="form-group">
            <label for="captionTheme">Kinetic Caption Preset</label>
            <select id="captionTheme">
              <option value="hormozi" selected>🟨 Hormozi Pop (Gold / Bold Stroke)</option>
              <option value="mrbeast">🟩 MrBeast Bounce (Green Spring Pill)</option>
              <option value="neon">🟦 Cyberpunk Neon (Cyan & Pink Glow)</option>
              <option value="minimal">⬜ Minimalist Clean (Sleek Subtitles)</option>
            </select>
          </div>
        </div>

        <div class="row">
          <div class="form-group">
            <label for="aspectRatio">Aspect Ratio</label>
            <select id="aspectRatio" onchange="updateMockupAspect()">
              <option value="9:16" selected>📱 9:16 Vertical (Shorts / Reels / TikTok)</option>
              <option value="1:1">🟦 1:1 Square (LinkedIn / Feed)</option>
              <option value="16:9">🖥️ 16:9 Widescreen (Highlight Cut)</option>
            </select>
          </div>
          <div class="form-group">
            <label for="speed">Pacing & Clip Speed</label>
            <select id="speed">
              <option value="1.0">1.0x Normal (Natural Speed)</option>
              <option value="1.1">1.1x Engaging (Fast-paced)</option>
              <option value="1.2" selected>1.2x Viral Standard (Recommended)</option>
              <option value="1.3">1.3x High Intensity</option>
            </select>
          </div>
        </div>

        <div class="row">
          <div class="form-group">
            <label for="topicPrompt">AI Focus Topic / Filter (Optional)</label>
            <input type="text" id="topicPrompt" placeholder="e.g., AI tips, pricing mistake, funny story...">
          </div>
          <div class="form-group">
            <label for="maxClips">Max Clips to Extract</label>
            <select id="maxClips">
              <option value="1">1 Top Virality Clip</option>
              <option value="3" selected>3 High Retention Clips (Recommended)</option>
              <option value="5">5 Complete Reel Series</option>
              <option value="0">All Identified Clips</option>
            </select>
          </div>
        </div>

        <div class="toggle-row">
          <label class="toggle-label">
            <input type="checkbox" id="normalizeAudio" checked>
            <span>🔊 Broadcast Audio Normalization (-16 LUFS)</span>
          </label>
          <label class="toggle-label">
            <input type="checkbox" id="showProgressBar" checked>
            <span>📊 Retention Progress Bar</span>
          </label>
        </div>

        <button class="btn-primary" id="startBtn" onclick="startPipeline()">
          <span>🚀</span>
          <span>Generate Viral Vertical Reels</span>
        </button>

        <!-- Stage Tracker -->
        <div class="stages-container">
          <div class="stages-header">
            <span>PIPELINE PROGRESS</span>
            <div style="display: flex; align-items: center; gap: 0.75rem;">
              <span id="progressPct" style="color: #a5b4fc; font-weight: 800;">0%</span>
              <span id="pipelineTimer" style="color: var(--text-muted); font-family: var(--mono);">00:00</span>
            </div>
          </div>
          <div class="progress-bar-bg">
            <div class="progress-bar-fill" id="progressBarFill"></div>
          </div>
          <div class="status-banner" id="statusBanner">
            <span id="statusBannerText">Ready to turn any YouTube video into viral clips.</span>
            <button class="quick-chip" id="retryActiveBtn" style="display: none;" onclick="retryActiveRun()">🔄 Retry / Resume</button>
          </div>
          <div class="stages">
            <div class="stage-pill" id="stg-DOWNLOAD">
              <span>Step 1</span>
              <span>📥 Fetch Video</span>
            </div>
            <div class="stage-pill" id="stg-TRANSCRIBE">
              <span>Step 2</span>
              <span>📝 Transcribe</span>
            </div>
            <div class="stage-pill" id="stg-IDENTIFY_CLIPS">
              <span>Step 3</span>
              <span>🧠 AI Virality</span>
            </div>
            <div class="stage-pill" id="stg-EXTRACT_CLIPS">
              <span>Step 4</span>
              <span>✂️ Cut Clips</span>
            </div>
            <div class="stage-pill" id="stg-REMOVE_SILENCE">
              <span>Step 5</span>
              <span>🔇 Trim Pauses</span>
            </div>
            <div class="stage-pill" id="stg-GENERATE_CAPTIONS">
              <span>Step 6</span>
              <span>💬 Captions</span>
            </div>
            <div class="stage-pill" id="stg-COMPOSE_REEL">
              <span>Step 7</span>
              <span>📱 Render MP4</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Discovered Clips Grid -->
      <div class="card" style="margin-top: 2rem;">
        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.75rem; margin-bottom: 1rem;">
          <h2 style="margin-bottom: 0;">🔥 Discovered Viral Clips & Reels</h2>
          <div id="exportBar" style="display: none; gap: 0.5rem; align-items: center;">
            <a id="downloadSrtBtn" href="#" class="btn-secondary" style="text-decoration: none;">📄 SRT Subtitles</a>
            <a id="downloadZipBtn" href="#" class="btn-secondary" style="text-decoration: none; border-color: var(--accent);">📦 Export All (ZIP)</a>
          </div>
        </div>
        <div id="timelineCard" class="timeline-card">
          <div style="display: flex; justify-content: space-between; font-size: 0.72rem; font-weight: 700; color: var(--text-muted);">
            <span>📈 SOURCE VIDEO RETENTION & CLIP TIMELINE</span>
            <span id="timelineDurationLabel">00:00</span>
          </div>
          <div id="timelineTrack" class="timeline-track"></div>
        </div>
        <div id="clipsContainer" class="clips-grid" style="margin-top: 1rem;">
          <div style="color: var(--text-muted); font-size: 0.9rem; grid-column: 1/-1; text-align: center; padding: 2rem 0;">
            No clips generated for this session yet. Start a run above to extract clips!
          </div>
        </div>
      </div>
    </div>

    <!-- Right Column: Vertical Player & History -->
    <div>
      <div class="card">
        <h2>📱 Vertical Reel Player</h2>
        <div class="phone-mockup">
          <div class="phone-notch"></div>
          <video id="player" controls autoplay muted loop playsinline style="display: none;">
            <source id="playerSrc" src="" type="video/mp4">
          </video>
          <div id="playerPlaceholder" class="player-placeholder">
            <span style="font-size: 2.5rem;">🎬</span>
            <span>Select any clip or run the pipeline to preview 9:16 vertical reel</span>
          </div>
        </div>

        <div id="reelActions" style="margin-top: 1.25rem; display: none;">
          <a id="downloadBtn" href="#" class="btn-primary" style="text-decoration: none; font-size: 0.95rem;">
            <span>⬇️</span>
            <span>Download 1080x1920 MP4</span>
          </a>
          <div id="nowPlayingTitle" style="font-size: 0.82rem; font-weight: 700; text-align: center; margin-top: 0.6rem; color: #a5b4fc;"></div>
        </div>
      </div>

      <!-- Past Runs History -->
      <div class="card" style="margin-top: 1.5rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <h2 style="margin-bottom: 0;">📜 Run History</h2>
          <button class="quick-chip" onclick="loadPastRuns()">🔄 Refresh</button>
        </div>
        <div class="runs-list" id="runsList">
          <div style="color: var(--text-muted); font-size: 0.85rem;">Loading runs...</div>
        </div>
      </div>
    </div>
  </main>

  <!-- Settings Modal -->
  <div id="settingsModal" class="modal-overlay">
    <div class="modal-box">
      <h2>⚙️ System & AI Settings</h2>
      <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1.25rem;">
        Configure your Google Gemini API key. If left blank, ClipForge automatically uses its built-in Smart Heuristic Engine for viral clip extraction.
      </p>

      <div class="form-group">
        <label for="apiKeyInput">Google Gemini API Key (Optional)</label>
        <input type="text" id="apiKeyInput" placeholder="AIzaSy... (Leave empty for Smart Engine)">
        <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 0.3rem;">
          Get a free API key at <a href="https://aistudio.google.com/" target="_blank" style="color: var(--accent);">Google AI Studio</a>. Leave empty and click Save to clear key.
        </div>
      </div>

      <div style="background: #0b0f1a; border: 1px solid var(--card-border); border-radius: 10px; padding: 0.75rem 1rem; margin-top: 0.75rem;">
        <div style="font-size: 0.72rem; font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 0.4rem;">System Diagnostics</div>
        <div id="diagInfo" style="font-size: 0.78rem; font-family: var(--mono); color: #cbd5e1; line-height: 1.6;">Checking dependencies...</div>
      </div>

      <div style="display: flex; gap: 0.75rem; justify-content: flex-end; margin-top: 1.5rem;">
        <button class="btn-secondary" onclick="closeSettingsModal()">Cancel</button>
        <button class="btn-primary" style="width: auto; padding: 0.6rem 1.2rem;" onclick="saveSettings()">Save & Connect</button>
      </div>
    </div>
  </div>

  <!-- Trim & Re-Render Clip Modal -->
  <div id="trimModal" class="modal-overlay">
    <div class="modal-box">
      <h2>✂️ Trim & Customize Clip</h2>
      <p style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 1rem;">
        Fine-tune start/end timestamps or headline text and instantly re-render this clip without re-downloading.
      </p>
      <input type="hidden" id="trimClipId">
      <div class="form-group">
        <label for="trimTitle">Clip Title</label>
        <input type="text" id="trimTitle">
      </div>
      <div class="form-group">
        <label for="trimHook">3-Second Hook Banner Text</label>
        <input type="text" id="trimHook">
      </div>
      <div class="row">
        <div class="form-group">
          <label for="trimStart">Start Time (seconds)</label>
          <input type="number" step="0.5" min="0" id="trimStart">
        </div>
        <div class="form-group">
          <label for="trimEnd">End Time (seconds)</label>
          <input type="number" step="0.5" min="1" id="trimEnd">
        </div>
      </div>
      <div style="display: flex; gap: 0.75rem; justify-content: flex-end; margin-top: 1.25rem;">
        <button class="btn-secondary" onclick="closeTrimModal()">Cancel</button>
        <button class="btn-primary" id="rerenderBtn" style="width: auto; padding: 0.6rem 1.2rem;" onclick="submitTrimRerender()">⚡ Re-Render Clip</button>
      </div>
    </div>
  </div>

  <div id="toast" class="toast">
    <span id="toastIcon">✅</span>
    <span id="toastMsg">Notification</span>
  </div>

  <script>
    let activeRunId = null;
    let pollInterval = null;
    let timerInterval = null;
    let secondsElapsed = 0;

    function escapeHtml(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    async function checkHealth() {
      try {
        const res = await fetch('/api/health');
        const data = await res.json();
        const pill = document.getElementById('aiStatusPill');
        const text = document.getElementById('aiStatusText');
        if (data.gemini) {
          pill.className = 'status-pill';
          text.innerText = 'Gemini AI Active';
        } else {
          pill.className = 'status-pill';
          text.innerText = 'Smart Engine Active';
        }
        const diagEl = document.getElementById('diagInfo');
        if (diagEl) {
          diagEl.innerText =
            'AI Engine : ' + (data.gemini ? 'Gemini API Connected' : 'Built-in Smart Heuristic Engine') + '\\n' +
            'FFmpeg    : ' + (data.ffmpeg || 'Missing') + '\\n' +
            'Python    : ' + (data.python || 'Missing') + '\\n' +
            'yt-dlp    : ' + (data.ytDlp || 'Missing');
        }
      } catch {
        // ignore
      }
    }

    function setUrl(url) {
      document.getElementById('url').value = url;
      handleUrlChange();
    }

    function handleUrlChange() {
      const url = document.getElementById('url').value.trim();
      const match = url.match(/(?:v=|\\/shorts\\/|\\/live\\/|\\/embed\\/|youtu\\.be\\/)([a-zA-Z0-9_-]{11})/);
      const hint = document.getElementById('thumbPreview');
      if (match) {
        const id = match[1];
        document.getElementById('thumbImg').src = 'https://img.youtube.com/vi/' + id + '/mqdefault.jpg';
        document.getElementById('thumbVideoId').innerText = 'YouTube Video ID: ' + id;
        hint.style.display = 'flex';
      } else {
        hint.style.display = 'none';
      }
    }

    async function loadPastRuns(autoSelect = false) {
      try {
        const res = await fetch('/api/runs');
        const runs = await res.json();
        const container = document.getElementById('runsList');
        if (!runs || runs.length === 0) {
          container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem; padding: 1rem 0; text-align: center;">No pipeline runs recorded yet.</div>';
          return;
        }
        container.innerHTML = runs.map(r => {
          const statusClass = r.status === 'completed' ? 'completed' : r.status === 'running' ? 'running' : 'failed';
          const safeId = escapeHtml(r.id);
          const safeVidId = escapeHtml(r.videoId || '');
          const safeTitle = escapeHtml(r.videoTitle || r.videoId || 'Video');
          const safeStatus = escapeHtml(r.status);
          const stageLabelMap = {
            DOWNLOAD: 'Fetching Video',
            TRANSCRIBE: 'Transcribing',
            IDENTIFY_CLIPS: 'Finding Hooks',
            EXTRACT_CLIPS: 'Cutting Clips',
            REMOVE_SILENCE: 'Cleaning Audio',
            GENERATE_CAPTIONS: 'Captions',
            COMPOSE_REEL: 'Ready',
          };
          const friendlyStage = escapeHtml(stageLabelMap[r.currentStage] || r.currentStage);
          const thumbHtml = r.videoId && r.videoId.length === 11
            ? \`<img class="run-thumb" src="https://img.youtube.com/vi/\${safeVidId}/default.jpg" alt="" loading="lazy">\`
            : '';
          const resumeBtn = r.status === 'failed' || r.status === 'paused'
            ? \`<button class="quick-chip" data-action="resume" data-id="\${safeId}" title="Retry / Resume run">🔄</button>\`
            : '';
          return \`
            <div class="run-item" data-action="load" data-id="\${safeId}">
              <div style="display: flex; align-items: center; gap: 0.7rem; flex: 1; min-width: 0;">
                \${thumbHtml}
                <div style="flex: 1; min-width: 0;">
                  <div class="run-title">\${safeTitle}</div>
                  <div class="run-sub">
                    <span>\${new Date(r.createdAt).toLocaleDateString()}</span>
                    <span>•</span>
                    <span>\${friendlyStage}</span>
                  </div>
                </div>
              </div>
              <div style="display: flex; align-items: center; gap: 0.4rem;">
                <span class="run-badge \${statusClass}">\${safeStatus}</span>
                \${resumeBtn}
                <button class="quick-chip" data-action="delete" data-id="\${safeId}" title="Delete run">🗑️</button>
              </div>
            </div>
          \`;
        }).join('');

        if (autoSelect && !activeRunId) {
          const initial = runs.find(r => r.status === 'running') || runs.find(r => r.status === 'completed');
          if (initial) {
            activeRunId = initial.id;
            startPolling(initial.id);
          }
        }
      } catch (e) {
        console.error(e);
      }
    }

    document.getElementById('runsList').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.getAttribute('data-action');
      const id = target.getAttribute('data-id');
      if (!id) return;
      if (action === 'delete') {
        e.stopPropagation();
        deleteRun(id);
      } else if (action === 'resume') {
        e.stopPropagation();
        resumeRun(id);
      } else if (action === 'load') {
        loadRun(id);
      }
    });

    async function resumeRun(runId) {
      try {
        const res = await fetch('/api/resume/' + encodeURIComponent(runId), { method: 'POST' });
        const data = await res.json();
        if (data.runId) {
          activeRunId = data.runId;
          startTimer();
          showToast('Resuming run ' + runId.slice(0, 8));
          startPolling(runId);
          loadPastRuns();
        } else {
          showToast(data.error || 'Failed to resume run', true);
        }
      } catch (err) {
        showToast('Failed to resume run: ' + err, true);
      }
    }

    async function deleteRun(runId) {
      if (!confirm('Are you sure you want to delete this run and its video artifacts?')) return;
      try {
        await fetch('/api/runs/' + encodeURIComponent(runId), { method: 'DELETE' });
        showToast('Run deleted successfully');
        loadPastRuns();
        if (activeRunId === runId) {
          clearInterval(pollInterval);
          stopTimer();
          activeRunId = null;
        }
      } catch (err) {
        showToast('Failed to delete run: ' + err, true);
      }
    }

    let currentClipsCache = [];

    function updateMockupAspect() {
      const aspect = document.getElementById('aspectRatio').value;
      const mockup = document.querySelector('.phone-mockup');
      const dlBtn = document.getElementById('downloadBtn');
      if (!mockup) return;
      mockup.classList.remove('square', 'wide');
      if (aspect === '1:1') {
        mockup.classList.add('square');
        if (dlBtn) dlBtn.querySelector('span:last-child').innerText = 'Download 1080x1080 MP4';
      } else if (aspect === '16:9') {
        mockup.classList.add('wide');
        if (dlBtn) dlBtn.querySelector('span:last-child').innerText = 'Download 1920x1080 MP4';
      } else {
        if (dlBtn) dlBtn.querySelector('span:last-child').innerText = 'Download 1080x1920 MP4';
      }
    }

    async function startPipeline() {
      const url = document.getElementById('url').value.trim();
      const layout = document.getElementById('layout').value;
      const captionTheme = document.getElementById('captionTheme').value;
      const aspectRatio = document.getElementById('aspectRatio').value;
      const speed = parseFloat(document.getElementById('speed').value);
      const maxClips = parseInt(document.getElementById('maxClips').value, 10);
      const topicPrompt = document.getElementById('topicPrompt').value.trim();
      const normalizeAudio = document.getElementById('normalizeAudio').checked;
      const showProgressBar = document.getElementById('showProgressBar').checked;
      const btn = document.getElementById('startBtn');

      if (!url) return showToast('Please enter a YouTube video URL', true);

      btn.disabled = true;
      btn.innerHTML = '<span>⏳</span><span>Starting Pipeline Engine...</span>';

      resetPlayer();
      document.getElementById('exportBar').style.display = 'none';
      document.getElementById('timelineCard').style.display = 'none';
      document.getElementById('clipsContainer').innerHTML =
        '<div style="color: var(--text-muted); font-size: 0.9rem; grid-column: 1/-1; text-align: center; padding: 2rem 0;">⏳ Analyzing video and extracting clips...</div>';
      startTimer();

      try {
        const res = await fetch('/api/pipeline', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url,
            layout,
            captionTheme,
            aspectRatio,
            speed,
            maxClips,
            topicPrompt,
            normalizeAudio,
            showProgressBar,
          })
        });
        const data = await res.json();
        if (data.runId) {
          activeRunId = data.runId;
          showToast('Pipeline initiated! Run ID: ' + activeRunId.slice(0, 8));
          startPolling(activeRunId);
          loadPastRuns();
        } else {
          showToast(data.error || 'Failed to start pipeline', true);
          btn.disabled = false;
          btn.innerHTML = '<span>🚀</span><span>Generate Viral Vertical Reels</span>';
          stopTimer();
        }
      } catch (err) {
        showToast('Error: ' + err, true);
        btn.disabled = false;
        btn.innerHTML = '<span>🚀</span><span>Generate Viral Vertical Reels</span>';
        stopTimer();
      }
    }

    function resetPlayer() {
      const player = document.getElementById('player');
      const placeholder = document.getElementById('playerPlaceholder');
      const src = document.getElementById('playerSrc');
      const actions = document.getElementById('reelActions');
      player.pause();
      src.src = '';
      player.style.display = 'none';
      placeholder.style.display = 'flex';
      actions.style.display = 'none';
    }

    function startTimer() {
      secondsElapsed = 0;
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = setInterval(() => {
        secondsElapsed++;
        const mins = String(Math.floor(secondsElapsed / 60)).padStart(2, '0');
        const secs = String(secondsElapsed % 60).padStart(2, '0');
        document.getElementById('pipelineTimer').innerText = \`\${mins}:\${secs}\`;
      }, 1000);
    }

    function stopTimer() {
      if (timerInterval) clearInterval(timerInterval);
    }

    async function pollOnce(runId) {
      try {
        const res = await fetch('/api/status/' + encodeURIComponent(runId));
        if (!res.ok) return false;
        const data = await res.json();
        updateUI(data);
        if (data.status === 'completed' || data.status === 'failed') {
          clearInterval(pollInterval);
          stopTimer();
          const btn = document.getElementById('startBtn');
          btn.disabled = false;
          btn.innerHTML = '<span>🚀</span><span>Generate Viral Vertical Reels</span>';
          loadPastRuns();
          if (data.status === 'completed') {
            showToast('🎉 All clips generated and ready to download!');
          } else {
            showToast('Pipeline paused on an error. Click Retry to resume.', true);
          }
          return true;
        }
        return false;
      } catch (e) {
        console.error(e);
        return false;
      }
    }

    function startPolling(runId) {
      if (pollInterval) clearInterval(pollInterval);
      pollOnce(runId);
      pollInterval = setInterval(() => pollOnce(runId), 1500);
    }

    function renderTimeline(data) {
      const card = document.getElementById('timelineCard');
      const track = document.getElementById('timelineTrack');
      const durLabel = document.getElementById('timelineDurationLabel');
      const totalDur = data.duration || (data.clips && data.clips.length ? Math.max(...data.clips.map(c => c.endTime || 0), 60) : 0);

      if (!totalDur || (!data.heatmap?.length && !data.clips?.length)) {
        card.style.display = 'none';
        return;
      }

      card.style.display = 'block';
      const mins = String(Math.floor(totalDur / 60)).padStart(2, '0');
      const secs = String(Math.floor(totalDur % 60)).padStart(2, '0');
      durLabel.innerText = mins + ':' + secs + ' source';

      let htmlParts = '';
      if (data.heatmap && data.heatmap.length) {
        const step = Math.max(1, Math.floor(data.heatmap.length / 60));
        for (let i = 0; i < data.heatmap.length; i += step) {
          const val = Math.max(0.12, Math.min(1, data.heatmap[i].value || 0.2));
          htmlParts += \`<div class="heat-bar" style="height: \${Math.round(val * 100)}%;"></div>\`;
        }
      } else {
        for (let i = 0; i < 40; i++) {
          htmlParts += '<div class="heat-bar" style="height: 22%;"></div>';
        }
      }

      if (data.clips && data.clips.length) {
        data.clips.forEach((c, idx) => {
          const leftPct = Math.max(0, Math.min(98, (c.startTime / totalDur) * 100));
          const widthPct = Math.max(2, Math.min(100 - leftPct, ((c.endTime - c.startTime) / totalDur) * 100));
          const safeTitle = escapeHtml(c.title);
          const safeUrl = escapeHtml(c.videoUrl || '');
          htmlParts += \`<div class="clip-marker" style="left: \${leftPct.toFixed(1)}%; width: \${widthPct.toFixed(1)}%;" title="Clip #\${idx + 1}: \${safeTitle}" data-marker-url="\${safeUrl}" data-marker-title="\${safeTitle}"></div>\`;
        });
      }

      track.innerHTML = htmlParts;
    }

    document.getElementById('timelineTrack').addEventListener('click', (e) => {
      const m = e.target.closest('[data-marker-url]');
      if (!m) return;
      const url = m.getAttribute('data-marker-url');
      const title = m.getAttribute('data-marker-title');
      if (url) playVideo(url, title);
    });

    function retryActiveRun() {
      if (activeRunId) resumeRun(activeRunId);
    }

    function updateUI(data) {
      const stages = ['DOWNLOAD', 'TRANSCRIBE', 'IDENTIFY_CLIPS', 'EXTRACT_CLIPS', 'REMOVE_SILENCE', 'GENERATE_CAPTIONS', 'COMPOSE_REEL'];
      const stageMessages = {
        DOWNLOAD: '📥 Downloading video stream & metadata from YouTube...',
        TRANSCRIBE: '📝 Extracting multi-language audio & captions...',
        IDENTIFY_CLIPS: '🧠 Analyzing viral hooks & audience replay peaks...',
        EXTRACT_CLIPS: '✂️ Cutting high-retention clip segments...',
        REMOVE_SILENCE: '🔇 Trimming silent pauses for snappy pacing...',
        GENERATE_CAPTIONS: '💬 Generating kinetic word-level captions...',
        COMPOSE_REEL: '📱 Rendering broadcast-normalized MP4 reels...',
      };
      const currentIndex = stages.indexOf(data.currentStage);

      stages.forEach((stg, i) => {
        const el = document.getElementById('stg-' + stg);
        if (!el) return;
        el.className = 'stage-pill';
        if (i < currentIndex || data.status === 'completed') el.classList.add('completed');
        else if (i === currentIndex && data.status === 'running') el.classList.add('active');
        else if (i === currentIndex && data.status === 'failed') el.classList.add('failed');
      });

      // Update Progress Bar & Friendly Status Banner
      const pctFill = document.getElementById('progressBarFill');
      const pctText = document.getElementById('progressPct');
      const banner = document.getElementById('statusBanner');
      const bannerText = document.getElementById('statusBannerText');
      const retryBtn = document.getElementById('retryActiveBtn');

      let pct = 0;
      if (data.status === 'completed') {
        pct = 100;
      } else if (currentIndex >= 0) {
        pct = Math.round(((currentIndex + 0.5) / stages.length) * 100);
      }
      if (pctFill) pctFill.style.width = pct + '%';
      if (pctText) pctText.innerText = pct + '%';

      if (banner && bannerText) {
        banner.className = 'status-banner';
        if (data.status === 'completed') {
          banner.classList.add('completed');
          const readyCount = (data.clips || []).filter(c => c.videoUrl).length;
          bannerText.innerText = \`🎉 Complete! \${readyCount} clip\${readyCount === 1 ? '' : 's'} ready to watch & download.\`;
          if (retryBtn) retryBtn.style.display = 'none';
        } else if (data.status === 'failed') {
          banner.classList.add('failed');
          bannerText.innerText = '⚠️ Pipeline paused: ' + (data.stageError || 'Could not complete step.');
          if (retryBtn) retryBtn.style.display = 'inline-flex';
        } else {
          bannerText.innerText = stageMessages[data.currentStage] || '⚡ Processing your video...';
          if (retryBtn) retryBtn.style.display = 'none';
        }
      }

      const exportBar = document.getElementById('exportBar');
      const srtBtn = document.getElementById('downloadSrtBtn');
      const zipBtn = document.getElementById('downloadZipBtn');
      const hasAnyReady = Boolean(data.clips && data.clips.some(c => c.videoUrl));
      if (hasAnyReady || data.hasSrt) {
        exportBar.style.display = 'flex';
        srtBtn.style.display = data.hasSrt ? 'inline-flex' : 'none';
        srtBtn.href = '/api/srt/' + encodeURIComponent(data.id);
        zipBtn.style.display = hasAnyReady ? 'inline-flex' : 'none';
        zipBtn.href = '/api/export/' + encodeURIComponent(data.id);
      } else {
        exportBar.style.display = 'none';
      }

      renderTimeline(data);

      const container = document.getElementById('clipsContainer');
      currentClipsCache = data.clips || [];

      if (data.clips && data.clips.length) {
        container.innerHTML = data.clips.map((c, idx) => {
          const dur = Math.round(c.duration || (c.endTime - c.startTime));
          const startM = Math.floor(c.startTime / 60);
          const startS = Math.floor(c.startTime % 60);
          const endM = Math.floor(c.endTime / 60);
          const endS = Math.floor(c.endTime % 60);
          const timeFormatted = \`\${String(startM).padStart(2,'0')}:\${String(startS).padStart(2,'0')} - \${String(endM).padStart(2,'0')}:\${String(endS).padStart(2,'0')}\`;
          const safeId = escapeHtml(c.id);
          const safeTitle = escapeHtml(c.title);
          const safeHook = escapeHtml(c.hookLine || c.title);
          const safeVideoUrl = escapeHtml(c.videoUrl || '');
          const safeDownloadUrl = escapeHtml(c.downloadUrl || (c.videoUrl ? c.videoUrl + '?download=1' : ''));
          const vb = c.viralityBreakdown;
          const breakdownHtml = vb
            ? \`<div class="breakdown-row">
                 <span class="breakdown-pill">Hook \${escapeHtml(vb.hook)}</span>
                 <span class="breakdown-pill">Flow \${escapeHtml(vb.flow)}</span>
                 <span class="breakdown-pill">Payoff \${escapeHtml(vb.payoff)}</span>
                 \${vb.retentionBoost > 0 ? \`<span class="breakdown-pill" style="color: #fbbf24; border-color: rgba(245,158,11,0.35);">🔥 Replay +\${escapeHtml(vb.retentionBoost)}</span>\` : ''}
               </div>\`
            : '';

          let actionsHtml = '';
          if (c.videoUrl) {
            actionsHtml = \`
              <button class="btn-action play" data-clip-action="play" data-url="\${safeVideoUrl}" data-dl="\${safeDownloadUrl}" data-title="\${safeTitle}">▶ Preview</button>
              <a class="btn-action dl" href="\${safeDownloadUrl}" download style="text-decoration: none;">⬇ Download</a>
              <button class="btn-action" style="background: rgba(255,255,255,0.06); color: var(--text);" data-clip-action="trim" data-clip-id="\${safeId}">✂️ Trim</button>
              <button class="btn-action" style="background: rgba(99,102,241,0.14); color: #c7d2fe;" data-clip-action="kit" data-clip-id="\${safeId}">📝 Tags</button>
            \`;
          } else if (data.status === 'running' && (c.renderStatus === 'in_progress' || idx < 3)) {
            actionsHtml = '<div style="font-size: 0.78rem; color: #a5b4fc; width: 100%; text-align: center; padding: 0.45rem 0; font-weight: 600;">⏳ Rendering Reel...</div>';
          } else {
            actionsHtml = \`
              <button class="btn-action play" data-clip-action="render-one" data-clip-id="\${safeId}">⚡ Render &amp; Download</button>
              <button class="btn-action" style="background: rgba(255,255,255,0.06); color: var(--text);" data-clip-action="trim" data-clip-id="\${safeId}">✂️ Trim</button>
            \`;
          }

          return \`
            <div class="clip-card">
              <div class="clip-header">
                <span class="viral-badge">🔥 Virality \${escapeHtml(c.viralScore || 9)}/10</span>
                <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 700;">⏱️ \${dur}s</span>
              </div>
              <div class="clip-title">\${safeTitle}</div>
              <div class="clip-hook">"\${safeHook}"</div>
              \${breakdownHtml}
              <div class="clip-meta">
                <span>\${timeFormatted}</span>
                <span style="color: #a5b4fc; font-weight: 600;">Clip #\${idx + 1}</span>
              </div>
              <div class="clip-actions" style="flex-wrap: wrap;">
                \${actionsHtml}
              </div>
            </div>
          \`;
        }).join('');

        // Auto-load first ready clip if player is currently hidden
        const firstReady = data.clips.find(c => c.videoUrl);
        const player = document.getElementById('player');
        if (firstReady && player.style.display === 'none') {
          playVideo(firstReady.videoUrl, firstReady.title, firstReady.downloadUrl);
        }
      } else {
        container.innerHTML =
          '<div style="color: var(--text-muted); font-size: 0.9rem; grid-column: 1/-1; text-align: center; padding: 2rem 0;">' +
          (data.status === 'running' ? '⏳ Discovering viral moments...' : 'No clips generated for this run.') +
          '</div>';
      }
    }

    document.getElementById('clipsContainer').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clip-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-clip-action');
      const url = btn.getAttribute('data-url');
      const dl = btn.getAttribute('data-dl');
      const title = btn.getAttribute('data-title');
      const clipId = btn.getAttribute('data-clip-id');
      if (action === 'play' && url) {
        playVideo(url, title, dl);
      } else if (action === 'copy' && url) {
        copyLink(location.origin + url);
      } else if (action === 'trim' && clipId) {
        openTrimModal(clipId);
      } else if (action === 'kit' && clipId) {
        copyPublishKit(clipId);
      } else if (action === 'render-one' && clipId) {
        renderSingleClip(clipId, btn);
      }
    });

    async function renderSingleClip(clipId, btn) {
      if (!activeRunId) return showToast('No active run selected', true);
      const clip = currentClipsCache.find(c => c.id === clipId);
      if (!clip) return;

      btn.disabled = true;
      btn.innerText = '⏳ Rendering MP4...';
      showToast('Rendering "' + (clip.title || 'clip') + '"...');

      try {
        const res = await fetch('/api/clips/' + encodeURIComponent(activeRunId) + '/' + encodeURIComponent(clipId) + '/rerender', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            layout: document.getElementById('layout').value,
            captionTheme: document.getElementById('captionTheme').value,
            aspectRatio: document.getElementById('aspectRatio').value,
            speed: parseFloat(document.getElementById('speed').value),
            normalizeAudio: document.getElementById('normalizeAudio').checked,
            showProgressBar: document.getElementById('showProgressBar').checked,
          })
        });
        const data = await res.json();
        if (data.success) {
          showToast('🎉 Clip rendered and ready to download!');
          await pollOnce(activeRunId);
          if (data.videoUrl) playVideo(data.videoUrl + '?t=' + Date.now(), clip.title);
        } else {
          showToast(data.error || 'Could not render clip', true);
          btn.disabled = false;
          btn.innerText = '⚡ Render & Download';
        }
      } catch (err) {
        showToast('Render error: ' + err, true);
        btn.disabled = false;
        btn.innerText = '⚡ Render & Download';
      }
    }

    function copyPublishKit(clipId) {
      const clip = currentClipsCache.find(c => c.id === clipId);
      if (!clip) return;
      const kit = clip.publishKit || {
        title: clip.title,
        description: clip.hookLine || clip.reasoning || '',
        hashtags: clip.tags || ['#shorts', '#viral']
      };
      const payload = kit.title + '\\n\\n' + kit.description + '\\n\\n' + (kit.hashtags || []).join(' ');
      navigator.clipboard.writeText(payload);
      showToast('Copied viral Title, Description & Hashtags!');
    }

    function openTrimModal(clipId) {
      const clip = currentClipsCache.find(c => c.id === clipId);
      if (!clip) return;
      document.getElementById('trimClipId').value = clip.id;
      document.getElementById('trimTitle').value = clip.title || '';
      document.getElementById('trimHook').value = clip.hookLine || '';
      document.getElementById('trimStart').value = clip.startTime;
      document.getElementById('trimEnd').value = clip.endTime;
      document.getElementById('trimModal').style.display = 'flex';
    }

    function closeTrimModal() {
      document.getElementById('trimModal').style.display = 'none';
    }

    async function submitTrimRerender() {
      if (!activeRunId) return showToast('No active run selected', true);
      const clipId = document.getElementById('trimClipId').value;
      const title = document.getElementById('trimTitle').value.trim();
      const hookLine = document.getElementById('trimHook').value.trim();
      const startTime = parseFloat(document.getElementById('trimStart').value);
      const endTime = parseFloat(document.getElementById('trimEnd').value);

      if (isNaN(startTime) || isNaN(endTime) || endTime <= startTime) {
        return showToast('End time must be greater than start time', true);
      }

      const btn = document.getElementById('rerenderBtn');
      btn.disabled = true;
      btn.innerText = '⏳ Rendering...';

      try {
        const res = await fetch('/api/clips/' + encodeURIComponent(activeRunId) + '/' + encodeURIComponent(clipId) + '/rerender', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            hookLine,
            startTime,
            endTime,
            layout: document.getElementById('layout').value,
            captionTheme: document.getElementById('captionTheme').value,
            aspectRatio: document.getElementById('aspectRatio').value,
            speed: parseFloat(document.getElementById('speed').value),
            normalizeAudio: document.getElementById('normalizeAudio').checked,
            showProgressBar: document.getElementById('showProgressBar').checked,
          })
        });
        const data = await res.json();
        if (data.success) {
          showToast('Clip re-rendered with new trim & style!');
          closeTrimModal();
          await pollOnce(activeRunId);
          if (data.videoUrl) playVideo(data.videoUrl + '?t=' + Date.now(), title);
        } else {
          showToast(data.error || 'Re-render failed', true);
        }
      } catch (err) {
        showToast('Re-render error: ' + err, true);
      } finally {
        btn.disabled = false;
        btn.innerText = '⚡ Re-Render Clip';
      }
    }

    function playVideo(url, title, downloadUrl) {
      const player = document.getElementById('player');
      const placeholder = document.getElementById('playerPlaceholder');
      const src = document.getElementById('playerSrc');
      const actions = document.getElementById('reelActions');
      const download = document.getElementById('downloadBtn');
      const titleEl = document.getElementById('nowPlayingTitle');

      src.src = url;
      player.style.display = 'block';
      placeholder.style.display = 'none';
      actions.style.display = 'block';
      download.href = downloadUrl || (url + (url.includes('?') ? '&download=1' : '?download=1'));
      titleEl.innerText = title || 'Vertical Reel Preview';

      player.load();
      player.play().catch(() => {});
    }

    function loadRun(runId) {
      activeRunId = runId;
      resetPlayer();
      startPolling(runId);
      showToast('Loaded run ' + runId.slice(0, 8));
    }

    function copyLink(url) {
      navigator.clipboard.writeText(url);
      showToast('Video link copied to clipboard!');
    }

    function showToast(msg, isError) {
      const t = document.getElementById('toast');
      const icon = document.getElementById('toastIcon');
      const text = document.getElementById('toastMsg');
      icon.innerText = isError ? '⚠️' : '✅';
      text.innerText = msg;
      t.style.display = 'flex';
      setTimeout(() => { t.style.display = 'none'; }, 3500);
    }

    function openSettingsModal() {
      checkHealth();
      document.getElementById('settingsModal').style.display = 'flex';
    }

    function closeSettingsModal() {
      document.getElementById('settingsModal').style.display = 'none';
    }

    async function saveSettings() {
      const key = document.getElementById('apiKeyInput').value.trim();
      try {
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ geminiApiKey: key })
        });
        const data = await res.json();
        if (data.success) {
          showToast(key ? 'Gemini API Key saved!' : 'Switched to Smart Heuristic Engine!');
          closeSettingsModal();
          checkHealth();
        } else {
          showToast(data.error || 'Failed to save', true);
        }
      } catch (err) {
        showToast('Error saving: ' + err, true);
      }
    }

    // Init
    handleUrlChange();
    checkHealth();
    loadPastRuns(true);
  </script>
</body>
</html>`;

  const listenPort = parseInt(process.env.PORT || String(port), 10);
  const server = Bun.serve({
    port: listenPort,
    hostname: "0.0.0.0",
    async fetch(req) {
      const url = new URL(req.url);

      // 1. Static HTML Frontend
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      // 2. Health Check
      if (url.pathname === "/api/health" && req.method === "GET") {
        const ffmpegBin = await getFfmpegBin();
        const pythonBin = await getPythonBin();
        const ytCmd = await getYtDlpCommand();
        return Response.json({
          status: "healthy",
          gemini: Boolean(config.geminiApiKey && config.geminiApiKey.length > 5),
          ffmpeg: ffmpegBin,
          python: pythonBin,
          ytDlp: ytCmd.join(" "),
          port: listenPort,
        });
      }

      // 3. Config Get & Update
      if (url.pathname === "/api/config" && req.method === "GET") {
        return Response.json({
          hasApiKey: Boolean(config.geminiApiKey),
          geminiModel: config.geminiModel,
          layout: config.layout,
          captionTheme: config.captionTheme,
          clipSpeed: config.clipSpeed,
        });
      }

      if (url.pathname === "/api/config" && req.method === "POST") {
        try {
          const body = (await req.json()) as Partial<Config>;
          if (body.geminiApiKey !== undefined) {
            const cleanKey = String(body.geminiApiKey).trim();
            process.env.GEMINI_API_KEY = cleanKey;
            config = loadConfig({ geminiApiKey: cleanKey });
            try {
              const envPath = join(process.cwd(), ".env");
              let envText = (await Bun.file(envPath).exists())
                ? await Bun.file(envPath).text()
                : "";
              if (/^GEMINI_API_KEY=.*$/m.test(envText)) {
                envText = envText.replace(/^GEMINI_API_KEY=.*$/m, `GEMINI_API_KEY=${cleanKey}`);
              } else {
                envText += `\nGEMINI_API_KEY=${cleanKey}\n`;
              }
              await Bun.write(envPath, envText);
            } catch {
              // ignore disk persistence error
            }
          }
          return Response.json({ success: true, gemini: Boolean(config.geminiApiKey) });
        } catch (err) {
          return Response.json({ error: String(err) }, { status: 400 });
        }
      }

      // 4. List Past Pipeline Runs
      if (url.pathname === "/api/runs" && req.method === "GET") {
        const runs = checkpoint.getAllRuns();
        return Response.json(runs);
      }

      // 5. Delete Run
      if (url.pathname.startsWith("/api/runs/") && req.method === "DELETE") {
        const runId = url.pathname.replace("/api/runs/", "");
        try {
          cleanRunArtifacts(config.paths.data, runId, false);
          checkpoint.deleteRun(runId);
          return Response.json({ success: true, deleted: runId });
        } catch (err) {
          return Response.json({ error: String(err) }, { status: 500 });
        }
      }

      // 6. Detailed Status of a Run
      if (url.pathname.startsWith("/api/status/")) {
        const runId = url.pathname.replace("/api/status/", "");
        const run = checkpoint.getRunInfo(runId);
        if (!run) return Response.json({ error: "Run not found" }, { status: 404 });

        // Retrieve clips and attach video streaming links & progress state
        const clipsPath = join(config.paths.data, "runs", runId, "clips.json");
        const clipProgressList = checkpoint.getAllClipProgress(runId);
        const progressMap = new Map(clipProgressList.map((cp) => [cp.id, cp]));
        let clips: any[] = [];
        if (await fileExists(clipsPath)) {
          try {
            clips = await Bun.file(clipsPath).json();
            const outputDir = join(config.paths.output, run.videoId);
            const reelFiles = listFiles(outputDir, ".mp4");
            for (let idx = 0; idx < clips.length; idx++) {
              const c = clips[idx];
              const cp = progressMap.get(c.id);
              c.renderStatus = cp?.status || "pending";
              const matchingReel = reelFiles.find((f: string) => f.includes(c.id));
              if (matchingReel) {
                const slug = (c.title || `clip-${idx + 1}`)
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "")
                  .slice(0, 48);
                const cleanFileName = `clip-${idx + 1}-${slug || c.id.slice(0, 6)}.mp4`;
                c.videoUrl = `/api/video/${run.videoId}/${c.id}_reel.mp4`;
                c.downloadUrl = `/api/video/${run.videoId}/${c.id}_reel.mp4?download=1&name=${encodeURIComponent(cleanFileName)}`;
                c.renderStatus = "completed";
              }
            }
          } catch {
            // ignore
          }
        }

        const stages = checkpoint.getAllStageResults(runId);
        const failedStage = stages.find((s) => s.status === "failed");
        const dlStage = stages.find((s) => s.stage === PipelineStage.DOWNLOAD);
        const dlMeta = dlStage?.data as VideoMetadata | undefined;
        const srtPath = join(config.paths.data, "runs", runId, "transcripts", "transcript.srt");
        const hasSrt = await fileExists(srtPath);

        return Response.json({
          ...run,
          duration: dlMeta?.duration || 0,
          heatmap: dlMeta?.heatmap || [],
          hasSrt,
          stageError: failedStage?.error || null,
          stages,
          clips,
        });
      }

      // 6b. Download SRT Subtitles for Run
      if (url.pathname.startsWith("/api/srt/") && req.method === "GET") {
        const runId = decodeURIComponent(url.pathname.replace("/api/srt/", ""));
        const run = checkpoint.getRunInfo(runId);
        if (!run) return Response.json({ error: "Run not found" }, { status: 404 });

        const srtPath = join(config.paths.data, "runs", runId, "transcripts", "transcript.srt");
        if (!(await fileExists(srtPath))) {
          return Response.json({ error: "Transcript SRT not found for this run" }, { status: 404 });
        }

        const safeId = run.videoId.replace(/[^a-zA-Z0-9_-]/g, "_");
        return new Response(Bun.file(srtPath), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeId}_transcript.srt"`,
          },
        });
      }

      // 6c. Export All Generated Reels + Metadata as ZIP Bundle
      if (url.pathname.startsWith("/api/export/") && req.method === "GET") {
        const runId = decodeURIComponent(url.pathname.replace("/api/export/", ""));
        const run = checkpoint.getRunInfo(runId);
        if (!run) return Response.json({ error: "Run not found" }, { status: 404 });

        const entries: Array<{ name: string; data: Uint8Array }> = [];
        const outputDir = join(config.paths.output, run.videoId);
        const reelFiles = listFiles(outputDir, ".mp4");
        for (const f of reelFiles) {
          const bytes = await Bun.file(f).bytes();
          entries.push({ name: `reels/${basename(f)}`, data: bytes });
        }

        const clipsPath = join(config.paths.data, "runs", runId, "clips.json");
        if (await fileExists(clipsPath)) {
          entries.push({ name: "clips.json", data: await Bun.file(clipsPath).bytes() });
        }

        const srtPath = join(config.paths.data, "runs", runId, "transcripts", "transcript.srt");
        if (await fileExists(srtPath)) {
          entries.push({ name: "transcript.srt", data: await Bun.file(srtPath).bytes() });
        }

        if (entries.length === 0) {
          return Response.json({ error: "No artifacts available to export yet" }, { status: 404 });
        }

        const zipBytes = buildZipArchive(entries);
        const safeId = run.videoId.replace(/[^a-zA-Z0-9_-]/g, "_");
        return new Response(Buffer.from(zipBytes), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Length": String(zipBytes.length),
            "Content-Disposition": `attachment; filename="clipforge_${safeId}.zip"`,
          },
        });
      }

      // 6d. Trim & Re-Render Individual Clip
      if (
        url.pathname.startsWith("/api/clips/") &&
        url.pathname.endsWith("/rerender") &&
        req.method === "POST"
      ) {
        try {
          const stripped = url.pathname.replace("/api/clips/", "").replace("/rerender", "");
          const parts = stripped.split("/");
          if (parts.length !== 2) {
            return Response.json({ error: "Invalid clip endpoint path" }, { status: 400 });
          }
          const runId = decodeURIComponent(parts[0]);
          const clipId = decodeURIComponent(parts[1]);
          const run = checkpoint.getRunInfo(runId);
          if (!run) return Response.json({ error: "Run not found" }, { status: 404 });

          const body = (await req.json()) as {
            startTime?: number;
            endTime?: number;
            title?: string;
            hookLine?: string;
            layout?: string;
            captionTheme?: string;
            aspectRatio?: string;
            speed?: number;
            normalizeAudio?: boolean;
            showProgressBar?: boolean;
          };

          const rerenderConfig = loadConfig({
            geminiApiKey: config.geminiApiKey || Bun.env.GEMINI_API_KEY || "",
            layout: (body.layout as any) || config.layout || "blur-background",
            captionTheme: (body.captionTheme as any) || config.captionTheme || "hormozi",
            aspectRatio: (body.aspectRatio as any) || config.aspectRatio || "9:16",
            clipSpeed: body.speed ?? config.clipSpeed ?? 1.2,
            normalizeAudio: body.normalizeAudio ?? true,
            showProgressBar: body.showProgressBar ?? true,
          });

          const orch = new PipelineOrchestrator(rerenderConfig, checkpoint);
          await orch.rerenderClip(runId, clipId, {
            startTime: body.startTime,
            endTime: body.endTime,
            title: body.title,
            hookLine: body.hookLine,
          });

          return Response.json({
            success: true,
            videoUrl: `/api/video/${run.videoId}/${clipId}_reel.mp4`,
          });
        } catch (err) {
          return Response.json({ error: String(err) }, { status: 500 });
        }
      }

      // 7. Stream or Download Video (Explicit HTTP 206 Byte-Range + Path Safety)
      if (url.pathname.startsWith("/api/video/")) {
        const rawParts = url.pathname.replace("/api/video/", "").split("/");
        if (rawParts.length !== 2) {
          return new Response("Invalid video path", { status: 400 });
        }
        const videoId = decodeURIComponent(rawParts[0] || "");
        const filename = decodeURIComponent(rawParts[1] || "");
        if (
          !videoId ||
          !filename ||
          videoId.includes("..") ||
          filename.includes("..") ||
          videoId.includes("/") ||
          filename.includes("/") ||
          videoId.includes("\\") ||
          filename.includes("\\")
        ) {
          return new Response("Forbidden", { status: 403 });
        }

        const outputRoot = resolve(config.paths.output);
        const filePath = resolve(outputRoot, videoId, filename);
        if (!filePath.startsWith(outputRoot + sep)) {
          return new Response("Forbidden", { status: 403 });
        }

        if (await fileExists(filePath)) {
          const file = Bun.file(filePath);
          const totalSize = file.size;
          const isDownload = url.searchParams.get("download") === "1";
          const requestedName = url.searchParams.get("name");
          const safeName = (requestedName || filename).replace(/[^a-zA-Z0-9._-]/g, "_");
          const baseHeaders: Record<string, string> = {
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600",
            "Content-Disposition": isDownload ? `attachment; filename="${safeName}"` : "inline",
          };

          const rangeHeader = req.headers.get("range");
          if (rangeHeader && !isDownload && totalSize > 0) {
            const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
            if (match) {
              const start = match[1] ? parseInt(match[1], 10) : 0;
              const end = match[2]
                ? Math.min(parseInt(match[2], 10), totalSize - 1)
                : totalSize - 1;
              if (start >= totalSize || end < start || Number.isNaN(start) || Number.isNaN(end)) {
                return new Response(null, {
                  status: 416,
                  headers: { "Content-Range": `bytes */${totalSize}` },
                });
              }
              const chunk = file.slice(start, end + 1);
              return new Response(chunk, {
                status: 206,
                headers: {
                  ...baseHeaders,
                  "Content-Range": `bytes ${start}-${end}/${totalSize}`,
                  "Content-Length": String(end - start + 1),
                },
              });
            }
          }

          return new Response(file, {
            status: 200,
            headers: {
              ...baseHeaders,
              "Content-Length": String(totalSize),
            },
          });
        }
        return new Response("Not found", { status: 404 });
      }

      // 8. Trigger Pipeline Run (Immediate UUID Return)
      if (url.pathname === "/api/pipeline" && req.method === "POST") {
        try {
          const body = (await req.json()) as {
            url: string;
            layout?: string;
            captionTheme?: string;
            aspectRatio?: string;
            maxClips?: number;
            speed?: number;
            topicPrompt?: string;
            normalizeAudio?: boolean;
            showProgressBar?: boolean;
            geminiApiKey?: string;
          };

          if (!body.url || typeof body.url !== "string") {
            return Response.json({ error: "A valid YouTube URL is required." }, { status: 400 });
          }

          try {
            const parsedUrl = new URL(body.url.trim());
            if (!["http:", "https:"].includes(parsedUrl.protocol)) {
              return Response.json(
                { error: "URL must use http or https protocol." },
                { status: 400 },
              );
            }
          } catch {
            return Response.json({ error: "Invalid URL format." }, { status: 400 });
          }

          if (body.geminiApiKey !== undefined && body.geminiApiKey.trim()) {
            process.env.GEMINI_API_KEY = body.geminiApiKey.trim();
            config = loadConfig({ geminiApiKey: body.geminiApiKey.trim() });
          }

          const geminiApiKey =
            body.geminiApiKey?.trim() || config.geminiApiKey || Bun.env.GEMINI_API_KEY || "";

          const activeConfig = loadConfig({
            geminiApiKey,
            layout: (body.layout as any) || "blur-background",
            captionTheme: (body.captionTheme as any) || "hormozi",
            aspectRatio: (body.aspectRatio as any) || "9:16",
            maxClips: body.maxClips ?? 3,
            clipSpeed: body.speed ?? 1.2,
            topicPrompt: body.topicPrompt?.trim() || "",
            normalizeAudio: body.normalizeAudio ?? true,
            showProgressBar: body.showProgressBar ?? true,
          });

          activeOrchestrator = new PipelineOrchestrator(activeConfig, checkpoint);

          // Extract Video ID and create database record IMMEDIATELY to avoid race conditions
          const cleanUrl = body.url.trim();
          const videoId = activeOrchestrator.extractVideoId(cleanUrl);
          const initialRun = checkpoint.createRun(cleanUrl, videoId, "");
          const runId = initialRun.id;

          // Run asynchronously in background with exact runId
          (async () => {
            try {
              await activeOrchestrator!.run(cleanUrl, undefined, runId);
              log.info(`Run completed: ${runId}`);
            } catch (err) {
              log.error(`Pipeline failure for run ${runId}: ${err}`);
            }
          })();

          return Response.json({ success: true, runId });
        } catch (err) {
          return Response.json({ error: String(err) }, { status: 500 });
        }
      }

      // 9. Resume Interrupted Run
      if (url.pathname.startsWith("/api/resume/") && req.method === "POST") {
        const runId = decodeURIComponent(url.pathname.replace("/api/resume/", ""));
        const run = checkpoint.getRunInfo(runId);
        if (!run) return Response.json({ error: "Run not found" }, { status: 404 });

        checkpoint.markRunRunning(runId);
        activeOrchestrator = new PipelineOrchestrator(config, checkpoint);

        (async () => {
          try {
            await activeOrchestrator!.resume(runId);
          } catch (err) {
            log.error(`Resume error: ${err}`);
          }
        })();

        return Response.json({ success: true, runId });
      }

      return new Response("Not found", { status: 404 });
    },
  });

  log.info(`🎬 Clips Studio running at http://localhost:${server.port}`);
  return server;
}
