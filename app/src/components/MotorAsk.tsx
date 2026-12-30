import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { useStore } from "@/lib/store";

/** "Add Effects" wants the motor and it is off: it is code from a folder, so the user says whether it runs. */
export function MotorAsk() {
  const t = useT();
  const ask = useStore((s) => s.motorAsk);
  const dir = useStore((s) => s.motor?.dir ?? "");
  if (!ask) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && ask(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("fx.motorTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="break-words text-[13px] leading-relaxed">{t("fx.motorBody", { dir })}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => ask(false)}>
            {t("fx.motorSkip")}
          </Button>
          <Button onClick={() => ask(true)}>{t("fx.motorEnable")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
