//! Room-authority restricted editing (`restricted-region-relay-enforcement@1`): two accounts with
//! different region grants, a stale client whose local policy is missing, atomic refusal of mixed
//! groups and protected Undo, lease fencing on policy change, durable replay after restart, and a
//! refused client reconciling through a fresh catch-up, and V6 inline editable ranges (slice 9)
//! judged the same way. Nothing refused reaches the durable log.
use breditor_collab_feasibility::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{DeleteText, InsertText},
};
use breditor_collab_relay::{Admission, Error, Role, Room};
use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Files {
    directory: PathBuf,
    log: PathBuf,
}
impl Files {
    fn new() -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "breditor-relay-restricted-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory)?;
        Ok(Self { log: directory.join("room.log"), directory })
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}
const CONFIGURATION: &str = r#"{"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":"example/relay-restricted","version":4},"extensions":[]}"#;
fn paragraph(id: &str, value: &str) -> Value {
    json!({"kind":"element","type":"breditor/paragraph","entityId":null,
        "properties":{"breditor/block-id":id},
        "children":[{"kind":"text","text":value,"formats":[]}]})
}
fn seed(profile: &SharedRichProfile) -> String {
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":"room"},
        "children":[paragraph("a", "Field A"), paragraph("p", "Protected terms"),
            paragraph("b", "Field B")]});
    json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":"example/relay-restricted","version":4},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root})
    .to_string()
}
fn policy(editable: &[&str]) -> String {
    json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":editable})
        .to_string()
}
fn insert(block: &str, offset: u32, value: &str) -> Command {
    Command::InsertText(InsertText { block: block.into(), offset, text: value.into() })
}
/// The newest unsent writer group of `replica` after `from`.
fn group_after(replica: &RichReplica, from: &str) -> Result<String> {
    let value: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, from)?)?;
    let groups = value["groups"].as_array().ok_or("groups")?;
    Ok(groups.last().and_then(Value::as_str).ok_or("writer group")?.into())
}
fn through(receipt: &Admission) -> Result<String> {
    let Admission::Durable(receipt) = receipt else { return Err("not durable".into()) };
    Ok(receipt.receipt.through.clone())
}
fn restricted(result: &std::result::Result<Admission, Error>) -> bool {
    matches!(result, Err(Error::Core(breditor_collab_feasibility::Error::Restricted)))
}
fn texts(document: &str) -> Result<Vec<String>> {
    let ast: Value = serde_json::from_str(document)?;
    Ok(ast["root"]["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|p| p["children"][0]["text"].as_str().unwrap_or("").to_owned())
        .collect())
}

#[test]
fn region_grants_are_room_authority_across_stale_clients_restart_and_replay() -> Result {
    let files = Files::new()?;
    let profile = SharedRichProfile::from_configuration_json_v4(CONFIGURATION)?;
    let mut room = Room::create_language_v4(&files.log, CONFIGURATION, &seed(&profile), "owner")?;
    for name in ["alice", "bob"] {
        room.grant("owner", name, Some(Role::Editor))?;
    }
    // Administration: owner only, never the owner itself, strict policies, idempotent.
    assert!(matches!(
        room.restrict_editing("alice", "bob", Some(&policy(&["b"]))),
        Err(Error::Permission)
    ));
    assert!(room.restrict_editing("owner", "owner", Some(&policy(&["a"]))).is_err());
    assert!(room.restrict_editing("owner", "alice", Some(r#"{"format":"x"}"#)).is_err());
    assert!(room.restrict_editing("owner", "alice", Some(&policy(&["a"])))?);
    assert!(!room.restrict_editing("owner", "alice", Some(&policy(&["a"])))?, "no-op");
    assert!(room.restrict_editing("owner", "bob", Some(&policy(&["b"])))?);
    assert_eq!(room.editing_restriction("alice", "alice")?, Some(policy(&["a"])));
    assert!(matches!(room.editing_restriction("bob", "alice"), Err(Error::Permission)));
    assert_eq!(room.editing_restrictions("owner")?.len(), 2);

    let ra = room.register("alice")?;
    let rb = room.register("bob")?;
    // Separate writers for the attempts a stale or hostile client makes (a refused replica has
    // diverged and is discarded, never reused).
    let attempts: Vec<_> =
        (0..3).map(|_| room.register("alice")).collect::<std::result::Result<_, _>>()?;
    // The clients deliberately carry NO local policy.
    let join = |room: &Room, writer: &str| -> Result<RichReplica> {
        Ok(profile.join_frame("room".into(), writer.into(), &room.catchup("alice")?)?)
    };
    let mut a = join(&room, &ra.lease.writer)?;
    let mut b = join(&room, &rb.lease.writer)?;

    // Each account's permitted edit is admitted.
    a.apply(vec![insert("a", 7, "!")])?;
    let a_through = through(&room.admit("alice", &ra.lease, &group_after(&a, "0")?)?)?;
    b.apply(vec![insert("b", 7, "?")])?;
    let b_through = through(&room.admit("bob", &rb.lease, &group_after(&b, "0")?)?)?;
    let accepted = room.catchup("owner")?;

    // A protected edit, a cross-grant edit and an atomic mixed group are refused whole.
    let edits = [
        vec![insert("p", 0, "X")],
        vec![insert("b", 0, "X")],
        vec![insert("a", 0, "ok "), insert("p", 0, "X")],
    ];
    for (attempt, commands) in attempts.iter().zip(edits) {
        let mut stale = join(&room, &attempt.lease.writer)?;
        stale.apply(commands)?;
        assert!(restricted(&room.admit("alice", &attempt.lease, &group_after(&stale, "0")?)));
    }
    assert_eq!(room.catchup("owner")?, accepted, "a refused group never reaches durable history");

    // The refused client reconciles: a fresh join from the room equals the authority.
    let reconciled = join(&room, &attempts[0].lease.writer)?;
    assert_eq!(texts(reconciled.document_json())?, ["Field A!", "Protected terms", "Field B?"]);

    // A policy change fences live leases, like a role change; the next group follows it.
    a.receive_frame(&room.catchup("alice")?)?;
    assert!(room.restrict_editing("owner", "alice", Some(&policy(&["a", "p"])))?);
    a.apply(vec![insert("p", 0, "Agreed ")])?;
    let frame = group_after(&a, &a_through)?;
    assert!(matches!(room.admit("alice", &ra.lease, &frame), Err(Error::Lease)));
    let lease = room.resume("alice", &ra.lease.writer, &ra.credential)?;
    let edited = through(&room.admit("alice", &lease, &frame)?)?;

    // Undo of protected history is judged like any edit once the region is protected again.
    assert!(room.restrict_editing("owner", "alice", Some(&policy(&["a"])))?);
    let lease = room.resume("alice", &ra.lease.writer, &ra.credential)?;
    assert!(a.undo()?);
    let undo = group_after(&a, &edited)?;
    assert!(restricted(&room.admit("alice", &lease, &undo)));
    let before_restart = room.catchup("owner")?;

    // Restart: restrictions replay from the durable log in order with accepted groups.
    drop(room);
    let (mut room, recovery) = Room::open(&files.log)?;
    assert_eq!(recovery.truncated_bytes, 0);
    assert_eq!(room.catchup("owner")?, before_restart);
    assert_eq!(room.editing_restriction("owner", "alice")?, Some(policy(&["a"])));
    let lease = room.resume("alice", &ra.lease.writer, &ra.credential)?;
    assert!(restricted(&room.admit("alice", &lease, &undo)));
    let lease_b = room.resume("bob", &rb.lease.writer, &rb.credential)?;
    b.apply(vec![insert("p", 0, "X")])?;
    let protected = group_after(&b, &b_through)?;
    assert!(restricted(&room.admit("bob", &lease_b, &protected)));

    // Lifting a restriction restores ordinary Editor authority.
    assert!(room.restrict_editing("owner", "bob", None)?);
    assert_eq!(room.editing_restriction("owner", "bob")?, None);
    let lease_b = room.resume("bob", &rb.lease.writer, &rb.credential)?;
    assert!(matches!(room.admit("bob", &lease_b, &protected)?, Admission::Durable(_)));
    let observer = profile.join_frame("room".into(), "999".into(), &room.catchup("owner")?)?;
    assert_eq!(
        texts(observer.document_json())?,
        ["Field A!", "Agreed XProtected terms", "Field B?"]
    );
    Ok(())
}

const V6_SCHEMA: &str = "example/relay-restricted-ranges";
fn v6_configuration() -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":6,
        "schema":{"name":V6_SCHEMA,"version":1},"extensions":[]})
    .to_string()
}
/// "Dear " + editable span `r1` ("name") + ", welcome." and a second span `r2` ("date").
fn v6_seed(profile: &SharedRichProfile) -> String {
    let range =
        |id: &str| json!({"type":"breditor/editable-range","properties":{"breditor/range-id":id}});
    let root = json!({"kind":"element","type":"breditor/document","entityId":null,
        "properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,
            "properties":{"breditor/block-id":"p"},"children":[
            {"kind":"text","text":"Dear ","formats":[]},
            {"kind":"text","text":"name","formats":[range("r1")]},
            {"kind":"text","text":", due ","formats":[]},
            {"kind":"text","text":"date","formats":[range("r2")]},
            {"kind":"text","text":".","formats":[]}]}]});
    json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":V6_SCHEMA,"version":1},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root})
    .to_string()
}
fn range_policy(ranges: &[&str]) -> String {
    json!({"format":"breditor/rich-restricted-policy","formatVersion":1,"editable":[],"ranges":ranges})
        .to_string()
}
fn delete(block: &str, offset: u32, length: u32) -> Command {
    Command::DeleteText(DeleteText { block: block.into(), offset, length })
}
fn paragraph_text(document: &str) -> Result<String> {
    let ast: Value = serde_json::from_str(document)?;
    Ok(ast["root"]["children"][0]["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect())
}

#[test]
fn inline_editable_ranges_are_room_authority_for_clients_without_a_local_policy() -> Result {
    let files = Files::new()?;
    let configuration = v6_configuration();
    let profile = SharedRichProfile::from_standard_configuration_json_v6(&configuration)?;
    let mut room =
        Room::create_standard_language_v6(&files.log, &configuration, &v6_seed(&profile), "owner")?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    // Ranges are a strict part of the policy: an invalid id is refused, the canonical JSON keeps
    // `ranges`, and repeating it appends nothing.
    assert!(room.restrict_editing("owner", "alice", Some(&range_policy(&["bad id!"]))).is_err());
    assert!(room.restrict_editing("owner", "alice", Some(&range_policy(&["r1"])))?);
    assert!(!room.restrict_editing("owner", "alice", Some(&range_policy(&["r1"])))?);
    assert_eq!(room.editing_restriction("owner", "alice")?, Some(range_policy(&["r1"])));

    let writer = room.register("alice")?;
    let attempts: Vec<_> =
        (0..4).map(|_| room.register("alice")).collect::<std::result::Result<_, _>>()?;
    let join = |room: &Room, writer: &str| -> Result<RichReplica> {
        Ok(profile.join_frame("room".into(), writer.into(), &room.catchup("alice")?)?)
    };
    // Inside the granted span: admitted, and the span keeps its mark.
    let mut a = join(&room, &writer.lease.writer)?;
    a.apply(vec![insert("p", 7, "-x-")])?;
    let accepted = through(&room.admit("alice", &writer.lease, &group_after(&a, "0")?)?)?;
    let after = room.catchup("owner")?;
    // A client with no local policy tries: protected text before the span, the other span (not
    // granted), emptying the granted span, and a mixed group with one allowed part.
    let refused = [
        vec![insert("p", 0, "X")],
        vec![insert("p", 19, "X")],
        vec![delete("p", 5, 7)],
        vec![insert("p", 6, "ok"), delete("p", 15, 2)],
    ];
    for (attempt, commands) in attempts.iter().zip(refused) {
        let mut stale = join(&room, &attempt.lease.writer)?;
        stale.apply(commands)?;
        assert!(restricted(&room.admit("alice", &attempt.lease, &group_after(&stale, "0")?)));
    }
    assert_eq!(room.catchup("owner")?, after, "a refused group never reaches durable history");

    // Restart replays the policy with its ranges; the authority still judges the next group.
    drop(room);
    let (mut room, _) = Room::open(&files.log)?;
    assert_eq!(room.editing_restriction("owner", "alice")?, Some(range_policy(&["r1"])));
    let lease = room.resume("alice", &writer.lease.writer, &writer.credential)?;
    a.apply(vec![insert("p", 0, "X")])?;
    assert!(restricted(&room.admit("alice", &lease, &group_after(&a, &accepted)?)));
    // Granting the second span (a policy change fences the lease) admits an edit there.
    assert!(room.restrict_editing("owner", "alice", Some(&range_policy(&["r1", "r2"])))?);
    let mut fresh = join(&room, &attempts[0].lease.writer)?;
    let attempt = room.resume("alice", &attempts[0].lease.writer, &attempts[0].credential)?;
    fresh.apply(vec![insert("p", 19, "!")])?;
    let head = room.catchup("owner")?;
    assert!(matches!(
        room.admit("alice", &attempt, &group_after(&fresh, "0")?)?,
        Admission::Durable(_)
    ));
    assert_ne!(room.catchup("owner")?, head);
    let observer = profile.join_frame("room".into(), "999".into(), &room.catchup("owner")?)?;
    assert_eq!(paragraph_text(observer.document_json())?, "Dear na-x-me, due d!ate.");
    Ok(())
}
