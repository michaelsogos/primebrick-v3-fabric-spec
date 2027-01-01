package main

// write-path.go — the write-path behavioral scenario adapter: executes the
// declared scenario against live PG through the REAL dal-go write executor,
// reports the raw captured outcome — never masks, never judges (positional
// volatile masking is runner-side per golden-format §6.7 analogue).
//
// Mirror of tools/write-fixture.ts semantics: fixture-owned schema reset per
// case, arrange SQL verbatim, the ONE measured write through the executor,
// deterministic audit settle poll, table projection with tagged descriptors.

import (
	"context"
	"fmt"
	"math/big"
	"os"
	"strings"
	"time"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const writeSchema = "fabric_spec_write"

// writeItemMeta — the fixture entity runtime projection, declaration order:
// mirror of WriteItemEntity in tools/write-fixture.ts.
func writeItemMeta() *dal.WriteEntityMeta {
	col := func(sql, prop, pgType string) *dal.WriteColumnMeta {
		return &dal.WriteColumnMeta{SQLName: sql, PropertyKey: prop, PgType: pgType}
	}
	id := col("id", "id", "bigint")
	id.IsKey = true
	id.UsePostgresIdentity = true
	uuid := col("uuid", "uuid", "uuid")
	uuid.IsUnique = true
	uuid.DefaultSQL = "uuidv7()"
	name := col("name", "name", "varchar(255)")
	email := col("email", "email", "text")
	email.IsUnique = true
	email.Nullable = true
	description := col("description", "description", "text")
	description.Nullable = true
	createdAt := col("created_at", "created_at", "timestamptz")
	createdAt.AuditableType = "CREATED_AT"
	createdBy := col("created_by", "created_by", "text")
	createdBy.AuditableType = "CREATED_BY"
	updatedAt := col("updated_at", "updated_at", "timestamptz")
	updatedAt.AuditableType = "UPDATED_AT"
	updatedBy := col("updated_by", "updated_by", "text")
	updatedBy.AuditableType = "UPDATED_BY"
	version := col("version", "version", "integer")
	version.AuditableType = "VERSION"
	deletedAt := col("deleted_at", "deleted_at", "timestamptz")
	deletedAt.DeletableType = "DELETED_AT"
	deletedAt.Nullable = true
	deletedBy := col("deleted_by", "deleted_by", "text")
	deletedBy.DeletableType = "DELETED_BY"
	deletedBy.Nullable = true
	return &dal.WriteEntityMeta{
		EntityClassName: "WriteItemEntity",
		TableSchema:     writeSchema,
		TableName:       "write_items",
		Columns: []*dal.WriteColumnMeta{
			id, uuid, name, email, description,
			createdAt, createdBy, updatedAt, updatedBy, version,
			deletedAt, deletedBy,
		},
	}
}

func writeConnectionString() string {
	if v := os.Getenv("DATABASE_URL"); v != "" {
		return v
	}
	for _, candidate := range []string{"../primebrick-dal-v3/.env", "/ws/primebrick-dal-v3/.env"} {
		if data, err := os.ReadFile(candidate); err == nil {
			for _, line := range strings.Split(string(data), "\n") {
				if strings.HasPrefix(strings.TrimSpace(line), "DATABASE_URL") {
					parts := strings.SplitN(line, "=", 2)
					if len(parts) == 2 {
						return strings.Trim(strings.TrimSpace(parts[1]), `"'`)
					}
				}
			}
		}
	}
	return ""
}

// resetWriteSchema — byte-faithful mirror of the TS fixture: drop+create the
// fixture schema, the schema-local pg_raise (vestigial but deterministic),
// the write_items table with its two unique indexes, the audit table.
func resetWriteSchema(ctx context.Context, pool *pgxpool.Pool) error {
	stmts := []string{
		`DROP SCHEMA IF EXISTS "` + writeSchema + `" CASCADE`,
		`CREATE SCHEMA "` + writeSchema + `"`,
		`CREATE OR REPLACE FUNCTION "` + writeSchema + `".pg_raise(p_code text, p_message text, p_detail text DEFAULT NULL)
    RETURNS void LANGUAGE plpgsql AS $func$
    BEGIN
      RAISE EXCEPTION '%', p_message USING ERRCODE = p_code, DETAIL = p_detail;
    END;
    $func$;`,
		`CREATE TABLE "` + writeSchema + `".write_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      email       text,
      description text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      deleted_at  timestamptz,
      deleted_by  text
    );
    CREATE UNIQUE INDEX write_items_uuid_idx ON "` + writeSchema + `".write_items (uuid);
    CREATE UNIQUE INDEX write_items_email_idx ON "` + writeSchema + `".write_items (email);`,
		`CREATE TABLE "` + writeSchema + `".write_items_audit (
      uuid        uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      entity_id   bigint NOT NULL,
      entity_uuid uuid NOT NULL,
      action      text NOT NULL,
      changed_at  timestamptz NOT NULL DEFAULT now(),
      changed_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1,
      delta       jsonb,
      changed_by_name text
    );`,
	}
	for _, s := range stmts {
		if _, err := pool.Exec(ctx, s); err != nil {
			return fmt.Errorf("resetWriteSchema: %w", err)
		}
	}
	return nil
}

// settleAudit — deterministic capture of the fire-and-forget audit landing:
// poll the audit row count until stable across consecutive probes, never a
// fixed sleep.
func settleAudit(ctx context.Context, pool *pgxpool.Pool) error {
	last := -1
	stable := 0
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*)::int AS n FROM "`+writeSchema+`".write_items_audit`).Scan(&n); err != nil {
			return err
		}
		if n == last {
			stable++
			if stable >= 4 {
				return nil
			}
		} else {
			stable = 0
			last = n
		}
		time.Sleep(50 * time.Millisecond)
	}
	return fmt.Errorf("audit rows did not settle within 5s — fire-and-forget capture is non-deterministic")
}

// ── wire projection — tagged descriptors, the sql-fixture registry ─────────

// isoMillis is shared from type-mapping.go — identical millisecond UTC rendering.

func taggedBigInt(v int64) core.Value {
	o := core.NewOrderedObject()
	o.Set("k", core.Str("bigint"))
	o.Set("v", core.Str(fmt.Sprintf("%d", v)))
	return core.Object(o)
}

func taggedInstant(t time.Time) core.Value {
	o := core.NewOrderedObject()
	o.Set("k", core.Str("instant"))
	o.Set("v", core.Str(isoMillis(t)))
	return core.Object(o)
}

func formatUUIDBytes(b [16]byte) string {
	const hexdig = "0123456789abcdef"
	var out [36]byte
	j := 0
	for i := 0; i < 16; i++ {
		if i == 4 || i == 6 || i == 8 || i == 10 {
			out[j] = '-'
			j++
		}
		out[j] = hexdig[b[i]>>4]
		out[j+1] = hexdig[b[i]&0x0f]
		j += 2
	}
	return string(out[:])
}

// describeWireValue — the describeValue mirror for driver-native values in
// the RESULT projection: int64 → tagged bigint, time.Time → tagged instant,
// uuid byte arrays → plain text, everything else passes as the plain value.
func describeWireValue(v any) core.Value {
	switch t := v.(type) {
	case nil:
		return core.Null()
	case int64:
		return taggedBigInt(t)
	case int32:
		return core.BigInt(big.NewInt(int64(t)))
	case int:
		return core.BigInt(big.NewInt(int64(t)))
	case string:
		return core.Str(t)
	case bool:
		return core.Bool(t)
	case time.Time:
		return taggedInstant(t)
	case [16]byte:
		return core.Str(formatUUIDBytes(t))
	case []byte:
		return core.Str(string(t))
	}
	return core.Str(fmt.Sprintf("%v", v))
}

// describeTableValue — the table-projection mirror: identical to the result
// projection except integer width follows the PHYSICAL column type — int4
// reads as a plain JSON number, int8 as tagged bigint. The physical width is
// carried by the scan itself (int32 vs int64 driver values), so the same
// describe serves both projections — exactly the reference physics, where
// hydration exists only on the entity path.
func describeTableValue(v any) core.Value { return describeWireValue(v) }

// projectResultRow — the result echo: keys in the row's own emission order,
// values described.
func projectResultRow(row *dal.WriteRow) core.Value {
	if row == nil {
		return core.Null()
	}
	o := core.NewOrderedObject()
	for _, k := range row.Keys() {
		v, _ := row.Get(k)
		o.Set(k, describeWireValue(v))
	}
	return core.Object(o)
}

// projectTables — the byte-exact table projection: fixed column lists, fixed
// row ordering, jsonb delta passed through as an order-preserving parse of
// the PG canonical text (key order is contractual — deepEqual is
// order-sensitive).
func projectTables(ctx context.Context, pool *pgxpool.Pool) (core.Value, error) {
	itemsRows, err := pool.Query(ctx,
		`SELECT id, uuid, name, email, description, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by
       FROM "`+writeSchema+`".write_items ORDER BY id`)
	if err != nil {
		return core.Value{}, err
	}
	items, err := projectRows(itemsRows, nil)
	if err != nil {
		return core.Value{}, err
	}
	// delta rides as delta::text — the cast yields PG's canonical jsonb
	// serialization byte-identically (the same text node-pg parses reference-
	// side), while sparing the driver codec's order-destroying map decode:
	// key order is contractual, deepEqual is order-sensitive.
	auditRows, err := pool.Query(ctx,
		`SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta::text AS delta
       FROM "`+writeSchema+`".write_items_audit ORDER BY changed_at, entity_id, version`)
	if err != nil {
		return core.Value{}, err
	}
	audit, err := projectRows(auditRows, map[string]bool{"delta": true})
	if err != nil {
		return core.Value{}, err
	}
	tables := core.NewOrderedObject()
	tables.Set("write_items", items)
	tables.Set("write_items_audit", audit)
	return core.Object(tables), nil
}

// projectRows — scan a fixed-projection query into the wire row array.
// jsonbCols pass through the order-preserving ext-json parse of the raw text.
func projectRows(rows pgx.Rows, jsonbCols map[string]bool) (core.Value, error) {
	defer rows.Close()
	out := []core.Value{}
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return core.Value{}, err
		}
		fds := rows.FieldDescriptions()
		rec := core.NewOrderedObject()
		for i, fd := range fds {
			name := string(fd.Name)
			v := vals[i]
			if b, ok := v.([16]byte); ok {
				v = formatUUIDBytes(b)
			}
			if jsonbCols[name] {
				if v == nil {
					rec.Set(name, core.Null())
					continue
				}
				var text string
				switch raw := v.(type) {
				case string:
					text = raw
				case []byte:
					text = string(raw)
				default:
					text = fmt.Sprintf("%v", raw)
				}
				parsed, perr := core.ParseExtJSON(text)
				if perr != nil {
					return core.Value{}, fmt.Errorf("jsonb passthrough parse failed on %s: %w", name, perr)
				}
				rec.Set(name, parsed)
				continue
			}
			rec.Set(name, describeTableValue(v))
		}
		out = append(out, core.Object(rec))
	}
	if err := rows.Err(); err != nil {
		return core.Value{}, err
	}
	return core.Array(out...), nil
}

// ── scenario execution — the executeWriteScenario mirror ───────────────────

func executeWriteScenario(ctx context.Context, scenario core.Value) (core.Value, error) {
	connStr := writeConnectionString()
	if connStr == "" {
		return core.Value{}, fmt.Errorf("DATABASE_URL missing — fixture env undocumented")
	}
	fixturePool, err := pgxpool.New(ctx, connStr)
	if err != nil {
		return core.Value{}, fmt.Errorf("fixture pool: %w", err)
	}
	defer fixturePool.Close()

	scenObj, ok := scenario.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("scenario is not an object")
	}

	if err := resetWriteSchema(ctx, fixturePool); err != nil {
		return core.Value{}, err
	}

	// arrange — verbatim state setup with the schema placeholder substitution
	if arrangeV, ok := scenObj.Get("arrange"); ok {
		if arrangeObj, ok := arrangeV.AsObject(); ok {
			if sqlV, ok := arrangeObj.Get("sql"); ok {
				if arr, ok := sqlV.AsArray(); ok {
					for _, stmtV := range arr {
						if s, ok := stmtV.AsString(); ok {
							stmt := strings.ReplaceAll(s, "__SCHEMA__", writeSchema)
							if _, err := fixturePool.Exec(ctx, stmt); err != nil {
								return core.Value{}, fmt.Errorf("arrange sql failed: %w — %s", err, stmt)
							}
						}
					}
				}
			}
		}
	}

	opV, ok := scenObj.Get("op")
	if !ok {
		return core.Value{}, fmt.Errorf("scenario carries no op")
	}
	opObj, ok := opV.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("op is not an object")
	}
	kindV, _ := opObj.Get("kind")
	kind, _ := kindV.AsString()
	actorV, _ := opObj.Get("actor")
	actor, _ := actorV.AsString()
	matchBy := ""
	if mbV, ok := opObj.Get("matchBy"); ok {
		matchBy, _ = mbV.AsString()
	}
	payload := dal.NewWritePayload()
	if payloadV, ok := opObj.Get("payload"); ok {
		if payloadObj, ok := payloadV.AsObject(); ok {
			for i := 0; i < payloadObj.Len(); i++ {
				k, v := payloadObj.At(i)
				payload.Set(k, payloadNative(v))
			}
		}
	}

	execPool, err := pgxpool.New(ctx, connStr)
	if err != nil {
		return core.Value{}, fmt.Errorf("executor pool: %w", err)
	}
	executor := dal.NewWriteExecutor(execPool)
	meta := writeItemMeta()

	var result *dal.WriteRow
	var werr *dal.WriteError
	switch kind {
	case "add":
		result, werr = executor.Add(ctx, meta, payload, actor)
	case "update":
		result, werr = executor.Update(ctx, meta, payload, actor, matchBy)
	case "delete":
		result, werr = executor.Delete(ctx, meta, payload, actor, matchBy)
	case "restore":
		result, werr = executor.Restore(ctx, meta, payload, actor, matchBy)
	default:
		execPool.Close()
		return core.Value{}, fmt.Errorf("unknown op kind %s", kind)
	}

	_ = settleAudit(ctx, fixturePool)
	tables, terr := projectTables(ctx, fixturePool)
	execPool.Close()
	if terr != nil {
		return core.Value{}, fmt.Errorf("table projection: %w", terr)
	}
	// teardown — the schema is per-case by construction
	_, _ = fixturePool.Exec(ctx, `DROP SCHEMA IF EXISTS "`+writeSchema+`" CASCADE`)

	outcome := core.NewOrderedObject()
	if werr != nil {
		outcome.Set("kind", core.Str("thrown"))
		outcome.Set("error", core.Str(werr.Error()))
		if werr.Code != "" {
			outcome.Set("error_code", core.Str(werr.Code))
		} else {
			outcome.Set("error_code", core.Null())
		}
		outcome.Set("tables", tables)
	} else {
		outcome.Set("kind", core.Str("returned"))
		outcome.Set("result", projectResultRow(result))
		outcome.Set("tables", tables)
	}

	envelope := core.NewOrderedObject()
	envelope.Set("k", core.Str("write-outcome"))
	envelope.Set("v", core.Object(outcome))
	return core.Object(envelope), nil
}

// payloadNative — unwrap the ext-json input tree into Go natives for the
// write payload: safe integers widen to int64, strings/bools pass, null is
// the SQL NULL.
func payloadNative(v core.Value) any {
	if v.IsNull() {
		return nil
	}
	if bi, ok := v.AsBigInt(); ok {
		if bi.IsInt64() {
			return bi.Int64()
		}
		return bi.String()
	}
	if f, ok := v.AsNumber(); ok {
		return f
	}
	if s, ok := v.AsString(); ok {
		return s
	}
	if b, ok := v.AsBool(); ok {
		return b
	}
	return nil
}

func writePathExecute(op string, input core.Value) (core.Value, error) {
	if op != "write-run" {
		return core.Value{}, fmt.Errorf("unknown op %s", op)
	}
	ctx := context.Background()
	return executeWriteScenario(ctx, input)
}
