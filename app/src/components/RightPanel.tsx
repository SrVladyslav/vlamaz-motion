import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronDown,
  Eye,
  EyeOff,
  History,
  RefreshCw,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { AskBox } from "@/components/AskBox";
import { BanControls } from "@/components/BanDialog";
import { CameraControls } from "@/components/CameraControls";
import { MusicProps } from "@/components/MusicProps";
import { ComponentsTab } from "@/components/ComponentsTab";
import { PropsEditor } from "@/components/PropsEditor";
import { SoundPanel } from "@/components/SoundPanel";
import { Badge, Input, Label, Segmented, Switch, Textarea } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { useLang, useT } from "@/i18n";
import { historyRange } from "@/lib/ranges";
import { useStore } from "@/lib/store";
import type { PromptMode } from "@/lib/types";

const ACTIVE = ["queued", "running", "validating", "retrying"];
const MODES = ["auto", "manual"] as const satisfies readonly PromptMode[];

function Section({
  title,
  children,
  icon,
  collapsible,
}: {
  title: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
  /** Renders as an accordion, closed until its title is clicked. */
  collapsible?: boolean;
}) {
  const heading = "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-subtle";
  const body = <div className="mt-2.5 flex flex-col gap-2.5">{children}</div>;

  if (collapsible) {
    return (
      <details className="group border-b border-border px-3 py-3">
        <summary className="cursor-pointer list-none rounded transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
          <h3 className={heading}>
            {icon}
            {title}
            <ChevronDown className="ml-auto size-3.5 transition-transform group-open:rotate-180" />
          </h3>
        </summary>
        {body}
      </details>
    );
  }

  return (
    <section className="border-b border-border px-3 py-3">
      <h3 className={heading}>
        {icon}
        {title}
      </h3>
      {body}
    </section>
  );
}

export function RightPanel() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const project = useStore((s) => s.project)!;
  const selectedId = useStore((s) => s.selectedClipId);
  const rightTab = useStore((s) => s.rightTab);
  const {
    patchClip,
    setClipDuration,
    setProps,
    revise,
    regenerate,
    rewriteScript,
    deleteClip,
    moveClip,
    restoreVersion,
    restoreCamera,
    showRange,
    commit,
    setRightTab,
  } = useStore.getState();
  const clip = project.clips.find((c) => c.id === selectedId);
  const soundOpen = useStore((s) => s.soundOpen || !!s.selectedCueId);
  const shownRange = useStore((s) => s.project!.ranges?.find((b) => b.shows)?.shows);

  const music = useStore((s) => s.project!.music?.find((b) => b.id === s.selectedMusicId));
  if (music) return <MusicProps block={music} />;
  if (soundOpen) return <SoundPanel />;

  if (!clip) {
    return (
      <aside className="flex w-[330px] shrink-0 items-center justify-center border-l border-border bg-background p-6 text-center text-xs text-subtle">
        {t("right.empty")}
      </aside>
    );
  }

  const index = project.clips.indexOf(clip);
  const busy = ACTIVE.includes(clip.status);
  const hasVersion = clip.current >= 0;
  const cameraNow = project.cameraEnabled && clip.cameraOn;
  const cameraKey = JSON.stringify([clip.cameraShots ?? null, !!clip.cameraStatic]);
  // animation versions and camera changes, newest first; `current` marks what is on screen
  const history = [
    ...clip.versions.map((v, i) => ({ entry: v, at: v.createdAt, current: i === clip.current, camera: false, restore: () => void restoreVersion(clip.id, i) })),
    ...(clip.cameraHistory ?? []).map((e) => ({ entry: e, at: e.createdAt, current: JSON.stringify([e.shots ?? null, !!e.static]) === cameraKey, camera: true, restore: () => restoreCamera(clip.id, e.id) })),
  ].sort((a, b) => b.at - a.at);
  const needsRelayout = hasVersion && clip.layoutCamera !== cameraNow;
  const edges = clip.cameraEdges;
  const slotNow = cameraNow && edges && edges.versionId === clip.versions[clip.current]?.id ? edges.start.rect : null;

  return (
    <aside className="flex w-[330px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background">
      <div className="flex items-center gap-2 border-b border-border px-3 py-3">
        <Input
          key={clip.id}
          defaultValue={clip.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== clip.name &&
            patchClip(
              clip.id,
              { name: e.target.value.trim() },
              { commit: true },
            )
          }
          className="h-8 border border-transparent bg-transparent px-2.5 font-heading text-sm font-semibold hover:border-input"
        />
        <Badge
          tone={
            clip.status === "failed" ? "danger" : busy ? "primary" : "success"
          }
          className="capitalize"
        >
          {t(`status.${clip.status}`)}
        </Badge>
      </div>

      {clip.status === "failed" && clip.error && (
        <div className="m-3 flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 break-words">{clip.error}</div>
        </div>
      )}

      <div className="border-b border-border px-3 py-2">
        <Segmented tabs value={rightTab} onChange={setRightTab} options={(["general", "components"] as const).map((v) => ({ value: v, label: t(v === "general" ? "right.tabGeneral" : "right.tabComponents") }))} />
      </div>

      {rightTab === "components" ? (
        <ComponentsTab clip={clip} />
      ) : (
        <>
          <Section title={t("right.timing")}>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <Label>{t("right.duration")}</Label>
                  <InfoTip label={t("common.info")}>
                    {t("right.durationHint")}
                  </InfoTip>
                </div>
                <Input
                  type="number"
                  min={1}
                  max={600}
                  step={0.1}
                  value={clip.durationSec}
                  onFocus={commit}
                  onChange={(e) =>
                    setClipDuration(clip.id, Number(e.target.value) || 1)
                  }
                />
              </div>
              {clip.autoDuration && (
                <Badge tone="cyan">{t("right.autoBadge")}</Badge>
              )}
            </div>
            {project.cameraEnabled && (
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-2 text-[13px]">
                  <Camera className="size-4 text-muted-foreground" />{" "}
                  {t("right.showCamera")}
                </div>
                <Switch
                  checked={clip.cameraOn}
                  onCheckedChange={(v) =>
                    patchClip(clip.id, { cameraOn: v }, { commit: true })
                  }
                />
              </div>
            )}
            {cameraNow && <CameraControls clip={clip} busy={busy} />}
            {needsRelayout && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  revise(
                    clip.id,
                    cameraNow
                      ? "The camera slot is now ON for this clip. Re-lay out the animation around the camera slot and add camera keyframes."
                      : "The camera is now OFF for this clip. Remove the camera slot and re-lay out the animation to use the whole canvas.",
                  )
                }
              >
                <RefreshCw />{" "}
                {cameraNow ? t("right.relayoutOn") : t("right.relayoutOff")}
              </Button>
            )}
          </Section>

          <Section title={t("right.prompt")} collapsible>
            <Segmented
              value={clip.promptMode}
              onChange={(v: PromptMode) =>
                patchClip(clip.id, { promptMode: v }, { commit: true })
              }
              options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
            />
            <p className="text-[11px] leading-snug text-subtle">{clip.promptMode === "auto" ? t("right.hintAuto") : t("right.hintManual")}</p>
            <Textarea
              rows={4}
              dictation
              value={clip.prompt}
              placeholder={clip.promptMode === "auto" ? t("left.phAuto") : t("left.phManual")}
              onFocus={commit}
              onChange={(e) => patchClip(clip.id, { prompt: e.target.value })}
            />
            {clip.promptMode === "auto" && (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="clip-seconds">{t("left.totalLength")}</Label>
                <Input id="clip-seconds" type="number" min={1} max={600} step={0.5} value={clip.durationSec} onFocus={commit} onChange={(e) => setClipDuration(clip.id, Number(e.target.value) || 1)} className="h-8 w-20" />
              </div>
            )}
            <Button variant="outline" size="sm" disabled={busy || !clip.prompt.trim()} onClick={() => rewriteScript(clip.id)}>
              <Sparkles /> {t("left.btnWrite")}
            </Button>
            <Label>{t("plan.animationScript")}</Label>
            <Textarea
              rows={6}
              value={clip.idea ?? ""}
              placeholder={t("right.scriptPlaceholder")}
              onFocus={commit}
              onChange={(e) => patchClip(clip.id, { idea: e.target.value })}
              className="font-mono text-[11px]"
            />
            <BanControls
              areas={clip.banned ?? []}
              onChange={(banned) => patchClip(clip.id, { banned: banned.length ? banned : undefined }, { commit: true })}
              aspect={project.aspect}
              camera={slotNow}
              busy={busy || !clip.prompt.trim()}
              onRegenerate={() => rewriteScript(clip.id, true)}
            />
            <Button variant="outline" size="sm" disabled={busy || !(clip.prompt.trim() || clip.idea?.trim())} onClick={() => regenerate(clip.id)}>
              <RefreshCw /> {t("right.regenScratch")}
            </Button>
          </Section>

          <section className="border-b border-border px-3 py-3">
            <AskBox clip={clip} />
          </section>

          {hasVersion && clip.props && (
            <Section title={t("right.properties")} collapsible>
              <PropsEditor
                value={clip.props}
                onChange={(p) => setProps(clip.id, p)}
              />
            </Section>
          )}

          {history.length > 0 && (
            <Section
              title={t("right.history", { count: history.length })}
              icon={<History className="size-3" />}
              collapsible
            >
              <div className="flex flex-col gap-1">
                {history.map(({ entry, at, current, camera, restore }) => (
                  <div
                    key={entry.id}
                    className="flex items-center rounded-xl border border-border text-xs data-[current=true]:border-primary/50"
                    data-current={current}
                  >
                    <button
                      onClick={restore}
                      disabled={busy || current}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-white/5"
                    >
                      {camera && <Camera className="size-3 shrink-0 text-cyan" />}
                      <span className="min-w-0 flex-1 truncate" title={entry.note}>{entry.note}</span>
                      <span className="shrink-0 text-[10px] text-subtle">
                        {current ? t("right.current") : new Date(at).toLocaleTimeString(lang)}
                      </span>
                    </button>
                    {historyRange(entry) && (
                      <button
                        type="button"
                        title={t(shownRange === entry.id ? "right.hideRange" : "right.showRange")}
                        aria-label={t(shownRange === entry.id ? "right.hideRange" : "right.showRange")}
                        aria-pressed={shownRange === entry.id}
                        onClick={() => showRange(clip.id, entry)}
                        className="mr-1 shrink-0 rounded p-1 text-subtle transition-colors hover:bg-white/10 hover:text-foreground aria-pressed:text-cyan"
                      >
                        {shownRange === entry.id ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section title={t("right.clip")}>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={index === 0}
                onClick={() => moveClip(clip.id, -1)}
              >
                <ArrowLeft /> {t("right.earlier")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={index === project.clips.length - 1}
                onClick={() => moveClip(clip.id, 1)}
              >
                {t("right.later")} <ArrowRight />
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="ml-auto"
                onClick={() => deleteClip(clip.id)}
              >
                <Trash2 /> {t("right.delete")}
              </Button>
            </div>
          </Section>
        </>
      )}
    </aside>
  );
}
