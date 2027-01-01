// schema-domain conformance adapter — protocol translation only. Delegates
// to the REAL go schema-domain guard/resolution. The connection/* cases are
// live-PG by contract (server-side setting canonicalization read back
// through SHOW) — they belong to the pgx wave, reported unsupported rather
// than faked.
package main

import (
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

	default:
		return core.Value{}, fmt.Errorf("unsupported kind '%s' — connection/* cases are live-PG by contract (pgx wave)", kind)
	}

	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("schema-domain-outcome"))
	kv.Set("v", outcome)
	return core.Object(kv), nil
}
