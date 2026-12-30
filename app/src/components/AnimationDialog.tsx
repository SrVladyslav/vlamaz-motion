import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/form";
import { useT } from "@/i18n";
import { barTimes } from "@/lib/ranges";
import { useStore } from "@/lib/store";
import { formatTime } from "@/lib/timeline";

/** "Modify Animations" or "Modify camera" of a range bar: say what should change in that time, then Apply. */
export function AnimationDialog({ id, kind }: { id: string; kind: "anim" | "camera" }) {
  const t = useT();
  const clips = useStore((s) => s.project!.clips);
  const bar = useStore((s) => s.project!.ranges?.find((r) => r.id === id));
  const busy = useStore((s) => !!s.regionBusyId || !!s.animBusyId);
  const [prompt, setPrompt] = useState(bar?.prompt ?? "");
  const close = () => useStore.getState().openRangeDialog(null);
  const times = bar && barTimes(clips, bar);
  if (!times) return null;

  const apply = () => {
    if (busy || !prompt.trim()) return;
    close();
    const { applyAnimation, applyCamera } = useStore.getState();
    void (kind === "camera" ? applyCamera : applyAnimation)(id, prompt.trim());
  };

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(kind === "camera" ? "range.camera" : "range.anim")}</DialogTitle>
          <DialogDescription>
            {formatTime(times.start)} – {formatTime(times.end)} · {t(kind === "camera" ? "range.cameraHint" : "range.animHint")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Textarea
            autoFocus
            rows={4}
            maxLength={2000}
            value={prompt}
            placeholder={t(kind === "camera" ? "range.cameraPlaceholder" : "range.animPlaceholder")}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) apply();
            }}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button disabled={busy || !prompt.trim()} onClick={apply}>
            {t("fx.customApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
