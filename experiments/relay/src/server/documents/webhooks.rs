//! Signed, bounded, at-least-once webhook delivery. Emitting durably enqueues into the
//! [`Outbox`] and never awaits network I/O or a room lock: a full endpoint refuses (and counts)
//! the new event instead of applying backpressure or evicting an acknowledged one.
use super::{
    config::{Endpoint, Webhooks as Settings},
    outbox::{self, Action, Attempt, Next, Outbox, Outcome},
};
use crate::{Error, Result, credentials};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fmt::Write as _,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Notify, watch},
};

/// Request header carrying `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`.
pub const WEBHOOK_SIGNATURE_HEADER: &str = "x-breditor-signature";
const MAX_LOG: usize = 512;

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0_u8; 64];
    if key.len() > 64 {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|b| b ^ 0x36));
    inner.update(message);
    let inner = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(block.map(|b| b ^ 0x5c));
    outer.update(inner);
    outer.finalize().into()
}
fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(out, "{b:02x}");
    }
    out
}
fn signed_payload(timestamp: u64, body: &[u8]) -> Vec<u8> {
    let mut payload = format!("{timestamp}.").into_bytes();
    payload.extend_from_slice(body);
    payload
}
/// Compute the signature header value for one delivery attempt.
#[must_use]
pub fn sign_webhook(secret: &[u8], timestamp: u64, body: &[u8]) -> String {
    format!("t={timestamp},v1={}", hex(&hmac_sha256(secret, &signed_payload(timestamp, body))))
}
/// Verify a received webhook: exact HMAC over `"<t>.<raw body>"` and `|now - t| <= tolerance`.
/// Receivers should additionally remember `x-breditor-webhook-id` values for the tolerance window
/// to drop replays of a still-fresh delivery. Comparison is constant-time over the digest.
#[must_use]
pub fn verify_webhook_signature(
    secret: &[u8],
    header: &str,
    body: &[u8],
    now_unix: u64,
    tolerance_seconds: u64,
) -> bool {
    let mut timestamp = None;
    let mut signatures = Vec::new();
    for part in header.split(',') {
        match part.trim().split_once('=') {
            Some(("t", value)) if timestamp.is_none() => timestamp = value.parse::<u64>().ok(),
            Some(("v1", value)) => signatures.push(value),
            _ => {}
        }
    }
    let Some(timestamp) = timestamp else { return false };
    if now_unix.abs_diff(timestamp) > tolerance_seconds {
        return false;
    }
    let expected = hex(&hmac_sha256(secret, &signed_payload(timestamp, body)));
    signatures.iter().any(|candidate| {
        candidate.len() == expected.len()
            && candidate.bytes().zip(expected.bytes()).fold(0_u8, |acc, (a, b)| acc | (a ^ b)) == 0
    })
}
pub(super) fn now_unix() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}
fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}
/// Jitter only: an entropy failure degrades to the undithered upper delay, never to an error.
fn random_word() -> u64 {
    let mut bytes = [0_u8; 8];
    getrandom::fill(&mut bytes).map_or(u64::MAX, |()| u64::from_le_bytes(bytes))
}

/// One retained delivery-log entry. Never contains the secret or the document content.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DeliveryRecord {
    delivery: String,
    endpoint: String,
    event: String,
    attempt: u32,
    outcome: &'static str,
    status: Option<u16>,
    at: u64,
}
type Log = Arc<Mutex<VecDeque<DeliveryRecord>>>;

#[derive(Clone)]
pub(super) struct Webhooks {
    endpoints: Arc<Vec<(Arc<Endpoint>, Arc<Notify>)>>,
    outbox: Arc<Mutex<Outbox>>,
    log: Log,
}
/// Owned by the document server: dropping it stops every endpoint worker, which releases the
/// outbox lock once in-flight work unwinds.
pub(super) struct Workers {
    _stop: watch::Sender<()>,
}
fn locked(outbox: &Mutex<Outbox>) -> Result<std::sync::MutexGuard<'_, Outbox>> {
    outbox.lock().map_err(|_| Error::NeedsRecovery)
}
async fn with_outbox<T: Send + 'static>(
    outbox: &Arc<Mutex<Outbox>>,
    f: impl FnOnce(&mut Outbox) -> Result<T> + Send + 'static,
) -> Result<T> {
    let outbox = outbox.clone();
    tokio::task::spawn_blocking(move || f(&mut *locked(&outbox)?))
        .await
        .map_err(|_| Error::NeedsRecovery)?
}

impl Webhooks {
    /// Open the outbox and start one sequential worker per endpoint. Must run inside a Tokio
    /// runtime. A durable outbox lives in `directory/webhook-outbox`; it is created only when an
    /// endpoint is configured, but an existing one is always reopened so that nothing it holds
    /// is stranded unseen.
    pub(super) fn start(settings: &Settings, directory: &Path) -> Result<(Self, Workers)> {
        let durable = settings.durable
            && (!settings.endpoints.is_empty()
                || std::fs::symlink_metadata(directory.join(outbox::DIRECTORY)).is_ok());
        let limits = outbox::Limits {
            capacity: settings.queue_capacity,
            max_bytes: settings.outbox_max_bytes,
            max_attempts: settings.max_attempts,
            max_age_millis: u64::try_from(settings.max_age.as_millis()).unwrap_or(u64::MAX),
            retry_base_millis: u64::try_from(settings.retry_base.as_millis()).unwrap_or(u64::MAX),
        };
        let outbox = Arc::new(Mutex::new(Outbox::open(
            durable.then_some(directory),
            settings.endpoints.iter().map(|e| e.id.clone()),
            limits,
            now_millis(),
        )?));
        let log: Log = Arc::new(Mutex::new(VecDeque::new()));
        let (stop, stopped) = watch::channel(());
        let mut endpoints = Vec::new();
        for endpoint in &settings.endpoints {
            let endpoint = Arc::new(endpoint.clone());
            let wake = Arc::new(Notify::new());
            tokio::spawn(worker(
                endpoint.clone(),
                wake.clone(),
                outbox.clone(),
                settings.clone(),
                log.clone(),
                stopped.clone(),
            ));
            endpoints.push((endpoint, wake));
        }
        Ok((Self { endpoints: Arc::new(endpoints), outbox, log }, Workers { _stop: stop }))
    }
    pub(super) fn active(&self) -> bool {
        !self.endpoints.is_empty()
    }
    pub(super) fn wants(&self, event: &str) -> bool {
        self.endpoints.iter().any(|(endpoint, _)| endpoint.events.contains(event))
    }
    /// Durably enqueue one event. Returns only after the outbox record is synced (or refused);
    /// never awaits network I/O or a room lock. Payloads carry identifiers, never document
    /// content. Refusals are counted in the outbox status and logged as `refused`.
    /// # Errors
    /// Entropy, serialization and storage failures; the event is then refused for every
    /// endpoint.
    pub(super) async fn emit(&self, event: &str, room: &str, data: &Value) -> Result<()> {
        let targets: Vec<String> = self
            .endpoints
            .iter()
            .filter(|(endpoint, _)| endpoint.events.contains(event))
            .map(|(endpoint, _)| endpoint.id.clone())
            .collect();
        if targets.is_empty() {
            return Ok(());
        }
        let id = credentials::issue()?;
        let body = serde_json::to_string(&json!({
            "format": "breditor/relay-webhook",
            "formatVersion": 1,
            "id": id,
            "event": event,
            "occurredAt": now_unix(),
            "room": room,
            "data": data,
        }))?;
        let (event_name, room_name, delivery) = (event.to_owned(), room.to_owned(), id.clone());
        let all = targets.clone();
        let admission = with_outbox(&self.outbox, move |outbox| {
            outbox.enqueue(&delivery, &event_name, &room_name, body, &all, now_millis())
        })
        .await;
        let admission = match admission {
            Ok(admission) => admission,
            Err(error) => {
                for endpoint in &targets {
                    record(&self.log, &id, endpoint, event, 0, "refused", None);
                }
                return Err(error);
            }
        };
        for endpoint in &admission.refused {
            record(&self.log, &id, endpoint, event, 0, "refused", None);
        }
        self.wake(&admission.accepted);
        Ok(())
    }
    fn wake(&self, endpoints: &[String]) {
        for (endpoint, wake) in self.endpoints.iter() {
            if endpoints.contains(&endpoint.id) {
                wake.notify_one();
            }
        }
    }
    /// The bounded attempt log, the outbox summary and the oldest dead letters.
    /// # Errors
    /// A poisoned outbox or a failed blocking task.
    pub(super) async fn deliveries(&self) -> Result<Value> {
        let (status, dead) =
            with_outbox(&self.outbox, |outbox| Ok((outbox.status(), outbox.dead_letters())))
                .await?;
        // The attempt log's mutex is never held across I/O.
        let log: Vec<DeliveryRecord> =
            self.log.lock().map(|log| log.iter().cloned().collect()).unwrap_or_default();
        Ok(json!({"kind":"deliveries","deliveries":log,"outbox":status,"deadLetters":dead}))
    }
    /// One page of dead letters, oldest first (see [`super::outbox::Outbox::dead_letter_page`]).
    /// # Errors
    /// A poisoned outbox or a failed blocking task.
    pub(super) async fn dead_letter_page(
        &self,
        after: Option<super::outbox::DeadLetterPosition>,
        limit: usize,
    ) -> Result<(Vec<Value>, Option<super::outbox::DeadLetterPosition>, usize)> {
        with_outbox(&self.outbox, move |outbox| Ok(outbox.dead_letter_page(after.as_ref(), limit)))
            .await
    }
    /// Durably retry or discard dead letters, then wake the affected workers.
    /// # Errors
    /// Storage failures; nothing is then changed.
    pub(super) async fn administer(
        &self,
        action: Action,
        items: Vec<(String, String)>,
    ) -> Result<Vec<Value>> {
        let results = with_outbox(&self.outbox, move |outbox| {
            outbox.administer(action, &items, now_millis())
        })
        .await?;
        let retried: Vec<String> = results
            .iter()
            .filter(|r| r["result"] == "retried")
            .filter_map(|r| r["endpoint"].as_str().map(String::from))
            .collect();
        self.wake(&retried);
        Ok(results)
    }
}
fn record(
    log: &Mutex<VecDeque<DeliveryRecord>>,
    delivery: &str,
    endpoint: &str,
    event: &str,
    attempt: u32,
    outcome: &'static str,
    status: Option<u16>,
) {
    if let Ok(mut log) = log.lock() {
        if log.len() >= MAX_LOG {
            log.pop_front();
        }
        log.push_back(DeliveryRecord {
            delivery: delivery.into(),
            endpoint: endpoint.into(),
            event: event.into(),
            attempt,
            outcome,
            status,
            at: now_unix(),
        });
    }
}
/// One endpoint, one attempt at a time, strictly in outbox sequence order.
async fn worker(
    endpoint: Arc<Endpoint>,
    wake: Arc<Notify>,
    outbox: Arc<Mutex<Outbox>>,
    settings: Settings,
    log: Log,
    mut stop: watch::Receiver<()>,
) {
    loop {
        // Every outbox access, even this read, runs on the blocking pool: the mutex may be held
        // across an fsync, which must never stall a runtime thread.
        let id = endpoint.id.clone();
        let Ok(next) = with_outbox(&outbox, move |o| Ok(o.next(&id, now_millis()))).await else {
            return;
        };
        let attempt = match next {
            Next::Ready(attempt) => attempt,
            Next::Wait(until) => {
                let delay = Duration::from_millis(until.saturating_sub(now_millis()));
                tokio::select! {
                    _ = stop.changed() => return,
                    () = wake.notified() => {}
                    () = tokio::time::sleep(delay) => {}
                }
                continue;
            }
            Next::Idle => {
                tokio::select! {
                    _ = stop.changed() => return,
                    () = wake.notified() => {}
                }
                continue;
            }
        };
        let status = tokio::select! {
            _ = stop.changed() => return,
            posted = tokio::time::timeout(settings.timeout, post(&endpoint, &attempt)) => {
                posted.ok().and_then(std::result::Result::ok)
            }
        };
        let (sequence, id) = (attempt.sequence, endpoint.id.clone());
        let random = random_word();
        let completed = with_outbox(&outbox, move |outbox| {
            outbox.complete(sequence, &id, status, now_millis(), random)
        })
        .await;
        let outcome = match completed {
            Ok(Outcome::Delivered) => "delivered",
            Ok(Outcome::Retrying { .. }) => "retrying",
            Ok(Outcome::DeadLettered) => "abandoned",
            Ok(Outcome::Gone) => "discarded",
            Err(_) => "unrecorded",
        };
        record(&log, &attempt.id, &endpoint.id, &attempt.event, attempt.number, outcome, status);
        if completed.is_err() {
            // The outbox could not record the result: the delivery stays pending and is retried
            // later (a possible duplicate with the same delivery id), never lost.
            tokio::select! {
                _ = stop.changed() => return,
                () = tokio::time::sleep(settings.retry_base.max(Duration::from_secs(1))) => {}
            }
        }
    }
}
/// Minimal HTTP/1.1 POST with `Connection: close`; only the status line is read (bounded).
async fn post(endpoint: &Endpoint, attempt: &Attempt) -> std::io::Result<u16> {
    let host = endpoint.host.trim_start_matches('[').trim_end_matches(']');
    let mut stream = tokio::net::TcpStream::connect((host, endpoint.port)).await?;
    let body = attempt.body.as_bytes();
    let signature = sign_webhook(&endpoint.secret, now_unix(), body);
    let head = format!(
        "POST {} HTTP/1.1\r\nhost: {}:{}\r\nuser-agent: breditor-relay-webhook/1\r\n\
         content-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\
         x-breditor-webhook-id: {}\r\nx-breditor-webhook-event: {}\r\n\
         x-breditor-webhook-attempt: {}\r\n{WEBHOOK_SIGNATURE_HEADER}: {signature}\r\n\r\n",
        endpoint.path,
        endpoint.host,
        endpoint.port,
        body.len(),
        attempt.id,
        attempt.event,
        attempt.number,
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    let mut response = Vec::with_capacity(256);
    let mut buffer = [0_u8; 512];
    while !response.windows(2).any(|w| w == b"\r\n") {
        let read = stream.read(&mut buffer).await?;
        if read == 0 || response.len() > 8 * 1024 {
            break;
        }
        response.extend_from_slice(&buffer[..read]);
    }
    let line = String::from_utf8_lossy(&response);
    line.split_whitespace()
        .nth(1)
        .filter(|_| line.starts_with("HTTP/1."))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| std::io::Error::other("malformed webhook response"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hmac_matches_rfc4231_and_signatures_verify_within_the_window() {
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        let long_key = [0xaa_u8; 131];
        assert_eq!(
            hex(&hmac_sha256(&long_key, b"Test Using Larger Than Block-Size Key - Hash Key First")),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
        let header = sign_webhook(b"secret", 1_000, b"{}");
        assert!(verify_webhook_signature(b"secret", &header, b"{}", 1_200, 300));
        assert!(!verify_webhook_signature(b"secret", &header, b"{}", 1_400, 300));
        assert!(!verify_webhook_signature(b"other", &header, b"{}", 1_000, 300));
        assert!(!verify_webhook_signature(b"secret", &header, b"{ }", 1_000, 300));
        assert!(!verify_webhook_signature(b"secret", "v1=00", b"{}", 1_000, 300));
    }
}
