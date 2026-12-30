//! Subtitles of the camera videos: which words each clip shows and when, how they look, and the room kept for them.
//! Times come from the video's transcript, so they follow trims, chains and moved clips. Pure functions.

import type { CaptionLine, CaptionLook, Captions, CaptionWord } from "../../../motion-sdk/src/captions";
import { alignWords } from "./align";
import { cameraRuns, clipCameraParts, type ClipCamera } from "./camera";
import { totalDuration } from "./timeline";
import { CANVAS, type Aspect, type BanArea, type LibraryItem, type Project, type StyleTemplate, type Subtitles, type TranscriptWord } from "./types";

/** Font size in canvas px, and the longest line that still fits on one row. */
const SIZES: Record<Aspect, { s: number; m: number; l: number; chars: number }> = {
  "16:9": { s: 42, m: 54, l: 66, chars: 42 },
  "1:1": { s: 40, m: 48, l: 58, chars: 30 },
  "9:16": { s: 44, m: 56, l: 68, chars: 26 },
};

/** Fraction of the canvas height between the line and its edge: vertical videos have app controls over the bottom. */
const EDGE: Record<Aspect, number> = { "16:9": 0.05, "1:1": 0.05, "9:16": 0.14 };

const lineHeight = (size: number) => size * 1.6;

export const DEFAULT_SUBTITLES: Subtitles = { on: false, position: "bottom", size: "m" };

/** The area graphics and the camera slot must leave empty; null when subtitles are off. */
export function subtitleBand(project: Pick<Project, "aspect" | "subtitles">): BanArea | null {
  const subs = project.subtitles;
  if (!subs?.on) return null;
  const { h: H } = CANVAS[project.aspect];
  const h = lineHeight(SIZES[project.aspect][subs.size]) / H;
  const y = subs.pos ? Math.max(0, Math.min(1 - h, subs.pos.y - h / 2)) : subs.position === "top" ? EDGE[project.aspect] : 1 - EDGE[project.aspect] - h;
  return { id: "subtitles", x: 0.04, y, w: 0.92, h };
}

export function captionLook(style: StyleTemplate | undefined, aspect: Aspect, subs: Subtitles): CaptionLook {
  const palette = style?.global.palette ?? {};
  return {
    font: style?.global.font.body ?? "sans-serif",
    color: "#ffffff",
    accent: palette.accent ?? "#3B82F6",
    background: "rgba(0,0,0,0.62)",
    size: SIZES[aspect][subs.size],
    edge: subs.position,
    offset: Math.round(CANVAS[aspect].h * EDGE[aspect]),
    ...(subs.pos && { pos: { x: Math.round(subs.pos.x * CANVAS[aspect].w), y: Math.round(subs.pos.y * CANVAS[aspect].h) } }),
  };
}

/** A shown word and the transcript word it came from. */
export type SourcedWord = CaptionWord & { src: { itemId: string; i: number } };

/** The words a clip's videos say during it, in seconds into the clip. */
export function clipWords(parts: ClipCamera[], script: string): SourcedWord[] {
  const out: SourcedWord[] = [];
  for (const part of parts) {
    const heard = part.run.item.transcript?.words;
    if (!heard?.length) continue;
    const to = part.srcStart + part.length;
    // same length and order as `heard`, so `i` is the word's place in the transcript
    for (const [i, w] of alignWords(heard, script).entries()) {
      // a word belongs to the clip where most of it is said
      const mid = (w.t + w.end) / 2;
      if (mid < part.srcStart || mid >= to) continue;
      const at = (s: number) => part.offset + Math.max(0, Math.min(s - part.srcStart, part.length));
      out.push({ t: at(w.t), end: at(w.end), word: w.word, src: { itemId: part.run.item.id, i } });
    }
  }
  return out;
}

/** A pause this long starts a new line. */
const PAUSE = 0.5;
/** A line stays up through a silence shorter than this, else it goes a moment after its last word. */
const HOLD = 0.8;

export function captionLines(words: CaptionWord[], maxChars: number, duration: number): CaptionLine[] {
  const groups: CaptionWord[][] = [];
  let group: CaptionWord[] = [];
  let chars = 0;
  for (const w of words) {
    const prev = group[group.length - 1];
    const ends = prev && (/[.!?…]["»”')]*$/.test(prev.word) || (/[,;:]$/.test(prev.word) && chars > maxChars / 2));
    if (prev && (ends || w.t - prev.end > PAUSE || chars + 1 + w.word.length > maxChars)) {
      groups.push(group);
      group = [];
    }
    chars = group.length ? chars + 1 + w.word.length : w.word.length;
    group.push(w);
  }
  if (group.length) groups.push(group);
  return groups.map((g, i) => {
    const last = g[g.length - 1].end;
    const next = groups[i + 1]?.[0].t ?? Infinity;
    const end = next - last < HOLD ? next : last + 0.4;
    return { t: g[0].t, end: Math.min(end, duration), words: g };
  });
}

/** Per clip: what its subtitles show. Null = none (subtitles off, no camera, or nothing said or transcribed). */
export function projectCaptions(project: Project, style: StyleTemplate | undefined): (Captions | null)[] {
  const subs = project.subtitles;
  if (!subs?.on || !project.cameraEnabled) return project.clips.map(() => null);
  const parts = clipCameraParts(project.clips, cameraRuns(project.clips, project.library));
  const script = project.clips.map((c) => c.prompt).join("\n");
  const look = captionLook(style, project.aspect, subs);
  return project.clips.map((c, i) => {
    const lines = captionLines(clipWords(parts[i], script), SIZES[project.aspect].chars, c.durationSec);
    return lines.length ? { lines, look } : null;
  });
}

/** One line of the subtitles, as the editor lists it. */
export interface CaptionBlock {
  id: string;
  /** Timeline seconds it comes up at. */
  at: number;
  text: string;
  /** The transcript words it shows: per video, the first and last index and the words as shown. */
  sources: { itemId: string; from: number; to: number; words: string[] }[];
}

/** Every subtitle line of the project, in timeline order. */
export function captionBlocks(project: Project): CaptionBlock[] {
  return projectCaptions(project, undefined).flatMap((captions, c) => {
    const start = totalDuration(project.clips.slice(0, c));
    return (captions?.lines ?? []).map((line, n) => {
      const sources: CaptionBlock["sources"] = [];
      for (const w of line.words as SourcedWord[]) {
        const last = sources[sources.length - 1];
        if (last?.itemId === w.src.itemId) {
          last.to = w.src.i;
          last.words.push(w.word);
        } else sources.push({ itemId: w.src.itemId, from: w.src.i, to: w.src.i, words: [w.word] });
      }
      return { id: `${project.clips[c].id}:${n}`, at: start + line.t, text: line.words.map((w) => w.word).join(" "), sources };
    });
  });
}

/**
 * The library with the edited lines written into the videos' transcripts. An empty text removes the line's words.
 * A line over two videos gives each as many words as it had, and the rest to the last one.
 */
export function editTranscripts(library: LibraryItem[], edits: { block: CaptionBlock; text: string }[]): LibraryItem[] {
  const changes = edits.flatMap(({ block, text }) => {
    const tokens = text.split(/\s+/).filter(Boolean);
    return block.sources.map((source, k) => {
      const take = k === block.sources.length - 1 ? tokens.length : source.words.length;
      return { ...source, text: tokens.splice(0, take).join(" ") };
    });
  });
  return library.map((item) => {
    const mine = changes.filter((c) => c.itemId === item.id).sort((a, b) => b.from - a.from);
    if (!item.transcript || !mine.length) return item;
    const words = item.transcript.words.slice();
    // from the end, so the indices before stay true
    let done = Infinity;
    for (const change of mine) {
      // the same footage in two clips: one of the two edits wins
      if (change.to >= done) continue;
      done = change.from;
      const heard = words.slice(change.from, change.to + 1).map((w, i): TranscriptWord => ({ ...w, word: change.words[i] ?? w.word }));
      const next = /[\p{L}\p{N}]/u.test(change.text) ? alignWords(heard, change.text, true).map((w) => ({ ...w, fixed: true })) : [];
      words.splice(change.from, change.to - change.from + 1, ...next);
    }
    return { ...item, transcript: { ...item.transcript, words } };
  });
}
