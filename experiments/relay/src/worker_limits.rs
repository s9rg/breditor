//! Lower a trusted worker's inherited process limits before it reads untrusted bytes.
//! Shared by the one-shot `raster-worker-v1` and `document-worker-v1` modes and the persistent
//! `room-mirror-v1` mode.
//!
//! Memory: on every Unix the worker enables the relay binary's capped global allocator, which
//! refuses Rust heap growth past [`HEAP_BYTES`] and so aborts a runaway decode. Linux also caps the
//! virtual address space with `RLIMIT_AS`. Darwin accepts `RLIMIT_AS` but does not enforce it, and
//! its memory limits that are enforced (jetsam task limits) need privileges an unprivileged relay
//! does not have, so on macOS the heap cap, the CPU limit and the parent's deadline are the bounds.
use rlimit::Resource;
use std::io;

#[cfg(target_os = "linux")]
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

/// Limits and confinement for a one-shot worker.
pub(super) fn apply() -> io::Result<()> {
    apply_resource_limits(true)?;
    #[cfg(target_os = "linux")]
    linux::restrict()?;
    Ok(())
}

/// The same limits and confinement without the lifetime CPU budget, for a persistent worker.
pub(super) fn apply_persistent() -> io::Result<()> {
    apply_resource_limits(false)?;
    #[cfg(target_os = "linux")]
    linux::restrict()?;
    Ok(())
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
}
