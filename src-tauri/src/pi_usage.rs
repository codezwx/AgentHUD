//! Cindy Pi JSONL. Only persist usage metadata, never messages or tool results.
use crate::{
    log_import::{DirectoryCache, Discovery},
    projects,
    session_usage::SessionSource,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, UNIX_EPOCH},
};

pub(crate) static SOURCE: SessionSource = SessionSource {
    name: "pi",
    present: has_local_data,
    open: read_db,
};
static LAST_IMPORT: Mutex<Option<Instant>> = Mutex::new(None);
const SCHEMA:&str="
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS files(file TEXT PRIMARY KEY,offset INTEGER,modified INTEGER,session TEXT,cwd TEXT);
CREATE TABLE IF NOT EXISTS events(
 id INTEGER PRIMARY KEY,file TEXT NOT NULL,event_key TEXT NOT NULL,session_id TEXT NOT NULL,
 started_at INTEGER NOT NULL,provider_id TEXT NOT NULL,model_id TEXT NOT NULL,
 input_tokens INTEGER NOT NULL,output_tokens INTEGER NOT NULL,cache_read_input_tokens INTEGER NOT NULL,
 cache_creation_input_tokens INTEGER NOT NULL,computed_total_tokens INTEGER NOT NULL,cwd TEXT,project_key TEXT,
 UNIQUE(event_key,file));
CREATE INDEX IF NOT EXISTS pi_time ON events(started_at);
CREATE INDEX IF NOT EXISTS pi_session ON events(session_id);
CREATE VIEW IF NOT EXISTS usage_total AS SELECT e.*,1 AS requests,0 AS reasoning_tokens,NULL AS duration_ms
 FROM events e WHERE e.id=(SELECT c.id FROM events c WHERE c.event_key=e.event_key ORDER BY c.file LIMIT 1);
CREATE VIEW IF NOT EXISTS model_usage AS SELECT *,id AS rowid FROM usage_total;
";
pub(crate) fn has_local_data() -> bool {
    !crate::cindy::pi_roots().is_empty()
}
pub(crate) fn path() -> Result<PathBuf, String> {
    Ok(crate::pricing::config_dir()?.join("cindy-pi.sqlite"))
}

pub(crate) fn import_incremental() -> Result<(), String> {
    refresh(false)
}

pub(crate) fn refresh(force: bool) -> Result<(), String> {
    let mut last = LAST_IMPORT.lock().unwrap_or_else(|e| e.into_inner());
    if !force && last.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
        return Ok(());
    }
    let roots = crate::cindy::pi_roots();
    if roots.is_empty() {
        *last = Some(Instant::now());
        return Ok(());
    }
    let dest = path()?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut conn = Connection::open(dest).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(3))
        .map_err(|e| e.to_string())?;
    static CACHE: DirectoryCache = Mutex::new(None);
    let mut scan = if force { Discovery::default() } else { Discovery::take(&CACHE) };
    import(&mut conn, &roots, &mut scan)?;
    scan.save(&CACHE);
    *last = Some(Instant::now());
    Ok(())
}

fn read_db() -> Result<Connection, String> {
    import_incremental()?;
    let path = path()?;
    if !path.is_file() {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
        return Ok(conn);
    }
    Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    cwd: Option<String>,
    timestamp: Option<String>,
    message: Option<Message>,
}
#[derive(Deserialize)]
struct Message {
    role: String,
    provider: Option<String>,
    model: Option<String>,
    usage: Option<Usage>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Usage {
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
}

fn progress(conn: &Connection) -> rusqlite::Result<HashMap<String, (u64, i64)>> {
    let mut stmt = conn.prepare("SELECT file,offset,modified FROM files")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?;
    rows.collect()
}

fn import(conn: &mut Connection, roots: &[PathBuf], scan: &mut Discovery) -> Result<usize, String> {
    conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
    // Pi files are independent even when names coincide across profiles.
    // Deduplication is by event key in usage_total, never by filename.
    scan.refresh_roots(roots, 4, "", false, |p| p.to_string_lossy().into_owned());
    let known = progress(conn).map_err(|e| e.to_string())?;
    let mut count = 0;
    for (file, _) in scan.jobs(|path| {
        if let Some(&(offset, modified)) = known.get(path.to_string_lossy().as_ref()) {
            // Directory timestamps cannot detect appends to a cold session.
            // Also revisit incomplete tails and same-length replacements.
            let meta = path.symlink_metadata().ok()?;
            let stamp = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
            if meta.len() == offset && stamp.map(|t| t.as_nanos() as i64) == Some(modified) {
                return None;
            }
        }
        Some((path, None))
    }) {
        import_file(conn, file).map_err(|e| e.to_string())?;
        count += 1;
    }
    Ok(count)
}

fn import_file(conn: &mut Connection, path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let file = path.to_string_lossy();
    let Ok(meta) = path.symlink_metadata() else {
        return Ok(());
    };
    if !meta.is_file() {
        return Ok(());
    }
    let modified = meta.modified()?.duration_since(UNIX_EPOCH)?.as_nanos() as i64;
    let (mut offset, prior, mut session, mut cwd): (u64, i64, String, Option<String>) = conn
        .query_row(
            "SELECT offset,modified,session,cwd FROM files WHERE file=?1",
            [file.as_ref()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?
        .unwrap_or_default();
    if offset == meta.len() && prior == modified {
        return Ok(());
    }
    let Ok(mut input) = fs::File::open(path) else {
        return Ok(());
    };
    let tx = conn.transaction()?;
    if offset >= meta.len() {
        tx.execute("DELETE FROM events WHERE file=?1", [file.as_ref()])?;
        offset = 0;
        session.clear();
        cwd = None;
    }
    input.seek(SeekFrom::Start(offset))?;
    let mut reader = BufReader::new(input);
    let mut line = Vec::new();
    loop {
        line.clear();
        let len = reader.read_until(b'\n', &mut line)?;
        if len == 0 {
            break;
        }
        let entry = serde_json::from_slice::<Entry>(&line);
        if entry.is_err() && !line.ends_with(b"\n") {
            break;
        }
        offset += len as u64;
        let Ok(entry) = entry else { continue };
        if entry.kind == "session" {
            session = entry.id;
            cwd = entry.cwd;
            continue;
        }
        if entry.kind != "message" || session.is_empty() {
            continue;
        }
        let Some(msg) = entry.message.filter(|m| m.role == "assistant") else {
            continue;
        };
        let (Some(u), Some(model), Some(ts)) = (msg.usage, msg.model, entry.timestamp) else {
            continue;
        };
        let Ok(time) = chrono::DateTime::parse_from_rfc3339(&ts) else {
            continue;
        };
        if [u.input, u.output, u.cache_read, u.cache_write]
            .iter()
            .any(|&n| n < 0)
        {
            continue;
        }
        // Pi reports uncached input separately. AgentHUD includes cache in prompt tokens.
        let Some(input) = u
            .input
            .checked_add(u.cache_read)
            .and_then(|n| n.checked_add(u.cache_write))
        else {
            continue;
        };
        let Some(total) = input.checked_add(u.output).filter(|n| *n > 0) else {
            continue;
        };
        let key = format!("{}:{}:{}", session, entry.id, time.timestamp_millis());
        tx.execute(
            "INSERT OR IGNORE INTO events(
                file,event_key,session_id,started_at,provider_id,model_id,
                input_tokens,output_tokens,cache_read_input_tokens,cache_creation_input_tokens,
                computed_total_tokens,cwd,project_key)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![
                file,
                key,
                session,
                time.timestamp_millis(),
                msg.provider.as_deref().unwrap_or("pi"),
                model,
                input,
                u.output,
                u.cache_read,
                u.cache_write,
                total,
                cwd,
                cwd.as_deref().and_then(projects::normalize_cwd)
            ],
        )?;
    }
    tx.execute(
        "INSERT OR REPLACE INTO files VALUES(?1,?2,?3,?4,?5)",
        params![file, offset, modified, session, cwd],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cindy_pi_imports_once_and_retries_incomplete_lines() {
        let dir = tempfile::tempdir().unwrap();
        let roots = [dir.path().to_owned()];
        let a = dir.path().join("a.jsonl");
        let header = r#"{"type":"session","id":"one","cwd":"/work/app"}"#;
        let row = r#"{"type":"message","timestamp":"2026-01-01T00:00:00Z","id":"a","message":{"role":"assistant","provider":"openai","model":"gpt-5","usage":{"input":10,"output":2,"cacheRead":50,"cacheWrite":5}}}"#;
        let data = format!("{header}\n{row}\n");
        fs::write(&a, &data).unwrap();
        fs::write(dir.path().join("copy.jsonl"), &data).unwrap();
        let b = dir.path().join("b.jsonl");
        let other = data.replace("one", "two");
        fs::write(&b, &other[..other.len() - 6]).unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        let mut scan = Discovery::default();
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 3);
        let totals = |db: &Connection| {
            db.query_row("SELECT count(*),sum(input_tokens),sum(computed_total_tokens) FROM model_usage WHERE project_key IS NOT NULL",[],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?))).unwrap()
        };
        assert_eq!(totals(&db), (1, 65, 67));
        fs::write(&b, other).unwrap();
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1);
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 0);
        assert_eq!(totals(&db), (2, 130, 134));
        crate::session_usage::stats_at(&db, 0, i64::MAX).unwrap();
        projects::project_snapshot_at(&db, projects::ProjectLayout::Inline, 0, i64::MAX).unwrap();
        let project = projects::normalize_cwd("/work/app").unwrap();
        let (count, rows) =
            crate::opencode::query_project_sessions_at(&db, &project, 0, i64::MAX, 0, 10).unwrap();
        assert_eq!((count, rows.len()), (2, 2));
        let window = crate::opencode::query_window_sessions_at(&db, 0, 10).unwrap();
        assert_eq!(window.sessions.len(), 2);
        fs::write(&b, header).unwrap();
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1);
        assert_eq!(totals(&db), (1, 65, 67));
    }

    #[test]
    fn cached_discovery_visits_only_changed_sessions_across_profiles() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let roots = [dir.path().join("Cindy"), dir.path().join("CindyGlobal")];
        let mut db = Connection::open_in_memory().unwrap();
        let mut scan = Discovery::default();
        let row = r#"{"type":"message","timestamp":"2026-01-01T00:00:00Z","id":"a","message":{"role":"assistant","model":"m","usage":{"input":1}}}"#;
        for (i, root) in roots.iter().enumerate() {
            fs::create_dir_all(root.join("nested")).unwrap();
            for n in 0..500 {
                let header = format!(r#"{{"type":"session","id":"{i}-{n}"}}"#);
                fs::write(
                    root.join(format!("nested/{n}.jsonl")),
                    format!("{header}\n{row}\n"),
                )
                .unwrap();
            }
        }
        let total = |db: &Connection| {
            db.query_row("SELECT SUM(input_tokens) FROM model_usage", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1000);
        assert_eq!(total(&db), 1000);
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 0);
        let cold = roots[0].join("nested/2.jsonl");
        let mut f = fs::OpenOptions::new().append(true).open(&cold).unwrap();
        writeln!(f, "{}", row.replace("\"a\"", "\"b\"")).unwrap();
        drop(f);
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1);
        assert_eq!(total(&db), 1001);
        let other = roots[1].join("nested/3.jsonl");
        let body = fs::read_to_string(&other).unwrap();
        fs::write(&other, body.replace("input\":1", "input\":8")).unwrap();
        fs::File::options()
            .write(true)
            .open(&other)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(60))
            .unwrap();
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1);
        assert_eq!(total(&db), 1008);
        let nested = roots[1].join("nested");
        fs::write(nested.join("new.jsonl"), body.replace("1-3\"", "new\"")).unwrap();
        assert_eq!(import(&mut db, &roots, &mut scan).unwrap(), 1);
        assert_eq!(total(&db), 1009);
    }
}
