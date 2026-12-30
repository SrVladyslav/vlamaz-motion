# Architecture

How Vlamaz Motion works under the hood.

## 1. What it does

You record yourself explaining something. You paste the script into the app, and an LLM produces one HTML animation per idea (a **Clip**). You arrange the **Clips** on a **Timeline**, tune them, and export an mp4 to finish in DaVinci Resolve.

## 2. Principles

1. **Security first.** Everything an LLM writes is untrusted code. See section 13.
2. **Deterministic.** A clip is a pure function of time, so preview, scrubbing and export always agree.
3. **Pluggable LLMs.** The app knows a *contract*, never a specific model or vendor.
4. **Brand by construction.** Style comes from a **Style template** through the Motion SDK, not from the prompt.
5. **Content is data.** Everything editable in a clip lives in `props`, separate from its code.

## 3. Repository layout

```
/
├── app/                 Tauri (Rust) backend + React/Vite/shadcn frontend (src/i18n: translations, public/: logo), CI and git configuration
├── motion-sdk/          In-house animation + Visual library used by clips (shared by app and renderer)
├── connector-sdk/       Rust crate for connector authors: one trait, the SDK provides main() and protocol
├── llm-connectors/      Plug-in folder. Ignored by git except echo-connector/
├── style-templates/     default_style.json, the Style template that ships with the app
├── docs/                This file and the screenshots
└── projects/            Dev-time projects (ignored by git)
```

In an installed build, `llm-connectors/` and `projects/` live in the user's data directory (the projects folder is named `vlamaz-os-motion-projects`). The `llm-connectors/` name is the same everywhere, so a connector pasted into it works like a mod.

## 4. Runtime overview

```
┌────────────────────────── Tauri app ───────────────────────────┐
│  React UI (system webview)                                     │
│   Player/preview iframes · Timeline · Props panel · Process    │
│        │  Tauri commands (validated, least privilege)          │
│  Rust backend                                                  │
│   Project store · Concurrency limit (max 3) · Connector manager│
│   Validator · Export pipeline · Settings/secrets               │
└───────┬───────────────────┬───────────────────┬────────────────┘
        │ JSON lines/stdio  │ DevTools protocol │ pipe
  ┌─────▼──────┐      ┌─────▼──────┐      ┌─────▼──────┐
  │ Connector  │      │ Bundled    │      │ ffmpeg     │
  │ executable │      │ Chromium   │      │ (sidecar)  │
  └────────────┘      └────────────┘      └────────────┘
```

## 5. The Clip contract

A clip is one self-contained HTML file. The app loads it into an isolated page with the Motion SDK, the active Style template and the clip's props injected. The clip registers itself:

```js
Motion.scene({
  duration: 8,                       // seconds when authored; the real duration is project data
  camera: [{ t: 0, x, y, w, h }],    // Camera slot keyframes (omitted when camera is off)
  props: { title: "...", series: [...], colors: {...} },
  render(ctx, t, p) { /* draw the state at time t; p is progress 0..1 */ }
});
```

Rules:
- **Pure function of time.** The SDK exposes `seek(t)`. No wall clocks, no free-running timers, no CSS animations that run on their own.
- **Normalized time.** Animations are authored against progress `p`. Changing a clip's duration stretches the whole animation with no LLM call.
- **Content in `props`.** All text, numbers, data, sizes and colors are in `props`. The Props panel edits them live. Changes that need new structure go through a **Revision**.
- **One aspect per project.** A clip is generated for the project's **Aspect preset**. Switching it later offers "Adapt all clips", which is one **Batch** of revisions.

## 6. Motion SDK

In-house code, no chart libraries. It provides:
- the timeline engine, easing and the "draw this path" effect;
- Style template values as CSS variables, and a scaling unit so layouts hold across aspects;
- **Visuals**: title/text, bullet list (animated by item), table, bar chart/histogram, line chart, scatter, matrix/heatmap, neural-network diagram, token/attention sequence, **Blocks** with **Links** for mind maps, the window family (code with syntax highlighting, diff, terminal, browser) drawn in one shared macOS-style window, and widgets (stat, callout, timeline, flow, pie). Figures with no visual are composed by the LLM with the `Motion.draw` kit, which reads the style template;
- equation typesetting through vendored **KaTeX** (the one third-party library, bundled offline);
- bundled fonts (Rubik, Poppins and a mono) because clips have no network.

The SDK also generates a plain-text reference of its API. The app includes it in every prompt.

### 6.1 Components

Every `Motion.visual.*` call is wrapped by the SDK (`motion-sdk/src/components.ts`): the visual gets an id (its `name` option, or `type-n`), a `data-mo-c` attribute, and is listed by `window.__motion.components()`. The host can send these messages to the clip iframe: `focus` (dim every other component), `pick` (which component is at x,y), `components` (list), `nudge` (change dx, dy, scale, margin live). The clip answers with `components`, `picked`, `nudged` and a `focus` rectangle inside each `frame` message.

Moves, size multipliers and edge margins are stored in the clip's props under the reserved key `_layout` (`{ [componentId]: { dx, dy, scale?, margin? } }`) and re-applied on every build, so the preview and the export render the same thing. They use the CSS `translate` and `scale` properties, which do not conflict with the `transform` the visuals animate. Blocks report their final box to `link` visuals, so arrows follow. The edge margin moves a component inward and shrinks it if it is still too big. Props whose key starts with `_` are hidden from the properties editor and clips never write them.

**Groups.** The user can select several components (Ctrl+click) and group them. Groups are stored in the clip's props under `_groups` (`{ [groupId]: { name, members } }`, ids `g-<n>`), and the group's own offset, size multiplier and edge margin go in `_layout[groupId]`. After `setup`, the SDK builds each group (`finalizeComponents`): unknown members, links, members already in an earlier group, ids that clash with a visual and groups with fewer than two members are ignored. A group is listed as a component of type `group` (with `members`), and its members report `group`. Composition: each member is first placed by its own settings, then the group scales the union box of its members around its centre, adds its offset and applies its margin with the same rules as a single component, and the result is composed into each member's `translate` and `scale`. `nudge` accepts a group id. `focus` takes `ids` (a group lights all its members) and every `frame` and `nudged` message carries `focuses`, one box per selected id. Moving a multi-selection is one `nudge` per item. A revision keeps `_groups` even if the model drops it, and the prompt names the group and its members.

**Deleted components.** Deleting a component does not rewrite the clip. Its id is added to the `_hidden` prop, and the SDK marks it (with its parts and the links attached to it) `data-mo-removed`: invisible, so nothing else moves, and left out of the component list. "Restore deleted" removes the prop.

**Custom-drawn figures.** Elements the clip draws itself are components too. After `setup`, `finalizeComponents` calls `detectCustom()`, which registers every direct child of the clip root that is not the camera slot, not already a component (`data-mo-c`), not a scaffold around a registered visual and not a backdrop covering about 90% of the canvas. `Motion.component(el, { name?, parts? })` registers one at once and lets the model name it (else `data-name`, `aria-label`, `id`, or `custom-n`); `parts: false` keeps it whole. A figure with 2 to 60 drawable children (`splitFigures`) is a component of type `custom` with `members`, and each child is a component of type `part` (id `<figure>.part-N`) with `group` set to the figure, so the host reuses the group tree and `topLevel`/`clashing`. Part offsets in `_layout` are in the figure's own units and sit inside the figure's CSS `translate`/`scale`, so they compose by nesting; the SDK reports `parentScale` and the host divides drag deltas by it. Parts have no edge margin and cannot join a user group. A click on a part in the video selects the figure.

To keep animations and sizes intact: `reapplyLayout()` runs after every `render` and build and rewrites only the CSS properties whose value changed (so a clip that overwrites `style.cssText` does not lose the user's layout, and the output stays deterministic); a custom `transform-origin` is compensated so the size multiplier always works around the centre; boxes that were empty at setup are measured again; the figure around a focused part gets the `mo-anc` class so it is not dimmed. Clips must never set the CSS `translate` or `scale` properties themselves (documented in `motion-sdk/REFERENCE.md`).

## 7. Style templates

Shipped templates live in `style-templates/` and are read only; templates saved from Settings > Style Guide go to the app data folder (`.vlamaz-dev/style-templates` in development). `global.palette` may hold any number of colors, each a CSS variable (`myRed` is `--my-red`); `global.secondary` names the secondary ones, `global.paletteNotes` says what each is for, and `componentColors` gives visuals their own lists. After generation, `app/src/lib/palette.ts` moves colors the model typed by hand onto the palette.

One JSON file per template in `style-templates/`: global values, the **Camera settings** (`camera`: one section per format, `16_9`, `square` and `9_16`, each with `radius`, `borderColor`, `borderWidth`, a default `width` and `height` and their `proportion`; an older flat `camera` section applies to every format; left out = the global `xl` radius, the accent color, the normal stroke and a default size), plus a section per **Visual**.

```json
{
  "id": "default_style",
  "name": "Default",
  "global": {
    "palette": {
      "background": "#09090B",
      "surface": "#18181B",
      "text": "#FAFAFA",
      "muted": "#A1A1AA",
      "accent": "#3B82F6",
      "accentText": "#FAFAFA"
    },
    "radius": {
      "sm": 6,
      "md": 8,
      "lg": 10,
      "xl": 14,
      "pill": 9999
    },
    "font": {
      "heading": "Poppins",
      "body": "Poppins"
    }
  },
  "camera": {
    "16_9": {
      "radius": 16,
      "borderColor": "#27272A",
      "borderWidth": 2,
      "width": 360,
      "height": 360,
      "proportion": "1:1"
    }
  },
  "visuals": {
    "bar": {
      "barRadius": 4
    },
    "table": {
      "radius": 14,
      "headerFill": "rgba(250,250,250,0.06)"
    }
  }
}
```

The values above are those of the default template. In v1 you select a template in the app and edit its JSON on disk.

## 8. Connectors

A **Connector** is a standalone executable in its own folder under `llm-connectors/`. Authors write Rust against `connector-sdk`, or any language that speaks the protocol.

**Manifest** (`connector.json`): `contract`, `id`, `name`, `version`, `author`, `description`, `entry`, `env` (names of variables it needs), and optional `homepage` and `license`.

**Protocol**: one process per job, JSON lines on stdin/stdout. stderr is for logs.

| Direction | Message |
|---|---|
| app → connector | `describe` · `generate {id, model, system, prompt, options}` · `cancel {id}` |
| connector → app | `describe {models}` · `progress {stage, message, fraction?}` · `delta {text}` · `usage {inputTokens, outputTokens}` · `result {text}` · `error {kind, message, retryAfterSec?}` |

`error.kind` is one of `rate_limited`, `auth`, `invalid_request`, `cancelled`, `internal`. The contract is text in, text out: **no tool or function calling**. A connector wrapping an agentic CLI must disable all of its tools.

**Discovery and trust**: the app scans `llm-connectors/` and reads manifests. A connector is *disabled* until you enable it. A new connector, or one where any file in its folder changed (the hash covers the manifest and every file, not only the executable; symbolic links are refused), shows an "ATTENTION" banner with name, author, version, path, declared env names and hash, plus a notice that enabling it is at your own risk. Enable stays locked until you tick the acknowledgment. The app passes a connector only the env variables it declared.

**Settings**: add or delete env variables in the settings panel. Dev builds write the root `.env`. Installed builds store values in the OS credential store and keep only names in a config file. Stored values are never displayed again.

**Model choice**: each connector reports its models in `describe`, and the UI shows a dropdown.

## 9. Generation pipeline

```
idea or own script ─▶ script agent (1 call) ─▶ review & edit ─▶ one Generation job per Clip
                                                                      │
        placeholder on Timeline ◀── queue (max 3 running) ◀───────────┘
                                          │
                              connector ─▶ text ─▶ extract HTML
                                          │
                    local checks (+ auto-repair of trivial issues, no LLM)
                                          │
                       sandbox load + test frames ── fail ─▶ retry with the error (max 2)
                                          │                         │ still failing
                                       new Version                  ▼
                                          │                   Clip marked Failed
                          replaces the placeholder on the Timeline
```

- **Prompt assembly** is the app's job: contract rules, SDK reference, Style template, Aspect preset, duration, and, for a **Revision**, the clip's current HTML. The LLM decides what to draw and how to lay it out. Every **Clip** is built from its reviewed **Animation script**; in **Manual prompt** the user's own words go with it, so code and data are taken verbatim. **Banned areas** are added to the prompt.
- **Job queue**: job state (status, progress, log) lives in the frontend store and is not persisted. The Rust backend enforces the concurrency limit with a semaphore, at most 3 jobs running (configurable, max 8).
- **Saving credits**: at most 2 retries per clip. Trivial problems are repaired locally with no LLM call. Revisions send one clip only. A `rate_limited` error pauses the queue with a banner and resumes after `retryAfterSec` when given. An optional daily job budget pauses the queue when reached.

### 9.1 Script agents, banned areas and component edits

Both prompt modes go through a script agent first (`app/src/lib/prompts.ts`), and the user reviews and edits the result in the plan dialog:

- **Auto**: the **director** (`DIRECTOR_SYSTEM`) turns an idea into one or more clips, each with an ordered script (`at`, `visual`, `content`, `note`). The total length asked for goes in the user message, and the app scales the durations to add up to it.
- **Manual**: `MANUAL_SYSTEM` turns the user's own script into clips without changing its content. Each clip keeps its verbatim excerpt, and the script is written in seconds.

Then each clip is generated with its script as the prompt. The same job, retry and rate-limit handling as any other call applies.

**Banned areas** (`app/src/lib/banned.ts`) are stored per clip as fractions of the canvas. They are told to the script agent and the clip generator, and the sandbox checks the components and camera keyframes against them. An overlap is retried like an error, but after the last retry the clip is accepted and the user is told.

A revision can target one component: the revise prompt then carries a `COMPONENT TO CHANGE` block (name, type, text, box, offsets) and the system prompt tells the model to change only that component and keep everything else.

## 10. Projects on disk

```
projects/<name>/
├── project.json        aspect, frame rate, style, camera setting, library list, clip order, durations, modes, camera takes
├── clips/<id>/         current clip html + props
├── history/<n>-<timestamp>/   one folder per Batch, holding the Versions it created
├── assets/library/     the Library: camera/, effect/ and video/ (files copied in on upload)
├── cache/              derived files (motor results, the rendered effects track)
├── renders/            exported mp4 files
```

Sound effects and music shared by all projects are outside the project folders, in `assets/library/effects/` and `assets/library/music/` (installed builds: under `Documents/vlamaz-os-motion-assets/`): the sound files and an index each, `effects.json` and `music.json`. The folder is git-ignored. The **Semantic events** are in `effects/events.json`, which exists only once the user changes the built-in list. On start, the old `effects/` folder is emptied into these two.

### Sound effects

| Step | Who | Where |
|---|---|---|
| Measure when each component appears and leaves | code: the sandbox plays through the clip (`cues` message) | `motion-sdk/src/runtime.ts`, `app/src/lib/sandbox.ts` |
| Measure what repeats item by item | code, in the same sandbox pass | `motion-sdk/src/series.ts` |
| Choose sounds from the script and the code | the sound director, one call per clip | `app/src/lib/sound/soundDirector.ts` |
| Choose the sound and whether it plays | code | `app/src/lib/sfx.ts` |

A clip keeps `sfx.direction` (the director's checked reply, per version and script), `sfx.agent` (component events from older projects), `sfx.times` (measured, again after a change) and `sfx.user` (switch and picks) in `project.json`. They are not clip props, so revisions cannot drop them and the clip is not reloaded. The preview plays each cue the playhead crosses; the export mixes the cues into the sound track, with or without the camera.

While **sound design** is on (`project.soundDesign`), the paragraph above no longer describes playback. `lib/sound/events.ts` resolves every **Scene event** to timeline seconds, `planner.ts` turns them into **Sound cues** with the style template's **Sound profile**, and `render.ts` mixes them in a Web Worker into one 48 kHz stereo track. The preview plays that track from the playhead and the export receives the same samples as one ffmpeg input. Only the design (volumes, switches, edits, hand-added cues, voice markers) is saved; the cues are computed again from it.

**Undo**: Back and Ctrl+Z step through project edits and clip **Versions** in one session stack. Ctrl+Shift+Z steps forward. **Version** history stays on disk, so any version can be restored after reopening.

## 11. Editor UI

DaVinci Resolve layout. Components are shadcn, with hairline borders and a dense layout.

This is the editor. With no project open, the Welcome screen (11.1) is shown instead.

```
┌──────────────┬──────────────────────────┬──────────────────┐
│ Left         │ Player                   │ Right            │
│ Generate:    │  (iframe preview,        │ Selected clip:   │
│ script input │   transport controls)    │ props, duration, │
│ prompt mode  │                          │ camera switch,   │
│ plan mode    │                          │ Revision input   │
│ style, camera│                          │ + versions       │
├──────────────┴──────────────────────────┴──────────────────┤
│ Timeline:  [clip][+][clip][+][clip][+]    durations, edit,  │
│ stretch handles, camera lane, status badges                 │
├─────────────────────────────────────────────────────────────┤
│ Tabs: Timeline · Process · Settings          [Export]        │
└─────────────────────────────────────────────────────────────┘
```

- `+` between clips and at the end opens a popup: prompt, **Prompt mode**, duration (fixed, or **Auto duration**), camera switch.
- Writing a script opens the review popup. Each clip card has its camera switch, its banned areas and a button that rewrites its script in place.
- Camera controls appear only while the **Project** camera is on. The camera video is placed over the preview using the slot rectangle the clip reports.
- **My elements** (11.4): the button under the left panel slides the **Library** up over the generate panel.
- **Process tab**: every job and export with status (queued, running, validating, retrying, done, failed, cancelled), elapsed time, connector, progress line, redacted live log, and cancel/retry.

### 11.4 Library and camera videos

**Library** (`project.library`, one `LibraryItem` per file: `kind` camera, effect or video, a project-relative `file` under `assets/library/<kind>/`, `durationSec`, and for effects `usage` and `effect` text). Files are copied in by the backend (`project_import_library`: extension and container are checked, the name is made safe and unique, effects must be audio), from the Upload button (file dialog) or by dropping files from the file manager onto the open panel (Tauri's window-level drop event, filtered to the panel's rectangle). Removing an item deletes its file and its camera takes, and clears the undo history because older snapshots would name a file that is gone. An effect can instead be **shared by all projects** (`lib/effects.ts`, commands `effects_*`): it is then listed in `assets/library/effects/effects.json` (music: `assets/library/music/music.json`), not in `project.library`, its `file` is a bare name in that folder, and it is outside undo. An index that cannot be parsed is never rewritten. Switching an effect's scope copies it to the other side, saves the list there, deletes the source last and clears the undo history. Items of older projects have `durationSec: 0` and are measured with a hidden media element when the project opens.

Dragging a card from the Cameras tab is pointer based, not HTML5 drag and drop: with the window-level file drop on, WebView2 does not deliver HTML5 drag events inside the page. The ghost is a portal and the drop target is any element with `data-cam-clip`, found with `elementFromPoint`.

**Camera take** (`clip.cameraTake`: `itemId`, `inSec`/`outSec` for the **Trim**, `zoom`/`cx`/`cy` for the **Crop**). `lib/camera.ts` turns the clips into **runs**: a take starts at its clip and plays for its trimmed length, cut at the next clip that has a take and at the end of the timeline. Nothing is stored for the clips a run passes through, so moving, deleting or stretching clips needs no bookkeeping. `clipCameras` says what each clip shows (source start, length), `takesInTheWay` finds the later takes a new video would cut off (the "replace them?" question), and `exportCamera` builds the export arguments. More videos may follow a take back to back (`clip.cameraThen`, the **Camera chain**): each run starts where the previous one ends, so a clip can show several (`clipCameraParts`, each with its `offset` into the clip) and the export sends a list per clip. `cameraVoids` finds where a chain ends inside a clip: the timeline shows a button there with *Fade out* (`clip.cameraFade`, sent to the SDK as `cameraFade`), *Sync clip* (sets that clip's length to the chain's end) and *Add new clip* (opens the popup on a new tab).

**Crop maths.** The video covers the slot (`max(fw/vw, fh/vh)`), is enlarged by `zoom` and placed so (`cx`, `cy`), in the video's own 0..1 coordinates, sits at the slot's centre as far as the edges allow, so no strip is ever empty. `cropBox` (TypeScript, used by the preview and the popup) and `CAM_HELPER` (JavaScript injected into the export page) are two copies of the same arithmetic; a Rust test pins the expressions.

**Popup** (`CameraDialog`): step 1 picks a Cameras item (or uploads one), step 2 shows the video in the slot's shape (drag to move, slider or wheel to zoom) over a length line with a handle for each end of the **Trim**. The slot's shape is taken from the clip's own `camera` component when it has been generated, else 4:3. A drop on a clip that already shows a video asks first and then jumps to step 2. The popup has one tab per video of the chain ("Clip 1", "Clip 2"…) and a `+` that adds the next one; accepting saves the whole chain. Accepting with a video that runs into later takes asks whether to replace them; "no" keeps them and the video stops there. Setting a take switches the clip's camera on. The old project-wide `cameraVideo` is migrated on load into a library item and a take on the first clip (which then runs through every clip, as before).

### 11.1 Welcome screen

The app starts on a project-manager style **Welcome screen** (`app/src/components/Welcome.tsx`), in the same full-size window as the editor, and never opens a project on its own. It shows the logo (20% of the window height, centered), "Welcome to Vlamaz Motion" in Poppins, and two buttons:

- **Start new project** opens a popup asking for a name (`NewProjectDialog` in `ProjectDialogs.tsx`, shared with the top bar), then creates the project and opens the editor.
- **Load project** opens the existing `OpenProjectDialog` (`Dialogs.tsx`), which lists the projects on disk. It is the same dialog as the editor's **Open** button.

Below the buttons, **Recent projects** lists the six most recently saved projects (`projects_list` already returns them newest first), with clip count and a localized "x minutes ago".

The editor's top bar shows the logo as a button that returns to the Welcome screen (`closeProject()` in the store). It saves first and refuses while jobs are running, because running jobs read the open project and cannot outlive it. The keyboard shortcuts (undo, play, save) are inactive on the Welcome screen.

### 11.2 Branding assets

`app/app-icon.png` is the source of the logo: a transparent PNG with the stray pixels removed. `pnpm --filter app tauri icon app-icon.png` regenerates every platform icon in `app/src-tauri/icons/` (delete the `android/` and `ios/` folders it also emits). `app/public/logo.png` (512 px) is what the UI and the favicon use.

### 11.3 Languages

The UI is available in English, Spanish, Russian and Ukrainian. There is no i18n dependency; the code is in `app/src/i18n/`:

- `en.ts` holds every string and is the source of truth. `es.ts`, `ru.ts` and `uk.ts` are typed `Dict` (`types.ts`), so a missing key is a TypeScript error. Keys are flat and dotted (`welcome.title`, `settings.save`).
- `t(key, params)` replaces `{name}` placeholders. **Plurals** use `Intl.PluralRules`: pass `{ count }` and define `key_one`, `key_few`, `key_many` and `key_other` (Russian and Ukrainian need all four; `_other` is always required).
- `useT()` is the hook for components and re-renders on change. `translate()` is the same function for non-React code (store notices and job titles are translated when they are created). `formatRelative()` uses `Intl.RelativeTimeFormat`.
- **Choice**: the first launch uses the system language (`navigator.language`), or English if it is not supported. The Welcome screen shows a row of rounded flag buttons (`LanguagePicker.tsx`, inline SVG flags: US, Spain, Russia, Ukraine) until the user picks one. The pick is stored in `localStorage` (`vlamaz.lang`) and can be changed in Settings.
- **Not translated**: prompts sent to the LLM (`prompts.ts`), the pipeline's log text, error text from the Rust backend, and names the user types.
- **Fonts**: Poppins has no Cyrillic glyphs, so `--font-sans` falls back to Rubik, whose Cyrillic subsets are imported in `index.css`.
- `app/test/i18n.test.ts` checks that every locale has the same keys and placeholders as English, plus the plural and language-detection rules.

To add a language, add `xx.ts`, register it in `LANGS` and `DICTS` in `i18n/index.ts`, and add a flag in `LanguagePicker.tsx`.

## Camera movement

- **Camera path** (`lib/cameraPlan.ts`): before generating, a clip gets a start and end slot rectangle, stored as `clip.cameraPlan`. The prompt requires those `camera` keyframes and the sandbox checks them (a warning, retried; a clip that will not follow drops the path).
- **Direction** (`lib/director.ts` decides, `motion-sdk/src/shot.ts` draws): the host sends each clip a `cameraDirection` (beats, a spot variant for clips without a path, or "static"). The SDK applies it after the user's layout and before the glide, so preview, export and the slot edges agree. Zoom is applied to the video by the host (`cameraZoom(t)`).
- **Adapt camera** (`lib/cameraAgent.ts`, `lib/cameraRules.ts`): sentences come from the motor (or from loudness alone, `camera_loudness`), the connector names what each one is, and a fixed table turns that into beats, stored as `clip.cameraShots`.
- **Face framing**: the motor's smoothed face path is kept on the library item; `faceAt` (TypeScript) and `centre_at` (Rust) read it.
- **Motor** (`src-tauri/src/motor.rs`, ADR 0008): off until enabled; results are cached in the project's `cache/`.

## 12. Export

Preview runs in the system webview. Export uses a bundled headless Chromium so output is identical everywhere:

1. For each frame at the project's 30 or 60 fps, the exporter calls `seek(t)` in the isolated page and captures the frame at the **Aspect preset** size (1920×1080, 1080×1080 or 1080×1920; 4K for horizontal).
2. Frames are piped to ffmpeg, which encodes H.264 mp4.
3. **Animation with camera** (available only when a **Camera video** is placed on a clip): for each clip the UI sends the video it shows, already cut to that clip (`src_start`, `length`) with its **Crop**. The video is decoded from `src_start`, each frame is drawn inside the slot (`.mo-camera`, which the SDK has placed and styled: corner radius, border, the user's move and size), and past the end of the last video the slot stays an empty frame, like in the preview (a clip's fade-out, if any, is done by the SDK). A clip may show several videos one after the other: the UI sends them as a list with their start inside the clip and the backend switches decoders at that frame. The sound is mixed separately: the UI sends one stretch per run, ffmpeg places each with `adelay` and sums them with `amix` (`normalize=0`, the stretches never overlap), and a video without a sound track is skipped. Clips with the camera switch off show no video, and the sound continues.
4. **Animation only**: the same pipeline without the camera layer. The output is opaque.

"Export" renders the whole timeline into `renders/`. "Export this clip" renders one clip. Transitions between clips are plain cuts, except for the **Camera transition** of the slot (below).

**Camera transition.** `clip.cameraGlide` (seconds) on the second clip of a cut asks for the slot to glide in from where the first clip leaves it. Each loaded clip tells the host where its slot is at its start and end (the SDK's `edges` message: the placed box with the user's move and size, and the resolved look). The host stores that as `clip.cameraEdges`, stamped with the version id it was measured on, so a new version of the clip makes it stale and it is ignored (the preview loads the previous clip to measure it again; the export measures it with a hidden clip before it starts, `measureEdges` in `lib/sandbox.ts`). `cameraGlides` (`lib/camera.ts`) turns that into `{ from, dur }` per clip, sent to the SDK like `cameraFade` (the `cameraGlide` config field and message). In the SDK (`glide.ts`, `runtime.ts`) the slot element is drawn between `from` and its own place with the same easing as the keyframes for the first `dur` seconds, so the video drawn over it (preview) or into it (export, `CAM_HELPER`) follows without a separate path, and `cameraAt(t)` stays a pure function of time. Exporting one clip alone starts with a plain cut. "Adapt the animation" is an ordinary **Revision** whose request comes from `glideRevisionRequest` (`lib/prompts.ts`).

## 13. Security

Security is the first requirement. In short:

- **Clips** run in an isolated Chromium page with a strict CSP, network blocked, no file or Tauri API access, Chromium's sandbox on, and a per-frame timeout.
- **Connectors** are text in, text out. Their output is untrusted: size-capped and schema-checked, and HTML only ever runs inside the clip sandbox. They get a minimal environment, a timeout and a cancel button. A connector is still a native program with the user's permissions, so the trust banner is the main control.
- **Tauri**: minimal capabilities, strict UI CSP, no general shell access (fixed sidecars only), and all paths confined to the project and app-data folders.
- **Opened projects are untrusted**: ffmpeg is invoked with an argument array (never a shell) and restricted to local files.
- **Supply chain**: lockfiles, `cargo audit` and `pnpm audit` in CI, checksum-verified downloads of ffmpeg and Chromium, signed updater.
- **Secrets** are never logged and are redacted from logs.
- **Limits on untrusted input**: connector output is read line by line with a hard cap (a connector that never sends a newline cannot exhaust memory); export requests are bounded in clip count, length and size; a camera video must be a real mp4/mov/mkv/webm container and ffmpeg is restricted to those formats, so a playlist renamed `.mp4` cannot make it read other files.

## 14. Packaging, CI and tests

- **Platforms**: Windows (MSI) and Linux (AppImage and deb) first. macOS later. The code stays portable.
- **One command**: `pnpm build:app` (or `bash scripts/build_app.sh`) installs from the lockfiles, runs every test, audits dependencies, builds the installer and writes `dist-app/vlamaz-motion-<version>-<os>-<arch>.zip` with the installer, `INSTALL.md`, `THIRD-PARTY-NOTICES.txt`, `LICENSE` and `SHA256SUMS`. `dist-app/`, `.cache/`, `target/` and the generated `app/src-tauri/resources/` are git-ignored, and the script fails if they are not.
- **Self-contained installer**: ffmpeg and a headless Chromium are inside it, so the app downloads nothing at runtime. Both are pinned in `tools/tools.lock.json` (HTTPS URL plus SHA-256). `scripts/lib/fetch_tools.py` checks the hash before extracting, rejects path traversal, absolute paths and links, keeps only the allowlisted files, and never executes anything it downloaded. The SHA-256 of each shipped executable goes into `tools-manifest.json`, and the app checks it before every export session. Release builds use only the bundled tools: the `VLAMAZ_FFMPEG` / `VLAMAZ_CHROMIUM` overrides and the system-browser fallbacks exist in development builds only.
- **What a build may contain**: the app, style templates, the tools above and `llm-connectors/echo-connector`, which the app copies to the user's connectors folder once on first start (it stays disabled until acknowledged). A hard-coded allowlist enforces this. The script audits the staged files, the final package and the zip, and fails on `.env*`, `settings.json`, keys and certificates, projects, source maps, symlinks, secret-looking strings, or any other connector.
- **Updating a tool**: change the version, URL and hash in `tools/tools.lock.json` in a reviewed commit. Chrome for Testing publishes no checksum, so its hash is the one computed when the version was first reviewed.
- **Dependency audits on every build**: `cargo audit` (RustSec), `cargo deny check bans licenses sources` (policy in `deny.toml`: permissive licences only, crates.io only, no git dependencies) and `pnpm audit --audit-level high` over **all** npm dependencies (the SDK bundles dev dependencies such as KaTeX into every clip). Known vulnerabilities and policy violations fail the build; an audit tool that cannot run only warns (an error with `--strict`). The audit tools are installed once, pinned, with `cargo install --locked`.
- **CI** (`.github/workflows/ci.yml`, GitHub Actions): on every push to `main` and every pull request it runs, on Windows and Ubuntu, the SDK and app tests, the typecheck, `clippy -D warnings`, `cargo test --locked` (and `rustfmt --check` on Ubuntu). On Windows it first fetches the pinned, hash-verified ffmpeg and Chromium, so the real mp4 export tests run for real; on Ubuntu those tests skip themselves (the runners block Chromium's sandbox, which the app never disables). A second job runs `pnpm audit`, `cargo audit` and `cargo deny` (also weekly, so new advisories surface without a commit), and a third checks the build scripts (shellcheck, the helpers' self-tests, `tools.lock.json` sanity). CI builds no installer; that stays a local `scripts/build_app.sh` run.
- **Updater**: Tauri updater with signed updates. OS code signing is documented and enabled once certificates exist (the MSI is unsigned today).
- **Tests**: connector protocol and SDK, the seek contract and validator, the job queue (concurrency, persistence, rate-limit pause), the tool lookup and integrity checks, first-run seeding, a real end-to-end mp4 export, and the build helpers' self-tests. A golden-frame test is still to do.

## 15. Licenses

The app is proprietary (personal use only; see LICENSE). ffmpeg is shipped as an unmodified GPL executable, and Chromium with its bundled third-party licenses. Both are listed with license text and source links in the README and in an About screen. KaTeX (MIT) and the fonts are listed with their licenses.

## 16. Not in v1

Automatic syncing of clips to speech timestamps, transitions, alpha-channel export, a connector marketplace, macOS installers.

## Script generator

The Scripts tab writes a **Video script** before any clip exists. `app/src/lib/scripts.ts` is pure: the types, the three system prompts (generate, format, revise), reply validation and `applyRevision`, which takes only the selected blocks and sentences from a reply, so the rest of the script cannot change. `scriptStore.ts` holds the open script and the saved ones. Requests go through `askModel` in `store.ts`, like any other job (queue, budget, cancel, Process tab).

Saved scripts are `<project>/animation_scripts/<id>.json`, written only on Save. "Use as script" saves, then puts the text in the left panel's Manual box; the clip pipeline is unchanged.
