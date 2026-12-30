import { describe, expect, it } from "vitest";
import { parseScriptText, renderScriptText, type ScriptDoc, type ScriptMeta } from "../src/lib/scripts";

const meta: ScriptMeta = { id: "script-1", mode: "formatter", source: "", createdAt: 1, updatedAt: 1 };
const doc: ScriptDoc = {
  ...meta,
  title: "Binary search",
  blocks: [
    { id: "b1", title: "Hook", direction: "'mid' slams down on a[mid]: dust puffs", from: 0, to: 15, sentences: [{ id: "s1", text: "Half a million pages." }, { id: "s2", text: "Gone in one bite!" }] },
    { id: "b2", title: "", direction: "the counter ticks", from: 15, to: 18.4, sentences: [] },
  ],
};

describe("importing a pasted script", () => {
  it("reads back exactly what Copy full script writes", () => {
    const read = parseScriptText(renderScriptText(doc), meta, "Untitled")!;
    expect(renderScriptText(read)).toBe(renderScriptText(doc));
    expect(read.blocks[0]).toEqual(doc.blocks[0]);
    expect(read.blocks[1]).toMatchObject({ from: 15, to: 18.4, sentences: [] });
  });

  it("takes wrapped headings, other dashes and narration on the same line", () => {
    const read = parseScriptText("# My video\r\n[0s–3s: the dictionary\r\nflips open] “Open it.”\r\n\r\n[3 - 6 | Cut: the page tears]\r\nRip it\r\nin half.", meta, "Untitled")!;
    expect(read.title).toBe("My video");
    expect(read.blocks.map((b) => [b.from, b.to, b.sentences.map((s) => s.text).join(" ")])).toEqual([[0, 3, "Open it."], [3, 6, "Rip it in half."]]);
    expect(read.blocks[1]).toMatchObject({ title: "Cut", direction: "the page tears" });
  });

  it("refuses text without a timed block", () => {
    expect(parseScriptText("just some words", meta, "Untitled")).toBeNull();
  });
});
