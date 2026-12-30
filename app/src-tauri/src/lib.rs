mod audio;
mod brand;
mod clipdoc;
mod connectors;
mod export;
mod motor;
mod paths;
mod projects;
mod settings;
mod sound;

use clipdoc::{DocStore, MediaStore, SharedDocs, SharedMedia, CLIP_CSP};
use connector_sdk::protocol::GenerateRequest;
use paths::Paths;
use serde_json::{json, Value};
use settings::Settings;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{Notify, Semaphore};

pub struct AppState {
    paths: Paths,
    settings: Mutex<Settings>,
    sem: Arc<Semaphore>,
    /// Permits we deliberately hold back when max_parallel is lowered.
    withheld: Mutex<usize>,
    jobs: Mutex<HashMap<String, Arc<Notify>>>,
    /// Speech model downloads in progress: model id -> cancel flag.
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

const HARD_MAX_PARALLEL: usize = 8;

type CmdResult<T> = Result<T, String>;

fn settings_snapshot(state: &AppState) -> Settings {
    state.settings.lock().unwrap().clone()
}

// ---------------------------------------------------------------- settings & env

#[tauri::command]
fn settings_get(app: AppHandle, state: State<AppState>) -> Value {
    let s = settings_snapshot(&state);
    json!({
        "maxParallel": s.max_parallel,
        "dailyBudget": s.daily_budget,
        "envNames": s.env_names,
        "exportDir": s.export_dir,
        "paths": {
            "connectors": state.paths.connectors,
            "projects": state.paths.projects,
            "audioModels": state.paths.audio_models,
        },
        "audioEngine": export::find_whisper(app.path().resource_dir().ok().as_deref()).is_ok(),
        "version": env!("CARGO_PKG_VERSION"),
        "dev": cfg!(debug_assertions),
    })
}

#[tauri::command]
fn settings_set_max_parallel(state: State<AppState>, value: usize) -> CmdResult<()> {
    let value = value.clamp(1, HARD_MAX_PARALLEL);
    let mut s = state.settings.lock().unwrap();
    let old = s.max_parallel;
    s.max_parallel = value;
    s.save(&state.paths)?;
    drop(s);
    // Adjust live permits.
    let mut withheld = state.withheld.lock().unwrap();
    if value > old {
        let mut give = value - old;
        let release = give.min(*withheld);
        *withheld -= release;
        give -= release;
        state.sem.add_permits(release + give);
    } else if value < old {
        let take = old - value;
        *withheld += take;
        let sem = state.sem.clone();
        tauri::async_runtime::spawn(async move {
            if let Ok(p) = sem.acquire_many_owned(take as u32).await {
                p.forget();
            }
        });
    }
    Ok(())
}

#[tauri::command]
fn settings_set_budget(state: State<AppState>, value: Option<u32>) -> CmdResult<()> {
    let mut s = state.settings.lock().unwrap();
    s.daily_budget = value.filter(|v| *v > 0);
    s.save(&state.paths)
}

/// A user-chosen export folder: must be absolute; it is created if missing and must be a directory.
fn checked_export_dir(raw: &str) -> CmdResult<std::path::PathBuf> {
    let p = std::path::PathBuf::from(raw.trim());
    if !p.is_absolute() {
        return Err("the export folder must be an absolute path".into());
    }
    std::fs::create_dir_all(&p).map_err(|e| format!("cannot use that folder: {e}"))?;
    if !p.is_dir() {
        return Err("that path is not a folder".into());
    }
    Ok(p)
}

#[tauri::command]
fn settings_set_export_dir(state: State<AppState>, value: Option<String>) -> CmdResult<()> {
    let value = value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    if let Some(v) = &value {
        checked_export_dir(v)?;
    }
    let mut s = state.settings.lock().unwrap();
    s.export_dir = value;
    s.save(&state.paths)
}

#[tauri::command]
fn env_set(state: State<AppState>, name: String, value: String) -> CmdResult<()> {
    settings::env_set(&name, &value)?;
    let mut s = state.settings.lock().unwrap();
    if !s.env_names.contains(&name) {
        s.env_names.push(name);
        s.env_names.sort();
    }
    s.save(&state.paths)
}

#[tauri::command]
fn env_delete(state: State<AppState>, name: String) -> CmdResult<()> {
    settings::env_delete(&name)?;
    let mut s = state.settings.lock().unwrap();
    s.env_names.retain(|n| *n != name);
    s.save(&state.paths)
}

// ---------------------------------------------------------------- dictation (speech to text)

fn audio_status(app: &AppHandle, state: &AppState) -> Value {
    let selected = settings_snapshot(state).audio_model;
    let downloading: Vec<String> = state.downloads.lock().unwrap().keys().cloned().collect();
    json!({
        "engine": export::find_whisper(app.path().resource_dir().ok().as_deref()).is_ok(),
        "dir": state.paths.audio_models,
        "models": audio::list(&state.paths.audio_models, selected.as_deref()),
        "downloading": downloading,
    })
}

#[tauri::command]
fn audio_models_list(app: AppHandle, state: State<AppState>) -> Value {
    audio_status(&app, &state)
}

/// Starts a model download in the background. Progress and the outcome arrive as `audio-download` events.
fn start_model_download(app: &AppHandle, id: &str) -> CmdResult<()> {
    let spec = audio::spec(id)?;
    let state = app.state::<AppState>();
    if audio::is_downloaded(&state.paths.audio_models, spec) {
        return Ok(());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut running = state.downloads.lock().unwrap();
        if running.contains_key(spec.id) {
            return Ok(());
        }
        running.insert(spec.id.to_string(), cancel.clone());
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let dir = app.state::<AppState>().paths.audio_models.clone();
        let emit = |state: &'static str, done: u64, error: Option<String>| {
            let _ = app.emit(
                "audio-download",
                audio::DownloadEvent {
                    id: spec.id.to_string(),
                    state,
                    done,
                    total: spec.size,
                    error,
                },
            );
        };
        let result = audio::download(&dir, spec.id, &cancel, |done, _| {
            emit("progress", done, None)
        })
        .await;
        app.state::<AppState>()
            .downloads
            .lock()
            .unwrap()
            .remove(spec.id);
        match result {
            Ok(true) => emit("done", spec.size, None),
            Ok(false) => emit("cancelled", 0, None),
            Err(e) => emit("error", 0, Some(e)),
        }
    });
    Ok(())
}

#[tauri::command]
fn audio_model_download(app: AppHandle, id: String) -> CmdResult<()> {
    start_model_download(&app, &id)
}

#[tauri::command]
fn audio_model_cancel(state: State<AppState>, id: String) {
    if let Some(flag) = state.downloads.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
fn audio_model_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    if state.downloads.lock().unwrap().contains_key(&id) {
        return Err("cancel the download first".into());
    }
    audio::delete(&state.paths.audio_models, &id)?;
    let mut s = state.settings.lock().unwrap();
    if s.audio_model.as_deref() == Some(id.as_str()) {
        s.audio_model = None;
        s.save(&state.paths)?;
    }
    Ok(())
}

#[tauri::command]
fn audio_model_select(state: State<AppState>, id: String) -> CmdResult<()> {
    let spec = audio::spec(&id)?;
    if !audio::is_downloaded(&state.paths.audio_models, spec) {
        return Err("download that model first".into());
    }
    let mut s = state.settings.lock().unwrap();
    s.audio_model = Some(id);
    s.save(&state.paths)
}

/// One recorded chunk (a 16 kHz mono WAV, sent as the raw request body) in, its text out.
#[tauri::command]
async fn audio_transcribe(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<String> {
    let tauri::ipc::InvokeBody::Raw(wav) = request.body() else {
        return Err("expected raw audio bytes".into());
    };
    let exe = export::find_whisper(app.path().resource_dir().ok().as_deref())?;
    let selected = settings_snapshot(&state).audio_model;
    let model = audio::effective_model(&state.paths.audio_models, selected.as_deref())
        .ok_or("No speech model is downloaded. Open Settings, then Audio.")?;
    audio::transcribe(
        &exe,
        &audio::model_path(&state.paths.audio_models, model),
        wav,
    )
    .await
}

// ---------------------------------------------------------------- connectors

#[tauri::command]
fn connectors_list(state: State<AppState>) -> Vec<connectors::ConnectorInfo> {
    connectors::discover(&state.paths, &settings_snapshot(&state))
}

#[tauri::command]
fn connector_enable(
    state: State<AppState>,
    id: String,
    hash: String,
    acknowledged: bool,
) -> CmdResult<()> {
    if !acknowledged {
        return Err("you must acknowledge the risk to enable a connector".into());
    }
    let mut s = state.settings.lock().unwrap();
    let current = connectors::discover(&state.paths, &s)
        .into_iter()
        .find(|c| c.id == id)
        .ok_or("connector not found")?;
    if current.exe.is_none() || current.hash != hash {
        return Err("the connector changed while the banner was open; review it again".into());
    }
    s.trusted.insert(id, hash);
    s.save(&state.paths)
}

#[tauri::command]
fn connector_disable(state: State<AppState>, id: String) -> CmdResult<()> {
    let mut s = state.settings.lock().unwrap();
    s.trusted.remove(&id);
    s.save(&state.paths)
}

#[tauri::command]
async fn connector_describe(state: State<'_, AppState>, id: String) -> CmdResult<Value> {
    let settings = settings_snapshot(&state);
    let info = connectors::find_enabled(&state.paths, &settings, &id)?;
    connectors::describe(&info, &state.paths).await
}

/// Runs one generation job. At most `maxParallel` jobs run at once; the rest wait here, and the
/// UI sees `{"kind":"started"}` when a job leaves the queue.
#[tauri::command]
async fn connector_run(
    state: State<'_, AppState>,
    job_id: String,
    connector_id: String,
    model: Option<String>,
    system: String,
    prompt: String,
    on_event: Channel<Value>,
) -> CmdResult<Option<Value>> {
    if system.len() + prompt.len() > 4 * 1024 * 1024 {
        return Err("request too large".into());
    }
    let settings = settings_snapshot(&state);
    let info = connectors::find_enabled(&state.paths, &settings, &connector_id)?;

    let cancel = Arc::new(Notify::new());
    state
        .jobs
        .lock()
        .unwrap()
        .insert(job_id.clone(), cancel.clone());
    let cleanup = |state: &AppState, job_id: &str| {
        state.jobs.lock().unwrap().remove(job_id);
    };

    // The terminal envelope (`result` or `error`) is returned as this command's value instead of
    // being sent through the Channel. Tauri delivers Channel messages of 1 KB or more through an
    // asynchronous fetch, so a `result` carrying a whole clip could arrive after the invoke had
    // already resolved, and the UI would see "finished without a result".
    let terminal: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));
    let sink = {
        let ch = on_event.clone();
        let terminal = terminal.clone();
        move |v: Value| {
            if is_terminal_envelope(&v) {
                *terminal.lock().unwrap() = Some(v);
            } else {
                let _ = ch.send(v);
            }
        }
    };

    // Wait for a slot (cancellable while queued).
    let permit = tokio::select! {
        p = state.sem.clone().acquire_owned() => p.map_err(|e| e.to_string())?,
        _ = cancel.notified() => {
            cleanup(&state, &job_id);
            return Ok(Some(json!({"kind":"event","event":{"type":"error","id":job_id,"kind":"cancelled","message":"cancelled while queued"}})));
        }
    };
    sink(json!({ "kind": "started" }));

    let req = GenerateRequest {
        id: job_id.clone(),
        model,
        system,
        prompt,
        options: Value::Null,
    };
    let res = connectors::run_job(&info, &state.paths, req, cancel, sink).await;
    drop(permit);
    cleanup(&state, &job_id);
    res?;
    let out = terminal.lock().unwrap().take();
    Ok(out)
}

/// `{"kind":"event","event":{"type":"result"|"error", ..}}`: the last message of a job.
fn is_terminal_envelope(v: &Value) -> bool {
    v["kind"] == "event" && matches!(v["event"]["type"].as_str(), Some("result") | Some("error"))
}

#[tauri::command]
fn connector_cancel(state: State<AppState>, job_id: String) {
    if let Some(n) = state.jobs.lock().unwrap().get(&job_id) {
        n.notify_one();
    }
}

// ---------------------------------------------------------------- styles

fn read_styles(dir: &std::path::Path) -> Vec<Value> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return vec![];
    };
    let mut files: Vec<_> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    files.sort();
    files
        .iter()
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("json"))
        .filter_map(|p| std::fs::read_to_string(p).ok())
        .filter_map(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(|v| v["id"].is_string() && v["name"].is_string() && v["global"].is_object())
        .collect()
}

/// Shipped templates first (marked `builtin`), then the user's. A user file cannot take a shipped id.
fn all_styles(bundled: &std::path::Path, user: &std::path::Path) -> Vec<Value> {
    let mut out = read_styles(bundled);
    for v in &mut out {
        v["builtin"] = Value::Bool(true);
    }
    for mut v in read_styles(user) {
        if out.iter().any(|b| b["id"] == v["id"]) {
            continue;
        }
        if let Some(o) = v.as_object_mut() {
            o.remove("builtin");
        }
        out.push(v);
    }
    out
}

fn save_style(
    bundled: &std::path::Path,
    user: &std::path::Path,
    mut template: Value,
) -> Result<(), String> {
    let id = template["id"].as_str().unwrap_or_default().to_string();
    // the id names the file
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_';
    if id.is_empty() || id.len() > 64 || !id.chars().all(plain) {
        return Err("invalid style id".into());
    }
    if !template["name"].is_string() || !template["global"]["palette"].is_object() {
        return Err("invalid style template".into());
    }
    if read_styles(bundled).iter().any(|v| v["id"] == id.as_str()) {
        return Err("a built-in style cannot be overwritten".into());
    }
    if let Some(o) = template.as_object_mut() {
        o.remove("builtin");
    }
    let text = serde_json::to_string_pretty(&template).map_err(|e| e.to_string())?;
    if text.len() > 256 * 1024 {
        return Err("style template too large".into());
    }
    std::fs::create_dir_all(user).map_err(|e| e.to_string())?;
    let tmp = user.join(format!(".{id}.tmp-write"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, user.join(format!("{id}.json"))).map_err(|e| e.to_string())
}

#[tauri::command]
fn styles_list(state: State<AppState>) -> Vec<Value> {
    all_styles(&state.paths.styles, &state.paths.user_styles)
}

#[tauri::command]
fn brand_assets(state: State<AppState>) -> std::collections::BTreeMap<String, String> {
    brand::load(&[
        state.paths.user_styles.join("assets"),
        state.paths.styles.join("assets"),
    ])
}

#[tauri::command]
fn style_save(state: State<AppState>, template: Value) -> CmdResult<()> {
    save_style(&state.paths.styles, &state.paths.user_styles, template)
}

#[cfg(test)]
mod style_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_copies_but_never_a_builtin() {
        let root = std::env::temp_dir().join(format!("vlamaz-styles-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (bundled, user) = (root.join("bundled"), root.join("user"));
        std::fs::create_dir_all(&bundled).unwrap();
        let t = |id: &str| json!({ "id": id, "name": id, "builtin": true, "global": { "palette": {} } });
        std::fs::write(bundled.join("vlamaz.json"), t("vlamaz").to_string()).unwrap();

        assert!(save_style(&bundled, &user, t("vlamaz")).is_err());
        assert!(save_style(&bundled, &user, t("../evil")).is_err());
        assert!(save_style(&bundled, &user, json!({ "id": "x" })).is_err());
        save_style(&bundled, &user, t("vlamaz-custom")).unwrap();
        save_style(&bundled, &user, t("vlamaz-custom")).unwrap();

        let all = all_styles(&bundled, &user);
        assert_eq!(all.len(), 2);
        assert_eq!(all[0]["builtin"], true);
        assert!(all[1].get("builtin").is_none());
        let _ = std::fs::remove_dir_all(&root);
    }
}

// ---------------------------------------------------------------- projects

#[tauri::command]
fn projects_list(state: State<AppState>) -> Vec<projects::ProjectSummary> {
    projects::list(&state.paths.projects)
}

#[tauri::command]
fn project_create(state: State<AppState>, id: String) -> CmdResult<()> {
    projects::create(&state.paths.projects, &id)
}

#[tauri::command]
fn project_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    projects::delete(&state.paths.projects, &id)
}

#[tauri::command]
fn project_read(state: State<AppState>, project: String, rel: String) -> CmdResult<String> {
    let p = projects::safe_join(&state.paths.projects, &project, &rel)?;
    std::fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command]
fn project_write(
    state: State<AppState>,
    project: String,
    rel: String,
    content: String,
) -> CmdResult<()> {
    if content.len() > 32 * 1024 * 1024 {
        return Err("file too large".into());
    }
    let p = projects::safe_join(&state.paths.projects, &project, &rel)?;
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Write-then-rename so a crash never leaves a half-written project file.
    let tmp = p.with_extension("tmp-write");
    std::fs::write(&tmp, content).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[tauri::command]
fn project_exists(state: State<AppState>, project: String, rel: String) -> bool {
    projects::safe_join(&state.paths.projects, &project, &rel)
        .map(|p| p.exists())
        .unwrap_or(false)
}

#[tauri::command]
fn project_list_scripts(state: State<AppState>, project: String) -> CmdResult<Vec<String>> {
    projects::list_scripts(&state.paths.projects, &project)
}

#[tauri::command]
fn project_remove_script(state: State<AppState>, project: String, id: String) -> CmdResult<()> {
    projects::remove_script(&state.paths.projects, &project, &id)
}

#[tauri::command]
fn project_abs_path(state: State<AppState>, project: String, rel: String) -> CmdResult<String> {
    projects::safe_join(&state.paths.projects, &project, &rel)
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn project_import_library(
    state: State<AppState>,
    project: String,
    kind: String,
    source: String,
) -> CmdResult<String> {
    projects::import_library_file(
        &state.paths.projects,
        &project,
        &kind,
        std::path::Path::new(&source),
    )
}

#[tauri::command]
fn project_remove_library_file(
    state: State<AppState>,
    project: String,
    rel: String,
) -> CmdResult<()> {
    projects::remove_library_file(&state.paths.projects, &project, &rel)
}

// ---------------------------------------------------------------- sound effects shared by all projects

/// The shared folder of sound effects or (`music`) of music, and the name of its list.
fn shared_dir(paths: &Paths, music: Option<bool>) -> (&std::path::Path, &'static str) {
    if music == Some(true) {
        (&paths.music, projects::MUSIC_INDEX)
    } else {
        (&paths.effects, projects::EFFECTS_INDEX)
    }
}

/// The raw index of a shared folder; an empty list before the first file is added.
#[tauri::command]
fn effects_read(state: State<AppState>, music: Option<bool>) -> CmdResult<String> {
    let (dir, index) = shared_dir(&state.paths, music);
    match std::fs::read_to_string(dir.join(index)) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("[]".into()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn effects_write(state: State<AppState>, content: String, music: Option<bool>) -> CmdResult<()> {
    let (dir, index) = shared_dir(&state.paths, music);
    write_effects_index(dir, index, content)
}

/// The semantic events; empty while the built-in list applies.
#[tauri::command]
fn events_read(state: State<AppState>) -> CmdResult<String> {
    match std::fs::read_to_string(state.paths.effects.join(projects::EVENTS_INDEX)) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn events_write(state: State<AppState>, content: String) -> CmdResult<()> {
    write_effects_index(&state.paths.effects, projects::EVENTS_INDEX, content)
}

fn write_effects_index(dir: &std::path::Path, name: &str, content: String) -> CmdResult<()> {
    if content.len() > 8 * 1024 * 1024 {
        return Err("file too large".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let p = dir.join(name);
    // Write-then-rename so a crash never leaves a half-written index.
    let tmp = p.with_extension("tmp-write");
    std::fs::write(&tmp, content).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[tauri::command]
fn effects_import(
    state: State<AppState>,
    source: String,
    music: Option<bool>,
) -> CmdResult<String> {
    let (dir, _) = shared_dir(&state.paths, music);
    projects::import_shared_effect(dir, std::path::Path::new(&source))
}

#[tauri::command]
fn effects_preview(app: AppHandle, source: String) -> CmdResult<String> {
    projects::check_sound(std::path::Path::new(&source))?;
    app.asset_protocol_scope()
        .allow_file(&source)
        .map_err(|e| e.to_string())?;
    Ok(source)
}

#[tauri::command]
fn effects_abs_path(
    state: State<AppState>,
    file: String,
    music: Option<bool>,
) -> CmdResult<String> {
    projects::shared_effect_path(shared_dir(&state.paths, music).0, &file)
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn effects_remove(state: State<AppState>, file: String, music: Option<bool>) -> CmdResult<()> {
    projects::remove_shared_effect(shared_dir(&state.paths, music).0, &file)
}

#[tauri::command]
fn open_folder(
    app: AppHandle,
    state: State<AppState>,
    kind: String,
    project: Option<String>,
) -> CmdResult<()> {
    let path = match kind.as_str() {
        "connectors" => state.paths.connectors.clone(),
        "projects" => state.paths.projects.clone(),
        "audio" => state.paths.audio_models.clone(),
        "renders" => projects::safe_join(
            &state.paths.projects,
            &project.ok_or("project required")?,
            "renders",
        )?,
        _ => return Err("unknown folder".into()),
    };
    let _ = std::fs::create_dir_all(&path);
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- sound design

/// A sound of the open project's library or of a shared folder, checked.
fn sound_file(
    state: &AppState,
    project: &str,
    file: &str,
    shared: bool,
    music: Option<bool>,
) -> CmdResult<std::path::PathBuf> {
    let path = if shared {
        projects::shared_effect_path(shared_dir(&state.paths, music).0, file)?
    } else {
        projects::safe_join(&state.paths.projects, project, file)?
    };
    projects::check_sound(&path)?;
    Ok(path)
}

/// The samples of a sound, for the UI to mix and to draw.
#[tauri::command]
async fn sound_pcm(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
    shared: bool,
    music: Option<bool>,
    speed: Option<f64>,
) -> CmdResult<tauri::ipc::Response> {
    let path = sound_file(&state, &project, &file, shared, music)?;
    let ffmpeg = export::find_ffmpeg(app.path().resource_dir().ok().as_deref())?;
    let speed = speed
        .filter(|s| s.is_finite())
        .map_or(1.0, |s| s.clamp(sound::MIN_SPEED, sound::MAX_SPEED));
    let seconds = if music == Some(true) {
        // slowed down, the same file lasts longer
        (f64::from(sound::MAX_MUSIC_SECONDS) / speed).ceil() as u32
    } else {
        sound::MAX_SECONDS
    };
    Ok(tauri::ipc::Response::new(
        sound::decode(&ffmpeg, &path, seconds, speed).await?,
    ))
}

/// The loudness of a stretch of a music file or (`video`) of a video's sound, for "Adapt volume".
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn audio_loudness(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
    shared: bool,
    video: bool,
    from: f64,
    length: f64,
) -> CmdResult<f64> {
    if !from.is_finite() || !length.is_finite() {
        return Err("invalid stretch".into());
    }
    let path = if video {
        camera_video(&state, &project, &file)?
    } else {
        sound_file(&state, &project, &file, shared, Some(true))?
    };
    let ffmpeg = export::find_ffmpeg(app.path().resource_dir().ok().as_deref())?;
    sound::loudness(&ffmpeg, &path, from, length).await
}

/// The effects track the UI rendered (the raw request body), kept in the project's cache for the export.
#[tauri::command]
fn sound_stem_write(state: State<AppState>, request: tauri::ipc::Request<'_>) -> CmdResult<String> {
    let tauri::ipc::InvokeBody::Raw(wav) = request.body() else {
        return Err("expected raw audio bytes".into());
    };
    let project = request
        .headers()
        .get("x-project")
        .and_then(|v| v.to_str().ok())
        .ok_or("no project")?;
    // ids are letters, digits, dash and underscore, so the header needs no decoding
    if !projects::valid_project_id(project) {
        return Err("Invalid project".into());
    }
    sound::check_stem(wav)?;
    let track = match request.headers().get("x-track").map(|v| v.as_bytes()) {
        Some(b"music") => sound::MUSIC_PATH,
        _ => sound::STEM_PATH,
    };
    let path = projects::safe_join(&state.paths.projects, project, track)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, wav).map_err(|e| e.to_string())?;
    Ok(track.to_string())
}

/// The motor's look at an uploaded sound (length, where it hits).
#[tauri::command]
async fn motor_sound(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
    shared: bool,
) -> CmdResult<Value> {
    let path = sound_file(&state, &project, &file, shared, None)?;
    let ffmpeg = export::find_ffmpeg(app.path().resource_dir().ok().as_deref())?;
    let args = vec![
        "sound".to_string(),
        path.to_string_lossy().to_string(),
        "--ffmpeg".into(),
        ffmpeg.to_string_lossy().to_string(),
    ];
    motor_job(
        &state,
        &format!("motor:sound:{file}"),
        args,
        &Channel::new(|_| Ok(())),
    )
    .await
}

// ---------------------------------------------------------------- media analysis motor

/// A camera video of the project, resolved inside it and checked.
fn camera_video(state: &AppState, project: &str, file: &str) -> CmdResult<std::path::PathBuf> {
    let path = projects::safe_join(&state.paths.projects, project, file)?;
    projects::ensure_video_container(&path)?;
    Ok(path)
}

/// Runs a motor command as a cancellable job; only when the user turned the motor on.
async fn motor_job(
    state: &AppState,
    job: &str,
    args: Vec<String>,
    on_event: &Channel<Value>,
) -> CmdResult<Value> {
    if !settings_snapshot(state).motor_enabled {
        return Err("The media analysis motor is turned off (Settings, Camera).".into());
    }
    let cancel = Arc::new(Notify::new());
    {
        let mut jobs = state.jobs.lock().unwrap();
        if jobs.contains_key(job) {
            return Err("That analysis is already running.".into());
        }
        jobs.insert(job.to_string(), cancel.clone());
    }
    let result = motor::run(&state.paths.motor, &args, cancel, |value, stage| {
        let _ = on_event.send(json!({ "value": value, "stage": stage }));
    })
    .await;
    state.jobs.lock().unwrap().remove(job);
    result
}

#[tauri::command]
async fn motor_status(state: State<'_, AppState>) -> CmdResult<Value> {
    let installed = motor::installed(&state.paths.motor);
    let enabled = settings_snapshot(&state).motor_enabled;
    // asked only when it is on: a status check runs its code too
    let report = if installed && enabled {
        motor::run(
            &state.paths.motor,
            &["status".to_string()],
            Arc::new(Notify::new()),
            |_, _| {},
        )
        .await
        .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    Ok(json!({
        "installed": installed,
        "enabled": enabled,
        "dir": state.paths.motor,
        "faces": report["faces"].as_bool().unwrap_or(false),
        "audio": report["audio"].as_bool().unwrap_or(false),
        "speech": report["speech"].as_array().cloned().unwrap_or_default(),
    }))
}

#[tauri::command]
fn motor_set_enabled(state: State<AppState>, value: bool) -> CmdResult<()> {
    let mut s = state.settings.lock().unwrap();
    s.motor_enabled = value;
    s.save(&state.paths)
}

/// Reads a cached result, or makes it with `make` and keeps it in the project's `cache/` folder.
fn cached_path(
    state: &AppState,
    project: &str,
    video: &std::path::Path,
    kind: &str,
) -> Option<std::path::PathBuf> {
    let name = motor::cache_name(video, kind)?;
    projects::safe_join(&state.paths.projects, project, &format!("cache/{name}")).ok()
}

fn read_cache(path: Option<&std::path::PathBuf>) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path?).ok()?).ok()
}

fn write_cache(path: Option<&std::path::PathBuf>, value: &Value) {
    if let Some(p) = path {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, value.to_string());
    }
}

/// Where the face is over a camera video, or (`voice`) its sentences and how each was said.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn motor_analyze(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
    voice: bool,
    speech: Option<String>,
    duration: Option<f64>,
    on_event: Channel<Value>,
) -> CmdResult<Value> {
    let video = camera_video(&state, &project, &file)?;
    let kind = if voice { "voice" } else { "faces" };
    let cache = cached_path(&state, &project, &video, kind);
    if let Some(v) = read_cache(cache.as_ref()) {
        return Ok(v);
    }
    let ffmpeg = export::find_ffmpeg(app.path().resource_dir().ok().as_deref())?;
    let mut args = vec![
        if voice { "analyze" } else { "faces" }.to_string(),
        video.to_string_lossy().to_string(),
        "--ffmpeg".into(),
        ffmpeg.to_string_lossy().to_string(),
    ];
    if voice {
        if let Some(size) =
            speech.filter(|s| ["tiny", "base", "small", "medium"].contains(&s.as_str()))
        {
            args.extend(["--speech".into(), size]);
        }
    } else if let Some(d) = duration.filter(|d| d.is_finite() && *d > 0.0) {
        args.extend(["--duration".into(), d.to_string()]);
    }
    let result = motor_job(
        &state,
        &format!("motor:{kind}:{project}:{file}"),
        args,
        &on_event,
    )
    .await?;
    write_cache(cache.as_ref(), &result);
    Ok(result)
}

/// The words spoken in a camera video with their times, by the speech model chosen in Settings (Audio). Kept in the
/// project's `cache/`, per model.
#[tauri::command]
async fn video_transcribe(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
    on_event: Channel<Value>,
) -> CmdResult<Value> {
    let video = camera_video(&state, &project, &file)?;
    let selected = settings_snapshot(&state).audio_model;
    let model = audio::effective_model(&state.paths.audio_models, selected.as_deref())
        .ok_or("No speech model is downloaded. Open Settings, then Audio.")?;
    let cache = cached_path(&state, &project, &video, &format!("words-{}", model.id));
    if let Some(v) = read_cache(cache.as_ref()) {
        return Ok(v);
    }
    let resources = app.path().resource_dir().ok();
    let whisper = export::find_whisper(resources.as_deref())?;
    let ffmpeg = export::find_ffmpeg(resources.as_deref())?;
    let job = format!("transcribe:{project}:{file}");
    let cancel = Arc::new(Notify::new());
    {
        let mut jobs = state.jobs.lock().unwrap();
        if jobs.contains_key(&job) {
            return Err("That video is already being transcribed.".into());
        }
        jobs.insert(job.clone(), cancel.clone());
    }
    let result = audio::transcribe_video(
        &ffmpeg,
        &whisper,
        &audio::model_path(&state.paths.audio_models, model),
        &video,
        cancel,
        |value, stage| {
            let _ = on_event.send(json!({ "value": value, "stage": stage }));
        },
    )
    .await;
    state.jobs.lock().unwrap().remove(&job);
    let (language, words) = result?;
    let value = serde_json::to_value(audio::Transcript {
        model: model.id.to_string(),
        language,
        words,
    })
    .map_err(|e| e.to_string())?;
    write_cache(cache.as_ref(), &value);
    Ok(value)
}

#[tauri::command]
fn video_transcribe_cancel(state: State<AppState>) {
    for (id, notify) in state.jobs.lock().unwrap().iter() {
        if id.starts_with("transcribe:") {
            notify.notify_one();
        }
    }
}

#[tauri::command]
fn motor_cancel(state: State<AppState>) {
    for (id, notify) in state.jobs.lock().unwrap().iter() {
        if id.starts_with("motor:") {
            notify.notify_one();
        }
    }
}

/// The loudness of a camera video (ffmpeg only): what "Adapt camera" uses without the motor.
#[tauri::command]
async fn camera_loudness(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file: String,
) -> CmdResult<Value> {
    let video = camera_video(&state, &project, &file)?;
    let ffmpeg = export::find_ffmpeg(app.path().resource_dir().ok().as_deref())?;
    motor::loudness(&ffmpeg, &video).await
}

// ---------------------------------------------------------------- export

/// Which folder an export goes to: the dialog's override, else the Settings folder, else the project's `renders/`.
fn pick_export_dir(override_dir: Option<&str>, setting: Option<&str>) -> Option<String> {
    [override_dir, setting]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|s| !s.is_empty())
        .map(str::to_string)
}

// Tauri injects `app`, `state` and the event channel next to the real arguments.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn export_run(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    file_name: String,
    out_dir: Option<String>,
    mut params: export::ExportParams,
    on_event: Channel<Value>,
) -> CmdResult<String> {
    export::validate_params(&params)?;
    params.scale = params.scale.clamp(1, 2);
    // File name: letters, digits, dash, underscore, space; always .mp4, always inside renders/.
    let stem: String = file_name
        .trim_end_matches(".mp4")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' '))
        .take(80)
        .collect();
    let stem = if stem.trim().is_empty() {
        "export".to_string()
    } else {
        stem.trim().to_string()
    };
    let setting = settings_snapshot(&state).export_dir;
    let dir = match pick_export_dir(out_dir.as_deref(), setting.as_deref()) {
        Some(d) => checked_export_dir(&d)?,
        None => projects::safe_join(&state.paths.projects, &project, "renders")?,
    };
    params.out = dir.join(format!("{stem}.mp4"));
    // The UI names videos by project-relative path only. Each one is resolved inside the project and checked here.
    if params.with_camera {
        for (rel, path) in params.video_paths_mut() {
            *path = projects::safe_join(&state.paths.projects, &project, rel)?;
            projects::ensure_video_container(path)?;
        }
    } else {
        for c in params.clips.iter_mut() {
            c.camera.clear();
        }
        params.audio.clear();
    }
    // The user's videos and photos, whether or not the camera is in the export.
    for m in params.clips.iter_mut().flat_map(|c| c.media.iter_mut()) {
        m.path = projects::library_media_path(&state.paths.projects, &project, &m.file)?;
        m.image = projects::is_image(&m.path);
    }
    // Sound effects are named by file: each one must really be a sound of the effects folder or of this project.
    for x in params.sfx.iter_mut() {
        x.path = if x.shared {
            projects::shared_effect_path(&state.paths.effects, &x.file)?
        } else {
            projects::safe_join(&state.paths.projects, &project, &x.file)?
        };
        projects::check_sound(&x.path).map_err(|e| format!("{}: {e}", x.file))?;
    }
    // The effects track is only ever the one `sound_stem_write` put in the project.
    params.stem_path = match params.stem.as_deref() {
        Some(sound::STEM_PATH) => Some(projects::safe_join(
            &state.paths.projects,
            &project,
            sound::STEM_PATH,
        )?),
        Some(_) => return Err("Invalid effects track".into()),
        None => None,
    };
    if params.stem_path.is_some() {
        params.sfx.clear();
    }
    params.music_path = match params.music.as_deref() {
        Some(sound::MUSIC_PATH) => Some(projects::safe_join(
            &state.paths.projects,
            &project,
            sound::MUSIC_PATH,
        )?),
        Some(_) => return Err("Invalid music track".into()),
        None => None,
    };
    let resource_dir = app.path().resource_dir().ok();
    let ffmpeg = export::find_ffmpeg(resource_dir.as_deref())?;
    let chromium = export::find_chromium(resource_dir.as_deref())?;

    let cancel = Arc::new(Notify::new());
    {
        let mut jobs = state.jobs.lock().unwrap();
        if jobs.contains_key("export") {
            return Err("An export is already running".into());
        }
        jobs.insert("export".into(), cancel.clone());
    }
    let out = params.out.clone();
    let ev = on_event.clone();
    let res = export::run_export(ffmpeg, chromium, params, cancel, move |e| {
        let _ = ev.send(match e {
            export::ExportEvent::Progress {
                frame,
                total,
                stage,
            } => json!({ "frame": frame, "total": total, "stage": stage }),
            export::ExportEvent::Loudness { lufs, peak } => {
                json!({ "stage": "loudness", "lufs": lufs, "peak": peak })
            }
        });
    })
    .await;
    state.jobs.lock().unwrap().remove("export");
    res.map(|_| out.to_string_lossy().to_string())
}

/// Shows an exported video in the file manager (used by "Open folder" after an export).
#[tauri::command]
fn export_reveal(app: AppHandle, path: String) -> CmdResult<()> {
    let p = std::path::PathBuf::from(&path);
    if p.extension().and_then(|e| e.to_str()) != Some("mp4") || !p.is_file() {
        return Err("that file does not exist".into());
    }
    app.opener()
        .reveal_item_in_dir(p)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn export_cancel(state: State<AppState>) {
    if let Some(n) = state.jobs.lock().unwrap().get("export") {
        n.notify_one();
    }
}

#[tauri::command]
fn export_tools(app: AppHandle) -> Value {
    let r = app.path().resource_dir().ok();
    json!({
        "ffmpeg": export::find_ffmpeg(r.as_deref()).map(|p| p.to_string_lossy().to_string()),
        "chromium": export::find_chromium(r.as_deref()).map(|p| p.to_string_lossy().to_string()),
    })
}

// ---------------------------------------------------------------- sandboxed clip documents

#[tauri::command]
fn clip_register(docs: State<SharedDocs>, html: String) -> CmdResult<String> {
    docs.lock().unwrap().put(html)
}

/// Lets clip documents show one library file of a project. Returns the token it is served under.
#[tauri::command]
fn media_register(
    state: State<AppState>,
    media: State<SharedMedia>,
    project: String,
    rel: String,
) -> CmdResult<String> {
    let path = projects::library_media_path(&state.paths.projects, &project, &rel)?;
    Ok(media.lock().unwrap().put(path))
}

fn media_response(
    media: &SharedMedia,
    token: &str,
    range: Option<&str>,
) -> tauri::http::Response<Vec<u8>> {
    // the lock is not held while the file is read
    let path = media.lock().unwrap().get(token).cloned();
    let empty = |status: u16| {
        tauri::http::Response::builder()
            .status(status)
            .body(Vec::new())
            .unwrap()
    };
    let Some(path) = path else {
        return empty(404);
    };
    let Ok(reply) = clipdoc::read_media(&path, range) else {
        return empty(404);
    };
    let mut b = tauri::http::Response::builder()
        .status(reply.status)
        .header("Content-Type", reply.mime)
        .header("Content-Length", reply.body.len())
        .header("Accept-Ranges", "bytes")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        // the clip document has an opaque origin, so to it this is another site
        .header("Cross-Origin-Resource-Policy", "cross-origin");
    if let Some(r) = reply.content_range {
        b = b.header("Content-Range", r);
    }
    b.body(reply.body).unwrap()
}

fn clip_response(docs: &SharedDocs, path: &str) -> tauri::http::Response<Vec<u8>> {
    let id = path.trim_start_matches('/').trim_end_matches(".html");
    let body = docs.lock().unwrap().get(id).cloned();
    let mut b = tauri::http::Response::builder()
        .header("Content-Security-Policy", CLIP_CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("Cross-Origin-Resource-Policy", "same-site");
    match body {
        Some(html) => {
            b = b.header("Content-Type", "text/html; charset=utf-8");
            b.status(200).body(html.into_bytes()).unwrap()
        }
        None => b.status(404).body(Vec::new()).unwrap(),
    }
}

// ---------------------------------------------------------------- app

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("clip", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            if let Some(token) = path.strip_prefix("/media/") {
                let token = token.to_string();
                let range = request
                    .headers()
                    .get("range")
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_string);
                // reading a video must not hold up the window
                tauri::async_runtime::spawn_blocking(move || {
                    let media = app.state::<SharedMedia>();
                    responder.respond(media_response(&media, &token, range.as_deref()));
                });
                return;
            }
            let resp = {
                let docs = app.state::<SharedDocs>();
                clip_response(&docs, &path)
            };
            responder.respond(resp);
        })
        .setup(|app| {
            let paths = Paths::resolve(app.handle());
            if let Err(e) = paths::migrate_shared(&paths.old_effects, &paths.effects, &paths.music)
            {
                eprintln!("the shared sounds were not moved: {e}");
            }
            paths.ensure();
            if !cfg!(debug_assertions) {
                if let Ok(res) = app.path().resource_dir() {
                    paths::seed_bundled_connectors(&res, &paths.connectors);
                }
            }
            let settings = Settings::load(&paths);
            let max = settings.max_parallel.clamp(1, HARD_MAX_PARALLEL);
            // Camera videos are served through the asset protocol, scoped to the projects folder only.
            let _ = app
                .asset_protocol_scope()
                .allow_directory(&paths.projects, true);
            // Shared sounds and music are played from their own folders.
            let _ = app
                .asset_protocol_scope()
                .allow_directory(&paths.effects, false);
            let _ = app
                .asset_protocol_scope()
                .allow_directory(&paths.music, false);
            app.manage(AppState {
                paths,
                settings: Mutex::new(settings),
                sem: Arc::new(Semaphore::new(max)),
                withheld: Mutex::new(0),
                jobs: Mutex::new(HashMap::new()),
                downloads: Mutex::new(HashMap::new()),
            });
            app.manage::<SharedDocs>(Mutex::new(DocStore::default()));
            app.manage::<SharedMedia>(Mutex::new(MediaStore::default()));
            // First start: fetch the default speech model once (a model the user deletes later is not fetched again).
            {
                let state = app.state::<AppState>();
                let mut s = state.settings.lock().unwrap();
                let engine =
                    export::find_whisper(app.path().resource_dir().ok().as_deref()).is_ok();
                let any = audio::CATALOG
                    .iter()
                    .any(|m| audio::is_downloaded(&state.paths.audio_models, m));
                if engine && !s.audio_default_fetched && !any {
                    s.audio_default_fetched = true;
                    let _ = s.save(&state.paths);
                    drop(s);
                    let _ = start_model_download(app.handle(), audio::DEFAULT_MODEL);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings_get,
            settings_set_max_parallel,
            settings_set_budget,
            settings_set_export_dir,
            audio_models_list,
            audio_model_download,
            audio_model_cancel,
            audio_model_delete,
            audio_model_select,
            audio_transcribe,
            video_transcribe,
            video_transcribe_cancel,
            env_set,
            env_delete,
            connectors_list,
            connector_enable,
            connector_disable,
            connector_describe,
            connector_run,
            connector_cancel,
            styles_list,
            brand_assets,
            style_save,
            projects_list,
            project_create,
            project_delete,
            project_read,
            project_write,
            project_exists,
            project_abs_path,
            project_list_scripts,
            project_remove_script,
            project_import_library,
            project_remove_library_file,
            effects_read,
            effects_write,
            events_read,
            events_write,
            effects_import,
            effects_abs_path,
            effects_preview,
            effects_remove,
            open_folder,
            clip_register,
            media_register,
            export_run,
            export_cancel,
            export_reveal,
            export_tools,
            motor_status,
            motor_set_enabled,
            motor_analyze,
            motor_cancel,
            motor_sound,
            sound_pcm,
            sound_stem_write,
            audio_loudness,
            camera_loudness,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Vlamaz Motion");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_folder_priority() {
        assert_eq!(
            pick_export_dir(Some("/a"), Some("/b")).as_deref(),
            Some("/a")
        );
        assert_eq!(pick_export_dir(None, Some("/b")).as_deref(), Some("/b"));
        assert_eq!(
            pick_export_dir(Some("  "), Some("/b")).as_deref(),
            Some("/b")
        );
        assert_eq!(pick_export_dir(None, None), None);
    }

    #[test]
    fn export_folder_must_be_absolute() {
        assert!(checked_export_dir("relative/dir").is_err());
        assert!(checked_export_dir("").is_err());
        let d = std::env::temp_dir().join(format!("vlamaz-exportdir-{}", std::process::id()));
        assert!(checked_export_dir(d.to_str().unwrap()).is_ok());
        assert!(d.is_dir());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn analysis_results_are_cached_as_json() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cache").join("video.faces.json");
        assert_eq!(read_cache(Some(&path)), None);
        write_cache(Some(&path), &json!({"faces": [1]}));
        assert_eq!(read_cache(Some(&path)), Some(json!({"faces": [1]})));
        std::fs::write(&path, "half a fi").unwrap();
        assert_eq!(read_cache(Some(&path)), None);
        write_cache(None, &json!({}));
        assert_eq!(read_cache(None), None);
    }

    #[test]
    fn only_result_and_error_end_a_job() {
        assert!(is_terminal_envelope(
            &json!({"kind":"event","event":{"type":"result","id":"j","text":"x"}})
        ));
        assert!(is_terminal_envelope(
            &json!({"kind":"event","event":{"type":"error","id":"j","kind":"internal","message":"m"}})
        ));
        for ev in ["progress", "delta", "usage"] {
            assert!(!is_terminal_envelope(
                &json!({"kind":"event","event":{"type":ev,"id":"j"}})
            ));
        }
        assert!(!is_terminal_envelope(&json!({"kind":"started"})));
        assert!(!is_terminal_envelope(
            &json!({"kind":"log","id":"j","text":"x"})
        ));
    }
}
