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
//! Confinement (owner decision 2026-12-23: on by default, public serving on Linux only): Linux
//! workers install a seccomp allowlist (`linux.rs`) that denies every file open, socket and
//! process creation unless the operator opted out for development with [`WORKER_SANDBOX_ENV`]`=0`.
//! macOS is a development platform: its workers enter a deny-all Seatbelt sandbox
//! (`breditor-relay-worker-sandbox`) only with [`WORKER_SANDBOX_ENV`]`=1`. Other Unix platforms
//! have no confinement and refuse `1`. A worker whose sandbox cannot be established refuses its
//! job with a [`WorkerSetupError`] and [`SANDBOX_REFUSED_EXIT`]; there is no unconfined fallback.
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

/// The operator's [`WORKER_SANDBOX_ENV`] setting.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SandboxSetting {
    /// Unset: confined on Linux, unconfined on macOS and other Unix.
    Default,
    /// `1`: confined on Linux and macOS, refused elsewhere.
    On,
    /// `0`: the development opt-out. Workers run unconfined; `--public` serving refuses it.
    Off,
}

/// Exit status of a worker that refused its job because its sandbox setting was invalid or the
/// sandbox could not be established (`EX_CONFIG` from `sysexits.h`).
pub(super) const SANDBOX_REFUSED_EXIT: i32 = 78;

/// Why a worker refused its job before reading any untrusted byte.
#[derive(Debug)]
pub(super) enum WorkerSetupError {
    /// [`WORKER_SANDBOX_ENV`] holds a value other than unset, `0` or `1`.
    InvalidSetting,
    /// [`WORKER_SANDBOX_ENV`]`=1` on a platform without a worker sandbox.
    Unsupported,
    /// The platform sandbox could not be established; the worker does not run unconfined.
    SandboxUnavailable(io::Error),
    /// A resource limit could not be lowered.
    Limits(io::Error),
}

impl WorkerSetupError {
    /// The worker's exit status: [`SANDBOX_REFUSED_EXIT`] for every sandbox refusal.
    pub(super) fn exit_code(&self) -> i32 {
        match self {
            Self::Limits(_) => 1,
            _ => SANDBOX_REFUSED_EXIT,
        }
    }
}

impl std::fmt::Display for WorkerSetupError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidSetting => write!(formatter, "{WORKER_SANDBOX_ENV} must be unset, 0 or 1"),
            Self::Unsupported => {
                write!(formatter, "{WORKER_SANDBOX_ENV}=1 is supported on Linux and macOS only")
            }
            Self::SandboxUnavailable(error) => {
                write!(formatter, "the worker sandbox could not be established: {error}")
            }
            Self::Limits(error) => {
                write!(formatter, "the worker limits could not be applied: {error}")
            }
        }
    }
}

impl std::error::Error for WorkerSetupError {}

fn parse_setting(value: Option<&std::ffi::OsStr>) -> Result<SandboxSetting, WorkerSetupError> {
    match value {
        None => Ok(SandboxSetting::Default),
        Some(value) if value == "1" => Ok(SandboxSetting::On),
        Some(value) if value == "0" => Ok(SandboxSetting::Off),
        Some(_) => Err(WorkerSetupError::InvalidSetting),
    }
}

/// The operator's setting; any value other than unset, `0` or `1` is refused, not guessed at.
pub(super) fn sandbox_setting() -> Result<SandboxSetting, WorkerSetupError> {
    parse_setting(std::env::var_os(WORKER_SANDBOX_ENV).as_deref())
}

/// Whether a worker under `setting` must enter the platform sandbox.
fn confined(setting: SandboxSetting) -> Result<bool, WorkerSetupError> {
    if cfg!(target_os = "linux") {
        Ok(setting != SandboxSetting::Off)
    } else if cfg!(target_os = "macos") {
        Ok(setting == SandboxSetting::On)
    } else if setting == SandboxSetting::On {
        Err(WorkerSetupError::Unsupported)
    } else {
        Ok(false)
    }
}

/// Refuse to start a relay whose sandbox setting no worker could honour, instead of failing every
/// worker later.
pub(super) fn check_sandbox_setting() -> Result<(), WorkerSetupError> {
    confined(sandbox_setting()?).map(drop)
}

/// The `serve` and `serve-documents` policy: `--public` refuses the development opt-out, and
/// the returned warning (if any) is printed at startup. Public serving is supported on Linux only.
pub(super) fn check_serving(
    setting: SandboxSetting,
    public: bool,
    linux: bool,
) -> Result<Option<String>, String> {
    match (setting, public) {
        (SandboxSetting::Off, true) => Err(format!(
            "{WORKER_SANDBOX_ENV}=0 is a development opt-out and is refused with --public; \
             unset it to confine workers"
        )),
        (SandboxSetting::Off, false) => Ok(Some(format!(
            "WARNING: {WORKER_SANDBOX_ENV}=0: decode and mirror workers run WITHOUT the OS \
             sandbox. Development use only; never expose this relay."
        ))),
        (_, true) if !linux => Ok(Some(
            "WARNING: public serving is supported on Linux only; on this platform the relay \
             is for development and its workers are not confined by default."
                .to_owned(),
        )),
        _ => Ok(None),
    }
}

/// Enter the platform sandbox when `confined`, through `enter`. A failure is a refusal, never a
/// fallback to running unconfined.
fn confine_with(
    confined: bool,
    enter: impl FnOnce() -> io::Result<()>,
) -> Result<(), WorkerSetupError> {
    if confined { enter().map_err(WorkerSetupError::SandboxUnavailable) } else { Ok(()) }
}

/// Confine the worker for the rest of its life. Runs last, after the resource limits.
fn confine(setting: SandboxSetting) -> Result<(), WorkerSetupError> {
    let confined = confined(setting)?;
    #[cfg(target_os = "linux")]
    {
        confine_with(confined, linux::restrict)
    }
    #[cfg(target_os = "macos")]
    {
        confine_with(confined, breditor_relay_worker_sandbox::enter)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        confine_with(confined, || {
            Err(io::Error::new(io::ErrorKind::Unsupported, "no worker sandbox on this platform"))
        })
    }
}

/// Limits and confinement for a one-shot worker.
pub(super) fn apply() -> Result<(), WorkerSetupError> {
    let setting = sandbox_setting()?;
    apply_resource_limits(true).map_err(WorkerSetupError::Limits)?;
    confine(setting)
}

/// The same limits and confinement without the lifetime CPU budget, for a persistent worker.
pub(super) fn apply_persistent() -> Result<(), WorkerSetupError> {
    let setting = sandbox_setting()?;
    apply_resource_limits(false).map_err(WorkerSetupError::Limits)?;
    confine(setting)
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

    /// A confined worker (Linux by default or with `1`, macOS with `1`) can still write its reply
    /// but cannot open, create or list files, use sockets or start processes. The development
    /// opt-out `0` (and macOS by default) leaves the worker unconfined, and any other value is
    /// refused before any limit is applied.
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
            for value in [None, Some("1"), Some("0"), Some("on"), Some("")] {
                let mut child = Command::new(std::env::current_exe()?);
                child
                    .args(["--exact", NAME, "--test-threads=1"])
                    .env(CHILD, listener.local_addr()?.to_string());
                match value {
                    Some(value) => child.env(WORKER_SANDBOX_ENV, value),
                    None => child.env_remove(WORKER_SANDBOX_ENV),
                };
                let output = child.output()?;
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

        let Ok(setting) = sandbox_setting() else {
            assert!(matches!(apply(), Err(WorkerSetupError::InvalidSetting)));
            assert!(matches!(apply_persistent(), Err(WorkerSetupError::InvalidSetting)));
            return Ok(());
        };
        if !confined(setting).map_err(io::Error::other)? {
            // The development opt-out (and macOS by default) applies the limits but no sandbox.
            assert!(setting == SandboxSetting::Off || cfg!(target_os = "macos"));
            apply().map_err(io::Error::other)?;
            drop(File::open(std::env::current_exe()?)?);
            return Ok(());
        }
        let peer: SocketAddr =
            listener_address.to_string_lossy().parse().map_err(io::Error::other)?;
        let executable = std::env::current_exe()?;
        let scratch = std::env::temp_dir().join(format!("breditor-sandbox-{}", std::process::id()));
        // Everything below works before confinement.
        drop(File::open(&executable)?);
        drop(TcpStream::connect(peer)?);
        apply().map_err(io::Error::other)?;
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

    #[test]
    fn settings_are_unset_zero_or_one() {
        use std::ffi::OsStr;
        assert_eq!(parse_setting(None).ok(), Some(SandboxSetting::Default));
        assert_eq!(parse_setting(Some(OsStr::new("1"))).ok(), Some(SandboxSetting::On));
        assert_eq!(parse_setting(Some(OsStr::new("0"))).ok(), Some(SandboxSetting::Off));
        for value in ["", "on", "off", "true", " 1", "01"] {
            assert!(matches!(
                parse_setting(Some(OsStr::new(value))),
                Err(WorkerSetupError::InvalidSetting)
            ));
        }
    }

    /// Owner decision 2026-12-23: confinement is the default on Linux, opt-in on macOS.
    #[test]
    fn confinement_is_on_by_default_on_linux_only() {
        assert_eq!(confined(SandboxSetting::Default).ok(), Some(cfg!(target_os = "linux")));
        assert_eq!(confined(SandboxSetting::Off).ok(), Some(false));
        if cfg!(any(target_os = "linux", target_os = "macos")) {
            assert_eq!(confined(SandboxSetting::On).ok(), Some(true));
        } else {
            assert!(matches!(confined(SandboxSetting::On), Err(WorkerSetupError::Unsupported)));
        }
    }

    /// A sandbox that cannot be established refuses the job with the typed error and exit
    /// status; the opt-out never calls the installer.
    #[test]
    fn a_failed_sandbox_refuses_instead_of_running_unconfined() {
        let refused = confine_with(true, || Err(io::Error::other("injected sandbox failure")));
        let Err(error) = refused else { panic!("a failed sandbox was accepted") };
        assert!(matches!(error, WorkerSetupError::SandboxUnavailable(_)));
        assert_eq!(error.exit_code(), SANDBOX_REFUSED_EXIT);
        assert!(error.to_string().contains("injected sandbox failure"));
        assert!(confine_with(true, || Ok(())).is_ok());
        assert!(confine_with(false, || panic!("the opt-out entered the sandbox")).is_ok());
        assert_eq!(WorkerSetupError::InvalidSetting.exit_code(), SANDBOX_REFUSED_EXIT);
        assert_eq!(WorkerSetupError::Unsupported.exit_code(), SANDBOX_REFUSED_EXIT);
        assert_eq!(WorkerSetupError::Limits(io::Error::other("rlimit")).exit_code(), 1);
    }

    #[test]
    fn public_serving_refuses_the_opt_out_and_warns_off_linux() {
        use SandboxSetting::{Default, Off, On};
        assert!(check_serving(Off, true, true).unwrap_err().contains(WORKER_SANDBOX_ENV));
        assert!(check_serving(Off, true, false).is_err());
        let warning = check_serving(Off, false, true).ok().flatten().unwrap_or_default();
        assert!(warning.starts_with("WARNING") && warning.contains("WITHOUT the OS sandbox"));
        for setting in [Default, On] {
            assert_eq!(check_serving(setting, true, true), Ok(None));
            assert_eq!(check_serving(setting, false, true), Ok(None));
            assert_eq!(check_serving(setting, false, false), Ok(None));
            let warning = check_serving(setting, true, false).ok().flatten().unwrap_or_default();
            assert!(warning.contains("Linux only"), "{warning}");
        }
    }
}
