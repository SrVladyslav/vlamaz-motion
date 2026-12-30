/** The demo from end to end: the real SDK runs the clip, its events are checked, placed and planned. */
import { describe, expect, it } from "vitest";
import sdkJs from "../../motion-sdk/dist/motion-sdk.js?raw";
import clipHtml from "./fixtures/sound-demo-clip.html?raw";
import { newDesign } from "../src/lib/sound/design";
import { planProject } from "../src/lib/sound/project";
import { mixCues } from "../src/lib/sound/render";
import { SAMPLE_RATE, validateEvents } from "../src/lib/sound/schema";
import { synthesize } from "../src/lib/sound/synth";
import type { Project } from "../src/lib/types";

const TIMES = [0.43, 3.21, 3.54, 3.68, 5.06, 6.06, 7.05, 7.43, 8.78, 10.21, 13.45, 14.16, 14.83, 15.3, 15.67, 17.61, 18.43, 19.16, 20.33, 21.43, 22.17];

describe("sound demo", () => {
  it("gets every declared moment a sound, at its time", async () => {
    Object.assign(window, { __MOTION_CONFIG__: { width: 1920, height: 1080, camera: false } });
    new Function(sdkJs)();
    const script = /<script>([\s\S]*)<\/script>/.exec(clipHtml)![1];
    new Function(script)();
    await new Promise((r) => setTimeout(r, 0));
    const handle = window as unknown as { __motion: { errors: string[]; seek(t: number): void; events(): { events: unknown; markers: unknown } } };
    for (const t of [0, 3.5, 10.3, 16, 22.9]) handle.__motion.seek(t);
    expect(handle.__motion.errors).toEqual([]);
    const declared = handle.__motion.events();
    const { events, diagnostics } = validateEvents(declared.events, declared.markers, "c");
    expect(diagnostics).toEqual([]);

    const project: Project = {
      id: "sound-demo", name: "d", aspect: "16:9", fps: 60, styleId: "vlamaz", cameraEnabled: false, library: [], connectorId: null, model: null, nextBatch: 2,
      soundDesign: newDesign(),
      clips: [{ id: "c", name: "c", promptMode: "manual", prompt: "", durationSec: 22.9, autoDuration: false, cameraOn: false, layoutCamera: false, versions: [], current: -1, props: null, status: "ready", sfx: { times: { sig: "", at: {}, events } } }],
    };
    const plan = planProject(project, [], []);
    expect(plan.skipped).toEqual([]);
    expect(plan.cues.map((c) => Math.round(c.time * 100) / 100)).toEqual(TIMES);
    const pcm = mixCues(plan.cues, (id) => synthesize(id)!.pcm, plan.duration, { masterDb: 0, busDb: newDesign().busDb });
    expect(pcm.l.length).toBe(Math.round(22.9 * SAMPLE_RATE));
    const peak = pcm.l.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(0.89);
  });
});
