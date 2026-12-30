//! "Generate from a recording": the agent decides what to show, sentence by sentence, and the code takes every time
//! from the transcript. The video is fixed, so the words are kept as they were said.

import { isBrandVisual } from "./brand";
import { cameraLine, boundaryLines, renderTimedScript, SHOW_RULE, styleSummary, VISUALS, type PlannedClip, type ScriptContext } from "./prompts";
import { CANVAS, type StyleTemplate, type TranscriptWord } from "./types";

export interface SpokenSentence {
  t: number;
  end: number;
  words: TranscriptWord[];
  text: string;
}

export function spokenSentences(words: TranscriptWord[]): SpokenSentence[] {
  const groups: TranscriptWord[][] = [];
  let group: TranscriptWord[] = [];
  for (const w of words) {
    const prev = group[group.length - 1];
    if (prev && (/[.!?…]["»”')]*$/.test(prev.word) || w.t - prev.end > 0.8 || group.length >= 40)) {
      groups.push(group);
      group = [];
    }
    group.push(w);
  }
  if (group.length) groups.push(group);
  return groups.map((g) => ({ t: g[0].t, end: g[g.length - 1].end, words: g, text: g.map((w) => w.word).join(" ") }));
}

export const RECORDING_SYSTEM = `VLAMAZ_RECORDING
The user already recorded the narration of an animated explainer video (3Blue1Brown style). You get it as
numbered sentences with their times. You decide how to split it into clips and what is animated while each part is said.

Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","from":0,"to":3,
"script":[{"sentence":0,"cue":"a word of that sentence","visual":"bullets","content":"exact text / code / data shown","note":"how it animates and where it goes"}]}]}

Rules:
- "from" and "to" are the numbers of the first and last sentence of the clip. The clips are in order, do not overlap
  and together cover every sentence.
- Aim for clips of 8 to 40 seconds, cut where the topic changes.
- Each step starts when "cue" is said: copy one word of that sentence exactly, or leave "cue" out to start with the sentence.
- Never write times: they come from the recording.
- Show what is being said at that moment. Do not invent facts the narration does not say or imply.
- "visual" is one of: title, text, bullets, table, bar, line, scatter, matrix, neural, tokens, block, link, math,
  code, diff, terminal, browser, stat, callout, timeline, flow, pie, custom.
  For "custom" describe every shape, label and value, where it sits and how it moves.
- Keep titles under 6 words.

${SHOW_RULE}`;

export function recordingPrompt(sentences: SpokenSentence[], o: ScriptContext & { style?: StyleTemplate }): string {
  const lines = sentences.map((s, i) => `[${i}] (${s.t.toFixed(1)}-${s.end.toFixed(1)}s) ${s.text}`);
  return [`CANVAS: ${CANVAS[o.aspect].w}x${CANVAS[o.aspect].h}`, cameraLine(o), ...(o.style ? [styleSummary(o.style)] : []), ...boundaryLines(o), "", "NARRATION:", ...lines].join("\n");
}

const tenth = (n: number) => Math.round(n * 10) / 10;
const plain = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The agent's reply as planned clips that fill the video from start to end. A clip starts in the middle of the pause
 * before its first sentence. Empty = the reply is unusable.
 */
export function normalizeRecording(raw: unknown, sentences: SpokenSentence[], videoSec: number): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr) || !sentences.length) return [];
  const last = sentences.length - 1;
  const index = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= last ? v : null);
  const found = arr
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && index((c as Record<string, unknown>).from) !== null)
    .sort((a, b) => (a.from as number) - (b.from as number))
    .filter((c, i, all) => i === 0 || c.from !== all[i - 1].from);
  if (!found.length) return [];

  const end = Math.max(videoSec, sentences[last].end);
  // only the starts are taken from the reply: the clips then cover everything with no gap and no overlap
  const firsts = found.map((c, i) => (i === 0 ? 0 : (c.from as number)));
  // rounded absolute cuts, not rounded lengths: no drift builds up
  const cuts = [...firsts.map((s, i) => (i === 0 ? 0 : tenth((sentences[s - 1].end + Math.max(sentences[s - 1].end, sentences[s].t)) / 2))), tenth(end)];

  return found.map((c, i) => {
    const first = firsts[i];
    const final = i + 1 < firsts.length ? firsts[i + 1] - 1 : last;
    const durationSec = tenth(cuts[i + 1] - cuts[i]);
    const speech = sentences
      .slice(first, final + 1)
      .map((s) => s.text)
      .join(" ");
    const steps = (Array.isArray(c.script) ? (c.script as Record<string, unknown>[]) : [])
      .filter((s) => s && typeof s === "object" && typeof s.content === "string" && s.content.trim())
      .map((s) => {
        const at = index(s.sentence);
        const sentence = sentences[at === null ? first : Math.min(final, Math.max(first, at))];
        const cue = typeof s.cue === "string" ? plain(s.cue) : "";
        const word = cue ? sentence.words.find((w) => plain(w.word) === cue) : undefined;
        const name = typeof s.visual === "string" ? s.visual.toLowerCase() : "";
        return {
          from: tenth(Math.max(0, Math.min((word ?? sentence).t - cuts[i], durationSec))),
          to: durationSec,
          visual: VISUALS.has(name) || isBrandVisual(name) ? name : "custom",
          content: (s.content as string).replace(/\r\n/g, "\n").replace(/^\s*\n|\s+$/g, ""),
          note: typeof s.note === "string" ? s.note.trim() : "",
        };
      })
      .sort((a, b) => a.from - b.from)
      .slice(0, 40);
    // a step lasts until the next one that starts later
    for (const step of steps) step.to = steps.find((s) => s.from > step.from)?.from ?? durationSec;
    if (!steps.length) steps.push({ from: 0, to: durationSec, visual: "text", content: speech, note: "" });
    return {
      title: (typeof c.title === "string" && c.title.trim()) || `Clip ${i + 1}`,
      speech,
      idea: renderTimedScript(steps),
      durationSec,
    };
  });
}
