package main

// write-modes-runtime.go — the write-modes behavioral scenario adapter:
// executes the declared scenario against live PG through the REAL dal-go
// write/read executors — writeMode:"once" freeze enforcement, writeMode:"only"
// echo exclusion, the leaf-read designed escape, the service-composed
// projections. Never masks, never judges — positional volatile masking is
// runner-side per golden-format §6.7 analogue.
//
// Mirror of tools/write-modes-fixture.ts semantics — fixture-owned schema
// fabric_spec_wm, deterministic audit settle, table projection with tagged
// descriptors.

import (
	"context"
	"fmt"
	"strings"
	"time"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
	"github.com/jackc/pgx/v5/pgxpool"
)

const wmSchema = "fabric_spec_wm"

// writeModeItemMeta — the fixture entity runtime projection, declaration
// order: mirror of WriteModeItemEntity in tools/write-modes-fixture.ts —
// codice write-once, secret_note write-only, no soft-delete columns.
func writeModeItemMeta() *dal.WriteEntityMeta {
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
	codice := col("codice", "codice", "varchar(255)")
	codice.Nullable = true
	codice.WriteMode = "once"
	secretNote := col("secret_note", "secret_note", "text")
	secretNote.Nullable = true
	secretNote.WriteMode = "only"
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
	return &dal.WriteEntityMeta{
		EntityClassName: "WriteModeItemEntity",
		TableSchema:     wmSchema,
		TableName:       "write_mode_items",
		Columns: []*dal.WriteColumnMeta{
			id, uuid, name, codice, secretNote,
			createdAt, createdBy, updatedAt, updatedBy, version,
		},
	}
}

// resetWriteModeSchema — byte-faithful mirror of the TS fixture DDL.
func resetWriteModeSchema(ctx context.Context, pool *pgxpool.Pool) error {
	stmts := []string{
		`DROP SCHEMA IF EXISTS "` + wmSchema + `" CASCADE`,
		`CREATE SCHEMA "` + wmSchema + `"`,
		`CREATE OR REPLACE FUNCTION "` + wmSchema + `".pg_raise(p_code text, p_message text, p_detail text DEFAULT NULL)
    RETURNS void LANGUAGE plpgsql AS $func$
    BEGIN
      RAISE EXCEPTION '%', p_message USING ERRCODE = p_code, DETAIL = p_detail;
    END;
    $func$;`,
		`CREATE TABLE "` + wmSchema + `".write_mode_items (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      uuid        uuid NOT NULL DEFAULT uuidv7(),
      name        varchar(255) NOT NULL,
      codice      varchar(255),
      secret_note text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  text NOT NULL DEFAULT '',
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text NOT NULL DEFAULT '',
      version     integer NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX write_mode_items_uuid_idx ON "` + wmSchema + `".write_mode_items (uuid);`,
		`CREATE TABLE "` + wmSchema + `".write_mode_items_audit (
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
			return fmt.Errorf("resetWriteModeSchema: %w", err)
		}
	}
	return nil
}

// settleWriteModeAudit — the deterministic fire-and-forget capture poll.
func settleWriteModeAudit(ctx context.Context, pool *pgxpool.Pool) error {
	last := -1
	stable := 0
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*)::int AS n FROM "`+wmSchema+`".write_mode_items_audit`).Scan(&n); err != nil {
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

// projectWriteModeTables — fixed column lists, fixed ordering, jsonb delta
// passthrough (the ::text canonical form — see write-path.go).
func projectWriteModeTables(ctx context.Context, pool *pgxpool.Pool) (core.Value, error) {
	itemsRows, err := pool.Query(ctx,
		`SELECT id, uuid, name, codice, secret_note, created_at, created_by, updated_at, updated_by, version
       FROM "`+wmSchema+`".write_mode_items ORDER BY id`)
	if err != nil {
		return core.Value{}, err
	}
	items, err := projectRows(itemsRows, nil)
	if err != nil {
		return core.Value{}, err
	}
	auditRows, err := pool.Query(ctx,
		`SELECT entity_id, entity_uuid, action, changed_at, changed_by, version, delta::text AS delta
       FROM "`+wmSchema+`".write_mode_items_audit ORDER BY changed_at, entity_id, version`)
	if err != nil {
		return core.Value{}, err
	}
	audit, err := projectRows(auditRows, map[string]bool{"delta": true})
	if err != nil {
		return core.Value{}, err
	}
	tables := core.NewOrderedObject()
	tables.Set("write_mode_items", items)
	tables.Set("write_mode_items_audit", audit)
	return core.Object(tables), nil
}

// projectWriteRow — the generic row projection: keys in the row's own
// emission order, values described with the tagged registry.
func projectWriteRow(row *dal.WriteRow) core.Value {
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

func executeWriteModeScenario(ctx context.Context, scenario core.Value) (core.Value, error) {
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

	if err := resetWriteModeSchema(ctx, fixturePool); err != nil {
		return core.Value{}, err
	}

	if arrangeV, ok := scenObj.Get("arrange"); ok {
		if arrangeObj, ok := arrangeV.AsObject(); ok {
			if sqlV, ok := arrangeObj.Get("sql"); ok {
				if arr, ok := sqlV.AsArray(); ok {
					for _, stmtV := range arr {
						if s, ok := stmtV.AsString(); ok {
							stmt := strings.ReplaceAll(s, "__SCHEMA__", wmSchema)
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
	actor := "fixture-actor"
	if actorV, ok := opObj.Get("actor"); ok {
		if s, isStr := actorV.AsString(); isStr && s != "" {
			actor = s
		}
	}
	matchBy := ""
	if mbV, ok := opObj.Get("matchBy"); ok {
		matchBy, _ = mbV.AsString()
	}
	uuid := ""
	if uV, ok := opObj.Get("uuid"); ok {
		uuid, _ = uV.AsString()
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
	writeEx := dal.NewWriteExecutor(execPool)
	readEx := dal.NewReadExecutor(execPool)
	meta := writeModeItemMeta()

	var result core.Value
	var werr *dal.WriteError
	var opErr error
	switch kind {
	case "add":
		var row *dal.WriteRow
		row, werr = writeEx.Add(ctx, meta, payload, actor)
		if werr == nil {
			result = projectWriteRow(row)
		}
	case "update":
		var row *dal.WriteRow
		row, werr = writeEx.Update(ctx, meta, payload, actor, matchBy)
		if werr == nil {
			result = projectWriteRow(row)
		}
	case "find-by-uuid":
		// the LEAF level — raw repository read through the gateway. The
		// write-only column IS returned here by design (documented escape).
		var row *dal.WriteRow
		row, opErr = readEx.FindByUUID(ctx, meta, uuid)
		if opErr == nil {
			result = projectWriteRow(row)
		}
	case "svc-get":
		// the COMPOSED level — exactly how bricks obtain their service.
		var row *dal.WriteRow
		row, opErr = readEx.ServiceGet(ctx, meta, uuid)
		if opErr == nil {
			result = projectWriteRow(row)
		}
	case "svc-list":
		var list *dal.ServiceListResult
		list, opErr = readEx.ServiceList(ctx, meta, 0, 0)
		if opErr == nil {
			rowsArr := make([]core.Value, len(list.Rows))
			for i, r := range list.Rows {
				rowsArr[i] = projectWriteRow(r)
			}
			listObj := core.NewOrderedObject()
			listObj.Set("rows", core.Array(rowsArr...))
			listObj.Set("page", core.Number(float64(list.Page)))
			listObj.Set("page_size", core.Number(float64(list.PageSize)))
			listObj.Set("total", taggedBigInt(list.Total))
			result = core.Object(listObj)
		}
	default:
		execPool.Close()
		return core.Value{}, fmt.Errorf("unknown op kind %s", kind)
	}
	if opErr != nil {
		execPool.Close()
		return core.Value{}, fmt.Errorf("op %s failed: %w", kind, opErr)
	}

	_ = settleWriteModeAudit(ctx, fixturePool)
	tables, terr := projectWriteModeTables(ctx, fixturePool)
	execPool.Close()
	if terr != nil {
		return core.Value{}, fmt.Errorf("table projection: %w", terr)
	}
	_, _ = fixturePool.Exec(ctx, `DROP SCHEMA IF EXISTS "`+wmSchema+`" CASCADE`)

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
		outcome.Set("result", result)
		outcome.Set("tables", tables)
	}

	envelope := core.NewOrderedObject()
	envelope.Set("k", core.Str("write-modes-outcome"))
	envelope.Set("v", core.Object(outcome))
	return core.Object(envelope), nil
}

func writeModesRuntimeExecute(op string, input core.Value) (core.Value, error) {
	if op != "write-modes-run" {
		return core.Value{}, fmt.Errorf("unknown op %s", op)
	}
	ctx := context.Background()
	return executeWriteModeScenario(ctx, input)
}
