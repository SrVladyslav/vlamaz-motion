//! The brand's own artwork in a clip: `mascot` (a rigged SVG that moves) and `image` (a still asset).
//! The host injects the files as `__MOTION_CONFIG__.assets` (name -> SVG markup or data URI). A missing asset
//! draws nothing, so a clip still plays on a machine without them.

import { clamp01, resolveEase } from "./ease";
import { box, div, type Box, type Visual } from "./visuals";

export type MascotAction = "idle" | "wave" | "talk" | "blink" | "point";

export interface MascotOpts extends Box {
  w: number;
  action?: MascotAction;
  /** Asset name of the rigged SVG (or a still picture). */
  asset?: string;
  /** Mirrored, to look the other way. */
  flip?: boolean;
}

export interface MascotVisual extends Visual {
  /** `k` is the reveal (0..1), `t` the clip's time in seconds: it drives the waving, talking and blinking. */
  update(k: number, t?: number): void;
}

export interface ImageOpts extends Box {
  asset: string;
  w: number;
}

const assetOf = (name: string): string => {
  const all = window.__MOTION_CONFIG__?.assets;
  return all && Object.hasOwn(all, name) ? String(all[name]) : "";
};

let instances = 0;

/** The asset's SVG, without anything that runs, with its ids made unique to this instance. */
function inlineSvg(markup: string): SVGSVGElement | null {
  const svg = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
  if (svg.localName !== "svg") return null;
  svg.querySelectorAll("script, foreignObject").forEach((e) => e.remove());
  const suffix = `-m${++instances}`;
  for (const e of [svg, ...Array.from(svg.querySelectorAll("*"))]) {
    for (const a of Array.from(e.attributes)) {
      if (a.name.startsWith("on")) e.removeAttribute(a.name);
      else if (a.value.includes("url(#")) e.setAttribute(a.name, a.value.replace(/url\(#([^)]+)\)/g, `url(#$1${suffix})`));
    }
    if (e.id) e.setAttribute("id", e.id + suffix);
  }
  return document.importNode(svg, true) as unknown as SVGSVGElement;
}

/** A layer is found by `data-layer`, so ids stay free for gradients and filters. */
function layer(svg: Element | null, name: string) {
  const el = svg?.querySelector(`[data-layer="${name}"]`) ?? null;
  const own = el?.getAttribute("transform") ?? "";
  const [px, py] = (el?.getAttribute("data-pivot") ?? "0 0").split(/[\s,]+/).map(Number);
  return {
    el,
    move(transform: string) {
      el?.setAttribute("transform", `${own} ${transform}`.trim());
    },
    turn(deg: number) {
      this.move(deg ? `rotate(${round(deg)} ${px || 0} ${py || 0})` : "");
    },
    show(on: boolean) {
      el?.setAttribute("display", on ? "inline" : "none");
    },
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const wave = (t: number, hz: number) => Math.sin(t * hz * Math.PI * 2);

/** The entrance: grows from below with a small overshoot. */
function pop(el: HTMLElement, k: number, flip = false) {
  const p = clamp01(k);
  const s = 0.6 + 0.4 * resolveEase("back")(p);
  el.style.opacity = String(round(clamp01(p * 3)));
  el.style.transform = `translateY(${round((1 - resolveEase("out")(p)) * 40)}px) scale(${round(s)})${flip ? " scaleX(-1)" : ""}`;
}

function picture(el: HTMLElement, src: string) {
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.style.cssText = "display:block;width:100%;height:auto;";
  el.appendChild(img);
}

export function mascot(parent: HTMLElement, o: MascotOpts): MascotVisual {
  const el = div(parent, `${box(o)}transform-origin:50% 100%;`, "mo-mascot");
  const source = assetOf(o.asset ?? "mascot");
  const svg = source.startsWith("<") ? inlineSvg(source) : null;
  const still = source.startsWith("data:image/");
  if (svg) {
    svg.setAttribute("width", "100%");
    if (o.h == null) svg.removeAttribute("height");
    else svg.setAttribute("height", "100%");
    svg.setAttribute("style", "display:block;overflow:visible;");
    el.appendChild(svg);
  } else if (still) picture(el, source);

  const action = o.action ?? "idle";
  const paw = layer(svg, "paw");
  const tail = layer(svg, "tail");
  const glasses = layer(svg, "glasses");
  const head = layer(svg, "head");
  const eyesOpen = layer(svg, "eyes-open");
  const eyesClosed = layer(svg, "eyes-closed");
  const mouthOpen = layer(svg, "mouth-open");
  const mouthClosed = layer(svg, "mouth-closed");

  const update = (k: number, t = 0) => {
    pop(el, k, o.flip);
    if (still) {
      // a picture has no layers: it moves as a whole
      const lift = action === "talk" ? Math.abs(wave(t, 1.6)) * 2 : (wave(t, 0.4) + 1) * 0.75;
      const tilt = action === "wave" ? wave(t, 0.8) * 4 : 0;
      el.style.transform = `translateY(${round(-lift)}%) rotate(${round(tilt)}deg) ${el.style.transform}`;
      return;
    }
    // the glasses slide down to show the eyes, which close once on the way
    const beat = t % 2.4;
    const peek = action === "blink" ? clamp01(Math.min(beat - 0.3, 1.9 - beat) / 0.25) : 0;
    const shut = peek > 0.9 && beat > 1 && beat < 1.2;
    glasses.move(peek ? `translate(0 ${round(peek * 120)})` : "");
    eyesOpen.show(!shut);
    eyesClosed.show(shut);
    // uneven syllables: two rhythms that drift apart
    const open = action === "talk" && wave(t, 3.1) + wave(t, 1.3) > 0.1;
    mouthOpen.show(open);
    mouthClosed.show(!open);
    paw.turn(action === "wave" ? wave(t, 1.6) * 14 - 8 : action === "point" ? -18 * resolveEase("out")(clamp01(k)) : wave(t, 0.35) * 3);
    tail.turn(wave(t, 0.5) * 7);
    head.turn(action === "talk" ? wave(t, 0.8) * 2 : 0);
  };
  update(0);
  return { el, update };
}

/** A still picture from the brand's assets. */
export function image(parent: HTMLElement, o: ImageOpts): Visual {
  const el = div(parent, box(o), "mo-image");
  const source = assetOf(o.asset);
  if (source.startsWith("data:image/")) picture(el, source);
  else if (source.startsWith("<")) {
    const svg = inlineSvg(source);
    if (svg) {
      svg.setAttribute("width", "100%");
      svg.removeAttribute("height");
      el.appendChild(svg);
    }
  }
  return { el, update: (k) => pop(el, k) };
}
