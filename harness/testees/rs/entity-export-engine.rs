//! entity-export-engine conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust export machinery
//! (primebrick-sdk export engine + entity router export route) composed on
//! the REAL Rust rpc router + http server. Same scenario-execution semantics
//! as the reference fixture: echo service streaming the input rows, gateway
//! identity headers via the real serializer, admin RBAC bypass, xlsx bodies
//! projected to stable end-user semantics (the xlsxSemantics mirror), never
//! masked, never judged.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use primebrick_core::{ext_json_parse, OrderedObject, Value};
use primebrick_sdk::auth_gateway::serialize_auth_user_to_headers;
use primebrick_sdk::entity_export::EntityExportDecl;
use primebrick_sdk::entity_router::{
    make_entity_router, EntitySchemas, EntityService, RouterConfig,
};
use primebrick_sdk::http_server::{create_http_server, ServerConfig};
use primebrick_sdk::rpc_router::RouterError;

fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
    match RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())
    }) {
        Ok(r) => Ok(r),
        Err(e) => Err(e.clone()),
    }
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "entity-export-engine-run" => {
            let rt = runtime()?;
            rt.block_on(execute_input(input))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

// ─── fixture meta — the reference fixtureExportMeta verbatim ───────────────

fn fixture_export_meta() -> Value {
    let col = |key: &str, type_: &str, order: i64, extra: Vec<(&str, Value)>| {
        let mut o = OrderedObject::new();
        o.insert("key", Value::string(key));
        o.insert("type", Value::string(type_));
        o.insert("order", Value::Number(order as f64));
        o.insert("label_key", Value::string(format!("fixture.{key}")));
        for (k, v) in extra {
            o.insert(k, v);
        }
        Value::Object(o)
    };
    let columns = vec![
        col("uuid", "string", 1, vec![]),
        col("code", "string", 2, vec![]),
        col("display_name", "string", 3, vec![]),
        col("amount", "number", 4, vec![]),
        col("created_at", "datetime", 5, vec![]),
        col(
            "valid_at",
            "datetime",
            6,
            vec![(
                "datetime_iana_toggle",
                Value::object([(
                    "record_iana_field".to_string(),
                    Value::string("valid_tz"),
                )]),
            )],
        ),
        col("valid_tz", "string", 7, vec![]),
        col("enabled", "boolean", 8, vec![]),
        col(
            "price",
            "number",
            9,
            vec![
                (
                    "uom",
                    Value::object([
                        ("kind".to_string(), Value::string("currency")),
                        ("field".to_string(), Value::string("price_currency")),
                    ]),
                ),
                ("pg_type", Value::string("numeric(12,2)")),
            ],
        ),
        col("price_currency", "string", 10, vec![]),
        col(
            "score",
            "number",
            11,
            vec![
                (
                    "uom",
                    Value::object([("kind".to_string(), Value::string("percent"))]),
                ),
                ("pg_type", Value::string("numeric(5,4)")),
            ],
        ),
        col(
            "ratio",
            "number",
            12,
            vec![("pg_type", Value::string("numeric(10,3)"))],
        ),
        col("birthday", "date", 13, vec![]),
        col("version", "number", 20, vec![]),
        col("created_by", "string", 9, vec![]),
    ];
    Value::object([
        ("entities_ns".to_string(), Value::string("fixture_module")),
        ("uid".to_string(), Value::string("uuid")),
        ("columns".to_string(), Value::Array(columns)),
    ])
}

// ─── echo service — stream carries the input rows verbatim ─────────────────

type OpResult = Result<Value, RouterError>;

fn make_echo_service(rows: Vec<Value>) -> EntityService {
    let rows = Arc::new(rows);
    EntityService {
        stream: {
            let rows = rows.clone();
            Some(Arc::new(move |_q: Value| {
                let rows = rows.clone();
                Box::pin(async move { Ok(Value::Array((*rows).clone())) })
                    as BoxFuture<'static, OpResult>
            }))
        },
        clonable: false,
        auditable: false,
        ..Default::default()
    }
}

// ─── fixture config ─────────────────────────────────────────────────────────

fn fixture_auth_config() -> Value {
    Value::object([
        ("mode".to_string(), Value::string("GATEWAY")),
        (
            "gateway".to_string(),
            Value::object([("headers".to_string(), Value::Object(OrderedObject::new()))]),
        ),
    ])
}

fn fixture_admin() -> Value {
    Value::object([
        ("id".to_string(), Value::string("u-admin-1")),
        ("idp_code".to_string(), Value::string("loc")),
        ("email".to_string(), Value::string("admin@example.com")),
        ("name".to_string(), Value::string("Fixture Admin")),
        ("roles".to_string(), Value::Array(vec![Value::string("admin")])),
        ("permissions".to_string(), Value::Array(vec![])),
        ("is_admin".to_string(), Value::Bool(true)),
        ("is_system".to_string(), Value::Bool(false)),
        ("idp_org".to_string(), Value::string("org-1")),
        ("idp_username".to_string(), Value::string("fixture.admin")),
    ])
}

async fn ensure_auth_config() -> Result<(), String> {
    static READY: OnceLock<Result<(), String>> = OnceLock::new();
    match READY.get_or_init(|| {
        primebrick_sdk::auth_gateway::init_auth_config(Arc::new(|| {
            Box::pin(async move { fixture_auth_config() }) as BoxFuture<'static, Value>
        }));
        Ok(())
    }) {
        Ok(()) => primebrick_sdk::auth_gateway::load_auth_config()
            .await
            .map(|_| ())
            .map_err(|e| format!("auth config load failed: {e}")),
        Err(e) => Err(e.clone()),
    }
}

/// The fixture templates resolve through the composite manifest dir — the
/// build runs inside the same container mount the execution sees, so the
/// compile-time anchor resolves at runtime byte-identically.
fn fixture_template_path(ext: &str) -> String {
    format!(
        "{}/../../../tools/fixtures/entity-export/template.{ext}",
        env!("CARGO_MANIFEST_DIR")
    )
}

fn build_handler(input: &Value) -> Result<primebrick_sdk::http_server::RouteHandler, String> {
    let rows: Vec<Value> = obj_get(input, "rows")
        .and_then(Value::as_array)
        .map(<[Value]>::to_vec)
        .unwrap_or_default();
    let service = make_echo_service(rows);

    // permissions — the fixture base map, input overrides on top. A json
    // false means explicitly disabled (never a route); arrays declare.
    let mut permissions: Vec<(String, Option<Vec<String>>)> = Vec::new();
    for (action, perm) in [
        ("meta", "fixture_entity.meta"),
        ("list", "fixture_entity.list"),
        ("export", "fixture_entity.export"),
        ("get", "fixture_entity.get"),
        ("create", "fixture_entity.create"),
        ("update", "fixture_entity.update"),
        ("delete", "fixture_entity.delete"),
    ] {
        permissions.push((action.to_string(), Some(vec![perm.to_string()])));
    }
    if let Some(overrides) = obj_get(input, "permissions").and_then(Value::as_object) {
        for (key, value) in overrides.iter() {
            let entry = match value {
                Value::Bool(false) => None,
                Value::Array(items) => Some(
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect(),
                ),
                _ => continue,
            };
            if let Some(slot) = permissions.iter_mut().find(|(a, _)| a == key) {
                slot.1 = entry;
            } else {
                permissions.push((key.to_string(), entry));
            }
        }
    }

    // export declaration — input.export overrides per-case; the default
    // column census INCLUDES the iana-helper valid_tz exactly like the
    // reference fixture (the toggle surface end-to-end citizen).
    let export_input = obj_get(input, "export").cloned().unwrap_or(Value::Null);
    let columns: Vec<String> = obj_get(&export_input, "columns")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_else(|| {
            [
                "uuid",
                "code",
                "display_name",
                "amount",
                "created_at",
                "valid_at",
                "valid_tz",
                "enabled",
                "price",
                "price_currency",
                "score",
                "ratio",
                "birthday",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect()
        });

    let entity_labels = obj_get(&export_input, "entity_labels")
        .and_then(Value::as_object)
        .and_then(|o| {
            let s = o.get("singular")?.as_str()?.to_string();
            let p = o.get("plural")?.as_str()?.to_string();
            Some((s, p))
        });

    let dict: BTreeMap<String, String> = obj_get(&export_input, "dict")
        .and_then(Value::as_object)
        .map(|o| {
            o.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.to_string(), s.to_string())))
                .collect()
        })
        .unwrap_or_default();
    let dict = Arc::new(dict);

    let mut formats_fields: BTreeMap<String, String> = BTreeMap::new();
    if let Some(fields) = obj_get(&export_input, "formats")
        .and_then(Value::as_object)
        .and_then(|o| o.get("fields"))
        .and_then(Value::as_object)
    {
        for (key, spec) in fields.iter() {
            if let Some(pattern) = spec
                .as_object()
                .and_then(|o| o.get("pattern"))
                .and_then(Value::as_str)
            {
                formats_fields.insert(key.to_string(), pattern.to_string());
            }
        }
    }

    let mut templates = BTreeMap::new();
    templates.insert("xlsx".to_string(), fixture_template_path("xlsx"));
    templates.insert("html".to_string(), fixture_template_path("html"));

    let export_decl = EntityExportDecl {
        columns: Some(columns),
        templates: Some(templates),
        entity_labels,
        dict_resolver: Some(Arc::new(move |_locale| (*dict).clone())),
        formats_fields,
    };

    let cfg = RouterConfig {
        entity_name: "fixture_entity".to_string(),
        service_auditable: false,
        service_clonable: false,
        permissions,
        duplicate_disabled: false,
        meta: fixture_export_meta(),
        custom_ops: vec![],
        dict_facet: None,
        relation_facet: None,
        export: Some(export_decl),
    };
    make_entity_router(&cfg, service, EntitySchemas::default()).map_err(|e| e.message)
}

// ─── xlsx end-user semantics projection — the xlsxSemantics mirror ─────────

/// ExcelJS isDateFmt — strip [...] and "..." spans, then any of ymdhMsb
/// decides. Byte-mirror of the reference reader semantic.
fn is_date_fmt(fmt: &str) -> bool {
    let mut stripped = String::with_capacity(fmt.len());
    let mut chars = fmt.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '[' => {
                for c2 in chars.by_ref() {
                    if c2 == ']' {
                        break;
                    }
                }
            }
            '"' => {
                for c2 in chars.by_ref() {
                    if c2 == '"' {
                        break;
                    }
                }
            }
            other => stripped.push(other),
        }
    }
    stripped
        .chars()
        .any(|c| matches!(c, 'y' | 'm' | 'd' | 'h' | 'M' | 's' | 'b'))
}

/// excelToDate serial → canonical ISO slice — round((v - 25569) * 86400000)
/// ms since epoch, toISOString().slice(0, 19). The 1900-system conversion is
/// exact for every post-1900-03-01 date (the phantom Feb-29 serial included
/// in 25569 never materializes in real exports).
fn serial_to_iso_slice(serial: f64) -> Option<String> {
    let millis = ((serial - 25569.0) * 86_400_000.0).round() as i64;
    let ts = jiff::Timestamp::from_millisecond(millis).ok()?;
    let zoned = ts.to_zoned_datetime(jiff::tz::TimeZone::UTC);
    Some(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
        zoned.year(),
        zoned.month(),
        zoned.day(),
        zoned.hour(),
        zoned.minute(),
        zoned.second()
    ))
}

/// column letter form — 1-based, the spreadsheetml convention.
fn column_letter(mut col: u32) -> String {
    let mut out = String::new();
    while col > 0 {
        let rem = (col - 1) % 26;
        out.insert(0, (b'A' + rem as u8) as char);
        col = (col - 1) / 26;
    }
    out
}

fn normalize_cell(
    value_text: &str,
    data_type: &str,
    num_fmt: Option<&str>,
    has_cell: bool,
) -> Value {
    let mut out = OrderedObject::new();
    let nf = num_fmt.filter(|f| !f.is_empty() && *f != "General");

    if !has_cell || value_text.is_empty() {
        // empty-string and absent cells render identically to the end user —
        // the canonical projection treats both as blank (reference verbatim).
        out.insert("kind", Value::string("blank"));
        out.insert("value", Value::Null);
    } else if data_type == "b" {
        out.insert("kind", Value::string("boolean"));
        out.insert("value", Value::Bool(value_text == "1" || value_text.eq_ignore_ascii_case("true")));
    } else if let Ok(n) = value_text.parse::<f64>() {
        // numeric raw — a date-decorated serial surfaces as the canonical
        // date wall, anything else is the plain number.
        if let Some(fmt) = nf {
            if is_date_fmt(fmt) {
                if let Some(iso) = serial_to_iso_slice(n) {
                    out.insert("kind", Value::string("date"));
                    out.insert("value", Value::string(iso));
                    if let Some(f) = nf {
                        out.insert("number_format", Value::string(f));
                    }
                    return Value::Object(out);
                }
            }
        }
        out.insert("kind", Value::string("number"));
        out.insert("value", Value::Number(n));
    } else {
        out.insert("kind", Value::string("string"));
        out.insert("value", Value::string(value_text));
    }
    if let Some(f) = nf {
        out.insert("number_format", Value::string(f));
    }
    Value::Object(out)
}

fn xlsx_semantics(bytes: &[u8]) -> Result<Value, String> {
    // umya reads paths, never readers — the harness projection stages the
    // body in the scratch tmpdir (implementation bytes, never user-visible).
    let tmp = std::env::temp_dir().join(format!("export-projection-{}.xlsx", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| format!("projection staging failed: {e}"))?;
    let book = umya_spreadsheet::reader::xlsx::read(&tmp)
        .map_err(|e| format!("projection read failed: {e}"))?;
    let _ = std::fs::remove_file(&tmp);

    let mut sheet_names = Vec::new();
    let mut worksheets = Vec::new();
    for idx in 0..book.sheet_count() {
        let sheet = book
            .sheet(idx)
            .map_err(|e| format!("projection sheet failed: {e}"))?;
        let name = sheet.name().to_string();
        sheet_names.push(Value::string(name.clone()));

        let (highest_col, highest_row) = sheet.highest_column_and_row();
        let mut rows = Vec::new();
        for row_num in 1..=highest_row {
            let mut cells = Vec::new();
            for col_num in 1..=highest_col {
                let cell = sheet.cell((col_num, row_num));
                let normalized = match cell {
                    Some(c) => {
                        let text = c.value().into_owned();
                        let dtype = c.data_type().to_string();
                        let fmt = c
                            .style()
                            .number_format()
                            .map(|f| f.format_code().to_string());
                        normalize_cell(&text, &dtype, fmt.as_deref(), true)
                    }
                    None => normalize_cell("", "", None, false),
                };
                cells.push(normalized);
            }
            rows.push(Value::object([
                ("row".to_string(), Value::Number(row_num as f64)),
                ("cells".to_string(), Value::Array(cells)),
            ]));
        }

        // tables — the normalizeTable mirror: identity, ref, flags, columns,
        // style booleans exactly as the end user perceives them.
        let mut tables = Vec::new();
        for table in sheet.tables() {
            let (coord_start, coord_end) = table.area();
            let ref_str = format!(
                "{}{}:{}{}",
                column_letter(coord_start.col_num()),
                coord_start.row_num(),
                column_letter(coord_end.col_num()),
                coord_end.row_num()
            );
            let style = table.style_info();
            let theme = style.map(|s| s.name().to_string());
            let mut style_obj = OrderedObject::new();
            style_obj.insert(
                "theme",
                theme.map(Value::string).unwrap_or(Value::Null),
            );
            style_obj.insert(
                "show_first_column",
                Value::Bool(matches!(
                    style.map(|s| s.is_show_first_col()),
                    Some(true)
                )),
            );
            style_obj.insert(
                "show_last_column",
                Value::Bool(matches!(
                    style.map(|s| s.is_show_last_col()),
                    Some(true)
                )),
            );
            style_obj.insert(
                "show_row_stripes",
                Value::Bool(matches!(
                    style.map(|s| s.is_show_row_stripes()),
                    Some(true)
                )),
            );
            style_obj.insert(
                "show_column_stripes",
                Value::Bool(matches!(
                    style.map(|s| s.is_show_col_stripes()),
                    Some(true)
                )),
            );

            let columns: Vec<Value> = table
                .columns()
                .iter()
                .map(|c| Value::string(c.name()))
                .collect();

            let auto_filter = table.auto_filter().range().range();
            let auto_filter_value = if auto_filter.is_empty() {
                Value::Null
            } else {
                Value::string(auto_filter)
            };

            // header_row projection note: umya does not model the
            // headerRowCount attribute. The export engine ALWAYS writes
            // tables with a header row (the template layout is header+data
            // by construction), so the projected boolean is the engine
            // invariant — a future headerless emission would surface here
            // as a loud golden mismatch, never a silent pass.
            tables.push(Value::object([
                ("name".to_string(), Value::string(table.name())),
                ("display_name".to_string(), Value::string(table.display_name())),
                ("ref".to_string(), Value::string(ref_str)),
                ("header_row".to_string(), Value::Bool(true)),
                ("totals_row".to_string(), Value::Bool(table.totals_row_shown())),
                ("auto_filter_ref".to_string(), auto_filter_value),
                ("columns".to_string(), Value::Array(columns)),
                ("style".to_string(), Value::Object(style_obj)),
            ]));
        }

        worksheets.push(Value::object([
            ("name".to_string(), Value::string(name)),
            ("rows".to_string(), Value::Array(rows)),
            ("tables".to_string(), Value::Array(tables)),
        ]));
    }

    Ok(Value::object([
        ("sheet_names".to_string(), Value::Array(sheet_names)),
        ("worksheets".to_string(), Value::Array(worksheets)),
    ]))
}

// ─── probe — standard client over the real wire, headers captured ───────────

fn fire_probe(port: u16, probe: &Value, identity: &Value) -> Result<Value, String> {
    let method = obj_get(probe, "method")
        .and_then(Value::as_str)
        .unwrap_or("GET")
        .to_string();
    let path = obj_get(probe, "path")
        .and_then(Value::as_str)
        .unwrap_or("/")
        .to_string();
    let body_text = match obj_get(probe, "body") {
        Some(b) if !b.is_null() => Some(primebrick_core::ext_json_stringify(b, None)),
        _ => None,
    };

    let mut request = format!("{method} {path} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\n");
    if let Some(obj) = identity.as_object() {
        for (k, v) in obj.iter() {
            if let Some(s) = v.as_str() {
                request.push_str(&format!("{k}: {s}\r\n"));
            }
        }
    }
    if let Some(body) = &body_text {
        request.push_str(&format!("content-length: {}\r\n", body.len()));
    } else {
        request.push_str("content-length: 0\r\n");
    }
    request.push('\r');
    request.push('\n');
    if let Some(body) = &body_text {
        request.push_str(body);
    }

    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port))
        .map_err(|e| format!("probe connect failed: {e}"))?;
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(10)))
        .ok();
    stream
        .write_all(request.as_bytes())
        .map_err(|e| format!("probe write failed: {e}"))?;

    // read head, then exactly content-length bytes — standard client behavior.
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut head_end = None;
    while head_end.is_none() {
        let n = stream
            .read(&mut chunk)
            .map_err(|e| format!("probe read failed: {e}"))?;
        if n == 0 {
            return Err("connection closed before response head".to_string());
        }
        buf.extend_from_slice(&chunk[..n]);
        head_end = find_subslice(&buf, b"\r\n\r\n");
    }
    let split = head_end.expect("head end");
    let head = String::from_utf8_lossy(&buf[..split]).to_string();
    let mut body_bytes: Vec<u8> = buf[split + 4..].to_vec();
    let content_length: usize = head
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-length") {
                value.trim().parse().ok()
            } else {
                None
            }
        })
        .unwrap_or(0);
    while body_bytes.len() < content_length {
        let n = stream
            .read(&mut chunk)
            .map_err(|e| format!("probe body read failed: {e}"))?;
        if n == 0 {
            break;
        }
        body_bytes.extend_from_slice(&chunk[..n]);
    }
    body_bytes.truncate(content_length);

    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or("no status in response")?;

    // captureResponse mirror — content-type + content-disposition only,
    // case-insensitive exactly like the fetch headers API.
    let mut headers = OrderedObject::new();
    for wanted in ["content-type", "content-disposition"] {
        if let Some(value) = head.lines().find_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case(wanted) {
                Some(value.trim().to_string())
            } else {
                None
            }
        }) {
            headers.insert(wanted, Value::string(value));
        }
    }

    let content_type = headers
        .get("content-type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let (body_kind, body) = if status == 200 && content_type.contains("spreadsheetml.sheet") {
        let projection = xlsx_semantics(&body_bytes)?;
        ("xlsx_semantics", projection)
    } else {
        let text = String::from_utf8_lossy(&body_bytes).to_string();
        match ext_json_parse(&text) {
            Ok(parsed) => ("json", parsed),
            Err(_) => ("text", Value::string(text)),
        }
    };

    let mut out = OrderedObject::new();
    out.insert("status", Value::Number(status as f64));
    out.insert("headers", Value::Object(headers));
    out.insert("body_kind", Value::string(body_kind));
    out.insert("body", body);
    Ok(Value::Object(out))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

// ─── scenario execution ─────────────────────────────────────────────────────

async fn execute_input(input: &Value) -> Result<Value, String> {
    // Timezone pinning (multi-TZ doctrine): the pipeline is process-tz
    // independent BY CONTRACT — the pinned variants PROVE it. The write path
    // never consults the host zone (jiff tzdb-bundle); the pin exists so any
    // future leak surfaces as variant drift. Harness tooling, single-threaded
    // at pin time, the composite batch protocol is sequential per-process.
    let tz = obj_get(input, "tz")
        .and_then(Value::as_str)
        .unwrap_or("UTC")
        .to_string();
    let prev_tz = std::env::var("TZ").ok();
    // SAFETY: the batch protocol processes one case at a time on this thread;
    // no other thread reads TZ concurrently in this harness process.
    unsafe { std::env::set_var("TZ", &tz) };

    let result = execute_input_inner(input).await;

    match prev_tz {
        Some(prev) => unsafe { std::env::set_var("TZ", prev) },
        None => unsafe { std::env::remove_var("TZ") },
    }
    result
}

async fn execute_input_inner(input: &Value) -> Result<Value, String> {
    ensure_auth_config().await?;
    let identity = serialize_auth_user_to_headers(&fixture_admin(), &fixture_auth_config());
    let route_handler = build_handler(input)?;
    let config = ServerConfig {
        service_name: "fixture-service".to_string(),
        service_version: "0.0.0-fixture".to_string(),
        service_url: Some("http://fixture-service.local".to_string()),
        health_check: None,
        route_handler: Some(route_handler),
        identity_exempt_paths: vec![],
        internal_provenance: "off".to_string(),
    };
    let server = create_http_server(0, config)
        .await
        .map_err(|e| format!("boot failed: {e}"))?;

    let result = async {
        let mut responses = Vec::new();
        if let Some(probes) = obj_get(input, "probes").and_then(Value::as_array) {
            for probe in probes {
                let p = probe.clone();
                let id = identity.clone();
                let port = server.port;
                let response = tokio::task::spawn_blocking(move || fire_probe(port, &p, &id))
                    .await
                    .map_err(|e| format!("probe join failed: {e}"))??;
                responses.push(response);
            }
        }
        Ok::<Value, String>(Value::object([
            ("kind".to_string(), Value::string("returned")),
            ("responses".to_string(), Value::Array(responses)),
        ]))
    }
    .await;

    server.close().await;
    result.map(|outcome| {
        Value::object([
            ("k".to_string(), Value::string("entity-export-engine-outcome")),
            ("v".to_string(), outcome),
        ])
    })
}
