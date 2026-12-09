import { createLogger } from "../utils/logger";
import { ensureDir } from "../utils/fs";
import { getFfmpegBin, getYtDlpCommand } from "../utils/exec";
import { join, dirname } from "path";
import type { HeatmapPoint, VideoMetadata } from "../pipeline/types";

const log = createLogger("downloader");

export class Downloader {
  async download(
    videoUrl: string,
    outputDir: string,
    cookiesBrowser?: string,
  ): Promise<VideoMetadata> {
    ensureDir(outputDir);
    log.info(`Fetching metadata for ${videoUrl}`);

    const ytCmd = await getYtDlpCommand();

    // 1. Fetch metadata
    let metaJson = "";
    let metadataFetched = false;

    // Try with cookies if provided
    if (cookiesBrowser) {
      try {
        const metaProc = Bun.spawn(
          [
            ...ytCmd,
            "--cookies-from-browser",
            cookiesBrowser,
            "--no-playlist",
            "--no-warnings",
            "--dump-json",
            "--no-download",
            videoUrl,
          ],
          { stdout: "pipe", stderr: "pipe" },
        );
        const out = await new Response(metaProc.stdout).text();
        const exit = await metaProc.exited;
        if (exit === 0 && out.trim()) {
          metaJson = out.trim().split(/\r?\n/)[0];
          metadataFetched = true;
        }
      } catch {
        log.warn(`Cookies from browser '${cookiesBrowser}' failed, retrying without cookies...`);
      }
    }

    // Standard metadata fetch without cookies
    if (!metadataFetched) {
      let metaProc = Bun.spawn(
        [...ytCmd, "--no-playlist", "--no-warnings", "--dump-json", "--no-download", videoUrl],
        { stdout: "pipe", stderr: "pipe" },
      );
      let out = await new Response(metaProc.stdout).text();
      let err = await new Response(metaProc.stderr).text();
      let exit = await metaProc.exited;

      if (exit !== 0 || !out.trim()) {
        log.warn("Default metadata fetch failed, retrying with mobile/web extractor args...");
        metaProc = Bun.spawn(
          [
            ...ytCmd,
            "--no-playlist",
            "--no-warnings",
            "--extractor-args",
            "youtube:player_client=android,web",
            "--dump-json",
            "--no-download",
            videoUrl,
          ],
          { stdout: "pipe", stderr: "pipe" },
        );
        out = await new Response(metaProc.stdout).text();
        err = await new Response(metaProc.stderr).text();
        exit = await metaProc.exited;
      }

      if (exit !== 0) throw new Error(`yt-dlp metadata failed: ${err}`);
      metaJson = out.trim().split(/\r?\n/)[0];
    }

    const meta = JSON.parse(metaJson);
    const videoId = meta.id as string;
    const title = (meta.title as string) || "untitled";
    const duration = (meta.duration as number) || 0;
    const uploadDate = (meta.upload_date as string) || "";
    const thumbnail = (meta.thumbnail as string) || undefined;
    const channel = (meta.uploader as string) || (meta.channel as string) || undefined;
    const heatmap: HeatmapPoint[] | undefined = Array.isArray(meta.heatmap)
      ? meta.heatmap
          .filter(
            (p: any) =>
              typeof p?.start_time === "number" &&
              typeof p?.end_time === "number" &&
              typeof p?.value === "number",
          )
          .map((p: any) => ({
            startTime: p.start_time,
            endTime: p.end_time,
            value: p.value,
          }))
      : undefined;

    if (heatmap && heatmap.length > 0) {
      log.info(`Captured ${heatmap.length} YouTube retention heatmap buckets`);
    }

    const outputPath = join(outputDir, `${videoId}.mp4`);

    if (await Bun.file(outputPath).exists()) {
      log.info(`Video already downloaded: ${outputPath}`);
      return {
        videoId,
        title,
        duration,
        uploadDate,
        filePath: outputPath,
        thumbnail,
        channel,
        heatmap,
      };
    }

    log.info(`Downloading: ${title} (${Math.round(duration / 60)} min)`);

    const ffmpegBin = getFfmpegBin();
    const ffmpegArgs = ffmpegBin !== "ffmpeg" ? ["--ffmpeg-location", dirname(ffmpegBin)] : [];

    const dlArgs = [
      ...ytCmd,
      ...ffmpegArgs,
      "-f",
      "bestvideo[height<=1080]+bestaudio/best[height<=1080]/bestvideo+bestaudio/best",
      "--merge-output-format",
      "mp4",
      "-o",
      outputPath,
      "--no-playlist",
      videoUrl,
    ];

    if (cookiesBrowser) {
      dlArgs.splice(ytCmd.length, 0, "--cookies-from-browser", cookiesBrowser);
    }

    let dlProc = Bun.spawn(dlArgs, {
      stdout: "inherit",
      stderr: "pipe",
    });
    let dlExit = await dlProc.exited;

    // Retry 1: If cookies failed during download, retry without cookies
    if (dlExit !== 0 && cookiesBrowser) {
      log.warn("Download with browser cookies failed. Retrying without cookies...");
      const retryArgs = [
        ...ytCmd,
        ...ffmpegArgs,
        "-f",
        "bestvideo[height<=1080]+bestaudio/best[height<=1080]/bestvideo+bestaudio/best",
        "--merge-output-format",
        "mp4",
        "-o",
        outputPath,
        "--no-playlist",
        videoUrl,
      ];
      dlProc = Bun.spawn(retryArgs, { stdout: "inherit", stderr: "pipe" });
      dlExit = await dlProc.exited;
    }

    // Retry 2: If format matching failed, retry with best available single/combined stream
    if (dlExit !== 0) {
      log.warn("Standard format download failed. Retrying with universal fallback format...");
      const fallbackArgs = [
        ...ytCmd,
        ...ffmpegArgs,
        "-f",
        "best/b",
        "--merge-output-format",
        "mp4",
        "-o",
        outputPath,
        "--no-playlist",
        videoUrl,
      ];
      dlProc = Bun.spawn(fallbackArgs, { stdout: "inherit", stderr: "pipe" });
      dlExit = await dlProc.exited;
    }

    // Retry 3: Android/web extractor args fallback
    if (dlExit !== 0) {
      log.warn("Retrying download with android/web player client...");
      const clientFallbackArgs = [
        ...ytCmd,
        ...ffmpegArgs,
        "--extractor-args",
        "youtube:player_client=android,web",
        "-f",
        "best/b",
        "--merge-output-format",
        "mp4",
        "-o",
        outputPath,
        "--no-playlist",
        videoUrl,
      ];
      dlProc = Bun.spawn(clientFallbackArgs, { stdout: "inherit", stderr: "pipe" });
      dlExit = await dlProc.exited;
    }

    if (dlExit !== 0) {
      const errText = await new Response(dlProc.stderr).text();
      throw new Error(`yt-dlp download failed with exit code ${dlExit}: ${errText}`);
    }

    let resolvedPath = outputPath;
    if (!(await Bun.file(resolvedPath).exists())) {
      const altExts = [".mkv", ".webm"];
      const altFound = altExts.map((ext) => join(outputDir, `${videoId}${ext}`));
      let matched = "";
      for (const cand of altFound) {
        if (await Bun.file(cand).exists()) {
          matched = cand;
          break;
        }
      }
      if (!matched) {
        throw new Error(`Download completed but file not found: ${outputPath}`);
      }
      resolvedPath = matched;
    }

    log.info(`Downloaded: ${resolvedPath}`);
    return {
      videoId,
      title,
      duration,
      uploadDate,
      filePath: resolvedPath,
      thumbnail,
      channel,
      heatmap,
    };
  }

  async listChannelVideos(channelUrl: string, limit?: number): Promise<string[]> {
    log.info(`Fetching video list from channel: ${channelUrl}`);
    const ytCmd = await getYtDlpCommand();
    const args = [...ytCmd, "--flat-playlist", "--dump-json", "--no-download"];
    if (limit) args.push("--playlist-end", String(limit));
    args.push(channelUrl);

    const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;

    const urls: string[] = [];
    for (const line of stdout.trim().split("\n")) {
      if (!line) continue;
      try {
        const entry = JSON.parse(line) as { id?: string; url?: string };
        const id = entry.id || entry.url;
        if (id) {
          const formatted = id.startsWith("http") ? id : `https://www.youtube.com/watch?v=${id}`;
          if (!urls.includes(formatted)) {
            urls.push(formatted);
          }
        }
      } catch {
        // skip malformed lines
      }
    }

    const finalUrls = limit ? urls.slice(0, limit) : urls;
    log.info(`Found ${finalUrls.length} videos`);
    return finalUrls;
  }
}
