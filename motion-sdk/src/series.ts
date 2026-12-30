/**
 * Finds what repeats while a clip plays: boxes appearing one by one, being recoloured or dimmed in turn, pages
 * flipping, things moving one after another, a pointer arriving at stop after stop, a counter ticking. The host seeks through the clip and samples the DOM; nothing is
 * drawn differently. Used by sound design, so every item can have its own sound.
 */

export type SeriesKind = "appear" | "disappear" | "change" | "step" | "count" | "flip" | "move";

export interface Series {
  /** Stable for the same clip and content. */
  id: string;
  kind: SeriesKind;
  /** The component the items belong to, when they share one. */
  component?: string;
  /** What it looks like, for people and models: a text or a tag. */
  label: string;
  /** Seconds into the clip, and the item's horizontal centre (0..1). */
  items: { t: number; x: number; text?: string }[];
}

/** A run needs this many items, and no longer pause than this between two of them. */
const MIN_ITEMS = 3;
const MAX_GAP = 1.2;
const MAX_ITEMS = 80;
const MAX_SERIES = 40;
const MAX_ELEMENTS = 700;
/** Below this an element is not seen yet. */
const SEEN = 0.3;
/** Which way of seeing one animation says most about it, first. */
const TELLS: SeriesKind[] = ["count", "flip", "appear", "step", "move", "disappear", "change"];
/** A movement starts after this long without one, on something that was already on screen for this long (s). */
const MOTION_REST = 0.08;
const SETTLED = 0.3;
/** A pointer "arrives" after travelling at least this far (canvas px) and resting this long (s). */
const STEP_DISTANCE = 40;
const STEP_REST = 0.12;
/** A rolling number ticks no faster than this. */
const COUNT_GAP = 0.09;

const SKIP = new Set(["script", "style", "defs", "title", "desc", "marker", "clippath", "mask", "symbol", "lineargradient", "radialgradient", "pattern", "filter", "metadata", "br"]);

interface Sample {
  i: number;
  seen: boolean;
  dim: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  paint: string;
  text: string;
  /** The element's own placement: what it does itself, not what its parents carry it through. */
  pose: string;
}

interface Track {
  key: string;
  parent: string;
  tag: string;
  component: string;
  order: number;
  samples: Sample[];
}

const num = (s: string | null | undefined) => parseFloat(s ?? "") || 0;

export function seriesRecorder(root: HTMLElement, width: number, height: number) {
  const tracks = new Map<string, Track>();
  const layout = root.getBoundingClientRect().width > 0;
  let order = 0;
  let count = 0;

  function walk(el: Element, parent: string, index: number, component: string, opacity: number, i: number) {
    const tag = el.localName.toLowerCase();
    if (SKIP.has(tag) || el.classList.contains("mo-camera") || el.classList.contains("mo-captions")) return;
    const key = `${parent}/${tag}${index}`;
    // the parts a figure is split into are still that figure: its run is one run
    const own = el.getAttribute("data-mo-c")?.replace(/(\.part-\d+)+$/, "") ?? component;
    const cs = getComputedStyle(el);
    const alpha = cs.display === "none" || cs.visibility === "hidden" ? 0 : opacity * (cs.opacity === "" || cs.opacity == null ? num(el.getAttribute("opacity") ?? "1") : Number(cs.opacity));
    let track = tracks.get(key);
    if (!track) {
      if (count >= MAX_ELEMENTS) return;
      count++;
      track = { key, parent, tag, component: own, order: order++, samples: [] };
      tracks.set(key, track);
    }
    let x = 0;
    let y = 0;
    let w = 1;
    let h = 1;
    if (layout) {
      const r = el.getBoundingClientRect();
      const base = root.getBoundingClientRect();
      const k = width / base.width;
      x = (r.left - base.left + r.width / 2) * k;
      y = (r.top - base.top + r.height / 2) * k;
      w = r.width * k;
      h = r.height * k;
    } else {
      const s = (el as HTMLElement).style;
      x = num(s?.left);
      y = num(s?.top);
    }
    const onCanvas = !layout || ((w >= 2 || h >= 2) && x + w / 2 > 0 && x - w / 2 < width && y + h / 2 > 0 && y - h / 2 < height);
    let text = "";
    for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) text += n.textContent ?? "";
    const paint = [cs.backgroundColor, cs.borderTopColor, cs.color, cs.fill ?? el.getAttribute("fill"), cs.stroke ?? el.getAttribute("stroke")].join(",");
    const inline = (el as HTMLElement).style;
    const pose = [cs.transform || inline?.transform, cs.left || inline?.left, cs.top || inline?.top, el.getAttribute("transform")].join(" ");
    // a bar scaled down to nothing is not there yet (an unmoved rule may well be flat)
    const collapsed = layout && Math.min(w, h) < 2 && !!cs.transform && cs.transform !== "none";
    const undrawn = num(cs.strokeDasharray) > 0 && Math.abs(num(cs.strokeDashoffset)) >= num(cs.strokeDasharray) - 0.5;
    track.samples[i] = { i, seen: alpha > SEEN && onCanvas && !undrawn && !collapsed, dim: alpha > 0.05 && alpha < 0.65, x, y, w, h, paint, text: text.trim(), pose };
    let n = 0;
    for (const child of Array.from(el.children)) walk(child, key, n++, own, alpha, i);
  }

  return {
    sample(i: number) {
      let n = 0;
      for (const child of Array.from(root.children)) walk(child, "", n++, "", 1, i);
    },
    result(step: number, duration: number): Series[] {
      return findSeries([...tracks.values()].sort((a, b) => a.order - b.order), step, duration, width);
    },
  };
}

/** Turned out of the picture plane: a page flipping, a card turning over. */
function turned(pose: string): boolean {
  if (/rotate(X|Y|3d)\(/.test(pose)) return true;
  const m = /matrix3d\(([^)]+)\)/.exec(pose)?.[1].split(",").map(Number);
  return !!m && (Math.abs(m[2]) > 0.02 || Math.abs(m[6]) > 0.02);
}

interface Hit {
  track: Track;
  i: number;
  s: Sample;
}

function findSeries(tracks: Track[], step: number, duration: number, width: number): Series[] {
  const groups = new Map<string, { kind: SeriesKind; hits: Hit[] }>();
  const out: Series[] = [];
  const size = (t: Track) => {
    let w = 0;
    let h = 0;
    for (const s of t.samples) {
      if (!s) continue;
      w = Math.max(w, s.w);
      h = Math.max(h, s.h);
    }
    // texts of different lengths are still alike
    const bucket = (v: number) => Math.round(Math.log(Math.max(1, v)) * 5);
    return t.tag === "text" || t.tag === "tspan" ? `h${bucket(h)}` : `${bucket(w)}x${bucket(h)}`;
  };
  const add = (kind: SeriesKind, t: Track, s: Sample) => {
    // alike elements in alike boxes count too: the bar of each column, the label of each card
    const key = `${kind}|${t.parent.replace(/\d+$/, "")}|${t.tag}|${size(t)}`;
    const g = groups.get(key) ?? { kind, hits: [] };
    g.hits.push({ track: t, i: s.i, s });
    groups.set(key, g);
  };
  const byKey = new Map(tracks.map((t) => [t.key, t]));

  const settled = Math.ceil(SETTLED / step);
  /** One item per movement of something that was already there: an entrance is its appearance, not a move. */
  const motions = (t: Track) => {
    const list = t.samples;
    let last = -Infinity;
    let open: { s: Sample; flip: boolean } | null = null;
    const close = () => {
      if (open) add(open.flip ? "flip" : "move", t, open.s);
      open = null;
    };
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      if (!a || !b || a.pose === b.pose) continue;
      if ((i - last - 1) * step >= MOTION_REST) {
        close();
        let there = i >= settled;
        for (let k = 1; there && k <= settled; k++) there = !!list[i - k]?.seen;
        if (there) open = { s: b, flip: false };
      }
      // the face may be turned only later in the movement
      if (open && turned(b.pose)) open.flip = true;
      last = i;
    }
    close();
  };

  for (const t of tracks) {
    motions(t);
    const list = t.samples;
    let lastChange = -10;
    const arrivals: Sample[] = [];
    const counts: Sample[] = [];
    let from: Sample | null = null;
    let still = 0;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      if (!a || !b) continue;
      if (b.seen && !a.seen) add("appear", t, b);
      else if (!b.seen && a.seen) add("disappear", t, a);
      if (!a.seen || !b.seen) continue;
      // a recolouring or a dimming, once, where it starts (a tween changes for many samples)
      if (a.paint !== b.paint || a.dim !== b.dim) {
        if (i - lastChange > 3) add("change", t, b);
        lastChange = i;
      }
      // a new text that is not the old one being typed out
      if (a.text && b.text && a.text !== b.text && !b.text.startsWith(a.text) && !a.text.startsWith(b.text)) {
        if (!counts.length || (i - counts[counts.length - 1].i) * step >= COUNT_GAP) counts.push(b);
      }
      // travel, then rest: only for things that move on their own (not carried by their parent)
      const carrier = byKey.get(t.parent)?.samples;
      const dx = b.x - a.x - (carrier?.[i] && carrier[i - 1] ? carrier[i].x - carrier[i - 1].x : 0);
      const dy = b.y - a.y - (carrier?.[i] && carrier[i - 1] ? carrier[i].y - carrier[i - 1].y : 0);
      if (Math.hypot(dx, dy) > 1.5) {
        from ??= a;
        still = 0;
      } else if (from && ++still * step >= STEP_REST) {
        const at = list[i - still];
        if (at && Math.hypot(at.x - from.x, at.y - from.y) >= STEP_DISTANCE && at.w < width / 3) arrivals.push(at);
        from = null;
      }
    }
    // one element repeating is a series of its own
    for (const [kind, hits] of [["step", arrivals], ["count", counts]] as const) if (hits.length >= MIN_ITEMS) groups.set(`${kind}|${t.key}`, { kind, hits: hits.map((s) => ({ track: t, i: s.i, s })) });
  }

  const seen: { kind: SeriesKind; at: number[] }[] = [];
  for (const { kind, hits } of groups.values()) {
    hits.sort((a, b) => a.i - b.i || a.track.order - b.track.order);
    // a long pause starts another run
    const runs: Hit[][] = [[]];
    for (const h of hits) {
      const run = runs[runs.length - 1];
      if (run.length && (h.i - run[run.length - 1].i) * step > MAX_GAP) runs.push([h]);
      else run.push(h);
    }
    for (const run of runs) {
      // things that happen at the very same moment are one item
      const items = run.filter((h, k) => !k || h.i !== run[k - 1].i).slice(0, MAX_ITEMS);
      if (items.length < MIN_ITEMS) continue;
      const at = items.map((h) => h.i);
      // boxes and the texts inside them move together: say it once
      if (seen.some((s) => s.kind === kind && s.at.length === at.length && s.at.every((v, k) => Math.abs(v - at[k]) <= 1))) continue;
      seen.push({ kind, at });
      const components = new Set(items.map((h) => h.track.component).filter(Boolean));
      const component = components.size === 1 ? [...components][0] : undefined;
      const label = items.map((h) => h.s.text).find(Boolean) ?? items[0].track.tag;
      out.push({
        id: "",
        kind,
        ...(component && { component }),
        label: label.slice(0, 40),
        items: items.map((h) => ({
          // between the last sample without it and the first with it
          t: Math.round(Math.min(duration, Math.max(0, (h.i - 0.5) * step)) * 1000) / 1000,
          x: Math.round(Math.max(0, Math.min(1, h.s.x / width)) * 100) / 100,
          ...(h.s.text && { text: h.s.text.slice(0, 24) }),
        })),
      });
    }
  }
  const n = new Map<string, number>();
  return onePerAnimation(out).slice(0, MAX_SERIES).map((s) => {
    const base = `${s.component ?? "root"}.${s.kind}`;
    n.set(base, (n.get(base) ?? 0) + 1);
    return { ...s, id: `${base}.${n.get(base)}` };
  });
}

/**
 * A page flipping or a bar breaking apart is many elements appearing, vanishing and changing at once: keep one series
 * for it, or every beat would sound several times. A counter is its own thing beside whatever else moves.
 */
function onePerAnimation(all: Series[]): Series[] {
  const from = (s: Series) => s.items[0].t;
  const to = (s: Series) => s.items[s.items.length - 1].t;
  const kept: Series[] = [];
  const best = [...all].sort((a, b) => TELLS.indexOf(a.kind) - TELLS.indexOf(b.kind) || b.items.length - a.items.length);
  for (const s of best) {
    const same = kept.some((k) => {
      if (k.component !== s.component || (k.kind === "count") !== (s.kind === "count")) return false;
      const shared = Math.min(to(k), to(s)) - Math.max(from(k), from(s));
      return shared >= Math.min(to(k) - from(k), to(s) - from(s)) / 2;
    });
    if (!same) kept.push(s);
  }
  return kept.sort((a, b) => from(a) - from(b) || b.items.length - a.items.length);
}
