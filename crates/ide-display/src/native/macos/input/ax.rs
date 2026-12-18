use super::*;
use objc2::rc::Retained;
use objc2_core_foundation::{CGPoint, CGSize};
use objc2_foundation::NSString;
use std::ffi::c_void;

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Range {
    pub location: isize,
    pub length: isize,
}
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXUIElementCreateApplication(pid: i32) -> *const c_void;
    fn AXUIElementGetTypeID() -> usize;
    fn AXUIElementGetPid(element: *const c_void, pid: *mut i32) -> i32;
    fn AXUIElementCopyAttributeValue(element: *const c_void, key: *const c_void, value: *mut *const c_void) -> i32;
    fn AXUIElementIsAttributeSettable(element: *const c_void, key: *const c_void, value: *mut u8) -> i32;
    fn AXUIElementSetAttributeValue(element: *const c_void, key: *const c_void, value: *const c_void) -> i32;
    fn AXUIElementCopyActionNames(element: *const c_void, value: *mut *const c_void) -> i32;
    fn AXUIElementPerformAction(element: *const c_void, action: *const c_void) -> i32;
    fn AXUIElementCopyElementAtPosition(element: *const c_void, x: f32, y: f32, value: *mut *const c_void) -> i32;
    fn AXUIElementSetMessagingTimeout(element: *const c_void, seconds: f32) -> i32;
    fn AXValueGetTypeID() -> usize;
    fn AXValueGetValue(value: *const c_void, kind: u32, output: *mut c_void) -> u8;
    fn AXValueCreate(kind: u32, value: *const c_void) -> *const c_void;
    fn CFGetTypeID(value: *const c_void) -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFArrayGetCount(value: *const c_void) -> isize;
    fn CFArrayGetValueAtIndex(value: *const c_void, index: isize) -> *const c_void;
    fn CFStringGetTypeID() -> usize;
    fn CFStringGetLength(value: *const c_void) -> isize;
    fn CFNumberGetTypeID() -> usize;
    fn CFNumberGetValue(value: *const c_void, kind: isize, result: *mut c_void) -> u8;
    fn CFNumberCreate(allocator: *const c_void, kind: isize, value: *const c_void) -> *const c_void;
    fn CFBooleanGetTypeID() -> usize;
    fn CFBooleanGetValue(value: *const c_void) -> u8;
    fn CFEqual(a: *const c_void, b: *const c_void) -> u8;
    fn CFRetain(value: *const c_void) -> *const c_void;
    fn CFRelease(value: *const c_void);
    static kCFBooleanTrue: *const c_void;
}
pub(super) struct Value(*const c_void);
impl Drop for Value {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}
impl Clone for Value {
    fn clone(&self) -> Self {
        Self(unsafe { CFRetain(self.0) })
    }
}
fn failure() -> IdeError {
    IdeError::unavailable("This control does not support the requested Accessibility operation.")
}
fn status(code: i32) -> IdeResult<()> {
    if code == 0 {
        Ok(())
    } else if code == -25204 {
        Err(IdeError::unavailable("The app did not confirm the control operation. Check its state before retrying."))
    } else {
        Err(failure())
    }
}
impl Value {
    fn owned(pointer: *const c_void) -> IdeResult<Self> {
        if pointer.is_null() {
            return Err(failure());
        }
        let value = Self(pointer);
        if unsafe { CFGetTypeID(pointer) == AXUIElementGetTypeID() } {
            status(unsafe { AXUIElementSetMessagingTimeout(pointer, 0.25) })?;
        }
        Ok(value)
    }
    fn element_type(&self) -> IdeResult<()> {
        if unsafe { CFGetTypeID(self.0) != AXUIElementGetTypeID() } { Err(failure()) } else { Ok(()) }
    }
    pub fn app(pid: i32) -> IdeResult<Self> {
        Self::owned(unsafe { AXUIElementCreateApplication(pid) })
    }
    pub fn get(&self, key: &str) -> IdeResult<Self> {
        self.element_type()?;
        let key = NSString::from_str(key);
        let mut value = std::ptr::null();
        status(unsafe { AXUIElementCopyAttributeValue(self.0, Retained::as_ptr(&key).cast(), &mut value) })?;
        Self::owned(value)
    }
    pub fn optional(&self, key: &str) -> IdeResult<Option<Self>> {
        self.element_type()?;
        let key = NSString::from_str(key);
        let mut value = std::ptr::null();
        let result = unsafe { AXUIElementCopyAttributeValue(self.0, Retained::as_ptr(&key).cast(), &mut value) };
        if result == -25205 || result == -25212 {
            return Ok(None);
        }
        status(result)?;
        Self::owned(value).map(Some)
    }
    pub fn array(&self, limit: usize) -> IdeResult<Vec<Self>> {
        if unsafe { CFGetTypeID(self.0) != CFArrayGetTypeID() } {
            return Err(failure());
        }
        let count = unsafe { CFArrayGetCount(self.0) };
        if count < 0 || count as usize > limit {
            return Err(IdeError::unavailable("The app exposes too many controls for bounded interaction."));
        }
        (0..count).map(|i| Self::owned(unsafe { CFRetain(CFArrayGetValueAtIndex(self.0, i)) })).collect()
    }
    pub fn string(&self, limit: usize) -> IdeResult<String> {
        if unsafe { CFGetTypeID(self.0) != CFStringGetTypeID() } {
            return Err(failure());
        }
        let length = unsafe { CFStringGetLength(self.0) };
        if length < 0 || length as usize > limit {
            return Err(IdeError::unavailable("This text control exceeds Device Preview's editing limit."));
        }
        Ok(unsafe { &*self.0.cast::<NSString>() }.to_string())
    }
    pub fn number(&self) -> IdeResult<f64> {
        if unsafe { CFGetTypeID(self.0) != CFNumberGetTypeID() } {
            return Err(failure());
        }
        let mut number: f64 = 0.0;
        if unsafe { CFNumberGetValue(self.0, 13, (&mut number as *mut f64).cast()) } == 0 || !number.is_finite() {
            return Err(failure());
        }
        Ok(number)
    }
    pub fn boolean(&self) -> IdeResult<bool> {
        if unsafe { CFGetTypeID(self.0) != CFBooleanGetTypeID() } {
            return Err(failure());
        }
        Ok(unsafe { CFBooleanGetValue(self.0) != 0 })
    }
    fn value_type(&self) -> IdeResult<()> {
        if unsafe { CFGetTypeID(self.0) != AXValueGetTypeID() } { Err(failure()) } else { Ok(()) }
    }
    pub fn range(&self) -> IdeResult<Range> {
        self.value_type()?;
        let mut r = Range { location: 0, length: 0 };
        if unsafe { AXValueGetValue(self.0, 4, (&mut r as *mut Range).cast()) } == 0 {
            return Err(failure());
        }
        Ok(r)
    }
    pub fn point(&self) -> IdeResult<CGPoint> {
        self.value_type()?;
        let mut p = CGPoint::new(0.0, 0.0);
        if unsafe { AXValueGetValue(self.0, 1, (&mut p as *mut CGPoint).cast()) } == 0 {
            return Err(failure());
        }
        Ok(p)
    }
    pub fn size(&self) -> IdeResult<CGSize> {
        self.value_type()?;
        let mut s = CGSize::new(0.0, 0.0);
        if unsafe { AXValueGetValue(self.0, 2, (&mut s as *mut CGSize).cast()) } == 0 {
            return Err(failure());
        }
        Ok(s)
    }
    pub fn same(&self, other: &Self) -> bool {
        unsafe { CFEqual(self.0, other.0) != 0 }
    }
    pub fn pid(&self) -> IdeResult<i32> {
        self.element_type()?;
        let mut pid = 0;
        status(unsafe { AXUIElementGetPid(self.0, &mut pid) })?;
        Ok(pid)
    }
    pub fn hit(&self, x: f64, y: f64) -> IdeResult<Self> {
        self.element_type()?;
        let mut value = std::ptr::null();
        status(unsafe { AXUIElementCopyElementAtPosition(self.0, x as f32, y as f32, &mut value) })?;
        Self::owned(value)
    }
    pub fn settable(&self, key: &str) -> IdeResult<bool> {
        self.element_type()?;
        let key = NSString::from_str(key);
        let mut value = 0;
        status(unsafe { AXUIElementIsAttributeSettable(self.0, Retained::as_ptr(&key).cast(), &mut value) })?;
        Ok(value != 0)
    }
    fn set(&self, key: &str, value: *const c_void) -> IdeResult<()> {
        self.element_type()?;
        let key = NSString::from_str(key);
        status(unsafe { AXUIElementSetAttributeValue(self.0, Retained::as_ptr(&key).cast(), value) })
    }
    pub fn set_string(&self, key: &str, value: &str) -> IdeResult<()> {
        let value = NSString::from_str(value);
        self.set(key, Retained::as_ptr(&value).cast())
    }
    pub fn focus(&self) -> IdeResult<()> {
        self.set("AXFocused", unsafe { kCFBooleanTrue })
    }
    pub fn set_number(&self, key: &str, value: f64) -> IdeResult<()> {
        let value = Self::owned(unsafe { CFNumberCreate(std::ptr::null(), 13, (&value as *const f64).cast()) })?;
        self.set(key, value.0)
    }
    pub fn set_range(&self, value: Range) -> IdeResult<()> {
        let value = Self::owned(unsafe { AXValueCreate(4, (&value as *const Range).cast()) })?;
        self.set("AXSelectedTextRange", value.0)
    }
    pub fn actions(&self) -> IdeResult<Vec<String>> {
        self.element_type()?;
        let mut value = std::ptr::null();
        status(unsafe { AXUIElementCopyActionNames(self.0, &mut value) })?;
        Self::owned(value)?.array(64)?.into_iter().map(|v| v.string(128)).collect()
    }
    pub fn perform(&self, action: &str) -> IdeResult<()> {
        self.element_type()?;
        let action = NSString::from_str(action);
        status(unsafe { AXUIElementPerformAction(self.0, Retained::as_ptr(&action).cast()) })
    }
}
