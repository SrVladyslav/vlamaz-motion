import { Check, ChevronDown, Loader2, RefreshCw, Save, SendHorizontal, Square, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MicButton, Recorder } from "@/components/ui/dictation";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT, type TKey } from "@/i18n";
import { blockSelection, SCRIPT_MODES, renderScriptText, spokenText, timeRange, type ScriptDoc, type ScriptMode } from "@/lib/scripts";
import { useScripts } from "@/lib/scriptStore";
import { useStore } from "@/lib/store";
import { useDictate } from "@/lib/useDictate";
import { cn } from "@/lib/utils";

const MODE_NAME: Record<ScriptMode, TKey> = { generator: "scripts.generator", formatter: "scripts.formatter" };
const MODE_HINT: Record<ScriptMode, TKey> = { generator: "scripts.generatorHint", formatter: "scripts.formatterHint" };

/** The script as blocks of sentences. A sentence or a block's time selects it for the next change. */
function ScriptView({ doc }: { doc: ScriptDoc }) {
  const t = useT();
  const selected = useScripts((s) => s.selected);
  const reveal = useScripts((s) => s.reveal);
  const dirty = useScripts((s) => s.dirty);
  const previous = useScripts((s) => s.previous);
  const busy = useScripts((s) => s.busy !== null);
  const { toggleSentence, toggleBlock, clearSelection, save, undo } = useScripts.getState();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (reveal) list.current?.querySelector(`[data-block="${reveal.blockId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [reveal]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <h2 className="min-w-0 truncate font-heading text-sm font-semibold">{doc.title}</h2>
        {dirty && <span title={t("scripts.unsaved")} aria-label={t("scripts.unsaved")} className="size-2 shrink-0 rounded-full bg-primary" />}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {selected.length > 0 && (
            <Button variant="outline" size="sm" onClick={clearSelection}>
              <X /> {t("scripts.deselect")}
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" title={t("scripts.undo")} aria-label={t("scripts.undo")} disabled={!previous || busy} onClick={undo}>
            <Undo2 />
          </Button>
          <Button variant="outline" size="sm" disabled={!dirty} onClick={() => void save()}>
            <Save /> {t("scripts.save")}
          </Button>
        </div>
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {doc.blocks.map((b) => {
            const state = blockSelection(b, selected);
            return (
              <section
                key={b.id}
                data-block={b.id}
                className={cn("rounded-xl border p-3 transition-colors", state === "all" ? "border-primary bg-primary/[0.08]" : state === "some" ? "border-dashed border-primary/60" : "border-border")}
              >
                <div className="flex items-baseline gap-2">
                  <button
                    type="button"
                    title={t("scripts.selectBlock")}
                    aria-pressed={state === "all"}
                    onClick={() => toggleBlock(b.id)}
                    className={cn("shrink-0 rounded-md border px-1.5 font-mono text-[11px] tabular-nums transition-colors hover:border-primary hover:text-primary", state === "all" ? "border-primary text-primary" : "border-input text-subtle")}
                  >
                    {timeRange(b)}
                  </button>
                  <span className="min-w-0 truncate font-heading text-xs font-semibold">{b.title}</span>
                </div>
                {b.direction && <p className="mt-1.5 text-[11px] italic leading-snug text-subtle">{b.direction}</p>}
                {b.sentences.length > 0 && (
                  <p className="mt-2 text-[13px] leading-relaxed">
                    {b.sentences.map((s) => (
                      <span key={s.id}>
                        <span
                          role="button"
                          tabIndex={0}
                          aria-pressed={selected.includes(s.id)}
                          onClick={() => toggleSentence(s.id)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" && e.key !== " ") return;
                            e.preventDefault();
                            toggleSentence(s.id);
                          }}
                          className={cn("cursor-pointer rounded box-decoration-clone px-0.5 transition-colors hover:text-primary", selected.includes(s.id) && "bg-primary/20 text-primary")}
                        >
                          {s.text}
                        </span>{" "}
                      </span>
                    ))}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

type ScriptAction = "use" | "copy" | "full";
const SCRIPT_ACTIONS: ScriptAction[] = ["use", "copy", "full"];
const ACTION_NAME: Record<ScriptAction, TKey> = { use: "scripts.use", copy: "scripts.copy", full: "scripts.copyFull" };
const ACTION_HINT: Record<ScriptAction, TKey> = { use: "scripts.useHint", copy: "scripts.copyHint", full: "scripts.copyFullHint" };
const ACTION_KEY = "vlamaz.scriptAction";

/** Split button: the menu picks what the button does, pressing the button does it. */
function ScriptActions({ disabled }: { disabled: boolean }) {
  const t = useT();
  const [action, setAction] = useState<ScriptAction>(() => SCRIPT_ACTIONS.find((a) => a === localStorage.getItem(ACTION_KEY)) ?? "use");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  const choose = (next: ScriptAction) => {
    localStorage.setItem(ACTION_KEY, next);
    setAction(next);
    setCopied(false);
  };

  const run = async () => {
    const { doc, useAsScript } = useScripts.getState();
    if (action === "use") return useAsScript();
    if (!doc) return;
    try {
      await navigator.clipboard.writeText(action === "full" ? renderScriptText(doc) : spokenText(doc));
      setCopied(true);
    } catch (e) {
      useStore.getState().setNotice(t("scripts.copyFailed", { error: String(e) }));
    }
  };

  return (
    <div className="flex shrink-0">
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => void run()} className="rounded-r-none">
        {copied ? (
          <>
            <Check /> {t("scripts.copied")}
          </>
        ) : (
          t(ACTION_NAME[action])
        )}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={disabled} title={t("scripts.chooseAction")} aria-label={t("scripts.chooseAction")} className="-ml-px rounded-l-none px-1.5">
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-w-72">
          {SCRIPT_ACTIONS.map((a) => (
            <DropdownMenuItem key={a} onSelect={() => choose(a)}>
              <Check className={cn(a !== action && "invisible")} />
              <span className="flex flex-col">
                <span className="font-medium">{t(ACTION_NAME[a])}</span>
                <span className="text-[11px] opacity-70">{t(ACTION_HINT[a])}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Composer() {
  const t = useT();
  const input = useScripts((s) => s.input);
  const mode = useScripts((s) => s.mode);
  const hasDoc = useScripts((s) => s.doc !== null);
  const canRegenerate = useScripts((s) => !!s.doc?.source);
  const hasSelection = useScripts((s) => s.selected.length > 0);
  const busy = useScripts((s) => s.busy !== null);
  const connector = useStore((s) => {
    const enabled = s.connectors.filter((c) => c.status === "enabled");
    return enabled.find((c) => c.id === s.project?.connectorId) ?? enabled[0];
  });
  const model = useStore((s) => {
    const list = connector ? (s.models[connector.id] ?? []) : [];
    return (list.find((m) => m.id === s.project?.model) ?? list[0])?.label;
  });
  const { setInput, setMode, send, regenerate, stop } = useScripts.getState();
  const box = useRef<HTMLTextAreaElement>(null);
  const d = useDictate(box, true);
  const canSend = !!input.trim() && !busy && !!connector;

  // nothing more is taken in while a request runs, spoken text included
  useEffect(() => {
    if (busy && d.recording) d.toggle();
  }, [busy, d]);

  const placeholder = !hasDoc ? (mode === "formatter" ? "scripts.phFormatter" : "scripts.phGenerator") : hasSelection ? "scripts.phSelected" : "scripts.phChange";

  return (
    <div className="mx-auto w-full max-w-2xl shrink-0 px-4 pb-3 pt-2">
      <div className="rounded-2xl border-2 border-input bg-panel focus-within:border-primary/70">
        <textarea
          ref={box}
          rows={3}
          autoFocus
          value={input}
          readOnly={busy}
          aria-busy={busy}
          placeholder={t(placeholder)}
          onChange={(e) => setInput(e.target.value)}
          onSelect={(e) => d.rememberCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && e.shiftKey) {
              e.preventDefault();
              if (!busy) setMode(SCRIPT_MODES[(SCRIPT_MODES.indexOf(mode) + 1) % SCRIPT_MODES.length]);
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) void send();
            }
          }}
          className="block max-h-48 w-full resize-none bg-transparent px-3.5 py-3 text-[13px] leading-relaxed text-foreground outline-none placeholder:text-subtle read-only:cursor-not-allowed read-only:opacity-50"
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          {hasDoc && <ScriptActions disabled={busy} />}
          {d.recording ? <Recorder d={d} /> : <span className="min-w-0 flex-1 truncate text-right text-[11px] text-subtle">{connector ? [connector.name, model].filter(Boolean).join(" · ") : t("left.noConnector")}</span>}
          {d.available && <MicButton d={d} disabled={busy} />}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" title={t("scripts.switchMode")} disabled={busy} className="disabled:opacity-45 flex h-7 shrink-0 items-center gap-1 rounded-lg border border-input px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=open]:border-primary">
                {t(MODE_NAME[mode])}
                <ChevronDown className="size-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              {SCRIPT_MODES.map((m) => (
                <DropdownMenuItem key={m} onSelect={() => setMode(m)} className={cn(m === mode && "bg-white/8")}>
                  <span className="flex flex-col">
                    <span className="font-medium">{t(MODE_NAME[m])}</span>
                    <span className="text-[11px] opacity-70">{t(MODE_HINT[m])}</span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {canRegenerate && (
            <Button variant="ghost" size="icon-sm" title={t("scripts.regenerate")} aria-label={t("scripts.regenerate")} disabled={busy || !connector} onClick={() => void regenerate()} className="hover:[&_svg]:animate-spin">
              <RefreshCw />
            </Button>
          )}
          {busy ? (
            <Button size="icon" title={t("scripts.stop")} aria-label={t("scripts.stop")} onClick={stop} className="rounded-full">
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button size="icon" title={t("scripts.send")} aria-label={t("scripts.send")} disabled={!canSend} onClick={() => void send()} className="rounded-full">
              <SendHorizontal />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Script mode: takes the video's place while the Scripts tab is selected. */
export function ScriptPanel() {
  const t = useT();
  const doc = useScripts((s) => s.doc);
  const busy = useScripts((s) => s.busy !== null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) useScripts.getState().clearSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-background", !doc && "justify-center")}>
      {doc ? <ScriptView doc={doc} /> : <h2 className="mb-2 text-center font-heading text-2xl font-semibold">{t("scripts.title")}</h2>}
      {busy && (
        <p role="status" className="flex shrink-0 items-center justify-center gap-2 py-1 text-xs text-primary">
          <Loader2 className="size-3.5 animate-spin" /> {t("scripts.working")}
        </p>
      )}
      <Composer />
    </section>
  );
}

function Confirm({ open, title, body, onClose, children }: { open: boolean; title: string; body: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-[13px] text-muted-foreground">{body}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {children}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the app: leaving the project asks about an unsaved script from any tab. */
export function ScriptDialogs() {
  const t = useT();
  const pending = useScripts((s) => s.pending !== null);
  const confirmUse = useScripts((s) => s.confirmUse);
  const title = useScripts((s) => s.doc?.title ?? "");
  const { resolvePending, useAsScript, cancelUse } = useScripts.getState();
  return (
    <>
      <Confirm open={pending} title={t("scripts.unsavedTitle")} body={t("scripts.unsavedBody", { name: title })} onClose={() => void resolvePending("cancel")}>
        <Button variant="destructive" onClick={() => void resolvePending("discard")}>
          {t("scripts.discard")}
        </Button>
        <Button onClick={() => void resolvePending("save")}>{t("scripts.save")}</Button>
      </Confirm>
      <Confirm open={confirmUse} title={t("scripts.replaceTitle")} body={t("scripts.replaceBody")} onClose={cancelUse}>
        <Button onClick={() => void useAsScript(true)}>{t("scripts.replace")}</Button>
      </Confirm>
    </>
  );
}
