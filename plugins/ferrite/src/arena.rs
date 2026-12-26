// plugins/ferrite/src/arena.rs
//
// This module's allocator: a fixed block of memory, so that the module never grows. nam-rs is a std crate and std's own
// allocator calls memory.grow, which docs/module-abi.md forbids after jig_init and which detaches every view a host holds. It
// could also be reached from jig_process: a failed bounds check panics, and std's panic code can allocate. Whether a compiler left that
// path in the module changed with the compiler's version. With no memory.grow in the module there is nothing to reach.
//
// Free space is a list in address order, taken first fit, and neighbours are joined when a piece is given back. Loading a model is the only
// thing that uses it. When it is full, alloc returns null, Rust traps, and the processor starts a fresh instance.
use core::alloc::{GlobalAlloc, Layout};
use core::cell::UnsafeCell;
use core::ptr::null_mut;

/// Every piece is a whole number of these and begins on one, so a freed piece always has room for its place in the list.
const GRAIN: usize = 16;

struct Free {
    size: usize,
    next: *mut Free,
}

#[repr(C, align(16))]
struct Space<const N: usize>(UnsafeCell<[u8; N]>);

pub struct Arena<const N: usize> {
    space: Space<N>,
    first: UnsafeCell<*mut Free>,
    begun: UnsafeCell<bool>,
}

// One thread calls every export of an instance, strictly in sequence, as src/lib.rs says of its own statics.
unsafe impl<const N: usize> Sync for Arena<N> {}

impl<const N: usize> Arena<N> {
    pub const fn new() -> Self {
        assert!(N % GRAIN == 0 && N > 0);
        // Zeros, so it costs a module nothing in size.
        Arena { space: Space(UnsafeCell::new([0; N])), first: UnsafeCell::new(null_mut()), begun: UnsafeCell::new(false) }
    }

    fn rounded(size: usize) -> Option<usize> {
        size.max(1).checked_next_multiple_of(GRAIN)
    }

    unsafe fn begin(&self) {
        if *self.begun.get() {
            return;
        }
        *self.begun.get() = true;
        let whole = self.space.0.get() as *mut Free;
        whole.write(Free { size: N, next: null_mut() });
        *self.first.get() = whole;
    }

    /// Bytes free in all, and in how many pieces.
    #[cfg(test)]
    fn free(&self) -> (usize, usize) {
        let (mut bytes, mut pieces) = (0, 0);
        unsafe {
            self.begin();
            let mut at = *self.first.get();
            while !at.is_null() {
                bytes += (*at).size;
                pieces += 1;
                at = (*at).next;
            }
        }
        (bytes, pieces)
    }
}

unsafe impl<const N: usize> GlobalAlloc for Arena<N> {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let size = match Self::rounded(layout.size()) {
            Some(size) if layout.align() <= GRAIN => size,
            _ => return null_mut(),
        };
        self.begin();
        let mut link = self.first.get();
        while !(*link).is_null() {
            let piece = *link;
            let left = (*piece).size;
            if left >= size {
                if left == size {
                    *link = (*piece).next;
                } else {
                    let rest = (piece as *mut u8).add(size) as *mut Free;
                    rest.write(Free { size: left - size, next: (*piece).next });
                    *link = rest;
                }
                return piece as *mut u8;
            }
            link = &raw mut (*piece).next;
        }
        null_mut()
    }

    unsafe fn dealloc(&self, given: *mut u8, layout: Layout) {
        // The same rounding that alloc did for this layout, so it cannot fail here.
        let size = match Self::rounded(layout.size()) {
            Some(size) => size,
            None => return,
        };
        let piece = given as *mut Free;
        let mut before: *mut Free = null_mut();
        let mut after = *self.first.get();
        while !after.is_null() && after < piece {
            before = after;
            after = (*after).next;
        }
        piece.write(Free { size, next: after });
        if !after.is_null() && given.add(size) == after as *mut u8 {
            (*piece).size += (*after).size;
            (*piece).next = (*after).next;
        }
        if before.is_null() {
            *self.first.get() = piece;
        } else if (before as *mut u8).add((*before).size) == given {
            (*before).size += (*piece).size;
            (*before).next = (*piece).next;
        } else {
            (*before).next = piece;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIZE: usize = 1 << 16;

    fn layout(size: usize) -> Layout {
        Layout::from_size_align(size, 8).unwrap()
    }

    #[test]
    fn pieces_never_overlap_and_all_of_it_comes_back() {
        static ARENA: Arena<SIZE> = Arena::new();
        let mut seed = 7u32;
        let mut random = |below: usize| {
            seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
            (seed >> 8) as usize % below
        };
        let mut held: Vec<(*mut u8, usize, u8)> = Vec::new();
        let mut refused = 0;
        for turn in 0..50_000usize {
            if held.is_empty() || random(5) < 3 {
                let size = 1 + random(900);
                let at = unsafe { ARENA.alloc(layout(size)) };
                if at.is_null() {
                    refused += 1;
                } else {
                    assert_eq!(at as usize % GRAIN, 0);
                    unsafe { at.write_bytes(turn as u8, size) };
                    held.push((at, size, turn as u8));
                }
            } else {
                let (at, size, mark) = held.swap_remove(random(held.len()));
                assert!(unsafe { core::slice::from_raw_parts(at, size) }.iter().all(|&b| b == mark), "something else wrote here");
                unsafe { ARENA.dealloc(at, layout(size)) };
            }
        }
        assert!(refused > 0, "it was never full, so being full was not tried");
        for (at, size, mark) in held {
            assert!(unsafe { core::slice::from_raw_parts(at, size) }.iter().all(|&b| b == mark));
            unsafe { ARENA.dealloc(at, layout(size)) };
        }
        assert_eq!(ARENA.free(), (SIZE, 1));
    }

    #[test]
    fn takes_all_of_it_and_refuses_what_does_not_fit() {
        static ARENA: Arena<SIZE> = Arena::new();
        unsafe {
            assert!(ARENA.alloc(layout(SIZE + 1)).is_null());
            assert!(ARENA.alloc(Layout::from_size_align(8, 64).unwrap()).is_null());
            assert!(ARENA.alloc(layout(isize::MAX as usize - 7)).is_null());
            let all = ARENA.alloc(layout(SIZE));
            assert!(!all.is_null());
            assert!(ARENA.alloc(layout(1)).is_null());
            ARENA.dealloc(all, layout(SIZE));
        }
        assert_eq!(ARENA.free(), (SIZE, 1));
    }
}
