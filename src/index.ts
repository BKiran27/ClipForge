import { Command } from "commander";
import chalk from "chalk";
import { loadConfig } from "./config";
import { CheckpointManager } from "./pipeline/checkpoint";
import { PipelineOrchestrator } from "./pipeline/orchestrator";
import { Downloader } from "./modules/downloader";
import { cleanRunArtifacts } from "./utils/fs";
import { ensureGameplayAssets } from "./utils/assets";
import { startWebServer } from "./server";
import { createLogger } from "./utils/logger";

const log = createLogger("cli");

const program = new Command()
  .name("clips")
  .description(
    "🎬 ClipForge - Autonomous AI pipeline that converts long-form videos into viral vertical clips with animated captions",
  )
  .version("3.0.0");

program
  .command("pipeline")
  .description("Run the full pipeline for a YouTube video")
  .argument("<url>", "YouTube video URL")
  .option(
    "-l, --layout <style>",
    "Layout: blur-background, split-screen, podcast-split, center-crop, auto",
    "auto",
  )
  .option("-a, --aspect <ratio>", "Aspect ratio: 9:16, 1:1, 16:9", "9:16")
  .option("-t, --theme <preset>", "Caption theme: hormozi, mrbeast, neon, minimal", "hormozi")
  .option("-q, --topic <prompt>", "Focus topic / prompt to filter viral moments", "")
  .option("-m, --max-clips <n>", "Maximum clips to process (0 = all)", "0")
  .option("-s, --speed <multiplier>", "Clip playback speed multiplier", "1.2")
  .option("-c, --cookies <browser>", "Browser to extract cookies from (chrome, edge, firefox)")
  .action(
    async (
      url: string,
      opts: {
        layout: string;
        aspect: string;
        theme: string;
        topic: string;
        maxClips: string;
        speed: string;
        cookies?: string;
      },
    ) => {
      const config = loadConfig({
        layout: opts.layout as any,
        aspectRatio: opts.aspect as any,
        captionTheme: opts.theme as any,
        topicPrompt: opts.topic,
        maxClips: parseInt(opts.maxClips, 10),
        clipSpeed: parseFloat(opts.speed),
        ytCookiesBrowser: opts.cookies,
      });
      const checkpoint = new CheckpointManager(config.paths.checkpointDb);
      const orchestrator = new PipelineOrchestrator(config, checkpoint);

      try {
        const runId = await orchestrator.run(url);
        log.info(`Done! Run ID: ${runId}`);
        log.info(`Output folder: ${config.paths.output}`);
      } catch (err) {
        log.error(`Pipeline failed: ${err}`);
        process.exit(1);
      } finally {
        checkpoint.close();
      }
    },
  );

program
  .command("serve")
  .description("Start the interactive Clips Web Studio dashboard")
  .option("-p, --port <number>", "Port to listen on")
  .action((opts: { port?: string }) => {
    const port = parseInt(opts.port || process.env.PORT || "3000", 10) || 3000;
    startWebServer(port);
  });

program
  .command("setup-assets")
  .description("Ensure sample gameplay and background assets are ready for split-screen reels")
  .action(async () => {
    const config = loadConfig();
    const assets = await ensureGameplayAssets(config.paths.subwaySurfers);
    log.info(`Gameplay assets ready: ${assets.length} file(s) available.`);
  });

program
  .command("batch")
  .description("Process all videos from a YouTube channel")
  .argument("<channel-url>", "YouTube channel URL")
  .option("-l, --limit <n>", "Maximum videos to process", "10")
  .option("--skip-existing", "Skip already processed videos")
  .action(async (channelUrl: string, opts: { limit: string; skipExisting?: boolean }) => {
    const config = loadConfig();
    const checkpoint = new CheckpointManager(config.paths.checkpointDb);
    const downloader = new Downloader();
    const orchestrator = new PipelineOrchestrator(config, checkpoint);

    try {
      const urls = await downloader.listChannelVideos(channelUrl, parseInt(opts.limit, 10));
      log.info(`Found ${urls.length} videos`);

      const existingRuns = checkpoint.getAllRuns();
      const processedUrls = new Set(
        existingRuns.filter((r) => r.status === "completed").map((r) => r.videoUrl),
      );

      for (let i = 0; i < urls.length; i++) {
        const url = urls[i];
        if (opts.skipExisting && processedUrls.has(url)) {
          log.info(`[${i + 1}/${urls.length}] Skipping (already processed): ${url}`);
          continue;
        }

        log.info(`[${i + 1}/${urls.length}] Processing: ${url}`);
        try {
          await orchestrator.run(url);
        } catch (err) {
          log.error(`Failed: ${err}`);
          log.info("Continuing with next video...");
        }
      }
    } finally {
      checkpoint.close();
    }
  });

program
  .command("resume")
  .description("Resume a previously interrupted pipeline run")
  .argument("<run-id>", "Pipeline run ID")
  .action(async (runId: string) => {
    const config = loadConfig();
    const checkpoint = new CheckpointManager(config.paths.checkpointDb);
    const orchestrator = new PipelineOrchestrator(config, checkpoint);

    try {
      await orchestrator.resume(runId);
      log.info("Resume completed");
    } catch (err) {
      log.error(`Resume failed: ${err}`);
      process.exit(1);
    } finally {
      checkpoint.close();
    }
  });

program
  .command("status")
  .description("Show status of pipeline runs")
  .argument("[run-id]", "Optional specific run ID")
  .action(async (runId?: string) => {
    const config = loadConfig();
    const checkpoint = new CheckpointManager(config.paths.checkpointDb);

    if (runId) {
      const run = checkpoint.getRunInfo(runId);
      if (!run) {
        log.error(`Run not found: ${runId}`);
        process.exit(1);
      }
      console.log(chalk.bold(`\nRun: ${run.id}`));
      console.log(`  Video: ${run.videoUrl}`);
      console.log(`  Status: ${colorStatus(run.status)}`);
      console.log(`  Stage: ${run.currentStage}`);
      console.log(`  Created: ${run.createdAt}`);
      console.log(`  Updated: ${run.updatedAt}`);
    } else {
      const runs = checkpoint.getAllRuns();
      if (runs.length === 0) {
        console.log("No pipeline runs found.");
        return;
      }
      console.log(chalk.bold(`\n${runs.length} pipeline runs:\n`));
      for (const run of runs) {
        console.log(
          `  ${chalk.dim(run.id.slice(0, 8))} ${colorStatus(run.status)} ${chalk.cyan(run.currentStage)} ${run.videoTitle || run.videoId}`,
        );
      }
    }

    checkpoint.close();
  });

program
  .command("clean")
  .description("Clean intermediate artifacts for a run")
  .argument("<run-id>", "Pipeline run ID")
  .option("--all", "Remove all artifacts including final output")
  .action(async (runId: string, opts: { all?: boolean }) => {
    const config = loadConfig();
    cleanRunArtifacts(config.paths.data, runId, !opts.all);
    log.info(`Cleaned artifacts for run: ${runId}`);
  });

function colorStatus(status: string): string {
  switch (status) {
    case "completed":
      return chalk.green(status);
    case "failed":
      return chalk.red(status);
    case "running":
      return chalk.yellow(status);
    default:
      return chalk.gray(status);
  }
}

program.parse();
