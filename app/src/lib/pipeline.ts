//! The generation pipeline for one clip: connector -> extract -> lint/repair -> sandbox
//! validation -> (retry with the error, at most MAX_RETRIES times). Pure orchestration: the
//! connector call and the sandbox are injected, so it is unit-testable.

import { extractHtml, lintClip, repairClip } from "./clip";
import type { ColorChange } from "./palette";
import { retryUserPrompt } from "./prompts";
import type { JobEnvelope } from "./types";

export const MAX_RETRIES = 2;

export type FailureKind =
  | "rate_limited"
  | "auth"
  | "invalid_request"
  | "cancelled"
  | "internal"
  | "content";

export class PipelineError extends Error {
  constructor(
    message: string,
    public kind: FailureKind,
    public retryAfterSec?: number | null,
    /** Raw material for the job log: the last reply that failed validation. */
    public detail?: string,
  ) {
    super(message);
  }
}

/**
 * The model's reply text from a job's terminal envelope (what the backend returns when the job
 * ends). Throws the matching PipelineError for an `error` event, or when there is no terminal
 * envelope at all.
 */
export function replyFromTerminal(env: JobEnvelope | null): string {
  if (env && env.kind === "event") {
    const ev = env.event;
    if (ev.type === "result") return ev.text;
    if (ev.type === "error") throw new PipelineError(ev.message, ev.kind, ev.retry_after_sec);
  }
  throw new PipelineError("The connector finished without a result.", "internal");
}

export interface ConnectorCall {
  system: string;
  prompt: string;
}

export interface ValidationOutcome {
  errors: string[];
  /** Problems worth another attempt that do not make the clip unusable (content on a banned area). */
  warnings?: string[];
  info?: { duration: number; props: Record<string, unknown>; camera: unknown };
}

export interface PipelineDeps {
  /** Calls the connector and resolves with the model's full reply text. Throws PipelineError. */
  call(req: ConnectorCall, attempt: number): Promise<string>;
  validate(html: string): Promise<ValidationOutcome>;
  /** Moves hand-typed colors onto the style's palette. `problem` is worth another attempt. */
  recolor?(html: string): { html: string; changes: ColorChange[]; problem: string | null };
  onStatus(
    status: "running" | "validating" | "retrying",
    message: string,
    attempt: number,
  ): void;
}

export interface PipelineResult {
  html: string;
  props: Record<string, unknown>;
  duration: number;
  attempts: number;
  repairs: string[];
  /** What was still wrong with the accepted clip after the last retry. */
  warnings: string[];
  /** Colors that were moved onto the style's palette. */
  colors: ColorChange[];
}

export async function runClipPipeline(
  first: ConnectorCall,
  deps: PipelineDeps,
): Promise<PipelineResult> {
  let req = first;
  let lastHtml = "";
  let lastProblems: string[] = [];
  /** The last clip that works but has warnings: used when no later attempt does better. */
  let usable: PipelineResult | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    deps.onStatus(
      attempt === 0 ? "running" : "retrying",
      attempt === 0 ? "generating" : `retry ${attempt} of ${MAX_RETRIES}`,
      attempt,
    );
    const reply = await deps.call(req, attempt);

    const extracted = extractHtml(reply);
    let problems: string[] = [];
    let html = extracted ?? "";
    const repairs: string[] = [];
    if (!extracted) {
      problems = [
        "The reply did not contain an HTML document in a ```html code block.",
      ];
    } else {
      const r = repairClip(extracted);
      html = r.html;
      repairs.push(...r.fixed);
      problems = lintClip(html);
    }

    if (problems.length === 0) {
      // after the lint, which looks for colors the model must not use at all
      const tint = deps.recolor?.(html) ?? { html, changes: [], problem: null };
      html = tint.html;
      deps.onStatus("validating", "checking the clip in the sandbox", attempt);
      const v = await deps.validate(html);
      if (v.errors.length === 0 && v.info) {
        const result: PipelineResult = {
          html,
          props: v.info.props,
          duration: v.info.duration,
          attempts: attempt + 1,
          repairs,
          warnings: v.warnings ?? [],
          colors: tint.changes,
        };
        const again = tint.problem ? [...result.warnings, tint.problem] : result.warnings;
        if (again.length === 0) return result;
        usable = result;
        problems = again;
      } else {
        problems = v.errors;
      }
    }

    lastHtml = html || reply;
    lastProblems = problems;
    if (attempt < MAX_RETRIES) {
      req = {
        system: first.system,
        prompt: retryUserPrompt(lastHtml || reply, problems),
      };
    }
  }
  if (usable) return { ...usable, attempts: MAX_RETRIES + 1 };
  throw new PipelineError(
    `Still invalid after ${MAX_RETRIES} retries: ${lastProblems.join(" ")}`,
    "content",
    null,
    lastHtml,
  );
}
