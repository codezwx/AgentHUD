//! Read-only diagnostics. The remote check never posts a live frame or advances a sync cursor.
//! The fast path reads only this account's existing live cache, not logs or model data.
use super::super::SpeedHudConfig;
use super::{identity, Cache, Identity, CACHE};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, io::Read, time::Instant};

pub(super) const OFFICE_PROTOCOL: u16 = 1;
const KNOWN_SERVER: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Capabilities {
    server_revision: u32,
    sync_protocol: u16,
    live_protocol: u16,
    websocket: bool,
    task_counts: Option<bool>,
    task_rows: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    device_id: String,
    #[serde(flatten)]
    capabilities: Capabilities,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    status: &'static str,
    known_revision: u32,
    capabilities: Option<Capabilities>,
}

fn parse(body: &[u8], owner: &Identity) -> Result<Capabilities, &'static str> {
    let value: Envelope = serde_json::from_slice(body).map_err(|_| "invalid")?;
    if value.device_id != owner.id {
        return Err("identity");
    }
    let c = value.capabilities;
    if c.server_revision == 0
        || c.sync_protocol == 0
        || (c.task_rows == Some(true) && c.task_counts != Some(true))
        || (c.live_protocol == 0 && (c.websocket || c.task_counts == Some(true)))
    {
        return Err("invalid");
    }
    Ok(c)
}

fn read_server(owner: &Identity) -> Result<Capabilities, &'static str> {
    let url = tauri::Url::parse(&owner.base).map_err(|_| "invalid")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("invalid");
    }
    let client = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(3))
        .timeout(std::time::Duration::from_secs(6))
        .redirects(0)
        .build();
    let result = client
        .get(&format!("{}/sync/capabilities", owner.base))
        .set("Authorization", &format!("Bearer {}", owner.token))
        .set("Cache-Control", "no-cache")
        .call();
    let resp = match result {
        Ok(r) if r.status() == 200 => r,
        Err(ureq::Error::Status(401 | 403, _)) => return Err("unauthorized"),
        Err(ureq::Error::Status(404 | 405, _)) => return Err("unreported"),
        Err(ureq::Error::Status(429, _)) => return Err("busy"),
        Err(ureq::Error::Transport(_)) => return Err("offline"),
        _ => return Err("http"),
    };
    let mut body = Vec::new();
    resp.into_reader()
        .take(16385)
        .read_to_end(&mut body)
        .map_err(|_| "offline")?;
    if body.len() > 16384 {
        return Err("invalid");
    }
    parse(&body, owner)
}

fn report(owner: &Identity) -> Report {
    let result = read_server(owner);
    Report {
        status: result.as_ref().err().copied().unwrap_or("ok"),
        known_revision: KNOWN_SERVER,
        capabilities: result.ok(),
    }
}

#[tauri::command]
pub(crate) async fn sync_server_diagnostics() -> Result<Report, ()> {
    tauri::async_runtime::spawn_blocking(|| {
        let owner = identity().ok_or(())?;
        let result = report(&owner);
        if identity().as_ref() != Some(&owner) {
            return Err(());
        }
        Ok(result)
    })
    .await
    .map_err(|_| ())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PeerStatus {
    id: String,
    included: bool,
    protocol: Option<u16>,
    counts: bool,
    details: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Live {
    status: &'static str,
    age_ms: Option<u64>,
    sharing: bool,
    details: bool,
    peers: Vec<PeerStatus>,
}

fn snapshot(owner: &Identity, cfg: &SpeedHudConfig, cache: Option<&Cache>, now: Instant) -> Live {
    let mut result = Live {
        status: "disabled",
        age_ms: None,
        sharing: cfg.live_sync && cfg.live_tasks,
        details: cfg.live_sync && cfg.live_tasks && cfg.live_task_details,
        peers: vec![],
    };
    if !cfg.live_sync {
        return result;
    }
    result.status = "connecting";
    let Some(c) = cache.filter(|v| &v.owner == owner) else {
        return result;
    };
    result.status = c.status;
    if !matches!(c.status, "ws" | "http") {
        return result;
    }
    let age = now.saturating_duration_since(c.received).as_millis() as u64;
    result.age_ms = Some(age);
    if age > 3500 {
        result.status = "offline";
        return result;
    }
    let mut seen = HashSet::new();
    for p in &c.peers {
        if p.id.is_empty() || p.id == owner.id || age >= p.ttl_ms.min(15000) || !seen.insert(&p.id)
        {
            continue;
        }
        let included = cfg.speed_scope == "all"
            || (cfg.speed_scope == "selected" && cfg.speed_devices.contains(&p.id));
        let counts = included && result.sharing && p.frame.task_counts.is_some_and(|v| v.valid());
        result.peers.push(PeerStatus {
            id: p.id.clone(),
            included,
            protocol: p.frame.office_protocol.filter(|v| *v > 0),
            counts,
            details: counts
                && result.details
                && super::office::receive(&p.frame.task_rows, true).is_some(),
        });
    }
    result
}

#[tauri::command]
pub(crate) async fn sync_live_diagnostics() -> Result<Live, ()> {
    tauri::async_runtime::spawn_blocking(|| {
        let owner = identity().ok_or(())?;
        let cfg = super::super::load_speed_hud_config();
        let cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        Ok(snapshot(&owner, &cfg, cache.as_ref(), Instant::now()))
    })
    .await
    .map_err(|_| ())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;
    fn owner() -> Identity {
        Identity {
            base: "http://127.0.0.1".into(),
            id: "one".into(),
            token: "secret".into(),
            name: String::new(),
        }
    }
    #[test]
    fn capabilities_are_bound_and_allowlisted() {
        let mut body = json!({"deviceId":"one","serverRevision":1,"syncProtocol":15,"liveProtocol":1,"websocket":true,"taskCounts":true,"taskRows":true,"extra":"private"});
        let data = parse(&serde_json::to_vec(&body).unwrap(), &owner())
            .ok()
            .unwrap();
        assert!(!serde_json::to_string(&data).unwrap().contains("private"));
        body["deviceId"] = json!("someone");
        assert_eq!(
            parse(&serde_json::to_vec(&body).unwrap(), &owner()).err(),
            Some("identity")
        );
        body["deviceId"] = json!("one");
        body["taskCounts"] = json!(false);
        assert!(parse(&serde_json::to_vec(&body).unwrap(), &owner()).is_err());
        assert!(parse(b"<html>OK</html>", &owner()).is_err());
    }
    #[test]
    fn peers_expire_and_respect_sharing() {
        let now = Instant::now();
        let peer = serde_json::from_value(json!({"id":"two","name":"hidden","ttlMs":3000,"frame":{
            "models":[],"sessions":1,"streams":0,"samples":0,"latencySum":0,"officeProtocol":1,
            "taskCounts":{"waiting":0,"done":0,"errors":0,"interrupted":0},"taskRows":[]}}))
        .unwrap();
        let c = Cache {
            owner: owner(),
            received: now,
            peers: vec![peer],
            status: "ws",
        };
        let mut cfg = SpeedHudConfig {
            live_sync: true,
            speed_scope: "all".into(),
            ..Default::default()
        };
        let check = |cfg: &SpeedHudConfig| snapshot(&owner(), cfg, Some(&c), now);
        assert!(!check(&cfg).peers[0].counts);
        cfg.live_tasks = true;
        cfg.live_task_details = true;
        assert!(check(&cfg).peers[0].details);
        cfg.speed_scope = "local".into();
        assert!(!check(&cfg).peers[0].details);
        assert!(
            snapshot(&owner(), &cfg, Some(&c), now + Duration::from_secs(3))
                .peers
                .is_empty()
        );
        assert_eq!(
            snapshot(&owner(), &cfg, Some(&c), now + Duration::from_secs(4)).status,
            "offline"
        );
        let mut other = owner();
        other.token = "different".into();
        assert!(snapshot(&other, &cfg, Some(&c), now).peers.is_empty());
        assert!(!serde_json::to_string(&check(&cfg))
            .unwrap()
            .contains("hidden"));
    }

    #[test]
    fn partial_upgrade_does_not_assume_support() {
        let v = json!({"deviceId":"one","serverRevision":1,"syncProtocol":15,"liveProtocol":1,
            "websocket":false,"taskCounts":null,"taskRows":null});
        let c = parse(&serde_json::to_vec(&v).unwrap(), &owner())
            .ok()
            .unwrap();
        assert_eq!(c.task_rows, None);
        assert_eq!(c.task_counts, None);
    }

    #[test]
    #[ignore = "requires a disposable loopback server"]
    fn loopback_diagnostics() {
        let port = std::env::var("AGENTHUD_TEST_PORT")
            .unwrap()
            .parse::<u16>()
            .unwrap();
        let mut client = Identity {
            base: format!("http://127.0.0.1:{port}"),
            id: std::env::var("AGENTHUD_TEST_ID").unwrap(),
            token: std::env::var("AGENTHUD_TEST_TOKEN").unwrap(),
            name: String::new(),
        };
        let result = report(&client);
        assert_eq!(result.status, "ok");
        println!("TEST_STATE {}", serde_json::to_string(&result).unwrap());
        let capabilities = result.capabilities.unwrap();
        assert_eq!(capabilities.server_revision, KNOWN_SERVER);
        assert_eq!(capabilities.sync_protocol, 15);
        assert_eq!(capabilities.live_protocol, 1);
        assert!(
            capabilities.websocket
                && capabilities.task_rows == Some(true)
                && capabilities.task_counts == Some(true)
        );
        client.token = "invalid-test-only".into();
        assert_eq!(report(&client).status, "unauthorized");
    }

    #[test]
    #[ignore = "explicit local device check, GET and first live snapshot only"]
    fn registered_server_diagnostics() {
        let local = identity().expect("enabled local registration");
        let output = report(&local);
        println!("SERVER_STATE {}", serde_json::to_string(&output).unwrap());
        assert!(matches!(output.status, "ok" | "unreported"));
        let cfg = super::super::super::load_speed_hud_config();
        if !cfg.live_sync {
            return;
        }
        tauri::async_runtime::block_on(async {
            use super::super::{connect, Reply};
            use futures_util::StreamExt;
            let mut sock = connect(&local).await.expect("ws");
            let msg = tokio::time::timeout(Duration::from_secs(5), sock.next())
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            let reply: Reply = serde_json::from_slice(&msg.into_data()).unwrap();
            assert!(reply.device_id == local.id && reply.version == 1 && reply.websocket);
            let now = Instant::now();
            let c = Cache {
                owner: local.clone(),
                status: "ws",
                received: now,
                peers: reply.peers,
            };
            let v = snapshot(&local, &cfg, Some(&c), now);
            println!(
                "LIVE_STATE {} {} {} {}",
                v.status,
                v.sharing,
                v.details,
                v.peers.len()
            );
            let _ = sock.close(None).await;
        });
    }
}
