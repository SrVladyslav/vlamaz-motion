//! Where things live. Dev: the repository. Installed: the user's data / documents folders.

use crate::projects::{shared_effect_path, EFFECTS_INDEX, EVENTS_INDEX, MUSIC_INDEX};
use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug)]
pub struct Paths {
    /// `llm-connectors/`: the same folder name in dev and installed builds.
    pub connectors: PathBuf,
    /// Folder holding every project.
    pub projects: PathBuf,
    /// Sound effects shared by all projects (`effects.json`, `events.json` and the sound files).
    pub effects: PathBuf,
    /// Music shared by all projects (`music.json` and the sound files).
    pub music: PathBuf,
    /// Where both used to live together; emptied into the two folders above on start.
    pub old_effects: PathBuf,
    /// Downloaded speech models for dictation (`audio-models/`).
    pub audio_models: PathBuf,
    /// Style templates shipped with the app. Read only.
    pub styles: PathBuf,
    /// Style templates the user saved.
    pub user_styles: PathBuf,
    /// The optional `media-analysis-motor` the user installs.
    pub motor: PathBuf,
    /// settings.json lives here.
    pub data: PathBuf,
    /// Dev only: repository root.
    pub dev_root: Option<PathBuf>,
}

impl Paths {
    pub fn resolve(app: &AppHandle) -> Paths {
        if cfg!(debug_assertions) {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("..");
            let root = root.canonicalize().unwrap_or(root);
            Paths {
                connectors: root.join("llm-connectors"),
                projects: root.join("projects"),
                effects: root.join("assets").join("library").join("effects"),
                music: root.join("assets").join("library").join("music"),
                old_effects: root.join("effects"),
                audio_models: root.join(".vlamaz-dev").join("audio-models"),
                styles: root.join("style-templates"),
                user_styles: root.join(".vlamaz-dev").join("style-templates"),
                motor: root.join(crate::motor::FOLDER),
                data: root.join(".vlamaz-dev"),
                dev_root: Some(root),
            }
        } else {
            let data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let docs = app.path().document_dir().unwrap_or_else(|_| data.clone());
            let styles = app
                .path()
                .resource_dir()
                .map(|r| r.join("style-templates"))
                .unwrap_or_else(|_| data.join("bundled-style-templates"));
            Paths {
                connectors: data.join("llm-connectors"),
                projects: docs.join("vlamaz-os-motion-projects"),
                effects: docs.join(INSTALLED_ASSETS).join("library").join("effects"),
                music: docs.join(INSTALLED_ASSETS).join("library").join("music"),
                old_effects: docs.join("vlamaz-os-motion-effects"),
                audio_models: data.join("audio-models"),
                styles,
                user_styles: data.join("style-templates"),
                motor: {
                    let old = data.join(crate::motor::OLD_FOLDER);
                    let new = data.join(crate::motor::FOLDER);
                    if !new.exists() && old.exists() {
                        old
                    } else {
                        new
                    }
                },
                data,
                dev_root: None,
            }
        }
    }

    pub fn ensure(&self) {
        for d in [
            &self.connectors,
            &self.projects,
            &self.effects,
            &self.music,
            &self.data,
            &self.audio_models,
        ] {
            let _ = std::fs::create_dir_all(d);
        }
    }
}

/// The installed app's folder of shared files, in the user's documents.
const INSTALLED_ASSETS: &str = "vlamaz-os-motion-assets";

fn read_index(path: &Path) -> Option<Vec<Value>> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).ok(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(vec![]),
        Err(_) => None,
    }
}

fn write_index(dir: &Path, name: &str, list: &[Value]) -> std::io::Result<()> {
    let tmp = dir.join(format!(".{name}.tmp-write"));
    std::fs::write(&tmp, serde_json::to_string_pretty(list)?)?;
    std::fs::rename(&tmp, dir.join(name))
}

/// Copies `from` into `dir` without ever overwriting: an identical file that is already there is kept, a different one
/// makes the copy take another name. Returns the name it has in `dir`.
fn copy_new(from: &Path, dir: &Path, name: &str) -> std::io::Result<String> {
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    let mut candidate = name.to_string();
    for n in 2.. {
        let to = dir.join(&candidate);
        if !to.exists() {
            std::fs::copy(from, &to)?;
            break;
        }
        if std::fs::read(from)? == std::fs::read(&to)? {
            break;
        }
        candidate = format!("{stem}-{n}.{ext}");
    }
    Ok(candidate)
}

/// Moves the old shared folder into `effects` and `music`, by the `kind` of each entry of its list. A file is deleted
/// only once its copy and the new list are written; a damaged list or a failed copy leaves the old folder as it was.
/// Files the list does not name stay where they are.
pub fn migrate_shared(old: &Path, effects: &Path, music: &Path) -> std::io::Result<()> {
    if !old.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(effects)?;
    std::fs::create_dir_all(music)?;
    let old_index = old.join(EFFECTS_INDEX);
    if old_index.is_file() {
        let damaged = || std::io::Error::other("a list of shared sounds is damaged");
        let entries = read_index(&old_index).ok_or_else(damaged)?;
        let mut lists = [
            read_index(&effects.join(EFFECTS_INDEX)).ok_or_else(damaged)?,
            read_index(&music.join(MUSIC_INDEX)).ok_or_else(damaged)?,
        ];
        let mut copied = vec![];
        for mut entry in entries {
            let is_music = entry["kind"] == "music";
            let dir = if is_music { music } else { effects };
            let name = entry["file"].as_str().unwrap_or("").to_string();
            // only plain sound files of the old folder are touched
            if let Ok(from) = shared_effect_path(old, &name) {
                if from.is_file() {
                    entry["file"] = Value::from(copy_new(&from, dir, &name)?);
                    copied.push(from);
                }
            }
            let list = &mut lists[usize::from(is_music)];
            if !list.iter().any(|x| x["id"] == entry["id"]) {
                list.push(entry);
            }
        }
        write_index(effects, EFFECTS_INDEX, &lists[0])?;
        write_index(music, MUSIC_INDEX, &lists[1])?;
        std::fs::remove_file(&old_index)?;
        for file in copied {
            let _ = std::fs::remove_file(file);
        }
    }
    let events = old.join(EVENTS_INDEX);
    if events.is_file() && !effects.join(EVENTS_INDEX).exists() {
        std::fs::copy(&events, effects.join(EVENTS_INDEX))?;
        std::fs::remove_file(events)?;
    }
    // only succeeds when nothing is left in it
    let _ = std::fs::remove_dir(old);
    Ok(())
}

/// The only connector the installer ships. A hard-coded allowlist: the resources folder is never scanned.
pub const BUNDLED_CONNECTORS: &[&str] = &["echo-connector"];

fn copy_regular_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ft.is_symlink() {
            return Err(std::io::Error::other(format!(
                "refusing symlink {}",
                entry.path().display()
            )));
        } else if ft.is_dir() {
            copy_regular_tree(&entry.path(), &to)?;
        } else if ft.is_file() {
            std::fs::copy(entry.path(), &to)?;
        }
    }
    Ok(())
}

/// First run of an installed build: copies the shipped example connector into the user's connectors folder.
/// Happens once per connector (a marker file records it), so a connector the user deletes stays deleted, and
/// anything that already exists is never overwritten. The copy starts disabled and unacknowledged like any other.
/// Returns the names that were copied.
pub fn seed_bundled_connectors(resource_dir: &Path, connectors: &Path) -> Vec<String> {
    let mut done = vec![];
    for name in BUNDLED_CONNECTORS {
        let from = resource_dir.join("connectors").join(name);
        let to = connectors.join(name);
        let marker = connectors.join(format!(".seeded-{name}"));
        if !from.is_dir() || to.exists() || marker.exists() {
            continue;
        }
        // copy next to the destination and rename, so a crash never leaves a half-copied connector
        let staging = connectors.join(format!(".{name}.seeding"));
        let _ = std::fs::remove_dir_all(&staging);
        if copy_regular_tree(&from, &staging).is_ok() && std::fs::rename(&staging, &to).is_ok() {
            let _ = std::fs::write(&marker, b"seeded once by the installer\n");
            done.push((*name).to_string());
        } else {
            let _ = std::fs::remove_dir_all(&staging);
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vlamaz-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn make_res(root: &Path, names: &[&str]) {
        for n in names {
            let d = root.join("connectors").join(n).join("bin");
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(root.join("connectors").join(n).join("connector.json"), "{}").unwrap();
            std::fs::write(d.join("x"), "bin").unwrap();
        }
    }

    #[test]
    fn seeds_only_the_allowlisted_connector_once() {
        let d = tmp("seed");
        let (res, conn) = (d.join("res"), d.join("conn"));
        std::fs::create_dir_all(&conn).unwrap();
        make_res(&res, &["echo-connector", "something-else"]);
        assert_eq!(seed_bundled_connectors(&res, &conn), vec!["echo-connector"]);
        assert!(conn.join("echo-connector/connector.json").is_file());
        assert!(conn.join("echo-connector/bin/x").is_file());
        assert!(!conn.join("something-else").exists());
        assert!(!conn.join(".echo-connector.seeding").exists());
        // second run never overwrites
        std::fs::write(conn.join("echo-connector/connector.json"), "edited").unwrap();
        assert!(seed_bundled_connectors(&res, &conn).is_empty());
        assert_eq!(
            std::fs::read_to_string(conn.join("echo-connector/connector.json")).unwrap(),
            "edited"
        );
        // deleted by the user: stays deleted
        std::fs::remove_dir_all(conn.join("echo-connector")).unwrap();
        assert!(seed_bundled_connectors(&res, &conn).is_empty());
        assert!(!conn.join("echo-connector").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_old_shared_folder_is_split_by_kind() {
        let d = tmp("migrate");
        let (old, effects, music) = (d.join("old"), d.join("fx"), d.join("music"));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(&effects).unwrap();
        std::fs::write(old.join("pop.wav"), "pop").unwrap();
        std::fs::write(old.join("song.mp3"), "song").unwrap();
        std::fs::write(old.join("notes.txt"), "mine").unwrap();
        std::fs::write(old.join(EVENTS_INDEX), "[1]").unwrap();
        // a different file of the same name is already there: it stays
        std::fs::write(effects.join("pop.wav"), "other").unwrap();
        std::fs::write(
            old.join(EFFECTS_INDEX),
            r#"[{"id":"a","kind":"effect","file":"pop.wav"},{"id":"b","kind":"music","file":"song.mp3"}]"#,
        )
        .unwrap();
        migrate_shared(&old, &effects, &music).unwrap();
        let text = |p: PathBuf| std::fs::read_to_string(p).unwrap();
        assert_eq!(text(effects.join("pop.wav")), "other");
        assert_eq!(text(effects.join("pop-2.wav")), "pop");
        assert_eq!(text(music.join("song.mp3")), "song");
        assert_eq!(text(effects.join(EVENTS_INDEX)), "[1]");
        assert!(text(effects.join(EFFECTS_INDEX)).contains("pop-2.wav"));
        assert!(text(music.join(MUSIC_INDEX)).contains("song.mp3"));
        assert!(!old.join("pop.wav").exists() && !old.join(EFFECTS_INDEX).exists());
        assert!(old.join("notes.txt").is_file());
        // nothing left to move: a second start changes nothing
        migrate_shared(&old, &effects, &music).unwrap();
        assert!(text(music.join(MUSIC_INDEX)).contains("song.mp3"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_damaged_list_moves_nothing() {
        let d = tmp("migrate-bad");
        let old = d.join("old");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("pop.wav"), "pop").unwrap();
        std::fs::write(old.join(EFFECTS_INDEX), "{oops").unwrap();
        assert!(migrate_shared(&old, &d.join("fx"), &d.join("music")).is_err());
        assert!(old.join("pop.wav").is_file() && old.join(EFFECTS_INDEX).is_file());
        assert!(!d.join("fx").join("pop.wav").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn missing_resources_are_ignored() {
        let d = tmp("seed-none");
        std::fs::create_dir_all(d.join("conn")).unwrap();
        assert!(seed_bundled_connectors(&d.join("nope"), &d.join("conn")).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
