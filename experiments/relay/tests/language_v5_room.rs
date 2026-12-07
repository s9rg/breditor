//! Explicit rich-language V5 relay rooms (V4 plus the safeLinkV2 link policy): contact links
//! replicate, replay durably and restore exactly; V4 and V5 rooms and writers never mix.
use breditor_collab_feasibility::rich_replica::{
    Command, RichReplica, SharedRichProfile,
    actions::{InsertText, SetFormat, SetImageLink},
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
            "breditor-relay-language-v5-{}-{nonce}-{}",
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
const MAILTO: &str = "mailto:jane@example.com?subject=Hello%20there";
fn configuration(version: u32) -> String {
    json!({"format":"breditor/shared-rich-profile","formatVersion":version,"schema":{"name":"example/relay-v5","version":5},"extensions":[]}).to_string()
}
fn link(href: &str) -> Value {
    json!({"type":"breditor-inline/link","properties":{"breditor-inline/href":href,"breditor-inline/new-window":false}})
}
/// A paragraph (linked when `standard`, since inline links need the standard declarations)
/// and an image linked to a `tel:` target.
fn v5_root(standard: bool) -> Value {
    let formats = if standard { json!([link(MAILTO)]) } else { json!([]) };
    json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},
            "children":[{"kind":"text","text":"Email Jane","formats":formats}]},
        {"kind":"element","type":"breditor/image","entityId":null,"properties":{"breditor/block-id":"fig","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"Fig","breditor/image-href":"tel:+15555550100"},"children":[]}
    ]})
}
fn document(profile: &SharedRichProfile, root: &Value) -> String {
    json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/relay-v5","version":5},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root}).to_string()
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
fn plain_and_standard_v5_rooms_replicate_contact_links_and_replay_durably() -> Result {
    for standard in [false, true] {
        let files = Files::new()?;
        let config = configuration(5);
        let profile = if standard {
            SharedRichProfile::from_standard_configuration_json_v5(&config)?
        } else {
            SharedRichProfile::from_configuration_json_v5(&config)?
        };
        let seed = document(&profile, &v5_root(standard));
        assert!(Room::create_language_v4(&files.log, &config, &seed, "owner").is_err());
        assert!(Room::create_standard_language_v4(&files.log, &config, &seed, "owner").is_err());
        assert!(!files.log.exists());
        let mut room = if standard {
            Room::create_standard_language_v5(&files.log, &config, &seed, "owner")?
        } else {
            Room::create_language_v5(&files.log, &config, &seed, "owner")?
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
        assert_eq!(serde_json::from_str::<Value>(a.document_json())?["root"], v5_root(standard));
        a.apply(vec![Command::SetImageLink(SetImageLink {
            block: "fig".into(),
            href: Some("sms:+15555550100?body=Hi".into()),
            new_window: false,
        })])?;
        if standard {
            b.apply(vec![Command::SetFormat(SetFormat {
                block: "p".into(),
                offset: 0,
                length: 5,
                format: link("mailto:team@example.org"),
                enabled: true,
            })])?;
        } else {
            b.apply(vec![insert("p", 10, "!")])?;
        }
        let ag = group(&a)?;
        let bg = group(&b)?;
        let Admission::Durable(receipt) = room.admit("alice", &ra.lease, &ag)? else {
            return Err("durable V5 A".into());
        };
        assert!(matches!(room.admit("bob", &rb.lease, &bg)?, Admission::Durable(_)));
        let frame = room.catchup("alice")?;
        a.receive_frame(&frame)?;
        b.receive_frame(&frame)?;
        assert_eq!(a.document_json(), b.document_json());
        assert!(a.document_json().contains("\"breditor/image-href\":\"sms:+15555550100?body=Hi\""));
        if standard {
            for href in [MAILTO, "mailto:team@example.org"] {
                assert!(a.document_json().contains(&format!("\"{href}\"")), "{href}");
            }
        }
        let mut restored = profile.restore("room", &a.checkpoint()?)?;
        assert!(a.undo()?);
        assert!(restored.undo()?);
        assert_eq!(a.checkpoint()?, restored.checkpoint()?);
        assert!(a.redo()?);
        assert!(restored.redo()?);
        assert_eq!(a.checkpoint()?, restored.checkpoint()?);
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
        assert_eq!(descriptor["richLanguageVersion"], 5);
        assert_eq!(descriptor["modelVersion"], 15);
        assert_eq!(descriptor["journalVersion"], 16);
        assert_eq!(descriptor["linkPolicyVersion"], 2);
        assert_eq!(descriptor["mentionVersion"], 1);
    }
    Ok(())
}

#[test]
fn v4_configurations_and_writers_never_enter_a_v5_room_and_v5_never_enters_v4() -> Result {
    for revision in [1, 2, 3, 4] {
        let files = Files::new()?;
        let config = configuration(revision);
        assert!(Room::create_language_v5(&files.log, &config, "invalid", "owner").is_err());
        assert!(
            Room::create_standard_language_v5(&files.log, &config, "invalid", "owner").is_err()
        );
        assert!(!files.log.exists());
    }
    let plain = json!({"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"},"children":[
        {"kind":"element","type":"breditor/paragraph","entityId":null,"properties":{"breditor/block-id":"p"},"children":[{"kind":"text","text":"x","formats":[]}]}]});
    let (v4, v5) = (
        SharedRichProfile::from_configuration_json_v4(&configuration(4))?,
        SharedRichProfile::from_configuration_json_v5(&configuration(5))?,
    );
    // A V4 room refuses a V5 seed holding a contact link, and a V5 writer group.
    let files = Files::new()?;
    let linked = document(&v5, &v5_root(false));
    assert!(Room::create_language_v4(&files.log, &configuration(4), &linked, "owner").is_err());
    assert!(!files.log.exists());
    let mut v4_room =
        Room::create_language_v4(&files.log, &configuration(4), &document(&v4, &plain), "owner")?;
    let registration = v4_room.register("owner")?;
    let mut writer = v5.create(&document(&v5, &plain), registration.lease.writer.clone())?;
    writer.apply(vec![insert("p", 0, "New ")])?;
    let before = fs::read(&files.log)?;
    assert!(v4_room.admit("owner", &registration.lease, &group(&writer)?).is_err());
    assert_eq!(fs::read(&files.log)?, before);
    // A V5 room refuses a V4 writer group just the same.
    let v5_files = Files::new()?;
    let mut v5_room = Room::create_language_v5(
        &v5_files.log,
        &configuration(5),
        &document(&v5, &plain),
        "owner",
    )?;
    let v5_registration = v5_room.register("owner")?;
    let mut old = v4.create(&document(&v4, &plain), v5_registration.lease.writer.clone())?;
    old.apply(vec![insert("p", 0, "Old ")])?;
    let before = fs::read(&v5_files.log)?;
    assert!(v5_room.admit("owner", &v5_registration.lease, &group(&old)?).is_err());
    assert_eq!(fs::read(&v5_files.log)?, before);
    Ok(())
}
