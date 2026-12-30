import { describe, expect, it } from "vitest";
import { useStore } from "../src/lib/store";

describe("switching panels", () => {
  it('closes "My elements" when the tab changes', () => {
    useStore.setState({ tab: "timeline", libraryOpen: true });
    useStore.getState().setTab("timeline");
    expect(useStore.getState().libraryOpen).toBe(true);
    useStore.getState().setTab("scripts");
    expect(useStore.getState().libraryOpen).toBe(false);
  });
});
