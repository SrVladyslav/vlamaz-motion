//! The user's own videos and photos in a clip (`config.media`). Each one is a box (the component) holding a
//! `<video>` or `<img>`: `fit` and `position` are CSS object-fit / object-position, `overflow` says whether
//! the picture may be drawn outside its box. The host owns the list; the clip's code never sees it.
//! In the preview a video is an actual `<video>`, always muted (the app plays the sound itself). The export
//! has no video element: it hands in one frame at a time with `mediaFrame`.

export type MediaFit = "fill" | "contain" | "cover" | "none" | "scale-down";

export interface MediaConfig {
  id: string;
  name: string;
  kind: "video" | "image";
  /** What to load. Absent in the export, where the frames are handed in. */
  src?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: MediaFit;
  /** CSS object-position, e.g. "50% 50%". */
  position: string;
  overflow: "hidden" | "visible";
  /** Seconds of the clip it appears at, and leaves at (absent = stays to the end). */
  at: number;
  until?: number;
  /** Seconds into the video that are on screen at `at` (the second half of a cut clip). */
  from?: number;
}

const FITS: MediaFit[] = ["fill", "contain", "cover", "none", "scale-down"];
/** How far a playing video may drift from the playhead before it is moved. */
const DRIFT = 0.2;

const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The list comes from a project file: keep only what is usable. */
export function toMedia(raw: unknown): MediaConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: MediaConfig[] = [];
  for (const v of raw.slice(0, 40)) {
    const m = v as Partial<MediaConfig> | null;
    if (!m || typeof m.id !== "string" || !m.id || out.some((o) => o.id === m.id)) continue;
    const pos = typeof m.position === "string" && /^\d{1,3}% \d{1,3}%$/.test(m.position) ? m.position : "50% 50%";
    out.push({
      id: m.id.slice(0, 60),
      name: typeof m.name === "string" ? m.name.slice(0, 60) : m.id,
      kind: m.kind === "image" ? "image" : "video",
      src: typeof m.src === "string" ? m.src : undefined,
      x: fin(m.x, 0),
      y: fin(m.y, 0),
      w: Math.max(1, fin(m.w, 320)),
      h: Math.max(1, fin(m.h, 180)),
      fit: FITS.includes(m.fit as MediaFit) ? (m.fit as MediaFit) : "contain",
      position: pos,
      overflow: m.overflow === "visible" ? "visible" : "hidden",
      at: Math.max(0, fin(m.at, 0)),
      until: typeof m.until === "number" && Number.isFinite(m.until) ? m.until : undefined,
      from: Math.max(0, fin(m.from, 0)),
    });
  }
  return out;
}

type Picture = HTMLVideoElement | HTMLImageElement;

/** Keeps each loaded `<video>` / `<img>` across rebuilds, so editing a component does not reload its file. */
export function mediaLayer(onError: (message: string) => void) {
  const pictures = new Map<string, Picture>();
  const boxes = new Map<string, HTMLElement>();
  let playing = false;

  const picture = (m: MediaConfig): Picture => {
    const video = m.kind === "video" && !!m.src;
    const have = pictures.get(m.id);
    if (have && have.tagName === (video ? "VIDEO" : "IMG") && (!m.src || have.getAttribute("src") === m.src)) return have;
    const el = document.createElement(video ? "video" : "img") as Picture;
    if (el instanceof HTMLVideoElement) {
      el.muted = true;
      el.preload = "auto";
      el.playsInline = true;
    }
    el.onerror = () => onError(`the media "${m.name}" could not be loaded`);
    if (m.src) el.setAttribute("src", m.src);
    pictures.set(m.id, el);
    return el;
  };

  /** Writes the box and the look of the picture inside it. The component's own offset and size come on top. */
  const style = (box: HTMLElement, el: Picture, m: MediaConfig) => {
    const s = box.style;
    s.position = "absolute";
    s.boxSizing = "border-box";
    s.left = `${m.x}px`;
    s.top = `${m.y}px`;
    s.width = `${m.w}px`;
    s.height = `${m.h}px`;
    s.overflow = m.overflow;
    el.style.cssText = `display:block;width:100%;height:100%;object-fit:${m.fit};object-position:${m.position};overflow:${m.overflow};`;
  };

  return {
    /** A new box for `m`, holding its picture. */
    box(m: MediaConfig): HTMLElement {
      const box = document.createElement("div");
      box.className = "mo-media";
      const el = picture(m);
      style(box, el, m);
      box.appendChild(el);
      boxes.set(m.id, box);
      return box;
    },
    /** New geometry or look for a box that is already there. */
    restyle(m: MediaConfig): void {
      const box = boxes.get(m.id);
      const el = pictures.get(m.id);
      if (box && el) style(box, el, m);
    },
    /** Shows each box only inside its time window, and unless `quiet` puts its video where `t` is. */
    seek(list: MediaConfig[], t: number, duration: number, quiet: boolean): void {
      for (const m of list) {
        const box = boxes.get(m.id);
        const el = pictures.get(m.id);
        if (!box || !el) continue;
        // at the very end of the clip the last picture stays
        const on = t >= m.at - 1e-6 && (m.until === undefined || m.until >= duration || t < m.until);
        box.style.visibility = on ? "" : "hidden";
        if (quiet || !(el instanceof HTMLVideoElement)) continue;
        const length = el.duration;
        const want = Math.max(0, t - m.at) + (m.from ?? 0);
        // past its end a shorter video holds its last frame
        const ended = Number.isFinite(length) && want >= length - 0.001;
        const target = ended ? Math.max(0, length - 0.001) : want;
        if (playing && on && !ended && t >= m.at) {
          if (Math.abs(el.currentTime - target) > DRIFT) el.currentTime = target;
          if (el.paused) el.play()?.catch(() => {});
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - target) > 0.01) el.currentTime = target;
        }
      }
    },
    play(on: boolean): void {
      playing = on;
      if (!on) for (const el of pictures.values()) if (el instanceof HTMLVideoElement && !el.paused) el.pause();
    },
    /** The export's picture for this moment. Resolves once it can be drawn. */
    async frame(id: string, src: string): Promise<void> {
      const el = pictures.get(id);
      if (!(el instanceof HTMLImageElement)) return;
      el.src = src;
      await el.decode?.().catch(() => {});
    },
    /** Forgets what is no longer in the list. */
    prune(list: MediaConfig[]): void {
      for (const id of [...pictures.keys()]) {
        if (list.some((m) => m.id === id)) continue;
        pictures.delete(id);
        boxes.delete(id);
      }
    },
  };
}
