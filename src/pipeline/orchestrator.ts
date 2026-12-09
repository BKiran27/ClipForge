import { createLogger } from "../utils/logger";
import { runDir, ensureDir } from "../utils/fs";
import { ensureGameplayAssets } from "../utils/assets";
import { CheckpointManager } from "./checkpoint";
import { PipelineStage, StageStatus } from "./types";
import type { Config } from "../config";
import type { VideoMetadata, Transcript, ClipCandidate, ClipArtifacts } from "./types";
import { Downloader } from "../modules/downloader";
import { Transcriber } from "../modules/transcriber";
import { ClipIdentifier } from "../modules/clip-identifier";
import { VideoProcessor } from "../modules/video-processor";
import { CaptionGenerator } from "../modules/caption-generator";
import { join } from "path";
import { existsSync, rmSync } from "fs";

const log = createLogger("orchestrator");

class Semaphore {
  private count: number;
  private queue: Array<() => void> = [];

  constructor(max: number) {
    this.count = max;
  }

  async acquire(): Promise<void> {
    if (this.count > 0) {
      this.count--;
      return;
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  release(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    } else {
      this.count++;
    }
  }
}

export class PipelineOrchestrator {
  private checkpoint: CheckpointManager;
  private config: Config;
  private downloader = new Downloader();
  private transcriber = new Transcriber();
  private clipIdentifier: ClipIdentifier;
  private videoProcessor = new VideoProcessor();
  private captionGenerator = new CaptionGenerator();

  constructor(config: Config, checkpoint: CheckpointManager) {
    this.config = config;
    this.checkpoint = checkpoint;
    this.clipIdentifier = new ClipIdentifier(config);
  }

  async run(videoUrl: string, _fromStage?: PipelineStage, existingRunId?: string): Promise<string> {
    const videoId = this.extractVideoId(videoUrl);
    const run = existingRunId
      ? (this.checkpoint.getRunInfo(existingRunId) ??
        this.checkpoint.createRun(videoUrl, videoId, ""))
      : this.checkpoint.createRun(videoUrl, videoId, "");
    const dir = runDir(this.config.paths.data, run.id);

    log.info(`Pipeline started: ${run.id}`);
    log.info(`Video: ${videoUrl}`);

    try {
      const metadata = await this.stageDownload(run.id, videoUrl, dir);
      const transcript = await this.stageTranscribe(run.id, metadata, dir);
      let clips = await this.stageIdentifyClips(run.id, transcript, metadata, dir);
      if (this.config.maxClips > 0) {
        clips = clips.slice(0, this.config.maxClips);
        log.info(`Limiting to ${clips.length} clips (maxClips=${this.config.maxClips})`);
      }
      await this.processClips(run.id, clips, metadata, dir, transcript);
      this.checkpoint.markRunComplete(run.id);
      log.info(`Pipeline completed: ${run.id}`);
    } catch (err) {
      log.error(`Pipeline failed: ${err}`);
      this.checkpoint.markRunFailed(run.id);
      throw err;
    }

    return run.id;
  }

  async resume(runId: string): Promise<void> {
    const run = this.checkpoint.getRunInfo(runId);
    if (!run) throw new Error(`Run not found: ${runId}`);

    log.info(`Resuming pipeline: ${runId}`);
    const dir = runDir(this.config.paths.data, runId);

    try {
      let metadata: VideoMetadata;
      const dlResult = this.checkpoint.getStageResult<VideoMetadata>(runId, PipelineStage.DOWNLOAD);
      if (dlResult?.status === StageStatus.COMPLETED) {
        metadata = dlResult.data;
        log.info("Skipping DOWNLOAD (completed)");
      } else {
        metadata = await this.stageDownload(runId, run.videoUrl, dir);
      }

      let transcript: Transcript;
      const txResult = this.checkpoint.getStageResult<Transcript>(runId, PipelineStage.TRANSCRIBE);
      if (txResult?.status === StageStatus.COMPLETED) {
        transcript = txResult.data;
        log.info("Skipping TRANSCRIBE (completed)");
      } else {
        transcript = await this.stageTranscribe(runId, metadata, dir);
      }

      let clips: ClipCandidate[];
      const idResult = this.checkpoint.getStageResult<ClipCandidate[]>(
        runId,
        PipelineStage.IDENTIFY_CLIPS,
      );
      if (idResult?.status === StageStatus.COMPLETED) {
        clips = idResult.data;
        log.info("Skipping IDENTIFY_CLIPS (completed)");
      } else {
        clips = await this.stageIdentifyClips(runId, transcript, metadata, dir);
      }

      const completedIds = new Set(this.checkpoint.getCompletedClipIds(runId));
      const remainingClips = clips.filter((c) => !completedIds.has(c.id));

      if (remainingClips.length === 0) {
        log.info("All clips already processed");
      } else {
        log.info(`Resuming ${remainingClips.length}/${clips.length} clips`);
        await this.processClips(runId, remainingClips, metadata, dir, transcript);
      }

      this.checkpoint.markRunComplete(runId);
      log.info(`Pipeline resumed and completed: ${runId}`);
    } catch (err) {
      log.error(`Resume failed: ${err}`);
      this.checkpoint.markRunFailed(runId);
      throw err;
    }
  }

  private async stageDownload(
    runId: string,
    videoUrl: string,
    dir: string,
  ): Promise<VideoMetadata> {
    this.checkpoint.startStage(runId, PipelineStage.DOWNLOAD);
    try {
      const downloadDir = join(dir, "downloads");
      const metadata = await this.downloader.download(
        videoUrl,
        downloadDir,
        this.config.ytCookiesBrowser,
      );
      if (metadata.title) {
        this.checkpoint.updateVideoTitle(runId, metadata.title);
      }
      this.checkpoint.completeStage(runId, PipelineStage.DOWNLOAD, [metadata.filePath], metadata);
      return metadata;
    } catch (err) {
      this.checkpoint.failStage(runId, PipelineStage.DOWNLOAD, String(err));
      throw err;
    }
  }

  private async stageTranscribe(
    runId: string,
    metadata: VideoMetadata,
    dir: string,
  ): Promise<Transcript> {
    this.checkpoint.startStage(runId, PipelineStage.TRANSCRIBE);
    try {
      const transcriptDir = join(dir, "transcripts");
      const transcript = await this.transcriber.transcribe(metadata, transcriptDir, this.config);
      this.checkpoint.completeStage(
        runId,
        PipelineStage.TRANSCRIBE,
        transcript.srtPath ? [transcript.srtPath] : [],
        transcript,
      );
      return transcript;
    } catch (err) {
      this.checkpoint.failStage(runId, PipelineStage.TRANSCRIBE, String(err));
      throw err;
    }
  }

  private async stageIdentifyClips(
    runId: string,
    transcript: Transcript,
    metadata: VideoMetadata,
    dir: string,
  ): Promise<ClipCandidate[]> {
    this.checkpoint.startStage(runId, PipelineStage.IDENTIFY_CLIPS);
    try {
      const clips = await this.clipIdentifier.identify(
        transcript,
        metadata,
        this.config.topicPrompt,
      );
      const clipsPath = join(dir, "clips.json");
      await Bun.write(clipsPath, JSON.stringify(clips, null, 2));
      this.checkpoint.completeStage(runId, PipelineStage.IDENTIFY_CLIPS, [clipsPath], clips);
      log.info(`Identified ${clips.length} clips`);
      return clips;
    } catch (err) {
      this.checkpoint.failStage(runId, PipelineStage.IDENTIFY_CLIPS, String(err));
      throw err;
    }
  }

  public async rerenderClip(
    runId: string,
    clipId: string,
    updates: { startTime?: number; endTime?: number; title?: string; hookLine?: string },
  ): Promise<ClipArtifacts> {
    const run = this.checkpoint.getRunInfo(runId);
    if (!run) throw new Error(`Run not found: ${runId}`);

    const dlResult = this.checkpoint.getStageResult<VideoMetadata>(runId, PipelineStage.DOWNLOAD);
    if (!dlResult || dlResult.status !== StageStatus.COMPLETED) {
      throw new Error("Source video download not available for this run");
    }
    const metadata = dlResult.data;
    const dir = runDir(this.config.paths.data, runId);
    const clipsPath = join(dir, "clips.json");
    const clips: ClipCandidate[] = await Bun.file(clipsPath).json();
    const clipIdx = clips.findIndex((c) => c.id === clipId);
    if (clipIdx === -1) throw new Error(`Clip not found: ${clipId}`);

    const target = clips[clipIdx];
    const startTime =
      typeof updates.startTime === "number" && updates.startTime >= 0
        ? updates.startTime
        : target.startTime;
    const endTime =
      typeof updates.endTime === "number" && updates.endTime > startTime
        ? updates.endTime
        : target.endTime;

    clips[clipIdx] = {
      ...target,
      startTime,
      endTime,
      duration: Math.round((endTime - startTime) * 10) / 10,
      title: updates.title?.trim() || target.title,
      hookLine: updates.hookLine?.trim() || target.hookLine,
    };

    await Bun.write(clipsPath, JSON.stringify(clips, null, 2));

    const outputDir = join(this.config.paths.output, metadata.videoId);
    ensureDir(outputDir);

    // Clear cached files for this clip so FFmpeg & Remotion re-render with new trim/style
    const toRemove = [
      join(dir, "clips", `${clipId}_raw.mp4`),
      join(dir, "desilenced", `${clipId}_clean.mp4`),
      join(dir, "captions", `${clipId}_captions.webm`),
      join(outputDir, `${clipId}_reel.mp4`),
    ];
    for (const p of toRemove) {
      if (existsSync(p)) rmSync(p, { force: true });
    }
    this.checkpoint.updateClipProgress(
      runId,
      clipId,
      clipIdx,
      PipelineStage.EXTRACT_CLIPS,
      "pending",
      {},
    );

    if (this.config.layout === "split-screen") {
      await ensureGameplayAssets(this.config.paths.subwaySurfers);
    }

    const txResult = this.checkpoint.getStageResult<Transcript>(runId, PipelineStage.TRANSCRIBE);
    const transcript = txResult?.data;

    log.info(`Re-rendering clip "${clips[clipIdx].title}" (${startTime}s - ${endTime}s)...`);
    const result = await this.processOneClip(
      runId,
      clips[clipIdx],
      clipIdx,
      metadata,
      dir,
      outputDir,
      transcript,
    );
    log.info(`Re-rendered clip completed: ${result.finalReelPath}`);
    return result;
  }

  private async processClips(
    runId: string,
    clips: ClipCandidate[],
    metadata: VideoMetadata,
    dir: string,
    transcript?: Transcript,
  ): Promise<void> {
    const semaphore = new Semaphore(this.config.maxParallelClips);
    const outputDir = join(this.config.paths.output, metadata.videoId);
    ensureDir(outputDir);

    if (this.config.layout === "split-screen") {
      await ensureGameplayAssets(this.config.paths.subwaySurfers);
    }

    try {
      await this.captionGenerator.warmup();
    } catch (err) {
      log.warn(`Caption engine warmup failed (${err}). Will attempt fallback rendering.`);
    }

    log.info(`Processing ${clips.length} clips (parallel: ${this.config.maxParallelClips})`);

    const results = await Promise.allSettled(
      clips.map(async (clip, index) => {
        await semaphore.acquire();
        try {
          log.info(`[${index + 1}/${clips.length}] Processing: "${clip.title}"`);
          await this.processOneClip(runId, clip, index, metadata, dir, outputDir, transcript);
          log.info(`[${index + 1}/${clips.length}] Completed: "${clip.title}"`);
        } finally {
          semaphore.release();
        }
      }),
    );

    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length > 0) {
      log.warn(`${failed.length}/${clips.length} clips failed`);
      for (const f of failed) {
        if (f.status === "rejected") log.error(`  ${f.reason}`);
      }
    }

    const succeeded = results.filter((r) => r.status === "fulfilled").length;
    log.info(`${succeeded}/${clips.length} clips processed successfully`);

    if (clips.length > 0 && succeeded === 0) {
      const firstErr =
        failed[0]?.status === "rejected" ? String(failed[0].reason) : "Unknown error";
      throw new Error(`All ${clips.length} clips failed to process: ${firstErr}`);
    }
  }

  private async processOneClip(
    runId: string,
    clip: ClipCandidate,
    clipIndex: number,
    metadata: VideoMetadata,
    dir: string,
    outputDir: string,
    transcript?: Transcript,
  ): Promise<ClipArtifacts> {
    const artifacts: Partial<ClipArtifacts> = { clipId: clip.id };
    const progress = this.checkpoint.getClipProgress(runId, clip.id);

    // Extract
    if (progress?.artifactPaths?.extractedVideoPath) {
      artifacts.extractedVideoPath = progress.artifactPaths.extractedVideoPath;
    } else {
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.EXTRACT_CLIPS,
        "in_progress",
        {},
      );
      artifacts.extractedVideoPath = await this.videoProcessor.extractClip(
        metadata.filePath,
        clip,
        join(dir, "clips"),
      );
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.EXTRACT_CLIPS,
        "completed",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
        },
      );
    }

    // Remove silence
    if (progress?.artifactPaths?.silenceRemovedPath) {
      artifacts.silenceRemovedPath = progress.artifactPaths.silenceRemovedPath;
    } else {
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.REMOVE_SILENCE,
        "in_progress",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
        },
      );
      const desilencedPath = join(dir, "desilenced", `${clip.id}_clean.mp4`);
      const result = await this.videoProcessor.removeSilence(
        artifacts.extractedVideoPath,
        desilencedPath,
        this.config,
      );
      artifacts.silenceRemovedPath = result.path;
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.REMOVE_SILENCE,
        "completed",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
          silenceRemovedPath: artifacts.silenceRemovedPath,
        },
      );
    }

    // Generate captions
    if (progress?.artifactPaths?.captionOverlayPath) {
      artifacts.captionOverlayPath = progress.artifactPaths.captionOverlayPath;
    } else {
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.GENERATE_CAPTIONS,
        "in_progress",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
          silenceRemovedPath: artifacts.silenceRemovedPath,
        },
      );

      const overlayPath = join(dir, "captions", `${clip.id}_captions.webm`);
      const clipSegments = transcript?.segments
        .filter((s) => s.end > clip.startTime && s.start < clip.endTime)
        .map((s) => ({
          ...s,
          start: Math.max(0, s.start - clip.startTime),
          end: Math.max(0.1, s.end - clip.startTime),
        }));

      try {
        artifacts.captionOverlayPath = await this.captionGenerator.generate(
          artifacts.silenceRemovedPath,
          overlayPath,
          this.config,
          clip.hookLine || clip.title,
          clipSegments,
        );

        this.checkpoint.updateClipProgress(
          runId,
          clip.id,
          clipIndex,
          PipelineStage.GENERATE_CAPTIONS,
          "completed",
          {
            extractedVideoPath: artifacts.extractedVideoPath,
            silenceRemovedPath: artifacts.silenceRemovedPath,
            captionOverlayPath: artifacts.captionOverlayPath,
          },
        );
      } catch (err) {
        log.warn(
          `Caption generation failed for clip "${clip.title}": ${err}. Proceeding without caption overlay.`,
        );
        artifacts.captionOverlayPath = "";
        this.checkpoint.updateClipProgress(
          runId,
          clip.id,
          clipIndex,
          PipelineStage.GENERATE_CAPTIONS,
          "skipped",
          {
            extractedVideoPath: artifacts.extractedVideoPath,
            silenceRemovedPath: artifacts.silenceRemovedPath,
          },
        );
      }
    }

    // Compose reel
    if (progress?.artifactPaths?.finalReelPath) {
      artifacts.finalReelPath = progress.artifactPaths.finalReelPath;
    } else {
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.COMPOSE_REEL,
        "in_progress",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
          silenceRemovedPath: artifacts.silenceRemovedPath,
          captionOverlayPath: artifacts.captionOverlayPath,
        },
      );
      const reelPath = join(outputDir, `${clip.id}_reel.mp4`);
      artifacts.finalReelPath = await this.videoProcessor.composeReel(
        artifacts.silenceRemovedPath,
        this.config,
        reelPath,
        artifacts.captionOverlayPath,
      );
      this.checkpoint.updateClipProgress(
        runId,
        clip.id,
        clipIndex,
        PipelineStage.COMPOSE_REEL,
        "completed",
        {
          extractedVideoPath: artifacts.extractedVideoPath,
          silenceRemovedPath: artifacts.silenceRemovedPath,
          captionOverlayPath: artifacts.captionOverlayPath,
          finalReelPath: artifacts.finalReelPath,
        },
      );
    }

    return artifacts as ClipArtifacts;
  }

  public extractVideoId(url: string): string {
    const match = url.match(/(?:v=|\/shorts\/|\/live\/|\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match?.[1] ?? url.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 32);
  }
}
