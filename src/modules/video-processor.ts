import { createLogger } from "../utils/logger";
import {
  runFfmpeg,
  runFfprobe,
  detectSilence,
  secondsToFfmpegTimestamp,
  getVideoDuration,
} from "../utils/ffmpeg";
import { listFiles, randomItem, fileExists, ensureDir } from "../utils/fs";
import { resolveOutputDimensions, type Config } from "../config";
import type { ClipCandidate } from "../pipeline/types";
import { join, dirname } from "path";

const log = createLogger("video-processor");

export interface SpeechRange {
  start: number;
  end: number;
}

export class VideoProcessor {
  async extractClip(videoPath: string, clip: ClipCandidate, outputDir: string): Promise<string> {
    ensureDir(outputDir);
    const outputPath = join(outputDir, `${clip.id}_raw.mp4`);

    if (await fileExists(outputPath)) {
      log.info(`Clip already extracted: ${clip.title}`);
      return outputPath;
    }

    log.info(`Extracting clip: "${clip.title}" (${clip.startTime}s - ${clip.endTime}s)`);
    await runFfmpeg([
      "-i",
      videoPath,
      "-ss",
      secondsToFfmpegTimestamp(clip.startTime),
      "-to",
      secondsToFfmpegTimestamp(clip.endTime),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "18",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-y",
      outputPath,
    ]);

    return outputPath;
  }

  async removeSilence(
    clipPath: string,
    outputPath: string,
    config: Config,
  ): Promise<{ path: string; speechRanges: SpeechRange[] | null; toString(): string }> {
    ensureDir(dirname(outputPath));

    if (await fileExists(outputPath)) {
      log.info("Silence-removed clip already exists");
      return { path: outputPath, speechRanges: null, toString: () => outputPath };
    }

    log.info("Detecting silence...");
    const silenceRanges = await detectSilence(
      clipPath,
      config.silenceThresholdDb,
      config.silenceMinDuration,
    );

    if (silenceRanges.length === 0) {
      log.info("No significant silence detected, copying as-is");
      await Bun.write(outputPath, Bun.file(clipPath));
      return { path: outputPath, speechRanges: null, toString: () => outputPath };
    }

    const clipDuration = await getVideoDuration(clipPath);
    const speechRanges = this.invertRanges(silenceRanges, clipDuration, 0.05);

    if (speechRanges.length === 0) {
      log.warn("No speech ranges found, keeping original");
      await Bun.write(outputPath, Bun.file(clipPath));
      return { path: outputPath, speechRanges: null, toString: () => outputPath };
    }

    const totalSpeech = speechRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
    if (totalSpeech < 10) {
      log.warn(`Too short after silence removal (${totalSpeech.toFixed(1)}s), keeping original`);
      await Bun.write(outputPath, Bun.file(clipPath));
      return { path: outputPath, speechRanges: null, toString: () => outputPath };
    }

    log.info(
      `Removing ${silenceRanges.length} silence gaps (keeping ${totalSpeech.toFixed(1)}s of ${clipDuration.toFixed(1)}s)`,
    );

    // Use trim/atrim + concat to preserve A/V sync (select/aselect causes drift)
    const filterParts: string[] = [];
    const concatInputs: string[] = [];
    for (let i = 0; i < speechRanges.length; i++) {
      const r = speechRanges[i];
      filterParts.push(
        `[0:v]trim=${r.start.toFixed(3)}:${r.end.toFixed(3)},setpts=PTS-STARTPTS[v${i}];`,
      );
      filterParts.push(
        `[0:a]atrim=${r.start.toFixed(3)}:${r.end.toFixed(3)},asetpts=PTS-STARTPTS[a${i}];`,
      );
      concatInputs.push(`[v${i}][a${i}]`);
    }
    const filterComplex =
      filterParts.join("") +
      `${concatInputs.join("")}concat=n=${speechRanges.length}:v=1:a=1[outv][outa]`;

    await runFfmpeg([
      "-i",
      clipPath,
      "-filter_complex",
      filterComplex,
      "-map",
      "[outv]",
      "-map",
      "[outa]",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "18",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-y",
      outputPath,
    ]);

    return { path: outputPath, speechRanges, toString: () => outputPath };
  }

  async composeReel(
    clipPath: string,
    config: Config | null,
    outputPath: string | Config,
    captionOverlayPath?: string | null,
  ): Promise<string> {
    // Overload resolution: handle (clipPath, null, config, outputPath)
    let actualConfig: Config;
    let actualOutputPath: string;
    let actualCaptionOverlayPath: string | null | undefined = captionOverlayPath;

    if (config === null && typeof outputPath === "object") {
      actualConfig = outputPath as Config;
      actualOutputPath = captionOverlayPath as string;
      actualCaptionOverlayPath = null;
    } else {
      actualConfig = config!;
      actualOutputPath = outputPath as string;
    }

    ensureDir(dirname(actualOutputPath));

    if (await fileExists(actualOutputPath)) {
      log.info("Reel already composed");
      return actualOutputPath;
    }

    const layout = actualConfig.layout || "auto";
    const surferFiles = listFiles(
      actualConfig.paths?.subwaySurfers || "./assets/subway-surfers",
      ".mp4",
    );

    if (layout === "split-screen" || (layout === "auto" && surferFiles.length > 0)) {
      if (surferFiles.length > 0) {
        return this.composeSplitScreenReel(
          clipPath,
          actualConfig,
          actualOutputPath,
          surferFiles,
          actualCaptionOverlayPath,
        );
      }
    }

    if (layout === "podcast-split") {
      return this.composeSingleVideoReel(
        clipPath,
        actualConfig,
        actualOutputPath,
        "podcast",
        actualCaptionOverlayPath,
      );
    }

    if (layout === "center-crop") {
      return this.composeSingleVideoReel(
        clipPath,
        actualConfig,
        actualOutputPath,
        "crop",
        actualCaptionOverlayPath,
      );
    }

    // Default high-end viral format: Blur Background Studio Layout
    return this.composeSingleVideoReel(
      clipPath,
      actualConfig,
      actualOutputPath,
      "blur",
      actualCaptionOverlayPath,
    );
  }

  private buildAudioFilter(
    inputStream: string,
    speed: number,
    effectiveDuration: number,
    hasAudio: boolean,
    normalizeAudio: boolean,
  ): string {
    if (!hasAudio) {
      return `aevalsrc=0:d=${Math.max(1, effectiveDuration)}[afast]`;
    }
    const norm = normalizeAudio ? ",loudnorm=I=-16:TP=-1.5:LRA=11" : "";
    return `[${inputStream}:a]atempo=${speed}${norm}[afast]`;
  }

  private async composeSplitScreenReel(
    clipPath: string,
    config: Config,
    outputPath: string,
    surferFiles: string[],
    captionOverlayPath?: string | null,
  ): Promise<string> {
    const surferPath = randomItem(surferFiles);
    const surferDuration = await getVideoDuration(surferPath);
    const probe = await runFfprobe(clipPath);
    const clipDuration = probe.duration || (await getVideoDuration(clipPath));
    const hasAudio = Boolean(probe.audioCodec);

    const speed = config.clipSpeed || 1.2;
    const effectiveClipDuration = clipDuration / speed;
    const needsLoop = surferDuration < effectiveClipDuration;
    const maxOffset = Math.max(0, surferDuration - effectiveClipDuration);
    const surferOffset = Math.random() * maxOffset;

    const { width: w, height: h } = resolveOutputDimensions(config);
    const halfHeight = Math.floor(h / 2);
    const hasCaptions = Boolean(captionOverlayPath && (await fileExists(captionOverlayPath)));

    log.info(`Composing split-screen reel (${w}x${h}, ${speed}x speed)...`);

    const audioFilter = this.buildAudioFilter(
      "1",
      speed,
      effectiveClipDuration,
      hasAudio,
      config.normalizeAudio ?? true,
    );

    let filterComplex =
      `[0:v]fps=30,scale=${w}:${halfHeight}:force_original_aspect_ratio=increase,crop=${w}:${halfHeight}[top];` +
      `[1:v]fps=30,setpts=PTS/${speed},scale=${w}:${halfHeight}:force_original_aspect_ratio=increase,crop=${w}:${halfHeight}[bottom];` +
      `${audioFilter};` +
      `[top][bottom]vstack=inputs=2[bg]`;

    if (hasCaptions) {
      filterComplex +=
        `;[2:v]fps=30,scale=${w}:${h},format=yuva420p[captions];` +
        `[bg][captions]overlay=0:0:format=auto[out]`;
    } else {
      filterComplex += `;[bg]copy[out]`;
    }

    const inputs: string[] = [];
    if (needsLoop) {
      inputs.push("-stream_loop", "-1");
    } else {
      inputs.push("-ss", secondsToFfmpegTimestamp(surferOffset));
    }
    inputs.push("-i", surferPath, "-i", clipPath);

    if (hasCaptions) {
      inputs.push("-c:v", "libvpx-vp9", "-i", captionOverlayPath!);
    }

    await this.encodeReel(inputs, filterComplex, outputPath, true);
    log.info(`Split-screen reel composed: ${outputPath}`);
    return outputPath;
  }

  private async composeSingleVideoReel(
    clipPath: string,
    config: Config,
    outputPath: string,
    mode: "blur" | "crop" | "podcast",
    captionOverlayPath?: string | null,
  ): Promise<string> {
    const { width: w, height: h } = resolveOutputDimensions(config);
    const speed = config.clipSpeed || 1.2;
    const hasCaptions = Boolean(captionOverlayPath && (await fileExists(captionOverlayPath)));
    const probe = await runFfprobe(clipPath);
    const hasAudio = Boolean(probe.audioCodec);
    const effectiveDuration = (probe.duration || 10) / speed;

    const label =
      mode === "blur" ? "blur-background" : mode === "podcast" ? "podcast-split" : "center-crop";
    log.info(`Composing ${label} reel (${w}x${h}, ${speed}x speed)...`);

    const audioFilter = this.buildAudioFilter(
      "0",
      speed,
      effectiveDuration,
      hasAudio,
      config.normalizeAudio ?? true,
    );

    const halfH = Math.floor(h / 2);
    let videoGraph = "";
    if (mode === "blur") {
      videoGraph =
        `[0:v]fps=30,setpts=PTS/${speed},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=20:5[bg];` +
        `[0:v]fps=30,setpts=PTS/${speed},scale=${w}:-2:force_original_aspect_ratio=decrease[fg];` +
        `[bg][fg]overlay=(W-w)/2:(H-h)/2[base];`;
    } else if (mode === "podcast") {
      videoGraph =
        `[0:v]fps=30,setpts=PTS/${speed},crop=iw/2:ih:0:0,scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[leftcam];` +
        `[0:v]fps=30,setpts=PTS/${speed},crop=iw/2:ih:iw/2:0,scale=${w}:${halfH}:force_original_aspect_ratio=increase,crop=${w}:${halfH}[rightcam];` +
        `[leftcam][rightcam]vstack=inputs=2[base];`;
    } else {
      videoGraph = `[0:v]fps=30,setpts=PTS/${speed},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}[base];`;
    }

    let filterComplex = `${videoGraph}${audioFilter}`;

    if (hasCaptions) {
      filterComplex +=
        `;[1:v]fps=30,scale=${w}:${h},format=yuva420p[captions];` +
        `[base][captions]overlay=0:0:format=auto[out]`;
    } else {
      filterComplex += `;[base]copy[out]`;
    }

    const inputs = ["-i", clipPath];
    if (hasCaptions) {
      inputs.push("-c:v", "libvpx-vp9", "-i", captionOverlayPath!);
    }

    await this.encodeReel(inputs, filterComplex, outputPath, hasCaptions);
    log.info(`${label} reel composed: ${outputPath}`);
    return outputPath;
  }

  private async encodeReel(
    inputs: string[],
    filterComplex: string,
    outputPath: string,
    useShortest: boolean,
  ): Promise<void> {
    const args = [
      ...inputs,
      "-filter_complex",
      filterComplex,
      "-map",
      "[out]",
      "-map",
      "[afast]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-r",
      "30",
      "-movflags",
      "+faststart",
    ];
    if (useShortest) {
      args.push("-shortest");
    }
    args.push("-y", outputPath);
    await runFfmpeg(args);
  }

  private invertRanges(
    silenceRanges: Array<{ start: number; end: number }>,
    totalDuration: number,
    buffer: number,
  ): Array<{ start: number; end: number }> {
    const sorted = [...silenceRanges].sort((a, b) => a.start - b.start);
    const speech: Array<{ start: number; end: number }> = [];
    let cursor = 0;

    for (const silence of sorted) {
      const speechStart = cursor;
      const speechEnd = Math.max(cursor, silence.start - buffer);
      if (speechEnd - speechStart > 0.05) {
        speech.push({ start: Math.max(0, speechStart), end: speechEnd });
      }
      cursor = silence.end + buffer;
    }

    if (cursor < totalDuration) {
      speech.push({ start: cursor, end: totalDuration });
    }

    return speech;
  }
}
