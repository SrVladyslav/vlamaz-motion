import { brandClipReference, isBrandVisual } from "./brand";
import reference from "../../../motion-sdk/REFERENCE.md?raw";
import type { Aspect, CameraPlan, ComponentInfo, PromptMode, SlotState, StyleTemplate } from "./types";
import { CANVAS } from "./types";
import type { SlotRule } from "./cameraStyle";
import type { PxRect } from "./banned";
import { cssVar, paletteList } from "./palette";
import { profileOf } from "./sound/profiles";

export const SDK_REFERENCE: string = reference;

export interface ClipPromptOpts {
  aspect: Aspect;
  camera: boolean;
  /** Seconds the clip must last, or null = the model decides ("auto duration"). */
  durationSec: number | null;
  mode: PromptMode;
  style: StyleTemplate;
  /** The camera slot's default size and the proportion every size of it keeps (from Settings > Camera). */
  cameraSlot?: SlotRule;
  /** Areas that must stay empty, in canvas px. */
  banned?: PxRect[];
  /** Where the camera slot starts and ends in this clip. */
  cameraPath?: CameraPlan;
}

/** The banned areas as the models are told about them. */
function bannedList(areas: PxRect[]): string {
  return areas.map((r) => `- x=${r.x}, y=${r.y}, ${r.w}x${r.h} px (x from ${r.x} to ${r.x + r.w}, y from ${r.y} to ${r.y + r.h})`).join("\n");
}

export function bannedRule(areas?: PxRect[]): string {
  if (!areas?.length) return "";
  return `\nBANNED AREAS (hard rule): the user places their own media over these rectangles. No visual, figure, label, link or \`camera\` keyframe may overlap any of them, at any time of the clip. Keep each element's whole box (including its w and h) outside them, and lay the clip out in the space that is left:\n${bannedList(areas)}`;
}

const OUTPUT_RULES = `OUTPUT FORMAT: reply with exactly ONE fenced \`\`\`html code block containing the complete clip
document, and nothing else (no explanation before or after).`;

function header(o: ClipPromptOpts): string {
  const { w, h } = CANVAS[o.aspect];
  return [
    `CANVAS: ${w}x${h}`,
    `CAMERA: ${o.camera ? "ON" : "OFF"}`,
    `DURATION: ${o.durationSec == null ? "AUTO" : o.durationSec}`,
  ].join("\n");
}

export function styleSummary(style: StyleTemplate): string {
  const g = style.global;
  const all = paletteList(style);
  const token = (key: string) => `var(${cssVar(key)})`;
  const list = (secondary: boolean) => all.filter((c) => c.secondary === secondary).map((c) => `- ${token(c.key)} ${c.value}${c.note ? `: ${c.note}` : ""}`);
  const second = list(true);
  const kinds = Object.entries(style.componentColors ?? {})
    .map(([kind, keys]) => [kind, keys.filter((k) => g.palette[k]).map(token)] as const)
    .filter(([, tokens]) => tokens.length)
    .map(([kind, tokens]) => `- ${kind}: ${tokens.join(", ")}`);
  return [
    `STYLE "${style.name}", fonts ${JSON.stringify(g.font)}.`,
    `SOUND (which scene events to declare): ${profileOf(style).notes}`,
    "COLORS (hard rule): use ONLY the style's colors, written as tokens. Never type a hex, rgb() or hsl() value in props or code, unless the user asked for that exact color. The hex values below are only so you can judge contrast.",
    "PRIMARY (the default for everything):",
    ...list(false),
    ...(second.length ? ["SECONDARY (only when the meaning calls for it, such as right and wrong):", ...second] : []),
    `SERIES, for categories: Motion.series(0..${Math.max(0, (g.series?.length ?? 1) - 1)}) = ${(g.series ?? []).join(", ")}.`,
    "MORE CATEGORIES than that (clusters, classes, neighbours): then the secondary colors, then new shades mixed from the tokens, e.g. color-mix(in srgb, var(--cyan) 55%, var(--text)), so that each stays distinct.",
    "These rules also hold for figures you invent (SVG, canvas, 3D). Where CSS variables do not work (canvas, WebGL), read the value from Motion.style().global.palette.accent.",
    ...(kinds.length ? ["COMPONENT COLORS: for these visuals use only the listed colors. They are already their defaults, so leave their color options out unless the script needs a specific one.", ...kinds] : []),
  ].join("\n");
}

function modeRules(mode: PromptMode): string {
  if (mode === "auto") {
    return `MODE: DECLARATIVE. The user message contains an ANIMATION SCRIPT written by a director. Build exactly that:
the same visuals, in the same order, with the same content, and the reveal times given as progress (\`at\`, 0..1) in
the script. Where the script leaves a detail open, choose something sensible and on-brand. Do not add visuals it does not list.`;
  }
  return `MODE: SCRIPT. The user wrote their own script, and the user message gives it to you as an ANIMATION SCRIPT
(what appears and when) plus the SOURCE SCRIPT (the user's own words). Build exactly that: the same visuals, in the same
order, at the given times. Take code, commands, numbers, points, labels and narration from them EXACTLY, character for
character. Times are seconds within the clip; if the DURATION above differs from the script's length, scale them
proportionally. Narration is what the presenter says: do not print it on screen unless the script asks for it. Where no
listed visual can draw what is described, invent the figure (Motion.draw, or plain SVG/HTML with the style tokens).`;
}

function durationRules(d: number | null): string {
  return d == null
    ? "DURATION: choose the length the animation needs, between 4 and 20 seconds."
    : `DURATION: the scene duration MUST be exactly ${d} seconds. Pace the animation to fit it.`;
}

/** The sentence about the slot's size: its default and the one shape it may have. */
export function slotSizeRule(slot: SlotRule): string {
  const r = Math.round(slot.ratio * 1000) / 1000;
  return `SLOT SIZE: the default is ${slot.width}x${slot.height} px and its proportion is ${slot.proportion} (w / h = ${r}). Every \`camera\` keyframe MUST keep exactly that proportion (w = h * ${r}): you may make the slot smaller or bigger for the layout (anywhere from ${slot.minWidth} to ${slot.maxWidth} px wide, for example ${slot.minWidth}x${Math.round(slot.minWidth / slot.ratio)} while a chart needs room, or ${slot.maxWidth}x${Math.round(slot.maxWidth / slot.ratio)} for a full-attention moment), and it may move, but it never changes shape.`;
}

/**
 * The revision request behind "adapt the animation" on a smooth transition: the clip's content makes room for the
 * slot while it glides in (the glide itself is drawn by the SDK; this only moves the content out of its way).
 */
export function glideRevisionRequest(from: SlotState, dur: number): string {
  const r = from.rect;
  const px = (n: number) => Math.round(n);
  return `The camera slot now glides into this clip from the previous clip: it starts at x=${px(r.x)}, y=${px(r.y)}, ${px(r.w)}x${px(r.h)} px (corner radius ${px(from.look.radius)}, border ${px(from.look.borderWidth)} px) and reaches this clip's first \`camera\` keyframe over the first ${dur} s, moving in a straight line (the SDK draws that; do not animate the slot yourself). Re-lay out the animation around it: keep every visual out of the area the slot sweeps on the way, and reveal visuals only once the slot has settled (or place them where the slot never goes). Make the first \`camera\` keyframe the slot's resting place for the opening. Every \`camera\` keyframe must keep the slot's proportion. Change nothing else.`;
}

function cameraPathRule(plan: CameraPlan): string {
  const key = (p: number, r: CameraPlan["from"]) => `{ p: ${p}, x: ${r.x}, y: ${r.y}, w: ${r.w}, h: ${r.h} }`;
  return `\nCAMERA PATH (hard rule): use exactly \`camera: [${key(0, plan.from)}, ${key(1, plan.to)}]\`. It wins over any layout note about where the presenter goes. Lay the clip out around the whole area the slot covers on the way: that spot is different in every clip, so compose each layout for it.`;
}

function cameraRules(on: boolean, slot?: SlotRule, path?: CameraPlan): string {
  return on
    ? `CAMERA: ON. Include \`camera\` keyframes (the presenter's video slot). Keep all content out of the slot. The SDK draws and styles the slot itself (radius and border come from the style template), and the user may move or resize it: never style \`.mo-camera\` yourself.${slot ? `\n${slotSizeRule(slot)}` : ""}${path ? cameraPathRule(path) : ""}`
    : "CAMERA: OFF. Do not include `camera`. Use the whole canvas.";
}

/**
 * What a revision is about: the selected components. A group comes first, followed by its members,
 * so the model sees both the group's own offset and each member.
 */
export type Focus = ComponentInfo[];

/** Custom figures and their parts are not `Motion.visual`s: the clip draws them itself. */
const isCustom = (c: ComponentInfo) => c.type === "custom" || c.type === "part";

const keep = (c: ComponentInfo) =>
  isCustom(c) ? `\`Motion.component(el, { name: "${c.name}" })\`` : `\`name: "${c.name}"\``;

/** Part of a figure that is itself in the list: it is described through the figure. */
const isLocalPart = (c: ComponentInfo, all: Focus) => !!c.local && !!c.group && all.some((x) => x.id === c.group);

function focusRules(focus: Focus): string {
  const groups = focus.filter((c) => c.type === "group");
  const parts = focus.filter((c) => c.type !== "group" && !isLocalPart(c, focus));
  const figures = parts.filter((c) => c.members?.length);
  const reserved = "Do not touch the `_layout`, `_groups`, `_style`, `_order` or `_hidden` props.";
  const common = "Change only what the request asks for: content, size, colors, position, when they appear (their reveal window in render), or remove them if asked. Every other visual, prop and timing must stay exactly as it is.";
  if (groups.length === 0 && parts.length === 1 && figures.length === 1) {
    const f = figures[0];
    const own = focus.filter((c) => c.group === f.id);
    return `\nThe request is about ONE FIGURE only: "${f.name}", a figure the clip draws itself (plain HTML/SVG, not a Motion.visual)${own.length ? `, made of ${own.length} parts` : ""}. ${common} Treat the figure as a whole (for example, "make it bigger" means all its parts, keeping their relative layout). Keep it as one wrapper element with its pieces as direct children, registered with ${keep(f)} (unless you remove it)${f.auto ? "; it has no name in the code yet, so find it by its box and text and register it with that call" : ""}. ${reserved}`;
  }
  if (groups.length === 0 && parts.length === 1) {
    const c = parts[0];
    if (isCustom(c)) {
      return `\nThe request is about ONE COMPONENT only: "${c.name}" (${c.type === "part" ? "one piece of a figure" : "an element"} the clip draws itself, plain HTML/SVG, not a Motion.visual). Change only that element: its content, size, colors, position, when it appears (its reveal window in render), or remove it if asked. Everything else must stay exactly as it is. Keep it registered with ${keep(c)}${c.auto ? " (it has no name in the code yet, so find it by its box and text and register it with that call)" : ""} (unless you remove it). ${reserved}`;
    }
    return `\nThe request is about ONE COMPONENT only: "${c.name}" (a ${c.type} visual, name: "${c.name}"). Change only that component: its content, size, colors, position, when it appears (its reveal window in render), or remove it if asked. Every other visual, prop and timing must stay exactly as it is. Keep ${keep(c)} on it (unless you remove it). ${reserved}`;
  }
  if (groups.length === 1 && parts.every((c) => c.group === groups[0].id)) {
    const g = groups[0];
    return `\nThe request is about ONE GROUP of components only: "${g.name}", made of ${parts.map((c) => `"${c.name}"`).join(", ")}. ${common} Treat the group as a whole (for example, "make it bigger" means all its members, keeping their relative layout). Keep every member's \`name\` (unless you remove it). ${reserved}`;
  }
  return `\nThe request is about THESE COMPONENTS only: ${parts.map((c) => `"${c.name}"`).join(", ")}. ${common} Keep each one's \`name\` (or \`Motion.component\` name for elements the clip draws itself) (unless you remove it). ${reserved}`;
}

/** The stretch of a clip a revision may change the animation in (a range bar). Seconds into the clip. */
export interface TimeWindow {
  from: number;
  to: number;
  duration: number;
  /** When each component shows, one line each, as measured. */
  timing?: string[];
}

const sec = (t: number) => String(Math.round(t * 100) / 100);
const progress = (t: number, w: TimeWindow) => String(Math.round((t / w.duration) * 1000) / 1000);
const span = (w: TimeWindow) => `from ${sec(w.from)} s to ${sec(w.to)} s of ${sec(w.duration)} s (progress p ${progress(w.from, w)} to ${progress(w.to, w)})`;

const windowRule = (w: TimeWindow) =>
  `\nTIME WINDOW (hard rule): the request is about the animation ${span(w)} and nothing else. Inside the window you may add, change or remove animations as the request asks. Before and after it, every frame must look and move exactly as it does now: keep the reveal windows, positions and timings outside it. What you add for the window must not show before it starts, and stays after it ends only if the request asks for that. Keep the duration.`;

export function clipSystemPrompt(o: ClipPromptOpts, revision = false, focus?: Focus | null, window?: TimeWindow): string {
  return [
    "You write one animated explainer clip as a single self-contained HTML file for the Vlamaz Motion app.",
    "The visual style is 3Blue1Brown-like, using the project's style template.",
    "",
    header(o),
    "",
    modeRules(o.mode),
    durationRules(o.durationSec),
    cameraRules(o.camera, o.cameraSlot, o.cameraPath),
    bannedRule(o.banned),
    revision
      ? "\nThis is a REVISION of an existing clip. Change only what the request asks for. Keep the same props structure, the same visuals and the same timing wherever the request does not touch them. Return the complete updated clip." +
        (focus?.length ? focusRules(focus) : "") +
        (window ? windowRule(window) : "")
      : "",
    "",
    styleSummary(o.style),
    "",
    SDK_REFERENCE,
    ...(brandClipReference() ? ["", brandClipReference()] : []),
    "",
    OUTPUT_RULES,
  ].join("\n");
}

export function generateUserPrompt(mode: PromptMode, text: string, idea?: string): string {
  const script = idea?.trim();
  if (mode === "manual") {
    return `ANIMATION SCRIPT:\n${script || text.trim()}\n\nSOURCE SCRIPT (the user's own words; take code, data, numbers and narration from here exactly):\n${text.trim()}`;
  }
  if (!script) return `WHAT THE USER ASKED FOR:\n${text.trim()}\n\n(No animation script was written: choose the visuals that explain this best.)`;
  return `ANIMATION SCRIPT:\n${script}\n\nWHAT THE USER ASKED FOR:\n${text.trim()}`;
}

function describeComponent(c: ComponentInfo): string {
  const lines = [`name: ${c.name}`, `type: ${c.type}`, `current text: ${c.text || "(none)"}`];
  if (c.type === "group") {
    lines.push("this is a GROUP: the user's named set of the components below, moved and resized together; it is not a visual in the code");
    if (c.dx || c.dy) lines.push(`the user moved the whole group by dx=${c.dx}, dy=${c.dy} px (already applied on top of its members' coordinates; fold it into the members' coordinates and keep the clip's _layout and _groups untouched)`);
    if (c.scale !== 1) lines.push(`the user set a group size multiplier ${c.scale} around the group's centre (already applied; fold it into the members' sizes and positions and keep _layout and _groups untouched)`);
    if (c.margin) lines.push(`the user asked to keep the whole group at least ${c.margin}px away from the canvas edges (fold that into the members' positions/sizes)`);
  }
  if (c.type === "custom" || c.type === "part") {
    lines.push(c.type === "part"
      ? `this is ONE PIECE of the figure "${c.group ?? "?"}": an element the clip draws itself (plain HTML/SVG, not a Motion.visual); its offsets are in the figure's own units`
      : `this is an element (or figure) the clip draws itself with plain HTML/SVG, not a Motion.visual${c.members?.length ? `; its ${c.members.length} pieces are direct children` : ""}`);
    if (c.auto) lines.push(`it has no name in the code: find it by its box and text, and register it with Motion.component(el, { name: "${c.name}" }) when you change it`);
  }
  if (c.rect) lines.push(`box on screen now: x=${c.rect.x} y=${c.rect.y} w=${c.rect.w} h=${c.rect.h} (canvas px)`);
  if (c.dx || c.dy) lines.push(`the user dragged it by dx=${c.dx}, dy=${c.dy} px (already applied on top of its coordinates; fold it into the coordinates and keep the clip's _layout untouched)`);
  if (c.scale !== 1) lines.push(`the user set a size multiplier ${c.scale} (applied on top of its size; fold it into the sizes and keep the clip's _layout untouched)`);
  if (c.margin) lines.push(`the user asked to keep it at least ${c.margin}px away from the canvas edges (fold that into its position/size)`);
  if (c.style && Object.keys(c.style).length) lines.push(`the user set these look overrides (applied on top of the clip's own styling; keep the clip's _style untouched and do not undo them): ${JSON.stringify(c.style)}`);
  if (c.from || c.to) lines.push(`link from "${c.from ?? "?"}" to "${c.to ?? "?"}"`);
  return lines.join("\n");
}

export function reviseUserPrompt(html: string, props: unknown, request: string, focus?: Focus | null, window?: TimeWindow, shown?: { from: number; to: number }): string {
  const one = focus?.length === 1;
  const target = focus?.length ? `${one ? "COMPONENT TO CHANGE (only this one)" : "COMPONENTS TO CHANGE (only these)"}:\n${focus.map(describeComponent).join("\n\n")}\n\n` : "";
  const when = window ? `TIME WINDOW TO CHANGE: ${span(window)}.\n${window.timing?.length ? `When each component shows now:\n${window.timing.join("\n")}\n` : ""}\n` : "";
  const cut = shown ? `THE CLIP WAS CUT: only seconds ${sec(shown.from)} to ${sec(shown.to)} of this animation are shown. Put what you add or change where it is seen.\n\n` : "";
  return `${target}${when}${cut}CURRENT CLIP:\n\`\`\`html\n${html}\n\`\`\`\n\nCURRENT PROPS (the user may have edited them; keep their values):\n\`\`\`json\n${JSON.stringify(props, null, 2)}\n\`\`\`\n\nCHANGE REQUEST:\n${request.trim()}`;
}

export function retryUserPrompt(previousHtml: string, problems: string[]): string {
  return `The clip you returned failed validation:\n${problems.map((p) => `- ${p}`).join("\n")}\n\nHere is the clip you returned:\n\`\`\`html\n${previousHtml}\n\`\`\`\n\nFix these problems and return the complete corrected clip.`;
}

// ---------------------------------------------------------------- plan

export const PLAN_SYSTEM = `You split a presenter's script into short animated explainer clips.
Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","speech":"verbatim excerpt of the script for this clip","idea":"what the visual will show and which visual types fit (chart, table, mind map, equation, neural network, tokens, bullet list, code window, terminal, browser, diff, stat, timeline, flow, pie, or a custom figure when none fits...)","durationSec":8}]}

Rules:
- One idea per clip. Prefer 5 to 25 seconds each (about 150 spoken words per minute).
- Cover the whole script, in order. "speech" excerpts are verbatim and consecutive, with nothing dropped or repeated.
- "idea" is concrete: name the visual and what appears in it.
- Keep titles under 6 words.`;

// ---------------------------------------------------------------- director (declarative mode)

/** For every agent that decides what is on screen: animate what is said instead of writing it. */
export const SHOW_RULE = `SHOW, DON'T TRANSCRIBE:
- Animation is the default. What is said becomes a moving picture of it (diagram, chart, code, a drawn scene), not
  text on screen. Every clip has one.
- "title", "text", "bullets" and "callout" are only for specific things the user names: a list of items or points,
  names, numbers, terms, a title, or text they ask to see. They sit beside the animation and are never the whole clip.
  Never turn sentences of narration into text or bullets.
- When the user's words use a comparison or an everyday situation (looking for a name in a phone book, sharing a
  pizza), draw it as an animated scene with "custom", beside the technical diagram: who and what is in it and how it
  changes. If it returns in later clips, describe its characters and objects the same way in each.
- Such scenes are flat doodles: people are stick figures, objects simple outlined drawings, a count is a big number
  with a small icon, a short label an accent pill. In the "custom" step say each figure's pose, mood (happy, sad,
  thinking, surprised), what it holds and how these change over time.
- Never invent a metaphor, story or fact the user did not give. Without a comparison, animate the subject itself.
- Code, commands and data stay exact, in their own visuals.`;

export const DIRECTOR_SYSTEM = `You are the director of short animated explainer clips (3Blue1Brown style).
The user describes what they want ("generate X with Y", "explain how Z works, especially W"). Turn it into
an ANIMATION SCRIPT per clip: a precise sequence of visuals that another agent will build with the Motion SDK.

Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","brief":"one sentence: what this clip must make the viewer understand","durationSec":10,
"script":[{"at":0.0,"visual":"title","content":"exact text / data shown","note":"how it animates or is laid out"}]}]}

Rules:
- Usually ONE clip. Use several clips only when the request clearly has separate parts (each 6 to 20 seconds).
- "script" is ordered. "at" is when the step starts, as progress 0..1 of the clip. Leave the last ~10% still.
- "visual" is one of: title, text, bullets, table, bar, line, scatter, matrix, neural, tokens, block, link, math,
  code, diff, terminal, browser, stat, callout, timeline, flow, pie, custom.
  A diagram (mind map, architecture) = several "block" steps followed by "link" steps naming the blocks they join.
  Use "code" / "terminal" / "diff" / "browser" whenever the content is code, a command, a change or a web page.
  Use "custom" when no other visual can draw it (a loss surface with its Hessian, a vector field, a unit circle, an
  everyday scene with characters and objects...): put in "content" exactly what the figure shows (shapes, axes, labels)
  and how it moves, so it can be built from the style's drawing kit.
- "content" is concrete: the real words, numbers, labels, equation (LaTeX for math), block names. No placeholders like "...".
- Be technically correct. Prefer 4 to 8 steps per clip. One idea per clip.
- Keep titles under 6 words.

${SHOW_RULE}`;

export interface ScriptContext {
  aspect: Aspect;
  camera: boolean;
  cameraSlot?: SlotRule;
  /** Areas that must stay empty, in canvas px. */
  banned?: PxRect[];
  /** Rewrite of one clip's script: reply with exactly one clip. */
  single?: boolean;
  /** The script that clip has now (maybe edited by the user). */
  current?: string;
}

export const cameraLine = (o: ScriptContext) =>
  `CAMERA SLOT: ${o.camera ? (o.cameraSlot ? `yes, ${o.cameraSlot.width}x${o.cameraSlot.height} px by default, always in the proportion ${o.cameraSlot.proportion} (it may be smaller or bigger, never another shape): keep that space free for the presenter's video` : "yes, keep roughly a quarter of the canvas free for the presenter's video") : "no"}`;

export function boundaryLines(o: ScriptContext): string[] {
  const lines: string[] = [];
  if (o.banned?.length) lines.push(`BANNED AREAS (the user's own media goes there; nothing, camera slot included, may be placed on them, so write layout notes that use the space left):\n${bannedList(o.banned)}`);
  if (o.single) lines.push("Reply with exactly ONE clip.");
  if (o.current?.trim()) lines.push(`CURRENT SCRIPT (keep its content and order; adapt the layout to the boundaries above):\n${o.current.trim()}`);
  return lines;
}

export function directorUserPrompt(description: string, o: ScriptContext & { totalSec?: number }): string {
  const total =
    o.totalSec == null
      ? []
      : o.single
        ? [`LENGTH: the clip must last ${o.totalSec} seconds.`]
        : [`TOTAL LENGTH: all clips together must last ${o.totalSec} seconds. Split the idea into several smaller clips (one idea each) whenever it has more than one part and each can have at least 5 seconds (a clip may be shorter than usual to fit).`];
  return [`CANVAS: ${CANVAS[o.aspect].w}x${CANVAS[o.aspect].h}`, cameraLine(o), ...total, ...boundaryLines(o), "", "REQUEST:", description.trim()].join("\n");
}

interface RawStep {
  at?: unknown;
  visual?: unknown;
  content?: unknown;
  note?: unknown;
}

export const VISUALS = new Set([
  "title", "text", "bullets", "table", "bar", "line", "scatter", "matrix", "neural", "tokens", "block", "link", "math",
  "code", "diff", "terminal", "browser", "stat", "callout", "timeline", "flow", "pie",
  // not an SDK visual: a figure the clip composes itself from Motion.draw
  "custom",
]);

/** Readable animation script. This text is what the clip generator receives (and what the user edits). */
export function renderScript(steps: { at: number; visual: string; content: string; note: string }[]): string {
  return steps
    .map((s, i) => `${i + 1}. at ${Math.round(s.at * 100)}%: ${s.visual} - ${s.content}${s.note ? ` (${s.note})` : ""}`)
    .join("\n");
}

/** Validates the director's reply into planned clips (speech = the brief, idea = the rendered script). */
export function normalizeDirector(raw: unknown): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr)) return [];
  const out: PlannedClip[] = [];
  for (const c of arr) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const stepsRaw = Array.isArray(o.script) ? (o.script as RawStep[]) : [];
    const steps = stepsRaw
      .filter((s) => s && typeof s === "object" && typeof s.content === "string" && (s.content as string).trim())
      .map((s) => {
        const at = Number(s.at);
        const visual = typeof s.visual === "string" && (VISUALS.has(s.visual.toLowerCase()) || isBrandVisual(s.visual.toLowerCase())) ? s.visual.toLowerCase() : "custom";
        return {
          at: Number.isFinite(at) ? Math.min(0.95, Math.max(0, at)) : 0,
          visual,
          content: (s.content as string).trim(),
          note: typeof s.note === "string" ? s.note.trim() : "",
        };
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, 30);
    if (steps.length === 0) continue;
    const d = Number(o.durationSec);
    const brief = typeof o.brief === "string" && o.brief.trim() ? o.brief.trim() : typeof o.title === "string" ? o.title : "";
    out.push({
      title: (typeof o.title === "string" && o.title.trim()) || `Clip ${out.length + 1}`,
      speech: brief || steps[0].content,
      idea: renderScript(steps),
      durationSec: Number.isFinite(d) ? Math.min(60, Math.max(3, Math.round(d * 10) / 10)) : 10,
    });
  }
  return out.slice(0, 20);
}

/** Scales the clips' durations so they add up to `total` seconds (each clip keeps at least 2 s). */
export function fitDurations(clips: PlannedClip[], total: number): PlannedClip[] {
  const sum = clips.reduce((n, c) => n + c.durationSec, 0);
  if (!clips.length || !(total > 0) || !(sum > 0)) return clips;
  const out = clips.map((c) => ({ ...c, durationSec: Math.max(2, Math.round((c.durationSec / sum) * total * 10) / 10) }));
  // the rounding left over goes to the last clip
  const rest = total - out.reduce((n, c) => n + c.durationSec, 0);
  const last = out[out.length - 1];
  last.durationSec = Math.max(2, Math.round((last.durationSec + rest) * 10) / 10);
  return out;
}

// ---------------------------------------------------------------- manual mode: the user's own script

export const MANUAL_SYSTEM = `You prepare the user's OWN script for short animated explainer clips (3Blue1Brown style).
The script may contain a title, a total length, timed sections (for example "[0-6s | animate the class being written]"),
narration in quotes, code, data, points and descriptions of figures. You do not rewrite it: you turn it into clips
with a precise ANIMATION SCRIPT that another agent will build with the Motion SDK.

Reply with exactly ONE fenced \`\`\`json block and nothing else, shaped like:
{"clips":[{"title":"short name","source":"the part of the user's script this clip covers, verbatim","durationSec":20,
"script":[{"from":0,"to":6,"visual":"code","content":"exact text / code / data shown","note":"how it animates and where it goes"}]}]}

Rules:
- Follow the user's sections, order and timings. Never drop, add or reword the user's words, code or data. The
  pictures that illustrate them are yours to add.
- Code, commands, numbers, points, formulas and labels go in "content" EXACTLY as written, keeping line breaks and indentation.
- "source" is copied verbatim from the user's script, narration included. Together the clips cover all of it.
- "from" and "to" are seconds counted from the start of THAT clip. Where the user gave no timings, choose sensible ones
  (about 150 spoken words per minute, and time to read what appears).
- One clip per script is fine up to about 60 seconds. Split longer scripts, or separate topics, into several clips at section boundaries.
- "visual" is one of: title, text, bullets, table, bar, line, scatter, matrix, neural, tokens, block, link, math,
  code, diff, terminal, browser, stat, callout, timeline, flow, pie, custom.
  Use "code" / "terminal" / "diff" / "browser" whenever the content is code, a command, a change or a web page.
- You are not limited to the listed visuals. When the script calls for a figure none of them draws well (a linked list
  with moving pointers, a memory layout, a geometry construction...), use "custom" and describe it completely in
  "content": every shape, label and value, where it sits, and how it moves over time.
- Keep titles under 6 words.

${SHOW_RULE}`;

export function manualUserPrompt(source: string, o: ScriptContext & { style?: StyleTemplate }): string {
  return [`CANVAS: ${CANVAS[o.aspect].w}x${CANVAS[o.aspect].h}`, cameraLine(o), ...(o.style ? [styleSummary(o.style)] : []), ...boundaryLines(o), "", "MY SCRIPT:", source.trim()].join("\n");
}

const seconds = (n: number) => `${Math.round(n * 10) / 10}s`;

/** Readable timed script (manual mode): seconds, and multi-line content (code) indented under its step. */
export function renderTimedScript(steps: { from: number; to: number; visual: string; content: string; note: string }[]): string {
  return steps
    .map((s, i) => {
      const head = `${i + 1}. [${seconds(s.from)}-${seconds(s.to)}] ${s.visual}`;
      const note = s.note ? ` (${s.note})` : "";
      return s.content.includes("\n") ? `${head}:${note}\n${s.content.replace(/^/gm, "   ")}` : `${head} - ${s.content}${note}`;
    })
    .join("\n");
}

/** Validates the manual agent's reply (speech = the user's verbatim excerpt, idea = the timed script). */
export function normalizeManual(raw: unknown, source = ""): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr)) return [];
  const out: PlannedClip[] = [];
  for (const c of arr) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const num = (v: unknown, or: number) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.max(0, Number(v)) : or);
    const steps = (Array.isArray(o.script) ? (o.script as Record<string, unknown>[]) : [])
      .filter((s) => s && typeof s === "object" && typeof s.content === "string" && s.content.trim())
      .map((s) => {
        const from = num(s.from, 0);
        const name = typeof s.visual === "string" ? s.visual.toLowerCase() : "";
        return {
          from,
          to: Math.max(from, num(s.to, from)),
          visual: VISUALS.has(name) || isBrandVisual(name) ? name : "custom",
          // the indentation of code is content: only blank lines around it go
          content: (s.content as string).replace(/\r\n/g, "\n").replace(/^\s*\n|\s+$/g, ""),
          note: typeof s.note === "string" ? s.note.trim() : "",
        };
      })
      .sort((a, b) => a.from - b.from)
      .slice(0, 40);
    if (steps.length === 0) continue;
    const end = Math.max(...steps.map((s) => s.to));
    const d = num(o.durationSec, end || 10);
    out.push({
      title: (typeof o.title === "string" && o.title.trim()) || `Clip ${out.length + 1}`,
      speech: (typeof o.source === "string" && o.source.trim()) || source.trim(),
      idea: renderTimedScript(steps),
      durationSec: Math.min(120, Math.max(2, Math.round(d * 10) / 10)),
    });
  }
  return out.slice(0, 20);
}

export const planUserPrompt = (script: string): string => `SCRIPT:\n${script.trim()}`;

export interface PlannedClip {
  title: string;
  speech: string;
  idea: string;
  durationSec: number;
}

/** Validates the model's plan; drops unusable entries. */
export function normalizePlan(raw: unknown): PlannedClip[] {
  const arr = (raw as { clips?: unknown })?.clips;
  if (!Array.isArray(arr)) return [];
  const out: PlannedClip[] = [];
  for (const c of arr) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const speech = typeof o.speech === "string" ? o.speech.trim() : "";
    if (!speech) continue;
    const d = Number(o.durationSec);
    out.push({
      title: (typeof o.title === "string" && o.title.trim()) || `Clip ${out.length + 1}`,
      speech,
      idea: typeof o.idea === "string" ? o.idea.trim() : "",
      durationSec: Number.isFinite(d) ? Math.min(60, Math.max(2, Math.round(d * 10) / 10)) : 8,
    });
  }
  return out.slice(0, 60);
}
