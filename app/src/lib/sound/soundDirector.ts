/**
 * The sound director: one model call per clip, during "Add Effects" only. It reads the clip's script and code and says
 * which sound each repeated run gets, which moments need a sound of their own, and which sounds are missing. Its reply
 * is untrusted: everything is checked and capped here, and saved as plain data on the clip.
 */
import { en } from "@/i18n/en";
import { extractJson } from "../clip";
import type { Clip, ComponentInfo, CueTimes, LibraryItem } from "../types";
import { SOUNDS, soundName, type DirectedCue, type DirectedSeries, type Diagnostic, type MissingSound, type SceneEventDecl, type SeriesDecl, type SoundDirection, type SoundName } from "./schema";

const MAX_CUES = 120;
const MAX_COUNT = 40;
const MAX_MISSING = 12;
const MAX_CODE = 90_000;

export interface DirectorClip {
  /** A cut clip: the second of the animation its times start at. */
  shownFrom?: number;
  clipId: string;
  name: string;
  /** Seconds. */
  duration: number;
  script: string;
  prompt: string;
  idea: string;
  html: string;
  components: ComponentInfo[];
  at: CueTimes;
  events: SceneEventDecl[];
  series: SeriesDecl[];
}

/** Changes when the clip or its script does: only then is the director asked again. */
export function directionSig(clip: Clip): string {
  const text = [clip.script, clip.prompt, clip.idea].join("\u0000");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `2|${clip.versions[clip.current]?.id}|${(h >>> 0).toString(36)}`;
}

export const needsDirection = (clip: Clip): boolean => clip.sfx?.direction?.sig !== directionSig(clip);

export const DIRECTOR_SOUND_SYSTEM = [
  "VLAMAZ_SOUND:direct",
  "You are the sound director of a short animated explainer. You get its script, its code and what was measured while it played. You decide what is heard and when.",
  "Rules:",
  "- Sound what is SEEN, literally and modestly: a torn page tears, something dropped thuds, dust puffs, a bite chomps. No boings, no stingers, no music.",
  "- Work through the code from start to end, action by action: every entrance that matters, every turn, hit, tear, pop, slide and repetition. Each one not covered by a declared event or a series needs its own cue, also when the repetitions are uneven (three quick page turns and then a slow fourth).",
  "- A clip that moves a lot needs many cues. Declared events cover only their own moment, never the repetitions after it.",
  "- SERIES are things that repeat item by item (boxes appearing, pages flipping, things moving one after another, a counter, a pointer's stops). Their item times are already measured: pick one sound per series id; null only for pure decoration or an exact duplicate of another series. Every item of a series you give a sound gets it; never list those items again in cues.",
  "- cues are moments no series covers, above all the actions the script describes. Read the exact times from the code. For a continuous run that no series covers (something drawn on a canvas, a gag) give from, to and count instead of at.",
  "- Declared events already sound; do not repeat them.",
  "- Use only the listed sound names. When none fits, use the closest one and describe the better sound in missing, with the same key on the cue or series.",
  "Reply with ONE ```json block and nothing else:",
  '{"series":{"<series id>":{"sound":"flip","what":"a page turns"}},"cues":[{"at":3.2,"sound":"thud","what":"the word slams down","x":0.5},{"from":14.5,"to":16,"count":8,"sound":"iterate","what":"the counter runs"}],"missing":[{"key":"bone-rattle","name":"Bone rattle","description":"...","character":"...","seconds":0.4,"search":"bones rattle","standIn":"rattle"}]}',
  '"at", "from" and "to" are seconds into this clip. "x" is 0 (left) to 1 (right). "what" is a few words saying what happens on screen.',
].join("\n");

const oneLine = (s: string, max: number) => s.replace(/[|\s]+/g, " ").trim().slice(0, max);
const sec = (t: number) => String(Math.round(t * 100) / 100);
const use = (name: SoundName) => (en as Record<string, string>)[`fx.use.${name}`] ?? name;

export function directorPrompt(clip: DirectorClip, uploads: LibraryItem[], notes = ""): string {
  const d = clip.duration;
  const block = (title: string, body: string) => (body.trim() ? ["", title, body.trim()] : []);
  // embedded pictures and fonts say nothing about timing
  const code = clip.html.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]{200,}/g, "data:…").slice(0, MAX_CODE);
  return [
    `CLIP ${oneLine(clip.name, 80)}, ${sec(d)} seconds`,
    ...(clip.shownFrom ? [`This clip was cut: second 0 here is second ${sec(clip.shownFrom)} of the animation in the code.`] : []),
    ...block("SOUND DIRECTION", oneLine(notes, 1200)),
    "",
    "SOUNDS",
    ...SOUNDS.map((s) => `${s}: ${use(s)}`),
    ...block("THE USER'S OWN RECORDINGS (played instead of the built-in sound of that name)", uploads.flatMap((u) => (u.category ? [`${u.category}: ${oneLine(u.name, 60)}`] : [])).join("\n")),
    ...block("THE VIDEO'S SCRIPT", (clip.script ?? "").slice(0, 20_000)),
    ...block("THIS CLIP'S PART OF THE SCRIPT", clip.prompt.slice(0, 8_000)),
    ...block("THE ANIMATION SCRIPT", clip.idea.slice(0, 20_000)),
    ...block(
      "COMPONENTS (id|type|name|appears|leaves)",
      clip.components.flatMap((c) => (clip.at[c.id] ? [`${c.id}|${c.type}|${oneLine(c.name, 40)}|${sec(clip.at[c.id][0])}|${clip.at[c.id][1] == null ? "-" : sec(clip.at[c.id][1]!)}`] : [])).join("\n"),
    ),
    ...block("DECLARED EVENTS", clip.events.map((e) => `${sec(e.at * d)}|${e.type}|${e.id}`).join("\n")),
    ...block(
      "SERIES (id|kind|component|label|times)",
      clip.series.map((s) => `SERIES ${s.id}|${s.kind}|${s.component ?? "-"}|${oneLine(s.label, 40)}|${s.items.map((i) => sec(i.at * d)).join(" ")}`).join("\n"),
    ),
    ...block("THE CLIP'S CODE", code),
  ].join("\n");
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const slug = (v: unknown) =>
  str(v, 60)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const known = (v: unknown, missing: MissingSound[]) => {
  const key = slug(v);
  return missing.some((m) => m.key === key) ? key : undefined;
};

/** The moments of a reply, checked. A run (`from`, `to`, `count`) becomes its single moments. `d`: the clip's seconds. */
export function readCues(list: unknown[], d: number, missing: MissingSound[], skip: (id: string, message: string) => void): DirectedCue[] {
  const cues: DirectedCue[] = [];
  const ids = new Set<string>();
  for (const [n, item] of list.slice(0, MAX_CUES).entries()) {
    const c = obj(item);
    const key = known(c.missing, missing);
    const sound = soundName(c.sound) ?? (key ? missing.find((m) => m.key === key)!.standIn : undefined);
    if (!sound) {
      skip(`cue ${n + 1}`, `unknown sound ${str(c.sound, 30)}`);
      continue;
    }
    const from = num(c.from);
    const to = num(c.to);
    const run = from != null && to != null && to > from;
    const count = run ? Math.max(2, Math.min(MAX_COUNT, Math.round(num(c.count) ?? 2))) : 1;
    const x = num(c.x);
    let added = 0;
    for (let i = 0; i < count && cues.length < MAX_CUES; i++) {
      const at = run ? from + ((to - from) * i) / (count - 1) : num(c.at);
      if (at == null || at < 0 || at >= d) continue;
      const id = `${sound}@${at.toFixed(2)}`;
      if (ids.has(id)) continue;
      ids.add(id);
      cues.push({ id, at: at / d, sound, what: str(c.what, 60), ...(x != null && { x: Math.max(0, Math.min(1, x)) }), ...(key && { missing: key }), ...(run && { run: `run${n}` }) });
      added++;
    }
    if (!added) skip(`cue ${n + 1}`, "outside the clip");
  }
  return cues;
}

/** Null when the reply is not usable at all. Single bad entries are dropped and noted. */
export function parseDirection(reply: string, clip: DirectorClip, sig: string): SoundDirection | null {
  const raw = obj(extractJson(reply));
  if (!Array.isArray(raw.cues) && !raw.series) return null;
  const d = clip.duration;
  const diagnostics: Diagnostic[] = [];
  const skip = (id: string, message: string) => diagnostics.length < 20 && diagnostics.push({ clipId: clip.clipId, id: id.slice(0, 40), message });

  const missing: MissingSound[] = [];
  for (const item of Array.isArray(raw.missing) ? raw.missing : []) {
    if (missing.length >= MAX_MISSING) break;
    const m = obj(item);
    const key = slug(m.key ?? m.name);
    if (!key || missing.some((x) => x.key === key)) continue;
    missing.push({
      key,
      name: str(m.name, 60) || key,
      description: str(m.description, 300),
      character: str(m.character, 200),
      seconds: Math.max(0.05, Math.min(3, num(m.seconds) ?? 0.3)),
      search: str(m.search, 120),
      standIn: soundName(m.standIn) ?? "appear",
    });
  }
  const series: DirectedSeries[] = [];
  for (const [id, value] of Object.entries(obj(raw.series))) {
    if (!clip.series.some((s) => s.id === id)) {
      skip(id, "unknown series");
      continue;
    }
    const s = obj(value);
    const key = known(s.missing, missing);
    const sound = soundName(s.sound) ?? (key ? missing.find((m) => m.key === key)!.standIn : null);
    if (!sound && s.sound != null) {
      skip(id, `unknown sound ${str(s.sound, 30)}`);
      continue;
    }
    series.push({ id, sound: value === null ? null : sound, what: str(s.what, 60), ...(key && { missing: key }) });
  }

  const cues = readCues(Array.isArray(raw.cues) ? raw.cues : [], d, missing, skip);
  return { sig, cues, series, missing, ...(diagnostics.length && { diagnostics }) };
}
