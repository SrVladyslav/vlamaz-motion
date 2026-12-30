import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { formatLength } from "@/lib/media";
import { lengthToFit } from "@/lib/mediaPlacement";
import { useStore } from "@/lib/store";

/** Asked after dropping a video that is longer than its clip: lengthen the clip, or cut the video at its end. */
export function MediaLengthDialog() {
  const t = useT();
  const ask = useStore((s) => s.mediaLength);
  const clip = useStore((s) => s.project?.clips.find((c) => c.id === ask?.clipId));
  const item = useStore((s) => s.project?.library.find((i) => i.id === ask?.itemId));
  const seconds = clip && item ? lengthToFit(item, clip.durationSec) : null;
  if (!clip || !item || seconds === null) return null;
  const close = () => useStore.getState().closeMediaLength();
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("media.longTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-[13px] text-muted-foreground">{t("media.longBody", { name: item.name, video: formatLength(item.durationSec), clip: formatLength(clip.durationSec) })}</DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t("media.keep")}
          </Button>
          <Button
            onClick={() => {
              const st = useStore.getState();
              st.commit();
              st.setClipDuration(clip.id, seconds);
              close();
            }}
          >
            {t("media.lengthen", { length: formatLength(seconds) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
