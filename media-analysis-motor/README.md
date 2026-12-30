# media-analysis-motor

(First named `emotion-analysis-motor`. If you installed it under that name, run `uv sync` again here.)

Looks at and listens to a camera video so Vlamaz Motion can keep your face centred and move the camera on the
punchlines. Everything runs on this computer. It is optional and not part of the installer.

## Install

You need [uv](https://docs.astral.sh/uv/). From this folder:

```sh
# face centring only (small)
uv sync
uv run media-motor fetch

# also the voice analysis behind "Adapt camera" (a few GB)
uv sync --extra audio
uv run media-motor fetch --speech small
```

Then enable it in the app: Settings, Camera.

## Commands

| Command | Does |
|---|---|
| `fetch [--speech SIZE]` | Downloads the pinned models. The only command that uses the network. |
| `status` | What is installed. |
| `faces <video>` | Where the face is over the video, smoothed. |
| `sound <file>` | An uploaded sound effect: its length, where it hits and what it probably is. No speech model needed. |
| `analyze <video>` | The sentences, with loudness, pitch, speed, pauses, stressed words and a score; and the half seconds that stand out (emphasis, strong, pause, pitch drop). |

Each prints one JSON object per line: `progress`, then `result` or `error`.

## What "emotion" means here

There is no emotion model. The scores say that you got louder, higher or faster, or paused for effect, compared
with your own usual voice. What the words mean is judged by the LLM connector you chose in the app, which is sent
the sentences and their scores, never the audio or the video.

## What it uses, and the licences

| Part | Licence |
|---|---|
| librosa (energy, pitch) | ISC |
| faster-whisper, CTranslate2 and the Whisper models (words and times) | MIT |
| OpenCV (face detection runtime) | Apache 2.0 |
| YuNet face model | MIT |
| NumPy | BSD-3-Clause |

All of them allow commercial use. Check again when you change a pinned version.

## Tests

```sh
uv run pytest
```
