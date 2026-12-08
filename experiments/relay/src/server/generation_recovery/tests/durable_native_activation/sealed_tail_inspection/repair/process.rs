//! Kill a real repair process while it owns the selected WAL and deployment epoch.
use super::super::super::process::{owned_root, persist};
use super::{
    ClosedTailFixture, Outcome, SUFFIX, SavedFiles, TestResult, apply, authentication,
    close_with_torn_frame, sorted_files,
};
use crate::{
    Error,
    log::generations::{NativeTailRepairInterruption, NativeTailRepairPoint as Point},
    server::{
        NativeGenerationActivationPrepareOptions, PreparedNativeGenerationActivationIdentity,
        SealedNativeRestartBootstrap, SealedNativeRestartBootstrapCoverage,
        SealedNativeTailAndRasterRepairFiles, ServerLogGenerationRecoveryStateIdentity,
        generation_recovery::repair_sealed_tail::{
            repair_sealed_native_tail_and_raster_with_interruption,
            repair_sealed_native_tail_with_interruption,
        },
        inspect_sealed_native_raster_upload, inspect_sealed_native_tail,
        inspect_sealed_native_tail_and_raster, reopen_sealed_native_restart_host,
        repair_sealed_native_tail_and_raster,
    },
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{BufRead, BufReader},
    os::unix::{fs::MetadataExt, process::ExitStatusExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, mpsc},
    time::Duration,
};

const WORKER_ROOT: &str = "BREDITOR_NATIVE_TAIL_CRASH_TEST_ROOT";
const WORKER_POINT: &str = "BREDITOR_NATIVE_TAIL_CRASH_TEST_POINT";
const WORKER_NAME: &str = concat!(module_path!(), "::sealed_tail_repair_crash_worker");
const NOTIFICATION: &str = "BREDITOR_NATIVE_TAIL_REPAIR_HELD ";

#[derive(Serialize, Deserialize)]
struct SelectedRepair {
    checkpoint: PreparedNativeGenerationActivationIdentity,
    current: ServerLogGenerationRecoveryStateIdentity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    raster_selection_sha256: Option<[u8; 32]>,
}

fn combined_files(
    root: &Path,
    raster_selection_sha256: [u8; 32],
) -> SealedNativeTailAndRasterRepairFiles {
    SealedNativeTailAndRasterRepairFiles {
        tail: saved_files(root).selection(&SUFFIX),
        raster_stage: root.join("retained-crash-evidence/raster.stage"),
        raster_selection_sha256,
    }
}

fn saved_files(root: &Path) -> SavedFiles {
    let evidence = root.join("retained-crash-evidence");
    SavedFiles { archive: evidence.join("room.backup"), suffix: evidence.join("incomplete.wal") }
}

#[test]
fn sealed_tail_repair_crash_worker() -> TestResult {
    let Some(root) = std::env::var_os(WORKER_ROOT) else { return Ok(()) };
    let root = PathBuf::from(root);
    owned_root(&root)?;
    let name = std::env::var(WORKER_POINT)?;
    let point = [Point::BeforeTruncate, Point::Truncated, Point::Synced]
        .into_iter()
        .find(|point| point.name() == name)
        .ok_or("explicit repair crash point")?;
    let selection: SelectedRepair =
        serde_json::from_slice(&fs::read(root.join("retained-crash-evidence/selection.json"))?)?;
    let (auth, owner, _) = authentication()?;
    let bootstrap = SealedNativeRestartBootstrap {
        source_root: root.join("intent"),
        checkpoint_root: root.join("sealed-torn-inspection"),
        authority_root: root.join("authority"),
        operational_root: root.join("target"),
        expected_checkpoint: selection.checkpoint,
        expected_current: selection.current,
    };
    let runtime =
        tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let interruption = NativeTailRepairInterruption { pause: Some(point) };
    if let Some(raster_selection_sha256) = selection.raster_selection_sha256 {
        runtime.block_on(Box::pin(repair_sealed_native_tail_and_raster_with_interruption(
            bootstrap,
            combined_files(&root, raster_selection_sha256),
            auth,
            "owner",
            &owner,
            interruption,
        )))?;
    } else {
        runtime.block_on(Box::pin(repair_sealed_native_tail_with_interruption(
            bootstrap,
            saved_files(&root).selection(&SUFFIX),
            auth,
            "owner",
            &owner,
            interruption,
        )))?;
    }
    Err("repair worker returned before its expected interruption".into())
}

struct RepairWorker(Child);

impl Drop for RepairWorker {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

fn start_paused(root: &Path, point: Point) -> TestResult<RepairWorker> {
    let (_, name) = WORKER_NAME.split_once("::").ok_or("repair worker test name")?;
    let mut worker = RepairWorker(crate::fork_barrier::spawn(
        Command::new(std::env::current_exe()?)
            .args(["--exact", name, "--nocapture", "--test-threads=1"])
            .env(WORKER_ROOT, root)
            .env(WORKER_POINT, point.name())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit()),
    )?);
    let stdout = worker.0.stdout.take().ok_or("repair worker output")?;
    let (ready, wait) = mpsc::channel();
    std::thread::spawn(move || {
        let expected = format!("{NOTIFICATION}{}", point.name());
        let mut output = String::new();
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if line == expected => {
                    let _ = ready.send(Ok(()));
                    return;
                }
                Ok(line) => {
                    output.push_str(&line);
                    output.push('\n');
                }
                Err(error) => {
                    let _ = ready.send(Err(error.to_string()));
                    return;
                }
            }
        }
        let _ = ready.send(Err(output));
    });
    wait.recv_timeout(Duration::from_secs(45))??;
    Ok(worker)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn killed_repair_worker_preserves_evidence_and_retries_at_each_wal_boundary() -> TestResult {
    for point in [Point::BeforeTruncate, Point::Truncated, Point::Synced] {
        Box::pin(crash_then_retry(point)).await?;
    }
    Ok(())
}

async fn crash_then_retry(point: Point) -> TestResult {
    let (fixture, accepted) = Box::pin(close_with_torn_frame()).await?;
    let root = &fixture.source.directory.0;
    let current = accepted.identity()?;
    let (archive, _) = accepted.into_parts();
    let archive_bytes = archive.to_bytes()?;
    let evidence_root = root.join("retained-crash-evidence");
    fs::create_dir(&evidence_root)?;
    persist(&evidence_root, "room.backup", &archive_bytes)?;
    persist(&evidence_root, "incomplete.wal", &SUFFIX)?;
    let selected = serde_json::to_vec(&SelectedRepair {
        checkpoint: fixture.selected.expected_checkpoint.clone(),
        current: current.clone(),
        raster_selection_sha256: None,
    })?;
    persist(&evidence_root, "selection.json", &selected)?;
    fs::File::open(root)?.sync_all()?;

    let torn = sorted_files(&fixture.selected.operational_root)?;
    let repaired = repaired_files(torn.clone(), &fixture.active_wal)?;
    let source = sorted_files(&fixture.selected.source_root)?;
    let checkpoint = sorted_files(&fixture.selected.checkpoint_root)?;
    let ledger = sorted_files(&fixture.selected.authority_root)?;
    let active_inode = fs::metadata(&fixture.active_wal)?.ino();
    let epoch = fixture.authority.current_selection()?;

    let mut worker = start_paused(root, point)?;
    // The paused process still holds its shared epoch permit through the actual mutation.
    assert!(matches!(fixture.authority.claim(&epoch), Err(Error::Locked)));
    worker.0.kill()?;
    assert_eq!(worker.0.wait()?.signal(), Some(9));

    let before_truncate = point == Point::BeforeTruncate;
    let expected = if before_truncate { &torn } else { &repaired };
    assert_eq!(&sorted_files(&fixture.selected.operational_root)?, expected);
    let saved = saved_files(root);
    let retry = Box::pin(apply(&fixture, current.clone(), saved.selection(&SUFFIX))).await?;
    assert_eq!(retry, if before_truncate { Outcome::Repaired } else { Outcome::AlreadyComplete });
    assert_eq!(sorted_files(&fixture.selected.operational_root)?, repaired);
    assert_eq!(fs::metadata(&fixture.active_wal)?.ino(), active_inode);
    assert_eq!(sorted_files(&fixture.selected.source_root)?, source);
    assert_eq!(sorted_files(&fixture.selected.checkpoint_root)?, checkpoint);
    assert_eq!(sorted_files(&fixture.selected.authority_root)?, ledger);
    assert_eq!(fs::read(&saved.archive)?, archive_bytes);
    assert_eq!(fs::read(&saved.suffix)?, SUFFIX);
    assert_eq!(fs::read(evidence_root.join("selection.json"))?, selected);

    Box::pin(restart(&fixture, current)).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn killed_combined_repair_resumes_after_wal_sync_and_preserves_published_raster() -> TestResult
{
    let (fixture, accepted) = Box::pin(close_with_torn_frame()).await?;
    let current = accepted.identity()?;
    let operating = &fixture.selected.operational_root;
    let root = &fixture.source.directory.0;
    let before_stage = sorted_files(operating)?;
    let expected = repaired_files(before_stage.clone(), &fixture.active_wal)?;
    let (asset, record) = before_stage
        .iter()
        .find(|(path, _)| path.extension().is_some_and(|suffix| suffix == "asset"))
        .ok_or("admitted fixture raster")?;
    let stage = asset.with_file_name(format!(".pending-{}", crate::credentials::issue()?));
    fs::hard_link(asset, &stage)?;
    let interrupted = sorted_files(operating)?;
    Box::pin(assert_single_fault_paths_refuse(&fixture)).await?;
    let (auth, owner, _) = authentication()?;
    let observed = Box::pin(inspect_sealed_native_tail_and_raster(
        fixture.bootstrap(fixture.selected.expected_current.clone()),
        None,
        auth,
        "owner",
        &owner,
    ))
    .await?;
    assert_eq!(observed.tail.state.identity()?, current);
    assert_eq!(observed.tail.incomplete_suffix(), SUFFIX);
    assert_eq!(observed.upload.evidence_bytes(), record);
    assert!(observed.upload.published_asset.is_some());
    let pin = observed.upload.selection_sha256;
    let (archive, _) = observed.tail.state.into_parts();
    let archive_bytes = archive.to_bytes()?;
    assert_eq!(archive_bytes, accepted.into_parts().0.to_bytes()?);
    assert_eq!(sorted_files(operating)?, interrupted);

    let evidence = root.join("retained-crash-evidence");
    fs::create_dir(&evidence)?;
    persist(&evidence, "room.backup", &archive_bytes)?;
    persist(&evidence, "incomplete.wal", &SUFFIX)?;
    persist(&evidence, "raster.stage", record)?;
    persist(
        &evidence,
        "selection.json",
        &serde_json::to_vec(&SelectedRepair {
            checkpoint: fixture.selected.expected_checkpoint.clone(),
            current: current.clone(),
            raster_selection_sha256: Some(pin),
        })?,
    )?;
    fs::File::open(root)?.sync_all()?;
    let mut wrong = combined_files(root, pin);
    wrong.raster_selection_sha256[0] ^= 1;
    let (auth, owner, _) = authentication()?;
    assert!(matches!(
        Box::pin(repair_sealed_native_tail_and_raster(
            fixture.bootstrap(current.clone()),
            wrong,
            auth,
            "owner",
            &owner
        ))
        .await,
        Err(Error::Contract("combined repair retained evidence differs"))
    ));
    assert_eq!(sorted_files(operating)?, interrupted);
    let ledger = sorted_files(&fixture.selected.authority_root)?;
    let checkpoint = sorted_files(&fixture.selected.checkpoint_root)?;
    let epoch = fixture.authority.current_selection()?;
    let wal_inode = fs::metadata(&fixture.active_wal)?.ino();
    let raster_inode = fs::metadata(asset)?.ino();
    let mut worker = start_paused(root, Point::Synced)?;
    assert!(matches!(fixture.authority.claim(&epoch), Err(Error::Locked)));
    worker.0.kill()?;
    assert_eq!(worker.0.wait()?.signal(), Some(9));
    assert_eq!(sorted_files(operating)?, repaired_files(interrupted, &fixture.active_wal)?);

    let saved = combined_files(root, pin);
    let (auth, owner, _) = authentication()?;
    let repaired = Box::pin(repair_sealed_native_tail_and_raster(
        fixture.bootstrap(current.clone()),
        saved,
        auth,
        "owner",
        &owner,
    ))
    .await?;
    assert_eq!(repaired.identity()?, current);
    assert_eq!(sorted_files(operating)?, expected);
    assert_eq!(fs::metadata(&fixture.active_wal)?.ino(), wal_inode);
    assert_eq!(fs::metadata(asset)?.ino(), raster_inode);
    assert_eq!(sorted_files(&fixture.selected.authority_root)?, ledger);
    assert_eq!(sorted_files(&fixture.selected.checkpoint_root)?, checkpoint);
    assert_eq!(fs::read(evidence.join("room.backup"))?, archive_bytes);
    assert_eq!(fs::read(evidence.join("incomplete.wal"))?, SUFFIX);
    assert_eq!(&fs::read(evidence.join("raster.stage"))?, record);
    Box::pin(restart(&fixture, current)).await
}

async fn assert_single_fault_paths_refuse(fixture: &ClosedTailFixture) -> TestResult {
    let selected = || fixture.bootstrap(fixture.selected.expected_current.clone());
    let (auth, owner, _) = authentication()?;
    assert!(
        Box::pin(inspect_sealed_native_tail(selected(), None, auth, "owner", &owner))
            .await
            .is_err()
    );
    let (auth, owner, _) = authentication()?;
    assert!(
        Box::pin(inspect_sealed_native_raster_upload(selected(), None, auth, "owner", &owner))
            .await
            .is_err()
    );
    Ok(())
}

fn repaired_files(
    mut torn: Vec<(PathBuf, Vec<u8>)>,
    active_wal: &Path,
) -> TestResult<Vec<(PathBuf, Vec<u8>)>> {
    let (_, active) =
        torn.iter_mut().find(|(path, _)| path == active_wal).ok_or("selected active WAL")?;
    assert!(active.ends_with(&SUFFIX));
    active.truncate(active.len() - SUFFIX.len());
    Ok(torn)
}

async fn restart(
    fixture: &ClosedTailFixture,
    current: ServerLogGenerationRecoveryStateIdentity,
) -> TestResult {
    let (auth, owner, _) = authentication()?;
    let SealedNativeRestartBootstrapCoverage::Verified(reopened) =
        Box::pin(reopen_sealed_native_restart_host(
            fixture.bootstrap(current.clone()),
            auth,
            "owner",
            &owner,
            fixture.source.protected_records(),
        ))
        .await?
    else {
        return Err("all protected streams supplied".into());
    };
    assert_eq!(reopened.proof.identity(), current);
    let child = Arc::new(
        Box::pin(reopened.host.prepare_durable_native_restart(
            "owner",
            &owner,
            reopened.checkpoint,
            &reopened.proof,
            NativeGenerationActivationPrepareOptions {
                root: fixture.source.directory.0.join("crash-repair-child-checkpoint"),
                authority: reopened.authority.clone(),
            },
        ))
        .await?,
    );
    let selected = child.identity().clone();
    let active = Box::pin(reopened.host.activate_durable_native_service(
        "owner",
        &owner,
        reopened.authority,
        child,
        reopened.proof,
        selected.clone(),
    ))
    .await?;
    assert_eq!(active.selection(), selected.planned_selection());
    let current_after = active.recovery_host().capture_recovery_state("owner", &owner).await?;
    assert_eq!(current_after.identity()?, current);
    Ok(())
}
