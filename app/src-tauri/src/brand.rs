//! The brand's own artwork (`style-templates/assets/`), read for the clips: SVG as text, pictures as data URIs.

use base64::Engine;
use std::collections::BTreeMap;
use std::path::PathBuf;

const MAX_FILE: u64 = 2 * 1024 * 1024;
/// Together, well under the clip document limit (`clipdoc.rs`), which also holds the SDK.
const MAX_TOTAL: usize = 4 * 1024 * 1024;

/// Name (file name without extension) -> content. An earlier folder wins; symlinks and big files are skipped.
pub fn load(dirs: &[PathBuf]) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut total = 0;
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut files: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        files.sort();
        for path in files {
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let mime = match ext.to_ascii_lowercase().as_str() {
                "svg" => "",
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                _ => continue,
            };
            let fits =
                std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE);
            if !fits || out.contains_key(name) {
                continue;
            }
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let content = if mime.is_empty() {
                match String::from_utf8(bytes) {
                    // without a prolog, so the SDK can tell markup from a data URI
                    Ok(s) => match s.find("<svg") {
                        Some(i) => s[i..].to_string(),
                        None => continue,
                    },
                    Err(_) => continue,
                }
            } else {
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                format!("data:{mime};base64,{data}")
            };
            if total + content.len() > MAX_TOTAL {
                continue;
            }
            total += content.len();
            out.insert(name.to_string(), content);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pictures_and_lets_the_first_folder_win() {
        let root = std::env::temp_dir().join(format!("vlamaz-brand-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (user, shipped) = (root.join("user"), root.join("shipped"));
        std::fs::create_dir_all(&user).unwrap();
        std::fs::create_dir_all(&shipped).unwrap();
        std::fs::write(user.join("mascot.svg"), "<?xml?><svg>mine</svg>").unwrap();
        std::fs::write(shipped.join("mascot.svg"), "<svg>theirs</svg>").unwrap();
        std::fs::write(shipped.join("team.png"), [1, 2, 3]).unwrap();
        std::fs::write(shipped.join("README.md"), "notes").unwrap();
        std::fs::write(shipped.join("huge.jpg"), vec![0; MAX_FILE as usize + 1]).unwrap();

        let all = load(&[user, shipped, root.join("nope")]);
        assert_eq!(all["mascot"], "<svg>mine</svg>");
        assert_eq!(all["team"], "data:image/png;base64,AQID");
        assert_eq!(all.len(), 2);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn skips_what_is_not_a_picture_and_stops_at_the_total_limit() {
        let dir = tempfile::tempdir().unwrap();
        let write =
            |name: &str, bytes: &[u8]| std::fs::write(dir.path().join(name), bytes).unwrap();
        write("no-tag.svg", b"plain text");
        write("binary.svg", &[0xff, 0xfe]);
        // two of these fit as data URIs, three are over the total
        for name in ["a.png", "b.png", "c.png"] {
            write(name, &vec![0; MAX_FILE as usize * 3 / 5]);
        }

        let all = load(&[dir.path().to_path_buf()]);
        assert_eq!(all.keys().collect::<Vec<_>>(), ["a", "b"]);
    }
}
