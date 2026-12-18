//! Bounded RESP2 reads for a standalone Redis service. No arbitrary command execution.
use crate::data::{self, BrowsePage, ItemDetail, ItemSummary, Namespace, ValuePreview};
use crate::{DataSource, DbSslMode};
use base64::Engine;
use futures::future::BoxFuture;
use ide_core::{CancellationToken, IdeError, IdeResult, error::ErrorKind};
use parking_lot::Mutex;
use serde::{Serialize, Serializer, ser::SerializeMap};
use std::{
    collections::HashMap,
    future::Future,
    io::Write,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

const WIRE_LIMIT: usize = 2 * 1024 * 1024;
const REQUEST_LIMIT: usize = 256 * 1024;
const CURSORS: usize = 16;
trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}
type Stream = Box<dyn Io>;
#[derive(Clone)]
enum Resp {
    Bytes(Vec<u8>),
    Int(i64),
    Array(Vec<Resp>),
    Nil,
}
impl Resp {
    fn bytes(self) -> IdeResult<Vec<u8>> {
        match self {
            Self::Bytes(v) => Ok(v),
            _ => Err(protocol()),
        }
    }
    fn text(self) -> IdeResult<String> {
        String::from_utf8(self.bytes()?).map_err(|_| protocol())
    }
    fn int(self) -> IdeResult<i64> {
        match self {
            Self::Int(v) => Ok(v),
            _ => Err(protocol()),
        }
    }
    fn array(self) -> IdeResult<Vec<Resp>> {
        match self {
            Self::Array(v) => Ok(v),
            _ => Err(protocol()),
        }
    }
}
fn protocol() -> IdeError {
    IdeError::invalid("Redis returned an invalid or oversized response")
}
fn server_error(line: &[u8]) -> IdeError {
    let message = if line.starts_with(b"NOAUTH") || line.starts_with(b"WRONGPASS") {
        "Redis authentication failed"
    } else if line.starts_with(b"NOPERM") {
        "Redis permission denied for this read operation"
    } else if line.starts_with(b"MOVED") || line.starts_with(b"ASK") {
        "Redis Cluster requires a cluster-aware driver; this connection supports standalone Redis"
    } else if line.starts_with(b"WRONGTYPE") {
        "Redis key type changed; refresh this key"
    } else {
        "Redis read operation failed"
    };
    let kind = if line.starts_with(b"NOAUTH") || line.starts_with(b"WRONGPASS") || line.starts_with(b"NOPERM") {
        ErrorKind::PermissionDenied
    } else {
        ErrorKind::Io
    };
    IdeError::new(kind, message)
}
fn network(_: impl std::fmt::Display) -> IdeError {
    IdeError::new(ErrorKind::Io, "Redis connection failed")
}
struct Wire {
    stream: BufReader<Stream>,
    budget: usize,
}
impl Wire {
    fn request(args: &[&[u8]]) -> IdeResult<Vec<u8>> {
        let mut request = format!("*{}\r\n", args.len()).into_bytes();
        for arg in args {
            if request.len().saturating_add(arg.len()).saturating_add(32) > REQUEST_LIMIT {
                return Err(IdeError::invalid("Redis request exceeds the supported size"));
            }
            request.extend_from_slice(format!("${}\r\n", arg.len()).as_bytes());
            request.extend_from_slice(arg);
            request.extend_from_slice(b"\r\n");
        }
        Ok(request)
    }
    async fn command(&mut self, args: &[&[u8]]) -> IdeResult<Resp> {
        let request = Self::request(args)?;
        self.stream.write_all(&request).await.map_err(network)?;
        self.stream.flush().await.map_err(network)?;
        self.read(0).await
    }
    async fn types(&mut self, keys: &[Vec<u8>]) -> IdeResult<Vec<String>> {
        if keys.len() > data::MAX_PAGE as usize || keys.iter().any(|key| key.len() > 16 * 1024) {
            return Err(IdeError::invalid("Redis key page exceeds the supported size"));
        }
        let mut types = Vec::with_capacity(keys.len());
        let mut position = 0;
        while position < keys.len() {
            let mut request = Vec::new();
            let mut count = 0;
            for key in &keys[position..] {
                let command = Self::request(&[b"TYPE", key])?;
                if request.len() + command.len() > REQUEST_LIMIT {
                    break;
                }
                request.extend(command);
                count += 1;
            }
            self.stream.write_all(&request).await.map_err(network)?;
            self.stream.flush().await.map_err(network)?;
            for _ in 0..count {
                types.push(self.read(0).await?.text()?);
            }
            position += count;
        }
        Ok(types)
    }
    async fn byte(&mut self) -> IdeResult<u8> {
        self.budget = self.budget.checked_sub(1).ok_or_else(protocol)?;
        self.stream.read_u8().await.map_err(network)
    }
    async fn line(&mut self) -> IdeResult<Vec<u8>> {
        let mut line = Vec::new();
        loop {
            let byte = self.byte().await?;
            if byte == b'\r' {
                if self.byte().await? != b'\n' {
                    return Err(protocol());
                }
                return Ok(line);
            }
            if byte == b'\n' || line.len() >= 4096 {
                return Err(protocol());
            }
            line.push(byte);
        }
    }
    fn read(&mut self, depth: usize) -> BoxFuture<'_, IdeResult<Resp>> {
        Box::pin(async move {
            if depth > 16 {
                return Err(protocol());
            }
            let kind = self.byte().await?;
            let line = self.line().await?;
            let number = || std::str::from_utf8(&line).ok().and_then(|v| v.parse::<i64>().ok()).ok_or_else(protocol);
            match kind {
                b'+' => Ok(Resp::Bytes(line)),
                b'-' => Err(server_error(&line)),
                b':' => Ok(Resp::Int(number()?)),
                b'$' => {
                    let size = number()?;
                    if size == -1 {
                        return Ok(Resp::Nil);
                    }
                    let size = usize::try_from(size).map_err(|_| protocol())?;
                    self.budget = self.budget.checked_sub(size + 2).ok_or_else(protocol)?;
                    let mut value = vec![0; size];
                    self.stream.read_exact(&mut value).await.map_err(network)?;
                    let mut end = [0; 2];
                    self.stream.read_exact(&mut end).await.map_err(network)?;
                    if end != *b"\r\n" {
                        return Err(protocol());
                    }
                    Ok(Resp::Bytes(value))
                }
                b'*' => {
                    let size = number()?;
                    if size == -1 {
                        return Ok(Resp::Nil);
                    }
                    if !(0..=4096).contains(&size) {
                        return Err(protocol());
                    }
                    let mut values = Vec::with_capacity(size as usize);
                    for _ in 0..size {
                        values.push(self.read(depth + 1).await?);
                    }
                    Ok(Resp::Array(values))
                }
                _ => Err(protocol()),
            }
        })
    }
}

#[derive(Clone)]
enum Cursor {
    Scan { cursor: String, pending: Vec<Resp> },
    Offset(u64),
    Stream(String),
}
struct SavedCursor {
    operation: String,
    value: Cursor,
    created: Instant,
}
pub struct RedisConnection {
    source: DataSource,
    password: Option<String>,
    host: String,
    port: u16,
    database: String,
    timeout: Duration,
    closed: CancellationToken,
    cursors: Mutex<HashMap<String, SavedCursor>>,
}
impl RedisConnection {
    pub async fn connect(source: &DataSource, password: Option<&str>, host: &str, port: u16) -> IdeResult<Self> {
        data::validate_source(source)?;
        if password.is_some_and(|p| p.len() > 16 * 1024) {
            return Err(IdeError::invalid("Redis credential is too large"));
        }
        if !source.ssl_cert_file.is_empty() || !source.ssl_key_file.is_empty() {
            return Err(IdeError::invalid("Redis client certificate authentication is not supported by this driver"));
        }
        if !source.options.default_schema.is_empty() || !source.options.time_zone.is_empty() {
            return Err(IdeError::invalid("Redis does not support SQL schema or time zone settings"));
        }
        let database = if source.database.is_empty() { "0" } else { source.database.as_str() };
        let database: u16 =
            database.parse().map_err(|_| IdeError::invalid("Redis database must be a number between 0 and 65535"))?;
        let mut seconds = 10;
        for property in &source.properties {
            if !matches!(property.name.as_str(), "connect_timeout" | "read_timeout") {
                return Err(IdeError::invalid("Unsupported Redis driver property"));
            }
            let value = property
                .value
                .parse::<u64>()
                .ok()
                .filter(|v| (1..=120).contains(v))
                .ok_or_else(|| IdeError::invalid("Redis timeout must be between 1 and 120 seconds"))?;
            seconds = value;
        }
        let connection = Self {
            source: source.clone(),
            password: password.map(str::to_owned),
            host: host.into(),
            port,
            database: database.to_string(),
            timeout: Duration::from_secs(seconds),
            closed: CancellationToken::new(),
            cursors: Mutex::new(HashMap::new()),
        };
        connection
            .guard(&CancellationToken::new(), async {
                let mut wire = connection.open().await?;
                let hello = wire.command(&[b"HELLO", b"2"]).await?.array()?;
                let (pairs, remainder) = hello.as_chunks::<2>();
                if !remainder.is_empty() {
                    return Err(protocol());
                }
                let mode = pairs.iter().find_map(|pair| match (&pair[0], &pair[1]) {
                    (Resp::Bytes(k), Resp::Bytes(v)) if k == b"mode" => Some(v.as_slice()),
                    _ => None,
                });
                if mode != Some(b"standalone".as_slice()) {
                    return Err(IdeError::invalid("This driver requires standalone Redis 6 or newer"));
                }
                Ok(())
            })
            .await?;
        Ok(connection)
    }
    async fn guard<T>(&self, cancel: &CancellationToken, future: impl Future<Output = IdeResult<T>>) -> IdeResult<T> {
        tokio::select! { biased;
            _ = cancel.cancelled() => Err(IdeError::cancelled()),
            _ = self.closed.cancelled() => Err(IdeError::cancelled()),
            result = tokio::time::timeout(self.timeout, future) => result.unwrap_or_else(|_| Err(IdeError::new(ErrorKind::Io, "Redis read timed out"))),
        }
    }
    async fn open(&self) -> IdeResult<Wire> {
        let tcp = TcpStream::connect((self.host.as_str(), self.port)).await.map_err(network)?;
        let stream: Stream = if matches!(self.source.ssl, DbSslMode::Disable | DbSslMode::Prefer) {
            Box::new(tcp)
        } else {
            let mut config = ide_http::client::tls_config()?;
            if !self.source.ssl_ca_file.is_empty() {
                use rustls::pki_types::pem::PemObject;
                let path = if let Some(relative) = self.source.ssl_ca_file.strip_prefix("~/") {
                    dirs::home_dir().ok_or_else(|| IdeError::invalid("Home directory unavailable"))?.join(relative)
                } else {
                    std::path::PathBuf::from(&self.source.ssl_ca_file)
                };
                let bytes = tokio::fs::read(path).await.map_err(network)?;
                if bytes.len() > 1024 * 1024 {
                    return Err(IdeError::invalid("Redis CA file is too large"));
                }
                let mut roots = rustls::RootCertStore::empty();
                for certificate in rustls::pki_types::CertificateDer::pem_slice_iter(&bytes) {
                    roots.add(certificate.map_err(network)?).map_err(network)?;
                }
                if roots.is_empty() {
                    return Err(IdeError::invalid("Redis CA file contains no certificates"));
                }
                config =
                    rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                        .with_safe_default_protocol_versions()
                        .map_err(network)?
                        .with_root_certificates(roots)
                        .with_no_client_auth();
            }
            let name = rustls::pki_types::ServerName::try_from(self.source.host.clone()).map_err(network)?;
            Box::new(tokio_rustls::TlsConnector::from(Arc::new(config)).connect(name, tcp).await.map_err(network)?)
        };
        let mut wire = Wire { stream: BufReader::new(stream), budget: WIRE_LIMIT };
        if let Some(password) = &self.password {
            if self.source.user.is_empty() {
                wire.command(&[b"AUTH", password.as_bytes()]).await?;
            } else {
                wire.command(&[b"AUTH", self.source.user.as_bytes(), password.as_bytes()]).await?;
            }
        }
        wire.command(&[b"SELECT", self.database.as_bytes()]).await?;
        Ok(wire)
    }
    fn path(&self, path: &[String]) -> IdeResult<()> {
        data::validate_path(path)?;
        if path != [self.database.clone()] {
            return Err(IdeError::invalid("Redis namespace does not match the selected database"));
        }
        Ok(())
    }
    fn cursor(&self, token: Option<&str>, operation: &str, initial: Cursor) -> IdeResult<Cursor> {
        let Some(token) = token else {
            return Ok(initial);
        };
        if token.len() > 64 {
            return Err(IdeError::invalid("Invalid Redis page cursor"));
        }
        self.cursors
            .lock()
            .get(token)
            .filter(|saved| saved.operation == operation && saved.created.elapsed() < Duration::from_secs(300))
            .map(|saved| saved.value.clone())
            .ok_or_else(|| IdeError::invalid("Redis page cursor expired or belongs to another view; restart browsing"))
    }
    fn next(&self, operation: String, value: Cursor) -> String {
        let mut cursors = self.cursors.lock();
        cursors.retain(|_, value| value.created.elapsed() < Duration::from_secs(300));
        if cursors.len() >= CURSORS
            && let Some(oldest) = cursors.iter().min_by_key(|(_, saved)| saved.created).map(|(key, _)| key.clone())
        {
            cursors.remove(&oldest);
        }
        let key = uuid::Uuid::new_v4().to_string();
        cursors.insert(key.clone(), SavedCursor { operation, value, created: Instant::now() });
        key
    }
    pub fn close(&self) {
        self.closed.cancel();
        self.cursors.lock().clear();
    }
    pub fn is_closed(&self) -> bool {
        self.closed.is_cancelled()
    }
    pub async fn namespaces(&self, cancel: &CancellationToken) -> IdeResult<Vec<Namespace>> {
        self.guard(cancel, async {
            Ok(vec![Namespace {
                path: vec![self.database.clone()],
                name: format!("Database {}", self.database),
                kind: "database".into(),
            }])
        })
        .await
    }
    pub async fn browse(
        &self,
        path: &[String],
        cursor: Option<&str>,
        limit: u32,
        prefix: &str,
        cancel: &CancellationToken,
    ) -> IdeResult<BrowsePage> {
        self.path(path)?;
        let limit = data::page_limit(limit)?;
        if prefix.len() > 1024 {
            return Err(IdeError::invalid("Redis key prefix is too long"));
        }
        let operation = format!("browse:{prefix}");
        let state = self.cursor(cursor, &operation, Cursor::Scan { cursor: "0".into(), pending: vec![] })?;
        self.guard(cancel, async {
            let Cursor::Scan { mut cursor, mut pending } = state else {
                return Err(protocol());
            };
            let mut wire = self.open().await?;
            if pending.is_empty() {
                let pattern = literal_pattern(prefix);
                let count = limit.to_string();
                let scan = wire
                    .command(&[b"SCAN", cursor.as_bytes(), b"MATCH", pattern.as_bytes(), b"COUNT", count.as_bytes()])
                    .await?;
                (cursor, pending) = scan_parts(scan)?;
            }
            let count = limit.min(pending.len());
            let page = pending.drain(..count).map(Resp::bytes).collect::<IdeResult<Vec<_>>>()?;
            let mut items = Vec::with_capacity(page.len());
            let types = wire.types(&page).await?;
            for (key, kind) in page.into_iter().zip(types) {
                if kind != "none" {
                    items.push(ItemSummary { id: data::encode_id(&key), name: data::display_bytes(&key), kind });
                }
            }
            let next_cursor = if cursor == "0" && pending.is_empty() {
                None
            } else {
                Some(self.next(operation, Cursor::Scan { cursor, pending }))
            };
            Ok(BrowsePage { items, next_cursor, may_repeat: true })
        })
        .await
    }
    pub async fn read_item(
        &self,
        path: &[String],
        item_id: &str,
        cursor: Option<&str>,
        limit: u32,
        cancel: &CancellationToken,
    ) -> IdeResult<ItemDetail> {
        self.path(path)?;
        let limit = data::page_limit(limit)?;
        let key = data::decode_id(item_id)?;
        self.guard(cancel, async {
            let mut wire = self.open().await?;
            let kind = wire.command(&[b"TYPE", &key]).await?.text()?;
            if kind == "none" {
                return Err(IdeError::new(ErrorKind::NotFound, "Redis key no longer exists"));
            }
            let ttl = wire.command(&[b"PTTL", &key]).await?.int()?;
            let operation = format!("read:{item_id}:{kind}");
            let size_cmd: &[u8] = match kind.as_str() {
                "string" => b"STRLEN",
                "hash" => b"HLEN",
                "set" => b"SCARD",
                "list" => b"LLEN",
                "zset" => b"ZCARD",
                "stream" => b"XLEN",
                _ => return Err(IdeError::invalid("Redis key type is not supported by this browser")),
            };
            let size = wire.command(&[size_cmd, &key]).await?.int()?;
            let (value, next) = if kind == "string" {
                let Cursor::Offset(offset) = self.cursor(cursor, &operation, Cursor::Offset(0))? else {
                    return Err(protocol());
                };
                let end = offset.checked_add(data::MAX_PREVIEW as u64).ok_or_else(protocol)?;
                let bytes = wire
                    .command(&[b"GETRANGE", &key, offset.to_string().as_bytes(), (end - 1).to_string().as_bytes()])
                    .await?
                    .bytes()?;
                let more = end < size.max(0) as u64;
                (data::preview(&bytes, more), more.then_some(Cursor::Offset(end)))
            } else if kind == "hash" || kind == "set" {
                let Cursor::Scan { mut cursor, mut pending } =
                    self.cursor(cursor, &operation, Cursor::Scan { cursor: "0".into(), pending: vec![] })?
                else {
                    return Err(protocol());
                };
                if pending.is_empty() {
                    let command: &[u8] = if kind == "hash" { b"HSCAN" } else { b"SSCAN" };
                    let scan = wire
                        .command(&[command, &key, cursor.as_bytes(), b"COUNT", limit.to_string().as_bytes()])
                        .await?;
                    (cursor, pending) = scan_parts(scan)?;
                    if kind == "hash" {
                        if pending.len() % 2 != 0 {
                            return Err(protocol());
                        }
                        pending = pending.chunks(2).map(|pair| Resp::Array(pair.to_vec())).collect();
                    }
                }
                let count = limit.min(pending.len());
                let page: Vec<_> = pending.drain(..count).collect();
                let value = json_preview(page)?;
                let next =
                    if cursor == "0" && pending.is_empty() { None } else { Some(Cursor::Scan { cursor, pending }) };
                (value, next)
            } else if kind == "stream" {
                let Cursor::Stream(start) = self.cursor(cursor, &operation, Cursor::Stream("-".into()))? else {
                    return Err(protocol());
                };
                let mut page = wire
                    .command(&[b"XRANGE", &key, start.as_bytes(), b"+", b"COUNT", (limit + 1).to_string().as_bytes()])
                    .await?
                    .array()?;
                let more = page.len() > limit;
                page.truncate(limit);
                let next = if more {
                    let last = page.last().ok_or_else(protocol)?.clone().array()?;
                    Some(Cursor::Stream(format!("({}", last.first().ok_or_else(protocol)?.clone().text()?)))
                } else {
                    None
                };
                (json_preview(page)?, next)
            } else {
                let Cursor::Offset(offset) = self.cursor(cursor, &operation, Cursor::Offset(0))? else {
                    return Err(protocol());
                };
                let end = offset.checked_add(limit as u64).ok_or_else(protocol)?;
                let start = offset.to_string();
                let finish = (end - 1).to_string();
                let page = if kind == "list" {
                    wire.command(&[b"LRANGE", &key, start.as_bytes(), finish.as_bytes()]).await?
                } else {
                    wire.command(&[b"ZRANGE", &key, start.as_bytes(), finish.as_bytes(), b"WITHSCORES"]).await?
                }
                .array()?;
                let page = if kind == "zset" {
                    if page.len() % 2 != 0 {
                        return Err(protocol());
                    }
                    page.chunks(2).map(|pair| Resp::Array(pair.to_vec())).collect()
                } else {
                    page
                };
                (json_preview(page)?, (end < size.max(0) as u64).then_some(Cursor::Offset(end)))
            };
            let next_cursor = next.map(|next| self.next(operation, next));
            Ok(ItemDetail {
                id: item_id.into(),
                name: data::display_bytes(&key),
                kind,
                ttl_ms: Some(ttl as f64),
                size: Some(size as f64),
                value,
                next_cursor,
            })
        })
        .await
    }
}
fn literal_pattern(prefix: &str) -> String {
    let mut result = String::new();
    for c in prefix.chars() {
        if matches!(c, '*' | '?' | '[' | ']' | '\\') {
            result.push('\\');
        }
        result.push(c);
    }
    result.push('*');
    result
}
fn scan_parts(value: Resp) -> IdeResult<(String, Vec<Resp>)> {
    let mut values = value.array()?.into_iter();
    let cursor = values.next().ok_or_else(protocol)?.text()?;
    cursor.parse::<u64>().map_err(|_| protocol())?;
    let items = values.next().ok_or_else(protocol)?.array()?;
    if values.next().is_some() {
        return Err(protocol());
    }
    Ok((cursor, items))
}
impl Serialize for Resp {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Bytes(bytes) => match std::str::from_utf8(bytes) {
                Ok(text) => serializer.serialize_str(text),
                Err(_) => {
                    // This prefix already exceeds the output budget after base64 encoding.
                    let bytes = &bytes[..bytes.len().min(data::MAX_PREVIEW)];
                    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
                    let mut map = serializer.serialize_map(Some(1))?;
                    map.serialize_entry("base64", &encoded)?;
                    map.end()
                }
            },
            Self::Int(value) => serializer.serialize_i64(*value),
            Self::Nil => serializer.serialize_none(),
            Self::Array(values) => values.serialize(serializer),
        }
    }
}
struct PreviewWriter {
    bytes: Vec<u8>,
    truncated: bool,
}
impl Write for PreviewWriter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let remaining = data::MAX_PREVIEW - self.bytes.len();
        self.bytes.extend_from_slice(&bytes[..bytes.len().min(remaining)]);
        if bytes.len() > remaining {
            self.truncated = true;
            return Err(std::io::Error::other("preview limit"));
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn bounded_json_preview(value: &impl Serialize) -> IdeResult<ValuePreview> {
    let mut writer = PreviewWriter { bytes: Vec::with_capacity(data::MAX_PREVIEW), truncated: false };
    if serde_json::to_writer_pretty(&mut writer, value).is_err() && !writer.truncated {
        return Err(protocol());
    }
    if writer.truncated
        && let Err(error) = std::str::from_utf8(&writer.bytes)
    {
        writer.bytes.truncate(error.valid_up_to());
    }
    let text = String::from_utf8(writer.bytes).map_err(|_| protocol())?;
    Ok(ValuePreview {
        encoding: if writer.truncated { "utf8" } else { "json" }.into(),
        text,
        truncated: writer.truncated,
    })
}
fn json_preview(values: Vec<Resp>) -> IdeResult<ValuePreview> {
    bounded_json_preview(&values)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    fn bulk(value: &[u8]) -> Vec<u8> {
        [format!("${}\r\n", value.len()).into_bytes(), value.to_vec(), b"\r\n".to_vec()].concat()
    }
    fn array(values: Vec<Vec<u8>>) -> Vec<u8> {
        let mut out = format!("*{}\r\n", values.len()).into_bytes();
        for value in values {
            out.extend(value);
        }
        out
    }
    fn hello() -> Vec<u8> {
        array(vec![bulk(b"mode"), bulk(b"standalone")])
    }
    type Exchange = (Vec<Vec<u8>>, Vec<u8>);
    fn exchange(args: &[&[u8]], response: Vec<u8>) -> Exchange {
        (args.iter().map(|a| a.to_vec()).collect(), response)
    }
    fn selected(exchanges: Vec<Exchange>) -> Vec<Exchange> {
        let mut out = vec![exchange(&[b"SELECT", b"0"], b"+OK\r\n".to_vec())];
        out.extend(exchanges);
        out
    }
    async fn fixture(sessions: Vec<Vec<Exchange>>) -> (DataSource, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            for session in sessions {
                let (stream, _) = listener.accept().await.unwrap();
                let mut wire = Wire { stream: BufReader::new(Box::new(stream)), budget: WIRE_LIMIT };
                for (expected, response) in session {
                    let received = wire
                        .read(0)
                        .await
                        .unwrap()
                        .array()
                        .unwrap()
                        .into_iter()
                        .map(|v| v.bytes().unwrap())
                        .collect::<Vec<_>>();
                    assert_eq!(received, expected);
                    wire.stream.write_all(&response).await.unwrap();
                    wire.stream.flush().await.unwrap();
                }
            }
        });
        (
            DataSource {
                driver: crate::DbDriver::Redis,
                host: "127.0.0.1".into(),
                port: Some(port),
                ssl: DbSslMode::Disable,
                ..Default::default()
            },
            task,
        )
    }
    async fn connect(source: &DataSource) -> RedisConnection {
        RedisConnection::connect(source, None, &source.host, source.port.unwrap()).await.unwrap()
    }

    #[test]
    fn collection_preview_is_bounded_without_hiding_truncation() {
        let value = json_preview(vec![Resp::Bytes("🙂".repeat(data::MAX_PREVIEW).into_bytes())]).unwrap();
        assert!(value.truncated);
        assert_eq!(value.encoding, "utf8");
        assert!(value.text.len() <= data::MAX_PREVIEW);
    }

    #[test]
    fn preview_stops_serializing_at_the_budget_and_preserves_small_binary_values() {
        struct Large;
        impl Serialize for Large {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                use serde::ser::SerializeSeq;
                let mut sequence = serializer.serialize_seq(Some(2))?;
                sequence.serialize_element(&"\0".repeat(WIRE_LIMIT))?;
                panic!("formatting must stop before visiting the rest of an oversized value");
            }
        }
        let preview = bounded_json_preview(&Large).unwrap();
        assert!(preview.truncated);
        assert_eq!(preview.text.len(), data::MAX_PREVIEW);
        assert_eq!(preview.encoding, "utf8");
        let small = json_preview(vec![Resp::Bytes(vec![0xff, 0]), Resp::Int(9007199254740993)]).unwrap();
        assert_eq!(small.encoding, "json");
        assert!(!small.truncated);
        let parsed: serde_json::Value = serde_json::from_str(&small.text).unwrap();
        assert_eq!(parsed[0]["base64"], "_wA");
        assert_eq!(parsed[1].as_i64(), Some(9007199254740993));
    }

    #[tokio::test]
    async fn type_pipeline_splits_large_key_pages_and_keeps_a_shared_response_budget() {
        let keys = vec![vec![b'k'; 16 * 1024]; 20];
        let (client, server) = tokio::io::duplex(REQUEST_LIMIT * 2);
        let task = tokio::spawn(async move {
            let mut wire = Wire { stream: BufReader::new(Box::new(server)), budget: WIRE_LIMIT };
            for batch in [15, 5] {
                for _ in 0..batch {
                    let command = tokio::time::timeout(Duration::from_secs(2), wire.read(0))
                        .await
                        .unwrap()
                        .unwrap()
                        .array()
                        .unwrap();
                    assert_eq!(command.len(), 2);
                }
                wire.stream.write_all(b"+string\r\n".repeat(batch).as_slice()).await.unwrap();
            }
        });
        let mut wire = Wire { stream: BufReader::new(Box::new(client)), budget: WIRE_LIMIT };
        assert_eq!(wire.types(&keys).await.unwrap(), vec!["string"; 20]);
        assert_eq!(wire.budget, WIRE_LIMIT - 20 * b"+string\r\n".len());
        task.await.unwrap();
        assert!(wire.types(&vec![vec![]; 201]).await.is_err());
        assert!(wire.types(&[vec![0; 16 * 1024 + 1]]).await.is_err());
    }

    #[tokio::test]
    async fn oversized_collection_member_is_rejected_from_its_header_without_reading_the_value() {
        let (source, task) = fixture(vec![
            selected(vec![exchange(&[b"HELLO", b"2"], hello())]),
            selected(vec![
                exchange(&[b"TYPE", b"large-list"], b"+list\r\n".to_vec()),
                exchange(&[b"PTTL", b"large-list"], b":-1\r\n".to_vec()),
                exchange(&[b"LLEN", b"large-list"], b":1\r\n".to_vec()),
                exchange(&[b"LRANGE", b"large-list", b"0", b"0"], b"*1\r\n$8388608\r\n".to_vec()),
            ]),
        ])
        .await;
        let db = connect(&source).await;
        let error = tokio::time::timeout(
            Duration::from_secs(2),
            db.read_item(&["0".into()], &data::encode_id(b"large-list"), None, 1, &CancellationToken::new()),
        )
        .await
        .unwrap()
        .unwrap_err();
        assert!(error.message.contains("oversized"));
        task.await.unwrap();
    }

    #[tokio::test]
    async fn page_types_are_pipelined_before_reading_replies_and_keep_order() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            for connecting in [true, false] {
                let (stream, _) = listener.accept().await.unwrap();
                let mut wire = Wire { stream: BufReader::new(Box::new(stream)), budget: WIRE_LIMIT };
                wire.read(0).await.unwrap(); // SELECT
                wire.stream.write_all(b"+OK\r\n").await.unwrap();
                wire.read(0).await.unwrap(); // HELLO or SCAN
                if connecting {
                    wire.stream.write_all(&hello()).await.unwrap();
                    continue;
                }
                wire.stream
                    .write_all(&array(vec![bulk(b"0"), array(vec![bulk(b"one"), bulk(b"gone"), bulk(b"three")])]))
                    .await
                    .unwrap();
                for key in [b"one".as_slice(), b"gone", b"three"] {
                    let command = tokio::time::timeout(Duration::from_secs(1), wire.read(0))
                        .await
                        .expect("all page TYPE requests must arrive before the first response")
                        .unwrap()
                        .array()
                        .unwrap();
                    let args: Vec<_> = command.into_iter().map(|v| v.bytes().unwrap()).collect();
                    assert_eq!(args, vec![b"TYPE".to_vec(), key.to_vec()]);
                }
                wire.stream.write_all(b"+string\r\n+none\r\n+hash\r\n").await.unwrap();
            }
        });
        let source = DataSource {
            driver: crate::DbDriver::Redis,
            host: "127.0.0.1".into(),
            port: Some(port),
            ssl: DbSslMode::Disable,
            ..Default::default()
        };
        let db = connect(&source).await;
        let page = db.browse(&["0".into()], None, 3, "", &CancellationToken::new()).await.unwrap();
        assert_eq!(
            page.items.iter().map(|v| (v.name.as_str(), v.kind.as_str())).collect::<Vec<_>>(),
            vec![("one", "string"), ("three", "hash")]
        );
        assert!(page.next_cursor.is_none());
        server.await.unwrap();
    }

    #[tokio::test]
    async fn scan_overscan_keeps_empty_and_binary_keys_and_cursor_scope() {
        let (source, task) = fixture(vec![
            selected(vec![exchange(&[b"HELLO", b"2"], hello())]),
            selected(vec![
                exchange(
                    &[b"SCAN", b"0", b"MATCH", b"a\\**", b"COUNT", b"1"],
                    array(vec![bulk(b"0"), array(vec![bulk(b""), bulk(b"a\xff")])]),
                ),
                exchange(&[b"TYPE", b""], b"+string\r\n".to_vec()),
            ]),
            selected(vec![exchange(&[b"TYPE", b"a\xff"], b"+string\r\n".to_vec())]),
        ])
        .await;
        let db = connect(&source).await;
        let cancel = CancellationToken::new();
        let path = vec!["0".into()];
        let first = db.browse(&path, None, 1, "a*", &cancel).await.unwrap();
        assert_eq!(first.items.len(), 1);
        assert!(!first.items[0].id.is_empty());
        assert_eq!(data::decode_id(&first.items[0].id).unwrap(), b"");
        assert!(first.may_repeat);
        let cursor = first.next_cursor.as_deref().unwrap();
        assert!(db.browse(&path, Some(cursor), 1, "another", &cancel).await.is_err());
        let second = db.browse(&path, Some(cursor), 1, "a*", &cancel).await.unwrap();
        assert_eq!(data::decode_id(&second.items[0].id).unwrap(), b"a\xff");
        assert!(second.next_cursor.is_none());
        tokio::time::timeout(Duration::from_secs(2), task).await.unwrap().unwrap();
    }
    #[test]
    fn literal_prefix_escapes_every_glob_metacharacter() {
        assert_eq!(literal_pattern("plain"), "plain*");
        assert_eq!(literal_pattern("lit*"), "lit\\**");
        assert_eq!(literal_pattern("lit?"), "lit\\?*");
        assert_eq!(literal_pattern("lit[re]al"), "lit\\[re\\]al*");
        assert_eq!(literal_pattern("lit\\slash"), "lit\\\\slash*");
        assert_eq!(literal_pattern("trail "), "trail *");
    }

    #[tokio::test]
    async fn empty_scan_page_is_not_reported_as_the_end() {
        let (source, task) = fixture(vec![
            selected(vec![exchange(&[b"HELLO", b"2"], hello())]),
            selected(vec![exchange(
                &[b"SCAN", b"0", b"MATCH", b"*", b"COUNT", b"2"],
                array(vec![bulk(b"7"), array(vec![])]),
            )]),
            selected(vec![exchange(
                &[b"SCAN", b"7", b"MATCH", b"*", b"COUNT", b"2"],
                array(vec![bulk(b"0"), array(vec![])]),
            )]),
        ])
        .await;
        let db = connect(&source).await;
        let cancel = CancellationToken::new();
        let path = vec!["0".into()];
        let first = db.browse(&path, None, 2, "", &cancel).await.unwrap();
        assert!(first.items.is_empty());
        assert!(first.next_cursor.is_some());
        assert!(db.browse(&path, first.next_cursor.as_deref(), 2, "", &cancel).await.unwrap().next_cursor.is_none());
        task.await.unwrap();
    }
    #[tokio::test]
    async fn key_specific_binary_read_is_bounded_and_reports_ttl() {
        let (source, task) = fixture(vec![
            selected(vec![exchange(&[b"HELLO", b"2"], hello())]),
            selected(vec![
                exchange(&[b"TYPE", b"key"], b"+string\r\n".to_vec()),
                exchange(&[b"PTTL", b"key"], b":1234\r\n".to_vec()),
                exchange(&[b"STRLEN", b"key"], b":2\r\n".to_vec()),
                exchange(&[b"GETRANGE", b"key", b"0", b"65535"], bulk(b"\0\xff")),
            ]),
        ])
        .await;
        let db = connect(&source).await;
        let value =
            db.read_item(&["0".into()], &data::encode_id(b"key"), None, 20, &CancellationToken::new()).await.unwrap();
        assert_eq!(value.value.encoding, "base64");
        assert_eq!(value.ttl_ms, Some(1234.0));
        assert_eq!(value.size, Some(2.0));
        assert!(value.next_cursor.is_none());
        task.await.unwrap();
    }
    #[tokio::test]
    async fn malformed_bulk_lengths_are_rejected_before_allocation_and_errors_are_sanitized() {
        let (source, task) = fixture(vec![vec![exchange(
            &[b"AUTH", b"synthetic-secret"],
            b"-WRONGPASS synthetic-secret must never appear\r\n".to_vec(),
        )]])
        .await;
        let error = RedisConnection::connect(&source, Some("synthetic-secret"), &source.host, source.port.unwrap())
            .await
            .err()
            .unwrap();
        assert!(error.message.contains("authentication"));
        assert!(!error.message.contains("synthetic-secret"));
        task.await.unwrap();
        let (client, mut server) = tokio::io::duplex(128);
        let writer = tokio::spawn(async move {
            server.write_all(b"$999999999999\r\n").await.unwrap();
        });
        let mut wire = Wire { stream: BufReader::new(Box::new(client)), budget: WIRE_LIMIT };
        assert!(wire.read(0).await.is_err());
        writer.await.unwrap();
    }
    #[tokio::test]
    async fn cancellation_and_close_stop_pending_network_reads() {
        let (source, task) = fixture(vec![selected(vec![exchange(&[b"HELLO", b"2"], hello())])]).await;
        let db = connect(&source).await;
        task.await.unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut db = db;
        db.port = listener.local_addr().unwrap().port();
        let blocker = tokio::spawn(async move {
            let (_stream, _) = listener.accept().await.unwrap();
            std::future::pending::<()>().await;
        });
        let cancel = CancellationToken::new();
        let trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            trigger.cancel();
        });
        let result =
            tokio::time::timeout(Duration::from_secs(1), db.browse(&["0".into()], None, 2, "", &cancel)).await.unwrap();
        assert_eq!(result.err().unwrap().kind, ErrorKind::Cancelled);
        blocker.abort();
        db.close();
        assert!(db.is_closed());
        assert_eq!(db.namespaces(&CancellationToken::new()).await.err().unwrap().kind, ErrorKind::Cancelled);
    }
    #[tokio::test]
    #[ignore = "requires OPENIDEA_TEST_REDIS=127.0.0.1:port naming a throwaway standalone Redis"]
    async fn real_redis_key_types_pages_binary_values_and_read_only_boundary() {
        let address = std::env::var("OPENIDEA_TEST_REDIS").expect("set OPENIDEA_TEST_REDIS to a throwaway Redis");
        let (host, port) = address.rsplit_once(':').expect("host:port");
        assert_eq!(host, "127.0.0.1", "fixture must be local");
        let source = DataSource {
            driver: crate::DbDriver::Redis,
            host: host.into(),
            port: Some(port.parse().unwrap()),
            ssl: DbSslMode::Disable,
            ..Default::default()
        };
        let db = connect(&source).await;
        let mut setup = db.open().await.unwrap();
        let prefix = format!("coldwave-fixture:{}:", uuid::Uuid::new_v4());
        let names = ["string", "hash", "set", "list", "zset", "stream"].map(|kind| format!("{prefix}{kind}"));
        for args in [
            vec![b"SET".as_slice(), names[0].as_bytes(), b"\0\xff"],
            vec![b"HSET", names[1].as_bytes(), b"a", b"one", b"b", b"two"],
            vec![b"SADD", names[2].as_bytes(), b"one", b"two"],
            vec![b"RPUSH", names[3].as_bytes(), b"one", b"two"],
            vec![b"ZADD", names[4].as_bytes(), b"1", b"one", b"2", b"two"],
            vec![b"XADD", names[5].as_bytes(), b"*", b"field", b"one"],
        ] {
            setup.command(&args).await.unwrap();
        }
        let cancel = CancellationToken::new();
        let path = vec!["0".into()];
        let mut cursor = None;
        let mut found = std::collections::HashSet::new();
        for _ in 0..1000 {
            let page = db.browse(&path, cursor.as_deref(), 1, &prefix, &cancel).await.unwrap();
            assert!(page.items.len() <= 1);
            for item in page.items {
                found.insert(item.name);
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert!(cursor.is_none());
        assert_eq!(found.len(), names.len());
        for (index, key) in names.iter().enumerate() {
            let first = db.read_item(&path, &data::encode_id(key.as_bytes()), None, 1, &cancel).await.unwrap();
            assert_eq!(first.kind, ["string", "hash", "set", "list", "zset", "stream"][index]);
            if index == 0 {
                assert_eq!(first.value.encoding, "base64");
            }
            if (1..=4).contains(&index) {
                let second = db.read_item(&path, &first.id, first.next_cursor.as_deref(), 1, &cancel).await.unwrap();
                assert!(second.next_cursor.is_none());
            }
        }
        assert!(db.browse(&path, None, 201, "", &cancel).await.is_err());
        assert!(db.read_item(&["1".into()], &data::encode_id(names[0].as_bytes()), None, 1, &cancel).await.is_err());
        let mut cleanup = db.open().await.unwrap();
        let mut args = vec![b"DEL".as_slice()];
        args.extend(names.iter().map(|s| s.as_bytes()));
        cleanup.command(&args).await.unwrap();
        db.close();
    }

    /// Collects every name a prefix browse eventually returns, paging through
    /// (and beyond) empty continuation pages, like the browser does.
    async fn browse_all(
        db: &RedisConnection,
        path: &[String],
        prefix: &str,
        cancel: &CancellationToken,
    ) -> Vec<String> {
        let mut cursor = None;
        let mut names = Vec::new();
        for _ in 0..100_000 {
            let page = db.browse(path, cursor.as_deref(), 200, prefix, cancel).await.unwrap();
            names.extend(page.items.into_iter().map(|item| item.name));
            cursor = page.next_cursor;
            if cursor.is_none() {
                return names;
            }
        }
        panic!("browse with prefix {prefix:?} did not terminate");
    }

    #[tokio::test]
    #[ignore = "requires OPENIDEA_TEST_REDIS=127.0.0.1:port naming a throwaway standalone Redis"]
    async fn real_redis_ttl_glob_prefixes_and_empty_scan_pages() {
        let address = std::env::var("OPENIDEA_TEST_REDIS").expect("set OPENIDEA_TEST_REDIS to a throwaway Redis");
        let (host, port) = address.rsplit_once(':').expect("host:port");
        assert_eq!(host, "127.0.0.1", "fixture must be local");
        let source = DataSource {
            driver: crate::DbDriver::Redis,
            host: host.into(),
            port: Some(port.parse().unwrap()),
            ssl: DbSslMode::Disable,
            ..Default::default()
        };
        let db = connect(&source).await;
        let mut setup = db.open().await.unwrap();
        let cancel = CancellationToken::new();
        let path = vec!["0".into()];
        let prefix = format!("coldwave-fixture:{}:", uuid::Uuid::new_v4());
        let mut created = Vec::new();

        // TTL: a SETEX key reports a present TTL that shrinks with wall time.
        let ttl_key = format!("{prefix}ttl");
        setup.command(&[b"SETEX".as_slice(), ttl_key.as_bytes(), b"60", b"value"]).await.unwrap();
        created.push(ttl_key.clone());
        let id = data::encode_id(ttl_key.as_bytes());
        let before = db.read_item(&path, &id, None, 1, &cancel).await.unwrap().ttl_ms.expect("SETEX key has a TTL");
        assert!(before > 0.0 && before <= 60_000.0, "TTL out of the SETEX range: {before}");
        tokio::time::sleep(Duration::from_millis(1_100)).await;
        let after = db.read_item(&path, &id, None, 1, &cancel).await.unwrap().ttl_ms.expect("TTL still present");
        assert!(after <= before - 1_000.0, "TTL did not decrease with wall time: {before} -> {after}");

        // Literal prefixes: `* ? [ ] \` match only themselves and whitespace
        // survives; the decoys are exactly what an unescaped glob would add.
        for name in [
            "lit*real",
            "lit?real",
            "lit[re]al",
            "lit\\slash",
            "trail ",
            "literal",
            "litareal",
            "litreal",
            "litslash",
            "trail2",
        ] {
            let key = format!("{prefix}{name}");
            setup.command(&[b"SET".as_slice(), key.as_bytes(), b"1"]).await.unwrap();
            created.push(key);
        }
        for (case, expected) in [
            ("lit*", "lit*real"),
            ("lit?", "lit?real"),
            ("lit[re]al", "lit[re]al"),
            ("lit\\slash", "lit\\slash"),
            ("trail ", "trail "),
        ] {
            let found = browse_all(&db, &path, &format!("{prefix}{case}"), &cancel).await;
            assert_eq!(found, vec![format!("{prefix}{expected}")], "literal prefix {case:?}");
        }

        // One needle among 1,000 non-matching fillers: browse at limit=1 must
        // keep advancing past server scan pages whose keys do not match the
        // filter until cursor 0, finding the needle instead of stopping early
        // (empty continuation pages themselves are deterministically covered
        // by `empty_scan_page_is_not_reported_as_the_end`).
        for chunk in (0..1_000).collect::<Vec<_>>().chunks(100) {
            let pairs: Vec<(String, &'static [u8])> =
                chunk.iter().map(|index| (format!("{prefix}filler-{index}"), b"1".as_slice())).collect();
            let mut args = vec![b"MSET".as_slice()];
            for (key, val) in &pairs {
                args.push(key.as_bytes());
                args.push(val);
                created.push(key.clone());
            }
            setup.command(&args).await.unwrap();
        }
        let needle = format!("{prefix}needle");
        setup.command(&[b"SET".as_slice(), needle.as_bytes(), b"1"]).await.unwrap();
        created.push(needle.clone());
        let mut cursor = None;
        let mut pages = 0;
        let mut found = Vec::new();
        for _ in 0..100_000 {
            let page = db.browse(&path, cursor.as_deref(), 1, &needle, &cancel).await.unwrap();
            pages += 1;
            assert!(page.items.len() <= 1);
            found.extend(page.items.into_iter().map(|item| item.name));
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert!(cursor.is_none(), "page-1 browse under a filter did not terminate");
        assert!(pages >= 1, "browse must issue at least one scan page");
        assert_eq!(found, vec![needle.clone()]);

        for chunk in created.chunks(100) {
            let mut args = vec![b"DEL".as_slice()];
            args.extend(chunk.iter().map(|key| key.as_bytes()));
            setup.command(&args).await.unwrap();
        }
        db.close();
    }
}
