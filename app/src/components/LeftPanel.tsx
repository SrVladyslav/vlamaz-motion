import { Captions, Clapperboard, FileVideo, Loader2, Pencil, Sparkles, Upload, X } from "lucide-react";
import { useMemo, useState } from "react";
import { LibraryPanel } from "@/components/LibraryPanel";
import { ScriptList } from "@/components/ScriptList";
import { Button } from "@/components/ui/button";
import { Input, Label, Segmented, Switch, Textarea } from "@/components/ui/form";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/select";
import { useT, type TKey } from "@/i18n";
import { SubtitlesDialog } from "@/components/SubtitlesDialog";
import { captionBlocks, DEFAULT_SUBTITLES } from "@/lib/captions";
import { useStore } from "@/lib/store";
import { pickLibraryFiles } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { CANVAS, type Aspect, type PromptMode, type Subtitles } from "@/lib/types";

const MODES = ["auto", "manual"] as const satisfies readonly PromptMode[];
export const CANVAS_LABEL: Record<Aspect, TKey> = {
  "16:9": "canvas.landscape",
  "1:1": "canvas.square",
  "9:16": "canvas.vertical",
};

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border px-3 py-3">
      <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">
        {title}
      </h3>
      <div className="flex flex-col gap-2.5">{children}</div>
    </section>
  );
}

export function LeftPanel() {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const styles = useStore((s) => s.styles);
  const connectors = useStore((s) => s.connectors);
  const models = useStore((s) => s.models);
  const { updateProject, startPlan, setTab } = useStore.getState();
  const libraryOpen = useStore((s) => s.libraryOpen);
  // "My elements" slides up over the generate panel. Once it has settled the panel behind it is not drawn at all.
  const [libraryMounted, setLibraryMounted] = useState(libraryOpen);
  const [librarySettled, setLibrarySettled] = useState(false);
  if (libraryOpen && !libraryMounted) setLibraryMounted(true);
  if (!libraryOpen && librarySettled) setLibrarySettled(false);
  const script = useStore((s) => s.genText);
  const mode = useStore((s) => s.genMode);
  const { setGenText: setScript, setGenMode: setMode } = useStore.getState();
  const scriptMode = useStore((s) => s.tab === "scripts");
  const hasClips = project.clips.some((c) => c.current >= 0);
  /** auto: the seconds all the clips add up to. */
  const [seconds, setSeconds] = useState("15");

  const speechEngine = useStore((s) => !!s.settings?.audioEngine);
  const transcribing = useStore((s) => s.transcribing);
  const recording = useStore((s) => (s.genMode === "manual" ? s.project?.library.find((i) => i.id === s.genRecording) : undefined));
  const subtitles = project.subtitles ?? DEFAULT_SUBTITLES;
  const setSubtitles = (patch: Partial<Subtitles>) => updateProject({ subtitles: { ...subtitles, ...patch } });
  /** Camera videos on the timeline that subtitles have no words for yet. */
  const silent = project.library.filter((i) => i.kind === "camera" && !i.transcript && project.clips.some((c) => [c.cameraTake, ...(c.cameraThen ?? [])].some((t) => t?.itemId === i.id)));

  const [editingSubs, setEditingSubs] = useState(false);
  const hasLines = useMemo(() => captionBlocks(project).length > 0, [project]);

  const upload = async () => {
    const [source] = await pickLibraryFiles("camera");
    if (source) await useStore.getState().uploadRecording(source);
  };

  const transcribeSilent = async () => {
    for (const item of silent) if (!(await useStore.getState().transcribeItem(item.id))) break;
  };

  const enabled = connectors.filter((c) => c.status === "enabled");
  const connector =
    enabled.find((c) => c.id === project.connectorId) ?? enabled[0];
  const modelList = connector ? (models[connector.id] ?? []) : [];
  const words = wordCount(script);

  const generate = () => {
    if (!script.trim()) return;
    const total = Math.min(600, Math.max(3, Number(seconds) || 15));
    // the text stays in the box: it is still there if the agent fails or the review is discarded
    void startPlan({ mode, text: script.trim(), seconds: mode === "auto" ? total : undefined, camera: project.cameraEnabled });
  };

  return (
    <div className="relative w-[300px] shrink-0 overflow-hidden border-r border-border bg-background">
    {scriptMode ? (
      <div className={cn("h-full", libraryOpen && librarySettled && "invisible")}>
        <ScriptList />
      </div>
    ) : (
    <aside className={cn("flex h-full w-full flex-col overflow-y-auto", libraryOpen && librarySettled && "invisible")}>
      <Section title={t("left.generate")}>
        <Segmented
          value={mode}
          onChange={setMode}
          options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
        />
        <Textarea
          rows={9}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder={mode === "auto" ? t("left.phAuto") : t("left.phManual")}
          className="min-h-44"
          counter={t("left.words", { count: words })}
          dictation
          actions={
            mode === "manual" && speechEngine ? (
              <button
                type="button"
                title={t("subs.upload")}
                aria-label={t("subs.upload")}
                disabled={!!transcribing}
                onClick={() => void upload()}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
              >
                <Upload className="size-3.5" />
              </button>
            ) : undefined
          }
        />
        {transcribing && (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            <span className="tabular-nums">{t("subs.transcribing", { percent: Math.round(transcribing.value * 100) })}</span>
            <button type="button" className="ml-auto text-primary underline-offset-2 hover:underline" onClick={() => useStore.getState().cancelTranscribe()}>
              {t("common.cancel")}
            </button>
          </div>
        )}
        {recording && (
          <div className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-[11px]">
            <FileVideo className="size-3.5 shrink-0 text-primary" />
            <span className="min-w-0 truncate">{recording.name}</span>
            <button type="button" title={t("subs.forget")} aria-label={t("subs.forget")} className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => useStore.getState().setGenRecording(null)}>
              <X className="size-3.5" />
            </button>
          </div>
        )}
        {recording && <p className="text-[11px] leading-snug text-subtle">{t("subs.recordingHint")}</p>}
        <p className="text-[11px] leading-snug text-subtle">{mode === "auto" ? t("left.hintAuto") : t("left.hintManual")}</p>
        {mode === "auto" && (
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="total-seconds">{t("left.totalLength")}</Label>
            <Input id="total-seconds" type="number" min={3} max={600} step={1} value={seconds} onChange={(e) => setSeconds(e.target.value)} onBlur={() => !Number(seconds) && setSeconds("15")} className="h-8 w-20" />
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px]">
            <Captions className="size-4 text-muted-foreground" /> {t("subs.label")}
            {subtitles.on && (
              <InfoTip label={t("subs.label")}>
                {t(hasClips ? "subs.hintExisting" : "subs.hint")}
                {hasLines && ` ${t("subs.dragHint")}`}
              </InfoTip>
            )}
          </div>
          <Switch checked={subtitles.on} onCheckedChange={(on) => setSubtitles({ on })} />
        </div>
        {subtitles.on && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Segmented value={subtitles.position} onChange={(position) => setSubtitles({ position, pos: undefined })} options={(["bottom", "top"] as const).map((v) => ({ value: v, label: t(`subs.${v}`) }))} />
              <Segmented value={subtitles.size} onChange={(size) => setSubtitles({ size })} options={(["s", "m", "l"] as const).map((v) => ({ value: v, label: v.toUpperCase() }))} />
            </div>
            {hasLines && (
              <Button variant="outline" onClick={() => setEditingSubs(true)}>
                <Pencil /> {t("subs.edit")}
              </Button>
            )}
            {editingSubs && <SubtitlesDialog onClose={() => setEditingSubs(false)} />}
            {speechEngine && silent.length > 0 && !transcribing && (
              <Button variant="outline" onClick={() => void transcribeSilent()}>
                <Captions /> {t("subs.transcribe", { count: silent.length })}
              </Button>
            )}
          </>
        )}
        <Button onClick={generate} disabled={!script.trim() || !connector || !!transcribing}>
          <Sparkles /> {t("left.btnWrite")}
        </Button>
        {!connector && (
          <button
            className="text-left text-[11px] text-primary underline-offset-2 hover:underline"
            onClick={() => setTab("settings")}
          >
            {t("left.noConnector")}
          </button>
        )}
      </Section>

      <Section title={t("left.video")}>
        <Select
          label={t("left.format")}
          value={project.aspect}
          onValueChange={(v) => updateProject({ aspect: v as Aspect })}
          options={(Object.keys(CANVAS) as Aspect[]).map((a) => ({
            value: a,
            label: t(CANVAS_LABEL[a]),
          }))}
        />
        <Select
          label={t("left.style")}
          value={project.styleId}
          onValueChange={(v) => updateProject({ styleId: v })}
          options={styles.map((s) => ({ value: s.id, label: s.name }))}
        />
        <div className="flex flex-col gap-1">
          <Label>{t("left.frameRate")}</Label>
          <Segmented
            value={project.fps}
            onChange={(v) => updateProject({ fps: v })}
            options={[
              { value: 30, label: "30" },
              { value: 60, label: "60" },
            ]}
          />
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px]">
            <Clapperboard className="size-4 text-muted-foreground" />{" "}
            {t("left.cameraSlot")}
          </div>
          <Switch
            checked={project.cameraEnabled}
            onCheckedChange={(v) => updateProject({ cameraEnabled: v })}
          />
        </div>
      </Section>

      <Section title={t("left.model")}>
        <div className="flex flex-col gap-1">
          <Select
            label={t("left.connector")}
            value={connector?.id}
            onValueChange={(v) =>
              updateProject({ connectorId: v, model: null })
            }
            options={enabled.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t("left.noneEnabled")}
            disabled={enabled.length === 0}
          />
        </div>
        {modelList.length > 0 && (
          <div className="flex flex-col gap-1">
            <Select
              label={t("left.model")}
              value={project.model ?? modelList[0].id}
              onValueChange={(v) =>
                updateProject({ model: v === modelList[0].id ? null : v })
              }
              options={modelList.map((m) => ({ value: m.id, label: m.label }))}
            />
          </div>
        )}
      </Section>
    </aside>
    )}
    {libraryMounted && (
      <LibraryPanel
        closing={!libraryOpen}
        onClosed={() => setLibraryMounted(false)}
        onSettled={() => setLibrarySettled(true)}
      />
    )}
    </div>
  );
}
