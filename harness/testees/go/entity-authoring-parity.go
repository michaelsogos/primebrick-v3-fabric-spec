// entity-authoring-parity conformance adapter — thin adapter over the REAL
// go authoring chain: the census entities declared in struct-tag form,
// registered at boot, projected through the real derivation machine into the
// canonical parity vocabulary. The wire assembly is INSERTION-ORDERED —
// entity_class, table, schema, columns; per column the projection order
// name/pg_type/nullable/key/unique/audit/deletable/ref/default_sql/length
// with explicit nulls — the parity surface is not key-sorted, never was.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func nullableStr(p *string) core.Value {
	if p == nil {
		return core.Null()
	}
	return core.Str(*p)
}

func nullableNum(p *float64) core.Value {
	if p == nil {
		return core.Null()
	}
	return core.Number(*p)
}

func entityAuthoringParityExecute(op string, input core.Value) (core.Value, error) {
	if op != "authoring-project" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("%s input is not an object", op)
	}
	entityV, _ := obj.Get("entity")
	entityName, _ := entityV.AsString()
	reg, exists := parityEntities[entityName]
	if !exists {
		return core.Value{}, fmt.Errorf("unknown census entity %s", entityName)
	}
	proj, err := dal.ProjectParityMetaTyped(reg)
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("authoring-projection"))
	if err != nil {
		thrown := core.NewOrderedObject()
		thrown.Set("thrown", core.Str(dal.RenderDeriveError(err)))
		kv.Set("v", core.Object(thrown))
		return core.Object(kv), nil
	}
	v := core.NewOrderedObject()
	v.Set("entity_class", core.Str(proj.EntityClass))
	v.Set("table", core.Str(proj.Table))
	v.Set("schema", core.Str(proj.Schema))
	cols := make([]core.Value, 0, len(proj.Columns))
	for _, c := range proj.Columns {
		co := core.NewOrderedObject()
		co.Set("name", core.Str(c.Name))
		co.Set("pg_type", core.Str(c.PgType))
		co.Set("nullable", core.Bool(c.Nullable))
		co.Set("key", core.Bool(c.Key))
		co.Set("unique", core.Bool(c.Unique))
		co.Set("audit", nullableStr(c.Audit))
		co.Set("deletable", nullableStr(c.Deletable))
		co.Set("ref", nullableStr(c.Ref))
		co.Set("default_sql", nullableStr(c.DefaultSQL))
		co.Set("length", nullableNum(c.Length))
		cols = append(cols, core.Object(co))
	}
	v.Set("columns", core.Array(cols...))
	kv.Set("v", core.Object(v))
	return core.Object(kv), nil
}
