//! Authority, add-wins/last-writer-wins concurrency, limits, and exact replay and checkpoint
//! agreement over seeded random operation streams.
use super::*;
use crate::{Role, room::log_generations::tests::setup_profile};
use serde_json::{Value, json};
use std::path::PathBuf;
type TestResult<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Directory(PathBuf);
impl Directory {
    fn new(name: &str) -> TestResult<Self> {
        let path = std::env::temp_dir()
            .join(format!("breditor-root-set-manifest-{name}-{}", credentials::issue()?));
        std::fs::create_dir(&path)?;
        Ok(Self(path))
    }
    fn log(&self) -> PathBuf {
        self.0.join("room.log")
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn create(directory: &Directory) -> TestResult<Room> {
    let config = json!({"format":"breditor/shared-rich-profile","formatVersion":1,
        "schema":{"name":"example/root-set-manifest","version":1},"extensions":[]})
    .to_string();
    let profile =
        breditor_collab_feasibility::rich_replica::SharedRichProfile::from_configuration_json(
            &config,
        )?;
    let tree: Value = serde_json::from_str(include_str!(
        "../../../../../crates/breditor-core/tests/fixtures/rich-local-root.json"
    ))?;
    let document = json!({"format":"breditor/document","formatVersion":2,
        "schema":{"name":"example/root-set-manifest","version":1},
        "schemaFingerprint":profile.schema().fingerprint().to_string(),"root":tree})
    .to_string();
    let mut room = Room::create(&directory.log(), &config, &document, "owner")?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    room.grant("owner", "bob", Some(Role::Editor))?;
    room.grant("owner", "rita", Some(Role::Reader))?;
    Ok(room)
}

fn add(root: &str, after: Option<&str>) -> RootSetManifestOperation {
    RootSetManifestOperation::Add {
        root: root.into(),
        label: Some(format!("{root} label")),
        attributes: BTreeMap::new(),
        after: after.map(Into::into),
    }
}
fn ids(manifest: &RootSetManifest) -> Vec<&str> {
    manifest.roots.iter().map(|row| row.root.as_str()).collect()
}
fn added(manifest: &RootSetManifest, root: &str) -> TestResult<String> {
    Ok(manifest.roots.iter().find(|row| row.root == root).ok_or("live root")?.added.clone())
}

#[test]
fn owner_enables_editors_change_readers_read_and_everyone_else_is_refused() -> TestResult {
    let directory = Directory::new("authority")?;
    let mut room = create(&directory)?;
    assert!(matches!(room.root_set_manifest("alice"), Err(Error::Contract(_))));
    assert!(matches!(room.enable_root_set_manifest("alice", "set"), Err(Error::Permission)));
    assert!(matches!(room.enable_root_set_manifest("mallory", "set"), Err(Error::Permission)));
    assert!(matches!(room.enable_root_set_manifest("owner", "1bad"), Err(Error::Contract(_))));
    let descriptor = room.enable_root_set_manifest("owner", "set")?;
    assert_eq!(descriptor.format, "breditor/relay-root-set-manifest");
    assert_eq!(descriptor.format_version, 1);
    assert_eq!(room.enable_root_set_manifest("owner", "set")?, descriptor);
    assert!(matches!(room.enable_root_set_manifest("owner", "other"), Err(Error::Contract(_))));

    let binding = descriptor.binding.clone();
    let applied = room.apply_root_set_manifest("alice", &binding, &add("header", None))?;
    assert!(applied.applied);
    assert_eq!(ids(&room.root_set_manifest("rita")?), ["header"]);
    assert!(room.root_set_manifest_can_edit("alice")?);
    assert!(!room.root_set_manifest_can_edit("rita")?);
    assert!(matches!(
        room.apply_root_set_manifest("rita", &binding, &add("body", None)),
        Err(Error::Permission)
    ));
    assert!(matches!(room.root_set_manifest("mallory"), Err(Error::Permission)));
    assert!(matches!(
        room.apply_root_set_manifest("mallory", &binding, &add("body", None)),
        Err(Error::Permission)
    ));
    assert!(matches!(
        room.apply_root_set_manifest("alice", "wrong", &add("body", None)),
        Err(Error::Contract(_))
    ));
    // A revoked editor is refused at once; the current role, not a cached one, decides.
    room.grant("owner", "bob", Some(Role::Reader))?;
    assert!(matches!(
        room.apply_root_set_manifest("bob", &binding, &add("body", None)),
        Err(Error::Permission)
    ));
    assert_eq!(ids(&room.root_set_manifest("owner")?), ["header"]);
    Ok(())
}

#[test]
fn add_wins_over_a_stale_remove_and_order_and_metadata_are_last_writer_wins() -> TestResult {
    let directory = Directory::new("concurrency")?;
    let mut room = create(&directory)?;
    let binding = room.enable_root_set_manifest("owner", "set")?.binding;
    for (root, after) in [("header", None), ("body", Some("header")), ("footer", Some("body"))] {
        room.apply_root_set_manifest("alice", &binding, &add(root, after))?;
    }
    // Alice and Bob both observed `body`'s add. Bob removes and re-adds it (a newer add) before
    // Alice's remove arrives: Alice's remove names an add that is gone, so the newer add wins.
    let seen = added(&room.root_set_manifest("alice")?, "body")?;
    let remove = RootSetManifestOperation::Remove { root: "body".into(), observed: seen.clone() };
    assert!(room.apply_root_set_manifest("bob", &binding, &remove)?.applied);
    assert!(room.apply_root_set_manifest("bob", &binding, &add("body", Some("footer")))?.applied);
    let stale = room.apply_root_set_manifest("alice", &binding, &remove)?;
    assert!(!stale.applied);
    assert_eq!(ids(&stale.manifest), ["header", "footer", "body"]);
    assert_ne!(added(&stale.manifest, "body")?, seen);
    // A remove of the current add detaches; the room's metadata is retained as detached.
    let current = added(&stale.manifest, "body")?;
    let remove = RootSetManifestOperation::Remove { root: "body".into(), observed: current };
    let removed = room.apply_root_set_manifest("alice", &binding, &remove)?;
    assert_eq!(ids(&removed.manifest), ["header", "footer"]);
    assert_eq!(removed.manifest.detached[0].label.as_deref(), Some("body label"));
    assert!(!room.apply_root_set_manifest("bob", &binding, &remove)?.applied);

    // Two concurrent moves: the relay's later one decides.
    let first =
        RootSetManifestOperation::Move { root: "header".into(), after: Some("footer".into()) };
    let second =
        RootSetManifestOperation::Move { root: "footer".into(), after: Some("header".into()) };
    room.apply_root_set_manifest("alice", &binding, &first)?;
    let moved = room.apply_root_set_manifest("bob", &binding, &second)?;
    assert_eq!(ids(&moved.manifest), ["header", "footer"]);
    // Moving a detached root, or after a detached anchor, does not resurrect anything.
    let detached = RootSetManifestOperation::Move { root: "body".into(), after: None };
    assert!(!room.apply_root_set_manifest("alice", &binding, &detached)?.applied);
    let anchor =
        RootSetManifestOperation::Move { root: "header".into(), after: Some("body".into()) };
    assert_eq!(
        ids(&room.apply_root_set_manifest("alice", &binding, &anchor)?.manifest),
        ["footer", "header"]
    );

    // Per-key last-writer-wins: different keys merge, the same key keeps the later value.
    let set = |label: Option<Option<&str>>, pairs: &[(&str, Option<&str>)]| {
        RootSetManifestOperation::SetAttributes {
            root: "header".into(),
            label: label.map(|value| value.map(Into::into)),
            attributes: pairs
                .iter()
                .map(|(key, value)| ((*key).to_owned(), value.map(Into::into)))
                .collect(),
        }
    };
    room.apply_root_set_manifest(
        "alice",
        &binding,
        &set(None, &[("tone", Some("warm")), ("a", Some("1"))]),
    )?;
    room.apply_root_set_manifest(
        "bob",
        &binding,
        &set(Some(Some("Top")), &[("tone", Some("cool")), ("b", Some("2"))]),
    )?;
    let merged =
        room.apply_root_set_manifest("alice", &binding, &set(None, &[("a", None)]))?.manifest;
    let header = merged.roots.iter().find(|row| row.root == "header").ok_or("header")?;
    assert_eq!(header.label.as_deref(), Some("Top"));
    assert_eq!(
        header.attributes,
        BTreeMap::from([("b".to_owned(), "2".to_owned()), ("tone".to_owned(), "cool".to_owned())])
    );
    assert!(!room.apply_root_set_manifest("bob", &binding, &set(None, &[("a", None)]))?.applied);
    let cleared = room.apply_root_set_manifest("bob", &binding, &set(Some(None), &[]))?.manifest;
    assert_eq!(cleared.roots.iter().find(|row| row.root == "header").ok_or("header")?.label, None);
    Ok(())
}

#[test]
fn moot_and_repeated_operations_append_nothing_and_unknown_roots_are_refused() -> TestResult {
    let directory = Directory::new("idempotent")?;
    let mut room = create(&directory)?;
    let binding = room.enable_root_set_manifest("owner", "set")?.binding;
    let first = room.apply_root_set_manifest("alice", &binding, &add("header", None))?;
    let (before, _) = room.log.append_cut()?;
    let repeat = room.apply_root_set_manifest("alice", &binding, &add("header", None))?;
    assert!(!repeat.applied);
    assert_eq!(repeat.manifest, first.manifest);
    assert_eq!(room.log.append_cut()?.0, before);
    for operation in [
        RootSetManifestOperation::Remove { root: "nobody".into(), observed: "1".into() },
        RootSetManifestOperation::Move { root: "nobody".into(), after: None },
        RootSetManifestOperation::SetAttributes {
            root: "nobody".into(),
            label: None,
            attributes: BTreeMap::new(),
        },
        RootSetManifestOperation::Remove { root: "header".into(), observed: "01".into() },
        RootSetManifestOperation::Move { root: "header".into(), after: Some("header".into()) },
        add("bad id", None),
    ] {
        assert!(matches!(
            room.apply_root_set_manifest("alice", &binding, &operation),
            Err(Error::Contract(_))
        ));
    }
    assert_eq!(room.log.append_cut()?.0, before);
    Ok(())
}

#[test]
fn live_entry_metadata_byte_and_operation_limits_refuse_before_any_append() -> TestResult {
    let directory = Directory::new("limits")?;
    let mut room = create(&directory)?;
    let binding = room.enable_root_set_manifest("owner", "set")?.binding;
    for index in 0..MAX_ROOT_SET_MANIFEST_LIVE_ROOTS {
        room.apply_root_set_manifest("alice", &binding, &add(&format!("r{index}"), None))?;
    }
    let (end, _) = room.log.append_cut()?;
    let refuse = |room: &mut Room, operation: &RootSetManifestOperation| -> TestResult {
        assert!(matches!(
            room.apply_root_set_manifest("alice", &binding, operation),
            Err(Error::Contract(_))
        ));
        Ok(())
    };
    refuse(&mut room, &add("extra", None))?;
    let long = RootSetManifestOperation::Add {
        root: "extra".into(),
        label: Some("x".repeat(257)),
        attributes: BTreeMap::new(),
        after: None,
    };
    refuse(&mut room, &long)?;
    let control = RootSetManifestOperation::SetAttributes {
        root: "r0".into(),
        label: Some(Some("line\nbreak".into())),
        attributes: BTreeMap::new(),
    };
    refuse(&mut room, &control)?;
    let many = RootSetManifestOperation::SetAttributes {
        root: "r0".into(),
        label: None,
        attributes: (0..33).map(|i| (format!("k{i}"), Some("v".to_owned()))).collect(),
    };
    refuse(&mut room, &many)?;
    let value = RootSetManifestOperation::SetAttributes {
        root: "r0".into(),
        label: None,
        attributes: BTreeMap::from([("k".to_owned(), Some("v".repeat(1025)))]),
    };
    refuse(&mut room, &value)?;
    let huge = RootSetManifestOperation::SetAttributes {
        root: "r0".into(),
        label: None,
        attributes: (0..2000).map(|i| (format!("key{i:060}"), None)).collect(),
    };
    refuse(&mut room, &huge)?;
    assert_eq!(room.log.append_cut()?.0, end);

    // The metadata byte budget: full attribute maps on many live roots exceed 1 MiB.
    let full: BTreeMap<_, _> = (0..32).map(|i| (format!("k{i}"), Some("v".repeat(1024)))).collect();
    let mut refused = false;
    for index in 0..MAX_ROOT_SET_MANIFEST_LIVE_ROOTS {
        let operation = RootSetManifestOperation::SetAttributes {
            root: format!("r{index}"),
            label: None,
            attributes: full.clone(),
        };
        match room.apply_root_set_manifest("alice", &binding, &operation) {
            Ok(_) => {}
            Err(Error::Contract("root set manifest byte budget")) => {
                refused = true;
                break;
            }
            Err(error) => return Err(error.into()),
        }
    }
    assert!(refused);
    assert!(room.root_set_manifest_state()?.bytes() <= MAX_ROOT_SET_MANIFEST_BYTES);
    Ok(())
}

#[test]
fn detached_roots_count_toward_the_entry_budget() -> TestResult {
    let directory = Directory::new("entries")?;
    let mut room = create(&directory)?;
    let binding = room.enable_root_set_manifest("owner", "set")?.binding;
    for index in 0..MAX_ROOT_SET_MANIFEST_ENTRIES {
        let name = format!("r{index}");
        let manifest = room.apply_root_set_manifest("alice", &binding, &add(&name, None))?.manifest;
        let observed = added(&manifest, &name)?;
        room.apply_root_set_manifest(
            "alice",
            &binding,
            &RootSetManifestOperation::Remove { root: name, observed },
        )?;
    }
    assert!(matches!(
        room.apply_root_set_manifest("alice", &binding, &add("extra", None)),
        Err(Error::Contract("root set manifest entry budget"))
    ));
    // Re-attaching a detached root needs no new entry.
    assert!(room.apply_root_set_manifest("alice", &binding, &add("r7", None))?.applied);
    Ok(())
}

/// Small deterministic generator (xorshift64*), so failures reproduce from the printed seed.
struct Random(u64);
impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(n).unwrap_or(1)).unwrap_or(0)
    }
}

/// An operation a client would send from its possibly stale `view` of the manifest.
fn random_operation(random: &mut Random, view: &RootSetManifest) -> RootSetManifestOperation {
    const ROOTS: [&str; 6] = ["a", "b", "c", "d", "e", "f"];
    let root = ROOTS[random.below(ROOTS.len())].to_owned();
    let anchor = |random: &mut Random| {
        (random.below(3) > 0).then(|| ROOTS[random.below(ROOTS.len())].to_owned())
    };
    match random.below(4) {
        0 => RootSetManifestOperation::Add {
            root,
            label: (random.below(2) == 0).then(|| format!("L{}", random.below(3))),
            attributes: BTreeMap::new(),
            after: anchor(random),
        },
        1 => {
            let observed = view
                .roots
                .iter()
                .chain(&view.detached)
                .find(|row| row.root == root)
                .map_or_else(|| "1".to_owned(), |row| row.added.clone());
            RootSetManifestOperation::Remove { root, observed }
        }
        2 => {
            let after = anchor(random).filter(|after| *after != root);
            RootSetManifestOperation::Move { root, after }
        }
        _ => RootSetManifestOperation::SetAttributes {
            root,
            label: (random.below(3) == 0).then(|| (random.below(2) == 0).then(|| "T".into())),
            attributes: BTreeMap::from([(
                format!("k{}", random.below(3)),
                (random.below(3) > 0).then(|| format!("v{}", random.below(4))),
            )]),
        },
    }
}

fn check_invariants(manifest: &RootSetManifest) {
    let live: Vec<&str> = ids(manifest);
    let unique: BTreeSet<&str> = live.iter().copied().collect();
    assert_eq!(unique.len(), live.len(), "duplicate live root");
    for row in &manifest.detached {
        assert!(!unique.contains(row.root.as_str()), "root both live and detached");
    }
    let revision: u64 = manifest.revision.parse().unwrap_or(0);
    for row in manifest.roots.iter().chain(&manifest.detached) {
        assert!(row.added.parse::<u64>().unwrap_or(u64::MAX) <= revision);
    }
}
use std::collections::BTreeSet;

#[test]
fn random_concurrent_clients_converge_and_replay_and_checkpoints_reproduce_the_manifest()
-> TestResult {
    for seed in 1..=24_u64 {
        let directory = Directory::new("random")?;
        let mut room = create(&directory)?;
        let binding = room.enable_root_set_manifest("owner", "set")?.binding;
        let mut random = Random(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
        // Three clients with independent stale views, refreshed only now and then.
        let mut views = vec![room.root_set_manifest("alice")?; 3];
        for _ in 0..120 {
            let client = random.below(3);
            let operation = random_operation(&mut random, &views[client]);
            let principal = if client == 1 { "bob" } else { "alice" };
            let before = room.root_set_manifest("owner")?;
            match room.apply_root_set_manifest(principal, &binding, &operation) {
                Ok(admission) => {
                    check_invariants(&admission.manifest);
                    assert_eq!(admission.applied, admission.manifest != before, "seed {seed}");
                    // An add always leaves its root live; a stale remove never detaches a newer add.
                    match &operation {
                        RootSetManifestOperation::Add { root, .. } => {
                            assert!(ids(&admission.manifest).contains(&root.as_str()));
                        }
                        RootSetManifestOperation::Remove { root, observed } => {
                            let live_before = before.roots.iter().find(|row| row.root == *root);
                            if live_before.is_some_and(|row| row.added != *observed) {
                                assert!(ids(&admission.manifest).contains(&root.as_str()));
                            }
                        }
                        _ => {}
                    }
                    if random.below(4) == 0 {
                        views[client] = admission.manifest;
                    }
                }
                Err(Error::Contract("root set manifest unknown root")) => {
                    assert_eq!(room.root_set_manifest("owner")?, before);
                }
                Err(error) => return Err(format!("seed {seed}: {error}").into()),
            }
        }
        let expected = room.root_set_manifest("owner")?;
        let state = room.root_set_manifest_state()?.clone();
        let (end, _) = room.log.append_cut()?;
        let encoded = serde_json::to_vec(&ManifestCheckpoint::capture(&state))?;
        let restored = serde_json::from_slice::<ManifestCheckpoint>(&encoded)?.restore(end)?;
        assert_eq!(restored, state, "seed {seed}: checkpoint");
        drop(room);
        let (reopened, _) = Room::open(&directory.log())?;
        assert_eq!(reopened.root_set_manifest("owner")?, expected, "seed {seed}: replay");
    }
    Ok(())
}

#[test]
fn a_materialized_relay_checkpoint_carries_the_manifest_and_corrupt_state_is_refused() -> TestResult
{
    let (files, mut room, _) = setup_profile(3, true, true)?;
    room.grant("owner", "alice", Some(Role::Editor))?;
    let binding = room.enable_root_set_manifest("owner", "set")?.binding;
    room.apply_root_set_manifest("alice", &binding, &add("header", None))?;
    room.apply_root_set_manifest("alice", &binding, &add("body", Some("header")))?;
    room.rotate_log_generation("owner", "two")?;
    let checkpoint = room.materialize_relay_checkpoint("owner")?;
    room.apply_root_set_manifest("alice", &binding, &add("footer", Some("body")))?;
    room.rotate_log_generation("owner", "three")?;
    let expected = room.root_set_manifest("owner")?;
    drop(room);
    let (ordinary, _) = Room::open_log_generations(&files.room())?;
    assert_eq!(ordinary.root_set_manifest("owner")?, expected);
    drop(ordinary);
    let restored = Room::open_log_generations_with_checkpoint(&files.room(), &checkpoint)?;
    assert_eq!(restored.root_set_manifest("owner")?, expected);
    assert_eq!(ids(&expected), ["header", "body", "footer"]);

    // Restore revalidates: an order that disagrees with live membership is refused.
    let state = restored.root_set_manifest_state()?.clone();
    let mut value = serde_json::to_value(ManifestCheckpoint::capture(&state))?;
    value["order"] = json!(["header", "header", "footer"]);
    let tampered: ManifestCheckpoint = serde_json::from_value(value)?;
    assert!(tampered.restore(u64::MAX).is_err());
    let mut value = serde_json::to_value(ManifestCheckpoint::capture(&state))?;
    value["roots"]["header"]["label"] = json!("x".repeat(257));
    let tampered: ManifestCheckpoint = serde_json::from_value(value)?;
    assert!(tampered.restore(u64::MAX).is_err());
    Ok(())
}
