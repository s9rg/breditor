//! Lower a trusted worker's inherited process limits before it reads untrusted bytes.
//! Shared by the one-shot `raster-worker-v1` and `document-worker-v1` modes and the persistent
//! `room-mirror-v1` mode.
//!
//! Memory: on every Unix the worker enables the relay binary's capped global allocator, which
//! refuses Rust heap growth past [`HEAP_BYTES`] and so aborts a runaway decode. Linux also caps the
//! virtual address space with `RLIMIT_AS`. Darwin accepts `RLIMIT_AS` but does not enforce it, and
//! its memory limits that are enforced (jetsam task limits) need privileges an unprivileged relay
//! does not have, so on macOS the heap cap, the CPU limit and the parent's deadline are the bounds.
//!
//! Confinement: Linux workers always install a seccomp allowlist (`linux.rs`) that denies every
//! file open, socket and process creation. macOS workers enter a deny-all Seatbelt sandbox
//! (`breditor-relay-worker-sandbox`) only when the operator started the relay with
//! [`WORKER_SANDBOX_ENV`]`=1`; it is off by default. Other Unix platforms have no confinement and
//! refuse the opt-in.
use breditor_collab_relay::server::WORKER_SANDBOX_ENV;
use rlimit::Resource;
use std::io;

#[cfg(target_os = "linux")]
#[path = "worker_limits/linux.rs"]
mod linux;

const CPU_SECONDS: u64 = 10;
const OPEN_FILES: u64 = 64;
/// Live Rust heap a worker may hold, on every Unix.
const HEAP_BYTES: usize = 768 * 1024 * 1024;
#[cfg(target_os = "linux")]
const ADDRESS_SPACE_BYTES: u64 = 768 * 1024 * 1024;

fn lower(resource: Resource, cap: u64) -> io::Result<()> {
    let (soft, hard) = resource.get()?;
    resource.set(soft.min(cap), hard.min(cap))
}

/// `cpu`: whether to apply the cumulative CPU limit. A persistent worker serves many requests,
/// each under the parent's own deadline, so a lifetime CPU budget would fail a healthy worker.
fn apply_resource_limits(cpu: bool) -> io::Result<()> {
    if cpu {
        lower(Resource::CPU, CPU_SECONDS)?;
    }
    lower(Resource::NOFILE, OPEN_FILES)?;
    lower(Resource::CORE, 0)?;
    lower(Resource::FSIZE, 0)?;
    #[cfg(target_os = "linux")]
    lower(Resource::AS, ADDRESS_SPACE_BYTES)?;
    breditor_relay_worker_allocator::enable(HEAP_BYTES);
    Ok(())
}

/// Whether the operator opted workers into the OS sandbox: unset is off, `1` is on, and any other
/// value is refused rather than guessed at.
fn sandbox_requested() -> io::Result<bool> {
    match std::env::var_os(WORKER_SANDBOX_ENV) {
        None => Ok(false),
        Some(value) if value == "1" => Ok(true),
        Some(_) => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{WORKER_SANDBOX_ENV} must be unset or 1"),
        )),
    }
}

/// Refuse to start a relay whose sandbox opt-in no worker could honour, instead of failing every
/// worker later.
pub(super) fn check_sandbox_setting() -> io::Result<()> {
    if sandbox_requested()? && !cfg!(any(target_os = "linux", target_os = "macos")) {
        return Err(io::Error::new(
            io::ErrorKind::Unsupported,
            format!("{WORKER_SANDBOX_ENV}=1 is supported on Linux and macOS only"),
        ));
    }
    Ok(())
}

/// Confine the worker for the rest of its life. Runs last, after the resource limits.
fn confine(sandbox: bool) -> io::Result<()> {
    #[cfg(target_os = "linux")]
    {
        // The seccomp allowlist is mandatory and already denies every file and network system
        // call, so the opt-in adds nothing here.
        let _ = sandbox;
        linux::restrict()
    }
    #[cfg(target_os = "macos")]
    {
        if sandbox { breditor_relay_worker_sandbox::enter() } else { Ok(()) }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        if sandbox {
            Err(io::Error::new(io::ErrorKind::Unsupported, "no worker sandbox on this platform"))
        } else {
            Ok(())
        }
    }
}

/// Limits and confinement for a one-shot worker.
pub(super) fn apply() -> io::Result<()> {
    let sandbox = sandbox_requested()?;
    apply_resource_limits(true)?;
    confine(sandbox)
}

/// The same limits and confinement without the lifetime CPU budget, for a persistent worker.
pub(super) fn apply_persistent() -> io::Result<()> {
    let sandbox = sandbox_requested()?;
    apply_resource_limits(false)?;
    confine(sandbox)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn decoder_caps_only_its_own_process_and_preserves_tighter_limits() -> io::Result<()> {
        const CHILD: &str = "BREDITOR_RASTER_LIMIT_TEST_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let before = [Resource::CPU, Resource::NOFILE, Resource::CORE, Resource::FSIZE]
                .map(Resource::get);
            let output = Command::new(std::env::current_exe()?)
                .args([
                    "--exact",
                    "worker_limits::tests::decoder_caps_only_its_own_process_and_preserves_tighter_limits",
                ])
                .env(CHILD, "1")
                .output()?;
            assert!(
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
                "resource child did not pass: {}",
                String::from_utf8_lossy(&output.stdout)
            );
            for (resource, inherited) in
                [Resource::CPU, Resource::NOFILE, Resource::CORE, Resource::FSIZE]
                    .into_iter()
                    .zip(before)
            {
                assert_eq!(resource.get()?, inherited?);
            }
            return Ok(());
        }

        let (soft, hard) = Resource::NOFILE.get()?;
        let narrower = (soft.min(32), hard.min(48));
        Resource::NOFILE.set(narrower.0, narrower.1)?;
        apply_resource_limits(true)?;
        assert_eq!(Resource::NOFILE.get()?, narrower);
        let (cpu_soft, cpu_hard) = Resource::CPU.get()?;
        assert!(cpu_soft <= CPU_SECONDS && cpu_hard <= CPU_SECONDS);
        assert_eq!(Resource::CORE.get()?, (0, 0));
        assert_eq!(Resource::FSIZE.get()?, (0, 0));
        // The heap cap holds on every Unix, macOS included: growth past it is refused.
        assert!(breditor_relay_worker_allocator::enabled());
        let mut within = Vec::<u8>::new();
        within.try_reserve_exact(64 * 1024 * 1024).map_err(io::Error::other)?;
        assert!(Vec::<u8>::new().try_reserve_exact(HEAP_BYTES).is_err());
        drop(within);
        #[cfg(target_os = "linux")]
        {
            let (memory_soft, memory_hard) = Resource::AS.get()?;
            assert!(memory_soft <= ADDRESS_SPACE_BYTES && memory_hard <= ADDRESS_SPACE_BYTES);
        }
        #[cfg(all(
            target_os = "linux",
            target_endian = "little",
            any(target_arch = "x86_64", target_arch = "aarch64")
        ))]
        {
            use std::{
                fs::File,
                io::Read,
                net::{SocketAddr, UdpSocket},
            };

            let executable = std::env::current_exe()?;
            let mut inherited = File::open(&executable)?;
            linux::restrict()?;
            assert_eq!(File::open(executable).unwrap_err().raw_os_error(), Some(libc::EPERM));
            assert_eq!(inherited.read(&mut [0]).unwrap_err().raw_os_error(), Some(libc::EPERM));
            assert_eq!(
                UdpSocket::bind(SocketAddr::from(([127, 0, 0, 1], 0))).unwrap_err().raw_os_error(),
                Some(libc::EPERM)
            );
        }
        Ok(())
    }

    /// A worker started with the sandbox opt-in can still write its reply but cannot open, create
    /// or list files, use sockets or start processes. Runs on Linux (seccomp, always on) and
    /// macOS (Seatbelt); any other value of the opt-in is refused before any limit is applied.
    #[cfg(any(
        target_os = "macos",
        all(
            target_os = "linux",
            target_endian = "little",
            any(target_arch = "x86_64", target_arch = "aarch64")
        )
    ))]
    #[test]
    fn sandboxed_worker_cannot_open_files_sockets_or_processes() -> io::Result<()> {
        use std::{
            fs::File,
            net::{SocketAddr, TcpListener, TcpStream, UdpSocket},
        };

        const CHILD: &str = "BREDITOR_WORKER_SANDBOX_TEST_CHILD";
        const NAME: &str =
            "worker_limits::tests::sandboxed_worker_cannot_open_files_sockets_or_processes";
        let Some(listener_address) = std::env::var_os(CHILD) else {
            let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))?;
            for value in ["1", "on", ""] {
                let output = Command::new(std::env::current_exe()?)
                    .args(["--exact", NAME, "--test-threads=1"])
                    .env(CHILD, listener.local_addr()?.to_string())
                    .env(WORKER_SANDBOX_ENV, value)
                    .output()?;
                assert!(
                    output.status.success()
                        && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
                    "sandbox child ({WORKER_SANDBOX_ENV}={value:?}) did not pass: {}{}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr),
                );
            }
            return Ok(());
        };

        if std::env::var_os(WORKER_SANDBOX_ENV).is_some_and(|value| value != "1") {
            assert_eq!(apply().unwrap_err().kind(), io::ErrorKind::InvalidInput);
            assert_eq!(apply_persistent().unwrap_err().kind(), io::ErrorKind::InvalidInput);
            return Ok(());
        }
        let peer: SocketAddr =
            listener_address.to_string_lossy().parse().map_err(io::Error::other)?;
        let executable = std::env::current_exe()?;
        let scratch = std::env::temp_dir().join(format!("breditor-sandbox-{}", std::process::id()));
        // Everything below works before confinement.
        drop(File::open(&executable)?);
        drop(TcpStream::connect(peer)?);
        apply()?;
        assert!(File::open(&executable).is_err(), "opened the executable");
        assert!(File::open("/etc/hosts").is_err(), "opened a system file");
        assert!(File::create(&scratch).is_err(), "created a file");
        assert!(std::fs::read_dir("/").is_err(), "listed a directory");
        assert!(TcpStream::connect(peer).is_err(), "connected to a loopback listener");
        assert!(
            TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).is_err(),
            "bound a TCP listener"
        );
        assert!(UdpSocket::bind(SocketAddr::from(([127, 0, 0, 1], 0))).is_err(), "bound UDP");
        assert!(Command::new("/bin/echo").output().is_err(), "started a process");
        Ok(())
    }
}
