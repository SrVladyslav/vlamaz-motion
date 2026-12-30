import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const soundPcm = vi.fn();
const cameraLoudness = vi.fn();
vi.mock("../src/lib/tauri", () => ({ api: { soundPcm: (...a: unknown[]) => soundPcm(...a), cameraLoudness: (...a: unknown[]) => cameraLoudness(...a) } }));

const posted: { cues: unknown[]; files: Record<string, unknown>; seconds: number }[] = [];
vi.stubGlobal(
  "Worker",
  class {
    onmessage: (e: { data: unknown }) => void = () => {};
    postMessage(message: { id: number; cues: unknown[]; files: Record<string, unknown>; seconds: number }) {
      posted.push(message);
      this.onmessage({ data: { id: message.id, l: new Float32Array(1), r: new Float32Array(1) } });
    }
  },
);

const played: { left: Float32Array; right: Float32Array; stopped: boolean }[] = [];
vi.stubGlobal(
  "AudioContext",
  class {
    destination = {};
    resume = async () => {};
    createBuffer(_channels: number, length: number) {
      const data = [new Float32Array(length), new Float32Array(length)];
      return { data, getChannelData: (i: number) => data[i] };
    }
    createBufferSource() {
      let entry: (typeof played)[number];
      const source = {
        buffer: null as null | { data: Float32Array[] },
        connect: () => {},
        start: () => void played.push((entry = { left: source.buffer!.data[0], right: source.buffer!.data[1], stopped: false })),
        stop: () => void (entry.stopped = true),
      };
      return source;
    }
  },
);
afterAll(() => vi.unstubAllGlobals());

const { assetPcm, filePcm, filePeak, forgetFile, renderStem, stemKey } = await import("../src/lib/sound/stem");
const { audition } = await import("../src/lib/sound/audition");
const { db } = await import("../src/lib/sound/render");
const { newDesign } = await import("../src/lib/sound/design");

const interleaved = () => new Float32Array([0.5, -0.25, 0.1, 0.2]).buffer;
const sound = (cues: unknown[], assets: unknown[] = []) => ({ cues, assets, duration: 4 }) as never;
const project = (design = newDesign()) => ({ id: "p", clips: [], library: [], soundDesign: design }) as never;

beforeEach(() => {
  soundPcm.mockReset().mockResolvedValue(interleaved());
  cameraLoudness.mockReset();
  posted.length = 0;
  played.length = 0;
});

describe("reading sound files", () => {
  it("splits the channels and decodes a file once", async () => {
    const pcm = await filePcm("p", "a.wav", false);
    expect([...pcm!.l]).toEqual([0.5, expect.closeTo(0.1)]);
    expect([...pcm!.r]).toEqual([-0.25, expect.closeTo(0.2)]);
    await filePcm("p", "a.wav", false);
    expect(soundPcm).toHaveBeenCalledTimes(1);
    // the time of the peak, in seconds: the first sample here
    expect(await filePeak("p", "a.wav", false)).toBe(0);
  });

  it("shares a shared file between projects, and reads it again once forgotten", async () => {
    await filePcm("p1", "s.wav", true);
    await filePcm("p2", "s.wav", true);
    expect(soundPcm).toHaveBeenCalledTimes(1);
    forgetFile("p1", "s.wav", true);
    await filePcm("p1", "s.wav", true);
    expect(soundPcm).toHaveBeenCalledTimes(2);
  });

  it("gives null for an unreadable file and tries again next time", async () => {
    soundPcm.mockRejectedValueOnce(new Error("nope"));
    expect(await filePcm("p", "bad.wav", false)).toBeNull();
    expect(await filePcm("p", "bad.wav", false)).not.toBeNull();
  });

  it("finds the file of an asset", async () => {
    const assets = [{ id: "a1", source: "shared", file: "x.wav" }, { id: "synth:appear", source: "synth" }];
    await assetPcm("p", sound([], assets), "a1");
    expect(soundPcm).toHaveBeenCalledWith("p", "x.wav", true);
    expect((await assetPcm("p", sound([], assets), "synth:appear"))!.l.length).toBeGreaterThan(0);
    expect(await assetPcm("p", sound([], assets), "unknown")).toBeNull();
  });
});

describe("the effects track", () => {
  it("has the same key for the same mix, another one when a level changes", () => {
    const key = stemKey(project(), sound([]));
    expect(stemKey(project(), sound([]))).toBe(key);
    expect(stemKey(project({ ...newDesign(), masterDb: -3 }), sound([]))).not.toBe(key);
  });

  it("sends the uploaded sounds to the worker, but not the built-in ones", async () => {
    const assets = [{ id: "a1", source: "project", file: "y.wav" }, { id: "synth:appear", source: "synth" }];
    const pcm = await renderStem(project(), sound([{ assetId: "a1" }, { assetId: "a1" }, { assetId: "synth:appear" }], assets));
    expect(pcm.l).toHaveLength(1);
    expect(Object.keys(posted[0].files)).toEqual(["a1"]);
    expect(posted[0].seconds).toBe(4);
  });
});

describe("listening to one sound", () => {
  const pcm = () => ({ l: new Float32Array([1]), r: new Float32Array([1]) });

  it("applies gain and pan, and stops the sound before", () => {
    audition(pcm(), { gainDb: 0, pan: 0.5 });
    expect([played[0].left[0], played[0].right[0]]).toEqual([0.5, 1]);
    audition(pcm());
    expect(played[0].stopped).toBe(true);
    expect(played[1].left[0]).toBeCloseTo(db(-6));
  });
});
