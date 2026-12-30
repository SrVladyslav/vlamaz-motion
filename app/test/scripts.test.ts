import { describe, expect, it } from "vitest";
import { applyRevision, blockSelection, hydrateScript, keepsWords, normalizeScript, renderScriptText, reviseScriptPrompt, spokenText, toggleBlockUnits, type ScriptDoc } from "../src/lib/scripts";

const meta = { id: "script-a", mode: "generator" as const, source: "idea", createdAt: 1, updatedAt: 1 };
const reply = {
  title: "Linked list cycle",
  blocks: [
    { title: "Intro", from: 0, to: 6, direction: "draw nodes", sentences: ["Hello.", "We check cycles."] },
    { title: "Pointers", from: 6, to: 14, direction: "move pointers", sentences: ["Two pointers move."] },
    { title: "Match", from: 14, to: 20, direction: "highlight", sentences: ["They match."] },
  ],
};
const doc = () => normalizeScript(reply, meta, "Untitled") as ScriptDoc;

describe("normalizeScript", () => {
  it("numbers blocks and sentences and keeps the timings", () => {
    const d = doc();
    expect(d.blocks.map((b) => [b.id, b.from, b.to])).toEqual([["b1", 0, 6], ["b2", 6, 14], ["b3", 14, 20]]);
    expect(d.blocks.flatMap((b) => b.sentences.map((s) => s.id))).toEqual(["s1", "s2", "s3", "s4"]);
  });
  it("orders blocks, removes overlaps and fills missing timings", () => {
    const d = normalizeScript({ blocks: [{ from: 4, to: 9, sentences: ["b"] }, { from: 0, to: 6, sentences: ["a"] }, { sentences: ["c"] }] }, meta, "T")!;
    expect(d.title).toBe("T");
    for (let i = 1; i < d.blocks.length; i++) expect(d.blocks[i].from).toBeGreaterThanOrEqual(d.blocks[i - 1].to);
    for (const b of d.blocks) expect(b.to).toBeGreaterThan(b.from);
  });
  it("refuses a reply with nothing in it", () => {
    expect(normalizeScript({ blocks: [] }, meta, "T")).toBeNull();
    expect(normalizeScript(null, meta, "T")).toBeNull();
  });
});

describe("keepsWords", () => {
  it("ignores punctuation and case but not words", () => {
    expect(keepsWords("hello, we check cycles two pointers move they match", doc())).toBe(true);
    expect(keepsWords("Hello. We check loops. Two pointers move. They match.", doc())).toBe(false);
  });
});

describe("applyRevision", () => {
  it("changes only the selected sentence, whatever else the reply holds", () => {
    const d = doc();
    const r = applyRevision(d, { sentences: [{ id: "s2", texts: ["One.", "Two."] }, { id: "s3", texts: ["no"] }], blocks: [{ id: "b3", title: "no" }] }, ["s2"])!;
    expect(r.doc.blocks[0].sentences.map((s) => s.text)).toEqual(["Hello.", "One.", "Two."]);
    expect(r.doc.blocks.slice(1)).toEqual(d.blocks.slice(1));
    expect(r.selected).toEqual(["s2", "s5"]);
  });
  it("resizes a selected block and moves the later ones with it", () => {
    const d = doc();
    const r = applyRevision(d, { blocks: [{ id: "b2", from: 0, to: 10, sentences: ["Slower."] }] }, toggleBlockUnits([], d.blocks[1]))!;
    expect(r.doc.blocks.map((b) => [b.from, b.to])).toEqual([[0, 6], [6, 16], [16, 22]]);
    expect(r.doc.blocks[1]).toMatchObject({ title: "Pointers", direction: "move pointers" });
    expect(r.doc.blocks[0]).toEqual(d.blocks[0]);
    expect(r.doc.blocks[2].sentences).toEqual(d.blocks[2].sentences);
  });
  it("is null when the reply does not touch the selection", () => {
    expect(applyRevision(doc(), { sentences: [{ id: "s1", text: "x" }] }, ["s4"])).toBeNull();
  });
  it("replaces the whole script without a selection", () => {
    const r = applyRevision(doc(), { blocks: [{ from: 0, to: 3, sentences: ["New."] }] }, [])!;
    expect(r.doc).toMatchObject({ id: "script-a", title: "Linked list cycle", source: "idea" });
    expect(r.doc.blocks).toHaveLength(1);
  });
});

describe("selection", () => {
  it("is partial until every sentence of the block is in it", () => {
    const b = doc().blocks[0];
    expect(blockSelection(b, ["s1"])).toBe("some");
    expect(blockSelection(b, toggleBlockUnits(["s1"], b))).toBe("all");
    expect(toggleBlockUnits(["s1", "s2", "s4"], b)).toEqual(["s4"]);
  });
  it("tells the model what is selected", () => {
    const d = doc();
    const p = reviseScriptPrompt(d, "shorter", ["s1", "s3"]);
    expect(p).toContain("SELECTED BLOCKS: b2");
    expect(p).toContain("SELECTED SENTENCES: s1");
    expect(reviseScriptPrompt(d, "shorter", [])).not.toContain("SELECTED");
  });
});

describe("text and files", () => {
  it("renders the Manual prompt format", () => {
    expect(renderScriptText(doc())).toContain('Linked list cycle\n\n[0-6s | Intro: draw nodes]\n"Hello. We check cycles."');
  });
  it("copies only what is said, skipping silent blocks", () => {
    const d = doc();
    d.blocks[1].sentences = [];
    expect(spokenText(d)).toBe("Hello. We check cycles.\n\nThey match.");
  });
  it("reads back a saved script and rejects other files", () => {
    expect(hydrateScript(JSON.stringify(doc()))).toEqual(doc());
    expect(hydrateScript("{}")).toBeNull();
    expect(hydrateScript("nope")).toBeNull();
    expect(hydrateScript(JSON.stringify({ ...doc(), id: "../x" }))).toBeNull();
  });
});
