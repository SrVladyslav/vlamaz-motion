import { describe, expect, it } from "vitest";
import { alignWords } from "../src/lib/align";
import { captionBlocks, captionLines, captionLook, clipWords, editTranscripts, projectCaptions, subtitleBand } from "../src/lib/captions";
import { cameraRuns, clipCameraParts } from "../src/lib/camera";
import { normalizeRecording, spokenSentences } from "../src/lib/recording";
import type { Clip, LibraryItem, Project, TranscriptWord } from "../src/lib/types";

/** Words said one per half second. */
const said = (text: string, from = 0): TranscriptWord[] => text.split(" ").map((word, i) => ({ t: from + i * 0.5, end: from + i * 0.5 + 0.4, word }));

const item = (words: TranscriptWord[]): LibraryItem => ({ id: "v", kind: "camera", name: "me", file: "a.mp4", durationSec: 20, transcript: { model: "tiny", language: "en", words } });
const clip = (id: string, durationSec: number, more: Partial<Clip> = {}): Clip => ({ id, name: id, promptMode: "manual", prompt: "", durationSec, autoDuration: false, cameraOn: true, layoutCamera: true, versions: [], current: -1, props: null, ...more }) as Clip;
const take = { itemId: "v", inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 };

describe("alignWords", () => {
  it("keeps the script's spelling and the heard times", () => {
    const heard = said("neural networks learn form examples");
    const out = alignWords(heard, "Neural networks learn from examples.");
    expect(out.map((w) => w.word)).toEqual(["Neural", "networks", "learn", "form", "examples."]);
    expect(out.map((w) => w.t)).toEqual(heard.map((w) => w.t));
  });

  it("works for Ukrainian, forgiving a mishearing", () => {
    const out = alignWords(said("нейронні мережи навчаються"), "Нейронні мережі навчаються!");
    expect(out.map((w) => w.word)).toEqual(["Нейронні", "мережі", "навчаються!"]);
  });

  it("ignores a text that is not what was said", () => {
    const heard = said("we start with the data");
    expect(alignWords(heard, "a video about transformers")).toEqual(heard);
  });

  it("takes an edited transcript as written, times kept", () => {
    const heard = said("first the data goals in");
    const out = alignWords(heard, "First the data goes right in", true);
    expect(out.map((w) => w.word)).toEqual(["First", "the", "data", "goes", "right", "in"]);
    expect(out[0].t).toBe(0);
    expect(out[5].t).toBe(heard[4].t);
    expect(out.every((w, i) => i === 0 || w.t >= out[i - 1].t)).toBe(true);
  });
});

describe("captions", () => {
  it("follow the video across clips and trims", () => {
    const library = [item(said("one two three four five six seven eight"))];
    const clips = [clip("a", 2, { cameraTake: { ...take, inSec: 1 } }), clip("b", 2)];
    const parts = clipCameraParts(clips, cameraRuns(clips, library));
    expect(clipWords(parts[0], "").map((w) => [w.word, w.t])).toEqual([["three", 0], ["four", 0.5], ["five", 1], ["six", 1.5]]);
    expect(clipWords(parts[1], "").map((w) => w.word)).toEqual(["seven", "eight"]);
  });

  it("break lines at sentences, pauses and length", () => {
    const words = [...said("Hello there. A longer sentence that goes on"), ...said("after a pause", 10)];
    const lines = captionLines(words, 20, 30);
    expect(lines.map((l) => l.words.map((w) => w.word).join(" "))).toEqual(["Hello there.", "A longer sentence", "that goes on", "after a pause"]);
    for (let i = 1; i < lines.length; i++) expect(lines[i].t).toBeGreaterThanOrEqual(lines[i - 1].end);
  });

  it("are only made when turned on, and keep room", () => {
    const project = { aspect: "16:9", cameraEnabled: true, library: [item(said("hi all"))], clips: [clip("a", 3, { cameraTake: take })] } as unknown as Project;
    expect(projectCaptions(project, undefined)).toEqual([null]);
    expect(subtitleBand(project)).toBeNull();
    const on: Project = { ...project, subtitles: { on: true, position: "bottom", size: "m" } };
    expect(projectCaptions(on, undefined)[0]?.lines).toHaveLength(1);
    const band = subtitleBand(on)!;
    expect(band.y + band.h).toBeLessThanOrEqual(1);
    expect(band.y).toBeGreaterThan(0.8);
  });
});

describe("edited subtitles", () => {
  const project = { aspect: "16:9", cameraEnabled: true, subtitles: { on: true, position: "bottom", size: "m" }, library: [item(said("we lern from data. and then stop."))], clips: [clip("a", 5, { cameraTake: take, prompt: "we lern from data. and then stop." })] } as unknown as Project;
  const [first, second] = captionBlocks(project);
  const edit = (text: string) => ({ ...project, library: editTranscripts(project.library, [{ block: first, text }]) });

  it("are kept over the script's spelling", () => {
    expect(first.text).toBe("we lern from data.");
    const next = edit("we learn from data.");
    expect(captionBlocks(next).map((b) => b.text)).toEqual(["we learn from data.", second.text]);
  });

  it("can gain and lose words, times in order", () => {
    const words = edit("we really do learn.").library[0].transcript!.words;
    expect(words.map((w) => w.word).join(" ")).toBe("we really do learn. and then stop.");
    expect(words.every((w, i) => i === 0 || w.t >= words[i - 1].t)).toBe(true);
  });

  it("lose a line that is emptied", () => {
    expect(captionBlocks(edit("  ")).map((b) => b.text)).toEqual([second.text]);
  });

  it("move with the dragged position", () => {
    const moved: Project = { ...project, subtitles: { on: true, position: "bottom", size: "m", pos: { x: 0.25, y: 0.5 } } };
    const band = subtitleBand(moved)!;
    expect(band.y + band.h / 2).toBeCloseTo(0.5);
    expect(captionLook(undefined, "16:9", moved.subtitles!).pos).toEqual({ x: 480, y: 540 });
  });
});

describe("normalizeRecording", () => {
  const sentences = spokenSentences([...said("We start here."), ...said("Then the data flows in.", 2), ...said("That is all.", 6)]);
  const step = (sentence: number, cue?: string) => ({ sentence, cue, visual: "text", content: `s${sentence}`, note: "" });

  it("takes every time from the recording and covers the whole video", () => {
    const plan = normalizeRecording({ clips: [{ title: "A", from: 0, to: 0, script: [step(0)] }, { title: "B", from: 1, to: 2, script: [step(1, "data"), step(2)] }] }, sentences, 9);
    // the cut is in the middle of the pause between "here." (ends 1.4) and "Then" (2.0)
    expect(plan.map((c) => c.durationSec)).toEqual([1.7, 7.3]);
    expect(plan[0].speech).toBe("We start here.");
    expect(plan[1].idea).toContain("[1.3s-4.3s]");
    expect(plan[1].idea).toContain("[4.3s-7.3s]");
  });

  it("fills gaps and rejects unusable replies", () => {
    const plan = normalizeRecording({ clips: [{ from: 1 }, { from: 2 }, { from: 99 }] }, sentences, 9);
    expect(plan).toHaveLength(2);
    expect(plan.reduce((n, c) => n + c.durationSec, 0)).toBeCloseTo(9);
    expect(plan[0].speech).toContain("We start here.");
    expect(normalizeRecording({ clips: [{ from: 1.5 }] }, sentences, 9)).toEqual([]);
    expect(normalizeRecording(null, sentences, 9)).toEqual([]);
  });
});
