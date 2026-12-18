use super::{BrowserArtifact, BrowserHandle, EngineCapture};
use ide_core::{IdeError, IdeResult};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

struct Item {
    metadata: BrowserArtifact,
    bytes: Vec<u8>,
    expires: Instant,
}

#[derive(Default)]
pub(super) struct Artifacts {
    items: Mutex<HashMap<String, Item>>,
}

impl Artifacts {
    pub fn put(
        &self,
        handle: BrowserHandle,
        snapshot_id: String,
        capture: EngineCapture,
    ) -> IdeResult<BrowserArtifact> {
        let png = &capture.png;
        if png.len() < 33
            || png.len() > 4 * 1024 * 1024
            || &png[..8] != b"\x89PNG\r\n\x1a\n"
            || &png[12..16] != b"IHDR"
            || u32::from_be_bytes(png[8..12].try_into().unwrap()) != 13
            || u32::from_be_bytes(png[16..20].try_into().unwrap()) != capture.width
            || u32::from_be_bytes(png[20..24].try_into().unwrap()) != capture.height
            || capture.width == 0
            || capture.height == 0
            || capture.width > 8192
            || capture.height > 8192
        {
            return Err(IdeError::invalid("invalid or oversized browser capture"));
        }
        let mut items = self.items.lock().unwrap();
        items.retain(|_, v| v.expires > Instant::now());
        if items.len() >= 32
            || items.values().filter(|v| v.metadata.handle.project_session_id == handle.project_session_id).count() >= 8
            || items.values().map(|v| v.bytes.len()).sum::<usize>() + png.len() > 16 * 1024 * 1024
        {
            return Err(IdeError::unavailable("browser capture storage limit reached"));
        }
        let metadata = BrowserArtifact {
            artifact_id: uuid::Uuid::new_v4().to_string(),
            handle,
            snapshot_id,
            mime_type: "image/png".into(),
            width: capture.width,
            height: capture.height,
            byte_length: png.len() as u32,
            digest: blake3::hash(png).to_hex().to_string(),
        };
        items.insert(
            metadata.artifact_id.clone(),
            Item { metadata: metadata.clone(), bytes: capture.png, expires: Instant::now() + Duration::from_secs(300) },
        );
        Ok(metadata)
    }
    pub fn read(&self, session: &str, target: &str, artifact: &str) -> IdeResult<(BrowserArtifact, Vec<u8>)> {
        let mut items = self.items.lock().unwrap();
        items.retain(|_, v| v.expires > Instant::now());
        let item = items.get(artifact).ok_or_else(|| IdeError::not_found("browser capture expired"))?;
        if item.metadata.handle.project_session_id != session || item.metadata.handle.target_id != target {
            return Err(IdeError::invalid("browser capture belongs to another target"));
        }
        Ok((item.metadata.clone(), item.bytes.clone()))
    }
    pub fn revoke_session(&self, session: &str) {
        self.items.lock().unwrap().retain(|_, v| v.metadata.handle.project_session_id != session);
    }
    pub fn revoke_target(&self, session: &str, target: &str) {
        self.items
            .lock()
            .unwrap()
            .retain(|_, v| v.metadata.handle.project_session_id != session || v.metadata.handle.target_id != target);
    }
}
