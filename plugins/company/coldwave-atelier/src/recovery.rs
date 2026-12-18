use openidea_plugin::{Error, Invocation, host};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{decode, invalid, valid_id};

pub const MAX_DRAFT: usize = 3 << 20;
const MAX_REVISION: u64 = 9_007_199_254_740_991;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    schema_version: u32,
    document_id: String,
    base_hash: String,
    draft_text: String,
    revision: u64,
    generation: String,
    version: u64,
    frame_id: String,
    pending: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Barrier {
    generation: String,
    version: u64,
    token: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Slot {
    schema_version: u32,
    revision: u64,
    record: Option<Record>,
    barrier: Option<Barrier>,
}
impl Slot {
    fn absent() -> Self {
        Self { schema_version: 1, revision: 0, record: None, barrier: None }
    }
    fn next_revision(&self) -> Result<u64, Error> {
        self.revision
            .checked_add(1)
            .filter(|n| *n <= MAX_REVISION)
            .ok_or_else(|| invalid("Atelier revision limit reached"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Checkpoint {
    document_id: String,
    base_hash: String,
    draft_text: String,
    expected_revision: Option<u64>,
    generation: String,
    version: u64,
    frame_id: String,
    pending: bool,
    barrier_token: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Delete {
    expected_revision: u64,
    generation: String,
    version: u64,
    saved_text: Option<String>,
    #[serde(default)]
    reviewed: bool,
}

struct Scope {
    key: String,
    disk_hash: String,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn scope(ctx: &Invocation<'_>) -> Result<Scope, Error> {
    let project = ctx.project().ok_or_else(|| invalid("Open a project first"))?;
    let editor = ctx.editor().ok_or_else(|| invalid("Open a Atelier document first"))?;
    let path = editor.path();
    if !crate::drawing_path(&path) {
        return Err(invalid("Open a Atelier document first"));
    }
    let root = project.root()?;
    // Enforces project containment; the page never supplies a path.
    let bytes = project.read_bytes(&path)?;
    let key = digest(format!("{root}\0{path}").as_bytes());
    Ok(Scope { key: format!("atelier/recovery-v1/{key}"), disk_hash: digest(&bytes) })
}

pub fn next_counter(key: &str) -> Result<u64, Error> {
    let current = host::storage::get(key)?
        .map(|value| value.parse::<u64>().map_err(|_| invalid("Stored Atelier data is invalid")))
        .transpose()?
        .unwrap_or(0);
    let next = current
        .checked_add(1)
        .filter(|n| *n <= MAX_REVISION)
        .ok_or_else(|| invalid("Atelier revision limit reached"))?;
    host::storage::set(key, &next.to_string())?;
    Ok(next)
}

fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn valid_generation(generation: &str, version: u64) -> bool {
    valid_id(generation, 256) && version <= MAX_REVISION
}
fn validate_draft(document_id: &str, base_hash: &str, draft: &str) -> Result<(), Error> {
    if !valid_id(document_id, 256) || !valid_hash(base_hash) || draft.len() > MAX_DRAFT {
        return Err(invalid("Invalid Atelier recovery record"));
    }
    // Full scene semantics belong to the shared renderer-independent core.
    let value: Value = serde_json::from_str(draft).map_err(|_| invalid("Invalid Atelier recovery record"))?;
    if value.get("format").and_then(Value::as_str) != Some("atelier")
        || value.get("schemaVersion").and_then(Value::as_u64) != Some(1)
        || value.get("documentId").and_then(Value::as_str) != Some(document_id)
        || !value.get("scene").is_some_and(Value::is_object)
    {
        return Err(invalid("Invalid Atelier recovery record"));
    }
    Ok(())
}

fn stored(scope: &Scope) -> Result<Slot, Error> {
    let Some(raw) = host::storage::get(&scope.key)? else {
        return Ok(Slot::absent());
    };
    if raw.len() > crate::MAX_VIEW_REQUEST {
        return Err(invalid("Stored Atelier data is invalid"));
    }
    let slot: Slot = serde_json::from_str(&raw).map_err(|_| invalid("Stored Atelier data is invalid"))?;
    if slot.schema_version != 1 || slot.revision == 0 || slot.revision > MAX_REVISION {
        return Err(invalid("Stored Atelier data is invalid"));
    }
    if let Some(record) = &slot.record {
        if record.schema_version != 1
            || record.revision != slot.revision
            || !valid_generation(&record.generation, record.version)
            || !valid_id(&record.frame_id, 256)
        {
            return Err(invalid("Stored Atelier data is invalid"));
        }
        validate_draft(&record.document_id, &record.base_hash, &record.draft_text)?;
    }
    if slot.barrier.as_ref().is_some_and(|barrier| {
        !valid_generation(&barrier.generation, barrier.version) || barrier.token == 0 || barrier.token > slot.revision
    }) {
        return Err(invalid("Stored Atelier data is invalid"));
    }
    Ok(slot)
}
fn write(scope: &Scope, slot: &Slot) -> Result<(), Error> {
    let raw = serde_json::to_string(slot).map_err(|_| invalid("Invalid Atelier recovery record"))?;
    host::storage::set(&scope.key, &raw)
}

pub fn call(method: &str, params: &Value, ctx: &Invocation<'_>) -> Result<Value, Error> {
    let scope = scope(ctx)?;
    let mut slot = stored(&scope)?;
    match method {
        "recovery.get" => {
            crate::empty(params)?;
            let base_matches = slot.record.as_ref().is_none_or(|record| record.base_hash == scope.disk_hash);
            Ok(json!({"record": slot.record, "checkpointRevision": slot.revision,
                "diskHash": scope.disk_hash, "baseMatches": base_matches,
                "barrierToken": slot.barrier.as_ref().map(|barrier| barrier.token)}))
        }
        "recovery.checkpoint" | "recovery.reserve" => {
            let reserve = method == "recovery.reserve";
            let input: Checkpoint = decode(params)?;
            validate_draft(&input.document_id, &input.base_hash, &input.draft_text)?;
            if !valid_generation(&input.generation, input.version)
                || !valid_id(&input.frame_id, 256)
                || input.barrier_token.is_some_and(|token| token == 0 || token > MAX_REVISION)
            {
                return Err(invalid("Invalid Atelier recovery record"));
            }
            if slot.revision != input.expected_revision.unwrap_or(0) {
                return Err(Error::Stale);
            }
            if reserve
                && (!input.pending || !slot.record.as_ref().is_some_and(|record| record.draft_text == input.draft_text))
            {
                return Err(invalid("Invalid Atelier recovery record"));
            }
            if slot.barrier.as_ref().is_some_and(|barrier| {
                barrier.generation == input.generation
                    && (input.version < barrier.version
                        || input.version == barrier.version && input.barrier_token != Some(barrier.token))
            }) {
                return Err(Error::Stale);
            }
            if slot.record.as_ref().is_some_and(|record| {
                record.document_id != input.document_id
                    || !reserve && record.generation != input.generation
                    || record.generation == input.generation
                        && (record.version > input.version || record.pending && record.frame_id != input.frame_id)
            }) {
                return Err(Error::Stale);
            }
            let revision = slot.next_revision()?;
            let base_hash = if reserve {
                slot.record.as_ref().expect("validated recovery reservation").base_hash.clone()
            } else {
                input.base_hash
            };
            slot.record = Some(Record {
                schema_version: 1,
                document_id: input.document_id,
                base_hash,
                draft_text: input.draft_text,
                revision,
                generation: input.generation,
                version: input.version,
                frame_id: input.frame_id,
                pending: input.pending,
            });
            slot.revision = revision;
            write(&scope, &slot)?;
            Ok(json!({"revision": revision}))
        }
        "recovery.delete" => {
            let input: Delete = decode(params)?;
            if !valid_generation(&input.generation, input.version)
                || !input.reviewed && input.saved_text.as_ref().is_none_or(|text| text.len() > MAX_DRAFT)
            {
                return Err(invalid("Invalid Atelier recovery record"));
            }
            if slot.revision != input.expected_revision {
                return Err(Error::Stale);
            }
            if slot.record.as_ref().is_some_and(|record| {
                !input.reviewed
                    && (record.generation != input.generation
                        || record.version > input.version
                        || Some(&record.draft_text) != input.saved_text.as_ref())
            }) || slot
                .barrier
                .as_ref()
                .is_some_and(|barrier| barrier.generation == input.generation && barrier.version > input.version)
            {
                return Err(Error::Stale);
            }
            let deleted = slot.record.is_some();
            slot.revision = slot.next_revision()?;
            slot.record = None;
            let token = slot
                .barrier
                .as_ref()
                .filter(|barrier| {
                    !input.reviewed && barrier.generation == input.generation && barrier.version == input.version
                })
                .map_or(slot.revision, |barrier| barrier.token);
            slot.barrier = Some(Barrier { generation: input.generation, version: input.version, token });
            // A tombstone remains: stale pre-save writes cannot recreate cleared recovery.
            write(&scope, &slot)?;
            Ok(json!({"deleted": deleted, "revision": slot.revision, "barrierToken": token}))
        }
        _ => Err(invalid("Unknown Atelier request")),
    }
}
