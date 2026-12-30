import { describe, expect, it } from "vitest";
import { agentPrompt, clipShots, labelsBySound, parseAgentReply, sentencesFromLoudness, videoBeats, type Label, type Sentence } from "../src/lib/cameraAgent";
import { cameraRuns, exportCamera, faceAt, framing } from "../src/lib/camera";
import { planCamera, planFits, sweptArea } from "../src/lib/cameraPlan";
import { checkPath } from "../src/lib/sandbox";
import { cameraDirections, gentleBeats } from "../src/lib/director";
import type { SlotRule } from "../src/lib/cameraStyle";
import { CANVAS, type Clip, type LibraryItem } from "../src/lib/types";

const slot: SlotRule = { width: 360, height: 360, proportion: "1:1", ratio: 1, minWidth: 180, maxWidth: 540 };

const item: LibraryItem = { id: "v", kind: "camera", name: "me", file: "assets/library/camera/me.mp4", durationSec: 30 };
const take = { itemId: "v", inSec: 0, outSec: 30, zoom: 1, cx: 0.5, cy: 0.5 };
const clip = (id: string, over: Partial<Clip> = {}): Clip => ({
  id, name: id, promptMode: "auto", prompt: "", durationSec: 10, autoDuration: false, cameraOn: true, layoutCamera: true, versions: [], current: -1, props: null, status: "idle", ...over,
});
const opts = { aspect: "16:9" as const, cameraEnabled: true, motion: true };

describe("planCamera", () => {
  let seed = 1;
  const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

  it("stays inside the canvas, keeps the shape and changes spot from the neighbour's", () => {
    for (const aspect of ["16:9", "9:16", "1:1"] as const) {
      let previous: number | undefined;
      for (let i = 0; i < 60; i++) {
        const plan = planCamera(aspect, slot, [], previous, rng)!;
        expect(plan.spot).not.toBe(previous);
        previous = plan.spot;
        for (const r of [plan.from, plan.to]) {
          expect(r.x).toBeGreaterThan(0);
          expect(r.y).toBeGreaterThan(0);
          expect(r.x + r.w).toBeLessThan(CANVAS[aspect].w);
          expect(r.y + r.h).toBeLessThan(CANVAS[aspect].h);
          expect(r.w).toBe(r.h);
          expect(r.w).toBeGreaterThanOrEqual(slot.minWidth);
          expect(r.w).toBeLessThanOrEqual(slot.maxWidth);
        }
        expect(planFits(plan, aspect, slot)).toBe(true);
      }
    }
  });

  it("keeps off banned areas and gives up when nothing fits", () => {
    const right = [{ x: 960, y: 0, w: 960, h: 1080 }];
    for (let i = 0; i < 40; i++) {
      const plan = planCamera("16:9", slot, right, undefined, rng)!;
      expect(sweptArea(plan).x + sweptArea(plan).w).toBeLessThanOrEqual(960);
    }
    expect(planCamera("16:9", slot, [{ x: 0, y: 0, w: 1920, h: 1080 }], undefined, rng)).toBeNull();
  });

  it("is checked against the clip's keyframes", () => {
    const plan = planCamera("16:9", slot, [], undefined, rng)!;
    expect(checkPath([{ p: 0, ...plan.from }, { p: 1, ...plan.to }], plan)).toEqual([]);
    expect(checkPath([{ p: 0, ...plan.from, x: plan.from.x + 40 }, { p: 1, ...plan.to }], plan)).toHaveLength(1);
    expect(checkPath(null, plan)).toHaveLength(1);
  });
});

describe("cameraDirections", () => {
  const dirs = (clips: Clip[], o = opts) => cameraDirections(clips, cameraRuns(clips, [item]), o);

  it("moves gently by default, differently in neighbouring clips", () => {
    const [a, b] = dirs([clip("a", { cameraTake: take }), clip("b")]);
    expect(a!.beats!.length).toBeGreaterThan(0);
    expect(a!.beats![0]).not.toEqual(b!.beats![0]);
    expect([a!.wander, b!.wander]).toEqual([0, 1]);
    expect(gentleBeats(20, "9:16", 0).length).toBeGreaterThan(gentleBeats(20, "16:9", 0).length);
  });

  it("holds still when the clip or the project says so", () => {
    expect(dirs([clip("a", { cameraTake: take, cameraStatic: true })])[0]).toEqual({ still: true });
    expect(dirs([clip("a", { cameraTake: take })], { ...opts, motion: false })[0]).toBeNull();
    expect(dirs([clip("a", { cameraTake: take, cameraOn: false })])[0]).toBeNull();
    expect(dirs([clip("a", { cameraTake: take })], { ...opts, cameraEnabled: false })[0]).toBeNull();
  });

  it("gives an empty slot no zoom, a planned clip no second move and a banned one no big layout", () => {
    expect(dirs([clip("a")])[0]).toEqual({ wander: 0 });
    const plan = planCamera("16:9", slot)!;
    expect(dirs([clip("a", { cameraTake: take, cameraPlan: plan })])[0]!.wander).toBeUndefined();
    const shots = { source: "adapt" as const, sig: "", beats: [{ at: 0, move: "cut" as const, zoom: 1.2, layout: "full" as const }] };
    const banned = dirs([clip("a", { cameraTake: take, cameraShots: shots, banned: [{ id: "z", x: 0, y: 0, w: 0.2, h: 0.2 }] })])[0]!;
    expect(banned.beats![0].layout).toBe("slot");
    expect(banned.keepOut).toHaveLength(1);
  });

  it("goes back to the slot where the video ends inside a clip", () => {
    const short = { ...take, outSec: 4 };
    const shots = { source: "adapt" as const, sig: "", beats: [{ at: 0, move: "cut" as const, zoom: 1.2, layout: "full" as const }] };
    const d = dirs([clip("a", { cameraTake: short, cameraShots: shots })])[0]!;
    expect(d.beats![d.beats!.length - 1]).toEqual({ at: 4, move: "cut", zoom: 1, layout: "slot" });
  });
});

describe("face framing", () => {
  const face: LibraryItem = { ...item, face: [[0, 0.2, 0.4], [10, 0.6, 0.4]] };

  it("follows the path, unless the user placed the picture or turned it off", () => {
    expect(faceAt(face.face, 5)).toEqual({ cx: 0.4, cy: 0.4 });
    expect(faceAt(face.face, 99)).toEqual({ cx: 0.6, cy: 0.4 });
    expect(faceAt([], 1)).toBeNull();
    expect(framing(take, face, 0, true).cx).toBe(0.2);
    expect(framing(take, face, 0, false).cx).toBe(0.5);
    expect(framing({ ...take, manualFrame: true }, face, 0, true).cx).toBe(0.5);
  });

  it("goes to the export with the video", () => {
    const clips = [clip("a", { cameraTake: take })];
    expect(exportCamera(clips, [face], clips).perClip[0][0].track).toEqual(face.face);
    expect(exportCamera(clips, [face], clips, true, false).perClip[0][0].track).toBeUndefined();
  });
});

describe("adapt camera", () => {
  const s = (start: number, end: number, score = 0.2, over: Partial<Sentence> = {}): Sentence => ({ start, end, text: `line ${start}`, score, ...over });
  const sentences = [s(0, 5), s(5, 9), s(9, 12, 0.9, { words: [{ t: 9, word: "Two" }, { t: 10.5, word: "pointers." }] }), s(12, 20), s(20, 24)];

  it("reads only known events for known sentences", () => {
    const reply = '```json\n{"events":[{"i":0,"event":"hook"},{"i":2,"event":"punchline","word":"pointers"},{"i":9,"event":"hook"},{"i":1,"event":"explode"}]}\n```';
    expect(parseAgentReply(reply, sentences)!.map((l) => l.event)).toEqual(["hook", "explanation", "punchline", "explanation", "explanation"]);
    expect(parseAgentReply("sure!", sentences)).toBeNull();
    expect(parseAgentReply('```json\n{"events":[{"i":0,"event":"toString"}]}\n```', sentences)).toBeNull();
    expect(agentPrompt([s(0, 1, 0.5, { text: "a|b\nc" })])).toContain("|a b c");
  });

  it("opens full, lands the punchline on its word and returns to the plain shot", () => {
    const labels: Label[] = [{ event: "hook" }, { event: "question" }, { event: "punchline", word: "pointers" }, { event: "explanation" }, { event: "conclusion" }];
    const beats = videoBeats(sentences, labels);
    expect(beats.map((b) => [b.at, b.move, b.zoom, b.layout])).toEqual([
      [0, "quick", 1.15, "full"],
      [2.5, "cut", 1, "slot"],
      [5, "ramp", 1.06, "slot"],
      [9, "cut", 1, "slot"],
      [10.5, "cut", 1.2, "spotlight"],
      [12, "cut", 1, "slot"],
      [20, "ramp", 1, "full"],
    ]);
  });

  it("never punches twice in a row", () => {
    const beats = videoBeats(sentences, sentences.map(() => ({ event: "surprise" as const })));
    const sharp = beats.filter((b) => b.zoom >= 1.15).map((b) => b.at);
    for (let i = 1; i < sharp.length; i++) expect(sharp[i] - sharp[i - 1]).toBeGreaterThanOrEqual(3);
    expect(sharp.length).toBeLessThan(sentences.length);
  });

  it("works from the sound alone", () => {
    // 0.1 s steps: speech, pause, louder speech
    const db = [...Array(20).fill(-20), ...Array(10).fill(-70), ...Array(20).fill(-8), ...Array(5).fill(-70)];
    const found = sentencesFromLoudness({ step: 0.1, db });
    expect(found.sentences.map((x) => [x.start, x.end])).toEqual([[0, 2], [3, 5]]);
    expect(found.sentences[1].score).toBeGreaterThan(found.sentences[0].score);
    expect(labelsBySound(found.sentences).map((l) => l.event)).toEqual(["hook", "punchline"]);
    expect(sentencesFromLoudness({ step: 0.1, db: [] }).sentences).toEqual([]);
  });

  it("cuts the video's beats into the clips, leaving static and hand-edited ones alone", () => {
    const beats = new Map([["v", [{ at: 0, move: "cut" as const, zoom: 1.1 }, { at: 14, move: "cut" as const, zoom: 1.2 }, { at: 24, move: "cut" as const, zoom: 1 }]]]);
    const manual = { source: "manual" as const, sig: "", beats: [] };
    const clips = [clip("a", { cameraTake: take }), clip("b"), clip("c", { cameraStatic: true }), clip("d", { cameraShots: manual })];
    const shots = clipShots(clips, cameraRuns(clips, [item]), beats);
    expect(shots[0]!.beats.map((b) => b.at)).toEqual([0]);
    // the shot running at the cut carries over, later beats move to the clip's own time
    expect(shots[1]!.beats.map((b) => [b.at, b.zoom])).toEqual([[0, 1.1], [4, 1.2]]);
    expect(shots[2]).toBeNull();
    expect(shots[3]).toBeNull();
  });
});
