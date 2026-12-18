//! A pass-through global allocator with an opt-in, process-wide live-heap cap.
//!
//! The relay binary installs [`CappedAllocator`] as its global allocator. It forwards every call
//! to [`System`] and does no accounting until a one-shot or persistent decode worker calls
//! [`enable`] before it reads untrusted bytes. From then on an allocation that would take the
//! live heap above the cap fails (returns null), and Rust's allocation-error handler aborts the
//! worker, which the supervising relay observes as a failed worker.
//!
//! This is the macOS stand-in for Linux `RLIMIT_AS`, which Darwin accepts but does not enforce;
//! the relay applies it on every Unix as a second bound. It counts Rust heap allocations only:
//! thread stacks, the executable image and allocations made outside the Rust allocator are not
//! counted (the relay's decoders are pure Rust and the workers are single-threaded).
use std::{
    alloc::{GlobalAlloc, Layout, System},
    sync::atomic::{AtomicBool, AtomicIsize, Ordering},
};

static ENABLED: AtomicBool = AtomicBool::new(false);
static CAP: AtomicIsize = AtomicIsize::new(isize::MAX);
/// Live bytes allocated since [`enable`]. Blocks allocated before then and freed afterwards make
/// it negative, which loosens the cap by at most that pre-enable footprint.
static LIVE: AtomicIsize = AtomicIsize::new(0);

/// Forwards to [`System`]; enforces the cap only after [`enable`].
pub struct CappedAllocator;

/// Start enforcing `cap_bytes` of live heap for the rest of this process. A later call can only
/// lower the cap.
pub fn enable(cap_bytes: usize) {
    let cap = isize::try_from(cap_bytes).unwrap_or(isize::MAX);
    CAP.fetch_min(cap, Ordering::SeqCst);
    ENABLED.store(true, Ordering::SeqCst);
}

/// Whether [`enable`] has been called in this process.
#[must_use]
pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

fn size(bytes: usize) -> isize {
    isize::try_from(bytes).unwrap_or(isize::MAX)
}

/// Reserve `bytes` against the cap, or refuse without changing the count.
fn reserve(bytes: usize) -> bool {
    if !ENABLED.load(Ordering::Relaxed) {
        return true;
    }
    let bytes = size(bytes);
    let cap = CAP.load(Ordering::Relaxed);
    LIVE.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |live| {
        live.checked_add(bytes).filter(|next| *next <= cap)
    })
    .is_ok()
}

fn release(bytes: usize) {
    if ENABLED.load(Ordering::Relaxed) {
        LIVE.fetch_sub(size(bytes), Ordering::Relaxed);
    }
}

// SAFETY: every method forwards to `System` with the caller's arguments unchanged, so `System`'s
// guarantees hold; the cap only turns some allocations into a null return, which callers of
// `GlobalAlloc` must already handle.
unsafe impl GlobalAlloc for CappedAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if !reserve(layout.size()) {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller upholds `GlobalAlloc::alloc`'s contract for `layout`.
        let pointer = unsafe { System.alloc(layout) };
        if pointer.is_null() {
            release(layout.size());
        }
        pointer
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        if !reserve(layout.size()) {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller upholds `GlobalAlloc::alloc_zeroed`'s contract for `layout`.
        let pointer = unsafe { System.alloc_zeroed(layout) };
        if pointer.is_null() {
            release(layout.size());
        }
        pointer
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        // SAFETY: `pointer` was allocated by this allocator, which is `System`, with `layout`.
        unsafe { System.dealloc(pointer, layout) };
        release(layout.size());
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let old_size = layout.size();
        if new_size > old_size && !reserve(new_size - old_size) {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller upholds `GlobalAlloc::realloc`'s contract; `pointer` came from
        // `System` with `layout`.
        let moved = unsafe { System.realloc(pointer, layout, new_size) };
        if moved.is_null() {
            if new_size > old_size {
                release(new_size - old_size);
            }
        } else if new_size < old_size {
            release(old_size - new_size);
        }
        moved
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // These tests use the allocator directly rather than installing it, so they share the
    // process-wide counters only with each other; one test covers the whole sequence.
    #[test]
    fn refuses_only_growth_beyond_the_cap_and_returns_released_bytes() {
        let allocator = CappedAllocator;
        let small = Layout::from_size_align(1024, 8).unwrap_or_else(|_| unreachable!());
        let large = Layout::from_size_align(8 * 1024 * 1024, 8).unwrap_or_else(|_| unreachable!());
        // SAFETY: non-zero layouts; every successful block is freed with its own layout.
        unsafe {
            let before = allocator.alloc(large);
            assert!(!before.is_null());
            assert!(!enabled());
            enable(4 * 1024 * 1024);
            enable(usize::MAX);
            assert!(enabled());
            assert!(allocator.alloc(large).is_null(), "the cap only ever lowers");
            let block = allocator.alloc_zeroed(small);
            assert!(!block.is_null());
            let grown = allocator.realloc(block, small, 3 * 1024 * 1024);
            assert!(!grown.is_null());
            let grown_layout =
                Layout::from_size_align(3 * 1024 * 1024, 8).unwrap_or_else(|_| unreachable!());
            assert!(allocator.realloc(grown, grown_layout, 5 * 1024 * 1024).is_null());
            allocator.dealloc(grown, grown_layout);
            // Freeing a pre-enable block loosens the count by its size, never below the cap.
            allocator.dealloc(before, large);
            let again = allocator.alloc(large);
            assert!(!again.is_null());
            allocator.dealloc(again, large);
        }
    }
}
