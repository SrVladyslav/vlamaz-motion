import { describe, expect, it } from "vitest";
import { hydrateProject, serializeProject } from "../src/lib/persist";
import { timesSig } from "../src/lib/sfx";
import { addManual, deleteCue, lockCue, newDesign, patchCue, resetCue } from "../src/lib/sound/design";
import { planSound, soundFor, type PlanInput } from "../src/lib/sound/planner";
import { DEFAULT_PROFILE, DEFAULT_SETTINGS, profileOf } from "../src/lib/sound/profiles";
import { guessCategory, planProject } from "../src/lib/sound/project";
import { encodeWav, mixCues } from "../src/lib/sound/render";
import { SAMPLE_RATE, SOUND_GROUPS, soundName, SOUNDS, validateEvents, type SoundAsset, type TimelineEvent } from "../src/lib/sound/schema";
import { matches } from "../src/lib/sound/search";
import { proposals } from "../src/lib/sound/proposals";
import { directionSig, directorPrompt, needsDirection, parseDirection, type DirectorClip } from "../src/lib/sound/soundDirector";
import { synthBank, synthesize } from "../src/lib/sound/synth";
import { punchlines } from "../src/lib/sound/voice";
import type { Clip, LibraryItem, Project } from "../src/lib/types";

const event = (id: string, time: number, more: Partial<TimelineEvent> = {}): TimelineEvent => ({ id, source: "scene", clipId: "c1", type: "appear", time, duration: 0, intensity: 0.8, priority: 5, ...more });
const input = (events: TimelineEvent[], more: Partial<PlanInput> = {}): PlanInput => ({ events, assets: synthBank(), settings: DEFAULT_SETTINGS, profile: DEFAULT_PROFILE, overrides: {}, duration: 30, clipStarts: { c1: 0 }, ...more });
const asset = (more: Partial<SoundAsset> = {}): SoundAsset => ({ id: "a1", name: "a", category: "appear", duration: 1, peakTime: 0.5, gainDb: 0, source: "project", ...more });
/** Where the transient ends up, in seconds of the timeline. */
const hitAt = (c: { startSample: number; sourceOffset: number }, peak: number) => c.startSample / SAMPLE_RATE + (peak - c.sourceOffset);

describe("validateEvents", () => {
  it("keeps good events, resolves markers and reports the rest without throwing", () => {
    const { events, diagnostics } = validateEvents(
      [
        { id: "a", type: "object.land", at: "land", x: 4, intensity: 2 },
        { id: "a", type: "page.flip", at: 0.2 },
        { id: "b", type: "explode", at: 0.2 },
        { id: "c", type: "page.flip", at: Number.NaN },
        { id: "d", type: "page.flip", at: 1.5 },
        { id: "bad id!", type: "page.flip", at: 0 },
        null,
      ],
      { land: 0.5 },
      "c1",
    );
    expect(events).toEqual([{ id: "a", type: "land", at: 0.5, x: 1, intensity: 1 }]);
    expect(diagnostics.map((d) => d.message).join(" ")).toContain("unknown type");
    expect(diagnostics).toHaveLength(6);
    expect(validateEvents("nonsense", null, null).events).toEqual([]);
    expect(validateEvents(undefined, null, null).diagnostics).toEqual([]);
  });
});

describe("planner", () => {
  it("gives a meaning the same sound, level and pitch, whatever surrounds it", () => {
    const events = Array.from({ length: 8 }, (_, i) => event(`e${i}`, 1 + i, { type: "split", intensity: 0.2 + i * 0.1 }));
    const cues = planSound(input(events)).cues;
    expect(new Set(cues.map((c) => `${c.assetId} ${c.gainDb} ${c.pan}`))).toEqual(new Set([`synth:split ${DEFAULT_PROFILE.sounds.split.gainDb} 0`]));
    expect(planSound(input([events[5], event("other", 20)])).cues[0]).toEqual(cues[5]);
  });

  it("makes one accent of a grid appearing", () => {
    const grid = Array.from({ length: 100 }, (_, i) => event(`cell${i}`, 2 + i * 0.008));
    const plan = planSound(input(grid));
    expect(plan.cues).toHaveLength(1);
    expect(plan.skipped).toHaveLength(99);
    expect(plan.cues[0].time).toBe(2);
  });

  it("lets a rhythm group through the cooldown, within the overlap budget", () => {
    const run = Array.from({ length: 6 }, (_, i) => event(`h${i}`, 2 + i * 0.07, { type: "iterate", rhythm: true, groupId: "halving" }));
    const cues = planSound(input(run)).cues;
    expect(cues.length).toBe(6);
    const plain = run.map((e) => ({ ...e, rhythm: false, time: 2 + Number(e.id.slice(1)) * 0.085 }));
    // 85 ms apart and not a rhythm: one sound
    expect(planSound(input(plain)).cues).toHaveLength(1);
    const spaced = run.map((e, i) => ({ ...e, rhythm: false, type: "split" as const, time: 2 + i * 0.11 }));
    expect(planSound(input(spaced)).skipped.some((s) => s.reason === "cooldown")).toBe(true);
  });

  it("keeps at most three sounds at once, by priority, counting their tails", () => {
    const types = ["transition", "resolution", "uncertainty", "realization", "appear"] as const;
    const plan = planSound(input(types.map((type, i) => event(`e${i}`, 2 + i * 0.01, { type, priority: i }))));
    expect(plan.cues).toHaveLength(DEFAULT_PROFILE.maxOverlap);
    expect(plan.cues.map((c) => c.id).sort()).toEqual(["e2", "e3", "e4"]);
    // a long tail still counts later on
    const later = planSound(input([...(["resolution", "uncertainty", "realization"] as const).map((type, i) => event(`t${i}`, 2, { type, priority: 9 })), event("late", 2.15, { type: "focus", priority: 1 })]));
    expect(later.skipped.map((s) => s.id)).toContain("late");
  });

  it("puts the transient on the moment, also when the sound starts before the video", () => {
    const own = { assets: [asset()] };
    const c = planSound(input([event("e", 3, { assetId: "a1" })], own)).cues[0];
    expect(Math.abs(hitAt(c, 0.5) - 3)).toBeLessThan(1 / SAMPLE_RATE);
    const early = planSound(input([event("e", 0.1, { assetId: "a1" })], own)).cues[0];
    expect(early.startSample).toBe(0);
    expect(Math.abs(hitAt(early, 0.5) - 0.1)).toBeLessThan(1 / SAMPLE_RATE);
    const trimmed = planSound(input([event("e", 3, { assetId: "a1" })], { ...own, overrides: { e: { trimStart: 0.2 } } })).cues[0];
    expect(trimmed.sourceOffset).toBe(0.2);
    expect(Math.abs(hitAt(trimmed, 0.5) - 3)).toBeLessThan(1 / SAMPLE_RATE);
  });

  it("cuts a tail at the end of the project and never goes past it", () => {
    const c = planSound(input([event("e", 9.9, { type: "transition" })], { duration: 10 })).cues[0];
    expect(c.startSample / SAMPLE_RATE + c.duration).toBeLessThanOrEqual(10 + 1e-9);
  });

  it("treats zero intensity as silence, pans softly and stands in for a missing sound", () => {
    const plan = planSound(input([event("silent", 1, { intensity: 0 }), event("right", 2, { x: 1 }), event("gone", 3, { assetId: "lib-deleted" })]));
    expect(plan.cues.map((c) => c.id)).toEqual(["right", "gone"]);
    expect(plan.cues[0].pan).toBe(DEFAULT_PROFILE.pan);
    expect(plan.cues[1].assetId).toBe("synth:appear");
    expect(plan.warnings[0].reason).toContain("missing");
  });

  it("takes the pinned sound, else the first upload of the meaning, else the built-in one", () => {
    const uploads = [asset({ id: "b", file: "b.wav" }), asset({ id: "a", file: "a.wav" }), asset({ id: "c", file: "c.wav", category: "split" })];
    const all = [...synthBank(), ...uploads];
    expect(soundFor("appear", DEFAULT_PROFILE, all)!.id).toBe("a");
    expect(soundFor("merge", DEFAULT_PROFILE, all)!.id).toBe("synth:merge");
    expect(soundFor("appear", profileOf({ sound: { sounds: { appear: { sound: "c.wav" } } } }), all)!.id).toBe("c");
    expect(guessCategory("558827--kinoton--deep-whoosh-5.wav")).toBe("transition");
    expect(guessCategory("split-2.wav")).toBe("split");
    expect(guessCategory("holiday")).toBeUndefined();
  });

  it("still understands the names used before", () => {
    expect([soundName("search.found"), soundName("pop"), soundName("split"), soundName("explode")]).toEqual(["resolution", "appear", "split", undefined]);
    expect(planSound(input([event("e", 1, { assetId: "synth:chime-success:2" })])).cues[0].assetId).toBe("synth:confirm");
  });
});

describe("sound profile", () => {
  it("has one built-in sound and one rule for every meaning, each listed in one group", () => {
    expect(synthBank().map((a) => a.category)).toEqual([...SOUNDS]);
    expect(Object.values(SOUND_GROUPS).flat().sort()).toEqual([...SOUNDS].sort());
    expect(Object.keys(DEFAULT_PROFILE.sounds)).toEqual([...SOUNDS]);
    // accents are short and nothing drags
    for (const a of synthBank()) expect(a.duration).toBeLessThanOrEqual(0.5);
  });

  it("takes what the style template says and the default for what is missing or damaged", () => {
    const p = profileOf({ sound: { pan: 9, sounds: { split: { gainDb: -30, bus: "nowhere", off: true }, merge: "junk" } } });
    expect(p.pan).toBe(0.6);
    expect(p.sounds.split).toEqual({ ...DEFAULT_PROFILE.sounds.split, gainDb: -30, off: true });
    expect(p.sounds.merge).toEqual(DEFAULT_PROFILE.sounds.merge);
    expect(profileOf(undefined)).toEqual(DEFAULT_PROFILE);
    const off = planSound(input([event("e", 1, { type: "split" })], { profile: p }));
    expect(off.skipped[0].reason).toContain("off");
  });

  it("searches every word, ignoring case and accents", () => {
    expect(matches("divis PART", "División", "se parte en dos")).toBe(true);
    expect(matches("split chime", "split")).toBe(false);
    expect(matches("  ", "anything")).toBe(true);
  });
});

describe("rendering", () => {
  const impulse = { l: new Float32Array(4800), r: new Float32Array(4800) };
  impulse.l[2400] = impulse.r[2400] = 0.5;

  it("puts an impulse on its sample, in the WAV too", () => {
    for (const time of [1.234567, 0.02]) {
      const cues = planSound(input([event("e", time, { assetId: "a1", intensity: 1 })], { assets: [asset({ duration: 0.1, peakTime: 0.05 })] })).cues;
      const pcm = mixCues(cues, () => impulse, 3, { masterDb: 0, busDb: DEFAULT_SETTINGS.busDb });
      const wav = encodeWav(pcm);
      const view = new DataView(wav.buffer);
      let best = 0;
      let at = -1;
      for (let i = 0; i < (wav.length - 44) / 6; i++) {
        const v = Math.abs((view.getUint8(44 + i * 6 + 2) << 24) | (view.getUint8(44 + i * 6 + 1) << 16) | (view.getUint8(44 + i * 6) << 8));
        if (v > best) {
          best = v;
          at = i;
        }
      }
      expect(Math.abs(at - Math.round(time * SAMPLE_RATE))).toBeLessThanOrEqual(1);
      expect(wav.length).toBe(44 + 3 * SAMPLE_RATE * 6);
    }
  });

  it("never clips, ducks under the voice and skips muted cues", () => {
    const loud = { l: new Float32Array(48000).fill(1), r: new Float32Array(48000).fill(1) };
    const cue = planSound(input([event("e", 1, { assetId: "a1" })], { assets: [asset({ peakTime: 0, gainDb: 30 })] })).cues[0];
    const mix = mixCues([cue, cue, cue], () => loud, 3, { masterDb: 0, busDb: DEFAULT_SETTINGS.busDb });
    expect(Math.max(...mix.l.subarray(48000, 52000))).toBeLessThanOrEqual(0.89);
    const quiet = { ...cue, gainDb: -20 };
    const plain = mixCues([quiet], () => loud, 3, { masterDb: 0, busDb: DEFAULT_SETTINGS.busDb });
    const ducked = mixCues([quiet], () => loud, 3, { masterDb: 0, busDb: DEFAULT_SETTINGS.busDb, voice: { step: 0.1, speaking: Array(30).fill(true) } });
    expect(ducked.l[70000]).toBeLessThan(plain.l[70000] * 0.6);
    expect(mixCues([{ ...cue, muted: true }], () => loud, 3, { masterDb: 0, busDb: DEFAULT_SETTINGS.busDb }).l.every((v) => v === 0)).toBe(true);
  });

  it("synthesizes every sound the same way each time, within full scale", () => {
    for (const a of synthBank()) {
      const s = synthesize(a.id)!;
      expect(s.pcm.l.some((v) => v !== 0)).toBe(true);
      expect(s.pcm.l.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.8001)).toBe(true);
      expect(a.peakTime).toBeLessThan(a.duration);
    }
    expect(synthesize("synth:nothing")).toBeNull();
    expect(synthesize("lib-1")).toBeNull();
  });
});

// ---------------------------------------------------------------- a whole project

const clip = (id: string, durationSec: number, more: Partial<Clip> = {}): Clip => ({
  id, name: id, promptMode: "auto", prompt: "", durationSec, autoDuration: false, cameraOn: true, layoutCamera: true,
  versions: [{ id: "v1", batch: "b", createdAt: 0, note: "" }], current: 0, props: {}, status: "ready",
  sfx: { times: { sig: "", at: {}, events: [{ id: "land", type: "land", at: 0.5 }], diagnostics: [] } },
  ...more,
});
const project = (clips: Clip[], more: Partial<Project> = {}): Project => ({ id: "p", name: "p", aspect: "16:9", fps: 60, styleId: "vlamaz", cameraEnabled: true, library: [], connectorId: null, model: null, nextBatch: 1, clips, soundDesign: newDesign(), ...more });
const cuesOf = (p: Project) => planProject(p, [], []).cues;
const land = (p: Project) => cuesOf(p).find((c) => c.id === "c2/scene:land")!;

describe("project sound", () => {
  const base = () => project([clip("c1", 4), clip("c2", 6)]);

  it("moves a sound with its clip and stretches with it", () => {
    expect(land(base()).time).toBe(7);
    expect(land(project([clip("c1", 5), clip("c2", 6)])).time).toBe(8);
    expect(land(project([clip("c1", 4), clip("c2", 10)])).time).toBe(9);
  });

  it("plays a sound for every item of a run, not only the first", () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ at: (1 + i * 0.06) / 10, x: i / 7 }));
    const times = { sig: "", at: {}, series: [{ id: "row.appear.1", kind: "appear" as const, label: "2", items }, { id: "row.change.1", kind: "change" as const, label: "2", items }] };
    const p = project([clip("c1", 10, { sfx: { times } })]);
    const cues = cuesOf(p);
    // the appearances sound on their own, the recolouring only when something asks for it
    expect(cues).toHaveLength(8);
    cues.forEach((c, i) => expect(c.time).toBeCloseTo(1 + i * 0.06, 6));
    expect(new Set(cues.map((c) => c.assetId))).toEqual(new Set(["synth:appear"]));
    expect(cues[0].duration).toBeLessThanOrEqual(0.0601);
    expect(cues[7]).toMatchObject({ series: "c1/series:row.appear.1", seriesSize: 8 });

    // a declared event at the start of a run is what every item of it sounds like
    const asked = project([clip("c1", 10, { sfx: { times: { ...times, events: [{ id: "grey", type: "reject", at: 0.1, component: undefined }] } } })]);
    expect(cuesOf(asked).filter((c) => c.type === "reject")).toHaveLength(8);

    // events on later items of a run do not double them, and a typing burst stands for the lines it types
    const lines = project([clip("c1", 10, { sfx: { times: { ...times, events: [{ id: "l1", type: "reject", at: 0.1 }, { id: "l2", type: "reject", at: 0.106 }] } } })]);
    expect(cuesOf(lines).filter((c) => c.type === "reject")).toHaveLength(8);
    const typed = project([clip("c1", 10, { sfx: { times: { ...times, events: [{ id: "code", type: "typing", at: 0.1 }] } } })]);
    expect(cuesOf(typed).map((c) => c.type)).toEqual(["typing"]);

    // the whole run can be changed at once, and one item on its own
    p.soundDesign = patchCue(patchCue(p.soundDesign!, "c1/series:row.appear.1", { assetId: "synth:select" }), "c1/series:row.appear.1#3", { deleted: true });
    const edited = cuesOf(p);
    expect(edited).toHaveLength(7);
    expect(new Set(edited.map((c) => c.assetId))).toEqual(new Set(["synth:select"]));
    expect(planProject(p, [], []).detached).toEqual([]);
  });

  it("plays what the sound director heard in the script and code", () => {
    const items = [1, 2, 3].map((t) => ({ at: t / 10, x: 0.5 }));
    const series = [{ id: "book.appear.1", kind: "appear" as const, component: "book", label: "page", items }];
    const times = { sig: "", at: { title: [0.5, 8] as [number, number] }, series, events: [{ id: "drop", type: "land" as const, at: 0.6 }, { id: "found", type: "confirm" as const, at: 0.9 }] };
    const input: DirectorClip = { clipId: "c1", name: "One", duration: 10, script: "the page is torn out", prompt: "p", idea: "i", html: `<img src="data:image/png;base64,${"A".repeat(400)}">`, components: [], at: times.at, events: times.events, series };
    const prompt = directorPrompt(input, []);
    expect(prompt).toContain("SERIES book.appear.1|appear|book|page|1 2 3");
    expect(prompt).toContain("the page is torn out");
    expect(prompt).not.toContain("AAAAAAAA");

    const reply = `\`\`\`json
    {"series":{"book.appear.1":{"sound":"flip","what":"pages turn"},"made.up.1":{"sound":"flip"}},
     "cues":[{"at":6,"sound":"thud","what":"slams down","x":2},{"at":9.05,"sound":"confirm"},{"from":4,"to":5,"count":5,"sound":"iterate","what":"counter"},
             {"at":7,"sound":"explosion"},{"at":99,"sound":"thud"},{"at":2.02,"sound":"flip"},{"at":8,"sound":"crunch","missing":"Bone Crunch"}],
     "missing":[{"key":"bone crunch","name":"Bone crunch","standIn":"crunch","seconds":40}]}
    \`\`\``;
    const direction = parseDirection(reply, input, "sig")!;
    expect(direction.series).toEqual([{ id: "book.appear.1", sound: "flip", what: "pages turn" }]);
    expect(direction.missing[0]).toMatchObject({ key: "bone-crunch", seconds: 3, standIn: "crunch" });
    expect(direction.diagnostics).toHaveLength(3);
    expect(parseDirection("no idea", input, "sig")).toBeNull();

    const p = project([clip("c1", 10, { sfx: { times, direction } })]);
    const heard = (q: Project) => cuesOf(q).map((c) => [c.type, Math.round(c.time * 100) / 100]);
    // every page, the counted run whole, the slam instead of the declared landing; the title's pop is gone
    expect(heard(p)).toEqual([["flip", 1], ["flip", 2], ["flip", 3], ["iterate", 4], ["iterate", 4.25], ["iterate", 4.5], ["iterate", 4.75], ["iterate", 5], ["thud", 6], ["crunch", 8], ["confirm", 9]]);
    // times are kept as progress
    expect(heard(project([clip("c1", 20, { sfx: { times, direction } })]))).toContainEqual(["thud", 12]);

    const rows = () => proposals(p, planProject(p, [], []), p.library);
    expect(rows().map((r) => [r.id, r.moments.length])).toEqual([["missing:bone-crunch", 1], ["synth:flip", 3], ["synth:thud", 1]]);

    // an uploaded recording of a missing sound replaces its stand-in
    p.library = [{ id: "mine", kind: "effect", name: "bones", file: "bones.wav", durationSec: 0.4, tags: ["proposal:bone-crunch"] }];
    expect(cuesOf(p).find((c) => c.type === "crunch")!.assetId).toBe("mine");
    expect(rows()[0].uploaded?.id).toBe("mine");

    const c = clip("c1", 10);
    expect(needsDirection({ ...c, sfx: { direction: { ...direction, sig: directionSig(c) } } })).toBe(false);
    expect(needsDirection({ ...c, script: "new words", sfx: { direction: { ...direction, sig: directionSig(c) } } })).toBe(true);
  });

  it("plays a project saved with the old event names", () => {
    const old = clip("c1", 4, { sfx: { times: { sig: "", at: {}, events: [{ id: "a", type: "object.land", at: 0.5 }, { id: "b", type: "nonsense", at: 0.7 }] as never } } });
    expect(cuesOf(project([old])).map((c) => [c.type, c.assetId])).toEqual([["land", "synth:land"]]);
  });

  it("moves the camera's sound when the camera timing changes", () => {
    const moved = (t: number) => {
      const p = project([clip("c1", 8, { cameraShots: { beats: [{ at: t, move: "cut", zoom: 1.2 }], source: "manual", sig: "" } })]);
      expect(cuesOf(p).some((c) => c.source === "camera")).toBe(false);
      p.soundDesign!.cameraSounds = true;
      return p;
    };
    const at = (t: number) => cuesOf(moved(t)).find((c) => c.source === "camera")!.time;
    expect(at(2)).toBe(2);
    expect(at(3.5)).toBe(3.5);
  });

  it("says nothing at a plain cut, and marks a camera glide", () => {
    expect(cuesOf(base()).some((c) => c.source === "transition")).toBe(false);
    const glide = project([clip("c1", 4), clip("c2", 6, { cameraGlide: 0.5 })]);
    expect(cuesOf(glide).find((c) => c.source === "transition")).toMatchObject({ time: 4, assetId: "synth:transition" });
  });

  it("does not duplicate, and keeps edits, deletions and locks across regeneration", () => {
    let p = base();
    expect(cuesOf(p)).toEqual(cuesOf(p));
    expect(new Set(cuesOf(p).map((c) => c.id)).size).toBe(cuesOf(p).length);

    p = { ...p, soundDesign: patchCue(p.soundDesign!, "c2/scene:land", { offset: 0.25 }) };
    expect(land(p).time).toBe(7.25);
    expect(land({ ...p, clips: [clip("c1", 5), clip("c2", 6)] }).time).toBe(8.25);

    const gone = { ...p, soundDesign: deleteCue(p.soundDesign!, "c2/scene:land") };
    expect(land(gone)).toBeUndefined();
    expect(land({ ...gone, soundDesign: resetCue(gone.soundDesign, "c2/scene:land") })).toBeDefined();
  });

  it("keeps a locked cue when its source is removed, and only lists an unlocked edit as detached", () => {
    const p = base();
    const cue = land(p);
    const without = [clip("c1", 4), clip("c2", 6, { sfx: undefined })];
    const locked = { ...p, clips: without, soundDesign: lockCue(p.soundDesign!, cue, 4, true) };
    const kept = land(locked);
    expect(kept).toMatchObject({ assetId: cue.assetId, locked: true, orphaned: true });
    expect(kept.time).toBeCloseTo(7, 9);
    const edited = { ...p, clips: without, soundDesign: patchCue(p.soundDesign!, cue.id, { gainDb: -3 }) };
    expect(land(edited)).toBeUndefined();
    expect(planProject(edited, [], []).detached).toEqual([cue.id]);
  });

  it("places a sound added by hand with its clip", () => {
    const p = base();
    p.soundDesign = addManual(p.soundDesign!, { id: "snd-1", clipId: "c2", local: 1, assetId: "synth:split" });
    expect(cuesOf(p).find((c) => c.id === "snd-1")).toMatchObject({ time: 5, assetId: "synth:split", gainDb: DEFAULT_PROFILE.sounds.split.gainDb });
    expect(deleteCue(p.soundDesign, "snd-1").manual).toEqual([]);
  });

  it("uses component cues: the user's pick wins, 'off' and 'none' silence them", () => {
    const sfx = { agent: { sig: "v1", events: { title: ["appear", null] as [string, null] } }, times: { sig: "", at: { title: [1, null] as [number, null] } } };
    const run = (user: Record<string, { on?: boolean; start?: string }>) => cuesOf(project([clip("c1", 4, { sfx: { ...sfx, user } })]));
    expect(run({})).toHaveLength(1);
    expect(run({ title: { start: "synth:confirm" } })[0].assetId).toBe("synth:confirm");
    expect(run({ title: { on: false } })).toHaveLength(0);
    expect(run({ title: { start: "none" } })).toHaveLength(0);
  });

  it("survives save and reopen, and drops a damaged design field by field", () => {
    const p = base();
    p.soundDesign = patchCue(p.soundDesign!, "c2/scene:land", { gainDb: -4, muted: true });
    const back = hydrateProject(serializeProject(p));
    expect(back.soundDesign).toEqual(p.soundDesign);
    expect(cuesOf({ ...back, clips: p.clips })).toEqual(cuesOf(p));
    const damaged = hydrateProject(JSON.stringify({ ...p, soundDesign: { masterDb: "lots", busDb: null, manual: [1] } }));
    expect(damaged.soundDesign).toMatchObject({ enabled: false, masterDb: 0, manual: [] });
  });

  it("leaves a project without sound design exactly as it was", () => {
    const p = project([clip("c1", 4)], { soundDesign: undefined });
    const text = serializeProject(p);
    expect(text).not.toContain("soundDesign");
    expect(hydrateProject(text).soundDesign).toBeUndefined();
    expect(timesSig(p.clips[0])).toBe(timesSig(hydrateProject(text).clips[0]));
  });

  it("accents a punchline of the narration only when asked", () => {
    const item: LibraryItem = { id: "v", kind: "camera", name: "v", file: "v.mp4", durationSec: 20 };
    const p = project([clip("c1", 8, { cameraTake: { itemId: "v", inSec: 2, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 } })], { library: [item] });
    p.soundDesign!.markers = punchlines("v", [{ start: 4, end: 5, text: "boom", score: 0.9, stress: [{ t: 4.5, word: "boom" }] }, { start: 6, end: 7, text: "ok", score: 0.1 }]);
    expect(cuesOf(p).some((c) => c.source === "voice")).toBe(false);
    p.soundDesign!.punchline = true;
    expect(cuesOf(p).find((c) => c.source === "voice")!.time).toBeCloseTo(2.5, 9);
  });
});
