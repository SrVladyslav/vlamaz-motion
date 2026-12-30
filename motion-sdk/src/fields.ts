//! The options of each SDK visual that the user can edit (`props._style[id].data`). They go into the visual's
//! own options before it is built, so a chart recomputes its geometry from the edited data.

export type FieldKind = "string" | "text" | "number" | "bool" | "enum" | "list" | "numbers" | "grid" | "records";

export interface Field {
  key: string;
  kind: FieldKind;
  /** enum */
  options?: string[];
  /** records: the editable fields of one record. */
  of?: Field[];
  /** grid: the cells are numbers. */
  numeric?: boolean;
  /** number / numbers bounds. */
  min?: number;
  max?: number;
}

const f = (key: string, kind: FieldKind, extra: Partial<Field> = {}): Field => ({ key, kind, ...extra });

export const FIELDS: Record<string, Field[]> = {
  title: [f("sub", "string")],
  bullets: [f("items", "list"), f("gap", "number", { min: 0, max: 400 })],
  table: [f("columns", "list"), f("rows", "grid"), f("rowH", "number", { min: 10, max: 400 })],
  bar: [f("title", "string"), f("labels", "list"), f("values", "numbers"), f("yMax", "number", { min: 0.000001 }), f("histogram", "bool"), f("showValues", "bool")],
  line: [f("title", "string"), f("labels", "list"), f("series", "records", { of: [f("name", "string"), f("values", "numbers")] })],
  scatter: [f("points", "records", { of: [f("x", "number"), f("y", "number"), f("group", "number", { min: 0, max: 20 })] }), f("xLabel", "string"), f("yLabel", "string")],
  matrix: [f("values", "grid", { numeric: true }), f("rowLabels", "list"), f("colLabels", "list"), f("decimals", "number", { min: 0, max: 6 })],
  neural: [f("layers", "numbers", { min: 1, max: 40 }), f("labels", "list")],
  tokens: [f("tokens", "list")],
  link: [f("label", "string")],
  math: [f("latex", "text")],
  code: [f("filename", "string"), f("language", "string"), f("lineNumbers", "bool"), f("highlight", "numbers", { min: 1, max: 2000 })],
  diff: [f("filename", "string"), f("lines", "records", { of: [f("op", "enum", { options: [" ", "+", "-"] }), f("text", "string")] })],
  terminal: [f("title", "string"), f("prompt", "string"), f("lines", "records", { of: [f("type", "enum", { options: ["cmd", "out", "ok", "err"] }), f("text", "string")] })],
  browser: [f("url", "string"), f("tabs", "list"), f("heading", "string"), f("body", "text")],
  stat: [f("value", "number"), f("label", "string"), f("prefix", "string"), f("suffix", "string"), f("delta", "string"), f("decimals", "number", { min: 0, max: 6 })],
  callout: [f("title", "string"), f("text", "text"), f("kind", "enum", { options: ["note", "tip", "warning"] })],
  timeline: [f("steps", "records", { of: [f("label", "string"), f("sub", "string")] })],
  flow: [f("nodes", "records", { of: [f("label", "string")] }), f("direction", "enum", { options: ["row", "column"] }), f("loop", "bool")],
  mascot: [f("action", "enum", { options: ["idle", "wave", "talk", "blink", "point"] }), f("flip", "bool")],
  pie: [f("title", "string"), f("labels", "list"), f("values", "numbers"), f("donut", "bool")],
};

const MAX_ITEMS = 200;
const MAX_COLUMNS = 30;
const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, 2000) : "");
const num = (v: unknown, s: Field): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.max(s.min ?? -1e12, Math.min(s.max ?? 1e12, v)) : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A stored value is untrusted: the value the visual may get, or undefined to keep the clip's own. */
export function cleanField(spec: Field, v: unknown): unknown {
  if (spec.kind === "string" || spec.kind === "text") return typeof v === "string" ? v.slice(0, 4000) : undefined;
  if (spec.kind === "number") return num(v, spec);
  if (spec.kind === "bool") return typeof v === "boolean" ? v : undefined;
  if (spec.kind === "enum") return typeof v === "string" && spec.options!.includes(v) ? v : undefined;
  if (!Array.isArray(v) || !v.length) return undefined;
  const list = v.slice(0, MAX_ITEMS);
  if (spec.kind === "list") return list.map(str);
  if (spec.kind === "numbers") return list.map((x) => num(x, spec) ?? spec.min ?? 0);
  if (spec.kind === "grid") {
    return list.map((row) => (Array.isArray(row) ? row.slice(0, MAX_COLUMNS) : []).map((c) => (spec.numeric ? (num(c, spec) ?? 0) : str(c))));
  }
  return list.map((item) => {
    // timeline steps and flow nodes may be written as plain strings
    const src = typeof item === "string" ? { label: item } : obj(item);
    const out: Record<string, unknown> = {};
    // a record's color (flow) is kept, it is edited with the colors
    if (typeof src.color === "string" || typeof src.color === "number") out.color = src.color;
    for (const s of spec.of!) {
      const c = cleanField(s, src[s.key]);
      if (c !== undefined) out[s.key] = c;
      else if (s.kind === "string") out[s.key] = "";
      else if (s.kind === "numbers") out[s.key] = [0];
      else if (s.kind === "number") out[s.key] = 0;
    }
    return out;
  });
}

export interface FieldInfo extends Field {
  value: unknown;
}

/** The fields of a visual with what it shows now: the user's value, else the one the clip passed. */
export function fieldsOf(type: string, opts: Record<string, unknown>, data: Record<string, unknown> | undefined): FieldInfo[] {
  return (FIELDS[type] ?? []).map((s) => {
    const own = data?.[s.key] === undefined ? undefined : cleanField(s, data[s.key]);
    let value = own ?? opts[s.key];
    if (s.kind === "records" && Array.isArray(value)) value = value.map((x) => (typeof x === "string" ? { label: x } : x));
    return { ...s, value };
  });
}
