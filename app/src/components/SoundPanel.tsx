import { useState } from "react";
import { Copy, Play, RotateCcw, Trash2, X } from "lucide-react";
import { SoundProps } from "@/components/SoundProps";
import { Button } from "@/components/ui/button";
import { Input, Label, Switch } from "@/components/ui/form";
import { SoundSelect } from "@/components/ui/sound-select";
import { useT, type TKey } from "@/i18n";
import { audition } from "@/lib/sound/audition";
import { lockCue, patchCue, resetCue } from "@/lib/sound/design";
import { soundDump, type ProjectSound } from "@/lib/sound/project";
import { BUSES, SOUND_GROUPS, type CueOverride, type SoundCue } from "@/lib/sound/schema";
import { assetPcm } from "@/lib/sound/stem";
import { synthId } from "@/lib/sound/synth";
import { useStore } from "@/lib/store";
import { clipStarts, formatTime } from "@/lib/timeline";
import { useProjectSound } from "@/lib/useProjectSound";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** A slider that makes one undo step per gesture. */
function Slider({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number, commit: boolean) => void }) {
  return (
    <Row label={label}>
      <span className="flex items-center gap-2">
        <input type="range" min={min} max={max} step={step} value={value} onPointerDown={() => useStore.getState().commit()} onKeyDown={() => useStore.getState().commit()} onChange={(e) => onChange(Number(e.target.value), false)} className="w-36" />
        <span className="w-12 text-right font-mono text-[11px] tabular-nums text-subtle">{show}</span>
      </span>
    </Row>
  );
}

const Header = ({ title, sub, onClose }: { title: string; sub?: string; onClose: () => void }) => (
  <div className="flex items-center gap-2 border-b border-border px-3 py-3">
    <div className="min-w-0 flex-1">
      <p className="truncate font-heading text-sm font-semibold">{title}</p>
      {sub && <p className="truncate text-[11px] text-subtle">{sub}</p>}
    </div>
    <Button variant="ghost" size="icon-sm" onClick={onClose}>
      <X className="size-4" />
    </Button>
  </div>
);

/** The effect picked on the lane: what it is, where it comes from and everything that can be changed about it. */
function CueEditor({ cue, sound }: { cue: SoundCue; sound: ProjectSound }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const [whole, setWhole] = useState(true);
  // edits go to the whole run, or to this item alone
  const key = whole && cue.series ? cue.series : cue.id;
  const override = useStore((s) => s.project?.soundDesign?.overrides[key]);
  const { editSound, selectCue, removeCue, select, setPlayhead } = useStore.getState();
  const clip = project.clips.find((c) => c.id === cue.clipId);
  const patch = (p: CueOverride, commit = true) =>
    editSound((d) => {
      // an item's own setting would hide what is said about the whole run
      const cleared = key === cue.series ? Object.keys(d.overrides).filter((k) => k.startsWith(`${key}#`)).reduce((next, k) => patchCue(next, k, Object.fromEntries(Object.keys(p).map((f) => [f, undefined]))), d) : d;
      return patchCue(cleared, key, p);
    }, { commit });
  const listen = async (assetId: string) => {
    const pcm = await assetPcm(project.id, sound, assetId);
    if (pcm) audition(pcm, cue);
  };
  const own = sound.assets.filter((a) => a.source !== "synth");
  const warning = sound.warnings.find((w) => w.id === cue.id);
  const number = (label: string, value: number, key: "offset" | "trimStart" | "trimEnd", min?: number) => (
    <Row label={label}>
      <Input type="number" step={0.05} min={min} value={Math.round(value * 1000) / 1000} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && patch({ [key]: min === 0 ? Math.max(0, e.target.valueAsNumber) : e.target.valueAsNumber })} className="h-8 w-24" />
    </Row>
  );

  return (
    <>
      <Header title={cue.label} sub={`${formatTime(cue.time)} · ${t(`fx.source.${cue.source}` as TKey)}${clip ? ` · ${clip.name}` : ""}`} onClose={() => selectCue(null)} />
      <div className="flex flex-col gap-3 p-3">
        <div className="flex flex-col gap-1.5">
          <Label>{t("fx.effect")}</Label>
          <div className="flex items-center gap-2">
            <SoundSelect
              aria-label={t("fx.effect")}
              value={cue.assetId}
              onValueChange={(v) => {
                patch({ assetId: v });
                void listen(v);
              }}
              onPlay={(v) => void listen(v)}
              groups={[
                ...(own.length ? [{ label: t("fx.yours"), options: own.map((a) => ({ value: a.id, label: a.name })) }] : []),
                ...Object.entries(SOUND_GROUPS).map(([group, names]) => ({ label: t(`fx.group.${group}` as TKey), options: names.map((name) => ({ value: synthId(name), label: t(`fx.sound.${name}` as TKey) })) })),
              ]}
            />
            <Button variant="secondary" size="icon-sm" title={t("lib.play")} onClick={() => void listen(cue.assetId)}>
              <Play />
            </Button>
          </div>
          {warning && <p className="text-[11px] text-warning">{warning.reason}</p>}
          {cue.orphaned && <p className="text-[11px] text-warning">{t("fx.orphaned")}</p>}
          {cue.series && (
            <Row label={t("fx.allItems", { count: cue.seriesSize ?? 0 })}>
              <Switch checked={whole} onCheckedChange={setWhole} />
            </Row>
          )}
          <Button variant="secondary" size="sm" className="self-start text-destructive" onClick={() => removeCue(key)}>
            <Trash2 /> {key === cue.series ? t("fx.deleteAll", { count: cue.seriesSize ?? 0 }) : t("fx.delete")}
          </Button>
        </div>

        <Slider label={t("fx.gain")} min={-24} max={12} step={0.5} value={override?.gainDb ?? 0} show={`${cue.gainDb.toFixed(1)} dB`} onChange={(v, commit) => patch({ gainDb: v }, commit)} />
        <Slider label={t("fx.pan")} min={-0.6} max={0.6} step={0.05} value={cue.pan} show={cue.pan.toFixed(2)} onChange={(v, commit) => patch({ pan: v }, commit)} />
        {number(t("fx.offset"), override?.offset ?? 0, "offset")}
        {number(t("fx.trimStart"), override?.trimStart ?? 0, "trimStart", 0)}
        {number(t("fx.trimEnd"), override?.trimEnd ?? 0, "trimEnd", 0)}
        <Row label={t("fx.mute")}>
          <Switch checked={cue.muted} onCheckedChange={(v) => patch({ muted: v || undefined })} />
        </Row>
        <Row label={t("fx.lock")}>
          <Switch checked={cue.locked} onCheckedChange={(v) => editSound((d) => lockCue(d, cue, clip ? clipStarts(project.clips)[project.clips.indexOf(clip)] : 0, v))} />
        </Row>
        <p className="text-[11px] leading-snug text-subtle">{t("fx.lockHint")}</p>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" disabled={!override} onClick={() => editSound((d) => resetCue(d, key))}>
            <RotateCcw /> {t("fx.reset")}
          </Button>
          {clip && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                select(clip.id);
                setPlayhead(cue.time);
              }}
            >
              {t("fx.goToSource")}
            </Button>
          )}
        </div>

        {cue.source === "component" && cue.component && clip && <SoundProps clip={clip} componentId={cue.component} />}
      </div>
    </>
  );
}

/** The sound design of the whole project. */
function SoundSettingsView({ sound }: { sound: ProjectSound | null }) {
  const t = useT();
  const design = useStore((s) => s.project?.soundDesign);
  const busy = useStore((s) => s.addingEffects);
  const { editSound, setSoundOpen, addEffects, setNotice } = useStore.getState();
  const set = (change: Partial<NonNullable<typeof design>>, commit = true) => editSound((d) => ({ ...d, ...change }), { commit, enable: false });
  const deleted = Object.entries(design?.overrides ?? {}).filter(([, o]) => o.deleted);
  const restore = (ids: string[]) => editSound((d) => ids.reduce(resetCue, d), { enable: false });

  return (
    <>
      <Header title={t("fx.settings")} sub={sound ? t("fx.summary", { cues: sound.cues.length, skipped: sound.skipped.length }) : undefined} onClose={() => setSoundOpen(false)} />
      <div className="flex flex-col gap-3 p-3">
        <Row label={t("fx.enabled")}>
          <Switch checked={!!design?.enabled} onCheckedChange={(v) => set({ enabled: v })} />
        </Row>
        <Button variant="secondary" size="sm" disabled={busy} onClick={(e) => void addEffects(e.shiftKey)}>
          {t("fx.regenerate")}
        </Button>
        {design && (
          <>
            <p className="text-[11px] leading-snug text-subtle">{t("fx.fromStyle")}</p>
            <Slider label={t("fx.master")} min={-30} max={12} step={1} value={design.masterDb} show={`${design.masterDb} dB`} onChange={(v, commit) => set({ masterDb: v }, commit)} />
            {BUSES.map((bus) => (
              <Slider key={bus} label={t(`fx.bus.${bus}` as TKey)} min={-30} max={12} step={1} value={design.busDb[bus]} show={`${design.busDb[bus]} dB`} onChange={(v, commit) => set({ busDb: { ...design.busDb, [bus]: v } }, commit)} />
            ))}
            <Row label={t("fx.ducking")}>
              <Switch checked={design.ducking} onCheckedChange={(v) => set({ ducking: v })} />
            </Row>
            <Row label={t("fx.cameraSounds")}>
              <Switch checked={design.cameraSounds} onCheckedChange={(v) => set({ cameraSounds: v })} />
            </Row>
            <Row label={t("fx.punchline")}>
              <Switch checked={design.punchline} onCheckedChange={(v) => set({ punchline: v })} />
            </Row>
          </>
        )}
        {deleted.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => restore(deleted.map(([id]) => id))}>
            <RotateCcw /> {t("fx.restoreDeleted", { count: deleted.length })}
          </Button>
        )}
        {!!sound?.detached.length && (
          <Button variant="ghost" size="sm" title={sound.detached.join("\n")} onClick={() => restore(sound.detached)}>
            <Trash2 /> {t("fx.discardDetached", { count: sound.detached.length })}
          </Button>
        )}
        {sound && [...sound.diagnostics.map((d) => `${d.id}: ${d.message}`), ...sound.warnings.map((w) => `${w.id}: ${w.reason}`)].slice(0, 20).map((line, i) => (
          <p key={i} className="break-words text-[11px] text-warning">
            {line}
          </p>
        ))}
        {sound && (
          <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(soundDump(sound)).then(() => setNotice(t("fx.copied")))}>
            <Copy /> {t("fx.debug")}
          </Button>
        )}
      </div>
    </>
  );
}

/** What the right panel shows while an effect, or the sound settings, are open. */
export function SoundPanel() {
  const id = useStore((s) => s.selectedCueId);
  const sound = useProjectSound();
  const cue = id ? sound?.cues.find((c) => c.id === id) : undefined;
  return (
    <aside className="flex w-[330px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background">
      {cue && sound ? <CueEditor cue={cue} sound={sound} /> : <SoundSettingsView sound={sound} />}
    </aside>
  );
}
