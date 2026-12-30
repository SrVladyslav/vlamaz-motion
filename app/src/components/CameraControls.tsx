import { ChevronDown, Plus, Shuffle, Trash2, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { shotSignature } from "@/lib/cameraAgent";
import { cameraRuns } from "@/lib/camera";
import { useStore } from "@/lib/store";
import type { CameraBeat, CameraLayout, CameraMove, Clip } from "@/lib/types";

const MOVES: CameraMove[] = ["cut", "quick", "ramp"];
const LAYOUTS: CameraLayout[] = ["slot", "spotlight", "full"];

/** The camera of one clip in the right panel: static or not, its spot, and the moves "Adapt camera" (or the user) set. */
export function CameraControls({ clip, busy }: { clip: Clip; busy: boolean }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const { setCameraStatic, shuffleCamera, setCameraShots, addCameraMove, adaptCamera } = useStore.getState();
  const adapting = useStore((s) => !!s.adapting);
  const index = project.clips.findIndex((c) => c.id === clip.id);
  const shots = clip.cameraShots;
  const stale = !!shots && shots.source !== "gentle" && shots.sig !== shotSignature(project.clips, cameraRuns(project.clips, project.library), index);
  const beats = shots?.beats ?? [];
  const patch = (i: number, p: Partial<CameraBeat>) => setCameraShots(clip.id, beats.map((b, k) => (k === i ? { ...b, ...p } : b)));
  return (
    <div className="flex flex-col gap-2.5">
      <label className="flex items-center justify-between gap-3 text-[13px]" title={t("camclip.staticHint")}>
        {t("camclip.static")}
        <Switch checked={!!clip.cameraStatic} onCheckedChange={(v) => setCameraStatic(clip.id, v)} />
      </label>
      {!clip.cameraStatic && (
        <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => shuffleCamera(clip.id)} title={t("camclip.shuffleHint")}>
            <Shuffle /> {t("camclip.shuffle")}
          </Button>
          <Button variant="outline" size="sm" disabled={adapting} onClick={() => void adaptCamera(clip.id)} title={t("camclip.adaptHint")}>
            <WandSparkles /> {t("camclip.adapt")}
          </Button>
          {stale && <p className="text-[11px] text-destructive">{t("camclip.stale")}</p>}
          <details className="group/moves">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[11px] text-subtle [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-1 transition-colors hover:text-foreground">
                <ChevronDown className="size-3.5 -rotate-90 transition-transform group-open/moves:rotate-0" />
                {t(!shots || shots.source === "gentle" ? "camclip.gentle" : shots.source === "adapt" ? "camclip.adapted" : "camclip.manual")}
              </span>
              {shots && (
                <button type="button" className="underline hover:text-foreground" onClick={() => setCameraShots(clip.id, null)}>
                  {t("camclip.reset")}
                </button>
              )}
            </summary>
            <div className="mt-2.5 flex flex-col gap-2.5">
              {beats.map((b, i) => (
                <div key={i} className="flex items-center gap-1">
                  <Input
                    type="number"
                    min={0}
                    step={0.1}
                    aria-label={t("camclip.at")}
                    title={t("camclip.at")}
                    key={`at${b.at}`}
                    defaultValue={b.at}
                    onBlur={(e) => Number(e.target.value) !== b.at && patch(i, { at: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-7 w-12 shrink-0 px-1 text-[11px]"
                  />
                  <Select className="h-7 rounded-md border px-1.5" value={b.layout ?? "slot"} onValueChange={(v) => patch(i, { layout: v as CameraLayout })} options={LAYOUTS.map((l) => ({ value: l, label: t(`camclip.layout_${l}`) }))} />
                  <Select className="h-7 rounded-md border px-1.5" value={b.move} onValueChange={(v) => patch(i, { move: v as CameraMove })} options={MOVES.map((m) => ({ value: m, label: t(`camclip.move_${m}`) }))} />
                  <Input
                    type="number"
                    min={100}
                    max={150}
                    step={1}
                    aria-label={t("cam.zoom")}
                    title={t("cam.zoom")}
                    key={`z${b.zoom}`}
                    defaultValue={Math.round(b.zoom * 100)}
                    onBlur={(e) => patch(i, { zoom: Math.min(1.5, Math.max(1, (Number(e.target.value) || 100) / 100)) })}
                    className="h-7 w-12 shrink-0 px-1 text-[11px]"
                  />
                  <Button variant="ghost" size="icon-sm" title={t("camclip.remove")} onClick={() => (beats.length > 1 ? setCameraShots(clip.id, beats.filter((_, k) => k !== i)) : setCameraShots(clip.id, null))}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <Button variant="ghost" size="sm" onClick={() => addCameraMove(clip.id)} title={t("camclip.addHint")}>
                <Plus /> {t("camclip.add")}
              </Button>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
