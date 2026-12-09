import { z } from "zod";

const configSchema = z.object({
  geminiApiKey: z.string().default(() => Bun.env.GEMINI_API_KEY || ""),
  geminiModel: z.string().default("gemini-2.0-flash"),
  whisperModel: z.enum(["tiny", "base", "small", "medium", "large"]).default("base"),
  maxParallelClips: z.coerce.number().int().min(1).max(10).default(3),
  silenceThresholdDb: z.coerce.number().default(-35),
  silenceMinDuration: z.coerce.number().default(0.8),
  outputWidth: z.coerce.number().default(1080),
  outputHeight: z.coerce.number().default(1920),
  aspectRatio: z.enum(["9:16", "1:1", "16:9"]).default("9:16"),
  clipSpeed: z.coerce.number().min(1).max(2).default(1.2),
  maxClips: z.coerce.number().int().min(0).default(0),
  topicPrompt: z.string().default(""),
  preferYouTubeTranscripts: z.coerce.boolean().default(true),
  captionAnimate: z.coerce.boolean().default(true),
  captionTheme: z.enum(["hormozi", "mrbeast", "neon", "minimal"]).default("hormozi"),
  normalizeAudio: z.coerce.boolean().default(true),
  showProgressBar: z.coerce.boolean().default(true),
  ytCookiesBrowser: z.string().optional(),
  layout: z
    .enum(["auto", "split-screen", "blur-background", "center-crop", "podcast-split"])
    .default("auto"),
  paths: z
    .object({
      data: z.string().default("./data"),
      output: z.string().default("./output"),
      assets: z.string().default("./assets"),
      subwaySurfers: z.string().default("./assets/subway-surfers"),
      checkpointDb: z.string().default("./data/checkpoints.db"),
    })
    .default({}),
});

export type Config = z.infer<typeof configSchema>;

export function resolveOutputDimensions(config: Config): { width: number; height: number } {
  switch (config.aspectRatio) {
    case "1:1":
      return { width: 1080, height: 1080 };
    case "16:9":
      return { width: 1920, height: 1080 };
    case "9:16":
    default:
      return {
        width: config.outputWidth || 1080,
        height: config.outputHeight || 1920,
      };
  }
}

export function loadConfig(overrides?: Partial<Config>): Config {
  return configSchema.parse({
    geminiApiKey: Bun.env.GEMINI_API_KEY,
    geminiModel: Bun.env.GEMINI_MODEL,
    whisperModel: Bun.env.WHISPER_MODEL,
    maxParallelClips: Bun.env.MAX_PARALLEL_CLIPS,
    silenceThresholdDb: Bun.env.SILENCE_THRESHOLD_DB,
    silenceMinDuration: Bun.env.SILENCE_MIN_DURATION,
    outputWidth: Bun.env.OUTPUT_WIDTH,
    outputHeight: Bun.env.OUTPUT_HEIGHT,
    aspectRatio: Bun.env.ASPECT_RATIO,
    clipSpeed: Bun.env.CLIP_SPEED,
    maxClips: Bun.env.MAX_CLIPS,
    topicPrompt: Bun.env.TOPIC_PROMPT,
    preferYouTubeTranscripts: Bun.env.PREFER_YOUTUBE_TRANSCRIPTS,
    captionAnimate: Bun.env.CAPTION_ANIMATE,
    captionTheme: Bun.env.CAPTION_THEME,
    normalizeAudio: Bun.env.NORMALIZE_AUDIO,
    showProgressBar: Bun.env.SHOW_PROGRESS_BAR,
    ytCookiesBrowser: Bun.env.YT_COOKIES_BROWSER,
    layout: Bun.env.LAYOUT,
    paths: {},
    ...overrides,
  });
}
