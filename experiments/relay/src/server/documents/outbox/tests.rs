//! Crash, restart, backoff, dead-letter, overflow and compaction laws of the webhook outbox.
//! Time and randomness are explicit arguments, so every schedule below is exact.
use super::*;
type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

struct Directory(PathBuf);
impl Directory {
    fn new() -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let path =
            std::env::temp_dir().join(format!("breditor-outbox-{}", crate::credentials::issue()?));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
    fn wal(&self) -> PathBuf {
        self.0.join(DIRECTORY).join(WAL)
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn limits() -> Limits {
    Limits {
        capacity: 8,
        max_bytes: 64 * 1024,
        max_attempts: 4,
        max_age_millis: 3_600_000,
        retry_base_millis: 1_000,
    }
}
fn endpoints(names: &[&str]) -> Vec<String> {
    names.iter().map(|&n| n.to_owned()).collect()
}
fn open(directory: &Directory, names: &[&str], now: u64) -> Result<Outbox> {
    Outbox::open(Some(&directory.0), endpoints(names), limits(), now)
}
fn body(id: &str) -> String {
    json!({"format":"breditor/relay-webhook","formatVersion":1,"id":id,"event":"room.created",
        "occurredAt":1,"room":"notes","data":{"createdBy":"alice \"quoted\""}})
    .to_string()
}
fn enqueue(outbox: &mut Outbox, id: &str, names: &[&str], now: u64) -> Result<Admission> {
    outbox.enqueue(id, "room.created", "notes", body(id), &endpoints(names), now)
}
fn ready(next: Next) -> std::result::Result<Attempt, Box<dyn std::error::Error>> {
    match next {
        Next::Ready(attempt) => Ok(attempt),
        other => Err(format!("expected a ready attempt, got {other:?}").into()),
    }
}

#[test]
fn records_round_trip_strictly() -> TestResult {
    let record = Record::Removed { sequence: 3, endpoint: "a".into(), delivered: true };
    let text = serde_json::to_string(&record)?;
    assert_eq!(text, r#"{"kind":"removed","sequence":3,"endpoint":"a","delivered":true}"#);
    assert!(matches!(serde_json::from_str(&text)?, Record::Removed { sequence: 3, .. }));
    assert!(
        serde_json::from_str::<Record>(
            r#"{"kind":"removed","sequence":3,"endpoint":"a","delivered":true,"x":1}"#
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn crash_between_append_and_send_delivers_after_restart() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["crm"], 1_000)?;
    let admitted = enqueue(&mut outbox, "event-1", &["crm"], 1_000)?;
    assert_eq!(admitted.accepted, ["crm"]);
    // Crash: the acknowledged record is on disk, nothing was sent.
    drop(outbox);
    let outbox = open(&directory, &["crm"], 9_000)?;
    let attempt = ready(outbox.next("crm", 9_000))?;
    assert_eq!((attempt.id.as_str(), attempt.number), ("event-1", 1));
    assert_eq!(&*attempt.body, body("event-1"), "body bytes are retained exactly");
    assert_eq!(outbox.status()["recovered"], 1);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(directory.wal())?.permissions().mode() & 0o777, 0o600);
        let mode = fs::metadata(directory.0.join(DIRECTORY))?.permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
    }
    Ok(())
}

#[test]
fn crash_after_send_before_mark_delivered_repeats_the_same_delivery() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["crm"], 0)?;
    enqueue(&mut outbox, "event-1", &["crm"], 0)?;
    let sent = ready(outbox.next("crm", 0))?;
    // The receiver got `sent`, then the relay crashed before `complete`.
    drop(outbox);
    let mut outbox = open(&directory, &["crm"], 50)?;
    let again = ready(outbox.next("crm", 50))?;
    assert_eq!((again.id.as_str(), &*again.body), (sent.id.as_str(), &*sent.body));
    assert_eq!(again.number, sent.number, "the lost attempt was never recorded");
    assert_eq!(outbox.complete(again.sequence, "crm", Some(204), 60, 0)?, Outcome::Delivered);
    drop(outbox);
    let outbox = open(&directory, &["crm"], 70)?;
    assert_eq!(outbox.next("crm", 70), Next::Idle);
    assert_eq!(outbox.status()["events"], 0);
    Ok(())
}

#[test]
fn backoff_is_exponential_capped_and_jittered_by_the_injected_word() {
    // Lowest jitter is d/2, highest is d.
    let low: Vec<u64> = (1..=6).map(|n| backoff_millis(1_000, n, 0)).collect();
    assert_eq!(low, [500, 1_000, 2_000, 4_000, 8_000, 16_000]);
    let high: Vec<u64> = (1..=6).map(|n| backoff_millis(1_000, n, u64::MAX)).collect();
    // u64::MAX % (d/2 + 1) for each d: always within [d/2, d].
    for (n, delay) in (1..=6).zip(&high) {
        let d = 1_000_u64 << (n - 1);
        assert!((d / 2..=d).contains(delay), "{n}: {delay}");
    }
    assert_eq!(backoff_millis(1_000, 1, 250), 750);
    assert_eq!(backoff_millis(1_000, 40, 0), MAX_BACKOFF_MILLIS / 2);
    assert_eq!(backoff_millis(60_000, 32, 150_000), MAX_BACKOFF_MILLIS);
    assert_eq!(backoff_millis(1, 1, 7), 1);
}

#[test]
fn retry_schedule_persists_and_restart_resumes_with_the_next_attempt_number() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["crm"], 0)?;
    enqueue(&mut outbox, "event-1", &["crm"], 0)?;
    let mut now = 0;
    let mut schedule = Vec::new();
    for expected in 1..=3 {
        let attempt = ready(outbox.next("crm", now))?;
        assert_eq!(attempt.number, expected);
        let Outcome::Retrying { not_before } =
            outbox.complete(attempt.sequence, "crm", Some(503), now, 0)?
        else {
            return Err("retrying".into());
        };
        schedule.push(not_before - now);
        // Strictly nothing before the scheduled instant.
        assert_eq!(outbox.next("crm", not_before - 1), Next::Wait(not_before));
        now = not_before;
    }
    assert_eq!(schedule, [500, 1_000, 2_000]);
    // Restart while backing off: resumes immediately, keeping attempt count and round.
    let attempt_after = now - 1;
    drop(outbox);
    let mut outbox = open(&directory, &["crm"], attempt_after)?;
    let attempt = ready(outbox.next("crm", attempt_after))?;
    assert_eq!(attempt.number, 4);
    // The fourth failure of the round (maxAttempts = 4) dead-letters it.
    assert_eq!(
        outbox.complete(attempt.sequence, "crm", None, attempt_after, 0)?,
        Outcome::DeadLettered
    );
    assert_eq!(outbox.next("crm", u64::MAX), Next::Idle);
    let dead = outbox.dead_letters();
    assert_eq!(dead.len(), 1);
    assert_eq!(
        (&dead[0]["delivery"], &dead[0]["attempts"], &dead[0]["reason"]),
        (&json!("event-1"), &json!(4), &json!("maxAttempts"))
    );
    Ok(())
}

#[test]
fn age_bound_dead_letters_on_the_next_failure() -> TestResult {
    let mut outbox = Outbox::open(None, endpoints(&["crm"]), limits(), 0)?;
    enqueue(&mut outbox, "event-1", &["crm"], 0)?;
    let attempt = ready(outbox.next("crm", 0))?;
    assert!(matches!(
        outbox.complete(attempt.sequence, "crm", Some(500), 0, 0)?,
        Outcome::Retrying { .. }
    ));
    // Long outage: the round is older than maxAge when the next attempt also fails.
    let late = limits().max_age_millis;
    let attempt = ready(outbox.next("crm", late))?;
    assert_eq!(outbox.complete(attempt.sequence, "crm", None, late, 0)?, Outcome::DeadLettered);
    assert_eq!(outbox.dead_letters()[0]["reason"], "maxAge");
    Ok(())
}

#[test]
fn per_endpoint_order_is_head_of_line_and_endpoints_are_independent() -> TestResult {
    let mut outbox = Outbox::open(None, endpoints(&["a", "b"]), limits(), 0)?;
    enqueue(&mut outbox, "first", &["a", "b"], 0)?;
    enqueue(&mut outbox, "second", &["a", "b"], 0)?;
    let first = ready(outbox.next("a", 0))?;
    assert_eq!(first.id, "first");
    let Outcome::Retrying { not_before } = outbox.complete(first.sequence, "a", None, 0, 0)? else {
        return Err("retrying".into());
    };
    // "second" waits behind the backing-off "first" for endpoint a ...
    assert_eq!(outbox.next("a", 1), Next::Wait(not_before));
    // ... while endpoint b proceeds in its own order.
    let b = ready(outbox.next("b", 1))?;
    assert_eq!(b.id, "first");
    assert_eq!(outbox.complete(b.sequence, "b", Some(200), 1, 0)?, Outcome::Delivered);
    assert_eq!(ready(outbox.next("b", 1))?.id, "second");
    Ok(())
}

#[test]
fn dead_letters_are_retried_or_discarded_durably_by_an_administrator() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = Outbox::open(
        Some(&directory.0),
        endpoints(&["crm"]),
        Limits { max_attempts: 1, ..limits() },
        0,
    )?;
    for id in ["one", "two"] {
        enqueue(&mut outbox, id, &["crm"], 0)?;
        let attempt = ready(outbox.next("crm", 0))?;
        assert_eq!(
            outbox.complete(attempt.sequence, "crm", Some(410), 0, 0)?,
            Outcome::DeadLettered
        );
    }
    enqueue(&mut outbox, "pending", &["crm"], 0)?;
    let results = outbox.administer(
        Action::Retry,
        &[
            ("one".into(), "crm".into()),
            ("one".into(), "crm".into()),
            ("pending".into(), "crm".into()),
            ("missing".into(), "crm".into()),
        ],
        100,
    )?;
    let outcomes: Vec<&Value> = results.iter().map(|r| &r["result"]).collect();
    assert_eq!(outcomes, [&json!("not_found"), &json!("retried"), &json!("not_dead_lettered")]);
    let results = outbox.administer(Action::Discard, &[("two".into(), "crm".into())], 100)?;
    assert_eq!(results[0]["result"], "discarded");
    // Both decisions are durable.
    drop(outbox);
    let mut outbox = Outbox::open(
        Some(&directory.0),
        endpoints(&["crm"]),
        Limits { max_attempts: 1, ..limits() },
        200,
    )?;
    assert!(outbox.dead_letters().is_empty());
    let retried = ready(outbox.next("crm", 200))?;
    assert_eq!((retried.id.as_str(), retried.number), ("one", 2), "attempt numbers continue");
    assert_eq!(outbox.complete(retried.sequence, "crm", Some(204), 200, 0)?, Outcome::Delivered);
    assert_eq!(ready(outbox.next("crm", 200))?.id, "pending");
    Ok(())
}

#[test]
fn dead_letters_page_in_sequence_order_without_repeats_or_skips() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = Outbox::open(
        Some(&directory.0),
        endpoints(&["a", "b"]),
        Limits { max_attempts: 1, ..limits() },
        0,
    )?;
    for id in ["one", "two", "three"] {
        enqueue(&mut outbox, id, &["a", "b"], 0)?;
        for endpoint in ["a", "b"] {
            let attempt = ready(outbox.next(endpoint, 0))?;
            assert_eq!(
                outbox.complete(attempt.sequence, endpoint, Some(500), 0, 0)?,
                Outcome::DeadLettered
            );
        }
    }
    let key = |page: &[Value]| -> Vec<(String, String)> {
        page.iter()
            .map(|v| {
                (
                    v["delivery"].as_str().unwrap_or("").into(),
                    v["endpoint"].as_str().unwrap_or("").into(),
                )
            })
            .collect()
    };
    let (first, next, total) = outbox.dead_letter_page(None, 4);
    assert_eq!(total, 6);
    let first = key(&first);
    assert_eq!(first.len(), 4);
    assert_eq!(first[0].1, "a");
    assert_eq!(first[1].1, "b");
    assert_eq!(first[0].0, first[1].0, "both endpoints of one event before the next event");
    let cursor = next.ok_or("a second page")?;
    // Taking an entry before the cursor out of the dead letters does not shift the next page.
    let results = outbox.administer(Action::Discard, &[first[0].clone()], 0)?;
    assert_eq!(results[0]["result"], "discarded");
    let (second, next, total) = outbox.dead_letter_page(Some(&cursor), 4);
    assert_eq!((total, next), (5, None));
    let second = key(&second);
    assert_eq!(second.len(), 2);
    assert!(second.iter().all(|item| !first.contains(item)), "no repeats");
    let mut all = first[1..].to_vec();
    all.extend(second);
    assert_eq!(all, key(&outbox.dead_letters()), "pages cover the listing exactly");
    let (empty, next, _) = outbox.dead_letter_page(Some(&(u64::MAX, "z".into())), 4);
    assert!(empty.is_empty() && next.is_none());
    Ok(())
}

#[test]
fn removed_endpoints_keep_their_deliveries_as_dead_letters() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["old", "kept"], 0)?;
    enqueue(&mut outbox, "event-1", &["old", "kept"], 0)?;
    drop(outbox);
    let mut outbox = open(&directory, &["kept"], 10)?;
    let dead = outbox.dead_letters();
    assert_eq!(dead.len(), 1);
    assert_eq!(
        (&dead[0]["endpoint"], &dead[0]["reason"]),
        (&json!("old"), &json!("endpointRemoved"))
    );
    let results = outbox.administer(Action::Retry, &[("event-1".into(), "old".into())], 20)?;
    assert_eq!(results[0]["result"], "unknown_endpoint");
    assert_eq!(ready(outbox.next("kept", 20))?.id, "event-1");
    Ok(())
}

#[test]
fn overflow_refuses_new_events_and_never_evicts_acknowledged_ones() -> TestResult {
    let directory = Directory::new()?;
    let small = Limits { capacity: 2, ..limits() };
    let mut outbox = Outbox::open(Some(&directory.0), endpoints(&["a", "b"]), small.clone(), 0)?;
    enqueue(&mut outbox, "one", &["a", "b"], 0)?;
    enqueue(&mut outbox, "two", &["a"], 0)?;
    // Endpoint a is full; b still has room, so the event is accepted for b only.
    let admitted = enqueue(&mut outbox, "three", &["a", "b"], 0)?;
    assert_eq!(
        (admitted.accepted.as_slice(), admitted.refused.as_slice()),
        (&endpoints(&["b"])[..], &endpoints(&["a"])[..])
    );
    let admitted = enqueue(&mut outbox, "four", &["a"], 0)?;
    assert!(admitted.accepted.is_empty());
    assert_eq!(outbox.status()["refused"], 2);
    // The byte budget refuses an event for every endpoint at once.
    let mut tight =
        Outbox::open(None, endpoints(&["a"]), Limits { max_bytes: 700, ..limits() }, 0)?;
    enqueue(&mut tight, "fits", &["a"], 0)?;
    let refused = enqueue(&mut tight, "over", &["a"], 0)?;
    assert_eq!(refused.refused, ["a"]);
    assert_eq!(tight.status()["events"], 1);
    assert!(
        tight.enqueue("big", "e", "r", "x".repeat(MAX_BODY + 1), &endpoints(&["a"]), 0).is_err()
    );
    // Acknowledged deliveries survive, and dead letters keep counting against capacity.
    drop(outbox);
    let mut outbox = Outbox::open(
        Some(&directory.0),
        endpoints(&["a", "b"]),
        Limits { max_attempts: 1, ..small },
        0,
    )?;
    assert_eq!(outbox.status()["pending"], 4);
    let a = ready(outbox.next("a", 0))?;
    assert_eq!(outbox.complete(a.sequence, "a", None, 0, 0)?, Outcome::DeadLettered);
    assert!(enqueue(&mut outbox, "five", &["a"], 0)?.accepted.is_empty());
    outbox.administer(Action::Discard, &[("one".into(), "a".into())], 0)?;
    assert_eq!(enqueue(&mut outbox, "six", &["a"], 0)?.accepted, ["a"]);
    Ok(())
}

#[test]
fn compaction_bounds_the_log_and_reopens_to_the_same_state() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["crm", "slow"], 0)?;
    for n in 0..2_000_u64 {
        if n % 500 == 0 {
            // A few live deliveries for a stalled endpoint are carried across every compaction.
            enqueue(&mut outbox, &format!("slow-{n}"), &["slow"], n)?;
            continue;
        }
        enqueue(&mut outbox, &format!("event-{n}"), &["crm"], n)?;
        let attempt = ready(outbox.next("crm", n))?;
        assert_eq!(outbox.complete(attempt.sequence, "crm", Some(204), n, 0)?, Outcome::Delivered);
    }
    assert!(outbox.status()["compactions"].as_u64().ok_or("compactions")? > 1);
    let length = fs::metadata(directory.wal())?.len();
    assert!(length <= 2 * outbox.live_bytes + COMPACT_SLACK + 64 * 1024, "{length}");
    let before = outbox.status();
    assert_eq!(before["events"], 4);
    let first = ready(outbox.next("slow", 5_000))?;
    drop(outbox);
    let outbox = open(&directory, &["crm", "slow"], 5_000)?;
    assert_eq!(outbox.status()["events"], before["events"]);
    assert_eq!(outbox.status()["bytes"], before["bytes"]);
    assert_eq!(outbox.next("crm", 5_000), Next::Idle);
    let again = ready(outbox.next("slow", 5_000))?;
    assert_eq!((again.id.as_str(), again.number), ("slow-0", 1));
    assert_eq!(again, first);
    Ok(())
}

#[test]
fn torn_tails_truncate_but_damage_before_acknowledged_bytes_refuses() -> TestResult {
    let directory = Directory::new()?;
    let mut outbox = open(&directory, &["crm"], 0)?;
    enqueue(&mut outbox, "kept", &["crm"], 0)?;
    drop(outbox);
    // One clean reopen normalizes the log; recovery must return to exactly these bytes.
    drop(open(&directory, &["crm"], 0)?);
    let good = fs::read(directory.wal())?;
    // A torn final frame (any prefix of a new record) and a zero-filled tail are discarded.
    let torn = frame(&Record::Removed { sequence: 0, endpoint: "crm".into(), delivered: true })?;
    for tail in [torn[..10].to_vec(), torn[..torn.len() - 1].to_vec(), vec![0_u8; 4096]] {
        let mut bytes = good.clone();
        bytes.extend_from_slice(&tail);
        fs::write(directory.wal(), &bytes)?;
        let outbox = open(&directory, &["crm"], 0)?;
        assert_eq!(ready(outbox.next("crm", 0))?.id, "kept");
        drop(outbox);
        assert_eq!(fs::read(directory.wal())?, good, "recovery normalizes to the acknowledged log");
    }
    // A complete final frame with a bad checksum is a torn write too.
    let mut bytes = good.clone();
    let mut damaged = torn.clone();
    let last = damaged.len() - 1;
    damaged[last] ^= 1;
    bytes.extend_from_slice(&damaged);
    fs::write(directory.wal(), &bytes)?;
    assert_eq!(ready(open(&directory, &["crm"], 0)?.next("crm", 0))?.id, "kept");
    // But a damaged frame followed by acknowledged bytes is corruption.
    let mut bytes = good.clone();
    bytes[40] ^= 1;
    fs::write(directory.wal(), &bytes)?;
    assert!(open(&directory, &["crm"], 0).is_err());
    // A stale compaction stage was never acknowledged and is removed.
    fs::write(directory.wal(), &good)?;
    fs::write(directory.0.join(DIRECTORY).join(COMPACTING), b"partial")?;
    open(&directory, &["crm"], 0)?;
    assert!(!directory.0.join(DIRECTORY).join(COMPACTING).exists());
    Ok(())
}

#[test]
fn one_owner_per_outbox_and_memory_mode_touches_no_files() -> TestResult {
    let directory = Directory::new()?;
    let held = open(&directory, &["crm"], 0)?;
    assert!(matches!(open(&directory, &["crm"], 0), Err(Error::Locked)));
    drop(held);
    open(&directory, &["crm"], 0)?;
    let memory = Directory::new()?;
    let mut outbox = Outbox::open(None, endpoints(&["crm"]), limits(), 0)?;
    enqueue(&mut outbox, "event-1", &["crm"], 0)?;
    assert_eq!(outbox.status()["durable"], false);
    assert_eq!(fs::read_dir(&memory.0)?.count(), 0);
    Ok(())
}
