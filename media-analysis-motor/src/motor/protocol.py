"""What the motor tells the app: one JSON object per line on stdout (libraries write their noise to stderr)."""

import json
import sys

_out = sys.stdout


def _send(message: dict) -> None:
    _out.write(json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n")
    _out.flush()


def progress(value: float, stage: str) -> None:
    _send({"type": "progress", "value": round(max(0.0, min(1.0, value)), 3), "stage": stage})


def result(data: dict) -> None:
    _send({"type": "result", "data": data})


def error(message: str) -> None:
    _send({"type": "error", "message": message})
