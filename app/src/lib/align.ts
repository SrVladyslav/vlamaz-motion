//! Matching the words heard in a video with the written script, so subtitles keep the script's spelling and the
//! speech engine's timing. Pure functions.

import type { TranscriptWord } from "./types";

const normalize = (w: string) =>
  w
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, "");

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** 2 = the same word, 1 = close enough to be a mishearing of it, 0 = another word. */
function similarity(a: string, b: string): number {
  if (a === b) return 2;
  const long = Math.max(a.length, b.length);
  return long >= 4 && 1 - distance(a, b) / long >= 0.6 ? 1 : 0;
}

/** Index pairs (heard, written) of the best in-order matching. */
function matches(heard: string[], written: string[]): [number, number][] {
  const n = heard.length;
  const m = written.length;
  const w = m + 1;
  const score = new Int32Array((n + 1) * w);
  const pair = new Uint8Array(n * m);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = similarity(heard[i], written[j]);
      pair[i * m + j] = s;
      const skip = Math.max(score[(i + 1) * w + j], score[i * w + j + 1]);
      score[i * w + j] = s ? Math.max(skip, score[(i + 1) * w + j + 1] + s) : skip;
    }
  }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    const s = pair[i * m + j];
    if (s && score[i * w + j] === score[(i + 1) * w + j + 1] + s) out.push([i++, j++]);
    else if (score[i * w + j] === score[(i + 1) * w + j]) i++;
    else j++;
  }
  return out;
}

const tokens = (text: string) => text.split(/\s+/).filter((t) => normalize(t));

/**
 * The heard words with the script's spelling where they match.
 *
 * Without `exact` (the script as written before recording): words that do not match stay as heard, and a script that
 * matches less than half of them (another text, or only a brief) is ignored.
 *
 * With `exact` (the user edited the transcript itself): the text wins everywhere. Words replaced between two matches
 * share the time the heard ones took.
 */
export function alignWords(heard: TranscriptWord[], script: string, exact = false): TranscriptWord[] {
  const written = tokens(script);
  if (!heard.length || !written.length) return heard;
  const found = matches(
    heard.map((h) => normalize(h.word)),
    written.map(normalize),
  );
  if (!exact) {
    if (found.length < heard.length / 2) return heard;
    const out = heard.slice();
    for (const [i, j] of found) if (!heard[i].fixed) out[i] = { ...heard[i], word: written[j] };
    return out;
  }
  const out: TranscriptWord[] = [];
  let i = 0;
  let j = 0;
  for (const [mi, mj] of [...found, [heard.length, written.length] as [number, number]]) {
    const old = heard.slice(i, mi);
    const next = written.slice(j, mj);
    if (old.length === next.length) out.push(...old.map((h, k) => ({ ...h, word: next[k] })));
    else if (next.length) {
      // the time of the replaced words, or the silence before the next word when something was only added
      const from = old.length ? old[0].t : (heard[mi - 1]?.end ?? 0);
      const to = old.length ? old[old.length - 1].end : Math.max(from, heard[mi]?.t ?? from);
      const letters = next.reduce((a, t) => a + t.length, 0);
      let at = from;
      for (const word of next) {
        const end = at + ((to - from) * word.length) / letters;
        out.push({ t: at, end, word });
        at = end;
      }
    }
    if (mi < heard.length) out.push({ ...heard[mi], word: written[mj] });
    i = mi + 1;
    j = mj + 1;
  }
  return out;
}
