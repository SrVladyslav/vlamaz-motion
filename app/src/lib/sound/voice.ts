/** Where the voice is heard on the timeline, from each camera video's loudness. */
import type { CameraRun } from "../camera";
import type { Loudness } from "../types";
import type { VoiceAnalysis } from "../cameraAgent";
import type { VoiceActivity } from "./render";
import type { VoiceMarker } from "./schema";

const STEP = 0.1;
/** Speech is this close to the loud part of a recording; a pause is well below it. */
const RANGE_DB = 22;
const SILENCE_DB = -55;

/** At most one punchline in this many seconds, and only a line said this strongly. */
const PUNCH_APART = 8;
const PUNCH_SCORE = 0.45;

/** The words the strongest lines land on. An acoustic guess at emphasis, not at what was felt. */
export function punchlines(itemId: string, sentences: VoiceAnalysis["sentences"]): VoiceMarker[] {
  const out: VoiceMarker[] = [];
  for (const s of [...sentences].sort((a, b) => b.score - a.score || a.start - b.start)) {
    const at = s.stress?.[0]?.t ?? s.start;
    if (s.score >= PUNCH_SCORE && out.every((m) => Math.abs(m.srcTime - at) >= PUNCH_APART)) out.push({ itemId, srcTime: at, kind: "punchline", word: s.stress?.[0]?.word || undefined });
  }
  return out.sort((a, b) => a.srcTime - b.srcTime);
}

export function voiceActivity(runs: CameraRun[], loudness: Record<string, Loudness>, duration: number): VoiceActivity {
  const speaking: boolean[] = Array.from({ length: Math.ceil(duration / STEP) }, () => false);
  for (const run of runs) {
    const l = loudness[run.item.id];
    if (!l?.db.length) continue;
    const sorted = [...l.db].sort((a, b) => a - b);
    const floor = Math.max(SILENCE_DB, sorted[Math.floor(sorted.length * 0.75)] - RANGE_DB);
    for (let i = Math.floor(run.tlStart / STEP); i < speaking.length && i * STEP < run.tlStart + run.length; i++) {
      const source = run.take.inSec + i * STEP - run.tlStart;
      const db = l.db[Math.floor(source / l.step)];
      if (db !== undefined && db > floor) speaking[i] = true;
    }
  }
  return { step: STEP, speaking };
}
