import { mediaEntry, mediaKind } from "@/lib/mediaSources";
import { projectCaptions } from "@/lib/captions";
import { FolderOpen, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Segmented, Switch } from "@/components/ui/form";
import { useT } from "@/i18n";
import { cameraRuns, exportCamera, glideAvailable, slotEnd } from "@/lib/camera";
import { cameraDirections } from "@/lib/director";
import { buildClipDocument, type ClipConfig } from "@/lib/clip";
import { measureEdges } from "@/lib/sandbox";
import { exportSfx } from "@/lib/sfx";
import { encodeWav } from "@/lib/sound/render";
import { planProject } from "@/lib/sound/project";
import { renderMusic, renderStem } from "@/lib/sound/stem";
import { SDK_JS, useStore } from "@/lib/store";
import { api, exportApi, pickFolder, type ExportClipArg, type ExportProgress } from "@/lib/tauri";
import { clipStarts } from "@/lib/timeline";
import { CANVAS } from "@/lib/types";

type Scope = "all" | "selected";
type Mode = "animation" | "camera";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "export";

export function ExportDialog() {
  const t = useT();
  const open = useStore((s) => s.exportOpen);
  const project = useStore((s) => s.project)!;
  const selectedId = useStore((s) => s.selectedClipId);
  const styles = useStore((s) => s.styles);
  const settingsExportDir = useStore((s) => s.settings?.exportDir ?? null);
  const { setExportOpen, getClipHtml, setNotice } = useStore.getState();

  const [scope, setScope] = useState<Scope>("all");
  const [mode, setMode] = useState<Mode>("animation");
  const [fps, setFps] = useState<30 | 60>(project.fps);
  const [scale, setScale] = useState<1 | 2>(1);
  const [withSounds, setWithSounds] = useState(true);
  const [stems, setStems] = useState(false);
  const [withMusic, setWithMusic] = useState(true);
  const [normalize, setNormalize] = useState(false);
  const [loudness, setLoudness] = useState<{ lufs: number; peak: number } | null>(null);
  const [fileName, setFileName] = useState("");
  /** Folder for this export only. Not remembered: the Settings folder is the persistent default. */
  const [outDir, setOutDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tools, setTools] = useState<string | null>(null);
  const cancelled = useRef(false);

  const selected = project.clips.find((c) => c.id === selectedId) ?? null;
  const canvas = CANVAS[project.aspect];
  const cameraAvailable = project.cameraEnabled && cameraRuns(project.clips, project.library).length > 0;
  const notReady = project.clips.filter((c) => c.current < 0 || c.status === "running" || c.status === "queued" || c.status === "retrying" || c.status === "validating");

  useEffect(() => {
    if (!open) return;
    setFps(project.fps);
    setDone(null);
    setError(null);
    setProgress(null);
    setLoudness(null);
    setFileName(slug(project.name));
    setOutDir(null);
    setMode(cameraAvailable ? "camera" : "animation");
    setScope("all");
    exportApi
      .tools()
      .then((tl) => {
        const bad = [typeof tl.ffmpeg === "object" && tl.ffmpeg.Err, typeof tl.chromium === "object" && tl.chromium.Err].filter(Boolean);
        setTools(bad.length ? (bad as string[]).join(" ") : null);
      })
      .catch(() => setTools(null));
  }, [open, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setError(null);
    setDone(null);
    setLoudness(null);
    const clips = scope === "selected" && selected ? [selected] : project.clips;
    if (clips.length === 0) return setError(t("export.errNoClips"));
    if (clips.some((c) => c.current < 0)) return setError(t("export.errNotGenerated"));
    // the style template with the camera settings of this format applied (Settings > Camera)
    const style = styles.length ? useStore.getState().currentStyle() : undefined;
    if (!style) return setError(t("export.errNoStyle"));
    setBusy(true);
    cancelled.current = false;
    try {
      const starts = clipStarts(project.clips);
      const withCamera = mode === "camera" && cameraAvailable;
      const args: ExportClipArg[] = [];
      // A smooth transition glides from where the previous clip's slot ends. Clips never opened in the preview have not
      // said so yet: ask them now, so a transition never drops out of the video.
      let measured = project.clips;
      const directions = cameraDirections(project.clips, cameraRuns(project.clips, project.library), { aspect: project.aspect, cameraEnabled: project.cameraEnabled, motion: project.cameraMotion !== false });
      for (const [i, c] of project.clips.entries()) {
        const before = project.clips[i - 1];
        if (!c.cameraGlide || !glideAvailable(project.clips, i, project.cameraEnabled) || slotEnd(before)) continue;
        const beforeHtml = await getClipHtml(before);
        const versionId = before.versions[before.current]?.id;
        const edges = beforeHtml && versionId ? await measureEdges(beforeHtml, { sdk: SDK_JS, style, W: canvas.w, H: canvas.h, duration: before.durationSec, trim: before.trim, props: before.props ?? undefined, cameraDirection: directions[i - 1] }) : null;
        if (!edges) continue;
        useStore.getState().setCameraEdges(before.id, edges);
        measured = measured.map((x) => (x.id === before.id ? { ...x, cameraEdges: { versionId, ...edges } } : x));
      }
      const captions = projectCaptions(project, style);
      const cam = exportCamera(measured, project.library, clips, project.cameraEnabled, useStore.getState().autoCenter);
      /** The videos and photos of a clip whose files are in the library. */
      const placed = (c: (typeof clips)[number]) =>
        (c.media ?? []).flatMap((p) => {
          const item = project.library.find((i) => i.id === p.itemId);
          return item ? [{ p, item }] : [];
        });
      for (const [ci, c] of clips.entries()) {
        const html = await getClipHtml(c);
        if (!html) throw new Error(t("export.errNoContent", { name: c.name }));
        const cfg: ClipConfig = {
          width: canvas.w,
          height: canvas.h,
          duration: c.durationSec,
          trim: c.trim,
          props: c.props ?? undefined,
          style,
          camera: project.cameraEnabled && c.cameraOn,
          // drawn without a source: the export hands in the pictures frame by frame
          media: placed(c).map(({ p, item }) => mediaEntry(p, item)),
          cameraFade: cam.fades[ci],
          cameraGlide: cam.glides[ci],
          cameraDirection: directions[project.clips.findIndex((x) => x.id === c.id)],
          captions: captions[project.clips.findIndex((x) => x.id === c.id)],
        };
        // Start is the clip's time on the *project* timeline, so the camera video lines up with the voice.
        args.push({ doc: buildClipDocument(html, cfg, SDK_JS), duration: c.durationSec, start: starts[project.clips.findIndex((x) => x.id === c.id)], camera_on: project.cameraEnabled && c.cameraOn, camera: withCamera ? cam.perClip[ci] : [], media: placed(c).map(({ p, item }) => ({ id: p.id, file: item.file, image: mediaKind(item) === "image", duration: item.durationSec, at: p.at, until: p.until, from: p.from, volume: p.muted ? 0 : p.volume })) });
      }
      // sounds need to know when things appear: measure what changed since it was last measured
      if (withSounds) await useStore.getState().syncCues();
      const now = useStore.getState();
      const from = starts[project.clips.findIndex((x) => x.id === clips[0].id)];
      const to = from + clips.reduce((n, c) => n + c.durationSec, 0);
      // with sound design, the track the preview plays is the one mixed into the video
      const designed = withSounds && !!now.project!.soundDesign?.enabled;
      const sfx = withSounds && !designed ? exportSfx(now.project!, now.events, now.sharedEffects, from, to) : [];
      let stem: string | null = null;
      if (designed) {
        const sound = planProject(now.project!, now.events, now.sharedEffects, now.styles);
        stem = await api.soundStemWrite(project.id, encodeWav(await renderStem(now.project!, sound)));
      }
      let music: string | null = null;
      if (withMusic && now.project!.music?.length) {
        const pcm = await renderMusic(now.project!, now.sharedEffects, clipStarts(now.project!.clips).at(-1)! + now.project!.clips.at(-1)!.durationSec);
        music = await api.soundStemWrite(project.id, encodeWav(pcm), "music");
      }
      const suffix = scope === "selected" && selected ? `-${slug(selected.name)}` : "";
      const out = await exportApi.run(
        {
          project: project.id,
          fileName: `${fileName.trim() || "export"}${suffix}`,
          outDir,
          params: { clips: args, fps, width: canvas.w, height: canvas.h, scale, with_camera: withCamera, audio: withCamera ? cam.audio : [], sfx, stem, music, stems: designed && stems, normalize },
        },
        (p) => (p.stage === "loudness" ? setLoudness({ lufs: p.lufs!, peak: p.peak! }) : setProgress(p)),
      );
      setDone(out);
    } catch (e) {
      const msg = String(e);
      if (!(cancelled.current || msg === "cancelled")) {
        setError(msg);
        setNotice(t("export.failed", { error: msg }));
      }
    } finally {
      setBusy(false);
    }
  };

  const pct = progress ? Math.min(100, Math.round((progress.frame / Math.max(1, progress.total)) * 100)) : 0;
  const size = `${canvas.w * scale}×${canvas.h * scale}`;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setExportOpen(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("export.title")}</DialogTitle>
          <DialogDescription>{t("export.desc")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("export.what")}</Label>
            <Segmented
              value={scope}
              onChange={setScope}
              options={[
                { value: "all", label: t("export.whole") },
                { value: "selected", label: selected ? t("export.clipNamed", { name: selected.name.slice(0, 18) }) : t("export.selectedClip") },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t("export.content")}</Label>
            <Segmented
              value={mode}
              onChange={(m) => (m === "camera" && !cameraAvailable ? undefined : setMode(m))}
              options={[
                { value: "animation", label: t("export.animOnly") },
                { value: "camera", label: t("export.animCamera") },
              ]}
            />
            {!cameraAvailable && <p className="text-xs text-subtle">{t("export.cameraNeeds")}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("export.frameRate")}</Label>
              <Segmented value={fps} onChange={setFps} options={[{ value: 30, label: t("player.fps", { fps: 30 }) }, { value: 60, label: t("player.fps", { fps: 60 }) }]} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("export.resolution")}</Label>
              <Segmented value={scale} onChange={setScale} options={[{ value: 1, label: `${canvas.w}×${canvas.h}` }, { value: 2, label: t("export.larger") }]} />
            </div>
          </div>
          <label className="flex items-center justify-between gap-3 text-[13px]">
            {t("export.sounds")}
            <Switch checked={withSounds} onCheckedChange={setWithSounds} disabled={busy} />
          </label>
          {!!project.music?.length && (
            <label className="flex items-center justify-between gap-3 text-[13px]">
              {t("export.music")}
              <Switch checked={withMusic} onCheckedChange={setWithMusic} disabled={busy} />
            </label>
          )}
          {withSounds && project.soundDesign?.enabled && (
            <label className="flex items-center justify-between gap-3 text-[13px]">
              {t("export.stems")}
              <Switch checked={stems} onCheckedChange={setStems} disabled={busy} />
            </label>
          )}
          <label className="flex items-center justify-between gap-3 text-[13px]">
            {t("export.normalize")}
            <Switch checked={normalize} onCheckedChange={setNormalize} disabled={busy} />
          </label>
          <div className="space-y-1.5">
            <Label>{t("export.fileName")}</Label>
            <Input value={fileName} onChange={(e) => setFileName(e.target.value)} disabled={busy} />
            <p className="text-xs text-subtle">
              {t("export.sizeNote", { size, fps })}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>{t("export.saveTo")}</Label>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 break-all rounded-md border border-input bg-panel px-2.5 py-1.5 font-mono text-[11px] select-text">
                {outDir ?? settingsExportDir ?? t("export.defaultFolder")}
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  const dir = await pickFolder();
                  if (dir) setOutDir(dir);
                }}
              >
                <FolderOpen /> {t("export.browse")}
              </Button>
              {outDir && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOutDir(null)}>
                  {t("export.resetFolder")}
                </Button>
              )}
            </div>
          </div>
          {notReady.length > 0 && scope === "all" && <p className="text-xs text-warning">{t("export.notReady", { count: notReady.length })}</p>}
          {tools && <p className="rounded-md border border-destructive/40 bg-panel p-2 text-xs">{tools}</p>}
          {busy && (
            <div className="space-y-1.5">
              <div className="h-2 overflow-hidden rounded-pill bg-panel">
                <div className="h-full bg-primary transition-[width]" style={{ width: `${progress?.stage === "encoding" ? 100 : pct}%` }} />
              </div>
              <p className="text-xs text-subtle">{progress?.stage === "encoding" ? t("export.finishing") : t("export.rendering", { frame: progress?.frame ?? 0, total: progress?.total ?? "…", pct })}</p>
            </div>
          )}
          {error && <p className="break-words rounded-md border border-destructive/40 bg-panel p-2 text-xs">{error}</p>}
          {done && <p className="break-all rounded-md border border-primary/40 bg-panel p-2 text-xs">{t("export.saved", { path: done })}</p>}
          {done && loudness && <p className="text-xs text-subtle">{t("export.loudness", { lufs: loudness.lufs.toFixed(1), peak: loudness.peak.toFixed(1) })}</p>}
        </DialogBody>
        <DialogFooter>
          {done && (
            <Button variant="ghost" onClick={() => void exportApi.reveal(done).catch((e) => setNotice(String(e)))}>
              <FolderOpen /> {t("export.openFolder")}
            </Button>
          )}
          {busy ? (
            <Button
              variant="ghost"
              onClick={() => {
                cancelled.current = true;
                void exportApi.cancel();
              }}
            >
              {t("common.cancel")}
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setExportOpen(false)}>
              {t("common.close")}
            </Button>
          )}
          <Button disabled={busy || !!tools || (scope === "selected" && !selected)} onClick={() => void start()}>
            {busy ? <Loader2 className="animate-spin" /> : null} {t("export.button")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
