import { paintCaptions, type Captions } from "./captions";
import { mediaLayer, toMedia, type MediaConfig } from "./media";
import { clamp01, ease, lerp, resolveEase, seg, stagger, type EaseFn, type EaseName } from "./ease";
import { applyTheme, getStyle, type StyleTemplate } from "./theme";
import { BASE_CSS } from "./css";
import { cameraLook, cameraPlaced, finalizeComponents, placeCameraRect, reapplyLayout, registerCamera, registerMedia, setCameraBase, setMediaBase, focusRects, getFocus, listComponents, nudge, pickAt, resetComponents, setFocus, currentLayout, visibleIds } from "./components";
import { seriesRecorder, type Series } from "./series";
import { glideAt, glideProgress, lerpRect, toGlide, type CameraGlide, type SlotEdges, type SlotState } from "./glide";
import { applyWander, NO_WANDER, shotState, SPOTLIGHT_DIM, toDirection, wanderFor, zoomAt, type CameraDirection, type Wander } from "./shot";

export interface CameraKey {
  /** Progress 0..1 through the clip (so the keyframes stretch with the duration). */
  p: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Injected by the host before the SDK loads. */
export interface MotionConfig {
  width: number;
  height: number;
  /** Seconds. Overrides the scene's own duration (this is how stretching works). */
  duration?: number;
  /** Full props, overriding the scene's defaults. */
  props?: Record<string, unknown>;
  style?: StyleTemplate;
  /** False = the clip has no camera slot. */
  camera: boolean;
  /** The camera slot fades in and out at these times in the clip; the host may change it with a `cameraFade` message. */
  cameraFade?: CameraFade | null;
  /** Smooth transition: the slot starts this clip where the previous clip left it and glides into its own place. The host may change it with a `cameraGlide` message. */
  cameraGlide?: CameraGlide | null;
  /** How the camera moves in this clip (zooms, layouts, its spot, or not at all). The host may change it with a `cameraDirection` message. */
  cameraDirection?: CameraDirection | null;
  /**
   * A cut clip: it shows its animation from second `from` on, of the `of` seconds the whole animation lasts
   * (`duration` is then the clip's own length). The host keeps talking in seconds of the clip.
   */
  trim?: { from: number; of: number } | null;
  /** Subtitles drawn over everything, the camera video included (the export; the app draws its own in the preview). */
  captions?: Captions | null;
  /** The user's videos and photos in this clip (see media.ts). The host may replace the list with a `media` message. */
  media?: MediaConfig[];
  /** The brand's artwork by file name: SVG markup, or a data URI (see mascot.ts). */
  assets?: Record<string, string>;
}

/**
 * When the camera slot fades, in seconds from the clip's start. Out: from `from`, taking `dur` seconds (`from` may be
 * negative: the fade began in an earlier clip). In: from `inAt`, taking `inDur` seconds. Either half may be left out.
 */
export interface CameraFade {
  from?: number;
  dur?: number;
  inAt?: number;
  inDur?: number;
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const toFade = (v: unknown): CameraFade | null => {
  const o = v as CameraFade | null;
  if (!o || typeof o !== "object") return null;
  const out: CameraFade = {};
  if (fin(o.from) && fin(o.dur)) {
    out.from = o.from;
    out.dur = Math.max(0.01, o.dur);
  }
  if (fin(o.inAt) && fin(o.inDur)) {
    out.inAt = o.inAt;
    out.inDur = Math.max(0.01, o.inDur);
  }
  return out.dur !== undefined || out.inDur !== undefined ? out : null;
};

/** The slot's fade factor at `t` (0 = gone, 1 = whole): the in and the out multiply. */
export function fadeFactor(f: CameraFade | null, t: number): number {
  if (!f) return 1;
  let k = 1;
  if (f.dur !== undefined) k *= clamp01(1 - (t - f.from!) / f.dur);
  if (f.inDur !== undefined) k *= clamp01((t - f.inAt!) / f.inDur);
  return k;
}

export interface Ctx<P = any> {
  root: HTMLElement;
  /** Canvas size in px. The root is exactly this large. */
  W: number;
  H: number;
  /** Time in seconds and progress 0..1. */
  t: number;
  p: number;
  duration: number;
  props: P;
  /** True when this clip has a camera slot. */
  hasCamera: boolean;
  /** Eased progress of the window [a,b] inside p. */
  seg(a: number, b: number, e?: EaseName | EaseFn): number;
  /** Staggered progress of item i of n inside reveal k. */
  stagger(k: number, i: number, n: number, overlap?: number, e?: EaseName | EaseFn): number;
  /** The camera rectangle now (null when there is no camera slot). */
  camera: CameraRect | null;
  /** The progress (0..1) of a named marker of the scene, 0 when there is none: the same number its sound event uses. */
  mark(name: string): number;
}

export interface SceneDef<P = any, S = any> {
  /** Default duration in seconds. The host may override it. */
  duration: number;
  /** All editable content: text, numbers, data, sizes, colors. */
  props: P;
  /** Camera slot keyframes. Ignored when the clip has no camera. */
  camera?: CameraKey[];
  /** Better with effects: false when sound effects would be too much for this clip. */
  bwe?: boolean;
  /** Named moments, in progress 0..1: `render` reads them with `ctx.mark`, events with `at: "name"`. */
  markers?: Record<string, number>;
  /** What happens and when, for sound design. Checked by the host; never drawn. */
  events?: SceneEventInput[] | ((props: P) => SceneEventInput[]);
  /** Build the DOM once. Whatever it returns is passed to render as `state`. */
  setup?(ctx: Ctx<P>): S;
  /** Draw the state for ctx.t / ctx.p. Must be a pure function of time. */
  render(ctx: Ctx<P>, state: S): void;
}

declare global {
  interface Window {
    __MOTION_CONFIG__?: MotionConfig;
    __motion?: MotionHandle;
  }
}

export interface MotionHandle {
  ready: boolean;
  duration: number;
  props: unknown;
  errors: string[];
  seek(t: number): void;
  cameraAt(t: number): CameraRect | null;
  /** The zoom of the presenter's video at `t` (1 = its own framing). */
  cameraZoom(t: number): number;
  setProps(props: Record<string, unknown>): void;
  setDuration(d: number): void;
  /** The export's frame of one of the user's videos or photos. */
  mediaFrame(id: string, src: string): Promise<void>;
  components(): ReturnType<typeof listComponents>;
  cues(): CueTimes;
  series(): Series[];
  events(): SceneEvents;
}

/** One event of a scene, as declared (the host validates it). `at` and `until` are progress or a marker's name. */
export interface SceneEventInput {
  id: string;
  type: string;
  at: number | string;
  until?: number | string;
  intensity?: number;
  priority?: number;
  material?: string;
  groupId?: string;
  rhythm?: boolean;
  component?: string;
  x?: number;
}

/** What the host asks for to plan sounds. */
export interface SceneEvents {
  events: unknown;
  markers: Record<string, number>;
}

/** When each component first shows and, if it goes away again, when (seconds; null = it stays to the end). */
export type CueTimes = Record<string, [start: number, end: number | null]>;

/** What the host draws around the selection: one box per focused item (`focus` is the first, kept for older hosts). */
const focusInfo = () => {
  const focuses = focusRects();
  return { focus: focuses[0] ?? null, focuses };
};
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function post(msg: Record<string, unknown>) {
  try {
    window.parent?.postMessage({ source: "motion", ...msg }, "*");
  } catch {
    /* no parent */
  }
}

export function cameraAt(keys: CameraKey[] | undefined, p: number): CameraRect | null {
  if (!keys || keys.length === 0) return null;
  const sorted = [...keys].sort((a, b) => a.p - b.p);
  if (p <= sorted[0].p) return { x: sorted[0].x, y: sorted[0].y, w: sorted[0].w, h: sorted[0].h };
  const last = sorted[sorted.length - 1];
  if (p >= last.p) return { x: last.x, y: last.y, w: last.w, h: last.h };
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (p >= a.p && p <= b.p) {
      const k = ease.inOut(clamp01((p - a.p) / Math.max(1e-9, b.p - a.p)));
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), h: lerp(a.h, b.h, k) };
    }
  }
  return null;
}

/** FNV-1a. Used by the validator to check that the same time always renders the same DOM. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

let installed = false;

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener("error", (e) => {
    const msg = `${e.message} (${e.filename?.split("/").pop() ?? "clip"}:${e.lineno})`;
    window.__motion?.errors.push(msg);
    post({ type: "error", message: msg });
  });
  window.addEventListener("unhandledrejection", (e) => {
    const msg = `unhandled rejection: ${String((e as PromiseRejectionEvent).reason)}`;
    window.__motion?.errors.push(msg);
    post({ type: "error", message: msg });
  });
}

/** Register the clip. Call exactly once. */
export function scene<P extends Record<string, unknown>, S>(def: SceneDef<P, S>): void {
  install();
  const cfg: MotionConfig = window.__MOTION_CONFIG__ ?? { width: 1920, height: 1080, camera: true };
  const W = cfg.width;
  const H = cfg.height;
  const hasCamera = cfg.camera && !!def.camera && def.camera.length > 0;

  document.documentElement.style.cssText = "margin:0;background:#000;";
  document.body.style.cssText = "margin:0;overflow:hidden;";
  if (!document.getElementById("mo-base-css")) {
    const css = document.createElement("style");
    css.id = "mo-base-css";
    css.textContent = BASE_CSS;
    document.head.appendChild(css);
  }

  let root = document.getElementById("mo-root") as HTMLElement | null;
  if (!root) {
    root = document.createElement("div");
    root.id = "mo-root";
    document.body.appendChild(root);
  }
  root.style.cssText = `position:relative;width:${W}px;height:${H}px;overflow:hidden;`;
  applyTheme(cfg.style, root);

  let duration = cfg.duration && cfg.duration > 0 ? cfg.duration : def.duration;
  let props = { ...def.props, ...(cfg.props ?? {}) } as P;
  let state: S | undefined;
  let lastT = 0;
  const trim = cfg.trim && fin(cfg.trim.from) && fin(cfg.trim.of) && cfg.trim.of > 0 ? { from: Math.max(0, cfg.trim.from), of: cfg.trim.of } : null;
  /** While the whole animation of a cut clip is looked at, so both halves see the same. */
  let whole = false;
  const span = () => (whole && trim ? trim.of : duration);
  /** The animation's own time and length for second `t` of the clip. */
  const animTime = (t: number) => (trim && !whole ? Math.min(trim.of, trim.from + t) : t);
  const animLength = () => trim?.of ?? duration;
  const animProgress = (t: number) => (animLength() > 0 ? clamp01(animTime(t) / animLength()) : 0);
  let cameraEl: HTMLElement | null = null;
  let media = toMedia(cfg.media);
  const pictures = mediaLayer((message) => post({ type: "error", message }));
  let camFade = toFade(cfg.cameraFade);
  let camGlide = toGlide(cfg.cameraGlide);
  let camDir = toDirection(cfg.cameraDirection);
  /** The slot's move for this clip (null = not worked out yet). */
  let wander: Wander | null = null;
  /** The slot's look before any layout of a shot (what the edges are made from). */
  let ownLook: SlotState["look"] | null = null;
  /** The slot as the clip and the user place it at `lastT`, before any glide or fade (what the next clip glides from). */
  let restState: SlotState | null = null;
  /** The slot while it glides in (null once it has arrived, or when there is no glide). */
  let glided: SlotState | null = null;

  const r2 = (n: number) => Math.round(n * 100) / 100;

  /** The progress the authored keyframes are read at: a static camera holds its starting place. */
  const pathAt = (t: number) => (camDir?.still ? 0 : animProgress(t));

  /** Where the slot's move for this clip is worked out: against what the clip draws at a few moments. */
  const currentWander = (): Wander => {
    if (camDir?.wander === undefined || camDir.still) return NO_WANDER;
    if (wander) return wander;
    const own = cameraAt(def.camera, 0);
    if (!own) return NO_WANDER;
    const drawn: CameraRect[] = [];
    const back = lastT;
    // guards the seeks below from asking for the wander again
    wander = NO_WANDER;
    whole = true;
    for (const f of [0.35, 0.65, 1]) {
      seek(animLength() * f, true);
      for (const c of listComponents()) if (c.type !== "camera" && c.rect) drawn.push(c.rect);
    }
    whole = false;
    wander = wanderFor(own, camDir.wander, drawn, camDir.keepOut ?? [], W, H);
    seek(back, true);
    return wander;
  };

  /** A slot state with this clip's move and layout at `t`. */
  const directed = (own: SlotState, t: number) => {
    const moved = { rect: applyWander(own.rect, currentWander()), look: own.look };
    return shotState(moved, camDir?.still ? undefined : camDir?.beats, t, W, H);
  };

  const writeSlot = (state: SlotState) => {
    const st = cameraEl!.style;
    st.left = `${r2(state.rect.x)}px`;
    st.top = `${r2(state.rect.y)}px`;
    st.width = `${r2(state.rect.w)}px`;
    st.height = `${r2(state.rect.h)}px`;
    st.borderRadius = `${r2(state.look.radius)}px`;
    st.borderWidth = `${r2(state.look.borderWidth)}px`;
    st.borderColor = state.look.borderColor;
  };

  /** The shot on top of the placement: its spot, its layout and, in a spotlight, the dimmed rest of the canvas. */
  let shown: CameraRect | null = null;
  const applyCameraShot = () => {
    shown = null;
    ownLook = null;
    if (!cameraEl || !camDir) return;
    const rect = cameraPlaced();
    const look = cameraLook();
    if (!rect || !look) return;
    ownLook = look;
    const { state, dim } = directed({ rect, look }, lastT);
    shown = { x: r2(state.rect.x), y: r2(state.rect.y), w: r2(state.rect.w), h: r2(state.rect.h) };
    writeSlot(state);
    if (dim > 0) cameraEl.style.boxShadow = `0 0 0 ${Math.max(W, H) * 2}px rgba(0,0,0,${r2(SPOTLIGHT_DIM * dim)})`;
  };

  /** After the layout: remembers the slot's own state and, during the glide, draws it between the previous clip's state and its own. */
  const applyCameraGlide = () => {
    glided = null;
    if (!cameraEl) return;
    const rect = shown ?? cameraPlaced();
    const look = cameraLook();
    if (!rect || !look) return;
    restState = { rect, look };
    if (!camGlide || lastT >= camGlide.dur) return;
    const s = glideAt(camGlide, restState, lastT);
    glided = { rect: { x: r2(s.rect.x), y: r2(s.rect.y), w: r2(s.rect.w), h: r2(s.rect.h) }, look: s.look };
    const st = cameraEl.style;
    st.left = `${glided.rect.x}px`;
    st.top = `${glided.rect.y}px`;
    st.width = `${glided.rect.w}px`;
    st.height = `${glided.rect.h}px`;
    st.borderRadius = `${Math.round(s.look.radius * 100) / 100}px`;
    st.borderWidth = `${Math.round(s.look.borderWidth * 100) / 100}px`;
    st.borderColor = s.look.borderColor;
    st.opacity = String(Math.round(s.look.opacity * 1000) / 1000);
  };

  /** Where the slot is drawn now (the glide included). */
  const shownCamera = (): CameraRect | null => glided?.rect ?? shown ?? cameraPlaced();

  /** After the layout: the slot fades in and out when the host said so (the video drawn over it copies the opacity). */
  const applyCameraFade = () => {
    if (!cameraEl || !camFade) return;
    const k = fadeFactor(camFade, lastT);
    if (k >= 1) return;
    cameraEl.style.opacity = String(Math.round((Number(getComputedStyle(cameraEl).opacity) || 0) * k * 1000) / 1000);
  };

  const makeCtx = (t: number): Ctx<P> => {
    const p = animProgress(t);
    return {
      root: root!,
      W,
      H,
      t: animTime(t),
      p,
      duration: animLength(),
      props,
      hasCamera,
      seg: (a, b, e) => seg(p, a, b, e),
      stagger: (k, i, n, o, e) => stagger(k, i, n, o, e),
      camera: hasCamera ? cameraAt(def.camera, camDir?.still ? 0 : p) : null,
      mark: (name) => (Object.hasOwn(def.markers ?? {}, name) ? clamp01(Number(def.markers![name]) || 0) : 0),
    };
  };

  const build = () => {
    root!.innerHTML = "";
    cameraEl = null;
    wander = null;
    resetComponents(root!, (props as Record<string, unknown>)._layout, W, H, (props as Record<string, unknown>)._groups, (props as Record<string, unknown>)._style, (props as Record<string, unknown>)._order, (props as Record<string, unknown>)._hidden);
    if (hasCamera) {
      cameraEl = document.createElement("div");
      cameraEl.className = "mo-camera";
      root!.appendChild(cameraEl);
      // the camera slot is the first component (id "camera"): the user can move, resize and restyle it
      registerCamera(cameraEl, cameraAt(def.camera, animProgress(lastT))!);
    }
    state = def.setup ? def.setup(makeCtx(lastT)) : (undefined as S);
    // after the clip's own elements, so a new one lands in front
    for (const m of media) {
      const box = pictures.box(m);
      root!.appendChild(box);
      registerMedia(box, m);
    }
    finalizeComponents();
    setFocus(getFocus());
  };
  /** After the first frame of a build, so what the clip writes while rendering is listed too. */
  const postComponents = () => post({ type: "components", list: listComponents() });

  const seek = (t: number, quiet = false) => {
    lastT = Math.max(0, Math.min(t, span()));
    // before drawing: it looks at the clip at other moments, which must not happen in the middle of this frame
    if (cameraEl) currentWander();
    const ctx = makeCtx(lastT);
    if (cameraEl && ctx.camera) {
      // the authored box; `reapplyLayout` below moves it to where the user put it
      const r = ctx.camera;
      cameraEl.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;`;
      setCameraBase(r);
    }
    def.render(ctx, state as S);
    pictures.seek(media, lastT, duration, quiet);
    reapplyLayout();
    applyCameraShot();
    applyCameraGlide();
    applyCameraFade();
    paintCaptions(root!, cfg.captions, lastT);
    if (quiet) return;
    post({ type: "frame", t: lastT, camera: cameraEl ? shownCamera() ?? ctx.camera : null, cameraLook: cameraEl ? cameraLook() : null, cameraZoom: cameraZoom(lastT), ...focusInfo() });
  };

  const cameraZoom = (t: number): number => (!hasCamera || camDir?.still ? 1 : zoomAt(camDir?.beats, t, duration));

  /** Plays through the clip again, finely, and notes everything that repeats item by item. */
  const series = (): Series[] => {
    const back = lastT;
    const step = Math.max(1 / 30, duration / 2400);
    const n = Math.floor(duration / step);
    const recorder = seriesRecorder(root!, W, H);
    for (let i = 0; i <= n; i++) {
      seek(i * step, true);
      recorder.sample(i);
    }
    seek(back, true);
    return recorder.result(step, duration);
  };

  /** Plays through the clip without showing it and notes when each component appears and leaves. */
  const cues = (): CueTimes => {
    const back = lastT;
    const step = Math.max(0.1, duration / 600);
    const n = Math.ceil(duration / step);
    const first: Record<string, number> = {};
    const last: Record<string, number> = {};
    for (let i = 0; i <= n; i++) {
      seek(Math.min(duration, i * step), true);
      for (const id of visibleIds()) {
        first[id] ??= i;
        last[id] = i;
      }
    }
    seek(back, true);
    const at = (i: number) => r2(Math.min(duration, i * step));
    return Object.fromEntries(Object.keys(first).map((id) => [id, [at(first[id]), last[id] < n ? at(last[id] + 1) : null]]));
  };

  /** The slot's place at `t`: the glide included, unless `own` asks for the clip's own place (what a neighbour glides from). */
  const placedCamera = (t: number, own = false): CameraRect | null => {
    const r = cameraAt(def.camera, pathAt(t));
    if (!r) return null;
    const look = ownLook ?? restState?.look ?? { radius: 0, borderWidth: 0, borderColor: "#000", opacity: 1 };
    const placed = camDir ? directed({ rect: placeCameraRect(r), look }, t).state.rect : placeCameraRect(r);
    if (own || !camGlide || t >= camGlide.dur) return placed;
    return lerpRect(camGlide.from.rect, placed, glideProgress(camGlide, t));
  };

  /** The slot at the start and at the end of the clip, for the host to hand to the neighbours (their glide starts from the end). */
  const slotEdges = (): SlotEdges | null => {
    if (!hasCamera || !restState) return null;
    const a = placedCamera(0, true);
    const b = placedCamera(duration, true);
    if (!a || !b) return null;
    // a layout changes the look too (a full-screen shot has no border): each end carries its own
    const lookAt = (t: number) => (camDir && ownLook ? directed({ rect: a, look: ownLook }, t).state.look : restState!.look);
    return { start: { rect: { x: r2(a.x), y: r2(a.y), w: r2(a.w), h: r2(a.h) }, look: lookAt(0) }, end: { rect: { x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h) }, look: lookAt(duration) } };
  };
  const postEdges = () => {
    if (hasCamera) post({ type: "edges", edges: slotEdges() });
  };

  /** A plain list from the definition, not from anything drawn: asking twice cannot register an event twice. */
  const events = (): SceneEvents => {
    const declared = typeof def.events === "function" ? def.events(props) : def.events;
    return { events: declared ?? null, markers: def.markers ?? {} };
  };

  const handle: MotionHandle = {
    ready: false,
    duration,
    props,
    errors: window.__motion?.errors ?? [],
    seek,
    mediaFrame: (id, src) => pictures.frame(id, src),
    components: () => listComponents(),
    cues,
    series,
    events,
    // where the camera slot is (the user's move and size included): the export draws the video there
    cameraAt: (t) => (hasCamera ? placedCamera(t) : null),
    cameraZoom,
    setProps(next) {
      props = { ...def.props, ...next } as P;
      handle.props = props;
      build();
      seek(lastT);
      postComponents();
      postEdges();
    },
    setDuration(d) {
      if (d > 0) {
        duration = d;
        wander = null;
        handle.duration = d;
        seek(Math.min(lastT, d));
        postEdges();
      }
    },
  };
  window.__motion = handle;

  /** A changed list: the same boxes are moved in place, anything else is built again. */
  const setMedia = (raw: unknown) => {
    const next = toMedia(raw);
    const same = next.length === media.length && next.every((m, i) => m.id === media[i].id && m.src === media[i].src);
    media = next;
    pictures.prune(next);
    if (same) {
      for (const m of next) {
        pictures.restyle(m);
        setMediaBase(m.id, m);
      }
    } else build();
    seek(lastT);
    postComponents();
  };

  const start = () => {
    try {
      build();
      seek(0);
      postComponents();
      handle.ready = true;
      post({
        type: "ready",
        duration,
        props,
        camera: hasCamera ? def.camera : null,
        width: W,
        height: H,
        ...(typeof def.bwe === "boolean" ? { bwe: def.bwe } : {}),
      });
      postEdges();
    } catch (e) {
      const msg = `setup failed: ${(e as Error)?.message ?? String(e)}`;
      handle.errors.push(msg);
      post({ type: "error", message: msg });
    }
  };

  window.addEventListener("message", (ev) => {
    const m = ev.data;
    if (!m || m.target !== "motion") return;
    try {
      if (m.type === "seek") seek(Number(m.t) || 0);
      else if (m.type === "media") setMedia(m.media);
      else if (m.type === "mediaPlay") {
        pictures.play(!!m.playing);
        seek(lastT);
      }
      else if (m.type === "props") handle.setProps(m.props ?? {});
      else if (m.type === "duration") handle.setDuration(Number(m.duration));
      else if (m.type === "cameraFade") {
        camFade = toFade(m.fade);
        seek(lastT);
      } else if (m.type === "cameraGlide") {
        camGlide = toGlide(m.glide);
        seek(lastT);
      }
      else if (m.type === "cameraDirection") {
        camDir = toDirection(m.direction);
        wander = null;
        seek(lastT);
        postEdges();
      }
      else if (m.type === "hash") post({ type: "hash", id: m.id, hash: fnv(root!.innerHTML) });
      else if (m.type === "focus") {
        setFocus(Array.isArray(m.ids) ? m.ids.filter((x: unknown): x is string => typeof x === "string") : typeof m.id === "string" ? m.id : null);
        post({ type: "frame", t: lastT, camera: hasCamera ? placedCamera(lastT) : null, cameraLook: cameraEl ? cameraLook() : null, ...focusInfo() });
      } else if (m.type === "components") post({ type: "components", list: listComponents() });
      else if (m.type === "cues") post({ type: "cues", id: m.id, at: cues(), series: series() });
      else if (m.type === "events") {
        // a clip's own mistake in `events` must not fail it
        let out: SceneEvents = { events: null, markers: {} };
        let failed: string | undefined;
        try {
          out = JSON.parse(JSON.stringify(events())) as SceneEvents;
        } catch (e) {
          failed = String((e as Error)?.message ?? e);
        }
        post({ type: "events", id: m.id, ...out, failed });
      }
      else if (m.type === "pick") post({ type: "picked", reqId: m.reqId, id: pickAt(Number(m.x) || 0, Number(m.y) || 0) });
      else if (m.type === "nudge") {
        if (nudge(String(m.id), { dx: num(m.dx), dy: num(m.dy), scale: num(m.scale), margin: num(m.margin) })) {
          // while the slot glides in or is directed, draw it again (a full seek, so nothing piles on the new placement)
          if (camDir || (camGlide && lastT < camGlide.dur)) seek(lastT);
          else applyCameraGlide();
          // the slot may be what moved: the host draws the video from this box
          post({ type: "nudged", id: m.id, layout: currentLayout(), camera: cameraEl ? shownCamera() : null, cameraLook: cameraEl ? cameraLook() : null, ...focusInfo() });
          postEdges();
        }
      }
    } catch (e) {
      post({ type: "error", message: String((e as Error)?.message ?? e) });
    }
  });

  // Fonts are embedded, but wait for them so the first frame is correct.
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts?.ready) fonts.ready.then(start, start);
  else start();
}

export { resolveEase, getStyle };
