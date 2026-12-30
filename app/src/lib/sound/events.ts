/**
 * Every event of the project, placed on its timeline: what the clips declared, when their components appear and leave,
 * camera moves, cuts, the narration's punchlines and the sounds the user added. Pure: it reads project data only, so a
 * moved or stretched clip moves its sounds with it.
 */
import { cameraRuns } from "../camera";
import { defaultEffect, EDGES } from "../sfx";
import { animationOf, clipStarts } from "../timeline";
import type { Clip, LibraryItem, Project, SemanticEvent } from "../types";
import type { SoundProfile } from "./profiles";
import { proposalTag, soundName, SOUND_GROUPS, type Diagnostic, type SeriesKind, type SoundName, type TimelineEvent } from "./schema";

/** The semantic events of components, as sounds. A key that names a sound is that sound; anything else appears. */
const FROM_SEMANTIC: Record<string, SoundName> = {
  pop: "appear",
  highlight: "focus",
  success: "confirm",
  warning: "uncertainty",
  click: "select",
};

/** Which meanings can describe each kind of run, when the event names no component. */
const FITS: Record<SeriesKind, SoundName[]> = {
  appear: ["appear", "reveal", "build", "split", "land", "thud", "snap", "bubble", "puff", "sparkle", "splat", "flip"],
  disappear: ["disappear", "reject", "puff", "slice", "chomp", "crunch"],
  change: ["reject", "select", "focus", "compare", "confirm", "iterate", "tear", "slice", "crunch", "chomp"],
  step: ["pointer", "move", "select", "iterate", "land", "flip", "thud", "whip", "snap"],
  count: ["iterate", "build", "typing", "snap", "flip", "bubble"],
  flip: ["flip", "tear", "move", "transform", "swap", "transition", "whip", "snap"],
  move: ["move", "swap", "land", "thud", "flip", "pointer", "whip", "transform"],
};
/** A run that starts this close to a sound's moment is what that sound is for. */
const SERIES_START = 0.3;
/** A component cue this close to a declared event of the same component is the same moment. */
const SAME_MOMENT = 0.15;
/** A director cue this close to an item of a series it gave a sound is that item. */
const SAME_ITEM = 0.1;
/** A zoom smaller than this is not heard. */
const MIN_ZOOM_STEP = 0.05;

export const eventId = (clipId: string | null, source: string, local: string) => `${clipId ?? "timeline"}/${source}:${local}`;

const seriesEventId = (series: string, n: number) => `${series}#${n}`;

/**
 * A sound that lands where a run of repeated items starts is played for every one of them. A run of things appearing
 * or flipping that nothing else claims gets the "appear" or "flip" sound, so no square or page is left silent.
 */
function expandSeries(clip: Clip, start: number, events: TimelineEvent[], profile: SoundProfile, recording: (key?: string) => string | undefined): void {
  const directed = new Map((clip.sfx?.direction?.series ?? []).map((d) => [d.id, d]));
  const all = clip.sfx?.times?.series ?? [];
  const off = (component?: string) => !!component && clip.sfx?.user?.[component]?.on === false;
  // measured over the whole animation; a cut clip shows a part of it
  const { from, of } = animationOf(clip);
  const local = (progress: number) => progress * of - from;
  for (const s of all) {
    if (off(s.component)) continue;
    const first = start + local(s.items[0].at);
    // what a run sounds like when nothing says otherwise
    const plain: SoundName | null = s.kind === "appear" || s.kind === "flip" ? s.kind : null;
    const said = directed.get(s.id);
    // the sound already placed on this moment of this component (or of the whole clip, for an appearance)
    const claim = events.findIndex(
      (e) =>
        e.clipId === clip.id &&
        !e.series &&
        (e.source === "scene" || e.source === "director" || e.source === "component") &&
        Math.abs(e.time - first) <= SERIES_START &&
        (e.component ? e.component === s.component : FITS[s.kind].includes(e.type)),
    );
    const owner = claim >= 0 ? events[claim] : null;
    // one burst of keys stands for the lines it types
    if (!owner && !said && events.some((e) => e.clipId === clip.id && e.type === "typing" && Math.abs(e.time - first) <= SERIES_START)) continue;
    if (!owner && !said?.sound && (said || !plain)) continue;
    if (owner) {
      events.splice(claim, 1);
      // further events of the same sound on later items are those items, not sounds on top of them
      for (let k = events.length - 1; k >= 0; k--) {
        const e = events[k];
        if (e.clipId === clip.id && !e.series && e.source === owner.source && e.type === owner.type && e.component === owner.component && s.items.some((item) => Math.abs(start + local(item.at) - e.time) < SAME_ITEM)) events.splice(k, 1);
      }
    }
    const id = eventId(clip.id, "series", s.id);
    s.items.forEach((item, n) => {
      const at = local(item.at);
      if (at < 0 || at >= clip.durationSec) return;
      const type = said?.sound ?? owner?.type ?? plain ?? "appear";
      const assetId = said?.sound ? recording(said.missing) : owner?.assetId;
      events.push({
        id: seriesEventId(id, n + 1),
        source: said?.sound ? "director" : (owner?.source ?? "component"),
        clipId: clip.id,
        type,
        time: start + at,
        duration: 0,
        intensity: owner?.intensity ?? 0.7,
        priority: owner?.priority ?? profile.sounds[type].priority,
        ...(assetId && { assetId }),
        ...(s.component && { component: s.component }),
        x: item.x,
        series: id,
        label: `${said?.what || (owner?.label ?? item.text ?? s.label)} ${n + 1}/${s.items.length}`,
      });
    });
  }
}

export function resolveEvents(project: Project, semantic: SemanticEvent[], effects: LibraryItem[], profile: SoundProfile): { events: TimelineEvent[]; diagnostics: Diagnostic[] } {
  const design = project.soundDesign;
  const clips = project.clips;
  const starts = clipStarts(clips);
  const events: TimelineEvent[] = [];
  const diagnostics: Diagnostic[] = [];
  const add = (clip: Clip, index: number, local: string, source: TimelineEvent["source"], type: SoundName, at: number, more: Partial<TimelineEvent> = {}) => {
    if (!(at >= 0 && at < clip.durationSec)) return;
    events.push({ id: eventId(clip.id, source, local), source, clipId: clip.id, type, time: starts[index] + at, duration: 0, intensity: 0.7, priority: profile.sounds[type].priority, ...more });
  };

  /** The user's recording of a sound the director found missing, once uploaded. */
  const recording = (key?: string) => (key ? effects.find((e) => e.tags?.includes(proposalTag(key)))?.id : undefined);

  clips.forEach((clip, i) => {
    const times = clip.sfx?.times;
    const direction = clip.sfx?.direction;
    diagnostics.push(...(times?.diagnostics ?? []), ...(direction?.diagnostics ?? []));
    // measured and directed over the whole animation; `add` drops what a cut clip does not show
    const { from, of } = animationOf(clip);

    // ---- declared by the clip
    const declared = times?.events ?? [];
    for (const e of declared) {
      // a saved project may still hold the old names
      const type = soundName(e.type);
      if (!type) continue;
      add(clip, i, e.id, "scene", type, e.at * of - from, {
        duration: e.until ? (e.until - e.at) * of : 0,
        ...(e.intensity !== undefined && { intensity: e.intensity }),
        ...(e.priority !== undefined && { priority: e.priority }),
        material: e.material,
        groupId: e.groupId,
        rhythm: e.rhythm,
        component: e.component,
        x: e.x ?? (e.component ? times?.x?.[e.component] : undefined),
        label: e.id,
      });
    }

    // ---- what the sound director saw in the script and the code
    for (const c of direction?.cues ?? []) {
      const at = c.at * of - from;
      const same = events.findIndex((e) => e.clipId === clip.id && e.source === "scene" && Math.abs(e.time - starts[i] - at) < SAME_MOMENT);
      // a declared event of this moment stays, unless the director names what is physically done
      if (same >= 0) {
        if (!SOUND_GROUPS.actions.includes(c.sound)) continue;
        events.splice(same, 1);
      }
      const assetId = recording(c.missing);
      add(clip, i, c.id, "director", c.sound, at, { x: c.x, label: c.what || c.sound, ...(assetId && { assetId }), ...(c.run && { groupId: `${clip.id}/${c.run}`, rhythm: true }) });
    }

    // ---- components appearing and leaving
    for (const [id, at] of Object.entries(times?.at ?? {})) {
      const choice = clip.sfx?.user?.[id] ?? {};
      if (choice.on === false) continue;
      EDGES.forEach((edge, k) => {
        const offset = at[k];
        const picked = choice[edge];
        const key = clip.sfx?.agent?.events[id]?.[k] ?? null;
        if (offset == null || picked === "none" || (!picked && !key)) return;
        // a directed clip keeps only what the user asked for here
        if (direction && !picked && choice.on !== true) return;
        const type = key ? (FROM_SEMANTIC[key] ?? soundName(key) ?? "appear") : edge === "start" ? "appear" : "disappear";
        if (!picked && declared.some((e) => e.component === id && Math.abs(e.at * of - offset) < SAME_MOMENT)) return;
        add(clip, i, `${id}:${edge}`, "component", type, offset - from, {
          component: id,
          x: times?.x?.[id],
          assetId: picked ?? (key ? defaultEffect(key, semantic, effects)?.id : undefined),
          // the user's own pick is not thinned out
          ...(picked && { priority: 9 }),
          label: times?.names?.[id] ?? id,
        });
      });
    }

    // ---- camera moves the user or "Adapt camera" set
    if (project.cameraEnabled && clip.cameraOn && !clip.cameraStatic) {
      let zoom = 1;
      let layout = "slot";
      // gentle movement a cut wrote down stays silent, as it was
      for (const b of clip.cameraShots?.source === "gentle" ? [] : (clip.cameraShots?.beats ?? [])) {
        const next = b.layout ?? "slot";
        const changed = Math.abs(b.zoom - zoom) >= MIN_ZOOM_STEP || next !== layout;
        // a ramp drifts too slowly to be heard
        if (changed && b.move !== "ramp" && b.at > 0.05) add(clip, i, `beat:${b.at.toFixed(2)}`, "camera", "move", b.at, { label: "Camera" });
        zoom = b.zoom;
        layout = next;
      }
    }

    // ---- a plain cut is silent; a camera glide into this clip is heard
    if (i > 0 && clip.cameraGlide && project.cameraEnabled && clip.cameraOn) add(clip, i, "cut", "transition", "transition", 0, { label: "Transition" });
  });

  // ---- what repeats: every item gets the sound
  clips.forEach((clip, i) => {
    expandSeries(clip, starts[i], events, profile, recording);
    // the director may list moments of a series it also gave a sound: they are heard once
    const items = events.filter((e) => e.clipId === clip.id && e.series);
    for (let k = events.length - 1; k >= 0; k--) {
      const e = events[k];
      if (e.clipId === clip.id && e.source === "director" && !e.series && items.some((s) => s.type === e.type && Math.abs(s.time - e.time) < SAME_ITEM)) events.splice(k, 1);
    }
  });

  // ---- the narration
  const runs = cameraRuns(clips, project.library);
  for (const m of design?.markers ?? []) {
    if (m.kind !== "punchline") continue;
    for (const run of runs) {
      if (run.item.id !== m.itemId) continue;
      const t = run.tlStart + m.srcTime - run.take.inSec;
      if (t < run.tlStart || t >= run.tlStart + run.length) continue;
      events.push({ id: eventId(null, "voice", `${m.itemId}:${m.srcTime.toFixed(2)}`), source: "voice", clipId: null, type: "realization", time: t, duration: 0, intensity: 0.7, priority: profile.sounds.realization.priority, label: m.word ?? "Punchline" });
    }
  }

  // ---- what the user asked for in a "Customize effects" bar replaces the automatic sounds of its window
  for (const region of design?.regions ?? []) {
    for (const a of region.applied ?? []) {
      const i = clips.findIndex((x) => x.id === a.clipId);
      if (i < 0) continue;
      const d = clips[i].durationSec;
      for (let k = events.length - 1; k >= 0; k--) {
        const e = events[k];
        const at = (e.time - starts[i]) / d;
        if (e.clipId === a.clipId && at >= a.from - 1e-6 && at < a.to) events.splice(k, 1);
      }
      for (const { at, ...sound } of a.sounds) {
        // a kept sound of a run may have been kept from just before the window
        if (events.some((e) => e.id === sound.id)) continue;
        add(clips[i], i, "", sound.source, sound.type, at * d, { ...sound, priority: sound.priority ?? profile.sounds[sound.type].priority });
      }
    }
  }

  // ---- added by hand
  for (const c of design?.manual ?? []) {
    const i = clips.findIndex((x) => x.id === c.clipId);
    const time = (i < 0 ? 0 : starts[i]) + c.local;
    events.push({ id: c.id, source: "manual", clipId: i < 0 ? null : c.clipId, type: "appear", time, duration: 0, intensity: 1, priority: 10, assetId: c.assetId });
  }

  return { events: events.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id)), diagnostics };
}
