import { describe, expect, it } from "vitest";
import * as M from "../src/lib/music";
import { hydrateProject, serializeProject } from "../src/lib/persist";
import { effectsOf } from "../src/lib/sfx";
import { SAMPLE_RATE } from "../src/lib/sound/schema";
import type { LibraryItem, MusicBlock, Project } from "../src/lib/types";

const block = (more: Partial<MusicBlock> = {}): MusicBlock => ({ ...M.newBlock("a", "song", 0, 10), gainDb: -12, ...more });

describe("keyframes", () => {
  it("a new one takes the level of the one before it, or the block's volume", () => {
    let b = M.addKey(block(), 2).block;
    expect(b.keys).toEqual([{ at: 2, db: -12 }]);
    b = M.addKey(M.moveKey(b, 0, 2, -6), 5).block;
    expect(b.keys[1]).toEqual({ at: 5, db: -6 });
  });

  it("changes the level smoothly between two and holds it outside them", () => {
    const b = block({ keys: [{ at: 2, db: -20 }, { at: 6, db: 0 }] });
    expect(M.levelAt(b, 0)).toBe(-20);
    expect(M.levelAt(b, 4)).toBeCloseTo(-10);
    expect(M.levelAt(b, 2.4)).toBeLessThan(-19);
    expect(M.levelAt(b, 9)).toBe(0);
  });

  it("never passes a neighbour", () => {
    const b = block({ keys: [{ at: 2, db: 0 }, { at: 6, db: 0 }] });
    expect(M.moveKey(b, 0, 9, 0).keys[0].at).toBeLessThan(6);
  });

  it("the general volume moves all of them from the loudest, and keeps the shape at the limits", () => {
    const b = block({ keys: [{ at: 1, db: -30 }, { at: 3, db: -10 }] });
    expect(M.setVolume(b, -4).keys.map((k) => k.db)).toEqual([-24, -4]);
    expect(M.setVolume(b, -60).keys.map((k) => k.db)).toEqual([-60, -40]);
  });
});

describe("placing", () => {
  const two = [block(), block({ id: "b", start: 8 })];

  it("allows an overlap but not a block inside another, nor three at once", () => {
    expect(M.fits(two, two[1])).toBe(true);
    expect(M.fits(two, block({ id: "c", start: 2, length: 3 }))).toBe(false);
    expect(M.fits(two, block({ id: "c", start: 7, length: 12 }))).toBe(false);
    expect(M.place(two, block({ id: "c", start: 1 })).at(-1)!.start).toBe(18);
  });

  it("snaps to the end of a neighbour", () => {
    expect(M.snap(two, block({ id: "c" }), 18.1, 0.2)).toBe(18);
  });

  it("cuts into two that sound like the one before", () => {
    const b = block({ keys: [{ at: 1, db: -20 }, { at: 7, db: 0 }], fadeIn: { seconds: 1, points: [] } });
    const [left, right] = M.split([b], "a", 4, "r")!;
    expect([left.length, right.start, right.offset, right.length]).toEqual([4, 4, 4, 6]);
    expect(M.levelAt(left, 4)).toBeCloseTo(M.levelAt(b, 4), 0);
    expect(M.levelAt(right, 4)).toBeCloseTo(M.levelAt(b, 4), 0);
    expect(right.fadeIn.seconds).toBe(0);
    expect(M.split([b], "a", 20, "r")).toBeNull();
  });

  it("trims inside the file", () => {
    expect(M.trim(block(), "start", -3, 30).offset).toBe(0);
    expect(M.trim(block(), "end", 100, 30).length).toBe(30);
  });
});

describe("fades and the mix", () => {
  it("every preset rises from silence to full", () => {
    for (const points of Object.values(M.FADE_PRESETS)) {
      const curve = Array.from({ length: 21 }, (_, i) => M.fadeShape(points, i / 20));
      expect([curve[0], curve[20]]).toEqual([0, 1]);
      curve.slice(1).forEach((y, i) => expect(y).toBeGreaterThanOrEqual(curve[i]));
    }
  });

  it("crossfades at equal power over the overlap", () => {
    const blocks = [block(), block({ id: "b", start: 8 })];
    const [a, b] = blocks.map((x) => M.crossfades(blocks, x));
    expect([a.tail, b.head]).toEqual([2, 2]);
    for (const t of [8.2, 9, 9.8]) expect(M.envelopeAt(blocks[0], a, t) ** 2 + M.envelopeAt(blocks[1], b, t - 8) ** 2).toBeCloseTo(1);
  });

  it("plays each block at its place and level, and nothing when muted", () => {
    const tone = new Float32Array(SAMPLE_RATE * 2).fill(0.5);
    const pcm = () => ({ l: tone, r: tone });
    const b = block({ start: 1, length: 1, gainDb: -6 });
    const out = M.mixMusic([b], pcm, 3);
    expect(out.l[SAMPLE_RATE / 2]).toBe(0);
    expect(out.l[SAMPLE_RATE * 1.5]).toBeCloseTo(0.5 * 10 ** (-6 / 20), 3);
    expect(out.l[SAMPLE_RATE * 2.5]).toBe(0);
    expect(M.mixMusic([{ ...b, muted: true }], pcm, 3).l[SAMPLE_RATE * 1.5]).toBe(0);
  });
});

describe("Adapt volume", () => {
  // speech from 2 s to 4 s, and from 7 s to 8 s of a 10 s video
  const voice = { step: 0.1, speaking: Array.from({ length: 100 }, (_, i) => (i >= 20 && i < 40) || (i >= 70 && i < 80)) };

  it("puts the music 18 LU under the voice, and 9 dB higher in pauses", () => {
    expect(M.adaptLevels(-20, -12)).toEqual({ under: -26, open: -17 });
    expect(M.combineLufs([{ lufs: -20, seconds: 1 }, { lufs: -70, seconds: 9 }])).toBeCloseTo(-20);
  });

  it("writes keyframes that are down while someone speaks", () => {
    const keys = M.adaptKeys(block(), voice, { under: -26, open: -17 })!;
    const b = block({ keys });
    for (const t of [2, 3, 4, 7.5]) expect(M.levelAt(b, t)).toBe(-26);
    for (const t of [0, 1, 5.5, 9.5]) expect(M.levelAt(b, t)).toBe(-17);
    expect(keys.map((k) => k.at)).toEqual([...keys.map((k) => k.at)].sort((x, y) => x - y));
    expect(M.adaptKeys(block({ start: 20 }), voice, { under: -26, open: -17 })).toBeNull();
  });
});

describe("saved projects", () => {
  const song: LibraryItem = { id: "song", kind: "music", name: "Song", file: "assets/library/music/song.mp3", durationSec: 30 };

  it("keeps the music and drops what is damaged", () => {
    const b = block({ keys: [{ at: 1, db: -3 }] });
    const project = { id: "p", library: [song], clips: [], music: [b, { id: "bad" }] } as unknown as Project;
    expect(hydrateProject(serializeProject(project)).music).toEqual([b]);
  });

  it("never offers a shared music track as a sound effect", () => {
    expect(effectsOf([], [{ ...song, id: "shared" }])).toEqual([]);
  });
});

describe("speed", () => {
  it("Ctrl drag plays the same stretch of the file in less or more time", () => {
    const fast = M.stretch(block(), "end", -5);
    expect([fast.speed, fast.length, fast.start]).toEqual([2, 5, 0]);
    const slow = M.stretch(block({ start: 30 }), "start", -100);
    expect([slow.speed, slow.length, slow.start]).toEqual([0.5, 20, 20]);
    expect(M.stretch(block(), "start", -5).speed).toBe(1);
  });

  it("keyframes stay on their sound, and cut and trim count in file seconds", () => {
    const b = M.setSpeed(block({ keys: [{ at: 8, db: -6 }] }), 2);
    expect(M.timeOf(b, 8)).toBe(4);
    expect(M.keysInside(b)).toHaveLength(1);
    const [, right] = M.split([b], "a", 2, "r")!;
    expect([right.offset, right.speed, right.length]).toEqual([4, 2, 3]);
    expect(M.trim(b, "start", 1, 30).offset).toBe(2);
    expect(M.trim(b, "end", 100, 30).length).toBe(15);
  });

  it("is 1 in projects saved before it", () => {
    const { speed: _, ...old } = block();
    expect(M.normalizeMusic([old], [])![0].speed).toBe(1);
  });
});
