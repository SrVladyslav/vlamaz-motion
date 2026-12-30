// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Map<string, string>();
const replies: string[] = [];
const requests: string[] = [];
vi.mock("../src/lib/tauri", () => ({
  fileUrl: (p: string) => p,
  api: {
    write: async (project: string, rel: string, content: string) => void files.set(`${project}/${rel}`, content),
    listScripts: async (project: string) => [...files].filter(([k]) => k.startsWith(`${project}/animation_scripts/`)).map(([, v]) => v),
    removeScript: async (project: string, id: string) => void files.delete(`${project}/animation_scripts/${id}.json`),
    projects: async () => [],
    connectorCancel: async () => {},
  },
  runConnector: async (...args: unknown[]) => (requests.push(JSON.stringify(args)), { kind: "event", event: { type: "result", id: "j", text: replies.shift() ?? "nothing" } }),
}));

const { useStore } = await import("../src/lib/store");
const { useScripts } = await import("../src/lib/scriptStore");

const json = (v: unknown) => "```json\n" + JSON.stringify(v) + "\n```";
const script = json({ title: "Cycles", blocks: [{ title: "Intro", from: 0, to: 6, direction: "nodes", sentences: ["Hello.", "Bye."] }] });
const scripts = () => useScripts.getState();
const send = async (text: string, reply: string) => {
  replies.push(reply);
  scripts().setInput(text);
  await scripts().send();
};

let n = 0;
beforeEach(() => {
  files.clear();
  replies.length = 0;
  requests.length = 0;
  scripts().setPunchline(true);
  scripts().setMode("generator");
  scripts().reset();
  const project = { id: `p${++n}`, name: "P", aspect: "16:9", fps: 30, styleId: "vlamaz", cameraEnabled: true, library: [], connectorId: "echo", model: null, nextBatch: 1, clips: [] };
  useStore.setState({ project: project as never, tab: "scripts", genText: "" });
});

describe("script generator", () => {
  it("writes, changes a selected sentence, undoes, saves, duplicates and deletes", async () => {
    await send("linked lists", script);
    expect(scripts().doc?.title).toBe("Cycles");
    expect([scripts().dirty, scripts().input, files.size]).toEqual([true, "", 0]);

    scripts().toggleSentence("s2");
    await send("warmer", json({ sentences: [{ id: "s2", texts: ["See you."] }] }));
    expect(scripts().doc?.blocks[0].sentences.map((s) => s.text)).toEqual(["Hello.", "See you."]);
    scripts().undo();
    expect(scripts().doc?.blocks[0].sentences[1].text).toBe("Bye.");

    expect(await scripts().save()).toBe(true);
    expect([scripts().dirty, files.size, scripts().saved.length]).toEqual([false, 1, 1]);
    await scripts().duplicate(scripts().doc!.id);
    expect(scripts().saved.map((d) => d.title).sort()).toEqual(["Cycles", "Cycles (copy)"]);
    await scripts().remove(scripts().doc!.id);
    expect([scripts().doc, files.size]).toEqual([null, 1]);
  });

  it("asks for the punchline style only when it is on, and never for Formatter", async () => {
    const styled = () => requests.at(-1)!.includes("unchline style");
    await send("linked lists", script);
    expect(styled()).toBe(true);
    await send("warmer", script);
    expect(styled()).toBe(true);

    scripts().reset();
    scripts().setPunchline(false);
    await send("linked lists", script);
    expect(styled()).toBe(false);

    scripts().reset();
    scripts().setPunchline(true);
    scripts().setMode("formatter");
    await send("Hello. Bye.", script);
    expect(styled()).toBe(false);
    await send("retitle it", script);
    expect(styled()).toBe(false);
  });

  it("keeps the text and the script when the model's reply is unusable", async () => {
    await send("linked lists", "no json");
    expect([scripts().doc, scripts().input, scripts().busy]).toEqual([null, "linked lists", null]);
    expect(useStore.getState().notice).toBeTruthy();
  });

  it("Use as script saves, fills the Manual box, empties the generator and leaves script mode", async () => {
    await send("linked lists", script);
    useStore.setState({ genText: "something else" });
    await scripts().useAsScript();
    expect([scripts().confirmUse, files.size]).toEqual([true, 0]);
    await scripts().useAsScript(true);
    const main = useStore.getState();
    expect([main.tab, main.genMode, files.size, scripts().doc]).toEqual(["timeline", "manual", 1, null]);
    expect(main.genText).toContain('[0-6s | Intro: nodes]\n"Hello. Bye."');
  });

  it("imports a pasted script: saved and opened, unless it has no timed block", async () => {
    expect(await scripts().importScript("just some words")).toBe(false);
    expect([scripts().doc, files.size]).toEqual([null, 0]);

    expect(await scripts().importScript('[0-6s | Intro: nodes]\n"Hello. Bye."')).toBe(true);
    expect([scripts().doc?.blocks[0].title, scripts().doc?.mode, scripts().dirty, files.size]).toEqual(["Intro", "formatter", false, 1]);
  });

  it("imports without replacing unsaved changes until the user answers", async () => {
    await send("linked lists", script);
    expect(await scripts().importScript('[0-6s | Other: nodes]\n"Hi."')).toBe(true);
    expect([scripts().doc?.title, files.size]).toEqual(["Cycles", 1]);
    await scripts().resolvePending("discard");
    expect(scripts().doc?.blocks[0].title).toBe("Other");
  });

  it("asks before closing the project over unsaved changes", async () => {
    await send("linked lists", script);
    await useStore.getState().closeProject();
    expect(useStore.getState().project).not.toBeNull();
    await scripts().resolvePending("discard");
    await vi.waitFor(() => expect(useStore.getState().project).toBeNull());
    expect(scripts().doc).toBeNull();
    expect([...files.keys()].some((k) => k.includes("animation_scripts"))).toBe(false);
  });
});
