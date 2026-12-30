//! What is inside a component: a visual's own data, the texts of a drawn element, and every color it uses.

import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ColorField, Field, Section, small } from "@/components/propFields";
import { Input, Switch, Textarea } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { useStore } from "@/lib/store";
import type { ComponentInfo, DataField, StylePatch, StyleOverride } from "@/lib/types";

const commit = () => useStore.getState().commit();
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Text that keeps what is typed, so a value the host would normalise does not jump under the cursor. */
function Draft({ value, onChange, rows }: { value: string; onChange: (v: string) => void; rows?: number }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => setTxt(value), [value]);
  const change = (v: string) => {
    setTxt(v);
    onChange(v);
  };
  return rows ? (
    <Textarea rows={rows} value={txt} onFocus={commit} onChange={(e) => change(e.target.value)} className="px-2.5 py-2 text-xs" />
  ) : (
    <Input value={txt} onFocus={commit} onChange={(e) => change(e.target.value)} className={small} />
  );
}

/** A number, or a comma separated list of them: only complete input is passed on. */
function Numbers({ value, single, onChange }: { value: unknown; single?: boolean; onChange: (v: number | number[] | undefined) => void }) {
  const shown = single ? str(value) : arr(value).join(", ");
  const [txt, setTxt] = useState(shown);
  const parse = (s: string) => s.split(",").map((x) => (x.trim() === "" ? NaN : Number(x)));
  // keep "1." or "3, " as typed while it still means the same value
  useEffect(() => setTxt((old) => (parse(old).filter(Number.isFinite).join(", ") === shown ? old : shown)), [shown]);
  return (
    <Input
      inputMode="decimal"
      value={txt}
      onFocus={commit}
      onChange={(e) => {
        setTxt(e.target.value);
        if (e.target.value.trim() === "") return onChange(undefined);
        const list = parse(e.target.value);
        if (list.every(Number.isFinite) && (!single || list.length === 1)) onChange(single ? list[0] : list);
      }}
      className={`${small} tabular-nums`}
    />
  );
}

function IconButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className="shrink-0 rounded p-0.5 text-subtle hover:text-foreground disabled:opacity-30">
      {children}
    </button>
  );
}

/** One row per item with add / remove. A new item copies the last one. */
function Items({ items, onChange, render }: { items: unknown[]; onChange: (v: unknown[]) => void; render: (item: unknown, set: (v: unknown) => void) => React.ReactNode }) {
  const t = useT();
  const edit = (next: unknown[]) => {
    commit();
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item, i) => (
        // the count is part of the key: after a removal every row reads its value again
        <div key={`${items.length}-${i}`} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{render(item, (v) => onChange(items.map((x, j) => (j === i ? v : x))))}</div>
          <IconButton label={t("comp.removeItem")} disabled={items.length <= 1} onClick={() => edit(items.filter((_, j) => j !== i))}>
            <X className="size-3" />
          </IconButton>
        </div>
      ))}
      <button type="button" onClick={() => edit([...items, structuredClone(items[items.length - 1] ?? "")])} className="flex items-center gap-1 self-start text-[11px] text-primary hover:underline">
        <Plus className="size-3" />
        {t("comp.addItem")}
      </button>
    </div>
  );
}

function Value({ field, value, onChange }: { field: DataField; value: unknown; onChange: (v: unknown) => void }) {
  const t = useT();
  if (field.kind === "string") return <Draft value={str(value)} onChange={onChange} />;
  if (field.kind === "text") return <Draft rows={3} value={str(value)} onChange={onChange} />;
  if (field.kind === "number") return <Numbers single value={value} onChange={onChange} />;
  if (field.kind === "numbers") return <Numbers value={value} onChange={onChange} />;
  if (field.kind === "bool") {
    return (
      <Switch
        checked={value === undefined ? field.key === "lineNumbers" || field.key === "showValues" : value === true}
        onCheckedChange={(v) => {
          commit();
          onChange(v);
        }}
      />
    );
  }
  if (field.kind === "enum") {
    return (
      <select value={str(value)} onFocus={commit} onChange={(e) => onChange(e.target.value || undefined)} className={`${small} w-full`}>
        {value === undefined && <option value="">{t("comp.auto")}</option>}
        {field.options!.map((o) => (
          <option key={o} value={o}>
            {o === " " ? "=" : o}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === "list") return <Items items={arr(value)} onChange={onChange} render={(item, set) => <Draft value={str(item)} onChange={set} />} />;
  if (field.kind === "grid") {
    return (
      <Items
        items={arr(value)}
        onChange={onChange}
        render={(row, setRow) => (
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, arr(row).length)}, minmax(0, 1fr))` }}>
            {arr(row).map((cell, c) => {
              const set = (v: unknown) => setRow(arr(row).map((x, j) => (j === c ? v : x)));
              return field.numeric ? <Numbers key={c} single value={cell} onChange={(v) => v !== undefined && set(v)} /> : <Draft key={c} value={str(cell)} onChange={set} />;
            })}
          </div>
        )}
      />
    );
  }
  return (
    <Items
      items={arr(value)}
      onChange={onChange}
      render={(item, set) => (
        <div className="flex flex-col gap-1 rounded-md border border-border/60 p-1.5">
          {field.of!.map((sub) => (
            <div key={sub.key} className="grid grid-cols-[52px_1fr] items-center gap-1.5">
              <span className="truncate text-[10px] text-subtle">{t(`field.${sub.key}` as TKey)}</span>
              <Value field={sub} value={rec(item)[sub.key]} onChange={(v) => set({ ...rec(item), [sub.key]: v })} />
            </div>
          ))}
        </div>
      )}
    />
  );
}

/** The Content, Texts and Colors sections of one component. */
export function ContentFields({ item, style, set }: { item: ComponentInfo; style: StyleOverride; set: (patch: StylePatch) => void }) {
  const t = useT();
  const fields = item.fields ?? [];
  const texts = item.texts ?? [];
  const colors = item.colors ?? [];
  return (
    <>
      {fields.length > 0 && (
        <Section title={t("comp.secContent")}>
          {fields.map((f) => {
            const value = style.data?.[f.key] ?? f.value;
            const onChange = (v: unknown) => set({ data: { [f.key]: v } });
            const label = t(`field.${f.key}` as TKey);
            const wide = f.kind === "list" || f.kind === "grid" || f.kind === "records" || f.kind === "text";
            return wide ? (
              <div key={f.key} className="flex flex-col gap-1">
                <div className="text-[11px] text-subtle">{label}</div>
                <Value field={f} value={value} onChange={onChange} />
              </div>
            ) : (
              <Field key={f.key} label={label}>
                <Value field={f} value={value} onChange={onChange} />
              </Field>
            );
          })}
        </Section>
      )}
      {texts.length > 0 && (
        <Section title={t("comp.secTexts")}>
          {texts.map((x) => {
            const stored = style.texts?.[x.key];
            // an emptied box is stored as a blank: removing the key would bring the original back
            return <Draft key={x.key} value={stored === " " ? "" : (stored ?? x.original)} onChange={(v) => set({ texts: { [x.key]: v === "" ? " " : v === x.original ? undefined : v } })} />;
          })}
        </Section>
      )}
      {colors.length > 0 && (
        <Section title={t("comp.secColors")}>
          {colors.map((c) => (
            <ColorField key={c.from} compact title={c.from} shown={c.from} value={style.colors?.[c.from]} onChange={(v) => set({ colors: { [c.from]: v } })} />
          ))}
        </Section>
      )}
    </>
  );
}
