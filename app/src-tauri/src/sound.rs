//! The sound design files: decoding an uploaded sound for the UI, holding the effects track it renders, and, for an
//! export, the effects stems and loudness normalization. The mix itself is made by the UI (`lib/sound/render.ts`),
//! so the preview and the export hear the same samples. ffmpeg always gets an argument array and local files only.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

/// The containers a sound may have (without this ffmpeg would probe the content of the file).
pub const SOUND_FORMATS: &str = "wav,mp3,ogg,flac,aac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm";
/// An effect longer than this is cut: it is not a sound effect.
pub const MAX_SECONDS: u32 = 30;
/// A music track longer than this is cut.
pub const MAX_MUSIC_SECONDS: u32 = 20 * 60;
/// How much slower or faster a music track may play.
pub const MIN_SPEED: f64 = 0.5;
pub const MAX_SPEED: f64 = 2.0;
/// The effects track of the longest project that can be mixed (about half an hour at 48 kHz stereo, 24 bit).
pub const MAX_STEM_BYTES: usize = 600 * 1024 * 1024;
/// Where the UI's effects track is kept inside a project.
pub const STEM_PATH: &str = "cache/sfx/stem.wav";
/// And where its background music track is kept.
pub const MUSIC_PATH: &str = "cache/music/music.wav";
/// Loudness aimed for, LUFS, and the true peak asked of loudnorm (below -1 dBTP to leave room for AAC).
const TARGET: &str = "I=-16:TP=-1.5:LRA=11";
const TIMEOUT: Duration = Duration::from_secs(600);

fn ffmpeg_command(ffmpeg: &Path) -> Command {
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-nostdin",
        "-protocol_whitelist",
        "file,pipe,fd",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd
}

async fn run(mut cmd: Command) -> Result<std::process::Output, String> {
    tokio::time::timeout(TIMEOUT, cmd.output())
        .await
        .map_err(|_| "ffmpeg did not finish".to_string())?
        .map_err(|e| format!("could not run ffmpeg: {e}"))
}

fn last_line(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .trim()
        .lines()
        .last()
        .unwrap_or("ffmpeg failed")
        .to_string()
}

/// A sound as interleaved stereo f32le samples at 48 kHz, played `speed` times as fast at the same pitch.
pub async fn decode(
    ffmpeg: &Path,
    file: &Path,
    seconds: u32,
    speed: f64,
) -> Result<Vec<u8>, String> {
    let mut cmd = ffmpeg_command(ffmpeg);
    cmd.args([
        "-loglevel",
        "error",
        "-format_whitelist",
        SOUND_FORMATS,
        "-i",
    ])
    .arg(file)
    .args([
        "-vn",
        "-t",
        &seconds.to_string(),
        "-ac",
        "2",
        "-ar",
        "48000",
    ])
    .args(tempo(speed))
    .args(["-f", "f32le", "-"]);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start ffmpeg: {e}"))?;
    let mut pcm = Vec::new();
    child
        .stdout
        .take()
        .ok_or("no ffmpeg output")?
        .take(u64::from(seconds + 1) * 48_000 * 8)
        .read_to_end(&mut pcm)
        .await
        .map_err(|e| e.to_string())?;
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() || pcm.is_empty() {
        return Err("this sound could not be read".into());
    }
    Ok(pcm)
}

/// The filter that changes the speed and keeps the pitch; nothing at normal speed.
fn tempo(speed: f64) -> Vec<String> {
    if (speed - 1.0).abs() < 0.005 {
        return vec![];
    }
    vec![
        "-af".into(),
        format!("atempo={:.2}", speed.clamp(MIN_SPEED, MAX_SPEED)),
    ]
}

/// Is this a WAV the UI could have made?
pub fn check_stem(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 44 || bytes.len() > MAX_STEM_BYTES {
        return Err(
            "The effects track has an invalid size (is the video longer than 30 minutes?)".into(),
        );
    }
    if &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("The effects track is not a WAV file".into());
    }
    Ok(())
}

/// `<name>.effects.wav` (the whole effects track from time zero) next to the video, and an mp3 of it when this
/// ffmpeg has the encoder.
pub async fn write_stems(ffmpeg: &Path, stem: &Path, video: &Path) -> Result<(), String> {
    let wav = video.with_extension("effects.wav");
    std::fs::copy(stem, &wav).map_err(|e| format!("could not write the effects WAV: {e}"))?;
    let mp3 = video.with_extension("effects.mp3");
    let mut cmd = ffmpeg_command(ffmpeg);
    cmd.args(["-y", "-loglevel", "error", "-format_whitelist", "wav", "-i"])
        .arg(&wav)
        .args(["-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3"])
        .arg(&mp3);
    if !run(cmd).await?.status.success() {
        let _ = std::fs::remove_file(&mp3);
    }
    Ok(())
}

/// The numbers loudnorm printed on its first pass.
fn loudnorm_values(stderr: &str) -> Option<[f64; 5]> {
    let json = &stderr[stderr.rfind('{')?..=stderr.rfind('}')?];
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let mut out = [0.0; 5];
    for (slot, key) in out.iter_mut().zip([
        "input_i",
        "input_tp",
        "input_lra",
        "input_thresh",
        "target_offset",
    ]) {
        *slot = v[key]
            .as_str()?
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite())?;
    }
    Some(out)
}

/// What the encoded file measures: integrated loudness (LUFS) and true peak (dBTP).
pub async fn measure(ffmpeg: &Path, file: &Path) -> Result<(f64, f64), String> {
    let mut cmd = ffmpeg_command(ffmpeg);
    cmd.arg("-i")
        .arg(file)
        .args(["-vn", "-af", "ebur128=peak=true", "-f", "null", "-"]);
    let out = run(cmd).await?;
    let text = String::from_utf8_lossy(&out.stderr);
    let summary = &text[text.rfind("Summary:").ok_or("no loudness summary")?..];
    let value = |label: &str| {
        summary.lines().find_map(|l| {
            l.trim()
                .strip_prefix(label)?
                .split_whitespace()
                .next()?
                .parse::<f64>()
                .ok()
        })
    };
    Ok((
        value("I:").ok_or("no loudness")?,
        value("Peak:").ok_or("no true peak")?,
    ))
}

/// Integrated loudness (LUFS, ITU-R BS.1770) of `length` seconds of `file` from `from` on. Silence measures -70.
pub async fn loudness(ffmpeg: &Path, file: &Path, from: f64, length: f64) -> Result<f64, String> {
    let mut cmd = ffmpeg_command(ffmpeg);
    cmd.args(["-format_whitelist", SOUND_FORMATS, "-ss"])
        .arg(format!("{:.3}", from.max(0.0)))
        .arg("-t")
        .arg(format!(
            "{:.3}",
            length.clamp(0.1, f64::from(MAX_MUSIC_SECONDS))
        ))
        .arg("-i")
        .arg(file)
        .args(["-vn", "-af", "ebur128", "-f", "null", "-"]);
    let out = run(cmd).await?;
    let text = String::from_utf8_lossy(&out.stderr);
    integrated(&text).ok_or_else(|| "this sound could not be measured".into())
}

/// The "I:" line of ebur128's summary.
fn integrated(text: &str) -> Option<f64> {
    text[text.rfind("Summary:")?..].lines().find_map(|l| {
        l.trim()
            .strip_prefix("I:")?
            .split_whitespace()
            .next()?
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite())
    })
}

/// Brings the sound of `video` to about -16 LUFS in two passes. The picture is copied, not encoded again. A silent
/// sound track is left alone. Returns what the result measures.
pub async fn normalize(ffmpeg: &Path, video: &Path) -> Result<Option<(f64, f64)>, String> {
    let mut first = ffmpeg_command(ffmpeg);
    first
        .arg("-i")
        .arg(video)
        .args([
            "-vn",
            "-af",
            &format!("loudnorm={TARGET}:print_format=json"),
        ])
        .args(["-f", "null", "-"]);
    let out = run(first).await?;
    let Some([i, tp, lra, thresh, offset]) = loudnorm_values(&String::from_utf8_lossy(&out.stderr))
    else {
        return Ok(None);
    };
    let filter = format!(
        "loudnorm={TARGET}:measured_I={i}:measured_TP={tp}:measured_LRA={lra}:measured_thresh={thresh}:offset={offset}:linear=true"
    );
    let tmp: PathBuf = video.with_extension("norm.mp4");
    let mut second = ffmpeg_command(ffmpeg);
    second
        .args(["-y", "-loglevel", "error", "-i"])
        .arg(video)
        .args(["-map", "0", "-c:v", "copy", "-af", &filter])
        .args(["-ar", "48000", "-c:a", "aac", "-b:a", "192k"])
        .args(["-movflags", "+faststart", "-f", "mp4"])
        .arg(&tmp);
    let done = run(second).await?;
    if !done.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("normalizing failed: {}", last_line(&done.stderr)));
    }
    std::fs::rename(&tmp, video).map_err(|e| e.to_string())?;
    measure(ffmpeg, video).await.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_wav_stems_are_accepted() {
        let mut wav = vec![0u8; 44];
        wav[0..4].copy_from_slice(b"RIFF");
        wav[8..12].copy_from_slice(b"WAVE");
        assert!(check_stem(&wav).is_ok());
        assert!(check_stem(b"ffconcat version 1.0").is_err());
        assert!(check_stem(&[0u8; 100]).is_err());
    }

    #[test]
    fn speed_keeps_the_pitch_with_atempo() {
        assert!(tempo(1.0).is_empty());
        assert_eq!(tempo(1.25), ["-af", "atempo=1.25"]);
        assert_eq!(tempo(9.0), ["-af", "atempo=2.00"]);
    }

    #[test]
    fn reads_the_integrated_loudness() {
        let text =
            "[Parsed_ebur128] Summary:\n\n  Integrated loudness:\n    I:         -23.4 LUFS\n";
        assert_eq!(integrated(text), Some(-23.4));
        assert_eq!(integrated("nothing"), None);
    }

    #[test]
    fn reads_the_first_loudnorm_pass() {
        let text = "[Parsed_loudnorm]\n{\n \"input_i\" : \"-23.5\", \"input_tp\" : \"-4.0\", \"input_lra\" : \"3.0\", \"input_thresh\" : \"-34.0\", \"target_offset\" : \"0.2\"\n}\n";
        assert_eq!(loudnorm_values(text), Some([-23.5, -4.0, 3.0, -34.0, 0.2]));
        assert_eq!(loudnorm_values(&text.replace("-23.5", "-inf")), None);
    }
}
