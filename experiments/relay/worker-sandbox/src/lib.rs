//! Opt-in macOS Seatbelt confinement for the reference relay's decode workers.
//!
//! [`enter`] applies [`PROFILE`] to the calling process with `sandbox_init`, the system's
//! (deprecated but still shipped) Seatbelt entry point, before the worker reads untrusted bytes.
//! The profile denies every operation the kernel's sandbox policy mediates: opening, creating or
//! inspecting files, sockets and other network use, `exec`, `fork`, Mach and XPC service
//! lookups, IPC, signalling other processes and writing system settings. Reads and writes on
//! descriptors the worker already holds (its stdin, stdout and stderr pipes) are not mediated
//! and keep working. The sandbox cannot be lifted and is inherited by any child.
//!
//! On every other platform [`enter`] returns [`std::io::ErrorKind::Unsupported`]: Linux workers
//! use the relay's seccomp filter instead.
use std::{ffi::CStr, io};

/// The Seatbelt profile a confined worker runs under: deny everything.
pub const PROFILE: &CStr = c"(version 1)\n(deny default)\n";

/// Confine the calling process with [`PROFILE`] for the rest of its life.
///
/// # Errors
///
/// Fails when the platform has no Seatbelt sandbox or the kernel refuses the profile; the
/// caller must then not read untrusted input.
pub fn enter() -> io::Result<()> {
    imp::enter()
}

#[cfg(target_os = "macos")]
mod imp {
    use std::{
        ffi::{CStr, c_char, c_int},
        io, ptr,
    };

    unsafe extern "C" {
        /// `int sandbox_init(const char *profile, uint64_t flags, char **errorbuf)` from
        /// `<sandbox.h>`; with `flags == 0` the profile is Seatbelt profile source.
        fn sandbox_init(profile: *const c_char, flags: u64, errorbuf: *mut *mut c_char) -> c_int;
        /// `void sandbox_free_error(char *errorbuf)` from `<sandbox.h>`.
        fn sandbox_free_error(errorbuf: *mut c_char);
    }

    pub(super) fn enter() -> io::Result<()> {
        let profile = super::PROFILE;
        let mut error: *mut c_char = ptr::null_mut();
        // SAFETY: `profile` is a valid NUL-terminated string that outlives the call, flags 0
        // selects profile source, and `error` is a valid out-pointer the call may set.
        let status = unsafe { sandbox_init(profile.as_ptr(), 0, &raw mut error) };
        if status == 0 {
            return Ok(());
        }
        let message = if error.is_null() {
            String::from("sandbox_init refused the worker profile")
        } else {
            // SAFETY: on failure `sandbox_init` stores a NUL-terminated message it allocated,
            // which is read once here and then released with `sandbox_free_error`.
            let text = unsafe { CStr::from_ptr(error) }.to_string_lossy().into_owned();
            // SAFETY: `error` came from `sandbox_init` and is freed exactly once.
            unsafe { sandbox_free_error(error) };
            format!("sandbox_init refused the worker profile: {text}")
        };
        Err(io::Error::other(message))
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use std::io;

    pub(super) fn enter() -> io::Result<()> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "the Seatbelt worker sandbox is available on macOS only",
        ))
    }
}
