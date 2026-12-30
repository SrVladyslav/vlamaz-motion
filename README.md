# VLAMAZ MOTION ![CI](https://github.com/SrVladyslav/vlamaz-motion/actions/workflows/ci.yml/badge.svg)

> [!IMPORTANT]
> **Personal and academic use only.** Vlamaz Motion is proprietary software, not open source. You may use it privately for learning and experimenting, and use its output for academic work (coursework, teaching, research, theses, classroom presentations) after replacing the Vlamaz style with your own.
>
> You may **not** copy, modify, redistribute or sell the software, use it commercially, or publish videos made with it (social media, video platforms, websites, paid courses, ads). The name "Vlamaz", the logos and the Vlamaz style are the author's personal brand and may not be imitated.
>
> This is a summary. The [LICENSE](LICENSE) is the only authority.

Turn a spoken script into on-brand explainer animations.

You record yourself explaining something and paste the script into the app. An LLM writes one HTML animation per idea (a **Clip**). You arrange the clips on a **Timeline**, tune them, and export an mp4 to finish in DaVinci Resolve.

## Screenshots

| | |
|---|---|
| ![Welcome screen](docs/screenshots/welcome.png) | ![Editor](docs/screenshots/editor.png) |
| **Welcome screen.** Start a project or open a recent one. | **Editor.** Generate panel, player, clip settings and timeline. |

![Components tab](docs/screenshots/components.png)

**Components tab.** Select several components with Ctrl+click, then right-click to group them.

## Style

The app ships with one neutral style template, [`style-templates/default_style.json`](style-templates/default_style.json). The Vlamaz style is not part of this repository.

## Documentation

[docs/architecture.md](docs/architecture.md)

## Getting started

Prerequisites: Node.js 22, pnpm 10, a stable Rust toolchain and the [Tauri 2 system requirements](https://v2.tauri.app/start/prerequisites/) (on Linux, the WebKitGTK stack).

```bash
pnpm install                    # JavaScript dependencies (lockfile enforced)
pnpm dev                        # builds the SDK and connectors, then runs the app
pnpm test:sdk                   # Motion SDK tests
pnpm --filter app test          # app tests
pnpm build:app                  # tests, audits and the installer zip
```

App-level settings (such as `VLAMAZ_MAX_PARALLEL_JOBS`) go in a `.env` copied from [`.env.example`](.env.example). In the installed app, manage them in Settings.

## Dependencies

| Area | Dependencies |
|---|---|
| Frontend | React 19, Vite 7, TypeScript 5, Tailwind CSS 4, Radix UI, zustand 5, lucide-react, class-variance-authority, clsx, tailwind-merge, Fontsource (Rubik, Poppins, Great Vibes) |
| Desktop shell | Tauri 2 (`tauri`, `tauri-plugin-dialog`, `tauri-plugin-opener`), `@tauri-apps/api` |
| Rust backend | serde, serde_json, tokio, tokio-tungstenite, futures-util, base64, sha2, hex, tempfile, keyring (OS credential store) |
| Motion SDK | esbuild, KaTeX (equations, bundled offline), vitest, jsdom |
| Bundled tools | ffmpeg 9.1 (GPL-3.0-or-later, unmodified, started as a separate program), headless Chromium 159 and, on Windows, whisper.cpp (MIT, for dictation), all pinned by URL and SHA-256 in [`tools/tools.lock.json`](tools/tools.lock.json). Speech models download on first start (Settings, Audio) |

Code dependencies are limited to permissive licenses, enforced by `cargo deny`, and `cargo audit` and `pnpm audit` run in CI. The full list with licenses is in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## License

Personal-use license, see [LICENSE](LICENSE). Third-party components keep their own licenses ([THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)).
