import React from "react";
import { useCurrentFrame, useVideoConfig, interpolate, spring } from "remotion";
import type { CaptionGroup, CaptionOverlayProps, CaptionTheme } from "./types";

const FONT_SIZE = 54;

const KEYWORD_EMOJIS: Record<string, string> = {
  secret: "🤫",
  truth: "💡",
  money: "💰",
  million: "🤑",
  billion: "💎",
  hack: "⚡",
  fire: "🔥",
  crazy: "🤯",
  insane: "🤯",
  stop: "🛑",
  never: "🚫",
  win: "🏆",
  fail: "💀",
  future: "🚀",
  ai: "🤖",
  warning: "⚠️",
  best: "⭐",
  free: "🎁",
  love: "❤️",
};

const THEMES: Record<
  CaptionTheme,
  {
    activeColor: string;
    inactiveColor: string;
    boxBg: string;
    stroke: string;
    scaleEffect?: boolean;
    pillActive?: boolean;
  }
> = {
  hormozi: {
    activeColor: "#FFD700",
    inactiveColor: "#FFFFFF",
    boxBg: "rgba(0, 0, 0, 0.85)",
    stroke:
      "-3px -3px 0 #000, 3px -3px 0 #000, -3px 3px 0 #000, 3px 3px 0 #000, 0 -3px 0 #000, 0 3px 0 #000, -3px 0 0 #000, 3px 0 0 #000",
    scaleEffect: true,
    pillActive: false,
  },
  mrbeast: {
    activeColor: "#22c55e",
    inactiveColor: "#FFFFFF",
    boxBg: "rgba(0, 0, 0, 0.88)",
    stroke:
      "-4px -4px 0 #000, 4px -4px 0 #000, -4px 4px 0 #000, 4px 4px 0 #000, 0 -4px 0 #000, 0 4px 0 #000, -4px 0 0 #000, 4px 0 0 #000",
    scaleEffect: true,
    pillActive: true,
  },
  neon: {
    activeColor: "#22d3ee",
    inactiveColor: "#f472b6",
    boxBg: "rgba(15, 23, 42, 0.92)",
    stroke: "0 0 16px rgba(34, 211, 238, 0.9), 0 0 28px rgba(8, 145, 178, 0.7)",
    scaleEffect: true,
    pillActive: false,
  },
  minimal: {
    activeColor: "#FFFFFF",
    inactiveColor: "rgba(255, 255, 255, 0.6)",
    boxBg: "rgba(0, 0, 0, 0.72)",
    stroke: "0 2px 6px rgba(0,0,0,0.9)",
    scaleEffect: false,
    pillActive: false,
  },
};

function findGroupEmoji(group: CaptionGroup): string | null {
  for (const w of group.words) {
    const clean = w.text.toLowerCase().replace(/[^a-z]/g, "");
    if (KEYWORD_EMOJIS[clean]) {
      return KEYWORD_EMOJIS[clean];
    }
  }
  return null;
}

const CaptionBox: React.FC<{
  group: CaptionGroup;
  frame: number;
  fps: number;
  theme: CaptionTheme;
}> = ({ group, frame, fps, theme }) => {
  const currentTheme = THEMES[theme] || THEMES.hormozi;
  const words = group.words;
  const midpoint = Math.ceil(words.length / 2);
  const line1 = words.slice(0, midpoint);
  const line2 = words.slice(midpoint);

  const boxPop = currentTheme.scaleEffect
    ? spring({
        frame: Math.max(0, frame - group.startFrame),
        fps,
        config: { damping: 14, stiffness: 220, mass: 0.6 },
      })
    : 1;

  const emoji = theme !== "minimal" ? findGroupEmoji(group) : null;

  const renderWord = (word: (typeof words)[0], idx: number) => {
    const isActive = frame >= word.startFrame && frame < word.endFrame;
    const wordScale =
      isActive && currentTheme.scaleEffect
        ? interpolate(
            spring({
              frame: Math.max(0, frame - word.startFrame),
              fps,
              config: { damping: 12, stiffness: 280, mass: 0.4 },
            }),
            [0, 1],
            [1, 1.14],
          )
        : 1;

    return (
      <span
        key={idx}
        style={{
          color: isActive ? currentTheme.activeColor : currentTheme.inactiveColor,
          backgroundColor:
            isActive && currentTheme.pillActive ? "rgba(34, 197, 94, 0.18)" : "transparent",
          padding: isActive && currentTheme.pillActive ? "2px 8px" : "0",
          borderRadius: 8,
          marginRight: 14,
          textShadow: currentTheme.stroke,
          transform: `scale(${wordScale})`,
          display: "inline-block",
        }}
      >
        {word.text.toUpperCase()}
      </span>
    );
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        transform: `scale(${interpolate(boxPop, [0, 1], [0.88, 1])})`,
      }}
    >
      {emoji && (
        <div
          style={{
            fontSize: 64,
            marginBottom: 8,
            filter: "drop-shadow(0 6px 12px rgba(0,0,0,0.65))",
          }}
        >
          {emoji}
        </div>
      )}
      <div
        style={{
          background: currentTheme.boxBg,
          padding: "14px 26px",
          borderRadius: 14,
          display: "inline-flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          boxShadow: "0 12px 30px rgba(0, 0, 0, 0.55)",
          border: "1px solid rgba(255, 255, 255, 0.12)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "center" }}>{line1.map(renderWord)}</div>
        {line2.length > 0 && (
          <div style={{ display: "flex", justifyContent: "center" }}>{line2.map(renderWord)}</div>
        )}
      </div>
    </div>
  );
};

export const CaptionOverlay: React.FC<CaptionOverlayProps> = ({
  groups,
  width,
  height,
  durationInFrames,
  theme = "hormozi",
  hookTitle,
  showProgressBar = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const activeGroup = groups.find((g) => frame >= g.startFrame && frame < g.endFrame);

  // Hook Title banner during the first 3 seconds (0 - 90 frames)
  const showHook = Boolean(hookTitle && frame < 90);
  const hookOpacity = showHook ? interpolate(frame, [0, 10, 75, 90], [0, 1, 1, 0]) : 0;
  const hookScale = showHook ? spring({ frame, fps, config: { damping: 14, stiffness: 180 } }) : 1;

  const progressPct =
    durationInFrames > 0 ? Math.min(100, Math.max(0, (frame / durationInFrames) * 100)) : 0;

  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "'Plus Jakarta Sans', Arial, Helvetica, sans-serif",
        fontWeight: 900,
        fontSize: FONT_SIZE,
        position: "absolute",
        top: 0,
        left: 0,
        backgroundColor: "transparent",
      }}
    >
      {/* Top Retention Progress Bar */}
      {showProgressBar && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 10,
            backgroundColor: "rgba(255, 255, 255, 0.18)",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${progressPct}%`,
              background: "linear-gradient(90deg, #6366f1, #ec4899, #f59e0b)",
              boxShadow: "0 0 14px rgba(236, 72, 153, 0.85)",
            }}
          />
        </div>
      )}

      {/* 3-Second Attention Grabber Hook Banner */}
      {showHook && (
        <div
          style={{
            position: "absolute",
            top: Math.round(height * 0.08),
            left: 56,
            right: 56,
            display: "flex",
            justifyContent: "center",
            opacity: hookOpacity,
            transform: `scale(${interpolate(hookScale, [0, 1], [0.85, 1])})`,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              background:
                "linear-gradient(135deg, rgba(239, 68, 68, 0.96), rgba(249, 115, 22, 0.96))",
              color: "#FFFFFF",
              padding: "16px 32px",
              borderRadius: 16,
              fontSize: Math.round(height * 0.02),
              textAlign: "center",
              boxShadow: "0 14px 34px rgba(0,0,0,0.65)",
              textShadow: "0 2px 4px rgba(0,0,0,0.5)",
              border: "3px solid #FFFFFF",
            }}
          >
            {hookTitle!.toUpperCase()}
          </div>
        </div>
      )}

      {/* Spoken Word Animated Captions */}
      {activeGroup && (
        <div style={{ transform: `translateY(${Math.round(height * 0.07)}px)` }}>
          <CaptionBox group={activeGroup} frame={frame} fps={fps} theme={theme} />
        </div>
      )}
    </div>
  );
};
