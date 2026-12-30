import { describe, expect, it } from "vitest";
import { applyEdit, customizePrompt, parseEdit, regionSpans, type Listed } from "../src/lib/sound/customize";
import { addRegion, dropClipSounds, newDesign, normalizeDesign, patchRegion, removeRegion } from "../src/lib/sound/design";
import { planProject } from "../src/lib/sound/project";
import { validateSeries } from "../src/lib/sound/schema";
import type { Clip, Project } from "../src/lib/types";

const items = Array.from({ length: 3 }, (_, i) => ({ at: (1 + i * 0.4) / 10, x: 0.5 }));
const times = {
  sig: "",
  at: {},
  series: [{ id: "old book.flip.1", kind: "flip" as const, component: "old book", label: "page", items }],
  events: [{ id: "drop", type: "land" as const, at: 0.6 }],
};
const clip = (id: string): Clip => ({ id, name: id, promptMode: "auto", prompt: "p", idea: "i", durationSec: 10, autoDuration: false, cameraOn: false, layoutCamera: false, versions: [{ id: "v1", batch: "b", createdAt: 0, note: "" }], current: 0, props: null, status: "ready", sfx: { times } });
const project = (design = newDesign()) => ({ id: "p", name: "p", aspect: "9:16", fps: 60, clips: [clip("c1")], library: [], cameraEnabled: false, soundDesign: design }) as unknown as Project;
const cues = (p: Project) => planProject(p, [], []).cues;
const summary = (p: Project) => cues(p).map((c) => `${c.type}@${c.time.toFixed(2)}`);

/** What the store does with a reply, for a bar over 0.5..4 s. */
function apply(p: Project, reply: string) {
  const region = p.soundDesign!.regions![0];
  const [span] = regionSpans(p.clips, region);
  const sound = planProject(p, [], []);
  const events = sound.events.filter((e) => e.source !== "manual" && e.time >= span.from && e.time < span.to);
  const listed: Listed[] = events.map((event, n) => ({ ref: `s${n + 1}`, event, at: event.time }));
  const window = { from: span.from, to: span.to };
  const edit = parseEdit(reply, 10, window, listed.map((l) => l.ref))!;
  let n = 0;
  const sounds = applyEdit(span, 0, events, listed, edit, () => `n${n++}`);
  p.soundDesign = patchRegion(p.soundDesign!, region.id, { applied: [{ clipId: "c1", from: span.from / 10, to: span.to / 10, sounds }] });
}

describe("customize effects", () => {
  const bar = () => project(addRegion(newDesign(), { id: "r1", clipId: "c1", local: 0.5, duration: 3.5, prompt: "" }));

  it("keeps runs of components with any name", () => {
    const raw = ["page counter.count.1", "старая книга.flip.1", "bad|id", ""].map((id) => ({ id, kind: "flip", label: "", items: [{ t: 1, x: 0 }] }));
    expect(validateSeries(raw, 10).map((s) => s.id)).toEqual(["page counter.count.1", "старая книга.flip.1"]);
  });

  it("flips every page by default", () => {
    expect(summary(project())).toEqual(["flip@1.00", "flip@1.40", "flip@1.80", "land@6.00"]);
  });

  it("changes only the sounds under the bar, keeps them over a new plan and gives them back without it", () => {
    const p = bar();
    apply(p, '```json\n{"add":[{"at":3,"sound":"thud","what":"cover"},{"at":8,"sound":"thud"}],"change":[{"id":"s2","sound":"tear"}],"remove":["s3","made up"]}\n```');
    const after = ["flip@1.00", "tear@1.40", "thud@3.00", "land@6.00"];
    expect(summary(p)).toEqual(after);
    // measured and directed again: the bar still wins inside its window
    p.clips[0].sfx!.direction = { sig: "x", cues: [{ id: "puff@2", at: 0.2, sound: "puff", what: "" }], series: [], missing: [] };
    expect(summary(p)).toEqual(after);
    // saved and loaded
    p.soundDesign = normalizeDesign(JSON.parse(JSON.stringify(p.soundDesign)))!;
    expect(summary(p)).toEqual(after);
    p.soundDesign = removeRegion(p.soundDesign, "r1");
    expect(summary(p)).toContain("puff@2.00");
    expect(summary(p)).toContain("flip@1.80");
  });

  it("refuses a useless reply and goes with its clip", () => {
    expect(parseEdit("no", 10, { from: 0, to: 1 }, [])).toBeNull();
    expect(dropClipSounds(bar().soundDesign!, "c1").regions).toEqual([]);
  });

  it("tells the model the window, its sounds and the request", () => {
    const input = { clipId: "c1", name: "One", duration: 10, script: "s", prompt: "p", idea: "i", html: "<i></i>", components: [], at: {}, events: [], series: [] };
    const [event] = planProject(project(), [], []).events;
    const text = customizePrompt(input, [], "", { from: 0.5, to: 4 }, [{ ref: "s1", event, at: 1 }], "add a sound to the book");
    expect(text).toContain("WINDOW 0.5 to 4");
    expect(text).toContain("s1|1|flip|");
    expect(text).toContain("add a sound to the book");
  });
});
