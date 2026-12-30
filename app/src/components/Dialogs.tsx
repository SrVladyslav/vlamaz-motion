import { Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BanControls } from "@/components/BanDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Segmented, Switch, Textarea } from "@/components/ui/form";
import { useLang, useT } from "@/i18n";
import { useStore, type PlanFlow } from "@/lib/store";
import { api, type ProjectSummary } from "@/lib/tauri";
import type { PromptMode } from "@/lib/types";

const MODES = ["auto", "manual"] as const satisfies readonly PromptMode[];

export function AddClipDialog() {
  const t = useT();
  const index = useStore((s) => s.addDialogIndex);
  const project = useStore((s) => s.project)!;
  const connectors = useStore((s) => s.connectors);
  const { openAddDialog, startPlan } = useStore.getState();
  const [mode, setMode] = useState<PromptMode>("auto");
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [auto, setAuto] = useState(false);
  const [duration, setDuration] = useState(15);
  const [cameraOn, setCameraOn] = useState(true);
  const open = index !== null;
  useEffect(() => {
    if (open) {
      setText("");
      setName("");
    }
  }, [open]);
  const hasConnector = connectors.some((c) => c.status === "enabled");

  const submit = () => {
    if (!text.trim() || index === null) return;
    // The script agent writes the script (and may split it into several clips); the review popup opens.
    const seconds = mode === "auto" && !auto ? duration : undefined;
    void startPlan({ mode, text: text.trim(), seconds, camera: project.cameraEnabled && cameraOn }, { insertAt: index, name });
    openAddDialog(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && openAddDialog(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("add.title")}</DialogTitle>
          <DialogDescription>{index === project.clips.length ? t("add.atEnd") : t("add.atPosition", { pos: (index ?? 0) + 1 })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label>{t("add.buildFrom")}</Label>
            <Segmented
              value={mode}
              onChange={setMode}
              options={MODES.map((m) => ({ value: m, label: t(`mode.${m}Long`) }))}
            />
            <p className="text-[11px] leading-snug text-subtle">
              {mode === "auto" ? t("add.hintAuto") : t("add.hintManual")}
            </p>
          </div>
          <Textarea rows={6} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === "auto" ? t("add.phAuto") : t("add.phManual")} />
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>{t("add.name")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("clip.defaultName", { n: project.clips.length + 1 })} />
            </div>
            {mode === "auto" && (
              <div className="flex flex-col gap-1.5">
                <Label>{t("add.length")}</Label>
                <div className="flex items-center gap-2">
                  <Input type="number" min={3} max={600} step={0.5} value={duration} disabled={auto} onChange={(e) => setDuration(Number(e.target.value) || 1)} className="w-20" />
                  <span className="text-xs text-subtle">{t("add.sec")}</span>
                  <label className="ml-auto flex items-center gap-1.5 text-xs">
                    {t("add.auto")} <Switch checked={auto} onCheckedChange={setAuto} />
                  </label>
                </div>
              </div>
            )}
          </div>
          {project.cameraEnabled && (
            <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-[13px]">
              {t("add.camera")}
              <Switch checked={cameraOn} onCheckedChange={setCameraOn} />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          {!hasConnector && <span className="mr-auto text-xs text-primary">{t("add.needConnector")}</span>}
          <Button variant="ghost" onClick={() => openAddDialog(null)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} disabled={!text.trim() || !hasConnector}>
            <Plus /> {t("add.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type PlanClip = PlanFlow["clips"][number];

export function PlanDialog() {
  const t = useT();
  const flow = useStore((s) => s.planFlow);
  const project = useStore((s) => s.project)!;
  const { closePlan, confirmPlan, cancelJob, writeScript } = useStore.getState();
  const [clips, setClips] = useState<PlanClip[]>([]);
  /** Cards whose script is being written again, and why the last try failed. */
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const jobs = useRef(new Set<string>());
  useEffect(() => {
    if (flow?.stage === "review") setClips(flow.clips);
    setBusy({});
    setErrors({});
  }, [flow?.stage, flow?.clips]);

  const manual = flow?.mode === "manual";
  const patch = (id: string, p: Partial<PlanClip>) => setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c)));

  const close = () => {
    if (flow?.jobId && flow.stage === "planning") cancelJob(flow.jobId);
    jobs.current.forEach((id) => cancelJob(id));
    jobs.current.clear();
    closePlan();
  };

  /** Writes one card's script again, into the same box. */
  const rewrite = async (c: PlanClip) => {
    let jobId = "";
    setBusy((b) => ({ ...b, [c.id]: true }));
    setErrors((e) => ({ ...e, [c.id]: "" }));
    try {
      const [plan] = await writeScript(
        { mode: c.mode, text: c.speech, seconds: c.mode === "auto" ? c.durationSec : undefined, camera: project.cameraEnabled && c.cameraOn, banned: c.banned, single: true, current: c.idea },
        { title: t("job.titleDirector", { name: c.title }), onJob: (id) => jobs.current.add((jobId = id)) },
      );
      patch(c.id, { idea: plan.idea, ...(c.mode === "manual" ? { durationSec: plan.durationSec } : {}) });
    } catch (e) {
      setErrors((x) => ({ ...x, [c.id]: (e as Error).message }));
    } finally {
      jobs.current.delete(jobId);
      setBusy((b) => ({ ...b, [c.id]: false }));
    }
  };

  const writing = Object.values(busy).some(Boolean);

  return (
    <Dialog open={!!flow} onOpenChange={(o) => !o && close()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{flow?.stage === "review" ? t("plan.titleReviewScript", { clips: t("common.clips", { count: clips.length }) }) : flow?.stage === "error" ? t("plan.titleError") : manual ? t("plan.titlePlanning") : t("plan.titleWriting")}</DialogTitle>
          <DialogDescription>{flow?.stage === "review" ? t("plan.descReviewScript") : manual ? t("plan.descPlanning") : t("plan.descDirecting")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {flow?.stage === "planning" && (
            <div className="flex items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-5 animate-spin text-primary" /> {manual ? t("plan.understanding") : t("plan.directing")}
            </div>
          )}
          {flow?.stage === "error" && <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{flow.error}</div>}
          {flow?.stage === "review" &&
            clips.map((c, i) => {
              const written = flow.clips.find((x) => x.id === c.id);
              return (
                <div key={c.id} className="shrink-0 rounded-xl border border-border p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{i + 1}</span>
                    <Input value={c.title} onChange={(e) => patch(c.id, { title: e.target.value })} className="font-heading font-semibold" />
                    <Input type="number" min={2} max={600} step={0.5} disabled={!!flow.recording} value={c.durationSec} onChange={(e) => patch(c.id, { durationSec: Number(e.target.value) || 2 })} className="w-20" title={t("plan.duration")} />
                    {/* a recording's clips cover the whole video: removing or re-timing one would shift the rest */}
                    {!flow.recording && (
                      <Button variant="ghost" size="icon-sm" onClick={() => setClips((cs) => cs.filter((x) => x.id !== c.id))} title={t("plan.remove")}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1">
                      <Label>{c.mode === "auto" ? t("plan.mustExplain") : t("plan.yourScript")}</Label>
                      <Textarea rows={7} value={c.speech} onChange={(e) => patch(c.id, { speech: e.target.value })} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label>{t("plan.animationScript")}</Label>
                      <Textarea rows={7} value={c.idea} disabled={busy[c.id]} onChange={(e) => patch(c.id, { idea: e.target.value })} className="font-mono text-[11px]" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    {!flow.recording && <Segmented className="w-44" value={c.mode} onChange={(m) => patch(c.id, { mode: m })} options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))} />}
                    {!flow.recording && project.cameraEnabled && (
                      <label className="ml-auto flex items-center gap-2 text-xs">
                        {t("plan.camera")} <Switch checked={c.cameraOn} onCheckedChange={(v) => patch(c.id, { cameraOn: v })} />
                      </label>
                    )}
                  </div>
                  <BanControls
                    className="mt-2"
                    areas={c.banned}
                    onChange={(banned) => patch(c.id, { banned })}
                    aspect={project.aspect}
                    busy={busy[c.id]}
                    // the script was written for other boundaries or by the other agent
                    showRegenerate={!flow.recording && (c.banned.length > 0 || c.mode !== written?.mode || c.cameraOn !== written?.cameraOn)}
                    onRegenerate={() => void rewrite(c)}
                  />
                  {errors[c.id] && <p className="mt-1.5 text-xs text-destructive">{errors[c.id]}</p>}
                </div>
              );
            })}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {flow?.stage === "review" ? t("plan.discard") : flow?.stage === "planning" ? t("common.cancel") : t("common.close")}
          </Button>
          {flow?.stage === "review" && (
            <Button onClick={() => confirmPlan(clips)} disabled={clips.length === 0 || writing}>
              {t("plan.generate", { count: clips.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OpenProjectDialog() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const open = useStore((s) => s.openDialog);
  const current = useStore((s) => s.project)?.id;
  const jobs = useStore((s) => s.jobs);
  const { setOpenDialog, openProject, saveNow } = useStore.getState();
  const [list, setList] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status));

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLoading(true);
    api
      .projects()
      .then(setList)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [open]);

  const load = async (id: string) => {
    if (id === current) return setOpenDialog(false);
    if (running) return setError(t("open.jobsRunning"));
    await saveNow();
    try {
      await openProject(id);
      setOpenDialog(false);
    } catch (e) {
      setError(t("open.failed", { error: String(e) }));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpenDialog}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("open.title")}</DialogTitle>
          <DialogDescription>{t("open.desc")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex max-h-[50vh] flex-col gap-1.5 overflow-y-auto">
          {loading && <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t("common.loading")}</div>}
          {error && <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{error}</div>}
          {!loading && list.length === 0 && !error && <div className="py-6 text-center text-xs text-subtle">{t("open.none")}</div>}
          {list.map((p) => (
            <button
              key={p.id}
              onClick={() => void load(p.id)}
              className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-white/5 data-[current=true]:border-primary/50"
              data-current={p.id === current}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-heading text-sm font-semibold">{p.name}</div>
                <div className="text-[11px] text-subtle">
                  {t("open.meta", { clips: t("common.clips", { count: p.clipCount }), when: p.updated ? new Date(p.updated * 1000).toLocaleString(lang) : t("open.unknown") })}
                </div>
              </div>
              {p.id === current && <span className="text-[10px] font-semibold uppercase text-primary">{t("open.current")}</span>}
            </button>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => void api.openFolder("projects")}>
            {t("open.showFolder")}
          </Button>
          <Button variant="ghost" onClick={() => setOpenDialog(false)}>
            {t("common.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
