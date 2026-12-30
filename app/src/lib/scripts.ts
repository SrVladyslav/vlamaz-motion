//! Video scripts of the Script generator: the narration of a whole video in timed blocks, each with an
//! animation direction. Pure code: the types, what the models are asked and how their replies are applied.

import { extractJson } from "./clip";

export type ScriptMode = "generator" | "formatter";
export const SCRIPT_MODES: readonly ScriptMode[] = ["generator", "formatter"];

export interface ScriptSentence {
  id: string;
  text: string;
}

export interface ScriptBlock {
  id: string;
  title: string;
  /** Seconds from the start of the video. */
  from: number;
  to: number;
  /** What is animated while the sentences are said. */
  direction: string;
  sentences: ScriptSentence[];
}

export interface ScriptDoc {
  id: string;
  title: string;
  /** How it was first written; "regenerate" runs this again on `source`. */
  mode: ScriptMode;
  /** The idea (generator) or the narration (formatter) the user first sent. */
  source: string;
  createdAt: number;
  updatedAt: number;
  blocks: ScriptBlock[];
}

export type ScriptMeta = Omit<ScriptDoc, "title" | "blocks">;

// ---------------------------------------------------------------- selection

/** What selecting a block selects: its sentences, or the block itself when nothing is said in it. */
export const unitsOf = (b: ScriptBlock): string[] => (b.sentences.length ? b.sentences.map((s) => s.id) : [b.id]);

export type BlockSelection = "all" | "some" | "none";

export function blockSelection(b: ScriptBlock, selected: readonly string[]): BlockSelection {
  const units = unitsOf(b);
  const n = units.filter((u) => selected.includes(u)).length;
  return n === 0 ? "none" : n === units.length ? "all" : "some";
}

export const toggleUnit = (selected: readonly string[], id: string): string[] =>
  selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];

export function toggleBlockUnits(selected: readonly string[], b: ScriptBlock): string[] {
  const units = unitsOf(b);
  const rest = selected.filter((x) => !units.includes(x));
  return blockSelection(b, selected) === "all" ? rest : [...rest, ...units];
}

// ---------------------------------------------------------------- normalising

const tenth = (n: number) => Math.round(n * 10) / 10;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const seconds = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN);
/** About 150 spoken words per minute, never shorter than a glance. */
const spokenSeconds = (sentences: string[]) => Math.max(3, tenth(sentences.join(" ").split(/\s+/).filter(Boolean).length / 2.5));

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((s) => text(s)).filter(Boolean) : text(v) ? [text(v)] : []);

/** A new id with this prefix that nothing in the blocks uses. */
function idMaker(blocks: ScriptBlock[], prefix: "s" | "b"): () => string {
  const used = prefix === "b" ? blocks.map((b) => b.id) : blocks.flatMap((b) => b.sentences.map((s) => s.id));
  let n = used.reduce((max, id) => Math.max(max, Number(id.slice(1)) || 0), 0);
  return () => `${prefix}${++n}`;
}

/** Validates a full script reply. Null when there is nothing usable in it. */
export function normalizeScript(raw: unknown, meta: ScriptMeta, fallbackTitle: string): ScriptDoc | null {
  const reply = raw as { title?: unknown; blocks?: unknown } | null;
  if (!reply || !Array.isArray(reply.blocks)) return null;
  const parsed = reply.blocks
    .filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
    .map((b) => ({ title: text(b.title), direction: text(b.direction), sentences: strings(b.sentences), from: seconds(b.from), to: seconds(b.to) }))
    .filter((b) => b.sentences.length || b.direction)
    .map((b, i) => ({ ...b, order: Number.isFinite(b.from) ? b.from : i }))
    .sort((a, b) => a.order - b.order)
    .slice(0, 200);
  if (!parsed.length) return null;
  let end = 0;
  let sentence = 0;
  const blocks = parsed.map((b, i): ScriptBlock => {
    const from = tenth(Math.max(end, Number.isFinite(b.from) ? b.from : end));
    const length = Number.isFinite(b.to) && b.to > b.from ? b.to - (Number.isFinite(b.from) ? b.from : from) : spokenSeconds(b.sentences);
    end = tenth(from + Math.max(0.5, length));
    return { id: `b${i + 1}`, title: b.title, direction: b.direction, from, to: end, sentences: b.sentences.map((s) => ({ id: `s${++sentence}`, text: s })) };
  });
  return { ...meta, title: text(reply.title) || fallbackTitle, blocks };
}

/** Letters and digits only, so punctuation, quotes and line breaks do not count as a change of words. */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Formatter check: the sentences are the narration, word for word and in order. */
export const keepsWords = (source: string, doc: ScriptDoc): boolean => bare(source) === bare(doc.blocks.flatMap((b) => b.sentences.map((s) => s.text)).join(" "));

// ---------------------------------------------------------------- changes

export interface Revision {
  doc: ScriptDoc;
  /** The selection, carried over to what replaced the selected parts. */
  selected: string[];
}

/**
 * Applies a change reply. Without a selection the reply is a whole new script. With one, only the selected
 * blocks and sentences are taken from it: whatever else the model returned is ignored, so the rest of the
 * script cannot change. Null when the reply has nothing that applies.
 */
export function applyRevision(doc: ScriptDoc, raw: unknown, selected: readonly string[]): Revision | null {
  if (!selected.length) {
    const next = normalizeScript(raw, doc, doc.title);
    return next && { doc: next, selected: [] };
  }
  const reply = raw as { blocks?: unknown; sentences?: unknown } | null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  const blockEdits = new Map(list(reply?.blocks).map((b) => [text(b.id), b]));
  const sentenceEdits = new Map(list(reply?.sentences).map((s) => [text(s.id), s]));
  const newSentence = idMaker(doc.blocks, "s");
  const out: string[] = [];
  let applied = false;
  /** How far the blocks after a resized one move, so they neither overlap it nor leave a gap. */
  let shift = 0;

  const blocks = doc.blocks.map((b): ScriptBlock => {
    const state = blockSelection(b, selected);
    const moved = { ...b, from: tenth(b.from + shift), to: tenth(b.to + shift) };
    if (state === "all") {
      const edit = blockEdits.get(b.id);
      if (!edit) {
        out.push(...unitsOf(b));
        return moved;
      }
      applied = true;
      const texts = Array.isArray(edit.sentences) ? strings(edit.sentences) : b.sentences.map((s) => s.text);
      const asked = seconds(edit.to) - seconds(edit.from);
      const length = asked > 0 ? Math.max(0.5, tenth(asked)) : tenth(b.to - b.from);
      shift = tenth(shift + length - (b.to - b.from));
      const next: ScriptBlock = {
        id: b.id,
        title: text(edit.title) || b.title,
        direction: typeof edit.direction === "string" ? edit.direction.trim() : b.direction,
        from: moved.from,
        to: tenth(moved.from + length),
        sentences: texts.map((t, i) => ({ id: b.sentences[i]?.id ?? newSentence(), text: t })),
      };
      out.push(...unitsOf(next));
      return next;
    }
    if (state === "none") return moved;
    const sentences = b.sentences.flatMap((s) => {
      if (!selected.includes(s.id)) return [s];
      const edit = sentenceEdits.get(s.id);
      if (!edit || (!Array.isArray(edit.texts) && !text(edit.text))) {
        out.push(s.id);
        return [s];
      }
      applied = true;
      const texts = Array.isArray(edit.texts) ? strings(edit.texts) : [text(edit.text)];
      return texts.map((t, i) => {
        const id = i === 0 ? s.id : newSentence();
        out.push(id);
        return { id, text: t };
      });
    });
    return { ...moved, sentences };
  });
  return applied ? { doc: { ...doc, blocks }, selected: out } : null;
}

// ---------------------------------------------------------------- text and files

export const scriptLength = (doc: ScriptDoc): number => doc.blocks.reduce((max, b) => Math.max(max, b.to), 0);

export const timeRange = (b: ScriptBlock): string => `${tenth(b.from)}-${tenth(b.to)}s`;

export const narration = (b: ScriptBlock): string => b.sentences.map((s) => s.text).join(" ");

/** Only what is said aloud, one paragraph per block (for a teleprompter). */
export const spokenText = (doc: ScriptDoc): string => doc.blocks.map(narration).filter(Boolean).join("\n\n");

/** The script as the "Manual" prompt box takes it. */
export function renderScriptText(doc: ScriptDoc): string {
  const blocks = doc.blocks.map((b) => {
    const head = `[${timeRange(b)} | ${[b.title, b.direction].filter(Boolean).join(": ").replace(/\s*\n\s*/g, " ")}]`;
    return b.sentences.length ? `${head}\n"${narration(b)}"` : head;
  });
  return [doc.title, ...blocks].join("\n\n");
}

/** `[0-3s | Title: direction]`, as `renderScriptText` writes it (also `[0s-3s: direction]`). */
const RANGE = String.raw`\[\s*(\d+(?:\.\d+)?)\s*s?\s*[-–—]\s*(\d+(?:\.\d+)?)\s*s?`;
const HEAD_START = new RegExp(`^${RANGE}\\s*(?:[|:\\]])`);
const HEAD = new RegExp(`^${RANGE}\\s*(?:[|:]\\s*(.*))?\\]\\s*(.*)$`);

/** A pasted script with its animation directions, or null when it has no timed block. */
export function parseScriptText(pasted: string, meta: ScriptMeta, fallbackTitle: string): ScriptDoc | null {
  const lines = pasted.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  let title = "";
  const blocks: { title: string; direction: string; from: number; to: number; said: string[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (HEAD_START.test(line)) {
      // a heading wrapped over several lines
      while (!HEAD.test(line) && i + 1 < lines.length && lines[i + 1]) line += ` ${lines[++i]}`;
    }
    const head = HEAD.exec(line);
    if (head) {
      const [, from, to, rest = "", after] = head;
      const colon = rest.indexOf(": ");
      blocks.push({ title: (colon < 0 ? rest : rest.slice(0, colon)).trim(), direction: colon < 0 ? "" : rest.slice(colon + 2).trim(), from: Number(from), to: Number(to), said: after ? [after] : [] });
    } else if (line) {
      if (blocks.length) blocks[blocks.length - 1].said.push(line);
      else title ||= line.replace(/^#+\s*/, "").slice(0, 120);
    }
  }
  const raw = blocks.map((b) => {
    const said = b.said.join(" ").replace(/^["“«]\s*|\s*["”»]$/g, "");
    return { title: b.title, direction: b.direction, from: b.from, to: b.to, sentences: said.split(/(?<=[.!?…])\s+/).filter(Boolean) };
  });
  // a block with only a title still says what is shown
  return normalizeScript({ title, blocks: raw.map((b) => (b.sentences.length || b.direction ? b : { ...b, title: "", direction: b.title })) }, meta, fallbackTitle);
}

/** A script file from disk, or null when it is not one (opened projects are untrusted). */
export function hydrateScript(json: string): ScriptDoc | null {
  try {
    const d = JSON.parse(json) as ScriptDoc;
    const ok =
      /^[A-Za-z0-9_-]{1,64}$/.test(d.id) &&
      typeof d.title === "string" &&
      Array.isArray(d.blocks) &&
      d.blocks.every((b) => typeof b.id === "string" && Number.isFinite(b.from) && Number.isFinite(b.to) && Array.isArray(b.sentences) && b.sentences.every((s) => typeof s.id === "string" && typeof s.text === "string"));
    if (!ok) return null;
    return {
      ...d,
      mode: d.mode === "formatter" ? "formatter" : "generator",
      source: text(d.source),
      createdAt: Number(d.createdAt) || 0,
      updatedAt: Number(d.updatedAt) || 0,
      blocks: d.blocks.map((b) => ({ ...b, title: text(b.title), direction: text(b.direction) })),
    };
  } catch {
    return null;
  }
}

export const parseScriptReply = (reply: string): unknown => extractJson(reply);

// ---------------------------------------------------------------- prompts

const SHAPE = `{"title":"short title of the video","blocks":[{"title":"short name","from":0,"to":6,"direction":"what is animated and how","sentences":["One spoken sentence.","Another one."]}]}`;

const COMMON = `- "from" and "to" are seconds from the start of the video. Blocks follow each other with no gaps or overlaps.
- Time each block for its narration (about 150 spoken words per minute) and for reading what appears.
- "direction" is a concrete animation idea for an explainer in the 3Blue1Brown style: what appears (code window, table, chart, block diagram, linked list with moving pointers, equation...), with which content, and how it moves.
- "direction" shows, it does not transcribe: an animation of what is said (diagram, chart, a drawn scene), never the sentences written on screen. Text or bullet points only for specific things named (a list, names, numbers, terms). When the sentences use a comparison or an everyday situation, draw it as an animated scene.
- One idea per block, usually 4 to 15 seconds. Keep titles under 6 words.
- Each entry of "sentences" is exactly one sentence.
- Write in the language of the user's text.
Reply with exactly ONE fenced \`\`\`json block and nothing else.`;

/** The "punchline scripts" style: a question that is answered at the end and loops back, told with humour. */
const PUNCHLINE_RULES = `- Punchline style, made to hold the viewer every second:
  1. Question (first 3 seconds): the first sentence is a question of at most 8 words about the exact thing the video explains. No greeting, no "in this video", no generic teaser that could open any video. The first block's animation shows that thing, already moving.
  2. Story: go straight into a short everyday situation where the viewer meets this thing, so they ask themselves why they never wondered about it.
  3. Build: each block answers a little and opens the next question before closing its own. Hold the real answer back.
  4. Answer (end): the last block answers the opening question, and its last words lead straight back into that question when the video replays. No summary, no "thanks for watching".
- Be funny:
  - Explain each main idea with a comparison to a familiar everyday scene or object, accurate where it matters.
  - Keep a playful voice, with a funny moment in most blocks: exaggeration, a relatable reaction, or something going wrong in the comparison.
  - Reuse one main comparison across the video so it builds and pays off at the end, and call back to the opening story there.
  - "direction" draws the comparison too (the object or scene next to the technical diagram), so the joke is seen as well as heard.
  - Put the surprising word at the end of its sentence. Use a rule of three where it fits: two expected, a third that breaks the pattern.
  - The humour comes from the topic itself: no off-topic jokes.
- Short sentences, no filler, speak to "you".
- Be technically correct: every fact is true, no invented statistics or studies, and the opening question really gets answered. Accuracy beats a joke.`;

export const generatorSystem = (punchline: boolean): string => `VLAMAZ_SCRIPT:GENERATE
You write the script of a short explainer video from the user's idea: what the presenter says and what is animated meanwhile.
Reply shape:
${SHAPE}
Rules:
${punchline ? PUNCHLINE_RULES : "- Be technically correct. Start with a hook and end with a clear takeaway."}
${COMMON}`;

export const FORMATTER_SYSTEM = `VLAMAZ_SCRIPT:FORMAT
The user gives you the narration they will say in an explainer video. You split it into timed blocks and give each an animation direction.
Reply shape:
${SHAPE}
Rules:
- The sentences are the user's words, copied EXACTLY and in order: never reword, correct, translate, add or drop a word. All blocks together contain the whole narration once.
- Only "title", "direction" and the timings are yours.
${COMMON}`;

const PUNCHLINE_KEEP = `
- This script is in the punchline style: it opens with a short question about its topic, answers it at the end in words that lead back to the question, and explains with funny everyday comparisons. Keep all of that unless the request says otherwise.`;

export const reviseSystem = (punchline: boolean): string => `VLAMAZ_SCRIPT:REVISE
You change the script of a short explainer video as the user asks. The script is given as JSON: blocks with ids, each with sentences with ids.
If the message has SELECTED ids, change only those, and reply with just the changed parts:
{"blocks":[{"id":"b2","title":"...","from":6,"to":14,"direction":"...","sentences":["..."]}],"sentences":[{"id":"s5","texts":["new sentence"]}]}
- "blocks": one entry for each id of SELECTED BLOCKS, complete, in the shape above.
- "sentences": one entry for each id of SELECTED SENTENCES. "texts" may hold several sentences, or be empty to remove it. Do not change their block's timing or direction.
- Everything not selected is context only: never return it.
If nothing is selected, reply with the whole changed script, keeping every part the request does not touch exactly as it is:
${SHAPE}
${COMMON}${punchline ? PUNCHLINE_KEEP : ""}`;

export const writeUserPrompt = (mode: ScriptMode, source: string): string => `${mode === "formatter" ? "MY NARRATION" : "MY IDEA"}:\n${source.trim()}`;

export function reviseScriptPrompt(doc: ScriptDoc, request: string, selected: readonly string[]): string {
  const full = doc.blocks.filter((b) => blockSelection(b, selected) === "all");
  const sentences = doc.blocks.filter((b) => blockSelection(b, selected) === "some").flatMap((b) => b.sentences.filter((s) => selected.includes(s.id)));
  const scope = [
    ...(full.length ? [`SELECTED BLOCKS: ${full.map((b) => b.id).join(", ")}`] : []),
    ...(sentences.length ? [`SELECTED SENTENCES: ${sentences.map((s) => s.id).join(", ")}`] : []),
  ];
  return [
    ...(doc.mode === "formatter" ? ["The sentences are the presenter's own words: change them only where the request asks for it."] : []),
    `CURRENT SCRIPT:\n\`\`\`json\n${JSON.stringify({ title: doc.title, blocks: doc.blocks })}\n\`\`\``,
    ...(scope.length ? [scope.join("\n")] : []),
    `CHANGE REQUEST:\n${request.trim()}`,
  ].join("\n\n");
}
