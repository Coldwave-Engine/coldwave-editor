//! Public AppKit construction supplies the window binding absent from generic CGEvents.
use super::*;
use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType};
use objc2_core_graphics::{CGEventType, CGScrollEventUnit};
use objc2_foundation::NSPoint;
use std::sync::atomic::{AtomicIsize, Ordering};

type Pair = (Retained<CGEvent>, Retained<CGEvent>);
static EVENT_NUMBER: AtomicIsize = AtomicIsize::new(1);
fn timestamp() -> IdeResult<f64> {
    let event = CGEvent::new(None).ok_or_else(event_error)?;
    Ok(CGEvent::timestamp(Some(&event)) as f64 / 1_000_000_000.0)
}
fn local(target: &Target, x: f64, y: f64) -> NSPoint {
    NSPoint::new(x * target.bounds[2], (1.0 - y) * target.bounds[3])
}
fn global(target: &Target, x: f64, y: f64) -> CGPoint {
    CGPoint::new(target.bounds[0] + x * target.bounds[2], target.bounds[1] + y * target.bounds[3])
}
fn bound(event: &CGEvent, target: &Target) -> IdeResult<()> {
    let cocoa = NSEvent::eventWithCGEvent(event).ok_or_else(event_error)?;
    if cocoa.windowNumber() != target.window.id as isize {
        return Err(IdeError::unavailable("The app window could not be bound to this input event."));
    }
    Ok(())
}
fn mouse(target: &Target, x: f64, y: f64, kind: NSEventType, number: isize) -> IdeResult<Retained<CGEvent>> {
    let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        kind, local(target, x, y), NSEventModifierFlags::empty(), timestamp()?, target.window.id as isize,
        None, number, 1, if kind == NSEventType::LeftMouseDown { 1.0 } else { 0.0 },
    ).ok_or_else(event_error)?;
    let cg = event.CGEvent().ok_or_else(event_error)?;
    // The foreign window is not an NSWindow in this process; supply its actual screen location.
    CGEvent::set_location(Some(&cg), global(target, x, y));
    bound(&cg, target)?;
    Ok(cg)
}
pub(super) fn click(target: &Target, x: f64, y: f64) -> IdeResult<Pair> {
    let number = EVENT_NUMBER.fetch_add(1, Ordering::Relaxed);
    Ok((
        mouse(target, x, y, NSEventType::LeftMouseDown, number)?,
        mouse(target, x, y, NSEventType::LeftMouseUp, number)?,
    ))
}
pub(super) fn keyboard(target: &Target, code: u16, text: &str) -> IdeResult<Pair> {
    let characters = NSString::from_str(text);
    let make = |kind| -> IdeResult<Retained<CGEvent>> {
        let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
            kind, NSPoint::new(0.0, 0.0), NSEventModifierFlags::empty(), timestamp()?, target.window.id as isize,
            None, &characters, &characters, false, code,
        ).ok_or_else(event_error)?;
        let cg = event.CGEvent().ok_or_else(event_error)?;
        // AppKit's CG bridge can regenerate characters from the key code. Preserve the requested Unicode payload.
        let encoded: Vec<u16> = text.encode_utf16().collect();
        unsafe {
            CGEvent::keyboard_set_unicode_string(Some(&cg), encoded.len() as _, encoded.as_ptr());
        }
        bound(&cg, target)?;
        Ok(cg)
    };
    Ok((make(NSEventType::KeyDown)?, make(NSEventType::KeyUp)?))
}
pub(super) fn scroll(target: &Target, x: f64, y: f64, dx: f64, dy: f64) -> IdeResult<Retained<CGEvent>> {
    let source = CGEvent::new_scroll_wheel_event2(None, CGScrollEventUnit::Pixel, 2, -dy as i32, -dx as i32, 0)
        .ok_or_else(event_error)?;
    // AppKit has no scroll factory. Preserve its public mouse-factory window binding,
    // then use documented Quartz type/scroll fields from a native scroll event.
    let event = mouse(target, x, y, NSEventType::MouseMoved, EVENT_NUMBER.fetch_add(1, Ordering::Relaxed))?;
    CGEvent::set_type(Some(&event), CGEventType::ScrollWheel);
    for field in [
        CGEventField::ScrollWheelEventDeltaAxis1,
        CGEventField::ScrollWheelEventDeltaAxis2,
        CGEventField::ScrollWheelEventDeltaAxis3,
        CGEventField::ScrollWheelEventPointDeltaAxis1,
        CGEventField::ScrollWheelEventPointDeltaAxis2,
        CGEventField::ScrollWheelEventPointDeltaAxis3,
        CGEventField::ScrollWheelEventIsContinuous,
        CGEventField::ScrollWheelEventScrollPhase,
        CGEventField::ScrollWheelEventMomentumPhase,
        CGEventField::ScrollWheelEventScrollCount,
    ] {
        CGEvent::set_integer_value_field(Some(&event), field, CGEvent::integer_value_field(Some(&source), field));
    }
    for field in [
        CGEventField::ScrollWheelEventFixedPtDeltaAxis1,
        CGEventField::ScrollWheelEventFixedPtDeltaAxis2,
        CGEventField::ScrollWheelEventFixedPtDeltaAxis3,
    ] {
        CGEvent::set_double_value_field(Some(&event), field, CGEvent::double_value_field(Some(&source), field));
    }
    bound(&event, target)?;
    Ok(event)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn target() -> Target {
        Target {
            window: DisplayWindow {
                id: 43123,
                app: "Synthetic".into(),
                title: "Synthetic".into(),
                width: 600,
                height: 512,
            },
            pid: 42,
            process_started: 1.0,
            bounds: [130.0, 659.0, 600.0, 512.0],
            simulator: None,
            orientation: None,
        }
    }
    fn round_trip(event: &CGEvent) -> Retained<NSEvent> {
        let data = CGEvent::new_data(None, Some(event)).unwrap();
        let decoded = CGEvent::from_data(None, Some(&data)).unwrap();
        NSEvent::eventWithCGEvent(&decoded).unwrap()
    }
    #[test]
    fn click_preserves_exact_foreign_window_through_quartz_serialization() {
        let target = target();
        let (down, up) = click(&target, 0.1942, 0.31055).unwrap();
        let a = round_trip(&down);
        let b = round_trip(&up);
        assert_eq!(a.windowNumber(), 43123);
        assert_eq!(b.windowNumber(), 43123);
        assert_eq!(a.r#type(), NSEventType::LeftMouseDown);
        assert_eq!(b.r#type(), NSEventType::LeftMouseUp);
        assert_eq!(a.eventNumber(), b.eventNumber());
        let point = CGEvent::location(Some(&down));
        assert!((point.x - 246.52).abs() < 0.01);
        assert!((point.y - 818.0016).abs() < 0.01);
        let point = local(&target, 0.1942, 0.31055);
        assert!((point.y - 352.9984).abs() < 0.01);
    }
    #[test]
    fn keyboard_preserves_foreign_window_and_quartz_unicode_payload() {
        let (down, up) = keyboard(&target(), 0, "A😀").unwrap();
        for (event, kind) in [(down, NSEventType::KeyDown), (up, NSEventType::KeyUp)] {
            let data = CGEvent::new_data(None, Some(&event)).unwrap();
            let decoded = CGEvent::from_data(None, Some(&data)).unwrap();
            let cocoa = NSEvent::eventWithCGEvent(&decoded).unwrap();
            assert_eq!(cocoa.windowNumber(), 43123);
            assert_eq!(cocoa.r#type(), kind);
            // NSEvent.characters may retranslate the virtual key code; Quartz carries the explicit input payload.
            let mut encoded = [0u16; 16];
            let mut length = 0;
            unsafe {
                CGEvent::keyboard_get_unicode_string(
                    Some(&decoded),
                    encoded.len() as _,
                    &mut length,
                    encoded.as_mut_ptr(),
                );
            }
            assert_eq!(String::from_utf16(&encoded[..length as usize]).unwrap(), "A😀");
        }
    }
    #[test]
    fn scroll_preserves_window_and_precise_deltas_without_dispatch() {
        let event = scroll(&target(), 0.5, 0.7, 12.0, 34.0).unwrap();
        let event = round_trip(&event);
        assert_eq!(event.windowNumber(), 43123);
        assert_eq!(event.r#type(), NSEventType::ScrollWheel);
        assert!(event.hasPreciseScrollingDeltas());
        assert_eq!(event.scrollingDeltaX(), -12.0);
        assert_eq!(event.scrollingDeltaY(), -34.0);
    }
}
