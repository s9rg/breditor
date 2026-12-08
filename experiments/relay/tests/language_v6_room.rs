//! Explicit rich-language V6 relay rooms (V5 plus the V1 parity grammar slices): list markers
//! and stored legal numbering replicate, replay durably and restore exactly; V5 and V6 rooms
//! and writers never mix.
use breditor_collab_feasibility::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{InsertText, ListStyleChange, SetBulletStyle, SetListItemValue, SetListNumbering},
};
use breditor_collab_relay::{Admission, Role, Room};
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
            "breditor-relay-language-v6-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory)?;
        Ok(Self { log: directory.join("room.log"), directory })
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.log);
        let _ = fs::remove_dir(&self.directory);
    }
}
fn configuration(version: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":"example/relay-v6","version":6},"extensions":[]}).to_string()
}
fn element(kind: &str, id: &str, children: Value) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id},"children":[]});
    node["children"] = children;
    node
}
fn item(id: &str) -> Value {
    element(
        "list-item",
        id,
        json!([element(
            "paragraph",
            &format!("{id}-p"),
            json!([{"kind":"text","text":id,"formats":[]}])
        )]),
    )
}
fn v6_root() -> Value {
    let mut ordered = element("ordered-list", "num", json!([item("a"), item("b")]));
    ordered["properties"]["breditor/start"] = json!(1);
    let bullets = element("bullet-list", "bul", json!([item("x")]));
    let mut root = element("document", "unused", json!([ordered, bullets]));
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn document(profile: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/relay-v6","version":6},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string()
}
fn group(replica: &RichReplica) -> Result<String> {
    let value: Value =
        serde_json::from_str(&replica.writer_groups_guarded(&replica.observe()?, "0")?)?;
    Ok(value["groups"][0].as_str().ok_or("writer group")?.into())
}
fn insert(block: &str, offset: u32, value: &str) -> Command {
    Command::InsertText(InsertText { block: block.into(), offset, text: value.into() })
}

#[test]
fn plain_and_standard_v6_rooms_replicate_list_markers_and_replay_durably() -> Result {
    for standard in [false, true] {
        let files = Files::new()?;
        let config = configuration(6);
        let profile = if standard {
            SharedRichProfile::from_standard_configuration_json_v6(&config)?
        } else {
            SharedRichProfile::from_configuration_json_v6(&config)?
        };
        let seed = document(&profile, &v6_root());
        assert!(Room::create_language_v5(&files.log, &config, &seed, "owner").is_err());
        assert!(Room::create_standard_language_v5(&files.log, &config, &seed, "owner").is_err());
        assert!(!files.log.exists());
        let mut room = if standard {
            Room::create_standard_language_v6(&files.log, &config, &seed, "owner")?
        } else {
            Room::create_language_v6(&files.log, &config, &seed, "owner")?
        };
        for name in ["alice", "bob"] {
            room.grant("owner", name, Some(Role::Editor))?;
        }
        let ra = room.register("alice")?;
        let rb = room.register("bob")?;
        let mut a =
            profile.join_frame("room".into(), ra.lease.writer.clone(), &room.catchup("alice")?)?;
        let mut b =
            profile.join_frame("room".into(), rb.lease.writer.clone(), &room.catchup("bob")?)?;
        a.apply(vec![
            Command::SetBulletStyle(SetBulletStyle {
                list: "bul".into(),
                style: Some("square".into()),
            }),
            Command::SetListNumbering(SetListNumbering {
                list: "num".into(),
                style: ListStyleChange::Set("decimal-leading-zero".into()),
                reversed: None,
                legal: Some(true),
            }),
        ])?;
        b.apply(vec![Command::SetListItemValue(SetListItemValue {
            item: "b".into(),
            value: Some(9),
        })])?;
        let ag = group(&a)?;
        let bg = group(&b)?;
        let Admission::Durable(receipt) = room.admit("alice", &ra.lease, &ag)? else {
            return Err("durable V6 A".into());
        };
        assert!(matches!(room.admit("bob", &rb.lease, &bg)?, Admission::Durable(_)));
        let frame = room.catchup("alice")?;
        a.receive_frame(&frame)?;
        b.receive_frame(&frame)?;
        assert_eq!(a.document_json(), b.document_json());
        for expected in [
            "\"breditor/bullet-style\":3",
            "\"breditor/list-style\":6",
            "\"breditor/list-legal\":true",
            "\"breditor/list-item-value\":9",
        ] {
            assert!(a.document_json().contains(expected), "{expected}");
        }
        let descriptor = room.descriptor("alice")?;
        drop(room);
        let (mut room, recovery) = Room::open(&files.log)?;
        assert_eq!(recovery.truncated_bytes, 0);
        assert_eq!(room.descriptor("alice")?, descriptor);
        let lease = room.resume("alice", &ra.lease.writer, &ra.credential)?;
        let Admission::Durable(duplicate) = room.admit("alice", &lease, &ag)? else {
            return Err("durable duplicate".into());
        };
        assert!(duplicate.duplicate);
        assert_eq!(duplicate.sequence, receipt.sequence);
        let observer = profile.join_frame("room".into(), "999".into(), &room.catchup("alice")?)?;
        assert_eq!(observer.document_json(), b.document_json());
        let descriptor: Value = serde_json::from_str(&descriptor)?;
        assert_eq!(descriptor["richLanguageVersion"], 6);
        assert_eq!(descriptor["modelVersion"], 16);
        assert_eq!(descriptor["journalVersion"], 17);
        assert_eq!(descriptor["linkPolicyVersion"], 2);
        assert_eq!(descriptor["listMarkerVersion"], 1);
    }
    Ok(())
}

#[test]
fn v5_configurations_and_writers_never_enter_a_v6_room_and_v6_never_enters_v5() -> Result {
    for revision in [1, 2, 3, 4, 5] {
        let files = Files::new()?;
        let config = configuration(revision);
        assert!(Room::create_language_v6(&files.log, &config, "invalid", "owner").is_err());
        assert!(
            Room::create_standard_language_v6(&files.log, &config, "invalid", "owner").is_err()
        );
        assert!(!files.log.exists());
    }
    let (v5, v6) = (
        SharedRichProfile::from_configuration_json_v5(&configuration(5))?,
        SharedRichProfile::from_configuration_json_v6(&configuration(6))?,
    );
    let files = Files::new()?;
    let mut v5_room = Room::create_language_v5(
        &files.log,
        &configuration(5),
        &document(&v5, &v6_root()),
        "owner",
    )?;
    let registration = v5_room.register("owner")?;
    let mut writer = v6.create(&document(&v6, &v6_root()), registration.lease.writer.clone())?;
    writer.apply(vec![insert("a-p", 0, "New ")])?;
    let before = fs::read(&files.log)?;
    assert!(v5_room.admit("owner", &registration.lease, &group(&writer)?).is_err());
    assert_eq!(fs::read(&files.log)?, before);
    let v6_files = Files::new()?;
    let mut v6_room = Room::create_language_v6(
        &v6_files.log,
        &configuration(6),
        &document(&v6, &v6_root()),
        "owner",
    )?;
    let v6_registration = v6_room.register("owner")?;
    let mut old = v5.create(&document(&v5, &v6_root()), v6_registration.lease.writer.clone())?;
    old.apply(vec![insert("a-p", 0, "Old ")])?;
    let before = fs::read(&v6_files.log)?;
    assert!(v6_room.admit("owner", &v6_registration.lease, &group(&old)?).is_err());
    assert_eq!(fs::read(&v6_files.log)?, before);
    Ok(())
}
