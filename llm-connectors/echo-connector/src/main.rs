//! Echo connector: a model-free test double.
//!
//! It reads the app's machine-readable header lines (`CANVAS: WxH`, `CAMERA: ON|OFF`,
//! `DURATION: <seconds>|AUTO`) from the system prompt and turns the user prompt into a valid
//! sample clip, so the whole pipeline (queue, validation, preview, props, export) can be
//! tested with no model and no credits.

use connector_sdk::{run, Connector, ConnectorError, Ctx, GenerateRequest, ModelInfo};
use serde_json::json;
use std::thread::sleep;
use std::time::Duration;

const TEMPLATE: &str = include_str!("clip_template.html");

struct Echo;

fn header<'a>(system: &'a str, key: &str) -> Option<&'a str> {
    system
        .lines()
        .find_map(|l| l.trim().strip_prefix(key))
        .map(|v| v.trim_start_matches(':').trim())
}

fn canvas(system: &str) -> (f64, f64) {
    header(system, "CANVAS")
        .and_then(|v| v.split_once('x'))
        .and_then(|(w, h)| Some((w.trim().parse().ok()?, h.trim().parse().ok()?)))
        .unwrap_or((1920.0, 1080.0))
}

fn sentences(prompt: &str) -> Vec<String> {
    prompt
        .split(['.', '\n', ';', '!', '?'])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let t: String = s.chars().take(max - 1).collect();
        format!("{}…", t.trim_end())
    }
}

/// The text after `key` on its own line of the prompt, split at commas.
fn ids<'a>(prompt: &'a str, key: &str) -> Vec<&'a str> {
    prompt
        .lines()
        .find_map(|l| l.strip_prefix(key))
        .map(|v| v.split(',').map(str::trim).collect())
        .unwrap_or_default()
}

/// Canned replies for the Script generator (its system prompts start with `VLAMAZ_SCRIPT:<task>`).
fn script_reply(task: &str, prompt: &str) -> String {
    // "MY IDEA:" / "MY NARRATION:" or "CHANGE REQUEST:" comes before the user's own text
    let asked = prompt
        .rsplit_once("CHANGE REQUEST:\n")
        .or_else(|| prompt.split_once(":\n"))
        .map_or(prompt, |(_, t)| t)
        .trim();
    let blocks = ids(prompt, "SELECTED BLOCKS:");
    let sentences = ids(prompt, "SELECTED SENTENCES:");
    let value = if !blocks.is_empty() || !sentences.is_empty() {
        json!({
            "blocks": blocks.iter().map(|id| json!({"id": id, "title": "Echo change", "sentences": [format!("Changed: {}.", clip(asked, 60))]})).collect::<Vec<_>>(),
            "sentences": sentences.iter().map(|id| json!({"id": id, "texts": [format!("Changed: {}.", clip(asked, 60))]})).collect::<Vec<_>>(),
        })
    } else {
        // the formatter must keep every word: sentences are only split, never rewritten
        let mut said: Vec<String> = asked
            .split_inclusive(['.', '!', '?', '\n'])
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if task != "FORMAT" {
            said.insert(0, "This script was made by the echo connector.".into());
        }
        let out: Vec<_> = said
            .chunks(2)
            .enumerate()
            .map(|(i, part)| json!({"title": format!("Part {}", i + 1), "from": i * 6, "to": i * 6 + 6, "direction": "Show the sentence as a title", "sentences": part}))
            .collect();
        json!({"title": clip(asked, 48), "blocks": out})
    };
    format!("```json\n{value}\n```\n")
}

/// A canned reply for the sound director (`VLAMAZ_SOUND:direct`): every series gets a sound, plus one moment.
fn sound_reply(prompt: &str) -> String {
    // a "Customize effects" request: one sound shortly after the window starts
    if let Some(from) = prompt
        .lines()
        .find_map(|l| l.strip_prefix("WINDOW "))
        .and_then(|l| l.split(' ').next()?.parse::<f64>().ok())
    {
        let value = json!({"add": [{"at": from + 0.3, "sound": "flip", "what": "echo custom"}], "change": [], "remove": []});
        return format!("```json\n{value}\n```\n");
    }
    let series: serde_json::Map<String, serde_json::Value> = prompt
        .lines()
        .filter_map(|l| l.strip_prefix("SERIES "))
        .filter_map(|l| {
            let mut field = l.split('|');
            let (id, kind) = (field.next()?, field.next()?);
            let sound = match kind {
                "count" => "iterate",
                "step" => "pointer",
                "change" => "select",
                "disappear" => "disappear",
                "flip" => "flip",
                "move" => "move",
                _ => "appear",
            };
            Some((
                id.to_string(),
                json!({"sound": sound, "what": "echo series"}),
            ))
        })
        .collect();
    let value = json!({
        "series": series,
        "cues": [{"at": 1.0, "sound": "thud", "what": "echo lands", "x": 0.5, "missing": "echo-thump"}],
        "missing": [{"key": "echo-thump", "name": "Echo thump", "description": "A test entry from the echo connector.", "character": "short and soft", "seconds": 0.3, "search": "soft thump", "standIn": "thud"}],
    });
    format!("```json\n{value}\n```\n")
}

impl Connector for Echo {
    fn models(&self) -> Vec<ModelInfo> {
        vec![ModelInfo {
            id: "echo".into(),
            label: "Echo (no model)".into(),
        }]
    }

    fn generate(&self, req: GenerateRequest, ctx: &Ctx) -> Result<String, ConnectorError> {
        for (i, (stage, msg)) in [
            ("reading", "reading the request"),
            ("thinking", "pretending to think"),
            ("writing", "writing the clip"),
        ]
        .iter()
        .enumerate()
        {
            if ctx.is_cancelled() {
                return Err(ConnectorError::cancelled());
            }
            ctx.progress(stage, msg, Some((i as f32 + 1.0) / 3.0));
            sleep(Duration::from_millis(350));
        }

        if header(&req.system, "VLAMAZ_SOUND").is_some() {
            ctx.usage(0, 0);
            return Ok(sound_reply(&req.prompt));
        }

        if let Some(task) = header(&req.system, "VLAMAZ_SCRIPT") {
            ctx.usage(0, 0);
            return Ok(script_reply(task, &req.prompt));
        }

        let (w, h) = canvas(&req.system);
        let camera_on = header(&req.system, "CAMERA")
            .map(|v| v.eq_ignore_ascii_case("on"))
            .unwrap_or(false);
        let duration: f64 = header(&req.system, "DURATION")
            .and_then(|v| v.parse().ok())
            .unwrap_or(8.0);

        let parts = sentences(&req.prompt);
        let title = parts
            .first()
            .map(|s| clip(s, 48))
            .unwrap_or_else(|| "Echo clip".into());
        let bullets: Vec<String> = parts.iter().skip(1).take(3).map(|s| clip(s, 60)).collect();
        let bullets = if bullets.is_empty() {
            vec![
                "This clip was made by the *echo* connector".to_string(),
                "No model, no credits".to_string(),
            ]
        } else {
            bullets
        };
        let seed: u32 = req
            .prompt
            .bytes()
            .fold(7u32, |a, b| a.wrapping_mul(31).wrapping_add(b as u32));
        let values: Vec<u32> = (0..5).map(|i| 20 + ((seed >> (i * 3)) % 70)).collect();

        let props = json!({
            "title": title,
            "sub": "echo connector",
            "bullets": bullets,
            "chartTitle": "Sample data",
            "labels": ["A", "B", "C", "D", "E"],
            "values": values,
        });

        let camera = if camera_on {
            if w >= h {
                json!([
                    {"p": 0.0, "x": w - 620.0, "y": 70.0, "w": 540, "h": 405},
                    {"p": 1.0, "x": w - 620.0, "y": h - 475.0, "w": 540, "h": 405}
                ])
            } else {
                json!([
                    {"p": 0.0, "x": (w - 520.0) / 2.0, "y": 60.0, "w": 520, "h": 390},
                    {"p": 1.0, "x": (w - 520.0) / 2.0, "y": 60.0, "w": 520, "h": 390}
                ])
            }
        } else {
            json!(null)
        };

        let html = TEMPLATE
            .replace("__DURATION__", &duration.to_string())
            .replace("__PROPS__", &props.to_string())
            .replace("__CAMERA__", &camera.to_string());

        ctx.usage(0, 0);
        Ok(format!("Here is your clip.\n\n```html\n{html}\n```\n"))
    }
}

fn main() {
    run(Echo);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn value(reply: &str) -> serde_json::Value {
        let body = reply
            .trim()
            .trim_start_matches("```json")
            .trim_end_matches("```");
        serde_json::from_str(body).unwrap()
    }

    #[test]
    fn a_customized_window_gets_one_sound_after_its_start() {
        let v = value(&sound_reply("Make it flip\nWINDOW 2.5 6\n"));
        assert_eq!(v["add"][0]["at"], 2.8);
        assert_eq!(v["add"][0]["sound"], "flip");
    }

    #[test]
    fn every_series_gets_the_sound_of_its_kind() {
        let v = value(&sound_reply(
            "SERIES a|count|x\nSERIES b|other\nSERIES broken\n",
        ));
        assert_eq!(v["series"]["a"]["sound"], "iterate");
        assert_eq!(v["series"]["b"]["sound"], "appear");
        assert_eq!(v["series"].as_object().unwrap().len(), 2);
        assert_eq!(v["cues"][0]["missing"], v["missing"][0]["key"]);
    }
}
