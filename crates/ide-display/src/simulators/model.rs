use crate::*;
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Identity {
    Ios { udid: String, display: String, set: Option<std::path::PathBuf>, lease: Arc<super::ios::lifecycle::Lease> },
    Android { serial: String, transport: String, boot: String },
}
impl Identity {
    pub(crate) fn check(&self) -> IdeResult<()> {
        match self {
            Self::Ios { lease, .. } => lease.check(),
            _ => Ok(()),
        }
    }
    pub(crate) fn close(&self) {
        if let Self::Ios { lease, .. } = self {
            lease.close();
        }
    }
    pub(crate) fn target_id(&self) -> String {
        match self {
            Self::Ios { udid, .. } => format!("ios:{udid}"),
            Self::Android { serial, transport, .. } => format!("android:{transport}:{serial}"),
        }
    }
    pub(crate) fn kind(&self) -> DisplaySimulatorKind {
        match self {
            Self::Android { .. } => DisplaySimulatorKind::Android,
            Self::Ios { .. } => DisplaySimulatorKind::Ios,
        }
    }
}
pub(super) fn dimensions(bytes: &[u8]) -> IdeResult<(u32, u32)> {
    if bytes.len() < 33
        || &bytes[..8] != b"\x89PNG\r\n\x1a\n"
        || bytes[8..12] != [0, 0, 0, 13]
        || &bytes[12..16] != b"IHDR"
    {
        return Err(IdeError::unavailable("The simulator did not return a PNG frame."));
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
    let height = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
    if width == 0 || height == 0 || width > 4096 || height > 4096 || u64::from(width) * u64::from(height) > 8_000_000 {
        return Err(IdeError::unavailable("The simulator screen exceeds the preview dimensions."));
    }
    let mut offset = 8usize;
    let mut data = false;
    while let Some(header) = bytes.get(offset..offset + 8) {
        let length = u32::from_be_bytes(header[..4].try_into().unwrap()) as usize;
        let end = offset
            .checked_add(12)
            .and_then(|n| n.checked_add(length))
            .filter(|&n| n <= bytes.len())
            .ok_or_else(|| IdeError::unavailable("The simulator returned a truncated PNG frame."))?;
        if &header[4..8] == b"IDAT" && length > 0 {
            data = true;
        }
        if &header[4..8] == b"IEND" && length == 0 && data && end == bytes.len() {
            return Ok((width, height));
        }
        offset = end;
    }
    Err(IdeError::unavailable("The simulator returned an incomplete PNG frame."))
}
pub(super) fn frame(mut target: Target, png: Vec<u8>) -> IdeResult<Captured> {
    let (width, height) = dimensions(&png)?;
    target.window.width = width;
    target.window.height = height;
    target.bounds = [0.0, 0.0, f64::from(width), f64::from(height)];
    Ok(Captured { target, width, height, jpeg: png })
}
pub(super) fn target(identity: Identity, app: &str, title: &str) -> Target {
    Target {
        window: DisplayWindow { id: 0, app: app.into(), title: title.into(), width: 0, height: 0 },
        pid: 0,
        process_started: 0.0,
        bounds: [0.0; 4],
        simulator: Some(identity),
        orientation: None,
    }
}
pub(super) fn point(x: f64, y: f64, width: u32, height: u32) -> (u32, u32) {
    ((x * f64::from(width.saturating_sub(1))).round() as u32, (y * f64::from(height.saturating_sub(1))).round() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    #[test]
    fn complete_bounded_png_and_truncation_are_distinct() {
        let png = base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=")
            .unwrap();
        assert_eq!(dimensions(&png).unwrap(), (1, 1));
        for length in [0, 8, 24, 33, png.len() - 1] {
            assert!(dimensions(&png[..length]).is_err());
        }
        let mut oversized = png.clone();
        oversized[16..20].copy_from_slice(&5000u32.to_be_bytes());
        assert!(dimensions(&oversized).is_err());
        let mut bad = png;
        bad[8..12].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(dimensions(&bad).is_err());
    }
}
