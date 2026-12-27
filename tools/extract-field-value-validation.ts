/**
 * extract-field-value-validation — behavioral golden extraction for the
 * entity field-value validation surface (checkEntityFields + the composed
 * checkFieldValue/jsonSchemaCheck machinery of primebrick-v3-core). Runs the
 * REAL reference implementation over the authored case catalog, writes
 * golden/field-value-validation/vectors.json.
 * Golden files are extraction OUTPUT — never hand-edited.
 *
 * Contract shape (language-neutral):
 *   input:  { meta: <plain-json EntityMeta subset {columns, uid?}>,
 *             entity: <tagged descriptor of the wire object>,
 *             partial: boolean,
 *             existing?: <tagged descriptor of the pre-write row> }
 *   outcome: { issues: [{path, code, message}] } — order significant, the
 *             exact i18n-carrier messages the reference emits (never prose).
 *
 * Tagged-descriptor note: `entity`/`existing` travel as tagged descriptors
 * because wire integers beyond 2^53 (and the bigint-only sequence expr
 * directive) cannot live in plain JSON. Decimal-kind column values travel
 * as plain strings/numbers — exactly what the JSON wire carries; exactness
 * of comparison is the implementation's own contract, not an input format.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { checkEntityFields } from "../../primebrick-v3-core/src/field-validation.ts";

// ---- tagged descriptor codec (the frozen golden-format vocabulary) ----
type Desc =
  | { k: "null" } | { k: "bigint"; v: string } | { k: "number"; v: number }
  | { k: "string"; v: string } | { k: "bool"; v: boolean }
  | { k: "array"; v: Desc[] } | { k: "object"; v: Record<string, Desc> };

function describe(x: unknown): Desc {
  if (x === null) return { k: "null" };
  if (typeof x === "bigint") return { k: "bigint", v: x.toString() };
  if (typeof x === "number") return { k: "number", v: x };
  if (typeof x === "string") return { k: "string", v: x };
  if (typeof x === "boolean") return { k: "bool", v: x };
  if (Array.isArray(x)) return { k: "array", v: x.map(describe) };
  const o: Record<string, Desc> = {};
  for (const key of Object.keys(x as object)) o[key] = describe((x as never)[key]);
  return { k: "object", v: o };
}

const UUID = "550e8400-e29b-41d4-a716-446655440000";

interface ValidationCase {
  id: string;
  meta: Record<string, unknown>;
  entity: Record<string, unknown>;
  partial?: boolean;
  existing?: Record<string, unknown>;
}

const col = (extra: Record<string, unknown>): Record<string, unknown> => extra;

// NaN is deliberately ABSENT from this catalog: the wire (JSON) cannot carry
// it and the tagged-descriptor codec has no kind for it — an inexpressible
// input is non-contract by construction. Implementations must still never
// crash on a NaN reaching the machine through in-process callers.
const CASES: ValidationCase[] = [
  // ── family: boolean ─────────────────────────────────────────────────
  { id: "boolean/true-accepted",
    meta: { columns: [col({ key: "flag", type: "boolean" })] },
    entity: { flag: true } },
  { id: "boolean/false-accepted",
    meta: { columns: [col({ key: "flag", type: "boolean" })] },
    entity: { flag: false } },
  { id: "boolean/string-refused",
    meta: { columns: [col({ key: "flag", type: "boolean" })] },
    entity: { flag: "true" } },
  { id: "boolean/number-refused",
    meta: { columns: [col({ key: "flag", pg_type: "boolean" })] },
    entity: { flag: 1 } },

  // ── family: numeric integer (pg int4 — js-double semantics) ─────────
  { id: "int/valid",
    meta: { columns: [col({ key: "qty", pg_type: "int4" })] },
    entity: { qty: 42 } },
  { id: "int/bigint-wire-accepted",
    meta: { columns: [col({ key: "qty", pg_type: "int4" })] },
    entity: { qty: 42n } },
  { id: "int/string-refused",
    meta: { columns: [col({ key: "qty", pg_type: "int4" })] },
    entity: { qty: "42" } },
  { id: "int/min-violation",
    meta: { columns: [col({ key: "qty", pg_type: "int4", min: 10 })] },
    entity: { qty: 5 } },
  { id: "int/min-boundary-accepted",
    meta: { columns: [col({ key: "qty", pg_type: "int4", min: 10 })] },
    entity: { qty: 10 } },
  { id: "int/max-violation",
    meta: { columns: [col({ key: "qty", pg_type: "int4", max: 100 })] },
    entity: { qty: 101 } },
  { id: "int/max-boundary-accepted",
    meta: { columns: [col({ key: "qty", pg_type: "int4", max: 100 })] },
    entity: { qty: 100 } },
  { id: "int/unsigned-negative-refused",
    meta: { columns: [col({ key: "qty", pg_type: "int4", unsigned: true })] },
    entity: { qty: -3 } },
  { id: "int/float-accepted",
    meta: { columns: [col({ key: "qty", pg_type: "int4" })] },
    entity: { qty: 4.5 } },

  // ── family: numeric bigint (pg int8) ────────────────────────────────
  { id: "bigint/huge-wire-accepted",
    meta: { columns: [col({ key: "big", pg_type: "int8" })] },
    entity: { big: 9007199254740993n } },
  { id: "bigint/min-violation",
    meta: { columns: [col({ key: "big", pg_type: "int8", min: 0 })] },
    entity: { big: -1n } },

  // ── family: numeric decimal (pg numeric / money — exact semantics) ──
  { id: "decimal/canonical-string-accepted",
    meta: { columns: [col({ key: "price", pg_type: "numeric(12,2)" })] },
    entity: { price: "12.50" } },
  { id: "decimal/number-accepted",
    meta: { columns: [col({ key: "price", pg_type: "numeric" })] },
    entity: { price: 12.5 } },
  { id: "decimal/bigint-accepted",
    meta: { columns: [col({ key: "price", pg_type: "numeric" })] },
    entity: { price: 12n } },
  { id: "decimal/junk-string-refused",
    meta: { columns: [col({ key: "price", pg_type: "numeric" })] },
    entity: { price: "abc" } },
  { id: "decimal/bool-refused",
    meta: { columns: [col({ key: "price", pg_type: "numeric" })] },
    entity: { price: true } },
  { id: "decimal/exact-precision-min-violation",
    meta: { columns: [col({ key: "price", pg_type: "numeric", min: 0.01 })] },
    entity: { price: "0.001" } },
  { id: "decimal/exact-precision-boundary-accepted",
    meta: { columns: [col({ key: "price", pg_type: "numeric", min: 0.01 })] },
    entity: { price: "0.0100" } },
  { id: "decimal/max-violation",
    meta: { columns: [col({ key: "price", pg_type: "numeric", max: 100 })] },
    entity: { price: "100.01" } },
  { id: "decimal/unsigned-negative-refused",
    meta: { columns: [col({ key: "price", pg_type: "numeric", unsigned: true })] },
    entity: { price: "-0.01" } },
  { id: "decimal/money-format-accepted",
    meta: { columns: [col({ key: "amount", format: "money" })] },
    entity: { amount: "9999999999.99" } },

  // ── family: json column with authored json_schema ───────────────────
  { id: "json/valid-shape-accepted",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } })] },
    entity: { payload: { name: "alpha" } } },
  { id: "json/root-type-mismatch-is-schema-mismatch",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "object" } })] },
    entity: { payload: "a string" } },
  { id: "json/enum-violation",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { enum: ["a", "b"] } })] },
    entity: { payload: "c" } },
  { id: "json/const-violation",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { const: "fixed" } })] },
    entity: { payload: "other" } },
  { id: "json/string-minlength",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "string", minLength: 3 } })] },
    entity: { payload: "ab" } },
  { id: "json/string-maxlength",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "string", maxLength: 3 } })] },
    entity: { payload: "abcd" } },
  { id: "json/format-email-in-schema",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "string", format: "email" } })] },
    entity: { payload: "not-an-email" } },
  { id: "json/pattern-mismatch",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "string", pattern: "^[a-z]+$" } })] },
    entity: { payload: "ABC" } },
  { id: "json/format-failure-suppresses-redundant-pattern",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "string", format: "email", pattern: "^[^\s@]+@[^\s@]+\.[^\s@]+$" } })] },
    entity: { payload: "bad" } },
  { id: "json/numeric-minimum",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "number", minimum: 10 } })] },
    entity: { payload: 5 } },
  { id: "json/numeric-exclusive-maximum",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "number", exclusiveMaximum: 10 } })] },
    entity: { payload: 10 } },
  { id: "json/numeric-multiple-of",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "number", multipleOf: 3 } })] },
    entity: { payload: 7 } },
  { id: "json/array-minitems",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "array", minItems: 2 } })] },
    entity: { payload: [1] } },
  { id: "json/array-items-recursion-path",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "array", items: { type: "string" } } })] },
    entity: { payload: ["ok", 42] } },
  { id: "json/object-required-missing",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "object", required: ["name"] } })] },
    entity: { payload: {} } },
  { id: "json/object-nested-property-path",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "object", properties: { inner: { type: "object", properties: { leaf: { type: "number" } } } } } })] },
    entity: { payload: { inner: { leaf: "not a number" } } } },
  { id: "json/additional-properties-checked",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb", json_schema: { type: "object", additionalProperties: { type: "number" } } })] },
    entity: { payload: { any_key: "text" } } },
  { id: "json/no-schema-passes-anything",
    meta: { columns: [col({ key: "payload", pg_type: "jsonb" })] },
    entity: { payload: { totally: ["free", 42] } } },

  // ── family: string length/pattern constraints ───────────────────────
  { id: "str/max-length-violation",
    meta: { columns: [col({ key: "title", type: "string", max_length: 5 })] },
    entity: { title: "too long title" } },
  { id: "str/min-length-violation",
    meta: { columns: [col({ key: "title", type: "string", min_length: 3 })] },
    entity: { title: "ab" } },
  { id: "str/pattern-mismatch",
    meta: { columns: [col({ key: "code", type: "string", pattern: "^[A-Z]+$" })] },
    entity: { code: "abc" } },
  { id: "str/pattern-accepted",
    meta: { columns: [col({ key: "code", type: "string", pattern: "^[A-Z]+$" })] },
    entity: { code: "ABC" } },
  { id: "str/format-failure-suppresses-redundant-pattern",
    meta: { columns: [col({ key: "email", type: "string", format: "email", pattern: "^[^\s@]+@[^\s@]+\.[^\s@]+$" })] },
    entity: { email: "not-an-email" } },
  { id: "str/non-string-refused",
    meta: { columns: [col({ key: "title", type: "string" })] },
    entity: { title: 42 } },

  // ── family: format vocabulary ───────────────────────────────────────
  { id: "format/email-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "email" })] },
    entity: { v: "a@b.com" } },
  { id: "format/email-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "email" })] },
    entity: { v: "nope" } },
  { id: "format/url-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "url" })] },
    entity: { v: "https://example.com/x" } },
  { id: "format/url-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "url" })] },
    entity: { v: "not a url" } },
  { id: "format/nats-subject-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "nats_subject" })] },
    entity: { v: "orders.created" } },
  { id: "format/nats-subject-wildcard-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "nats_subject" })] },
    entity: { v: "orders.>" } },
  { id: "format/nats-subject-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "nats_subject" })] },
    entity: { v: "orders..created" } },
  { id: "format/schedule-spec-every-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "schedule_spec" })] },
    entity: { v: "@every 5m" } },
  { id: "format/schedule-spec-cron-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "schedule_spec" })] },
    entity: { v: "*/15 * * * *" } },
  { id: "format/schedule-spec-below-min-interval",
    meta: { columns: [col({ key: "v", type: "string", format: "schedule_spec" })] },
    entity: { v: "@every 30s" } },
  { id: "format/schedule-spec-junk-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "schedule_spec" })] },
    entity: { v: "whenever you like" } },
  { id: "format/color-hex-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "color_hex" })] },
    entity: { v: "#1a2b3c" } },
  { id: "format/color-hex-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "color_hex" })] },
    entity: { v: "red" } },
  { id: "format/phone-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "phone" })] },
    entity: { v: "+39 02 123456" } },
  { id: "format/phone-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "phone" })] },
    entity: { v: "abc" } },
  { id: "format/date-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "date" })] },
    entity: { v: "2026-02-28" } },
  { id: "format/date-nonexistent-calendar-day-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "date" })] },
    entity: { v: "2026-02-30" } },
  { id: "format/datetime-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "datetime" })] },
    entity: { v: "2026-03-15T10:30:00.000Z" } },
  { id: "format/datetime-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "datetime" })] },
    entity: { v: "not a datetime at all" } },
  { id: "format/time-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "time" })] },
    entity: { v: "23:59" } },
  { id: "format/time-24h-overflow-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "time" })] },
    entity: { v: "24:00" } },
  { id: "format/identifier-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "identifier" })] },
    entity: { v: "micha-test-rule-1" } },
  { id: "format/identifier-leading-separator-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "identifier" })] },
    entity: { v: "-leading" } },
  { id: "format/snake-key-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "snake_key" })] },
    entity: { v: "order_line_2" } },
  { id: "format/snake-key-uppercase-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "snake_key" })] },
    entity: { v: "OrderLine" } },
  { id: "format/dotted-key-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "dotted_key" })] },
    entity: { v: "a.b_c.d" } },
  { id: "format/dotted-key-leading-dot-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "dotted_key" })] },
    entity: { v: ".a.b" } },
  { id: "format/dotted-glob-wildcard-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "dotted_glob" })] },
    entity: { v: "orders.*" } },
  { id: "format/dotted-glob-double-star-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "dotted_glob" })] },
    entity: { v: "orders.**" } },
  { id: "format/slug-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "slug" })] },
    entity: { v: "my-slug-1" } },
  { id: "format/slug-uppercase-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "slug" })] },
    entity: { v: "My-Slug" } },
  { id: "format/no-space-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "no_space" })] },
    entity: { v: "oneword" } },
  { id: "format/no-space-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "no_space" })] },
    entity: { v: "two words" } },
  { id: "format/lang-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "lang" })] },
    entity: { v: "pt-BR" } },
  { id: "format/lang-uppercase-root-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "lang" })] },
    entity: { v: "EN" } },
  { id: "format/sequence-pattern-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "sequence_pattern" })] },
    entity: { v: "ORD-{seq:5}" } },
  { id: "format/sequence-pattern-broken-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "sequence_pattern" })] },
    entity: { v: "ORD-{counter" } },
  { id: "format/revive-interval-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_interval" })] },
    entity: { v: "15 days" } },
  { id: "format/revive-interval-at-pin-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_interval" })] },
    entity: { v: "at 2027-01-01T00:00:00Z" } },
  { id: "format/revive-interval-junk-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_interval" })] },
    entity: { v: "in a while" } },
  { id: "format/revive-offset-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_offset" })] },
    entity: { v: "1 month" } },
  { id: "format/revive-offset-until-pin-accepted",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_offset" })] },
    entity: { v: "until 2027-01-01T00:00:00Z" } },
  { id: "format/revive-offset-junk-refused",
    meta: { columns: [col({ key: "v", type: "string", format: "revive_offset" })] },
    entity: { v: "forever" } },

  // ── family: badge closed vocabulary ─────────────────────────────────
  { id: "badge/scalar-in-vocab-accepted",
    meta: { columns: [col({ key: "perms", type: "badge", badge: { values: { read: {}, write: {} } } })] },
    entity: { perms: "read" } },
  { id: "badge/scalar-out-of-vocab-refused",
    meta: { columns: [col({ key: "perms", type: "badge", badge: { values: { read: {}, write: {} } } })] },
    entity: { perms: "admin" } },
  { id: "badge/array-value-all-in-vocab",
    meta: { columns: [col({ key: "perms", type: "badge", badge: { values: { read: {}, write: {} } } })] },
    entity: { perms: ["read", "write"] } },
  { id: "badge/array-value-one-out",
    meta: { columns: [col({ key: "perms", type: "badge", badge: { values: { read: {}, write: {} } } })] },
    entity: { perms: ["read", "admin"] } },

  // ── family: sequence directive ──────────────────────────────────────
  { id: "seq/uuid-select-accepted",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: UUID } } },
  { id: "seq/uuid-object-select-accepted",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: { uuid: UUID } } } },
  { id: "seq/expr-form-accepted",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: { pattern: "ORD-{seq:5}", step: 1n, start: 1n } } } },
  { id: "seq/literal-string-refused",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: "ORD-00001" } },
  { id: "seq/non-uuid-string-refused",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: "not-a-uuid" } } },
  { id: "seq/expr-number-step-refused",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: { pattern: "ORD-{seq:5}", step: 1, start: 1 } } } },
  { id: "seq/expr-broken-pattern-refused",
    meta: { columns: [col({ key: "code", format: "sequence" })] },
    entity: { code: { seq: { pattern: "ORD-{counter", step: 1n, start: 1n } } } },
  { id: "seq/expr-render-overflows-max-length",
    meta: { columns: [col({ key: "code", format: "sequence", max_length: 10 })] },
    entity: { code: { seq: { pattern: "VERYLONGPREFIX-{seq:10}", step: 1n, start: 1n } } } },

  // ── family: entity-level composition ────────────────────────────────
  { id: "entity/required-missing-on-create",
    meta: { columns: [col({ key: "title", type: "string", nullable: false })] },
    entity: {} },
  { id: "entity/required-missing-skipped-on-partial",
    meta: { columns: [col({ key: "title", type: "string", nullable: false })] },
    entity: {},
    partial: true },
  { id: "entity/present-null-nonnullable-refused",
    meta: { columns: [col({ key: "title", type: "string", nullable: false })] },
    entity: { title: null } },
  { id: "entity/present-empty-string-nonnullable-refused",
    meta: { columns: [col({ key: "title", type: "string", nullable: false })] },
    entity: { title: "" } },
  { id: "entity/present-null-nullable-accepted",
    meta: { columns: [col({ key: "title", type: "string", nullable: true })] },
    entity: { title: null } },
  { id: "entity/managed-columns-exempt",
    meta: {
      uid: "uuid",
      columns: [
        col({ key: "uuid", type: "string", nullable: false }),
        col({ key: "created_at", type: "string", nullable: false, audited: true }),
        col({ key: "owner_id", type: "string", nullable: false, managed: true }),
        col({ key: "full_name", type: "string", nullable: false, kind: "calculated" }),
        col({ key: "display", type: "string", nullable: false, kind: "virtual" }),
        col({ key: "code", type: "string", nullable: false, seq: { pattern: "A-{seq:3}" } }),
        col({ key: "created_on", type: "string", nullable: false, db_default: true }),
      ] },
    entity: {} },
  { id: "entity/managed-present-empty-still-refused",
    meta: { columns: [col({ key: "created_at", type: "string", nullable: false, audited: true })] },
    entity: { created_at: "" } },
  { id: "entity/immutable-refused-on-partial",
    meta: { columns: [col({ key: "owner", type: "string", immutable: true })] },
    entity: { owner: "new-owner" },
    partial: true },
  { id: "entity/immutable-accepted-on-create",
    meta: { columns: [col({ key: "owner", type: "string", immutable: true })] },
    entity: { owner: "first-owner" } },
  { id: "entity/write-once-frozen-with-existing-value",
    meta: { columns: [col({ key: "pin", type: "string", write_once: true })] },
    entity: { pin: "9999" },
    partial: true,
    existing: { pin: "1234" } },
  { id: "entity/write-once-same-value-still-frozen",
    meta: { columns: [col({ key: "pin", type: "string", write_once: true })] },
    entity: { pin: "1234" },
    partial: true,
    existing: { pin: "1234" } },
  { id: "entity/write-once-first-write-accepted",
    meta: { columns: [col({ key: "pin", type: "string", write_once: true })] },
    entity: { pin: "1234" },
    partial: true,
    existing: { pin: null } },
  { id: "entity/write-once-without-existing-vacuous",
    meta: { columns: [col({ key: "pin", type: "string", write_once: true })] },
    entity: { pin: "1234" },
    partial: true },
  { id: "entity/multi-issue-canonical-order",
    meta: {
      columns: [
        col({ key: "qty", pg_type: "int4", min: 1 }),
        col({ key: "email", type: "string", format: "email" }),
        col({ key: "title", type: "string", nullable: false }),
      ] },
    entity: { qty: 0, email: "bad" } },
  { id: "entity/unknown-keys-ignored",
    meta: { columns: [col({ key: "title", type: "string" })] },
    entity: { title: "ok", unknown_key: "anything", another: 42 } },
];

const cases = [];
for (const c of CASES) {
  const input: Record<string, unknown> = {
    meta: c.meta,
    entity: describe(c.entity),
    partial: c.partial === true,
  };
  if (c.existing !== undefined) input.existing = describe(c.existing);
  const issues = checkEntityFields(
    c.meta as never,
    c.entity as Record<string, unknown>,
    { partial: c.partial === true, existing: c.existing },
  );
  cases.push({ id: c.id, input, outcome: { issues } });
  process.stdout.write(`extracted ${c.id} — ${issues.length} issue(s)\n`);
}

mkdirSync("golden/field-value-validation", { recursive: true });
writeFileSync(
  "golden/field-value-validation/vectors.json",
  JSON.stringify(
    {
      surface: "field-value-validation",
      version: 1,
      generated_by: "tools/extract-field-value-validation.ts — extraction output, never hand-edit",
      cases,
    },
    null,
    1,
  ) + "\n",
);
process.stdout.write("golden/field-value-validation/vectors.json written\n");
