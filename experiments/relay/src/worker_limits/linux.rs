//! Kernel restrictions for the relay's one-shot Linux workers.
use std::io;

pub(super) fn restrict() -> io::Result<()> {
    #[cfg(all(target_endian = "little", any(target_arch = "x86_64", target_arch = "aarch64")))]
    {
        filter::install()
    }
    #[cfg(not(all(
        target_endian = "little",
        any(target_arch = "x86_64", target_arch = "aarch64")
    )))]
    {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "decode worker confinement is unavailable on this Linux ABI",
        ))
    }
}

#[cfg(all(target_endian = "little", any(target_arch = "x86_64", target_arch = "aarch64")))]
mod filter {
    use seccompiler::{
        BpfProgram, SeccompAction, SeccompCmpArgLen, SeccompCmpOp, SeccompCondition, SeccompFilter,
        SeccompRule, apply_filter_all_threads,
    };
    use std::{collections::BTreeMap, io};

    fn argument(index: u8, comparison: SeccompCmpOp, value: u64) -> io::Result<SeccompRule> {
        let condition = SeccompCondition::new(index, SeccompCmpArgLen::Dword, comparison, value)
            .map_err(io::Error::other)?;
        SeccompRule::new(vec![condition]).map_err(io::Error::other)
    }

    pub(super) fn install() -> io::Result<()> {
        let stdin = vec![argument(0, SeccompCmpOp::Eq, 0)?];
        let output = vec![argument(0, SeccompCmpOp::Eq, 1)?, argument(0, SeccompCmpOp::Eq, 2)?];
        // Anonymous mappings ignore the file descriptor. File-backed mappings are denied,
        // including mappings of descriptors the embedder may have left open.
        let anonymous = libc::MAP_ANONYMOUS as u64;
        let mut allowed = BTreeMap::from([
            (libc::SYS_read, stdin.clone()),
            (libc::SYS_readv, stdin),
            (libc::SYS_write, output.clone()),
            (libc::SYS_writev, output),
            (libc::SYS_mmap, vec![argument(3, SeccompCmpOp::MaskedEq(anonymous), anonymous)?]),
        ]);
        // Allocation, synchronization, timing, entropy, normal signal handling and exit.
        allowed.extend(
            [
                libc::SYS_brk,
                libc::SYS_munmap,
                libc::SYS_mremap,
                libc::SYS_mprotect,
                libc::SYS_madvise,
                libc::SYS_futex,
                libc::SYS_sched_yield,
                libc::SYS_clock_gettime,
                libc::SYS_getrandom,
                libc::SYS_rt_sigaction,
                libc::SYS_rt_sigprocmask,
                libc::SYS_rt_sigreturn,
                libc::SYS_sigaltstack,
                libc::SYS_close,
                libc::SYS_exit,
                libc::SYS_exit_group,
            ]
            .map(|number| (number, Vec::new())),
        );
        let architecture = std::env::consts::ARCH.try_into().map_err(io::Error::other)?;
        let filter = SeccompFilter::new(
            allowed,
            SeccompAction::Errno(libc::EPERM as u32),
            SeccompAction::Allow,
            architecture,
        )
        .map_err(io::Error::other)?;
        let program: BpfProgram = filter.try_into().map_err(io::Error::other)?;
        apply_filter_all_threads(&program).map_err(io::Error::other)
    }
}
