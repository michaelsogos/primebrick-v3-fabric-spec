// schema-domain conformance adapter — protocol translation only. Delegates
// to the REAL go schema-domain guard/resolution. The connection/* cases are
// live-PG by contract (server-side setting canonicalization read back
// through SHOW) — they belong to the pgx wave, reported unsupported rather
// than faked.
package main

import (
	"context"
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func stringArrayFromWire(v core.Value) ([]string, bool) {
	arr, ok := v.AsArray()
	if !ok {
		return nil, false
	}
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		s, isStr := item.AsString()
		if !isStr {
			out = append(out, "")
		} else {
			out = append(out, s)
		}
	}
	return out, true
}

func schemaDomainThrown(err error) core.Value {
	outcome := core.NewOrderedObject()
	outcome.Set("kind", core.Str("thrown"))
	if ve, ok := err.(*dal.SchemaDomainViolationError); ok {
		_ = ve
		outcome.Set("error", core.Str(dal.SchemaDomainViolationName+": "+err.Error()))
		outcome.Set("error_code", core.Str(dal.SchemaDomainViolationCode))
	} else {
		outcome.Set("error", core.Str("Error: "+err.Error()))
		outcome.Set("error_code", core.Null())
	}
	return core.Object(outcome)
}

func schemaDomainExecute(op string, input core.Value) (core.Value, error) {
	if op != "schema-domain-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("schema-domain input is not an object")
	}
	kind := mustStr(obj, "kind")
	inpV, _ := obj.Get("input")
	inp, isObj := inpV.AsObject()
	if !isObj {
		inp = core.NewOrderedObject()
	}

	var outcome core.Value
	switch kind {
	case "configure":
		schemasV, hasSchemas := inp.Get("schemas")
		schemas, isArr := stringArrayFromWire(schemasV)
		var domain *dal.SchemaDomain
		var err error
		if !hasSchemas || !isArr || len(schemas) == 0 {
			// the reference violation for non-array/empty is identical
			domain, err = dal.ConfigureSchemaDomain(nil, nil)
		} else {
			sharedV, _ := inp.Get("sharedTables")
			shared, _ := stringArrayFromWire(sharedV)
			domain, err = dal.ConfigureSchemaDomain(schemas, shared)
		}
		if err != nil {
			outcome = schemaDomainThrown(err)
		} else {
			value := core.NewOrderedObject()
			value.Set("primary", core.Str(domain.Primary))
			allowedArr := make([]core.Value, len(domain.Allowed))
			for i, s := range domain.Allowed {
				allowedArr[i] = core.Str(s)
			}
			value.Set("allowed", core.Array(allowedArr...))
			sorted := domain.SortedSharedTables()
			sharedArr := make([]core.Value, len(sorted))
			for i, s := range sorted {
				sharedArr[i] = core.Str(s)
			}
			value.Set("sharedTables", core.Array(sharedArr...))
			oc := core.NewOrderedObject()
			oc.Set("kind", core.Str("returned"))
			oc.Set("value", core.Object(value))
			outcome = core.Object(oc)
		}

	case "resolve":
		var domain *dal.SchemaDomain
		if dsV, ok := inp.Get("domainSchemas"); ok && !dsV.IsNull() {
			schemas, isArr := stringArrayFromWire(dsV)
			if isArr && len(schemas) > 0 {
				sharedV, _ := inp.Get("sharedTables")
				shared, _ := stringArrayFromWire(sharedV)
				d, err := dal.ConfigureSchemaDomain(schemas, shared)
				if err != nil {
					outcome = schemaDomainThrown(err)
					break
				}
				domain = d
			}
		}
		var pin string
		hasPin := false
		if tsV, ok := inp.Get("tableSchema"); ok && !tsV.IsNull() {
			if s, isStr := tsV.AsString(); isStr {
				pin = s
				hasPin = true
			}
		}
		tableName := ""
		if tnV, ok := inp.Get("tableName"); ok && !tnV.IsNull() {
			if s, isStr := tnV.AsString(); isStr {
				tableName = s
			}
		}
		resolved, err := dal.ResolveEntitySchema(domain, pin, hasPin, tableName, "public")
		if err != nil {
			outcome = schemaDomainThrown(err)
		} else {
			value := core.NewOrderedObject()
			value.Set("resolved", core.Str(resolved))
			oc := core.NewOrderedObject()
			oc.Set("kind", core.Str("returned"))
			oc.Set("value", core.Object(value))
			outcome = core.Object(oc)
		}

	case "connection":
		// live-PG behavior — the real dal-go pool is constructed with the
		// declared config and the session settings are read back with SHOW:
		// the SERVER canonicalizes (30000ms → 30s), never the testee.
		schemasV, _ := inp.Get("schemas")
		schemas, _ := stringArrayFromWire(schemasV)
		timeoutMs := 0
		if toV, ok := inp.Get("statementTimeoutMs"); ok && !toV.IsNull() {
			if bi, isBi := toV.AsBigInt(); isBi {
				timeoutMs = int(bi.Int64())
			} else if f, isNum := toV.AsNumber(); isNum {
				timeoutMs = int(f)
			}
		}
		appName := ""
		if anV, ok := inp.Get("applicationName"); ok && !anV.IsNull() {
			appName, _ = anV.AsString()
		}
		connStr := writeConnectionString()
		if connStr == "" {
			return core.Value{}, fmt.Errorf("DATABASE_URL missing — connection cases measure the live server")
		}
		ctx := context.Background()
		pool, err := dal.NewLivePool(ctx, dal.LivePoolConfig{
			ConnectionString:   connStr,
			Schemas:            schemas,
			StatementTimeoutMs: timeoutMs,
			ApplicationName:    appName,
			MaxConns:           1,
		})
		if err != nil {
			return core.Value{}, fmt.Errorf("live pool construction: %w", err)
		}
		defer pool.Close()
		show := func(setting string) (core.Value, error) {
			var s string
			if err := pool.QueryRow(ctx, "SHOW "+setting).Scan(&s); err != nil {
				return core.Value{}, err
			}
			return core.Str(s), nil
		}
		value := core.NewOrderedObject()
		for _, setting := range []string{"search_path", "statement_timeout", "application_name"} {
			v, err := show(setting)
			if err != nil {
				return core.Value{}, fmt.Errorf("SHOW %s: %w", setting, err)
			}
			value.Set(setting, v)
		}
		oc := core.NewOrderedObject()
		oc.Set("kind", core.Str("returned"))
		oc.Set("value", core.Object(value))
		outcome = core.Object(oc)

	default:
		return core.Value{}, fmt.Errorf("unsupported kind '%s'", kind)
	}

	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("schema-domain-outcome"))
	kv.Set("v", outcome)
	return core.Object(kv), nil
}
