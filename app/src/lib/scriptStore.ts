//! State of the Script generator: the open script, the saved ones and the request in flight.

import { brandScriptRule } from "./brand";
import { create } from "zustand";
import { translate } from "@/i18n";
import { uid } from "./persist";
import { PipelineError } from "./pipeline";
import {
  applyRevision,
  FORMATTER_SYSTEM,
  generatorSystem,
  hydrateScript,
  keepsWords,
  normalizeScript,
  parseScriptReply,
  parseScriptText,
  renderScriptText,
  reviseSystem,
  reviseScriptPrompt,
  toggleBlockUnits,
  toggleUnit,
  writeUserPrompt,
  type ScriptDoc,
  type ScriptMeta,
  type ScriptMode,
} from "./scripts";
import { useStore } from "./store";
import { api } from "./tauri";

const MODE_KEY = "vlamaz.scriptMode";
const PUNCHLINE_KEY = "vlamaz.punchlineScripts";

interface ScriptState {
  doc: ScriptDoc | null;
  /** The open script has changes its file does not have. */
  dirty: boolean;
  /** The scripts saved in the project, newest first. */
  saved: ScriptDoc[];
  mode: ScriptMode;
  /** Generator scripts open with a question, loop back to it and are told with humour. */
  punchline: boolean;
  input: string;
  selected: string[];
  /** The script before the last change by the model. */
  previous: ScriptDoc | null;
  busy: { jobId: string | null } | null;
  /** What waits for "save the changes?" to be answered. */
  pending: (() => void) | null;
  /** "Use as script" waits because the Generate box holds other text. */
  confirmUse: boolean;
  /** The block to scroll to (a new object each time). */
  reveal: { blockId: string } | null;

  setInput(input: string): void;
  setMode(mode: ScriptMode): void;
  setPunchline(on: boolean): void;
  toggleSentence(id: string): void;
  toggleBlock(blockId: string, reveal?: boolean): void;
  clearSelection(): void;
  /** Writes a new script from the input, or changes the open one. */
  send(): Promise<void>;
  /** Writes the open script again from what was first sent. */
  regenerate(): Promise<void>;
  stop(): void;
  undo(): void;
  save(): Promise<boolean>;
  newScript(): void;
  open(id: string): void;
  duplicate(id: string): Promise<void>;
  /** Saves a pasted script and opens it. False = the text has no timed block, or it could not be saved. */
  importScript(pasted: string): Promise<boolean>;
  remove(id: string): Promise<void>;
  /** True when `then` has to wait: there are unsaved changes and the user is asked about them. */
  guard(then: () => void): boolean;
  resolvePending(answer: "save" | "discard" | "cancel"): Promise<void>;
  useAsScript(replace?: boolean): Promise<void>;
  cancelUse(): void;
  /** Forgets everything (the project changed). */
  reset(): void;
}

const path = (id: string) => `animation_scripts/${id}.json`;
const notify = (message: string) => useStore.getState().setNotice(message);
const projectId = () => useStore.getState().project?.id ?? null;
const blank = { doc: null, dirty: false, input: "", selected: [], previous: null, pending: null, confirmUse: false, reveal: null };
const newestFirst = (list: ScriptDoc[]) => [...list].sort((a, b) => b.updatedAt - a.updatedAt);

export const useScripts = create<ScriptState>((set, get) => {
  /** Grows when the project changes, so a late reply is dropped. */
  let session = 0;

  async function write(doc: ScriptDoc): Promise<boolean> {
    const project = projectId();
    if (!project) return false;
    try {
      await api.write(project, path(doc.id), JSON.stringify(doc, null, 2));
    } catch (e) {
      notify(translate("notice.saveFailed", { error: String(e) }));
      return false;
    }
    if (project === projectId()) set((s) => ({ saved: newestFirst([doc, ...s.saved.filter((d) => d.id !== doc.id)]) }));
    return true;
  }

  /** Runs one request and applies its result, unless the project was left meanwhile. */
  async function request(run: (onJob: (id: string) => void) => Promise<() => void>) {
    if (get().busy) return;
    const mine = session;
    set({ busy: { jobId: null } });
    try {
      const apply = await run((jobId) => mine === session && set({ busy: { jobId } }));
      if (mine === session) apply();
    } catch (e) {
      if (mine === session && (e as PipelineError).kind !== "cancelled") notify((e as Error).message);
    } finally {
      if (mine === session) set({ busy: null });
    }
  }

  /** A whole new script from the idea or narration. */
  async function writeScript(mode: ScriptMode, source: string, meta: ScriptMeta, onJob: (id: string) => void) {
    /** A formatter reply that changed words: used only when no retry does better. */
    let reworded: ScriptDoc | null = null;
    try {
      const doc = await useStore.getState().askModel({
        title: translate("job.titleScript"),
        system: (mode === "formatter" ? FORMATTER_SYSTEM : generatorSystem(get().punchline)) + brandScriptRule(),
        prompt: writeUserPrompt(mode, source),
        onJob,
        parse: (reply) => {
          const next = normalizeScript(parseScriptReply(reply), meta, translate("scripts.untitled"));
          if (next && mode === "formatter" && !keepsWords(source, next)) {
            reworded = next;
            return null;
          }
          return next;
        },
      });
      return { doc, reworded: false };
    } catch (e) {
      if (!reworded || (e as PipelineError).kind !== "content") throw e;
      return { doc: reworded as ScriptDoc, reworded: true };
    }
  }

  return {
    ...blank,
    saved: [],
    mode: typeof localStorage !== "undefined" && localStorage.getItem(MODE_KEY) === "formatter" ? "formatter" : "generator",
    punchline: typeof localStorage === "undefined" || localStorage.getItem(PUNCHLINE_KEY) !== "off",
    busy: null,

    setInput: (input) => set({ input }),
    setMode(mode) {
      localStorage.setItem(MODE_KEY, mode);
      set({ mode });
    },
    setPunchline(on) {
      localStorage.setItem(PUNCHLINE_KEY, on ? "on" : "off");
      set({ punchline: on });
    },
    toggleSentence: (id) => set((s) => ({ selected: toggleUnit(s.selected, id) })),
    toggleBlock(blockId, reveal) {
      const block = get().doc?.blocks.find((b) => b.id === blockId);
      if (!block) return;
      set((s) => ({ selected: toggleBlockUnits(s.selected, block), ...(reveal ? { reveal: { blockId } } : {}) }));
    },
    clearSelection: () => set({ selected: [] }),

    async send() {
      const { doc, input, mode, selected } = get();
      const text = input.trim();
      if (!text) return;
      // the text stays in the box until the reply is in: it is still there if the model fails
      const sent = () => (get().input === input ? "" : get().input);
      await request(async (onJob) => {
        if (!doc) {
          const now = Date.now();
          const result = await writeScript(mode, text, { id: uid("script"), mode, source: text, createdAt: now, updatedAt: now }, onJob);
          return () => {
            set({ doc: result.doc, dirty: true, input: sent(), selected: [], previous: null });
            if (result.reworded) notify(translate("scripts.reworded"));
          };
        }
        const next = await useStore.getState().askModel({
          title: translate("job.titleScriptChange"),
          // a Formatter script holds the user's own words: the style does not apply
          system: reviseSystem(get().punchline && doc.mode === "generator") + brandScriptRule(),
          prompt: reviseScriptPrompt(doc, text, selected),
          onJob,
          parse: (reply) => applyRevision(doc, parseScriptReply(reply), selected),
        });
        // the selection may have changed while waiting: keep the newer one
        return () => set((s) => ({ doc: next.doc, dirty: true, previous: doc, input: sent(), selected: s.selected.join() === selected.join() ? next.selected : [] }));
      });
    },

    async regenerate() {
      const { doc } = get();
      if (!doc?.source) return;
      await request(async (onJob) => {
        const result = await writeScript(doc.mode, doc.source, doc, onJob);
        return () => {
          set({ doc: result.doc, dirty: true, previous: doc, selected: [] });
          if (result.reworded) notify(translate("scripts.reworded"));
        };
      });
    },

    stop() {
      const jobId = get().busy?.jobId;
      if (jobId) useStore.getState().cancelJob(jobId);
    },

    undo() {
      const { previous, busy } = get();
      if (previous && !busy) set({ doc: previous, previous: null, dirty: true, selected: [] });
    },

    async save() {
      const { doc } = get();
      if (!doc) return false;
      const next = { ...doc, updatedAt: Date.now() };
      if (!(await write(next))) return false;
      // changed again while the file was being written: still unsaved
      set((s) => (s.doc === doc ? { doc: next, dirty: false } : {}));
      return true;
    },

    newScript() {
      if (get().busy || get().guard(() => get().newScript())) return;
      set({ ...blank });
    },
    open(id) {
      const { busy, doc, saved, guard } = get();
      if (busy || doc?.id === id || guard(() => get().open(id))) return;
      const found = saved.find((d) => d.id === id);
      if (found) set({ ...blank, doc: found });
    },

    async duplicate(id) {
      const found = get().saved.find((d) => d.id === id);
      if (!found) return;
      const now = Date.now();
      await write({ ...found, id: uid("script"), title: translate("scripts.copyName", { name: found.title }), createdAt: now, updatedAt: now });
    },

    async importScript(pasted) {
      const now = Date.now();
      const doc = parseScriptText(pasted, { id: uid("script"), mode: "formatter", source: "", createdAt: now, updatedAt: now }, translate("scripts.untitled"));
      if (!doc || !(await write(doc))) return false;
      const show = () => set({ ...blank, doc });
      if (!get().busy && !get().guard(show)) show();
      return true;
    },

    async remove(id) {
      const project = projectId();
      if (!project || (get().busy && get().doc?.id === id)) return;
      try {
        await api.removeScript(project, id);
      } catch (e) {
        notify(String(e));
        return;
      }
      set((s) => ({ saved: s.saved.filter((d) => d.id !== id), ...(s.doc?.id === id ? blank : {}) }));
    },

    guard(then) {
      if (!get().dirty) return false;
      set({ pending: then });
      return true;
    },

    async resolvePending(answer) {
      const then = get().pending;
      set({ pending: null });
      if (!then || answer === "cancel") return;
      if (answer === "save") {
        if (!(await get().save())) return;
      } else {
        // back to what is on disk (nothing, for a script never saved)
        const { doc, saved } = get();
        set({ ...blank, doc: saved.find((d) => d.id === doc?.id) ?? null });
      }
      then();
    },

    async useAsScript(replace) {
      const { doc, busy } = get();
      if (!doc || busy) return;
      const script = renderScriptText(doc);
      const main = useStore.getState();
      if (!replace && main.genText.trim() && main.genText.trim() !== script) return set({ confirmUse: true });
      set({ confirmUse: false });
      // saved first: the generator is emptied afterwards, so a failed save stops here
      if (!(await get().save())) return;
      main.setGenText(script);
      main.setGenMode("manual");
      main.setLibraryOpen(false);
      set({ ...blank });
      main.setTab("timeline");
    },
    cancelUse: () => set({ confirmUse: false }),

    reset() {
      get().stop();
      session++;
      set({ ...blank, saved: [], busy: null });
    },
  };
});

/** Reads the scripts of the open project; a file that is not a script is left out. */
async function load(project: string) {
  try {
    const files = await api.listScripts(project);
    if (project !== projectId()) return;
    useScripts.setState({ saved: newestFirst(files.map(hydrateScript).filter((d): d is ScriptDoc => d !== null)) });
  } catch (e) {
    notify(String(e));
  }
}

// Leaving a project forgets its scripts; opening one reads them.
useStore.subscribe((s, before) => {
  const id = s.project?.id ?? null;
  if (id === (before.project?.id ?? null)) return;
  useScripts.getState().reset();
  if (id) void load(id);
});

useStore.setState({ leaveGuard: (then) => useScripts.getState().guard(then) });
