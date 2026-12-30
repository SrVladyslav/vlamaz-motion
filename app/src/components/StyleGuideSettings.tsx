import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { resolveColor, useProjectStyle } from "@/components/PaletteSwatches";
import { toColorInput } from "@/components/PropsEditor";
import { Block } from "@/components/ui/block";
import { Button } from "@/components/ui/button";
import { Badge, Input, Switch } from "@/components/ui/form";
import { useT } from "@/i18n";
import { addColor, KIND_GROUPS, paletteList, parseColor, removeColor, setColor, toggleKindColor, toggleSeries, type PaletteColor } from "@/lib/palette";
import { useStore } from "@/lib/store";
import type { StyleTemplate } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The colors the SDK itself draws with: they can be changed but not removed. */
const CORE = new Set(["background", "surface", "text", "muted", "accent", "accentText", "blue", "cyan", "coral", "graphite", "grey", "greyLight", "black"]);

/** A hex box that only reports complete colors, so half-typed text never reaches the template. */
function HexInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const next = e.target.value.trim();
        if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(next)) onChange(next);
      }}
      onBlur={() => setText(value)}
      className="h-7 w-24 font-mono text-xs"
    />
  );
}

function ColorRow({ color, draft, edit }: { color: PaletteColor; draft: StyleTemplate; edit: (next: StyleTemplate) => void }) {
  const t = useT();
  const g = draft.global;
  const inSeries = (g.series ?? []).some((c) => c.toLowerCase() === color.value.toLowerCase());
  const move = () => {
    const secondary = (g.secondary ?? []).filter((k) => k !== color.key);
    edit({ ...draft, global: { ...g, secondary: color.secondary ? secondary : [...secondary, color.key] } });
  };
  return (
    <div className="flex items-center gap-2">
      <input type="color" aria-label={color.key} value={toColorInput(resolveColor(color.value, draft) ?? color.value)} onChange={(e) => edit(setColor(draft, color.key, e.target.value.toUpperCase()))} />
      <span className="w-24 truncate text-xs font-medium" title={color.key}>
        {color.key}
      </span>
      <HexInput value={color.value} onChange={(v) => edit(setColor(draft, color.key, v))} />
      <Input
        value={color.note}
        placeholder={t("style.notePh")}
        onChange={(e) => edit({ ...draft, global: { ...g, paletteNotes: { ...g.paletteNotes, [color.key]: e.target.value } } })}
        className="h-7 min-w-0 flex-1 text-xs"
      />
      <label className="flex items-center gap-1 text-[11px] text-subtle" title={t("style.inChartsHint")}>
        <Switch checked={inSeries} onCheckedChange={() => edit(toggleSeries(draft, color.key))} />
        {t("style.inCharts")}
      </label>
      <Button variant="ghost" size="icon-sm" title={color.secondary ? t("style.toPrimary") : t("style.toSecondary")} onClick={move}>
        {color.secondary ? <ArrowUp /> : <ArrowDown />}
      </Button>
      <Button variant="ghost" size="icon-sm" title={t("settings.delete")} disabled={CORE.has(color.key)} onClick={() => edit(removeColor(draft, color.key))}>
        <Trash2 />
      </Button>
    </div>
  );
}

function AddColor({ secondary, draft, edit }: { secondary: boolean; draft: StyleTemplate; edit: (next: StyleTemplate) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [value, setValue] = useState("#888888");
  return (
    <div className="flex items-center gap-2 border-t border-border/60 pt-2">
      <input type="color" aria-label={t("style.add")} value={value} onChange={(e) => setValue(e.target.value)} />
      <Input value={name} placeholder={t("style.namePh")} onChange={(e) => setName(e.target.value)} className="h-7 w-48 text-xs" />
      <Button
        variant="outline"
        size="sm"
        disabled={!name.trim() || !parseColor(value)}
        onClick={() => {
          edit(addColor(draft, name, value.toUpperCase(), secondary).style);
          setName("");
        }}
      >
        <Plus /> {t("style.add")}
      </Button>
    </div>
  );
}

/** Settings > Style Guide: the colors of the project's style template, and which of them each known visual uses. */
export function StyleGuideSettings() {
  const t = useT();
  const saved = useProjectStyle();
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(saved), [saved]);
  if (!saved || !draft) return null;

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const colors = paletteList(draft);
  const save = async (asNew: boolean) => {
    try {
      setError(null);
      await useStore.getState().saveStyle(draft, asNew);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("style.intro", { style: saved.name })} {saved.builtin ? t("style.copyNote") : t("style.sharedNote")}
      </p>

      {[false, true].map((secondary) => (
        <Block key={String(secondary)} title={secondary ? t("style.secondary") : t("style.primary")} desc={secondary ? t("style.secondaryDesc") : t("style.primaryDesc")}>
          <div className="flex flex-col gap-2">
            {colors
              .filter((c) => c.secondary === secondary)
              .map((c) => (
                <ColorRow key={c.key} color={c} draft={draft} edit={setDraft} />
              ))}
            <AddColor secondary={secondary} draft={draft} edit={setDraft} />
          </div>
        </Block>
      ))}

      <Block title={t("style.components")} desc={t("style.componentsDesc")}>
        <div className="flex flex-col gap-4">
          {KIND_GROUPS.map((group) => (
            <div key={group.id} className="flex flex-col gap-1.5">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{t(`style.group.${group.id}`)}</h4>
              {group.kinds.map((kind) => {
                const chosen = draft.componentColors?.[kind] ?? [];
                return (
                  <div key={kind} className="flex items-center gap-2">
                    <span className="w-20 text-xs">{kind}</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {colors.map((c) => {
                        const at = chosen.indexOf(c.key);
                        return (
                          <button
                            key={c.key}
                            type="button"
                            title={c.key}
                            aria-pressed={at >= 0}
                            onClick={() => setDraft(toggleKindColor(draft, kind, c.key))}
                            className={cn("flex size-5 items-center justify-center rounded border text-[10px] font-bold", at >= 0 ? "border-foreground" : "border-border opacity-35 hover:opacity-80")}
                            style={{ background: c.value }}
                          >
                            {at >= 0 && <span className="rounded-sm bg-black/70 px-0.5 leading-tight text-white">{at + 1}</span>}
                          </button>
                        );
                      })}
                    </div>
                    {!chosen.length && <span className="text-[11px] text-subtle">{t("style.default")}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </Block>

      <div className="sticky bottom-0 flex items-center gap-2 rounded-xl border border-border bg-panel px-4 py-3">
        {dirty && <Badge tone="primary">{t("style.unsaved")}</Badge>}
        {error && <span className="text-xs text-destructive">{error}</span>}
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" disabled={!dirty} onClick={() => setDraft(saved)}>
            {t("style.discard")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void save(true)}>
            {t("style.saveAsNew")}
          </Button>
          <Button size="sm" disabled={!dirty} onClick={() => void save(false)}>
            {t("style.save")}
          </Button>
        </div>
      </div>
    </>
  );
}
