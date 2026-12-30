import type { CameraLayout, CameraMove } from "./types";

/**
 * How the camera reacts to what is being said. "Adapt camera" decides what each sentence is (with the LLM, or from
 * the sound alone); this table decides what the camera does then. Change it here.
 */

export type NarrativeEvent = "hook" | "explanation" | "question" | "suspense" | "pause" | "punchline" | "revelation" | "surprise" | "serious" | "transition" | "conclusion";

export interface CameraReaction {
  move: CameraMove;
  zoom: number;
  layout?: CameraLayout;
  /** A sharp zoom change: never two in a row, and never close together. */
  punch?: boolean;
}

/** `null` = hold the shot as it is. */
export const CAMERA_RULES: Record<NarrativeEvent, CameraReaction | null> = {
  hook: { move: "quick", zoom: 1.15, layout: "full", punch: true },
  explanation: { move: "cut", zoom: 1 },
  question: { move: "ramp", zoom: 1.06 },
  suspense: { move: "ramp", zoom: 1.1 },
  pause: null,
  punchline: { move: "cut", zoom: 1.2, layout: "spotlight", punch: true },
  revelation: { move: "cut", zoom: 1.15, layout: "spotlight", punch: true },
  surprise: { move: "quick", zoom: 1.15, punch: true },
  serious: { move: "ramp", zoom: 1.08 },
  transition: { move: "cut", zoom: 1 },
  conclusion: { move: "ramp", zoom: 1, layout: "full" },
};

/** What the model is told each event means. */
export const EVENT_MEANING: Record<NarrativeEvent, string> = {
  hook: "the opening line that makes people stay",
  explanation: "plain explaining (the default)",
  question: "asks the viewer something",
  suspense: "builds up to something not said yet",
  pause: "a deliberate dramatic pause: keep the shot",
  punchline: "the payoff, the line to remember (rare)",
  revelation: "reveals the answer or the trick (rare)",
  surprise: "something unexpected",
  serious: "a warning or a grave point",
  transition: "moves on to the next topic",
  conclusion: "wraps up or asks for an action, at the end",
};

/** Seconds the hook holds the full screen before the slot comes back. */
export const HOOK_SECONDS = 2.5;
/** At most one spotlight in this many seconds. */
export const SPOTLIGHT_EVERY = 20;
/** Sharp zoom changes are at least this far apart. */
export const PUNCH_GAP = 3;
