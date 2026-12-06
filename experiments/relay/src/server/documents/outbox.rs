//! Crash-safe, bounded webhook outbox: the acknowledged delivery state of one document server.
//!
//! Layout under `ROOMS_DIR/webhook-outbox/` (mode 0700): `lock` (held with an exclusive advisory
//! lock for the owner's lifetime, so two relays never share one outbox), `outbox.wal` (0600) and,
//! only while compacting, `outbox.compacting`.
//!
//! `outbox.wal` is a sequence of frames: a 4-byte big-endian payload length, the 32-byte SHA-256
//! of the payload, then the payload, one JSON [`Record`]. The first record is the header. Every
//! append is written and synced before the call returns, so an event whose enqueue returned `Ok`
//! survives a crash; in-memory state changes only after its record is durable. Open treats a
//! final frame that is incomplete or fails its checksum, or a trailing all-zero region, as a torn
//! write: it truncates it and syncs. A bad frame followed by other bytes, or a checksummed record
//! that does not replay, is corruption and refuses to open.
//!
//! Compaction writes a snapshot of the live entries to `outbox.compacting`, syncs it, renames it
//! over `outbox.wal` and syncs the directory, so a crash leaves either the old or the new complete
//! log (a stale stage is removed on open). It runs on open, whenever the log grows past twice the
//! live bytes plus a fixed slack, and before an append would pass the file budget. A failed append
//! is never followed by further bytes in the same file: the next mutation first compacts the
//! acknowledged in-memory state into a fresh file.
//!
//! The outbox never reads a clock or entropy: every transition takes `now` (Unix milliseconds) and
//! a random word from its caller.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

/// Directory, relative to the document server's room directory, holding the durable outbox.
pub(super) const DIRECTORY: &str = "webhook-outbox";
const WAL: &str = "outbox.wal";
const COMPACTING: &str = "outbox.compacting";
const LOCK: &str = "lock";
const FORMAT: &str = "breditor/relay-webhook-outbox";
const FRAME_HEADER: u64 = 36;
/// Largest admitted event body. Payloads carry identifiers and revisions only.
pub(super) const MAX_BODY: usize = 64 * 1024;
/// A record carries at most one body (whose JSON string escaping at most doubles it) and the
/// per-endpoint state of at most 16 endpoints.
const MAX_RECORD: u64 = 2 * MAX_BODY as u64 + 64 * 1024;
/// Hard ceiling on a log this build will read, whatever the configured byte budget.
const MAX_FILE: u64 = 2 * 256 * 1024 * 1024 + 2 * 1024 * 1024;
const COMPACT_SLACK: u64 = 256 * 1024;
/// Upper bound of one retry delay before jitter.
pub(super) const MAX_BACKOFF_MILLIS: u64 = 300_000;
/// A dead letter's place in the listing order: its durable sequence and endpoint id.
pub(super) type DeadLetterPosition = (u64, String);
/// Dead letters listed by [`Outbox::dead_letters`]; the total is reported separately. Also the
/// largest page of [`Outbox::dead_letter_page`] and the largest retry/discard request.
pub(super) const MAX_LISTED_DEAD_LETTERS: usize = 256;

/// Static budgets, compiled from the `webhooks` configuration.
#[derive(Clone, Debug)]
pub(super) struct Limits {
    /// Live (pending or dead-lettered) deliveries per endpoint.
    pub capacity: usize,
    /// Total live entry bytes (their snapshot frame sizes).
    pub max_bytes: u64,
    pub max_attempts: u32,
    pub max_age_millis: u64,
    pub retry_base_millis: u64,
}

/// Durable per-endpoint delivery state of one event.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Target {
    /// Attempts ever made (the next `x-breditor-webhook-attempt` is this plus one).
    attempts: u32,
    /// Attempts in the current round; an administrator retry starts a new round.
    round_attempts: u32,
    round_started: u64,
    not_before: u64,
    last_status: Option<u16>,
    dead_at: Option<u64>,
    dead_reason: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Record {
    Header {
        format: String,
        format_version: u32,
        next_sequence: u64,
    },
    Enqueued {
        sequence: u64,
        id: String,
        event: String,
        room: String,
        enqueued_at: u64,
        body: String,
        targets: BTreeMap<String, Target>,
    },
    Updated {
        sequence: u64,
        endpoint: String,
        target: Target,
    },
    Removed {
        sequence: u64,
        endpoint: String,
        delivered: bool,
    },
}

struct Entry {
    id: String,
    event: String,
    room: String,
    enqueued_at: u64,
    body: Arc<str>,
    targets: BTreeMap<String, Target>,
    bytes: u64,
}
impl Entry {
    fn snapshot(&self, sequence: u64) -> Record {
        Record::Enqueued {
            sequence,
            id: self.id.clone(),
            event: self.event.clone(),
            room: self.room.clone(),
            enqueued_at: self.enqueued_at,
            body: self.body.to_string(),
            targets: self.targets.clone(),
        }
    }
}

struct Storage {
    directory: PathBuf,
    file: File,
    bytes: u64,
    /// A write or sync failed: the file's tail is uncertain, so the next mutation compacts.
    uncertain: bool,
    _lock: File,
}

/// What an endpoint worker should do next.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Next {
    Ready(Attempt),
    /// The endpoint's oldest pending delivery is backing off until this Unix millisecond.
    Wait(u64),
    Idle,
}
/// One attempt to post. `id` and `body` are identical on every attempt and after restarts.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Attempt {
    pub sequence: u64,
    pub id: String,
    pub event: String,
    pub body: Arc<str>,
    pub number: u32,
}
/// Durable result of one attempt.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    Delivered,
    Retrying {
        not_before: u64,
    },
    DeadLettered,
    /// An administrator discarded the delivery while the attempt was in flight.
    Gone,
}
/// Per-endpoint result of one enqueue. A refused endpoint never saw the event acknowledged.
#[derive(Debug, Default)]
pub(super) struct Admission {
    pub accepted: Vec<String>,
    pub refused: Vec<String>,
}
#[derive(Clone, Copy, Debug)]
pub(super) enum Action {
    Retry,
    Discard,
}

/// The acknowledged delivery state, optionally backed by the on-disk log.
pub(super) struct Outbox {
    storage: Option<Storage>,
    limits: Limits,
    endpoints: BTreeSet<String>,
    next_sequence: u64,
    entries: BTreeMap<u64, Entry>,
    live_bytes: u64,
    refused: u64,
    recovered: u64,
    compactions: u64,
}

fn private(options: &mut OpenOptions) -> &mut OpenOptions {
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(options, 0o600);
    options
}
fn sync_directory(directory: &Path) -> Result<()> {
    File::open(directory)?.sync_all()?;
    Ok(())
}
fn regular_or_absent(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok(true),
        Ok(_) => Err(Error::Contract("webhook outbox entry must be a regular file")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}
fn frame(record: &Record) -> Result<Vec<u8>> {
    let payload = serde_json::to_vec(record)?;
    let length = u32::try_from(payload.len())
        .ok()
        .filter(|&length| u64::from(length) <= MAX_RECORD)
        .ok_or(Error::Contract("webhook outbox record budget"))?;
    let digest: [u8; 32] = Sha256::digest(&payload).into();
    let mut out = Vec::with_capacity(payload.len() + 36);
    out.extend_from_slice(&length.to_be_bytes());
    out.extend_from_slice(&digest);
    out.extend_from_slice(&payload);
    Ok(out)
}
fn all_zero(reader: &mut impl Read, mut remaining: u64) -> Result<bool> {
    let mut buffer = [0_u8; 8192];
    while remaining > 0 {
        let take = usize::try_from(remaining.min(8192)).unwrap_or(8192);
        reader.read_exact(&mut buffer[..take])?;
        if buffer[..take].iter().any(|&b| b != 0) {
            return Ok(false);
        }
        remaining -= take as u64;
    }
    Ok(true)
}
/// Read every complete frame; returns the records and the length of the valid prefix.
fn scan(file: &mut File, length: u64) -> Result<(Vec<Record>, u64)> {
    let mut reader = BufReader::new(file);
    let mut records = Vec::new();
    let mut at = 0;
    while at < length {
        let remaining = length - at;
        if remaining < FRAME_HEADER {
            return Ok((records, at));
        }
        let mut header = [0_u8; 36];
        reader.read_exact(&mut header)?;
        let size = u64::from(u32::from_be_bytes([header[0], header[1], header[2], header[3]]));
        if FRAME_HEADER + size > remaining {
            // An incomplete final frame: the write that produced it was never acknowledged.
            return Ok((records, at));
        }
        if size > MAX_RECORD {
            return Err(Error::Contract("webhook outbox frame"));
        }
        let mut payload = vec![0_u8; usize::try_from(size).map_err(|_| Error::Contract("frame"))?];
        reader.read_exact(&mut payload)?;
        let digest: [u8; 32] = Sha256::digest(&payload).into();
        if digest[..] != header[4..] {
            // Torn only when nothing but zeros (unwritten preallocated blocks) follows; otherwise
            // acknowledged bytes sit after a damaged frame and the log refuses.
            if all_zero(&mut reader, remaining - FRAME_HEADER - size)? {
                return Ok((records, at));
            }
            return Err(Error::Contract("webhook outbox checksum"));
        }
        records.push(serde_json::from_slice(&payload)?);
        at += FRAME_HEADER + size;
    }
    Ok((records, at))
}

/// Retry delay after the `round_attempt`-th failure of a round: `base · 2^(n−1)` capped at
/// [`MAX_BACKOFF_MILLIS`], then "equal jitter" — uniformly in `[d/2, d]` from `random`.
pub(super) fn backoff_millis(base: u64, round_attempt: u32, random: u64) -> u64 {
    let exponent = round_attempt.saturating_sub(1).min(32);
    let delay = base.saturating_mul(1_u64 << exponent).min(MAX_BACKOFF_MILLIS);
    let half = delay / 2;
    half + random % (delay - half + 1)
}

impl Outbox {
    /// Open (or create) the outbox. `directory: None` keeps state in memory only.
    /// # Errors
    /// Rejects a non-directory or non-regular outbox entry, a held lock, corruption, logs larger
    /// than [`MAX_FILE`], and I/O failures.
    pub(super) fn open(
        directory: Option<&Path>,
        endpoints: impl IntoIterator<Item = String>,
        limits: Limits,
        now: u64,
    ) -> Result<Self> {
        let mut outbox = Self {
            storage: None,
            limits,
            endpoints: endpoints.into_iter().collect(),
            next_sequence: 0,
            entries: BTreeMap::new(),
            live_bytes: 0,
            refused: 0,
            recovered: 0,
            compactions: 0,
        };
        let Some(parent) = directory else { return Ok(outbox) };
        let directory = parent.join(DIRECTORY);
        match fs::symlink_metadata(&directory) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Err(Error::Contract("webhook outbox directory")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let mut builder = fs::DirBuilder::new();
                #[cfg(unix)]
                std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
                builder.create(&directory)?;
                sync_directory(parent)?;
            }
            Err(e) => return Err(e.into()),
        }
        regular_or_absent(&directory.join(LOCK))?;
        let lock = private(OpenOptions::new().read(true).write(true).create(true))
            .open(directory.join(LOCK))?;
        lock.try_lock().map_err(|e| match e {
            std::fs::TryLockError::WouldBlock => Error::Locked,
            std::fs::TryLockError::Error(e) => Error::Io(e),
        })?;
        let stage = directory.join(COMPACTING);
        if regular_or_absent(&stage)? {
            // Never renamed into place, so it was never acknowledged state.
            fs::remove_file(&stage)?;
        }
        let wal = directory.join(WAL);
        regular_or_absent(&wal)?;
        let mut file =
            private(OpenOptions::new().read(true).write(true).create(true)).open(&wal)?;
        let length = file.metadata()?.len();
        if length > MAX_FILE {
            return Err(Error::Contract("webhook outbox file budget"));
        }
        let (records, valid) = scan(&mut file, length)?;
        if valid < length {
            file.set_len(valid)?;
            file.sync_all()?;
        }
        outbox.replay(records)?;
        for entry in outbox.entries.values_mut() {
            for (endpoint, target) in &mut entry.targets {
                if target.dead_at.is_some() {
                    continue;
                }
                if outbox.endpoints.contains(endpoint) {
                    // A restart resumes immediately; attempt counts and the round age persist.
                    target.not_before = now;
                    outbox.recovered += 1;
                } else {
                    target.dead_at = Some(now);
                    target.dead_reason = Some("endpointRemoved".into());
                }
            }
        }
        outbox.storage =
            Some(Storage { directory, file, bytes: valid, uncertain: false, _lock: lock });
        // Normalizes the log (and persists the recovery decisions above) before any new append.
        outbox.compact()?;
        Ok(outbox)
    }

    fn replay(&mut self, records: Vec<Record>) -> Result<()> {
        let corrupt = || Error::Contract("webhook outbox record");
        let mut records = records.into_iter();
        match records.next() {
            None => return Ok(()),
            Some(Record::Header { format, format_version: 1, next_sequence })
                if format == FORMAT =>
            {
                self.next_sequence = next_sequence;
            }
            Some(_) => return Err(Error::Contract("webhook outbox header")),
        }
        // Snapshot entries precede the header's next sequence; later enqueues follow it. Either
        // way sequences strictly increase through the file.
        let mut last = None;
        for record in records {
            match record {
                Record::Header { .. } => return Err(corrupt()),
                Record::Enqueued { sequence, id, event, room, enqueued_at, body, targets } => {
                    if last.is_some_and(|last| sequence <= last)
                        || targets.is_empty()
                        || body.len() > MAX_BODY
                    {
                        return Err(corrupt());
                    }
                    last = Some(sequence);
                    self.next_sequence = self.next_sequence.max(sequence + 1);
                    let mut entry = Entry {
                        id,
                        event,
                        room,
                        enqueued_at,
                        body: body.into(),
                        targets,
                        bytes: 0,
                    };
                    entry.bytes = frame(&entry.snapshot(sequence))?.len() as u64;
                    self.live_bytes += entry.bytes;
                    self.entries.insert(sequence, entry);
                }
                Record::Updated { sequence, endpoint, target } => {
                    *self
                        .entries
                        .get_mut(&sequence)
                        .and_then(|e| e.targets.get_mut(&endpoint))
                        .ok_or_else(corrupt)? = target;
                }
                Record::Removed { sequence, endpoint, .. } => {
                    if !self.remove(sequence, &endpoint) {
                        return Err(corrupt());
                    }
                }
            }
        }
        Ok(())
    }

    fn remove(&mut self, sequence: u64, endpoint: &str) -> bool {
        let Some(entry) = self.entries.get_mut(&sequence) else { return false };
        if entry.targets.remove(endpoint).is_none() {
            return false;
        }
        if entry.targets.is_empty() {
            self.live_bytes -= entry.bytes;
            self.entries.remove(&sequence);
        }
        true
    }

    fn file_budget(&self) -> u64 {
        self.limits.max_bytes.saturating_mul(2) + 1024 * 1024
    }

    /// Rewrite the log as a header plus one snapshot per live entry.
    fn compact(&mut self) -> Result<()> {
        if self.storage.is_none() {
            return Ok(());
        }
        let mut bytes = frame(&Record::Header {
            format: FORMAT.into(),
            format_version: 1,
            next_sequence: self.next_sequence,
        })?;
        for (sequence, entry) in &self.entries {
            bytes.extend_from_slice(&frame(&entry.snapshot(*sequence))?);
        }
        let Some(storage) = self.storage.as_mut() else { return Ok(()) };
        let stage = storage.directory.join(COMPACTING);
        let staged = (|| -> Result<()> {
            if regular_or_absent(&stage)? {
                fs::remove_file(&stage)?;
            }
            let mut file = private(OpenOptions::new().write(true).create_new(true)).open(&stage)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
            Ok(())
        })();
        if let Err(error) = staged {
            let _ = fs::remove_file(&stage);
            return Err(error);
        }
        let wal = storage.directory.join(WAL);
        // From the rename on, the open handle may name a replaced inode: until a fresh handle is
        // installed the tail stays uncertain and every mutation retries this compaction first.
        storage.uncertain = true;
        fs::rename(&stage, &wal)?;
        sync_directory(&storage.directory)?;
        storage.file = private(OpenOptions::new().append(true)).open(&wal)?;
        storage.bytes = bytes.len() as u64;
        storage.uncertain = false;
        self.compactions += 1;
        Ok(())
    }

    /// Durably append `frames` with one sync. Memory changes only after this returns `Ok`.
    fn append(&mut self, frames: &[Vec<u8>]) -> Result<()> {
        let total: u64 = frames.iter().map(|f| f.len() as u64).sum();
        let budget = self.file_budget();
        let Some(storage) = self.storage.as_ref() else { return Ok(()) };
        if storage.uncertain || storage.bytes + total > budget {
            self.compact()?;
        }
        let Some(storage) = self.storage.as_mut() else { return Ok(()) };
        if storage.bytes + total > budget {
            return Err(Error::Contract("webhook outbox file budget"));
        }
        let buffer = frames.concat();
        if let Err(error) = storage.file.write_all(&buffer).and_then(|()| storage.file.sync_data())
        {
            storage.uncertain = true;
            return Err(error.into());
        }
        storage.bytes += total;
        Ok(())
    }

    /// Compact once the log holds more than twice the live bytes plus slack. Best effort: the
    /// record that triggered it is already durable, and a failure leaves the tail uncertain only
    /// after the rename, which the next append repairs.
    fn maybe_compact(&mut self) {
        if self.storage.as_ref().is_some_and(|s| s.bytes > 2 * self.live_bytes + COMPACT_SLACK) {
            let _ = self.compact();
        }
    }

    fn live_for(&self, endpoint: &str) -> usize {
        self.entries.values().filter(|e| e.targets.contains_key(endpoint)).count()
    }

    /// Durably enqueue one event for `endpoints`. Endpoints already holding `capacity` live
    /// deliveries, or every endpoint when the byte budget would be exceeded, are refused and
    /// counted; nothing acknowledged is ever evicted to make room.
    /// # Errors
    /// Rejects an oversized body and storage failures (the event is then refused everywhere).
    pub(super) fn enqueue(
        &mut self,
        id: &str,
        event: &str,
        room: &str,
        body: String,
        endpoints: &[String],
        now: u64,
    ) -> Result<Admission> {
        if body.len() > MAX_BODY {
            self.refused += endpoints.len() as u64;
            return Err(Error::Contract("webhook body budget"));
        }
        let mut admission = Admission::default();
        let mut targets = BTreeMap::new();
        for endpoint in endpoints {
            if self.live_for(endpoint) >= self.limits.capacity {
                admission.refused.push(endpoint.clone());
            } else {
                admission.accepted.push(endpoint.clone());
                targets.insert(
                    endpoint.clone(),
                    Target { round_started: now, not_before: now, ..Target::default() },
                );
            }
        }
        if targets.is_empty() {
            self.refused += admission.refused.len() as u64;
            return Ok(admission);
        }
        let sequence = self.next_sequence;
        let mut entry = Entry {
            id: id.into(),
            event: event.into(),
            room: room.into(),
            enqueued_at: now,
            body: body.into(),
            targets,
            bytes: 0,
        };
        let encoded = frame(&entry.snapshot(sequence))?;
        entry.bytes = encoded.len() as u64;
        if self.live_bytes + entry.bytes > self.limits.max_bytes {
            admission.refused.append(&mut admission.accepted);
            self.refused += admission.refused.len() as u64;
            return Ok(admission);
        }
        if let Err(error) = self.append(&[encoded]) {
            self.refused += endpoints.len() as u64;
            return Err(error);
        }
        self.refused += admission.refused.len() as u64;
        self.next_sequence += 1;
        self.live_bytes += entry.bytes;
        self.entries.insert(sequence, entry);
        self.maybe_compact();
        Ok(admission)
    }

    /// The endpoint's oldest live, not dead-lettered delivery. Delivery is strictly ordered per
    /// endpoint: while it backs off, later events for the same endpoint wait behind it.
    pub(super) fn next(&self, endpoint: &str, now: u64) -> Next {
        for (sequence, entry) in &self.entries {
            let Some(target) = entry.targets.get(endpoint) else { continue };
            if target.dead_at.is_some() {
                continue;
            }
            if target.not_before > now {
                return Next::Wait(target.not_before);
            }
            return Next::Ready(Attempt {
                sequence: *sequence,
                id: entry.id.clone(),
                event: entry.event.clone(),
                body: entry.body.clone(),
                number: target.attempts.saturating_add(1),
            });
        }
        Next::Idle
    }

    /// Durably record one attempt's result. `status` is the HTTP status, if any was read.
    /// # Errors
    /// Storage failures; the state is then unchanged and the attempt will be repeated.
    pub(super) fn complete(
        &mut self,
        sequence: u64,
        endpoint: &str,
        status: Option<u16>,
        now: u64,
        random: u64,
    ) -> Result<Outcome> {
        let Some(old) = self.entries.get(&sequence).and_then(|e| e.targets.get(endpoint)) else {
            return Ok(Outcome::Gone);
        };
        if status.is_some_and(|s| (200..300).contains(&s)) {
            self.append(&[frame(&Record::Removed {
                sequence,
                endpoint: endpoint.into(),
                delivered: true,
            })?])?;
            self.remove(sequence, endpoint);
            self.maybe_compact();
            return Ok(Outcome::Delivered);
        }
        let mut target = old.clone();
        target.attempts = target.attempts.saturating_add(1);
        target.round_attempts = target.round_attempts.saturating_add(1);
        target.last_status = status;
        let outcome = if target.round_attempts >= self.limits.max_attempts {
            target.dead_reason = Some("maxAttempts".into());
            Outcome::DeadLettered
        } else if now.saturating_sub(target.round_started) >= self.limits.max_age_millis {
            target.dead_reason = Some("maxAge".into());
            Outcome::DeadLettered
        } else {
            target.not_before =
                now + backoff_millis(self.limits.retry_base_millis, target.round_attempts, random);
            Outcome::Retrying { not_before: target.not_before }
        };
        if outcome == Outcome::DeadLettered {
            target.dead_at = Some(now);
        }
        self.append(&[frame(&Record::Updated {
            sequence,
            endpoint: endpoint.into(),
            target: target.clone(),
        })?])?;
        if let Some(slot) =
            self.entries.get_mut(&sequence).and_then(|e| e.targets.get_mut(endpoint))
        {
            *slot = target;
        }
        self.maybe_compact();
        Ok(outcome)
    }

    /// Retry (new round, resumes in sequence order) or discard dead letters, with one sync for
    /// the whole batch. Returns one `{delivery, endpoint, result}` per distinct request item.
    /// # Errors
    /// Storage failures; nothing is then changed.
    pub(super) fn administer(
        &mut self,
        action: Action,
        items: &[(String, String)],
        now: u64,
    ) -> Result<Vec<Value>> {
        let unique: BTreeSet<&(String, String)> = items.iter().collect();
        let mut frames = Vec::new();
        let mut changes = Vec::new();
        let mut results = Vec::new();
        for (delivery, endpoint) in unique {
            let found = self.entries.iter().find_map(|(sequence, entry)| {
                (entry.id == *delivery)
                    .then(|| entry.targets.get(endpoint).map(|t| (*sequence, t.clone())))
                    .flatten()
            });
            let result = match (found, action) {
                (None, _) => "not_found",
                (Some((_, target)), _) if target.dead_at.is_none() => "not_dead_lettered",
                (Some(_), Action::Retry) if !self.endpoints.contains(endpoint) => {
                    "unknown_endpoint"
                }
                (Some((sequence, target)), Action::Retry) => {
                    let target = Target {
                        attempts: target.attempts,
                        round_started: now,
                        not_before: now,
                        last_status: target.last_status,
                        ..Target::default()
                    };
                    frames.push(frame(&Record::Updated {
                        sequence,
                        endpoint: endpoint.clone(),
                        target: target.clone(),
                    })?);
                    changes.push((sequence, endpoint.clone(), Some(target)));
                    "retried"
                }
                (Some((sequence, _)), Action::Discard) => {
                    frames.push(frame(&Record::Removed {
                        sequence,
                        endpoint: endpoint.clone(),
                        delivered: false,
                    })?);
                    changes.push((sequence, endpoint.clone(), None));
                    "discarded"
                }
            };
            results.push(json!({"delivery":delivery,"endpoint":endpoint,"result":result}));
        }
        if !frames.is_empty() {
            self.append(&frames)?;
        }
        for (sequence, endpoint, target) in changes {
            match target {
                Some(target) => {
                    if let Some(slot) =
                        self.entries.get_mut(&sequence).and_then(|e| e.targets.get_mut(&endpoint))
                    {
                        *slot = target;
                    }
                }
                None => {
                    self.remove(sequence, &endpoint);
                }
            }
        }
        self.maybe_compact();
        Ok(results)
    }

    /// Bounded operational summary; never contains bodies or secrets.
    pub(super) fn status(&self) -> Value {
        let (mut pending, mut dead) = (0_usize, 0_usize);
        for target in self.entries.values().flat_map(|e| e.targets.values()) {
            if target.dead_at.is_some() {
                dead += 1;
            } else {
                pending += 1;
            }
        }
        json!({
            "durable": self.storage.is_some(),
            "pending": pending,
            "deadLetters": dead,
            "events": self.entries.len(),
            "bytes": self.live_bytes,
            "maxBytes": self.limits.max_bytes,
            "capacityPerEndpoint": self.limits.capacity,
            "fileBytes": self.storage.as_ref().map(|s| s.bytes),
            "refused": self.refused,
            "recovered": self.recovered,
            "compactions": self.compactions,
        })
    }

    /// The oldest [`MAX_LISTED_DEAD_LETTERS`] dead letters, in sequence order.
    pub(super) fn dead_letters(&self) -> Vec<Value> {
        self.dead_after(None).take(MAX_LISTED_DEAD_LETTERS).map(|(_, value)| value).collect()
    }
    /// Dead letters in `(sequence, endpoint)` order strictly after `after`, each with its position.
    fn dead_after<'a>(
        &'a self,
        after: Option<&'a DeadLetterPosition>,
    ) -> impl Iterator<Item = (DeadLetterPosition, Value)> + 'a {
        let start = after.map_or(0, |position| position.0);
        self.entries.range(start..).flat_map(move |(&sequence, entry)| {
            entry.targets.iter().filter_map(move |(endpoint, target)| {
                if after.is_some_and(|(s, e)| sequence == *s && endpoint <= e) {
                    return None;
                }
                Some((
                    (sequence, endpoint.clone()),
                    json!({
                        "delivery": entry.id,
                        "endpoint": endpoint,
                        "event": entry.event,
                        "room": entry.room,
                        "enqueuedAt": entry.enqueued_at,
                        "attempts": target.attempts,
                        "lastStatus": target.last_status,
                        "deadAt": target.dead_at?,
                        "reason": target.dead_reason,
                    }),
                ))
            })
        })
    }
    /// One page of at most `limit` dead letters after `after`, oldest first, with the position to
    /// continue from (`None` on the last page) and the current total. Positions are durable
    /// sequences, so a page never repeats or skips a dead letter that stays dead; retried or
    /// discarded entries simply leave the listing.
    pub(super) fn dead_letter_page(
        &self,
        after: Option<&DeadLetterPosition>,
        limit: usize,
    ) -> (Vec<Value>, Option<DeadLetterPosition>, usize) {
        let total = self.dead_after(None).count();
        let mut page: Vec<(DeadLetterPosition, Value)> =
            self.dead_after(after).take(limit + 1).collect();
        let next = if page.len() > limit {
            page.truncate(limit);
            page.last().map(|(position, _)| position.clone())
        } else {
            None
        };
        (page.into_iter().map(|(_, value)| value).collect(), next, total)
    }
}

#[cfg(test)]
mod tests;
