//! Clip documents are untrusted, LLM-written HTML. They are never loaded with `srcdoc`/`blob:`
//! (those inherit the main app's CSP). Instead they are served over a custom `clip://` protocol
//! whose responses carry their own strict policy:
//!
//! * CSP: no network, no frames, no forms, only inline script/style, data: fonts/images/media,
//!   plus the library files the app registered, served by this same protocol under `/media/`;
//! * `sandbox allow-scripts`: opaque origin, no access to the app, cookies, storage or Tauri IPC.

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_DOCS: usize = 96;
const MAX_DOC_BYTES: usize = 8 * 1024 * 1024;

pub const CLIP_CSP: &str =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
font-src data:; img-src data: clip: http://clip.localhost; media-src data: clip: http://clip.localhost; \
connect-src 'none'; frame-src 'none'; \
object-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts";

#[derive(Default)]
pub struct DocStore {
    docs: HashMap<String, String>,
    order: VecDeque<String>,
    counter: u64,
}

impl DocStore {
    pub fn put(&mut self, html: String) -> Result<String, String> {
        if html.len() > MAX_DOC_BYTES {
            return Err("clip document too large".into());
        }
        self.counter += 1;
        let id = format!("c{}", self.counter);
        self.docs.insert(id.clone(), html);
        self.order.push_back(id.clone());
        while self.order.len() > MAX_DOCS {
            if let Some(old) = self.order.pop_front() {
                self.docs.remove(&old);
            }
        }
        Ok(id)
    }

    pub fn get(&self, id: &str) -> Option<&String> {
        self.docs.get(id)
    }
}

pub type SharedDocs = Mutex<DocStore>;

/// The library files clip documents may show. A clip knows a file only by its token, never by its path.
#[derive(Default)]
pub struct MediaStore {
    files: Vec<PathBuf>,
}

impl MediaStore {
    /// The token of a file the caller has already checked. The same file always gets the same token.
    pub fn put(&mut self, path: PathBuf) -> String {
        let i = self
            .files
            .iter()
            .position(|p| *p == path)
            .unwrap_or_else(|| {
                self.files.push(path);
                self.files.len() - 1
            });
        format!("m{i}")
    }

    pub fn get(&self, token: &str) -> Option<&PathBuf> {
        self.files
            .get(token.strip_prefix('m')?.parse::<usize>().ok()?)
    }
}

pub type SharedMedia = Mutex<MediaStore>;

/// The most one ranged answer carries: the player asks again for the rest.
const MAX_CHUNK: u64 = 4 * 1024 * 1024;

/// The first and last byte a `Range` header asks for, in a file of `len` bytes. `None` when it cannot be met.
pub fn parse_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let (from, to) = header.trim().strip_prefix("bytes=")?.split_once('-')?;
    let last = len.checked_sub(1)?;
    let (start, end) = if from.is_empty() {
        let n: u64 = to.parse().ok().filter(|n| *n > 0)?;
        (len.saturating_sub(n), last)
    } else {
        let start: u64 = from.parse().ok()?;
        let end = if to.is_empty() {
            last
        } else {
            to.parse::<u64>().ok()?.min(last)
        };
        (start, end)
    };
    (start <= end).then(|| (start, end.min(start.saturating_add(MAX_CHUNK - 1))))
}

pub fn mime_of(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

pub struct MediaReply {
    pub status: u16,
    pub mime: &'static str,
    pub content_range: Option<String>,
    pub body: Vec<u8>,
}

/// Reads a registered file, or the part of it a `Range` header asks for.
pub fn read_media(path: &Path, range: Option<&str>) -> std::io::Result<MediaReply> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let mime = mime_of(path);
    let mut body = Vec::new();
    let Some(range) = range else {
        file.read_to_end(&mut body)?;
        return Ok(MediaReply {
            status: 200,
            mime,
            content_range: None,
            body,
        });
    };
    let Some((start, end)) = parse_range(range, len) else {
        return Ok(MediaReply {
            status: 416,
            mime,
            content_range: Some(format!("bytes */{len}")),
            body,
        });
    };
    file.seek(SeekFrom::Start(start))?;
    file.take(end - start + 1).read_to_end(&mut body)?;
    Ok(MediaReply {
        status: 206,
        mime,
        content_range: Some(format!("bytes {start}-{end}/{len}")),
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_and_evicts_oldest() {
        let mut s = DocStore::default();
        let first = s.put("a".into()).unwrap();
        for _ in 0..MAX_DOCS {
            s.put("b".into()).unwrap();
        }
        assert!(s.get(&first).is_none());
        assert_eq!(s.docs.len(), MAX_DOCS);
    }

    #[test]
    fn rejects_huge_documents() {
        let mut s = DocStore::default();
        assert!(s.put("x".repeat(MAX_DOC_BYTES + 1)).is_err());
    }

    #[test]
    fn policy_blocks_network_and_sandboxes() {
        for must in [
            "default-src 'none'",
            "connect-src 'none'",
            "frame-src 'none'",
            "sandbox allow-scripts",
        ] {
            assert!(CLIP_CSP.contains(must), "missing {must}");
        }
        assert!(!CLIP_CSP.contains("allow-same-origin"));
        // the only address a clip may load from is the app's own clip protocol, and only pictures and video
        for directive in CLIP_CSP.split(';') {
            let local = directive.trim().starts_with("img-src")
                || directive.trim().starts_with("media-src");
            assert_eq!(directive.contains("http"), local, "{directive}");
            assert!(!directive
                .replace("http://clip.localhost", "")
                .contains("http"));
        }
    }

    #[test]
    fn ranges_are_clamped_to_the_file() {
        assert_eq!(parse_range("bytes=0-", 10), Some((0, 9)));
        assert_eq!(parse_range("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(parse_range("bytes=2-99", 10), Some((2, 9)));
        assert_eq!(parse_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(parse_range("bytes=10-", 10), None);
        assert_eq!(parse_range("bytes=5-2", 10), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("items=0-1", 10), None);
        assert_eq!(
            parse_range("bytes=0-", MAX_CHUNK * 3),
            Some((0, MAX_CHUNK - 1))
        );
    }

    #[test]
    fn a_media_file_is_read_whole_or_in_part() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.mp4");
        std::fs::write(&p, b"0123456789").unwrap();
        let whole = read_media(&p, None).unwrap();
        assert_eq!((whole.status, whole.body.len()), (200, 10));
        let part = read_media(&p, Some("bytes=3-5")).unwrap();
        assert_eq!((part.status, part.body.as_slice()), (206, &b"345"[..]));
        assert_eq!(part.content_range.as_deref(), Some("bytes 3-5/10"));
        assert_eq!(read_media(&p, Some("bytes=20-")).unwrap().status, 416);
    }

    #[test]
    fn a_file_keeps_its_token() {
        let mut m = MediaStore::default();
        let a = m.put("a".into());
        assert_ne!(a, m.put("b".into()));
        assert_eq!(a, m.put("a".into()));
        assert_eq!(m.get(&a), Some(&PathBuf::from("a")));
        assert!(m.get("m9").is_none() && m.get("x").is_none());
    }
}
