//! A playing game's pictures, taken by the window one at a time: the window says it has taken
//! the last picture sent, and only then is the next one sent (`ide_engine`'s `Handed`). Each
//! goes as bytes (`sent`), never as text.

use base64::Engine as _;
use ide_command::command;
use ide_core::IdeResult;
/// The header's event: the desktop's bindings carry its type (`commands::builder`), as no command names it.
pub use ide_engine::EngineEvent;

use crate::Host;

/// The window has taken the playing game's last picture: the next one may be sent. A window
/// that says this once is sent a picture only when it has taken the one before it.
#[command(trust = always)]
pub async fn engine_picture_taken(host: &Host, window: &str) -> IdeResult<()> {
    if let Some(session) = host.engine.get(host.owner_window(window)) {
        session.taken();
    }
    Ok(())
}

/// A playing game's event as the window is sent it (src/platform/enginePlayed.ts reads it): four
/// bytes (little-endian) saying the header's length, the header (the event as JSON, a picture's
/// `png` left empty), then the picture: its pixels as RGBA rows from the top when the engine
/// shared them (`frame.show`), else its PNG file, its base64 read here once. A megabyte of
/// picture made JSON text was 33 ms to send and read back, and the window then read the base64.
pub(super) fn sent(mut event: EngineEvent) -> Vec<u8> {
    let (png, rgba) = match &mut event {
        EngineEvent::Frame(frame) => (std::mem::take(&mut frame.png), frame.rgba.take()),
        _ => (String::new(), None),
    };
    // A picture read from the engine's shared picture goes as its pixels; a PNG's base64 is read
    // once. Not base64 (never from the engine): the picture goes without bytes, and is not drawn.
    let picture = rgba.unwrap_or_else(|| base64::engine::general_purpose::STANDARD.decode(png).unwrap_or_default());
    let header = serde_json::to_vec(&event).unwrap_or_default();
    let mut out = Vec::with_capacity(4 + header.len() + picture.len());
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(&header);
    out.extend_from_slice(&picture);
    out
}

ide_command::domain!(engine_pictures: engine_picture_taken);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_goes_as_its_png_bytes_after_a_header_without_them() {
        let frame =
            serde_json::json!({ "step": 7, "width": 2, "height": 1, "png": "iVBORw0KGgo=", "ms": 1.0, "sentAt": 0.0 });
        let frame = serde_json::from_value(frame).unwrap();
        let bytes = sent(EngineEvent::Frame(frame));
        let length = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&bytes[4..4 + length]).unwrap();
        assert_eq!(
            (header["kind"].as_str(), header["step"].as_u64(), header["png"].as_str()),
            (Some("frame"), Some(7), Some(""))
        );
        assert_eq!(&bytes[4 + length..], b"\x89PNG\r\n\x1a\n");
        let stopped = sent(EngineEvent::Paused);
        assert_eq!(stopped.len(), 4 + u32::from_le_bytes(stopped[..4].try_into().unwrap()) as usize);
    }

    #[test]
    fn a_picture_the_engine_shared_goes_as_its_pixels_with_nothing_encoded() {
        let frame = serde_json::json!({ "step": 9, "width": 2, "height": 1, "png": "", "ms": 1.0, "sentAt": 0.0 });
        let mut frame: ide_engine::EngineFrame = serde_json::from_value(frame).unwrap();
        frame.rgba = Some(vec![1, 2, 3, 255, 4, 5, 6, 255]);
        let bytes = sent(EngineEvent::Frame(frame));
        let length = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
        assert_eq!(&bytes[4 + length..], &[1, 2, 3, 255, 4, 5, 6, 255], "2 by 1 pixels, as they came");
        let header: serde_json::Value = serde_json::from_slice(&bytes[4..4 + length]).unwrap();
        assert_eq!(header.get("rgba"), None, "the pixels are never in the header's text");
    }
}
