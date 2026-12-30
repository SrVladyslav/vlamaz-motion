import { describe, expect, it } from "vitest";
import { parseEffects } from "../src/lib/effects";

describe("shared effects index", () => {
  it("reads a list and refuses a damaged one, so it is never overwritten", () => {
    expect(parseEffects("[]")).toEqual([]);
    expect(parseEffects('[{"id":"lib-1","file":"pop.wav"}]')).toHaveLength(1);
    for (const bad of ["", "{}", "[null]", '[{"id":"x"}]']) expect(() => parseEffects(bad)).toThrow();
  });
});
