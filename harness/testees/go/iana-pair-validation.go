// iana-pair-validation conformance adapter — protocol translation only,
// zero reimplementation. Mirror of iana-pair-testee.py: the same fixture
// entity (iana_appointments — starts_at instant + starts_at_tz zone partner,
// iana_of binding) declared in the go declaration vocabulary, the same
// hardcoded authored UX fragment, the served meta derived through the REAL
// dal.WithColumnConstraints — class facts, never hand-authored. The outcome
// carries both enforcement levels over the SAME served meta: core raw issues
// + http validator throw/return shape.
package main

import (
	"fmt"
	"math/big"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

// valueToPlainNative — ext-json tree → go-native validation tree. Strings/
// bools/null pass through; numbers land float64 or *big.Int by their wire
// provenance; decimals materialize as decimal.Decimal — the exactness the
// validator's decimal gate consumes. Objects/arrays recurse into plain
// go maps/slices (order intentionally dropped — the validation machine is
// order-free; the echo path uses the ORIGINAL wire tree, never this copy).
func valueToPlainNative(v core.Value) any {
	if v.IsNull() {
		return nil
	}
	if b, ok := v.AsBool(); ok {
		return b
	}
	if s, ok := v.AsString(); ok {
		return s
	}
	if n, ok := v.AsNumber(); ok {
		return n
	}
	if bi, ok := v.AsBigInt(); ok {
		return new(big.Int).Set(bi)
	}
	if d, ok := v.AsDecimal(); ok {
		return d
	}
	if arr, ok := v.AsArray(); ok {
		out := make([]any, len(arr))
		for i, item := range arr {
			out[i] = valueToPlainNative(item)
		}
		return out
	}
	if obj, ok := v.AsObject(); ok {
		out := map[string]any{}
		for _, k := range obj.Keys() {
			if item, present := obj.Get(k); present {
				out[k] = valueToPlainNative(item)
			}
		}
		return out
	}
	return nil
}

// ianaFixtureDecl — the appointments entity in the go declaration vocabulary,
// mirror of the python fixture class byte-for-byte in capability composition:
// Auditable (created/updated/version) + uuid key + the three domain columns
// with the iana_of binding on the zone companion.
func ianaFixtureDecl() dal.EntityDecl {
	cols := []dal.Column{
		{Name: "uuid", PgType: "uuid", Key: true},
		{Name: "title", PgType: "varchar", Length: ianaLen(255)},
		{Name: "starts_at", PgType: "timestamptz", Nullable: true},
		{Name: "starts_at_tz", PgType: "text", Nullable: true, IanaOf: "starts_at"},
		{Name: "created_at", PgType: "timestamptz", Audit: dal.AuditCreatedAt},
		{Name: "created_by", PgType: "text", Audit: dal.AuditCreatedBy},
		{Name: "updated_at", PgType: "timestamptz", Audit: dal.AuditUpdatedAt},
		{Name: "updated_by", PgType: "text", Audit: dal.AuditUpdatedBy},
		{Name: "version", PgType: "int4", Audit: dal.AuditVersion},
	}
	return dal.EntityDecl{
		EntityClass:   "IanaAppointmentEntity",
		Table:         "iana_appointments",
		Schema:        "public",
		Columns:       cols,
		DomainColumns: cols[1:4],
	}
}

func ianaLen(n int) *int { return &n }

// ianaAuthoredMeta — the hardcoded authored UX fragment of the reference
// testee, byte-for-byte. Consumed internally only — never serialized.
func ianaAuthoredMeta() *core.OrderedObject {
	meta := core.NewOrderedObject()
	meta.Set("entity", core.Str("iana_appointment"))
	meta.Set("translation_key", core.Str("iana_appointment"))
	meta.Set("entities_ns", core.Str("fixture"))
	meta.Set("uid", core.Str("uuid"))
	meta.Set("display_field", core.Str("title"))
	cols := make([]core.Value, 0, 3)
	mkCol := func(key, labelKey, typ string, order float64) core.Value {
		co := core.NewOrderedObject()
		co.Set("key", core.Str(key))
		co.Set("label_key", core.Str(labelKey))
		co.Set("type", core.Str(typ))
		co.Set("order", core.Number(order))
		return core.Object(co)
	}
	cols = append(cols,
		mkCol("title", "fixture.entities.iana_appointment.fields.title", "text", 10),
		mkCol("starts_at", "fixture.entities.iana_appointment.fields.starts_at", "datetime", 20),
		mkCol("starts_at_tz", "fixture.entities.iana_appointment.fields.starts_at_tz", "text", 30),
	)
	meta.Set("columns", core.Array(cols...))
	table := core.NewOrderedObject()
	table.Set("default_view", core.Str("table"))
	sort := core.NewOrderedObject()
	sort.Set("key", core.Str("updated_at"))
	sort.Set("dir", core.Str("desc"))
	table.Set("default_sort", core.Object(sort))
	table.Set("default_page_size", core.Number(25))
	table.Set("page_size_options", core.Array(core.Number(25)))
	meta.Set("table", core.Object(table))
	return meta
}

func ianaPairExecute(op string, input core.Value) (core.Value, error) {
	if op != "iana-pair-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("iana-pair input is not an object")
	}
	opV, present := obj.Get("op")
	if !present {
		return core.Value{}, fmt.Errorf("iana-pair input carries no op object")
	}
	opObj, ok := opV.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("iana-pair op is not an object")
	}
	phase := ""
	if pv, present := opObj.Get("phase"); present {
		phase, _ = pv.AsString()
	}
	partial := phase == "update"
	var entityWire core.Value
	entityNative := map[string]any{}
	if ev, present := opObj.Get("entity"); present {
		entityWire = ev
		if native := valueToPlainNative(ev); native != nil {
			if em, isMap := native.(map[string]any); isMap {
				entityNative = em
			}
		}
	} else {
		entityWire = core.Object(core.NewOrderedObject())
	}

	// the served meta derives through the REAL merge — class facts only.
	merged, merr := dal.WithColumnConstraints(ianaAuthoredMeta(), ianaFixtureDecl())
	if merr != nil {
		return core.Value{}, fmt.Errorf("served meta derivation failed: %v", merr)
	}
	metaNative, isMap := valueToPlainNative(core.Object(merged)).(map[string]any)
	if !isMap {
		return core.Value{}, fmt.Errorf("served meta did not materialize as object")
	}

	issues := core.CheckEntityFields(metaNative, entityNative, partial, nil)

	issueVals := make([]core.Value, 0, len(issues))
	for _, iss := range issues {
		io := core.NewOrderedObject()
		io.Set("path", core.Str(iss.Path))
		io.Set("code", core.Str(iss.Code))
		io.Set("message", core.Str(iss.Message))
		issueVals = append(issueVals, core.Object(io))
	}
	coreOut := core.NewOrderedObject()
	coreOut.Set("issues", core.Array(issueVals...))

	http := core.NewOrderedObject()
	result, verr := dal.EntityFieldValidate(metaNative, map[string]any{"entity": entityNative}, partial)
	if verr != nil {
		http.Set("kind", core.Str("thrown"))
		http.Set("error", core.Str(verr.Name+": "+verr.Message))
		http.Set("error_code", core.Str(verr.InternalCode))
		if issuesAny, present := verr.Extra["issues"]; present {
			if arr, isArr := issuesAny.([]any); isArr {
				iv := make([]core.Value, 0, len(arr))
				for _, item := range arr {
					if im, isMap := item.(map[string]any); isMap {
						io := core.NewOrderedObject()
						io.Set("path", core.Str(fmt.Sprint(im["path"])))
						io.Set("code", core.Str(fmt.Sprint(im["code"])))
						io.Set("message", core.Str(fmt.Sprint(im["message"])))
						iv = append(iv, core.Object(io))
					}
				}
				http.Set("issues", core.Array(iv...))
			} else {
				http.Set("issues", core.Null())
			}
		} else {
			http.Set("issues", core.Null())
		}
	} else {
		http.Set("kind", core.Str("returned"))
		// the entity echo is the ORIGINAL wire tree — insertion order is
		// contract, the native copy could never carry it.
		res := core.NewOrderedObject()
		res.Set("entity", entityWire)
		http.Set("result", core.Object(res))
		_ = result
	}

	v := core.NewOrderedObject()
	v.Set("core", core.Object(coreOut))
	v.Set("http", core.Object(http))
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("iana-pair-outcome"))
	kv.Set("v", core.Object(v))
	return core.Object(kv), nil
}
