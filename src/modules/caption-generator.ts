import { createLogger } from "../utils/logger";
import { getVideoDuration, runFfmpeg, runFfprobe } from "../utils/ffmpeg";
import { ensureDir } from "../utils/fs";
import { getPythonBin } from "../utils/exec";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { basename, dirname, resolve, join } from "path";
import { existsSync, rmSync } from "fs";
import { resolveOutputDimensions, type Config } from "../config";
import type { CaptionWord, CaptionGroup, CaptionOverlayProps } from "../remotion/types";
import type { TranscriptSegment } from "../pipeline/types";

const log = createLogger("captions");
const FPS = 30;
const WORDS_PER_GROUP = 5;
const WHISPER_CLI = "whisper-cli";
const MODELS_DIR = resolve(__dirname, "../../models");

let bundlePromise: Promise<string> | null = null;

interface WhisperWord {
  word: string;
  start: number;
  end: number;
}

export class CaptionGenerator {
  async warmup(): Promise<void> {
    await this.ensureBundle();
  }

  private async ensureBundle(): Promise<string> {
    if (!bundlePromise) {
      log.info("Bundling Remotion project...");
      bundlePromise = bundle({
        entryPoint: resolve(__dirname, "../remotion/index.tsx"),
        webpackOverride: (config) => config,
      });
      const location = await bundlePromise;
      log.info(`Remotion bundle ready: ${location}`);
    }
    return bundlePromise;
  }

  async generate(
    desilencedClipPath: string,
    outputPath: string,
    config: Config,
    hookTitle?: string,
    fallbackSegments?: TranscriptSegment[],
  ): Promise<string> {
    const serveUrl = await this.ensureBundle();
    const clipDuration = await getVideoDuration(desilencedClipPath);
    const speed = config.clipSpeed || 1.2;

    const workDir = dirname(outputPath);
    ensureDir(workDir);

    const whisperWords = await this.extractWordTimestamps(
      desilencedClipPath,
      config,
      workDir,
      clipDuration,
      basename(outputPath, ".webm"),
      fallbackSegments,
    );
    log.info(`Extracted ${whisperWords.length} words for captions`);

    const scaled = whisperWords.map((w) => ({
      text: w.word,
      start: w.start / speed,
      end: w.end / speed,
    }));

    const framed: CaptionWord[] = scaled.map((w) => ({
      text: w.text,
      startFrame: Math.round(w.start * FPS),
      endFrame: Math.round(w.end * FPS),
    }));

    const groups = this.groupWords(framed);
    const postSpeedDuration = clipDuration / speed;
    const durationInFrames = Math.ceil(postSpeedDuration * FPS);
    const { width, height } = resolveOutputDimensions(config);

    const inputProps: CaptionOverlayProps = {
      groups,
      width,
      height,
      fps: FPS,
      durationInFrames,
      theme: config.captionTheme || "hormozi",
      hookTitle: hookTitle || undefined,
      showProgressBar: config.showProgressBar ?? true,
    };

    log.info(`Rendering caption overlay (${groups.length} groups, ${durationInFrames} frames)...`);

    const composition = await selectComposition({
      serveUrl,
      id: "CaptionOverlay",
      inputProps,
    });

    let lastLoggedPct = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: "vp9",
      imageFormat: "png",
      pixelFormat: "yuva420p",
      outputLocation: outputPath,
      inputProps,
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 100);
        if (pct >= lastLoggedPct + 15) {
          lastLoggedPct = pct;
          log.info(`Caption render: ${pct}%`);
        }
      },
    });

    log.info(`Caption overlay rendered: ${outputPath}`);
    return outputPath;
  }

  private async extractWordTimestamps(
    videoPath: string,
    config: Config,
    workDir: string,
    duration: number,
    clipPrefix: string = "caption",
    fallbackSegments?: TranscriptSegment[],
  ): Promise<WhisperWord[]> {
    const probe = await runFfprobe(videoPath);
    if (!probe.audioCodec) {
      log.info("No audio track detected; skipping speech word extraction");
      return [];
    }

    const wavPath = join(workDir, `${clipPrefix}_audio.wav`);
    const jsonBase = join(workDir, `${clipPrefix}_words`);

    try {
      await runFfmpeg(["-i", videoPath, "-ar", "16000", "-ac", "1", "-f", "wav", "-y", wavPath]);

      // Engine 1: faster-whisper (Python) with automatic language detection
      try {
        const pythonBin = await getPythonBin();
        const script = `
import json, sys
sys.stdout.reconfigure(encoding='utf-8')
from faster_whisper import WhisperModel
model_name = sys.argv[1]
audio_path = sys.argv[2]
model = WhisperModel(model_name, device="cpu", compute_type="int8")
segments, _ = model.transcribe(audio_path, word_timestamps=True)
words = []
for s in segments:
    if s.words:
        for w in s.words:
            clean = w.word.strip()
            if clean:
                words.append({"word": clean, "start": round(w.start, 3), "end": round(w.end, 3)})
    else:
        for part in s.text.strip().split():
            words.append({"word": part, "start": round(s.start, 3), "end": round(s.end, 3)})
print(json.dumps(words))
`;
        const proc = Bun.spawn([pythonBin, "-c", script, config.whisperModel, wavPath], {
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        });
        const stdout = await new Response(proc.stdout).text();
        const exitCode = await proc.exited;

        if (exitCode === 0 && stdout.trim()) {
          const words = JSON.parse(stdout) as WhisperWord[];
          if (words.length > 0) return words;
        }
      } catch (err) {
        log.warn(`faster-whisper caption extraction failed: ${err}`);
      }

      // Engine 2: whisper-cli if available
      const modelPath = join(MODELS_DIR, `ggml-${config.whisperModel}.bin`);
      if (existsSync(modelPath)) {
        try {
          const proc = Bun.spawn(
            [
              WHISPER_CLI,
              "-m",
              modelPath,
              "-f",
              wavPath,
              "-l",
              "auto",
              "-oj",
              "--output-json-full",
              "-of",
              jsonBase,
              "-np",
            ],
            { stdout: "pipe", stderr: "pipe" },
          );
          const exitCode = await proc.exited;
          if (exitCode === 0) {
            const jsonPath = `${jsonBase}.json`;
            const json = await Bun.file(jsonPath).json();
            const words: WhisperWord[] = [];
            for (const segment of json.transcription || []) {
              for (const token of segment.tokens || []) {
                const text = token.text.trim();
                if (!text || text.startsWith("[")) continue;
                words.push({
                  word: text,
                  start: token.offsets.from / 1000,
                  end: token.offsets.to / 1000,
                });
              }
            }
            if (words.length > 0) return words;
          }
        } catch (err) {
          log.warn(`whisper-cli failed: ${err}`);
        }
      }

      // Fallback 1: Interpolate words from pipeline transcript segments if available
      if (fallbackSegments && fallbackSegments.length > 0) {
        log.info("Using aligned transcript segments for caption timing");
        const words: WhisperWord[] = [];
        for (const seg of fallbackSegments) {
          const parts = seg.text.trim().split(/\s+/).filter(Boolean);
          if (parts.length === 0) continue;
          const step = Math.max(0.12, (seg.end - seg.start) / parts.length);
          parts.forEach((word, i) => {
            words.push({
              word,
              start: Math.max(0, Math.round((seg.start + i * step) * 100) / 100),
              end: Math.min(duration, Math.round((seg.start + (i + 1) * step) * 100) / 100),
            });
          });
        }
        if (words.length > 0) return words;
      }

      // Fallback 2: Minimal viral cue if neither Whisper nor transcript is available
      log.warn("Falling back to speech estimation for captions");
      return [
        { word: "VIRAL", start: 0.2, end: 1.0 },
        { word: "MOMENT", start: 1.0, end: Math.min(2.0, duration) },
      ];
    } finally {
      if (existsSync(wavPath)) rmSync(wavPath, { force: true });
      const jsonPath = `${jsonBase}.json`;
      if (existsSync(jsonPath)) rmSync(jsonPath, { force: true });
    }
  }

  private groupWords(words: CaptionWord[]): CaptionGroup[] {
    const groups: CaptionGroup[] = [];

    for (let i = 0; i < words.length; i += WORDS_PER_GROUP) {
      const chunk = words.slice(i, i + WORDS_PER_GROUP);
      if (chunk.length === 0) continue;
      groups.push({
        words: chunk,
        startFrame: chunk[0].startFrame,
        endFrame: chunk[chunk.length - 1].endFrame,
      });
    }

    return groups;
  }
}
