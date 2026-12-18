//! A playing game's picture read from the engine's shared picture (`frame.show`): the engine
//! copies each frame on the graphics card into one of three IOSurfaces of this user's on this
//! Mac and answers which to show; its pixels are read here as they are, 8-bit RGBA with rows
//! from the top, with nothing read back, encoded as a PNG, made text or decoded on the way.
//! The engine writes a picture again two calls after it answered it, so it is read at once.

/// The pixels of the shared picture `id`, `width` by `height`, as RGBA rows from the top with
/// no padding; none when this Mac has no such picture or it is not that size.
#[cfg(target_os = "macos")]
pub(crate) fn rgba(id: u32, width: u32, height: u32) -> Option<Vec<u8>> {
    use std::ffi::c_void;
    type Surface = *mut c_void;
    #[link(name = "IOSurface", kind = "framework")]
    unsafe extern "C" {
        fn IOSurfaceLookup(id: u32) -> Surface;
        fn IOSurfaceLock(surface: Surface, options: u32, seed: *mut u32) -> i32;
        fn IOSurfaceUnlock(surface: Surface, options: u32, seed: *mut u32) -> i32;
        fn IOSurfaceGetBaseAddress(surface: Surface) -> *const u8;
        fn IOSurfaceGetBytesPerRow(surface: Surface) -> usize;
        fn IOSurfaceGetWidth(surface: Surface) -> usize;
        fn IOSurfaceGetHeight(surface: Surface) -> usize;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(object: *const c_void);
    }
    const READ_ONLY: u32 = 1;
    let (width, height) = (width as usize, height as usize);
    // SAFETY: the surface is looked up, locked for reading, read within its own size (its width
    // and height checked against the picture's, each row within its bytes per row) and unlocked,
    // and the reference the lookup gave is released once; nothing of it is kept.
    unsafe {
        let surface = IOSurfaceLookup(id);
        if surface.is_null() {
            return None;
        }
        let mut out = None;
        if IOSurfaceGetWidth(surface) == width
            && IOSurfaceGetHeight(surface) == height
            && IOSurfaceLock(surface, READ_ONLY, std::ptr::null_mut()) == 0
        {
            let (base, stride) = (IOSurfaceGetBaseAddress(surface), IOSurfaceGetBytesPerRow(surface));
            if !base.is_null() && stride >= width * 4 {
                let mut pixels = Vec::with_capacity(width * height * 4);
                for row in 0..height {
                    pixels.extend_from_slice(std::slice::from_raw_parts(base.add(row * stride), width * 4));
                }
                out = Some(pixels);
            }
            IOSurfaceUnlock(surface, READ_ONLY, std::ptr::null_mut());
        }
        CFRelease(surface);
        out
    }
}

/// Elsewhere than macOS the engine refuses `frame.show`, and nothing is read.
#[cfg(not(target_os = "macos"))]
pub(crate) fn rgba(_id: u32, _width: u32, _height: u32) -> Option<Vec<u8>> {
    None
}
