// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { captionAt, paintCaptions, type Captions } from "../src/captions";

const captions: Captions = {
  lines: [{ t: 1, end: 3, words: [{ t: 1, end: 1.4, word: "Hello" }, { t: 2, end: 2.4, word: "there" }] }],
  look: { font: "sans-serif", color: "#fff", accent: "rgb(59, 130, 246)", background: "#000", size: 50, edge: "bottom", offset: 54 },
};

describe("captions", () => {
  it("marks the word being said, also through the pause after it", () => {
    expect(captionAt(captions.lines, 0.5)).toBeNull();
    expect([1, 1.7, 2.1].map((t) => captionAt(captions.lines, t)?.word)).toEqual([0, 0, 1]);
    expect(captionAt(captions.lines, 3)).toBeNull();
  });

  it("paints one layer and takes it away", () => {
    const host = document.createElement("div");
    paintCaptions(host, captions, 2.1);
    paintCaptions(host, captions, 2.2);
    expect(host.children).toHaveLength(1);
    expect(host.textContent).toBe("Hello there");
    const spans = [...host.querySelectorAll("span")];
    expect(spans.map((s) => s.style.color)).toEqual(["", "rgb(59, 130, 246)"]);
    paintCaptions(host, captions, 5);
    expect(host.children).toHaveLength(0);
  });
});
