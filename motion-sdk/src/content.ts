//! The texts and colors a component's DOM actually contains, and the user's replacements for them
//! (`props._style[id].texts` / `.colors`). Every props change rebuilds the scene, so nothing is ever restored:
//! a replacement is only written over what the clip drew, and what was there before is remembered so the
//! original can still be listed and a second pass does not replace a replacement.

/** The colors written in a CSS value: `var(--x)` (not the radius / stroke / font variables), hex, rgb, hsl, names. */
const TOKEN =
  /var\(\s*--(?!stroke|r-|font|cam-radius|cam-border-width)[\w-]+\s*\)|#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^()]*\)|(?<![\w-])(?:white|black|red|green|blue|yellow|orange|gr[ae]y|purple|pink|cyan|magenta|lime|teal|navy|gold|silver)(?![\w-])/gi;
const COLOR_PROP = /^(color|fill|stroke|stop-color|flood-color|caret-color|background(-color|-image)?|box-shadow|text-shadow|outline(-color)?|text-decoration(-color)?|border(-(top|right|bottom|left))?(-color)?)$/;
const COLOR_ATTRS = ["fill", "stroke", "stop-color", "flood-color"];
const MAX_TEXTS = 60;
const MAX_COLORS = 40;

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** One spelling per color, so `#F00`, `#ff0000` and the browser's `rgb(255, 0, 0)` are the same key. */
export function normColor(token: string): string {
  const t = token.toLowerCase().replace(/\s+/g, "");
  if (/^#[0-9a-f]{3}$/.test(t)) return "#" + [...t.slice(1)].map((c) => c + c).join("");
  const m = /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/.exec(t);
  if (m && (m[4] === undefined || Number(m[4]) === 1)) return "#" + hex2(Number(m[1])) + hex2(Number(m[2])) + hex2(Number(m[3]));
  return t;
}

/** `prop: value` pairs of a style attribute, in order (a `;` inside parentheses or quotes does not split). */
export function declarations(css: string): [string, string][] {
  const out: [string, string][] = [];
  for (const d of css.match(/(?:"[^"]*"|'[^']*'|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|[^;"'(])+/g) ?? []) {
    const at = d.indexOf(":");
    if (at > 0) out.push([d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()]);
  }
  return out;
}

interface Seen {
  orig: string;
  written: string;
}

/** Per node: what was there before we wrote over it, by property (`@fill` for attributes, `#text` for text). */
let seen = new WeakMap<Node, Map<string, Seen>>();

const original = (node: Node, key: string, now: string): string => {
  const s = seen.get(node)?.get(key);
  return s && s.written === now ? s.orig : now;
};

const remember = (node: Node, key: string, orig: string, written: string) => {
  let m = seen.get(node);
  if (!m) seen.set(node, (m = new Map()));
  m.set(key, { orig, written });
};

const skip = (el: Element) => /^(style|script)$/i.test(el.localName);

/** The element and everything inside it that can carry a color. */
function elementsOf(root: Element): Element[] {
  return [root, ...Array.from(root.querySelectorAll("*"))].filter((e) => !skip(e));
}

/** `.mo-hl` gets its accent from the base stylesheet, so it has no declaration of its own. */
function colorValues(el: Element): [key: string, value: string][] {
  const out: [string, string][] = [];
  const decls = declarations(el.getAttribute("style") ?? "");
  for (const [p, v] of decls) if (COLOR_PROP.test(p)) out.push([p, v]);
  if (el.classList.contains("mo-hl") && !decls.some(([p]) => p === "color")) out.push(["color", "var(--accent)"]);
  for (const a of COLOR_ATTRS) {
    const v = el.getAttribute(a);
    if (v) out.push([`@${a}`, v]);
  }
  return out;
}

export function colorsOf(root: Element): string[] {
  const out = new Set<string>();
  for (const el of elementsOf(root)) {
    for (const [key, value] of colorValues(el)) for (const t of original(el, key, value).match(TOKEN) ?? []) out.add(normColor(t));
  }
  return [...out].slice(0, MAX_COLORS);
}

/** Writes `map` (original color -> new color) over every color of one element. */
export function recolor(el: Element, map: Record<string, string>): void {
  const changes = new Map<string, { orig: string; next: string }>();
  for (const [key, value] of colorValues(el)) {
    const orig = original(el, key, value);
    const next = orig.replace(TOKEN, (t) => map[normColor(t)] ?? t);
    if (next !== value) changes.set(key, { orig, next });
  }
  if (!changes.size) return;
  for (const [key, c] of changes) {
    if (!key.startsWith("@")) continue;
    el.setAttribute(key.slice(1), c.next);
    remember(el, key, c.orig, c.next);
  }
  if (![...changes.keys()].some((k) => !k.startsWith("@"))) return;
  // the whole attribute is rewritten, so the order of shorthands and longhands stays what it was
  const decls = declarations(el.getAttribute("style") ?? "").map(([p, v]) => [p, changes.get(p)?.next ?? v]);
  for (const [p, c] of changes) if (!p.startsWith("@") && !decls.some(([d]) => d === p)) decls.push([p, c.next]);
  el.setAttribute("style", decls.map(([p, v]) => `${p}: ${v};`).join(" "));
  // remember what the browser made of it (it respells colors)
  const after = new Map(declarations(el.getAttribute("style") ?? ""));
  for (const [p, c] of changes) if (!p.startsWith("@")) remember(el, p, c.orig, after.get(p) ?? c.next);
}

/** The text nodes of a component in document order: their place in this list is the key of a text override. */
export function textNodes(root: Element): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (out.length >= MAX_TEXTS) return;
      if (c.nodeType === 3) {
        if (original(c, "#text", c.nodeValue ?? "").trim()) out.push(c as Text);
      } else if (c.nodeType === 1 && !skip(c as Element)) walk(c);
    }
  };
  walk(root);
  return out;
}

export function textsOf(root: Element): { key: string; original: string }[] {
  return textNodes(root).map((n, i) => ({ key: String(i), original: original(n, "#text", n.nodeValue ?? "") }));
}

export function retext(node: Text, value: string): void {
  const now = node.nodeValue ?? "";
  if (now === value) return;
  remember(node, "#text", original(node, "#text", now), value);
  node.nodeValue = value;
}
