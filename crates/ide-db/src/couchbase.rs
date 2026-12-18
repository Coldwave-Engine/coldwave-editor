//! Bounded, read-only SQL++ and document inspection through the Query Service.
use crate::conn::{QueryResult, ResultColumn};
use crate::data::{self, BrowsePage, ItemDetail, ItemSummary, Namespace, ValuePreview};
use crate::{DataSource, DbSslMode};
use ide_core::{CancellationToken, IdeError, IdeResult, error::ErrorKind};
use parking_lot::RwLock;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json, value::RawValue};
use std::collections::{BTreeMap, BTreeSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

const MAX_NAMESPACES: usize = 1000;
const MAX_QUERY_ROWS: usize = 1000;
const MAX_GRID_CELLS: usize = 100_000;
const QUERY_TIMEOUT: &str = "30s";

#[derive(Clone)]
pub struct CouchbaseConnection(Arc<State>);
struct State {
    client: RwLock<Option<Client>>,
    endpoint: Url,
    user: String,
    password: String,
    bucket: String,
    cursor_scope: String,
    closed: CancellationToken,
}

#[derive(Deserialize)]
struct Response {
    status: String,
    #[serde(skip)]
    first_answer_ms: f64,
    #[serde(default)]
    results: Vec<Box<RawValue>>,
    #[serde(default)]
    errors: Vec<QueryError>,
}
#[derive(Deserialize)]
struct QueryError {
    code: u32,
}
#[derive(Serialize, Deserialize)]
struct Cursor {
    connection: String,
    path: Vec<String>,
    prefix: String,
    after: String,
}

impl CouchbaseConnection {
    pub(crate) async fn connect(source: &DataSource, password: Option<&str>, host: &str, port: u16) -> IdeResult<Self> {
        data::validate_source(source)?;
        if !source.properties.is_empty()
            || !source.options.default_schema.is_empty()
            || !source.options.time_zone.is_empty()
        {
            return Err(IdeError::invalid("Couchbase does not support SQL session properties or schema settings"));
        }
        let secure = matches!(source.ssl, DbSslMode::Require | DbSslMode::VerifyCa | DbSslMode::VerifyFull);
        let original_host = source.host.trim().trim_start_matches('[').trim_end_matches(']');
        if original_host.is_empty() || original_host.contains(['/', '@', '?', '#']) || port == 0 {
            return Err(IdeError::invalid("Couchbase host must contain only a hostname or IP address"));
        }
        let tunneled = host.trim_matches(['[', ']']) != original_host;
        if tunneled && secure && original_host.parse::<IpAddr>().is_ok() {
            return Err(IdeError::invalid(
                "Couchbase TLS tunnels currently require a DNS hostname for certificate verification",
            ));
        }
        let endpoint_host = if tunneled && !secure { host.trim_matches(['[', ']']) } else { original_host };
        let url_host =
            if endpoint_host.contains(':') { format!("[{endpoint_host}]") } else { endpoint_host.to_owned() };
        let scheme = if secure { "https" } else { "http" };
        let endpoint = Url::parse(&format!("{scheme}://{url_host}:{port}/query/service"))
            .map_err(|_| IdeError::invalid("Invalid Couchbase Query Service endpoint"))?;
        let _ = rustls::crypto::ring::default_provider().install_default();
        let mut builder = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(35))
            .pool_max_idle_per_host(4)
            .user_agent(concat!("Coldwave/", env!("CARGO_PKG_VERSION")));
        if tunneled {
            let address: IpAddr = host
                .trim_matches(['[', ']'])
                .parse()
                .map_err(|_| IdeError::invalid("Couchbase tunnel endpoint must be an IP address"))?;
            let tls_host = endpoint.host_str().ok_or_else(|| IdeError::invalid("Invalid Couchbase hostname"))?;
            builder = builder.resolve(tls_host, SocketAddr::new(address, port)).no_proxy();
        }
        let ca = source.ssl_ca_file.trim();
        let cert = source.ssl_cert_file.trim();
        let key = source.ssl_key_file.trim();
        if !secure && [ca, cert, key].iter().any(|v| !v.is_empty()) {
            return Err(IdeError::invalid("Couchbase TLS certificates require an SSL mode"));
        }
        if !ca.is_empty() {
            let certificates = reqwest::Certificate::from_pem_bundle(&read_pem(ca)?)
                .map_err(|_| IdeError::invalid("Invalid Couchbase CA certificate PEM"))?;
            if certificates.is_empty() {
                return Err(IdeError::invalid("Couchbase CA file contains no certificates"));
            }
            builder = builder.tls_certs_only(certificates);
        }
        if source.ssl == DbSslMode::VerifyCa {
            if ca.is_empty() {
                return Err(IdeError::invalid("Couchbase Verify CA requires a CA file"));
            }
            builder = builder.tls_danger_accept_invalid_hostnames(true);
        }
        if cert.is_empty() != key.is_empty() {
            return Err(IdeError::invalid("Couchbase client TLS requires certificate and key files"));
        }
        if !cert.is_empty() {
            let mut pem = read_pem(cert)?;
            pem.push(b'\n');
            pem.extend(read_pem(key)?);
            builder = builder.identity(
                reqwest::Identity::from_pem(&pem)
                    .map_err(|_| IdeError::invalid("Invalid Couchbase client certificate or key PEM"))?,
            );
        }
        if !tunneled {
            builder = ide_http::client::with_proxy(builder, &ide_core::proxy_settings::proxy());
        }
        let client = builder.build().map_err(http_error)?;
        let connection = Self(Arc::new(State {
            client: RwLock::new(Some(client)),
            endpoint,
            user: source.user.clone(),
            password: password.unwrap_or_default().to_owned(),
            bucket: source.database.clone(),
            cursor_scope: uuid::Uuid::new_v4().to_string(),
            closed: CancellationToken::new(),
        }));
        let result = connection.query("SELECT RAW 1", json!({}), &CancellationToken::new()).await;
        if let Err(error) = result {
            connection.close().await;
            return Err(error);
        }
        Ok(connection)
    }

    pub(crate) async fn close(&self) {
        self.0.closed.cancel();
        self.0.client.write().take();
    }
    pub(crate) fn is_closed(&self) -> bool {
        self.0.closed.is_cancelled()
    }

    async fn send(&self, client: &Client, payload: Value, timeout: Duration) -> IdeResult<Response> {
        let started = Instant::now();
        let mut response = client
            .post(self.0.endpoint.clone())
            .basic_auth(&self.0.user, Some(&self.0.password))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(serde_json::to_vec(&payload).map_err(|_| IdeError::invalid("Invalid Couchbase request"))?)
            .timeout(timeout)
            .send()
            .await
            .map_err(http_error)?;
        let first_answer_ms = started.elapsed().as_secs_f64() * 1000.0;
        match response.status() {
            StatusCode::UNAUTHORIZED => {
                return Err(IdeError::new(ErrorKind::PermissionDenied, "Couchbase authentication failed"));
            }
            StatusCode::FORBIDDEN => {
                return Err(IdeError::new(ErrorKind::PermissionDenied, "Couchbase access was denied"));
            }
            status if status.is_redirection() => {
                return Err(IdeError::new(ErrorKind::Protocol, "Couchbase redirects are not followed"));
            }
            _ => {}
        }
        let status = response.status();
        if response.content_length().is_some_and(|n| n > data::MAX_RESPONSE as u64) {
            return Err(response_limit());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(http_error)? {
            if bytes.len().saturating_add(chunk.len()) > data::MAX_RESPONSE {
                return Err(response_limit());
            }
            bytes.extend_from_slice(&chunk);
        }
        let mut parsed = tokio::task::spawn_blocking(move || {
            serde_json::from_slice::<Response>(&bytes)
                .map_err(|_| IdeError::new(ErrorKind::Protocol, "Invalid Couchbase Query Service response"))
        })
        .await
        .map_err(|_| protocol())??;
        if let Some(error) = parsed.errors.first() {
            let kind = if error.code == 1080 { ErrorKind::TimedOut } else { ErrorKind::InvalidInput };
            return Err(IdeError::new(
                kind,
                format!(
                    "Couchbase query failed (code {}). Check SQL++ syntax, collection access and indexes.",
                    error.code
                ),
            ));
        }
        if !status.is_success() || parsed.status != "success" {
            return Err(IdeError::new(ErrorKind::Protocol, "Couchbase did not complete the query successfully"));
        }
        parsed.first_answer_ms = first_answer_ms;
        Ok(parsed)
    }

    async fn query(&self, statement: &str, params: Value, cancel: &CancellationToken) -> IdeResult<Vec<Box<RawValue>>> {
        self.query_response(statement, params, cancel).await.map(|v| v.results)
    }

    async fn query_response(&self, statement: &str, params: Value, cancel: &CancellationToken) -> IdeResult<Response> {
        if cancel.is_cancelled() {
            return Err(IdeError::cancelled());
        }
        if self.is_closed() {
            return Err(IdeError::new(ErrorKind::Io, "Couchbase connection is closed"));
        }
        let client = self
            .0
            .client
            .read()
            .clone()
            .ok_or_else(|| IdeError::new(ErrorKind::Io, "Couchbase connection is closed"))?;
        let request = uuid::Uuid::new_v4().to_string();
        let mut payload = json!({"statement":statement,"readonly":true,"timeout":QUERY_TIMEOUT,"client_context_id":request,"max_parallelism":1,"scan_cap":512,"pretty":false});
        for (key, value) in params.as_object().into_iter().flatten() {
            payload[key] = value.clone();
        }
        let result = tokio::select! {
            biased;
            () = cancel.cancelled() => None,
            () = self.0.closed.cancelled() => None,
            value = self.send(&client, payload, Duration::from_secs(35)) => Some(value),
        };
        match result {
            Some(value) if !cancel.is_cancelled() && !self.is_closed() => value,
            _ => {
                // Only this connection's generated request is eligible for server cancellation.
                let payload = json!({"statement":"DELETE FROM system:active_requests WHERE clientContextID = $request", "$request":request,"readonly":false,"timeout":"2s"});
                if self.send(&client, payload, Duration::from_secs(3)).await.is_ok() {
                    Err(IdeError::cancelled())
                } else {
                    Err(IdeError::new(
                        ErrorKind::Cancelled,
                        "Cancelled locally; Couchbase server cancellation was not confirmed. The query has a 30-second server timeout.",
                    ))
                }
            }
        }
    }

    pub(crate) async fn namespaces(&self, cancel: &CancellationToken) -> IdeResult<Vec<Namespace>> {
        let rows = self.query("SELECT RAW k FROM system:keyspaces AS k WHERE k.`namespace_id` = 'default' AND ($bucket = '' OR IFMISSING(k.`bucket`,k.`name`) = $bucket) ORDER BY IFMISSING(k.`bucket`,k.`name`), IFMISSING(k.`scope`,'_default'), k.`name` LIMIT 1001", json!({"$bucket":self.0.bucket}), cancel).await?;
        if rows.len() > MAX_NAMESPACES {
            return Err(IdeError::invalid("Couchbase namespace limit reached; choose a bucket to narrow the source"));
        }
        let mut paths = BTreeSet::new();
        for row in rows {
            let row: Value = serde_json::from_str(row.get()).map_err(|_| protocol())?;
            let name = row["name"].as_str().ok_or_else(protocol)?;
            let (bucket, scope, collection) = if let Some(bucket) = row["bucket"].as_str() {
                (bucket, row["scope"].as_str().ok_or_else(protocol)?, name)
            } else {
                (name, "_default", "_default")
            };
            let path = vec![bucket.to_owned(), scope.to_owned(), collection.to_owned()];
            self.namespace(&path)?;
            paths.insert(path);
        }
        Ok(paths.into_iter().map(|path| Namespace { name: path[2].clone(), path, kind: "collection".into() }).collect())
    }

    fn namespace(&self, path: &[String]) -> IdeResult<String> {
        data::validate_path(path)?;
        if path.len() != 3 || (!self.0.bucket.is_empty() && path[0] != self.0.bucket) {
            return Err(IdeError::invalid("Choose a Couchbase collection within this source's bucket"));
        }
        Ok(path.iter().map(|s| format!("`{}`", s.replace('`', "``"))).collect::<Vec<_>>().join("."))
    }

    pub(crate) async fn browse(
        &self,
        path: &[String],
        cursor: Option<&str>,
        limit: u32,
        prefix: &str,
        cancel: &CancellationToken,
    ) -> IdeResult<BrowsePage> {
        let limit = data::page_limit(limit)?;
        let namespace = self.namespace(path)?;
        if prefix.len() > 1024 {
            return Err(IdeError::invalid("Couchbase key prefix is too long"));
        }
        let after = if let Some(cursor) = cursor {
            let bytes = data::decode_id(cursor)?;
            let value: Cursor =
                serde_json::from_slice(&bytes).map_err(|_| IdeError::invalid("Invalid Couchbase page cursor"))?;
            if value.connection != self.0.cursor_scope || value.path != path || value.prefix != prefix {
                return Err(IdeError::invalid(
                    "Couchbase page cursor belongs to a different connection, collection or filter",
                ));
            }
            value.after
        } else {
            String::new()
        };
        let statement = format!(
            "SELECT RAW META(d).id FROM {namespace} AS d WHERE META(d).id > $after AND SUBSTR(META(d).id,0,LENGTH($prefix)) = $prefix ORDER BY META(d).id LIMIT $limit"
        );
        let rows = self.query(&statement, json!({"$after":after,"$prefix":prefix,"$limit":limit+1}), cancel).await?;
        if rows.len() > limit + 1 {
            return Err(protocol());
        }
        let mut names = Vec::new();
        let mut previous = after.clone();
        for row in &rows {
            let name: String = serde_json::from_str(row.get()).map_err(|_| protocol())?;
            if name.is_empty() || name.len() > 1024 || !name.starts_with(prefix) || name <= previous {
                return Err(protocol());
            }
            previous = name.clone();
            names.push(name);
        }
        let has_more = names.len() > limit;
        names.truncate(limit);
        let next_cursor = if has_more {
            let value = Cursor {
                connection: self.0.cursor_scope.clone(),
                path: path.to_vec(),
                prefix: prefix.into(),
                after: names.last().ok_or_else(protocol)?.clone(),
            };
            Some(data::encode_id(&serde_json::to_vec(&value).map_err(|_| protocol())?))
        } else {
            None
        };
        Ok(BrowsePage {
            items: names
                .into_iter()
                .map(|name| ItemSummary { id: data::encode_id(name.as_bytes()), name, kind: "document".into() })
                .collect(),
            next_cursor,
            may_repeat: false,
        })
    }

    pub(crate) async fn read_item(
        &self,
        path: &[String],
        item_id: &str,
        cursor: Option<&str>,
        limit: u32,
        cancel: &CancellationToken,
    ) -> IdeResult<ItemDetail> {
        data::page_limit(limit)?;
        if cursor.is_some() {
            return Err(IdeError::invalid("Couchbase document previews do not use a continuation cursor"));
        }
        let namespace = self.namespace(path)?;
        let id = String::from_utf8(data::decode_id(item_id)?)
            .map_err(|_| IdeError::invalid("Invalid Couchbase document id"))?;
        if id.is_empty() || id.len() > 1024 {
            return Err(IdeError::invalid("Invalid Couchbase document id"));
        }
        let statement = format!("SELECT RAW d FROM {namespace} AS d USE KEYS $key LIMIT 1");
        let rows = self.query(&statement, json!({"$key":id}), cancel).await?;
        if rows.len() > 1 {
            return Err(protocol());
        }
        let row = rows.first().ok_or_else(|| IdeError::not_found("Couchbase document is missing or unavailable"))?;
        let text = row.get();
        let mut end = text.len().min(data::MAX_PREVIEW);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let truncated = end < text.len();
        Ok(ItemDetail {
            id: item_id.into(),
            name: id,
            kind: "document".into(),
            ttl_ms: None,
            size: Some(text.len() as f64),
            value: ValuePreview {
                encoding: if truncated { "utf8" } else { "json" }.into(),
                text: text[..end].into(),
                truncated,
            },
            next_cursor: None,
        })
    }

    pub(crate) async fn execute_from(
        &self,
        sql: &str,
        skip: usize,
        max_rows: usize,
        cancel: &CancellationToken,
    ) -> IdeResult<QueryResult> {
        let query = select_statement(sql)?;
        if max_rows == 0 || max_rows > MAX_QUERY_ROWS || skip > 100_000 {
            return Err(IdeError::invalid(
                "Couchbase queries require 1–1000 rows and an offset no greater than 100000",
            ));
        }
        let started = Instant::now();
        let statement = format!("SELECT RAW result FROM (\n{query}\n) AS result LIMIT $tc_limit OFFSET $tc_skip");
        let response = self.query_response(&statement, json!({"$tc_limit":max_rows+1,"$tc_skip":skip}), cancel).await?;
        let mut rows = response.results;
        if rows.len() > max_rows + 1 {
            return Err(protocol());
        }
        let has_more = rows.len() > max_rows;
        rows.truncate(max_rows);
        let token = cancel.clone();
        let closed = self.0.closed.clone();
        let process = tokio::task::spawn_blocking(move || grid(rows, &token, &closed));
        let (columns, rows) = tokio::select! {
            biased;
            () = cancel.cancelled() => return Err(IdeError::cancelled()),
            () = self.0.closed.cancelled() => return Err(IdeError::cancelled()),
            result = process => result.map_err(|_| protocol())??,
        };
        if cancel.is_cancelled() || self.is_closed() {
            return Err(IdeError::cancelled());
        }
        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
        Ok(QueryResult {
            statement: sql.into(),
            columns,
            rows,
            affected: None,
            has_more,
            elapsed_ms: elapsed,
            execution_ms: response.first_answer_ms,
            truncated: Vec::new(),
        })
    }
}

fn read_pem(path: &str) -> IdeResult<Vec<u8>> {
    std::fs::read(ide_ssh::expand(path))
        .map_err(|_| IdeError::new(ErrorKind::Io, "Cannot read Couchbase TLS certificate file"))
}
fn protocol() -> IdeError {
    IdeError::new(ErrorKind::Protocol, "Invalid Couchbase result shape")
}
fn response_limit() -> IdeError {
    IdeError::invalid("Couchbase response exceeds 8 MiB; narrow the query or document selection")
}
fn http_error(error: reqwest::Error) -> IdeError {
    if error.is_timeout() {
        IdeError::new(ErrorKind::TimedOut, "Couchbase Query Service timed out")
    } else {
        IdeError::new(
            ErrorKind::Io,
            "Could not communicate with Couchbase Query Service; check the endpoint and TLS configuration",
        )
    }
}

fn select_statement(sql: &str) -> IdeResult<&str> {
    let sql = sql.trim().trim_end_matches(';').trim_end();
    if sql.is_empty() || sql.len() > 65536 {
        return Err(IdeError::invalid("Couchbase query must be a bounded SELECT statement"));
    }
    let bytes = sql.as_bytes();
    let mut at = 0;
    let mut first = None;
    while at < bytes.len() {
        match bytes[at] {
            b'\'' | b'"' | b'`' => {
                let quote = bytes[at];
                at += 1;
                let content = at;
                let mut closed = false;
                while at < bytes.len() {
                    if bytes[at] == b'\\' && quote != b'`' {
                        at += 2;
                        continue;
                    }
                    if bytes[at] == quote {
                        if bytes.get(at + 1) == Some(&quote) {
                            at += 2;
                            continue;
                        }
                        if quote == b'`' && sql[content..at].eq_ignore_ascii_case("curl") {
                            return Err(IdeError::invalid("Couchbase external calls are not supported"));
                        }
                        at += 1;
                        closed = true;
                        break;
                    }
                    at += 1;
                }
                if !closed {
                    return Err(IdeError::invalid("Unterminated Couchbase query string or identifier"));
                }
            }
            b'-' if bytes.get(at + 1) == Some(&b'-') => {
                while at < bytes.len() && bytes[at] != b'\n' {
                    at += 1;
                }
            }
            b'/' if bytes.get(at + 1) == Some(&b'*') => {
                at += 2;
                while at + 1 < bytes.len() && &bytes[at..at + 2] != b"*/" {
                    at += 1;
                }
                if at + 1 >= bytes.len() {
                    return Err(IdeError::invalid("Unterminated Couchbase query comment"));
                }
                at += 2;
            }
            b';' => return Err(IdeError::invalid("Only one Couchbase SELECT statement can run at a time")),
            b if b.is_ascii_alphabetic() || b == b'_' => {
                let start = at;
                at += 1;
                while at < bytes.len() && (bytes[at].is_ascii_alphanumeric() || bytes[at] == b'_') {
                    at += 1;
                }
                let word = sql[start..at].to_ascii_uppercase();
                if first.is_none() {
                    first = Some(word.clone());
                }
                if matches!(
                    word.as_str(),
                    "INSERT"
                        | "UPSERT"
                        | "UPDATE"
                        | "DELETE"
                        | "MERGE"
                        | "CREATE"
                        | "DROP"
                        | "ALTER"
                        | "EXECUTE"
                        | "PREPARE"
                        | "BEGIN"
                        | "COMMIT"
                        | "ROLLBACK"
                        | "CURL"
                ) {
                    return Err(IdeError::invalid(
                        "This Couchbase workspace supports read-only SELECT queries without external calls",
                    ));
                }
            }
            _ => {
                at += 1;
            }
        }
    }
    if first.as_deref() != Some("SELECT") {
        return Err(IdeError::invalid("This Couchbase workspace supports SELECT queries only"));
    }
    Ok(sql)
}

type GridRows = Vec<Vec<Option<String>>>;
fn grid(
    rows: Vec<Box<RawValue>>,
    cancel: &CancellationToken,
    closed: &CancellationToken,
) -> IdeResult<(Vec<ResultColumn>, GridRows)> {
    let check = || {
        if cancel.is_cancelled() || closed.is_cancelled() { Err(IdeError::cancelled()) } else { Ok(()) }
    };
    check()?;
    let object_rows = rows.iter().all(|row| row.get().trim_start().starts_with('{'));
    if !object_rows {
        return Ok((
            vec![ResultColumn { name: "value".into(), type_name: "json".into() }],
            rows.into_iter().map(|row| vec![Some(row.get().to_owned())]).collect(),
        ));
    }
    let records = rows
        .into_iter()
        .map(|row| {
            check()?;
            serde_json::from_str::<BTreeMap<String, Box<RawValue>>>(row.get()).map_err(|_| protocol())
        })
        .collect::<IdeResult<Vec<_>>>()?;
    let names: BTreeSet<_> = records.iter().flat_map(|row| row.keys().cloned()).collect();
    if names.len() > 1000 {
        return Err(IdeError::invalid("Couchbase result has too many columns; select fewer fields"));
    }
    if records.len().saturating_mul(names.len()) > MAX_GRID_CELLS {
        return Err(IdeError::invalid("Couchbase result has too many cells; select fewer fields or rows"));
    }
    let columns = names.iter().map(|name| ResultColumn { name: name.clone(), type_name: "json".into() }).collect();
    let values = records
        .iter()
        .map(|row| {
            check()?;
            Ok(names
                .iter()
                .map(|name| {
                    row.get(name)
                        .and_then(|value| if value.get() == "null" { None } else { Some(value.get().to_owned()) })
                })
                .collect())
        })
        .collect::<IdeResult<_>>()?;
    Ok((columns, values))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::DbDriver;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    fn ok(results: Value) -> String {
        json!({"status":"success","results":results}).to_string()
    }
    fn source(port: u16) -> DataSource {
        DataSource {
            driver: DbDriver::Couchbase,
            host: "127.0.0.1".into(),
            port: Some(port),
            user: "fixture-user".into(),
            ..Default::default()
        }
    }
    async fn read_request(stream: &mut TcpStream) -> (String, Value) {
        let mut bytes = Vec::new();
        let mut buf = [0; 4096];
        loop {
            let count = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.unwrap().unwrap();
            assert!(count > 0);
            bytes.extend_from_slice(&buf[..count]);
            if let Some(end) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                let header = String::from_utf8_lossy(&bytes[..end]).into_owned();
                let length = header
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|value| value.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if bytes.len() >= end + 4 + length {
                    return (header, serde_json::from_slice(&bytes[end + 4..end + 4 + length]).unwrap());
                }
            }
        }
    }
    async fn reply(stream: &mut TcpStream, status: &str, headers: &str, body: &str) {
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\nContent-Type: application/json\r\n{headers}\r\n{body}",
            body.len()
        );
        let _ = stream.write_all(response.as_bytes()).await;
    }
    async fn fixture(responses: Vec<(String, String, String)>) -> (u16, tokio::task::JoinHandle<Vec<(String, Value)>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let mut requests = Vec::new();
            for (status, headers, body) in responses {
                let (mut stream, _) =
                    tokio::time::timeout(Duration::from_secs(5), listener.accept()).await.unwrap().unwrap();
                requests.push(read_request(&mut stream).await);
                reply(&mut stream, &status, &headers, &body).await;
            }
            requests
        });
        (port, task)
    }
    fn response(rows: Value) -> (String, String, String) {
        ("200 OK".into(), String::new(), ok(rows))
    }
    async fn connect(port: u16) -> CouchbaseConnection {
        CouchbaseConnection::connect(&source(port), Some("synthetic-secret"), "127.0.0.1", port).await.unwrap()
    }

    #[test]
    fn sparse_wide_results_are_rejected_before_grid_expansion_and_cancelled_processing_stops() {
        let rows =
            || (0..1000).map(|index| RawValue::from_string(format!("{{\"field{index}\":{index}}}")).unwrap()).collect();
        let cancel = CancellationToken::new();
        let closed = CancellationToken::new();
        let error = grid(rows(), &cancel, &closed).unwrap_err();
        assert!(error.message.contains("too many cells"));
        cancel.cancel();
        assert_eq!(grid(rows(), &cancel, &closed).unwrap_err().kind, ErrorKind::Cancelled);
        let rows = (0..100).map(|_| RawValue::from_string("{\"exact\":9007199254740993}".into()).unwrap()).collect();
        let (_, values) = grid(rows, &CancellationToken::new(), &closed).unwrap();
        assert_eq!(values[0][0].as_deref(), Some("9007199254740993"));
    }

    #[tokio::test]
    async fn namespaces_and_parameterized_keyset_pages_preserve_collection_scope() {
        let (port, server) = fixture(vec![
            response(json!([1])),
            response(json!([
                {"name":"sample","namespace_id":"default"},
                {"name":"documents","bucket":"sample","scope":"scope","namespace_id":"default"}
            ])),
            response(json!(["a'quote", "b", "c"])),
            response(json!(["c"])),
        ])
        .await;
        let db = connect(port).await;
        let cancel = CancellationToken::new();
        let namespaces = db.namespaces(&cancel).await.unwrap();
        assert_eq!(namespaces.len(), 2);
        assert!(namespaces.iter().any(|n| n.path == ["sample", "_default", "_default"]));
        let path = vec!["sample".into(), "scope".into(), "documents".into()];
        let first = db.browse(&path, None, 2, "", &cancel).await.unwrap();
        assert_eq!(first.items.len(), 2);
        assert!(!first.may_repeat);
        assert_eq!(data::decode_id(&first.items[0].id).unwrap(), b"a'quote");
        let cursor = first.next_cursor.unwrap();
        assert!(db.browse(&path, Some(&cursor), 2, "changed", &cancel).await.is_err());
        let wrong = vec!["sample".into(), "another".into(), "documents".into()];
        assert!(db.browse(&wrong, Some(&cursor), 2, "", &cancel).await.is_err());
        let second = db.browse(&path, Some(&cursor), 2, "", &cancel).await.unwrap();
        assert_eq!(second.items[0].name, "c");
        assert_eq!(second.next_cursor, None);
        let requests = server.await.unwrap();
        assert!(requests.iter().all(|(header, value)| header.starts_with("POST /query/service ")
            && value["readonly"] == true
            && value["timeout"] == "30s"));
        assert_eq!(requests[2].1["$limit"], 3);
        assert_eq!(requests[3].1["$after"], "b");
        assert!(requests[2].1["statement"].as_str().unwrap().contains("`sample`.`scope`.`documents`"));
        assert!(!requests[2].1["statement"].as_str().unwrap().contains("a'quote"));
    }

    #[tokio::test]
    async fn document_ids_are_parameters_and_large_previews_report_truncation() {
        let text = "🙂".repeat(data::MAX_PREVIEW / 2);
        let (port, server) = fixture(vec![response(json!([1])), response(json!([{"value":text}]))]).await;
        let db = connect(port).await;
        let path = vec!["sample".into(), "a`scope".into(), "docs".into()];
        let raw_id = "doc' OR TRUE;--";
        let item = db
            .read_item(&path, &data::encode_id(raw_id.as_bytes()), None, 10, &CancellationToken::new())
            .await
            .unwrap();
        assert!(item.value.truncated);
        assert!(item.value.text.len() <= data::MAX_PREVIEW);
        assert!(item.size.unwrap() > data::MAX_PREVIEW as f64);
        assert_eq!(item.value.encoding, "utf8");
        let requests = server.await.unwrap();
        assert_eq!(requests[1].1["$key"], raw_id);
        let query = requests[1].1["statement"].as_str().unwrap();
        assert!(query.contains("`a``scope`"));
        assert!(query.contains("USE KEYS $key"));
        assert!(!query.contains(raw_id));
    }

    #[tokio::test]
    async fn console_preserves_large_numbers_and_applies_explicit_row_bounds() {
        let body = r#"{"status":"success","results":[{"id":9007199254740993,"n":null},{"id":184467440737095516159},{"id":3}]}"#.to_owned();
        let (port, server) = fixture(vec![response(json!([1])), ("200 OK".into(), String::new(), body)]).await;
        let db = connect(port).await;
        assert!(db.execute_from("DELETE FROM sample", 0, 2, &CancellationToken::new()).await.is_err());
        assert!(db.execute_from("SELECT 1", 0, 0, &CancellationToken::new()).await.is_err());
        let result = db
            .execute_from("SELECT id,n FROM sample -- trailing comment", 4, 2, &CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(result.rows.len(), 2);
        assert!(result.has_more);
        assert_eq!(result.rows[0][0].as_deref(), Some("9007199254740993"));
        assert_eq!(result.rows[1][0].as_deref(), Some("184467440737095516159"));
        assert_eq!(result.rows[0][1], None);
        assert!(result.execution_ms <= result.elapsed_ms);
        let requests = server.await.unwrap();
        assert_eq!(requests[1].1["$tc_limit"], 3);
        assert_eq!(requests[1].1["$tc_skip"], 4);
        assert!(
            requests[1].1["statement"]
                .as_str()
                .unwrap()
                .starts_with("SELECT RAW result FROM (\nSELECT id,n FROM sample -- trailing comment\n)")
        );
    }

    #[test]
    fn select_guard_handles_literals_comments_and_rejects_writes_and_external_calls() {
        for query in [
            "SELECT 'DELETE; CURL' AS value",
            "-- comment\nSELECT 1;",
            "SELECT `drop` FROM `bucket`",
            "SELECT /* comment */ 1",
        ] {
            assert!(select_statement(query).is_ok(), "{query}");
        }
        for query in [
            "UPDATE bucket SET x=1",
            "SELECT 1; DELETE FROM bucket",
            "SELECT CURL('https://example.invalid')",
            "SELECT `CURL`('https://example.invalid')",
            "EXPLAIN SELECT 1",
            "BEGIN TRANSACTION",
            "SELECT 'unfinished",
            "SELECT /* missing end",
        ] {
            assert!(select_statement(query).is_err(), "{query}");
        }
    }

    #[tokio::test]
    async fn authentication_and_authorization_errors_remain_distinct() {
        for (status, message) in
            [("401 Unauthorized", "Couchbase authentication failed"), ("403 Forbidden", "Couchbase access was denied")]
        {
            let (port, server) = fixture(vec![(status.into(), String::new(), "synthetic-secret".into())]).await;
            let error = CouchbaseConnection::connect(&source(port), Some("synthetic-secret"), "127.0.0.1", port)
                .await
                .err()
                .unwrap();
            assert_eq!(error.kind, ErrorKind::PermissionDenied);
            assert_eq!(error.message, message);
            server.await.unwrap();
        }
    }

    #[tokio::test]
    async fn redirects_and_server_errors_never_disclose_credentials() {
        let (port, server) =
            fixture(vec![("302 Found".into(), "Location: http://127.0.0.1:1/leak\r\n".into(), String::new())]).await;
        let error = CouchbaseConnection::connect(&source(port), Some("synthetic-secret"), "127.0.0.1", port)
            .await
            .err()
            .unwrap();
        assert_eq!(error.kind, ErrorKind::Protocol);
        assert!(!error.message.contains("synthetic-secret"));
        assert_eq!(server.await.unwrap().len(), 1);
        let (port, server) = fixture(vec![(
            "200 OK".into(),
            String::new(),
            r#"{"status":"errors","errors":[{"code":3000,"msg":"synthetic-secret echoed here"}]}"#.into(),
        )])
        .await;
        let error = CouchbaseConnection::connect(&source(port), Some("synthetic-secret"), "127.0.0.1", port)
            .await
            .err()
            .unwrap();
        assert!(error.message.contains("3000"));
        assert!(!error.message.contains("synthetic-secret"));
        server.await.unwrap();
    }

    #[tokio::test]
    async fn oversized_response_and_missing_document_fail_explicitly() {
        let oversized = "x".repeat(data::MAX_RESPONSE + 1);
        let (port, server) =
            fixture(vec![response(json!([1])), ("200 OK".into(), String::new(), oversized), response(json!([]))]).await;
        let db = connect(port).await;
        let error = db.namespaces(&CancellationToken::new()).await.unwrap_err();
        assert!(error.message.contains("8 MiB"));
        let path = vec!["sample".into(), "_default".into(), "_default".into()];
        let error =
            db.read_item(&path, &data::encode_id(b"missing"), None, 1, &CancellationToken::new()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::NotFound);
        server.await.unwrap();
    }

    #[tokio::test]
    async fn manager_browser_cancellation_reaches_owned_query_cleanup() {
        ide_ssh::secrets::testing::use_memory_store();
        for operation in ["namespaces", "browse", "read_item"] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
            let server = tokio::spawn(async move {
                let (mut first, _) = listener.accept().await.unwrap();
                read_request(&mut first).await;
                reply(&mut first, "200 OK", "", &ok(json!([1]))).await;
                let (mut pending, _) = listener.accept().await.unwrap();
                let query = read_request(&mut pending).await.1;
                ready_tx.send(()).unwrap();
                let (mut stop, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
                    .await
                    .expect("manager must let the adapter cancel its server query")
                    .unwrap();
                let cancellation = read_request(&mut stop).await.1;
                reply(&mut stop, "200 OK", "", &ok(json!([]))).await;
                assert_eq!(cancellation["$request"], query["client_context_id"]);
                assert_eq!(
                    cancellation["statement"],
                    "DELETE FROM system:active_requests WHERE clientContextID = $request"
                );
            });
            let db = connect(port).await;
            let tmp = tempfile::tempdir().unwrap();
            let manager = Arc::new(crate::DbManager::new(
                tmp.path().join("project"),
                tmp.path().join("passwords.json"),
                tmp.path().join("history.json"),
                Arc::new(ide_ssh::SshManager::new(tmp.path().join("ssh.json"))),
            ));
            let mut source = source(port);
            source.id = "fixture".into();
            source.name = "Synthetic Couchbase".into();
            manager.save_sources(vec![source]).await.unwrap();
            manager.hold_pool("fixture", crate::Pool::Couchbase(db));
            let cancel = CancellationToken::new();
            let token = cancel.clone();
            let task = tokio::spawn(async move {
                let path = vec!["sample".into(), "_default".into(), "_default".into()];
                match operation {
                    "namespaces" => manager.namespaces("fixture", &token).await.map(|_| ()),
                    "browse" => manager.browse("fixture", &path, None, 2, "", &token).await.map(|_| ()),
                    _ => {
                        manager.read_item("fixture", &path, &data::encode_id(b"key"), None, 2, &token).await.map(|_| ())
                    }
                }
            });
            tokio::time::timeout(Duration::from_secs(5), ready_rx).await.unwrap().unwrap();
            cancel.cancel();
            assert_eq!(
                tokio::time::timeout(Duration::from_secs(5), task).await.unwrap().unwrap().unwrap_err().kind,
                ErrorKind::Cancelled
            );
            server.await.unwrap();
        }
    }

    #[tokio::test]
    async fn cancellation_targets_only_its_generated_request_and_keeps_connection_reusable() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
        let server = tokio::spawn(async move {
            let (mut first, _) = listener.accept().await.unwrap();
            read_request(&mut first).await;
            reply(&mut first, "200 OK", "", &ok(json!([1]))).await;
            let (mut pending, _) = listener.accept().await.unwrap();
            let query = read_request(&mut pending).await.1;
            ready_tx.send(()).unwrap();
            let (mut stop, _) = listener.accept().await.unwrap();
            let cancellation = read_request(&mut stop).await.1;
            reply(&mut stop, "200 OK", "", &ok(json!([]))).await;
            let (mut next, _) = listener.accept().await.unwrap();
            read_request(&mut next).await;
            reply(&mut next, "200 OK", "", &ok(json!([1]))).await;
            (query, cancellation)
        });
        let db = connect(port).await;
        let cancel = CancellationToken::new();
        let task = {
            let db = db.clone();
            let cancel = cancel.clone();
            tokio::spawn(async move { db.execute_from("SELECT 1", 0, 1, &cancel).await })
        };
        tokio::time::timeout(Duration::from_secs(5), ready_rx).await.unwrap().unwrap();
        cancel.cancel();
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(5), task).await.unwrap().unwrap().unwrap_err().kind,
            ErrorKind::Cancelled
        );
        assert!(!db.is_closed());
        assert!(db.execute_from("SELECT 1", 0, 1, &CancellationToken::new()).await.is_ok());
        let (query, cancellation) = server.await.unwrap();
        assert_eq!(cancellation["$request"], query["client_context_id"]);
        assert_eq!(cancellation["statement"], "DELETE FROM system:active_requests WHERE clientContextID = $request");
        assert_eq!(cancellation["readonly"], false);
        db.close().await;
        assert!(db.is_closed());
        assert!(db.namespaces(&CancellationToken::new()).await.is_err());
    }

    #[tokio::test]
    async fn pre_cancelled_and_cross_bucket_requests_do_not_reach_the_server() {
        let (port, server) = fixture(vec![response(json!([1]))]).await;
        let mut source = source(port);
        source.database = "allowed".into();
        let db = CouchbaseConnection::connect(&source, None, "127.0.0.1", port).await.unwrap();
        let cancelled = CancellationToken::new();
        cancelled.cancel();
        assert_eq!(db.namespaces(&cancelled).await.unwrap_err().kind, ErrorKind::Cancelled);
        let path = vec!["other".into(), "_default".into(), "_default".into()];
        assert!(db.browse(&path, None, 1, "", &CancellationToken::new()).await.is_err());
        assert_eq!(server.await.unwrap().len(), 1);
    }

    #[tokio::test]
    #[ignore = "requires an explicitly configured, pre-seeded throwaway Couchbase Query Service on loopback"]
    async fn real_couchbase_namespaces_documents_pages_query_guards_and_reconnect() {
        let endpoint = std::env::var("OPENIDEA_TEST_COUCHBASE").expect("set OPENIDEA_TEST_COUCHBASE=127.0.0.1:port");
        let (host, port) = endpoint.rsplit_once(':').expect("host:port");
        assert_eq!(host, "127.0.0.1", "fixture must be local");
        let port = port.parse().unwrap();
        let path: Vec<String> = serde_json::from_str(
            &std::env::var("OPENIDEA_TEST_COUCHBASE_PATH").expect("set a JSON [bucket,scope,collection] fixture path"),
        )
        .unwrap();
        assert_eq!(path.len(), 3);
        let expected: usize = std::env::var("OPENIDEA_TEST_COUCHBASE_COUNT")
            .expect("set expected fixture document count")
            .parse()
            .unwrap();
        assert!(expected > 2 && expected <= 200);
        let password = std::env::var("OPENIDEA_TEST_COUCHBASE_PASSWORD").expect("set synthetic fixture password");
        let source = DataSource {
            driver: DbDriver::Couchbase,
            host: host.into(),
            port: Some(port),
            database: path[0].clone(),
            user: std::env::var("OPENIDEA_TEST_COUCHBASE_USER").expect("set synthetic fixture user"),
            ssl: DbSslMode::Disable,
            ..Default::default()
        };
        let db = CouchbaseConnection::connect(&source, Some(&password), host, port).await.unwrap();
        let cancel = CancellationToken::new();
        let namespaces = db.namespaces(&cancel).await.unwrap();
        assert!(namespaces.iter().any(|namespace| namespace.path == path));
        assert!(namespaces.iter().all(|namespace| namespace.path[0] == source.database));
        let first = db.browse(&path, None, 2, "", &cancel).await.unwrap();
        assert_eq!(first.items.len(), 2);
        let first_cursor = first.next_cursor.clone().unwrap();
        let mut cursor = Some(first_cursor.clone());
        let mut names = first.items.iter().map(|item| item.name.clone()).collect::<Vec<_>>();
        for _ in 0..100 {
            let page = db.browse(&path, cursor.as_deref(), 2, "", &cancel).await.unwrap();
            assert!(page.items.len() <= 2);
            assert!(!page.may_repeat);
            names.extend(page.items.into_iter().map(|item| item.name));
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert!(cursor.is_none());
        assert_eq!(names.len(), expected);
        assert!(names.windows(2).all(|pair| pair[0] < pair[1]));
        let detail = db.read_item(&path, &first.items[0].id, None, 2, &cancel).await.unwrap();
        assert_eq!(detail.name, names[0]);
        assert_eq!(detail.value.encoding, "json");
        assert!(!detail.value.truncated);
        assert!(serde_json::from_str::<Value>(&detail.value.text).unwrap().is_object());
        let filtered = db.browse(&path, None, 2, &names[0], &cancel).await.unwrap();
        assert!(filtered.items.iter().any(|item| item.name == names[0]));
        let namespace = db.namespace(&path).unwrap();
        let sql = format!("SELECT META(d).id AS id FROM {namespace} AS d ORDER BY META(d).id -- fixture query");
        let page = db.execute_from(&sql, 2, 2, &cancel).await.unwrap();
        assert_eq!(page.rows.len(), 2);
        assert_eq!(serde_json::from_str::<String>(page.rows[0][0].as_deref().unwrap()).unwrap(), names[2]);
        assert_eq!(page.has_more, expected > 4);
        let count = db.execute_from(&format!("SELECT RAW COUNT(*) FROM {namespace}"), 0, 1, &cancel).await.unwrap();
        assert_eq!(count.rows[0][0].as_deref(), Some(expected.to_string().as_str()));
        for sql in ["DELETE FROM sample", "SELECT CURL('https://example.invalid')", "SELECT 1; SELECT 2"] {
            assert_eq!(db.execute_from(sql, 0, 1, &cancel).await.unwrap_err().kind, ErrorKind::InvalidInput);
        }
        let cancelled = CancellationToken::new();
        cancelled.cancel();
        assert_eq!(db.browse(&path, None, 2, "", &cancelled).await.unwrap_err().kind, ErrorKind::Cancelled);
        assert_eq!(
            db.read_item(
                &path,
                &data::encode_id(format!("absent:{}", uuid::Uuid::new_v4()).as_bytes()),
                None,
                2,
                &cancel
            )
            .await
            .unwrap_err()
            .kind,
            ErrorKind::NotFound
        );
        db.close().await;
        assert!(db.is_closed());
        let reopened = CouchbaseConnection::connect(&source, Some(&password), host, port).await.unwrap();
        assert_eq!(
            reopened.browse(&path, Some(&first_cursor), 2, "", &cancel).await.unwrap_err().kind,
            ErrorKind::InvalidInput
        );
        assert_eq!(reopened.browse(&path, None, 2, "", &cancel).await.unwrap().items[0].name, names[0]);
        reopened.close().await;
    }
}
