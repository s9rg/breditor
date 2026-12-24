//! Opt-in operator metrics in the Prometheus text exposition format, version 0.0.4.
//!
//! [`RelayMetrics`] reads counters the relay already keeps (the per-address guard, the tenant
//! quotas, the supervised worker monitors, the WebSocket drain and each room log's published
//! size) and renders them as a fixed set of `breditor_relay_*` series. Every label value comes
//! from a closed set of names written in this file (plus the crate version), so no room name,
//! principal, tenant, address or document content can reach the output, and the output size is
//! fixed: rooms are aggregated (count, sum, maximum, minimum), never listed.
//!
//! Rendering takes the same short-lived locks the JSON administrator reports take (the address
//! guard, the quota state, the room map's read lock, the worker counters); it never takes a
//! room's own lock and adds nothing to the request path.
//!
//! The relay binary serves this only with `--metrics-listen ADDRESS`, on its own listener,
//! loopback unless `--metrics-public` is also given (`docs/PRIVATE_RELAY_DEPLOYMENT.md`).
use super::{
    AutomaticSnapshotCounters, ConnectionGuard, DocumentServer, EditWorkerStats, IsolatedEdits,
    RasterWorkerMonitor, RasterWorkerStats, WebSocketDrain, abuse::AddressMetrics,
    documents::QuotaMetrics, edit_isolation::EditIsolation,
};
use crate::{LogUsage, LogUsageHandle};
use axum::{
    Router,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use std::{fmt::Write as _, sync::Arc};

/// The `Content-Type` of the rendered exposition.
pub const METRICS_CONTENT_TYPE: &str = "text/plain; version=0.0.4; charset=utf-8";
const PREFIX: &str = "breditor_relay_";

/// The document server's aggregates, from [`DocumentServer::metrics`].
pub(super) struct DocumentMetrics {
    pub max_rooms: u64,
    /// One entry per served room, unnamed.
    pub logs: Vec<LogUsage>,
    pub address: AddressMetrics,
    pub quotas: Option<QuotaMetrics>,
    /// `isolation.decode`: `[admitted, refused, timed_out, failed]` per decode kind.
    pub decode: Option<[(&'static str, [u64; 4]); 2]>,
    pub raster: Option<RasterWorkerStats>,
    /// `isolation.edits`: the loaded rooms' mirror counters, summed.
    pub edits: Option<EditWorkerStats>,
    pub snapshots: AutomaticSnapshotCounters,
    /// `(in progress, slots)` of `limits.concurrentAssetTransfers`.
    pub raster_transfers: (u64, u64),
}

/// The sources of one relay process's metrics. Build it with [`Self::new`] and the `with_*`
/// methods for whatever the process serves, then render it with [`Self::render`] or serve
/// [`Self::router`] on a separate listener. Cloning shares the sources.
#[derive(Clone)]
pub struct RelayMetrics {
    started: u64,
    sockets: Option<WebSocketDrain>,
    guard: Option<ConnectionGuard>,
    room_log: Option<LogUsageHandle>,
    raster: Option<RasterWorkerMonitor>,
    edits: Option<Arc<EditIsolation>>,
    documents: Option<DocumentServer>,
}

impl RelayMetrics {
    /// Metrics with only the process series; `started` is the process start time in Unix
    /// seconds (`breditor_relay_process_start_time_seconds`).
    #[must_use]
    pub fn new(started: u64) -> Self {
        Self {
            started,
            sockets: None,
            guard: None,
            room_log: None,
            raster: None,
            edits: None,
            documents: None,
        }
    }
    /// Open and admitted WebSocket upgrades of the listener `drain` is attached to.
    #[must_use]
    pub fn with_sockets(mut self, drain: &WebSocketDrain) -> Self {
        self.sockets = Some(drain.clone());
        self
    }
    /// The single-room `serve` router's per-address guard (connections and refusals).
    #[must_use]
    pub fn with_connection_guard(mut self, guard: &ConnectionGuard) -> Self {
        self.guard = Some(guard.clone());
        self
    }
    /// The single served room's log size ([`crate::Room::log_usage`]).
    #[must_use]
    pub fn with_room_log(mut self, log: LogUsageHandle) -> Self {
        self.room_log = Some(log);
        self
    }
    /// The single-room router's supervised raster worker outcomes.
    #[must_use]
    pub fn with_raster(mut self, monitor: &RasterWorkerMonitor) -> Self {
        self.raster = Some(monitor.clone());
        self
    }
    /// The single served room's confined mirror outcomes (`serve --isolated-edits`).
    #[must_use]
    pub fn with_edits(mut self, edits: &IsolatedEdits) -> Self {
        self.edits = Some(edits.mirror());
        self
    }
    /// Everything the document server counts: rooms, logs, the per-address guard, tenant quota
    /// refusals, decode, raster and mirror workers, and automatic snapshots.
    #[must_use]
    pub fn with_documents(mut self, server: &DocumentServer) -> Self {
        self.documents = Some(server.clone());
        self
    }

    /// A router answering `GET /metrics` with [`Self::render`]; every other path is `404`.
    pub fn router(&self) -> Router {
        let metrics = self.clone();
        Router::new()
            .route(
                "/metrics",
                get(move || {
                    let metrics = metrics.clone();
                    async move { metrics.response() }
                }),
            )
            .fallback(|| async { StatusCode::NOT_FOUND })
    }

    fn response(&self) -> Response {
        let mut response = self.render().into_response();
        let headers = response.headers_mut();
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(METRICS_CONTENT_TYPE));
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        response
    }

    /// The current exposition. Its series set depends only on which sources were attached and
    /// which of their features are configured, never on room, tenant or client counts.
    #[must_use]
    pub fn render(&self) -> String {
        let mut out = Exposition::default();
        out.gauge(
            "build_info",
            "Relay build; the value is always 1.",
            &[(&[("version", env!("CARGO_PKG_VERSION"))], 1)],
        );
        out.gauge(
            "process_start_time_seconds",
            "Start time of the relay process in Unix seconds.",
            &[(&[], self.started)],
        );
        let documents = self.documents.as_ref().map(DocumentServer::metrics);
        let logs: Vec<LogUsage> = match (&documents, &self.room_log) {
            (Some(documents), _) => documents.logs.clone(),
            (None, Some(log)) => vec![log.read()],
            (None, None) => Vec::new(),
        };
        if documents.is_some() || self.room_log.is_some() {
            let max = documents.as_ref().map_or(1, |d| d.max_rooms);
            rooms(&mut out, &logs, max);
        }
        if let Some((open, admitted)) = self.sockets.as_ref().and_then(WebSocketDrain::counts) {
            out.gauge(
                "websockets_open",
                "Upgraded WebSocket connections now open.",
                &[(&[], open)],
            );
            out.counter(
                "websockets_admitted_total",
                "WebSocket upgrades admitted since the relay started.",
                &[(&[], admitted)],
            );
        }
        let address = documents
            .as_ref()
            .map(|d| d.address)
            .or(self.guard.as_ref().map(ConnectionGuard::metrics));
        if let Some(address) = address {
            address_series(&mut out, &address);
        }
        if let Some(quotas) = documents.as_ref().and_then(|d| d.quotas) {
            quota_series(&mut out, &quotas);
        }
        let edits =
            documents.as_ref().and_then(|d| d.edits).or(self.edits.as_ref().map(|e| e.stats()));
        let raster = documents
            .as_ref()
            .and_then(|d| d.raster)
            .or(self.raster.as_ref().map(RasterWorkerMonitor::snapshot));
        worker_series(&mut out, edits, documents.as_ref().and_then(|d| d.decode), raster);
        if let Some(documents) = &documents {
            document_series(&mut out, documents);
        }
        out.0
    }
}

fn worker_series(
    out: &mut Exposition,
    edits: Option<EditWorkerStats>,
    decode: Option<[(&'static str, [u64; 4]); 2]>,
    raster: Option<RasterWorkerStats>,
) {
    if let Some(edits) = edits {
        out.counter(
            "edit_mirror_outcomes_total",
            "Confined room mirror outcomes (summed over loaded rooms).",
            &[
                (&[("outcome", "rehearsed")], edits.rehearsed),
                (&[("outcome", "seeded")], edits.seeded),
                (&[("outcome", "timed_out")], edits.timed_out),
                (&[("outcome", "failed")], edits.failed),
            ],
        );
    }
    if let Some(decode) = decode {
        let mut samples: Vec<(Labels<'_>, u64)> = Vec::with_capacity(8);
        for (kind, [admitted, refused, timed_out, failed]) in &decode {
            for (outcome, value) in [
                ("admitted", admitted),
                ("refused", refused),
                ("timed_out", timed_out),
                ("failed", failed),
            ] {
                samples.push((vec![("kind", *kind), ("outcome", outcome)], *value));
            }
        }
        out.family_owned(
            "decode_worker_outcomes_total",
            "counter",
            "Supervised create and inject decode worker outcomes.",
            &samples,
        );
    }
    if let Some(raster) = raster {
        out.counter(
            "raster_worker_outcomes_total",
            "Supervised raster admission check outcomes.",
            &[
                (&[("outcome", "admitted")], raster.admitted),
                (&[("outcome", "rejected")], raster.rejected),
                (&[("outcome", "timed_out")], raster.timed_out),
                (&[("outcome", "failed")], raster.failed),
            ],
        );
    }
}

fn document_series(out: &mut Exposition, documents: &DocumentMetrics) {
    let (busy, slots) = documents.raster_transfers;
    out.gauge(
        "raster_transfers_in_progress",
        "Raster uploads and downloads holding a transfer slot.",
        &[(&[], busy)],
    );
    out.gauge(
        "raster_transfer_slots",
        "Configured concurrent raster transfer slots.",
        &[(&[], slots)],
    );
    let s = documents.snapshots;
    out.counter(
        "automatic_snapshots_total",
        "Automatic version snapshot outcomes.",
        &[
            (&[("outcome", "published")], s.published),
            (&[("outcome", "identical")], s.identical),
            (&[("outcome", "refused")], s.refused),
        ],
    );
}

fn rooms(out: &mut Exposition, logs: &[LogUsage], max: u64) {
    let count = u64::try_from(logs.len()).unwrap_or(u64::MAX);
    out.gauge("rooms_loaded", "Rooms currently served.", &[(&[], count)]);
    out.gauge("rooms_max", "Rooms this relay may serve.", &[(&[], max)]);
    let total = logs.iter().fold(0_u64, |sum, log| sum.saturating_add(log.retained_bytes));
    out.gauge(
        "room_log_retained_bytes",
        "On-disk bytes of every served room log and its retained generations.",
        &[(&[], total)],
    );
    if logs.is_empty() {
        return;
    }
    let largest = logs.iter().map(|log| log.retained_bytes).max().unwrap_or(0);
    out.gauge(
        "room_log_retained_bytes_max",
        "Retained log bytes of the largest served room.",
        &[(&[], largest)],
    );
    let retained = logs.iter().map(|log| log.records_retained).max().unwrap_or(0);
    out.gauge(
        "room_log_records_retained_max",
        "Records held against the record bound by the served room holding the most.",
        &[(&[], retained)],
    );
    let lowest = logs.iter().map(|log| log.records_remaining).min().unwrap_or(0);
    out.gauge(
        "room_log_records_remaining_min",
        "Records left before the record bound, for the served room closest to it.",
        &[(&[], lowest)],
    );
    let used = logs
        .iter()
        .map(|log| {
            let bound = log.records_retained.saturating_add(log.records_remaining);
            if bound == 0 { 1.0 } else { ratio(log.records_retained, bound) }
        })
        .fold(0.0_f64, f64::max);
    out.ratio(
        "room_log_record_budget_used_ratio_max",
        "Largest fraction of a served room's record bound in use (0 to 1).",
        used,
    );
}

/// `part / whole` for counts far below 2^53 (log records), exact enough for a ratio.
#[allow(clippy::cast_precision_loss)]
fn ratio(part: u64, whole: u64) -> f64 {
    part as f64 / whole as f64
}

fn address_series(out: &mut Exposition, address: &AddressMetrics) {
    out.gauge(
        "connections_open",
        "Open client connections, including TLS handshakes in progress.",
        &[(&[], address.connections)],
    );
    out.gauge(
        "tls_handshakes_in_progress",
        "TLS handshakes in progress.",
        &[(&[], address.tls_handshakes)],
    );
    out.gauge(
        "blocked_addresses",
        "Address groups whose failed-authentication budget is spent.",
        &[(&[], address.blocked_addresses)],
    );
    let samples: Vec<(Labels<'_>, u64)> = address
        .refusals
        .iter()
        .map(|(reason, value)| (vec![("reason", *reason)], *value))
        .collect();
    out.family_owned(
        "address_refusals_total",
        "counter",
        "Per-address and per-socket refusals and closes by reason.",
        &samples,
    );
}

fn quota_series(out: &mut Exposition, quotas: &QuotaMetrics) {
    let samples: Vec<(Labels<'_>, u64)> =
        quotas.refusals.iter().map(|(quota, value)| (vec![("quota", *quota)], *value)).collect();
    out.family_owned(
        "quota_refusals_total",
        "counter",
        "Tenant quota refusals by quota.",
        &samples,
    );
    out.counter(
        "worker_failures_charged_total",
        "Supervised worker crashes and timeouts charged to a tenant.",
        &[(&[], quotas.failed_workers)],
    );
    out.gauge(
        "tenant_stored_bytes",
        "Room logs and raster stores charged to tenants.",
        &[(&[], quotas.stored_bytes)],
    );
    out.gauge(
        "tenant_connections",
        "Room sockets held against tenant connection quotas.",
        &[(&[], quotas.tenant_connections)],
    );
    out.gauge("tenants_tracked", "Tenant quota records held.", &[(&[], quotas.tracked_tenants)]);
}

type Labels<'a> = Vec<(&'a str, &'a str)>;

/// The text exposition being written.
#[derive(Default)]
struct Exposition(String);

impl Exposition {
    fn gauge(&mut self, name: &str, help: &str, samples: &[(&[(&str, &str)], u64)]) {
        self.family(name, "gauge", help, samples);
    }
    fn counter(&mut self, name: &str, help: &str, samples: &[(&[(&str, &str)], u64)]) {
        self.family(name, "counter", help, samples);
    }
    fn family(&mut self, name: &str, kind: &str, help: &str, samples: &[(&[(&str, &str)], u64)]) {
        self.header(name, kind, help);
        for (labels, value) in samples {
            self.sample(name, labels, *value);
        }
    }
    fn family_owned(&mut self, name: &str, kind: &str, help: &str, samples: &[(Labels<'_>, u64)]) {
        self.header(name, kind, help);
        for (labels, value) in samples {
            self.sample(name, labels, *value);
        }
    }
    fn header(&mut self, name: &str, kind: &str, help: &str) {
        let help = help.replace('\\', "\\\\").replace('\n', "\\n");
        let _ = writeln!(self.0, "# HELP {PREFIX}{name} {help}");
        let _ = writeln!(self.0, "# TYPE {PREFIX}{name} {kind}");
    }
    /// A gauge family with one unlabelled floating-point sample.
    fn ratio(&mut self, name: &str, help: &str, value: f64) {
        self.header(name, "gauge", help);
        let _ = writeln!(self.0, "{PREFIX}{name} {value}");
    }
    fn sample(&mut self, name: &str, labels: &[(&str, &str)], value: u64) {
        let _ = write!(self.0, "{PREFIX}{name}");
        if !labels.is_empty() {
            self.0.push('{');
            for (index, (key, label)) in labels.iter().enumerate() {
                if index > 0 {
                    self.0.push(',');
                }
                let label = label.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n");
                let _ = write!(self.0, "{key}=\"{label}\"");
            }
            self.0.push('}');
        }
        let _ = writeln!(self.0, " {value}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn label_values_and_help_are_escaped() {
        let mut out = Exposition::default();
        out.gauge("x", "a \\ b\nc", &[(&[("k", "q\"\\\n")], 3)]);
        assert_eq!(
            out.0,
            "# HELP breditor_relay_x a \\\\ b\\nc\n# TYPE breditor_relay_x gauge\n\
             breditor_relay_x{k=\"q\\\"\\\\\\n\"} 3\n"
        );
    }

    #[test]
    fn a_process_without_sources_renders_only_the_process_series() {
        let text = RelayMetrics::new(1_700_000_000).render();
        assert!(text.contains("breditor_relay_process_start_time_seconds 1700000000\n"), "{text}");
        assert!(text.contains(&format!(
            "breditor_relay_build_info{{version=\"{}\"}} 1\n",
            env!("CARGO_PKG_VERSION")
        )));
        assert!(!text.contains("rooms_loaded"), "{text}");
    }
}
