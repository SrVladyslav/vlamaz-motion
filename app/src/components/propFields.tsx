//! The small inputs shared by the component property sections.

import { X } from "lucide-react";
import { useState } from "react";
import { PaletteSwatches, resolveColor, useProjectStyle } from "@/components/PaletteSwatches";
import { toColorInput } from "@/components/PropsEditor";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-2 first:border-t-0 first:pt-0">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{title}</h4>
      {children}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-2" title={hint}>
      <div className="text-[11px] leading-tight text-subtle">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export const small = "h-7 rounded-md border border-input bg-panel px-2 text-xs";

/** A color swatch plus hex field. Empty = the clip's own color. `compact` shows the palette once the row is used. */
export function ColorField({ value, onChange, title, shown, compact }: { value: string | undefined; onChange: (v: string | undefined) => void; title: string; /** What an empty field shows. */ shown?: string; compact?: boolean }) {
  const t = useT();
  const { commit } = useStore.getState();
  const style = useProjectStyle();
  const [open, setOpen] = useState(!compact);
  const current = value ?? shown;
  return (
    <div className="flex flex-col gap-1" onFocusCapture={() => setOpen(true)}>
      <div className="flex items-center gap-1.5">
        <input type="color" aria-label={title} value={toColorInput((current && resolveColor(current, style)) || "#ffffff")} onFocus={commit} onChange={(e) => onChange(e.target.value)} className={current ? "" : "opacity-40"} />
        <Input value={value ?? ""} placeholder={shown ?? t("comp.auto")} onFocus={commit} onChange={(e) => onChange(e.target.value.trim() || undefined)} className={`${small} font-mono`} />
        {value && (
          <button type="button" title={t("comp.useDefault")} onClick={() => onChange(undefined)} className="text-subtle hover:text-foreground">
            <X className="size-3" />
          </button>
        )}
      </div>
      {open && (
        <PaletteSwatches
          value={value}
          onPick={(token) => {
            commit();
            onChange(token);
          }}
        />
      )}
    </div>
  );
}

export function NumField({ value, onChange, min, max, step = 1, unit, placeholder }: { value: number | undefined; onChange: (v: number | undefined) => void; min: number; max: number; step?: number; unit?: string; placeholder?: string }) {
  const t = useT();
  const { commit } = useStore.getState();
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value ?? ""}
        placeholder={placeholder ?? t("comp.auto")}
        onFocus={commit}
        onChange={(e) => {
          const n = e.target.value === "" ? undefined : Number(e.target.value);
          onChange(n === undefined || !Number.isFinite(n) ? undefined : Math.min(max, Math.max(min, n)));
        }}
        className={`${small} text-right tabular-nums`}
      />
      {unit && <span className="w-5 text-[11px] text-subtle">{unit}</span>}
    </div>
  );
}
