//! The optional `media-analysis-motor` (face framing, voice analysis and a look at uploaded sounds).
//!
//! It is a Python tool the user installs in its own folder (dev: the repository; installed app: the user data
//! folder). It is code from a folder the user can change, so like a connector it only runs after the user turned it
//! on. It is started with an argument array (never a shell) and speaks one JSON object per line on stdout.
//! Without it, `loudness` still gives "Adapt camera" the pauses and the loud moments, using ffmpeg alone.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Notify;

pub const FOLDER: &str = "media-analysis-motor";
/// What the folder was called before: an installed app keeps using it if that is where the motor is.
pub const OLD_FOLDER: &str = "emotion-analysis-motor";
const TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// Everything the motor may print in one run (an hour of speech with word times is well below this).
const MAX_OUTPUT: u64 = 32 * 1024 * 1024;

/// Container formats a camera video may have (the same list as the export's).
pub(crate) const VIDEO_FORMATS: &str = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm";
const LOUDNESS_RATE: usize = 8000;
/// One loudness value per this many samples (0.1 s).
const LOUDNESS_STEP: usize = LOUDNESS_RATE / 10;
const MAX_LOUDNESS_BYTES: u64 = 3 * 3600 * (LOUDNESS_RATE as u64) * 2;

fn python(dir: &Path) -> PathBuf {
    if cfg!(windows) {
        dir.join(".venv").join("Scripts").join("python.exe")
    } else {
        dir.join(".venv").join("bin").join("python")
    }
}

/// A path without Windows' `\\?\` prefix: the speech library adds `/model.bin` to it, which such a path cannot take.
fn plain(path: &Path) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// True when the motor's own environment exists in `dir`.
pub fn installed(dir: &Path) -> bool {
    python(dir).is_file()
}

/// Runs one motor command and returns the data of its `result` line. `progress` gets (0..1, stage).
pub async fn run(
    dir: &Path,
    args: &[String],
    cancel: Arc<Notify>,
    mut progress: impl FnMut(f64, &str),
) -> Result<Value, String> {
    if !installed(dir) {
        return Err("The media analysis motor is not installed.".into());
    }
    let dir = &plain(dir);
    let mut cmd = Command::new(python(dir));
    cmd.args(["-I", "-X", "utf8", "-m", "motor", "--models"])
        .arg(dir.join("models"))
        .args(args)
        .current_dir(dir)
        .env("HF_HUB_OFFLINE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start the motor: {e}"))?;
    let stdout = child.stdout.take().ok_or("no motor output")?;
    let mut lines = BufReader::new(stdout.take(MAX_OUTPUT)).lines();

    let read = async {
        while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            match message["type"].as_str() {
                Some("progress") => progress(
                    message["value"].as_f64().unwrap_or(0.0),
                    message["stage"].as_str().unwrap_or(""),
                ),
                Some("result") => return Ok(message["data"].clone()),
                Some("error") => {
                    return Err(message["message"]
                        .as_str()
                        .unwrap_or("the motor failed")
                        .to_string())
                }
                _ => {}
            }
        }
        Err("the motor stopped without a result".to_string())
    };
    tokio::select! {
        r = tokio::time::timeout(TIMEOUT, read) => r.map_err(|_| "the analysis took too long".to_string())?,
        _ = cancel.notified() => Err("cancelled".into()),
    }
}

/// dB of each 0.1 s of signed 16-bit mono samples (-90 = silence).
pub fn envelope(pcm: &[u8]) -> Vec<f64> {
    pcm.chunks(LOUDNESS_STEP * 2)
        .filter(|c| c.len() >= 2)
        .map(|chunk| {
            let (mut sum, mut n) = (0.0f64, 0usize);
            for s in chunk.as_chunks::<2>().0 {
                let v = f64::from(i16::from_le_bytes(*s)) / 32768.0;
                sum += v * v;
                n += 1;
            }
            let rms = (sum / n.max(1) as f64).sqrt();
            let db = if rms > 0.0 { 20.0 * rms.log10() } else { -90.0 };
            (db.max(-90.0) * 10.0).round() / 10.0
        })
        .collect()
}

/// The video's loudness over time, with ffmpeg alone.
pub async fn loudness(ffmpeg: &Path, video: &Path) -> Result<Value, String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin"])
        .args(["-protocol_whitelist", "file,pipe,fd"])
        .args(["-format_whitelist", VIDEO_FORMATS])
        .arg("-i")
        .arg(video)
        .args(["-vn", "-ac", "1", "-ar", &LOUDNESS_RATE.to_string()])
        .args(["-f", "s16le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start ffmpeg: {e}"))?;
    let mut pcm = Vec::new();
    child
        .stdout
        .take()
        .ok_or("no ffmpeg output")?
        .take(MAX_LOUDNESS_BYTES)
        .read_to_end(&mut pcm)
        .await
        .map_err(|e| e.to_string())?;
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() || pcm.is_empty() {
        return Err("no sound could be read from the video".into());
    }
    Ok(json!({ "step": 0.1, "db": envelope(&pcm) }))
}

/// Where a result for `video` is kept: it changes when the file does.
pub fn cache_name(video: &Path, kind: &str) -> Option<String> {
    let meta = std::fs::metadata(video).ok()?;
    let stamp = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    let stem: String = video
        .file_name()?
        .to_string_lossy()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(60)
        .collect();
    Some(format!("{stem}-{}-{stamp}.{kind}.json", meta.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_paths_lose_the_verbatim_prefix() {
        assert_eq!(
            plain(Path::new(r"\\?\C:\dev\motor")),
            PathBuf::from(r"C:\dev\motor")
        );
        assert_eq!(
            plain(Path::new(r"\\?\UNC\host\share")),
            PathBuf::from(r"\\?\UNC\host\share")
        );
        assert_eq!(plain(Path::new("/opt/motor")), PathBuf::from("/opt/motor"));
    }

    #[test]
    fn loudness_per_tenth_of_a_second() {
        let mut pcm = vec![0u8; LOUDNESS_STEP * 2];
        for i in 0..LOUDNESS_STEP {
            let v: i16 = if i % 2 == 0 { 16384 } else { -16384 };
            pcm.extend(v.to_le_bytes());
        }
        let db = envelope(&pcm);
        assert_eq!(db.len(), 2);
        assert_eq!(db[0], -90.0);
        assert!((db[1] + 6.0).abs() < 0.1, "{db:?}");
        assert!(envelope(&[]).is_empty());
    }

    #[test]
    fn cache_names_follow_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("my take (1).mp4");
        assert_eq!(cache_name(&video, "faces"), None);
        std::fs::write(&video, [0; 3]).unwrap();
        let first = cache_name(&video, "faces").unwrap();
        assert!(first.starts_with("mytake1mp4-3-"), "{first}");
        assert!(first.ends_with(".faces.json"), "{first}");
        std::fs::write(&video, [0; 4]).unwrap();
        assert_ne!(cache_name(&video, "faces").unwrap(), first);
    }

    #[tokio::test]
    async fn nothing_runs_without_the_environment() {
        let err = run(
            Path::new("no-such-folder"),
            &[],
            Arc::new(Notify::new()),
            |_, _| {},
        )
        .await
        .unwrap_err();
        assert!(err.contains("not installed"));
    }
}
