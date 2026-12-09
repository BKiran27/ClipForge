import { GoogleGenAI } from "@google/genai";
import { createLogger } from "../utils/logger";
import type { Config } from "../config";
import type {
  Transcript,
  VideoMetadata,
  ClipCandidate,
  TranscriptSegment,
  ViralityBreakdown,
  PublishKit,
  HeatmapPoint,
} from "../pipeline/types";

const log = createLogger("clip-identifier");

const CLIP_SCHEMA = {
  type: "object" as const,
  properties: {
    clips: {
      type: "array" as const,
      items: {
        type: "object" as const,
        properties: {
          title: { type: "string" as const },
          hookLine: { type: "string" as const },
          startTime: { type: "number" as const },
          endTime: { type: "number" as const },
          reasoning: { type: "string" as const },
          viralScore: { type: "number" as const },
          tags: { type: "array" as const, items: { type: "string" as const } },
        },
        required: ["title", "hookLine", "startTime", "endTime", "reasoning", "viralScore", "tags"],
      },
    },
  },
  required: ["clips"],
};

const HOOK_KEYWORDS = [
  "why",
  "how",
  "secret",
  "never",
  "always",
  "truth",
  "money",
  "mistake",
  "everyone",
  "discover",
  "crazy",
  "insane",
  "actually",
  "believe",
  "look at",
  "wait",
  "listen",
  "stop",
  "best",
  "worst",
  "shocking",
  "nobody",
  "rule",
  "hack",
  "formula",
  "future",
  "huge",
  "warning",
  "important",
  "million",
  "billion",
];

interface RawClipDraft {
  title: string;
  hookLine: string;
  startTime: number;
  endTime: number;
  reasoning: string;
  viralScore: number;
  tags: string[];
  viralityBreakdown?: ViralityBreakdown;
}

export class ClipIdentifier {
  private ai: GoogleGenAI | null = null;
  private config: Config;

  constructor(config: Config) {
    this.config = config;
    if (config.geminiApiKey && config.geminiApiKey.trim()) {
      try {
        this.ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
      } catch (err) {
        log.warn(`Could not initialize Gemini AI client: ${err}`);
      }
    }
  }

  async identify(
    transcript: Transcript,
    metadata: VideoMetadata,
    topicPromptOverride?: string,
  ): Promise<ClipCandidate[]> {
    const topicPrompt = (topicPromptOverride ?? this.config.topicPrompt ?? "").trim();
    log.info(
      `Analyzing transcript for clip-worthy segments${topicPrompt ? ` (topic: "${topicPrompt}")` : ""}...`,
    );

    let candidates: ClipCandidate[] = [];

    // 1. Attempt Gemini LLM identification if configured
    if (this.ai && this.config.geminiApiKey && this.config.geminiApiKey.trim()) {
      try {
        const aiClips = await this.identifyViaGemini(transcript, metadata, topicPrompt);
        if (aiClips.length > 0) {
          log.info(`Identified ${aiClips.length} clips using Gemini AI`);
          candidates = aiClips;
        }
      } catch (err) {
        log.warn(
          `Gemini AI identification failed: ${err}. Falling back to Smart Heuristic Engine.`,
        );
      }
    } else {
      log.info(`No Gemini API Key provided. Using Built-in Smart Heuristic Engine.`);
    }

    // 2. High-precision Multi-Signal Smart Heuristic Engine Fallback
    if (candidates.length === 0) {
      candidates = this.identifyHeuristic(transcript, metadata, topicPrompt);
      log.info(`Identified ${candidates.length} clips using Smart Heuristic Engine`);
    }

    // 3. Deterministic sentence-boundary snapping + enrichment (heatmap + publish kit)
    const snapped = this.snapBoundaries(candidates, transcript, metadata.duration);
    return snapped.map((c) => this.enrichCandidate(c, metadata));
  }

  private async identifyViaGemini(
    transcript: Transcript,
    metadata: VideoMetadata,
    topicPrompt: string,
  ): Promise<ClipCandidate[]> {
    if (!this.ai) return [];

    const formattedTranscript = transcript.segments
      .map((s) => `[${s.start.toFixed(1)}s - ${s.end.toFixed(1)}s] ${s.text}`)
      .join("\n");

    if (!formattedTranscript.trim()) return [];

    const heatmapHint =
      metadata.heatmap && metadata.heatmap.length > 0
        ? `\nAUDIENCE RETENTION PEAKS ("Most Replayed" timestamps in seconds):\n${metadata.heatmap
            .filter((h) => h.value >= 0.7)
            .slice(0, 8)
            .map(
              (h) =>
                `- ${h.startTime.toFixed(0)}s-${h.endTime.toFixed(0)}s (replay score ${Math.round(h.value * 100)}%)`,
            )
            .join("\n")}\n`
        : "";

    const topicInstruction = topicPrompt
      ? `\nSPECIFIC FOCUS REQUESTED BY USER:\nPrioritize moments directly related to: "${topicPrompt}".\n`
      : "";

    const prompt = `You are an elite short-form content strategist specializing in viral TikToks, YouTube Shorts, and Instagram Reels.

Analyze this transcript from "${metadata.title}" (total duration: ${metadata.duration || "unknown"} seconds) and identify high-retention, self-contained short clips (25-85 seconds each).
${topicInstruction}${heatmapHint}
Prioritize segments with:
1. High-Curiosity Hooks in the first 3 seconds (unexpected questions, bold claims, intriguing setup)
2. Fast Narrative Pacing with dramatic revelations or shocking facts
3. Quotable Soundbites and relatable/actionable insights
4. Strong Satisfying Payoff / conclusion before the clip ends

Each clip MUST:
- Be 25-85 seconds long (optimal for YouTube Shorts & TikTok algorithmic distribution)
- Be completely self-contained without needing prior or subsequent context
- Have startTime and endTime given as numbers in SECONDS matching exact transcript segment boundaries
- Have an attention-grabbing hookLine for the first sentence
- Have a viralScore from 1 to 10
- Include relevant hashtags in tags

TRANSCRIPT:
${formattedTranscript}

Return 5-15 of the best clips, sorted by viralScore descending.`;

    const modelCandidates = [
      this.config.geminiModel,
      "gemini-2.0-flash",
      "gemini-1.5-flash",
      "gemini-2.5-flash",
    ].filter(Boolean) as string[];

    let parsedClips: RawClipDraft[] = [];
    let lastError: unknown = null;

    for (const model of modelCandidates) {
      try {
        log.info(`Querying Gemini model: ${model}...`);
        const response = await this.ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: CLIP_SCHEMA,
          },
        });

        const text = response.text ?? "";
        if (!text) continue;

        const parsed = JSON.parse(text) as { clips: RawClipDraft[] };
        if (Array.isArray(parsed?.clips) && parsed.clips.length > 0) {
          parsedClips = parsed.clips;
          break;
        }
      } catch (err) {
        log.warn(`Model ${model} request failed: ${err}`);
        lastError = err;
      }
    }

    if (parsedClips.length === 0) {
      if (lastError) log.warn(`Gemini API could not extract clips: ${lastError}`);
      return [];
    }

    const maxDur = metadata.duration > 0 ? metadata.duration : 86400;
    const validClips = parsedClips.filter((c) => {
      const dur = c.endTime - c.startTime;
      return dur >= 15 && dur <= 120 && c.startTime >= 0 && c.endTime <= maxDur + 5;
    });

    validClips.sort((a, b) => (b.viralScore || 0) - (a.viralScore || 0));
    const deduplicated = this.deduplicateCandidates(validClips);

    return deduplicated.map((c) => ({
      id: crypto.randomUUID(),
      title: c.title,
      hookLine: c.hookLine,
      startTime: Math.max(0, c.startTime),
      endTime: c.endTime,
      duration: c.endTime - Math.max(0, c.startTime),
      reasoning: c.reasoning,
      viralScore: c.viralScore,
      tags: c.tags,
      viralityBreakdown: this.buildBreakdown(
        c.viralScore,
        c.startTime,
        c.endTime,
        metadata.heatmap,
      ),
    }));
  }

  identifyHeuristic(
    transcript: Transcript,
    metadata: VideoMetadata,
    topicPrompt: string = "",
  ): ClipCandidate[] {
    const segments = transcript.segments || [];
    const topicTerms = topicPrompt
      .toLowerCase()
      .split(/[\s,;]+/)
      .filter((w) => w.length >= 3);

    // Case 1: Video has transcript segments
    if (segments.length > 0) {
      const candidates: RawClipDraft[] = [];
      const targetMinDuration = 25;
      const targetMaxDuration = 75;
      const step = Math.max(1, Math.floor(segments.length / 45));

      for (let i = 0; i < segments.length; i += step) {
        let j = i;
        let windowText = "";
        const startTime = segments[i].start;
        let endTime = segments[i].end;

        while (j < segments.length) {
          const seg = segments[j];
          windowText += (windowText ? " " : "") + seg.text;
          endTime = seg.end;
          const dur = endTime - startTime;

          if (dur >= targetMinDuration && dur <= targetMaxDuration) {
            const endsWithPunct = /[.?!,]$/.test(seg.text.trim());
            const analysis = this.scoreWindow(
              segments.slice(i, j + 1),
              windowText,
              dur,
              endsWithPunct,
              startTime,
              endTime,
              topicTerms,
              metadata.heatmap,
            );

            const hookSegments = segments.slice(i, Math.min(i + 2, j + 1));
            const hookLine = hookSegments
              .map((s) => s.text)
              .join(" ")
              .slice(0, 110);
            const title = this.generateClipTitle(hookLine, metadata.title);
            const tags = this.generateViralTags(windowText, metadata.title);

            candidates.push({
              title,
              hookLine,
              startTime: Math.round(startTime * 10) / 10,
              endTime: Math.round(endTime * 10) / 10,
              reasoning: topicTerms.length
                ? `Matched topic focus (${topicTerms.join(", ")}) with strong speech energy and phrase boundary.`
                : "Selected via multi-signal fusion (hook velocity, retention heatmap, and clean phrase payoff).",
              viralScore: analysis.total,
              tags,
              viralityBreakdown: analysis.breakdown,
            });

            if (dur >= 45) break;
          } else if (dur > targetMaxDuration) {
            break;
          }
          j++;
        }
      }

      candidates.sort((a, b) => b.viralScore - a.viralScore);
      const deduplicated = this.deduplicateCandidates(candidates);

      if (deduplicated.length > 0) {
        return deduplicated.slice(0, 10).map((c) => ({
          id: crypto.randomUUID(),
          title: c.title,
          hookLine: c.hookLine,
          startTime: Math.max(0, c.startTime),
          endTime: c.endTime,
          duration: Math.round((c.endTime - Math.max(0, c.startTime)) * 10) / 10,
          reasoning: c.reasoning,
          viralScore: c.viralScore,
          tags: c.tags,
          viralityBreakdown: c.viralityBreakdown,
        }));
      }
    }

    // Case 2: No transcript (music / gaming / ambient) -> use Heatmap peaks if available, else distributed highlights
    if (metadata.heatmap && metadata.heatmap.length > 0) {
      const heatmapClips = this.generateHeatmapPeakClips(
        metadata.heatmap,
        metadata.duration,
        metadata.title,
      );
      if (heatmapClips.length > 0) return heatmapClips;
    }

    const totalDuration = metadata.duration > 0 ? metadata.duration : 180;
    return this.generateDistributedClips(totalDuration, metadata.title);
  }

  /**
   * Snaps candidate start/end boundaries to natural sentence breaks so clips never cut mid-word.
   */
  snapBoundaries(
    clips: ClipCandidate[],
    transcript: Transcript,
    totalDuration: number,
  ): ClipCandidate[] {
    const segments = transcript.segments;
    if (!segments || segments.length === 0) return clips;

    return clips.map((clip) => {
      let startTime = clip.startTime;
      let endTime = clip.endTime;

      // Snap start to closest segment start within [-2.5s, +2.0s]
      let bestStart = startTime;
      let bestStartDist = 2.6;
      for (const seg of segments) {
        const dist = Math.abs(seg.start - startTime);
        if (dist < bestStartDist) {
          bestStartDist = dist;
          bestStart = seg.start;
        }
      }
      startTime = Math.max(0, bestStart);

      // Snap end to closest sentence-ending segment within [-1.0s, +3.0s]
      let bestEnd = endTime;
      let bestEndScore = 999;
      for (const seg of segments) {
        const delta = seg.end - endTime;
        if (delta >= -1.0 && delta <= 3.0) {
          const isSentenceEnd = /[.?!]$/.test(seg.text.trim());
          const penalty = Math.abs(delta) - (isSentenceEnd ? 1.2 : 0);
          if (penalty < bestEndScore) {
            bestEndScore = penalty;
            bestEnd = seg.end + 0.25; // slight 250ms breath padding
          }
        }
      }
      if (totalDuration > 0) {
        bestEnd = Math.min(totalDuration, bestEnd);
      }
      if (bestEnd - startTime >= 15) {
        endTime = bestEnd;
      }

      const cleanStart = Math.round(startTime * 10) / 10;
      const cleanEnd = Math.round(endTime * 10) / 10;

      return {
        ...clip,
        startTime: cleanStart,
        endTime: cleanEnd,
        duration: Math.round((cleanEnd - cleanStart) * 10) / 10,
      };
    });
  }

  private enrichCandidate(clip: ClipCandidate, metadata: VideoMetadata): ClipCandidate {
    const viralityBreakdown =
      clip.viralityBreakdown ||
      this.buildBreakdown(clip.viralScore, clip.startTime, clip.endTime, metadata.heatmap);

    const publishKit: PublishKit = clip.publishKit || {
      title: `${clip.title} ${clip.tags[0] || "#shorts"}`.slice(0, 95),
      description: `${clip.hookLine}\n\n${clip.reasoning}\n${metadata.channel ? `Source: ${metadata.channel} — ` : ""}${metadata.title}\n\n${clip.tags.join(" ")}`,
      hashtags: clip.tags.length > 0 ? clip.tags : ["#shorts", "#viral", "#fyp"],
    };

    return {
      ...clip,
      viralityBreakdown,
      publishKit,
    };
  }

  private getHeatmapPeakValue(
    startTime: number,
    endTime: number,
    heatmap?: HeatmapPoint[],
  ): number {
    if (!heatmap || heatmap.length === 0) return 0;
    let maxVal = 0;
    for (const h of heatmap) {
      if (h.endTime >= startTime && h.startTime <= endTime) {
        if (h.value > maxVal) maxVal = h.value;
      }
    }
    return maxVal;
  }

  private buildBreakdown(
    viralScore: number,
    startTime: number,
    endTime: number,
    heatmap?: HeatmapPoint[],
  ): ViralityBreakdown {
    const base = Math.min(9.9, Math.max(6.0, viralScore || 8.0));
    const heat = this.getHeatmapPeakValue(startTime, endTime, heatmap);
    return {
      hook: Math.round(Math.min(10, base + 0.2) * 10) / 10,
      flow: Math.round(base * 10) / 10,
      engagement: Math.round(Math.min(10, base - 0.1) * 10) / 10,
      payoff: Math.round(Math.max(6.0, base - 0.2) * 10) / 10,
      retentionBoost: Math.round(heat * 10) / 10,
    };
  }

  private scoreWindow(
    windowSegments: TranscriptSegment[],
    text: string,
    duration: number,
    cleanEnding: boolean,
    startTime: number,
    endTime: number,
    topicTerms: string[],
    heatmap?: HeatmapPoint[],
  ): { total: number; breakdown: ViralityBreakdown } {
    let hook = 7.0;
    let flow = 7.0;
    let engagement = 7.0;
    let payoff = 7.0;

    // 1. Hook strength
    const hookSnippet = windowSegments
      .slice(0, 2)
      .map((s) => s.text.toLowerCase())
      .join(" ");

    let hookHits = 0;
    for (const kw of HOOK_KEYWORDS) {
      if (hookSnippet.includes(kw)) hookHits++;
    }
    hook += Math.min(2.0, hookHits * 0.5);
    if (hookSnippet.includes("?")) hook += 0.7;
    if (hookSnippet.includes("!")) hook += 0.4;

    // 2. Flow & pacing (words per second)
    const wordCount = text.trim().split(/\s+/).length;
    const wps = wordCount / Math.max(1, duration);
    if (wps >= 2.2 && wps <= 4.0) flow += 1.4;
    else if (wps > 4.0) flow += 0.8;

    // 3. Topic match + engagement triggers
    const lowerText = text.toLowerCase();
    if (topicTerms.length > 0) {
      const hits = topicTerms.filter((t) => lowerText.includes(t)).length;
      engagement += Math.min(2.2, (hits / topicTerms.length) * 2.2);
    } else {
      const allHits = HOOK_KEYWORDS.filter((kw) => lowerText.includes(kw)).length;
      engagement += Math.min(1.6, allHits * 0.25);
    }

    // 4. Clean sentence boundary payoff
    if (cleanEnding) payoff += 1.2;
    if (duration >= 30 && duration <= 60) payoff += 0.6;

    // 5. YouTube Most Replayed retention boost (up to +1.0)
    const heat = this.getHeatmapPeakValue(startTime, endTime, heatmap);
    const retentionBoost = Math.round(heat * 10) / 10;

    const breakdown: ViralityBreakdown = {
      hook: Math.min(9.9, Math.round(hook * 10) / 10),
      flow: Math.min(9.9, Math.round(flow * 10) / 10),
      engagement: Math.min(9.9, Math.round(engagement * 10) / 10),
      payoff: Math.min(9.9, Math.round(payoff * 10) / 10),
      retentionBoost,
    };

    const avg = (breakdown.hook + breakdown.flow + breakdown.engagement + breakdown.payoff) / 4;
    const total = Math.min(9.9, Math.max(6.5, Math.round((avg + heat * 0.8) * 10) / 10));

    return { total, breakdown };
  }

  private generateClipTitle(hookLine: string, videoTitle: string): string {
    const clean = hookLine
      .replace(/[^\w\s?!'-]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (clean.length >= 10 && clean.length <= 48) {
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }

    const clauseMatch = clean.match(/^([^?!,]{8,45}[?!]?)/);
    if (clauseMatch && clauseMatch[1].length >= 10) {
      return clauseMatch[1].trim();
    }

    const shortVidTitle = videoTitle.split(/[|:-]/)[0].trim().slice(0, 35);
    return shortVidTitle ? `${shortVidTitle} - Viral Moment` : "Must Watch Highlight";
  }

  private generateViralTags(text: string, videoTitle: string): string[] {
    const tags = new Set<string>(["#shorts", "#viral", "#trending", "#fyp"]);
    const words = `${videoTitle} ${text}`.toLowerCase().match(/[a-z]{4,15}/g) || [];
    const interesting = words.filter(
      (w) =>
        !["this", "that", "with", "from", "have", "what", "then", "will", "when", "your"].includes(
          w,
        ),
    );
    for (let i = 0; i < Math.min(3, interesting.length); i++) {
      tags.add(`#${interesting[i]}`);
    }
    return Array.from(tags).slice(0, 6);
  }

  private deduplicateCandidates<T extends { startTime: number; endTime: number; title: string }>(
    clips: T[],
  ): T[] {
    const deduplicated: T[] = [];
    for (const clip of clips) {
      const overlaps = deduplicated.some((existing) => {
        const overlapStart = Math.max(clip.startTime, existing.startTime);
        const overlapEnd = Math.min(clip.endTime, existing.endTime);
        const overlapDuration = Math.max(0, overlapEnd - overlapStart);
        const minLen = Math.min(
          clip.endTime - clip.startTime,
          existing.endTime - existing.startTime,
        );
        return minLen > 0 && overlapDuration / minLen > 0.4;
      });
      if (!overlaps) deduplicated.push(clip);
    }
    return deduplicated;
  }

  private generateHeatmapPeakClips(
    heatmap: HeatmapPoint[],
    duration: number,
    title: string,
  ): ClipCandidate[] {
    const cleanTitle = title.split(/[|:-]/)[0].trim() || "Replay Peak";
    const sorted = [...heatmap].sort((a, b) => b.value - a.value);
    const clips: ClipCandidate[] = [];

    for (const point of sorted) {
      const start = Math.max(0, Math.round(point.startTime - 10));
      const end = Math.min(duration > 0 ? Math.round(duration) : start + 45, start + 45);
      if (end - start < 20) continue;

      const overlaps = clips.some(
        (c) => Math.min(c.endTime, end) - Math.max(c.startTime, start) > 15,
      );
      if (overlaps) continue;

      const score = Math.min(9.8, Math.round((7.8 + point.value * 2.0) * 10) / 10);
      clips.push({
        id: crypto.randomUUID(),
        title: `${cleanTitle} - Most Replayed #${clips.length + 1}`,
        hookLine: `Audience Replay Peak (${Math.round(point.value * 100)}% intensity)`,
        startTime: start,
        endTime: end,
        duration: end - start,
        reasoning: `Extracted around a ${Math.round(point.value * 100)}% YouTube viewer replay peak.`,
        viralScore: score,
        tags: ["#shorts", "#viral", "#mostreplayed", "#trending"],
        viralityBreakdown: {
          hook: score,
          flow: 8.6,
          engagement: score,
          payoff: 8.5,
          retentionBoost: Math.round(point.value * 10) / 10,
        },
      });
      if (clips.length >= 5) break;
    }

    return clips;
  }

  private generateDistributedClips(duration: number, title: string): ClipCandidate[] {
    const clips: ClipCandidate[] = [];
    const cleanTitle = title.split(/[|:-]/)[0].trim() || "Viral Clip";

    if (duration <= 60) {
      clips.push({
        id: crypto.randomUUID(),
        title: `${cleanTitle} - Full Reel`,
        hookLine: `Watch ${cleanTitle}`,
        startTime: 0,
        endTime: Math.round(duration),
        duration: Math.round(duration),
        reasoning: "Complete short-form highlight segment.",
        viralScore: 9.0,
        tags: ["#shorts", "#viral", "#trending"],
      });
      return clips;
    }

    const clipSlots = [
      { pctStart: 0.05, duration: 45, label: "Intro Hook", score: 9.2 },
      { pctStart: 0.35, duration: 50, label: "Key Insight", score: 8.8 },
      { pctStart: 0.65, duration: 50, label: "Climax Moment", score: 8.5 },
      { pctStart: 0.82, duration: 40, label: "Grand Finale", score: 8.1 },
    ];

    for (const slot of clipSlots) {
      let start = Math.round(duration * slot.pctStart);
      if (start + slot.duration > duration) {
        start = Math.max(0, Math.round(duration - slot.duration));
      }
      const end = Math.min(Math.round(duration), start + slot.duration);
      const actualDur = end - start;

      if (actualDur >= 20) {
        clips.push({
          id: crypto.randomUUID(),
          title: `${cleanTitle} - ${slot.label}`,
          hookLine: `${cleanTitle} - ${slot.label}`,
          startTime: start,
          endTime: end,
          duration: actualDur,
          reasoning: `High-energy ${slot.label.toLowerCase()} dynamically extracted from video timeline.`,
          viralScore: slot.score,
          tags: ["#shorts", "#viral", "#highlight", "#trending"],
        });
      }
    }

    return clips;
  }
}
