/** Edits of a project's sound design. Pure: each returns a new design; the store makes them undoable. */
import { DEFAULT_SETTINGS } from "./profiles";
import { BUSES, SOUND_VERSION, soundName, type CueOverride, type ManualCue, type RegionSound, type SoundCue, type SoundDesign, type SoundRegion } from "./schema";

export const newDesign = (): SoundDesign => ({ ...DEFAULT_SETTINGS, busDb: { ...DEFAULT_SETTINGS.busDb }, version: SOUND_VERSION, enabled: true, overrides: {}, manual: [], markers: [] });

const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback);

function normalizeRegions(raw: unknown): SoundRegion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    if (!r || typeof r.id !== "string" || typeof r.clipId !== "string" || !Number.isFinite(r.local) || !(r.duration > 0)) return [];
    const applied = (Array.isArray(r.applied) ? r.applied : []).flatMap((a: NonNullable<SoundRegion["applied"]>[number]) => {
      if (!a || typeof a.clipId !== "string" || !Number.isFinite(a.from) || !Number.isFinite(a.to) || !Array.isArray(a.sounds)) return [];
      const sounds = a.sounds.flatMap((s: RegionSound) => {
        const type = soundName(s?.type);
        return type && typeof s.id === "string" && Number.isFinite(s.at) ? [{ ...s, type }] : [];
      });
      return [{ clipId: a.clipId, from: a.from, to: a.to, sounds }];
    });
    return [{ id: r.id, clipId: r.clipId, local: Math.max(0, r.local), duration: r.duration, prompt: typeof r.prompt === "string" ? r.prompt.slice(0, 2000) : "", ...(applied.length && { applied }) }];
  });
}

/** A design as read from a project file, which may be damaged or written by someone else. */
export function normalizeDesign(raw: unknown): SoundDesign | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const d = raw as Partial<SoundDesign>;
  const base = newDesign();
  return {
    ...base,
    enabled: d.enabled === true,
    masterDb: num(d.masterDb, 0, -30, 12),
    busDb: Object.fromEntries(BUSES.map((b) => [b, num(d.busDb?.[b], 0, -30, 12)])) as SoundDesign["busDb"],
    ducking: d.ducking !== false,
    punchline: d.punchline === true,
    cameraSounds: d.cameraSounds === true,
    overrides: d.overrides && typeof d.overrides === "object" ? d.overrides : {},
    manual: Array.isArray(d.manual) ? d.manual.filter((m) => m && typeof m.id === "string" && typeof m.assetId === "string" && Number.isFinite(m.local)) : [],
    markers: Array.isArray(d.markers) ? d.markers.filter((m) => m && typeof m.itemId === "string" && Number.isFinite(m.srcTime)) : [],
    ...(Array.isArray(d.regions) && { regions: normalizeRegions(d.regions) }),
  };
}

/** Changes what the user said about one cue. A field set to `undefined` is forgotten. */
export function patchCue(design: SoundDesign, id: string, patch: CueOverride): SoundDesign {
  const next = Object.fromEntries(Object.entries({ ...design.overrides[id], ...patch }).filter(([, v]) => v !== undefined)) as CueOverride;
  const overrides = { ...design.overrides, [id]: next };
  if (!Object.keys(next).length) delete overrides[id];
  return { ...design, overrides };
}

/** A deleted automatic cue stays away when the sounds are planned again; one added by hand is simply gone. */
export function deleteCue(design: SoundDesign, id: string): SoundDesign {
  if (design.manual.some((m) => m.id === id)) {
    const overrides = { ...design.overrides };
    delete overrides[id];
    return { ...design, manual: design.manual.filter((m) => m.id !== id), overrides };
  }
  return patchCue(design, id, { deleted: true });
}

/** A deleted clip takes the sounds added by hand to it: without their clip they would move to the video's start. */
export function dropClipSounds(design: SoundDesign, clipId: string): SoundDesign {
  const gone = new Set(design.manual.filter((m) => m.clipId === clipId).map((m) => m.id));
  const regions = design.regions?.filter((r) => r.clipId !== clipId);
  if (!gone.size && regions?.length === design.regions?.length) return design;
  return { ...design, regions, manual: design.manual.filter((m) => !gone.has(m.id)), overrides: Object.fromEntries(Object.entries(design.overrides).filter(([id]) => !gone.has(id))) };
}

/** Back to what the planner says (also brings a deleted cue back). */
export function resetCue(design: SoundDesign, id: string): SoundDesign {
  const overrides = { ...design.overrides };
  delete overrides[id];
  return { ...design, overrides };
}

/** A locked cue keeps its sound and settings, is never thinned out, and stays if what made it goes away. */
export function lockCue(design: SoundDesign, cue: SoundCue, clipStart: number, locked: boolean): SoundDesign {
  if (!locked) return patchCue(design, cue.id, { locked: undefined, snapshot: undefined });
  const gain = design.overrides[cue.id]?.gainDb ?? 0;
  const snapshot = { assetId: cue.assetId, gainDb: cue.gainDb - gain, pan: cue.pan, clipId: cue.clipId, local: cue.time - (design.overrides[cue.id]?.offset ?? 0) - (cue.clipId ? clipStart : 0), time: cue.time - (design.overrides[cue.id]?.offset ?? 0), type: cue.type, category: cue.category };
  return patchCue(design, cue.id, { locked: true, snapshot });
}

export const addManual = (design: SoundDesign, cue: ManualCue): SoundDesign => ({ ...design, manual: [...design.manual, cue] });

export const addRegion = (design: SoundDesign, region: SoundRegion): SoundDesign => ({ ...design, regions: [...(design.regions ?? []), region] });
export const patchRegion = (design: SoundDesign, id: string, patch: Partial<SoundRegion>): SoundDesign => ({ ...design, regions: (design.regions ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)) });
/** Its changes go with it: the automatic sounds of its window come back. */
export const removeRegion = (design: SoundDesign, id: string): SoundDesign => ({ ...design, regions: (design.regions ?? []).filter((r) => r.id !== id) });
