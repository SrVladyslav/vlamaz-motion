/**
 * The semantic events shared by all projects: `effects/events.json`. A sound is tagged with one, the effects agent
 * gives components one, and that is how the two meet. Until the user changes something the file does not exist and
 * the built-in list applies.
 */
import { api } from "./tauri";
import type { SemanticEvent } from "./types";

const seed = (key: string, description: string): SemanticEvent => ({ key, description, auto: false });

export const DEFAULT_EVENTS: SemanticEvent[] = [
  seed("appear", "a neutral element comes into view"),
  seed("pop", "a small element (node, badge, dot, icon) pops into existence"),
  seed("disappear", "an element leaves or is dismissed"),
  seed("transition", "a large element or a whole scene slides, wipes or swaps in"),
  seed("highlight", "attention is drawn to a key word, value or result"),
  seed("success", "something works, passes or wins"),
  seed("error", "something fails, breaks or is wrong"),
  seed("warning", "a risk or caveat is shown"),
  seed("typing", "text or code is typed out"),
  seed("connect", "a link or arrow joins two things"),
  seed("reveal", "a chart, figure or big answer is unveiled"),
  seed("click", "a button, option or item is selected"),
];

/** Lower case words joined by "-": what the agent repeats back. Empty when nothing usable is left. */
export const eventKey = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);

/** Throws when the file is damaged: an unreadable list must never be replaced by the built-in one. */
export function parseEvents(text: string): SemanticEvent[] {
  if (!text.trim()) return DEFAULT_EVENTS;
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list) || !list.every((e) => e && typeof e.key === "string" && typeof e.description === "string")) throw new Error("events.json is damaged");
  return (list as SemanticEvent[]).map((e) => ({ ...e, auto: e.auto === true }));
}

export const loadEvents = async (): Promise<SemanticEvent[]> => parseEvents(await api.eventsRead());

let queue: Promise<unknown> = Promise.resolve();

/** Reads the list, changes it and writes it back, one change at a time. Returns the new list. */
export function changeEvents(change: (list: SemanticEvent[]) => SemanticEvent[]): Promise<SemanticEvent[]> {
  const run = queue.then(async () => {
    const next = change(await loadEvents());
    await api.eventsWrite(JSON.stringify(next, null, 2));
    return next;
  });
  queue = run.catch(() => {});
  return run;
}
