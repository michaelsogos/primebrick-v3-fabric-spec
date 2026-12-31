// type-mapping conformance adapter — protocol translation only, zero
// reimplementation. Thin adapter over the REAL go typemap implementation
// under test (primebrick-v3-dal-go typemap.go). Per harness/testee-protocol.md
// type-map op: execute the section plane (driver/hydrate/param/wire/neg),
// report the described outcome — never mask, never judge.
//
// Descriptor vocabulary: null/bool/number/bigint/string/decimal/instant/
// vector/bytea/array/object. Go doctrine: number->float64, bigint->int64,
// decimal->decimal.Decimal (the GO-W01 leaf), instant->time.Time UTC,
// bytea->[]byte, vector->dal.Vector (a distinct type, never a plain slice).
package main

import (
	"encoding/base64"
	"errors"
	"math/big"
	"fmt"
	"strconv"
	"strings"
	"time"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	decimal "github.com/michaelsogos/primebrick-decimal-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)


// asInt reads a numeric input tolerantly: ext-json types every plain integer
// as bigint by contract, so extraction must accept bigint within int range —
// never AsNumber alone (it is false for bigint by design).
func asInt(v core.Value) (int, bool) {
	if f, ok := v.AsNumber(); ok {
		return int(f), true
	}
	if bi, ok := v.AsBigInt(); ok && bi.IsInt64() {
		return int(bi.Int64()), true
	}
	return 0, false
}

func typeMappingExecute(op string, input core.Value) (core.Value, error) {
	if op != "type-map" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("type-map input is not an object")
	}
	section := mustStr(obj, "section")
	pgType, _ := obj.Get("pg_type")
	pgTypeStr, _ := pgType.AsString()

	kv := core.NewOrderedObject()
	switch section {
	case "driver":
		oid := 999999
		if v, ok := obj.Get("oid"); ok && !v.IsNull() {
			if n, isNum := asInt(v); isNum {
				oid = n
			}
		}
		wire := mustStr(obj, "wire")
		tz := ""
		if v, ok := obj.Get("tz"); ok && !v.IsNull() {
			tz, _ = v.AsString()
		}
		parsed, err := dal.DriverParse(oid, pgTypeStr, wire, tz)
		if err != nil {
			return typeError(err)
		}
		kv.Set("k", core.Str("type-value"))
		kv.Set("v", describeValue(parsed))
		return core.Object(kv), nil
	case "hydrate":
		inp, _ := obj.Get("input")
		out, err := dal.Hydrate(pgTypeStr, materializeValue(inp))
		if err != nil {
			return typeError(err)
		}
		kv.Set("k", core.Str("type-value"))
		kv.Set("v", describeValue(out))
		return core.Object(kv), nil
	case "param":
		inp, _ := obj.Get("input")
		out, err := dal.ToParam(pgTypeStr, materializeValue(inp))
		if err != nil {
			return typeError(err)
		}
		kv.Set("k", core.Str("type-value"))
		kv.Set("v", describeValue(out))
		return core.Object(kv), nil
	case "wire":
		inp, _ := obj.Get("input")
		kv.Set("k", core.Str("type-value"))
		kv.Set("v", describeValue(dal.ToWire(materializeValue(inp))))
		return core.Object(kv), nil
	case "neg":
		inp, _ := obj.Get("input")
		s, _ := inp.AsString()
		_, err := dal.Dec(s)
		if err != nil {
			return typeError(err)
		}
		// accepted — the runner fails it: report a null value outcome
		kv.Set("k", core.Str("type-value"))
		nullObj := core.NewOrderedObject()
		nullObj.Set("k", core.Str("null"))
		kv.Set("v", core.Object(nullObj))
		return core.Object(kv), nil
	}
	return core.Value{}, fmt.Errorf("unknown section '%s'", section)
}

func typeError(err error) (core.Value, error) {
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("type-error"))
	// wire contract: the reference JS String(err) form is `<ClassName>: <message>`
	// — the human message, never the machine-readable code. decimal-go carries
	// the code inside Error() by leaf design (Code: Message); the adapter, as
	// the protocol translator, emits the reference wire shape.
	var decErr *decimal.DecimalError
	if errors.As(err, &decErr) {
		kv.Set("v", core.Str("DecimalError: "+decErr.Message))
		return core.Object(kv), nil
	}
	kv.Set("v", core.Str("Error: "+err.Error()))
	return core.Object(kv), nil
}

func mustStr(obj *core.OrderedObject, key string) string {
	v, _ := obj.Get(key)
	s, _ := v.AsString()
	return s
}

func isoMillis(t time.Time) string {
	u := t.UTC()
	return u.Format("2006-01-02T15:04:05.000Z")
}

// describeValue renders a native go value into the tagged descriptor form
// the runner compares — zero judgment, pure shape translation.
func describeValue(value any) core.Value {
	kv := core.NewOrderedObject()
	switch v := value.(type) {
	case nil:
		kv.Set("k", core.Str("null"))
		return core.Object(kv)
	case bool:
		kv.Set("k", core.Str("bool"))
		kv.Set("v", core.Bool(v))
		return core.Object(kv)
	case decimal.Decimal:
		kv.Set("k", core.Str("decimal"))
		kv.Set("v", core.Str(decimal.ToWire(v)))
		return core.Object(kv)
	case time.Time:
		kv.Set("k", core.Str("instant"))
		kv.Set("v", core.Str(isoMillis(v)))
		return core.Object(kv)
	case dal.Vector:
		kv.Set("k", core.Str("vector"))
		items := make([]core.Value, len(v.Values))
		for i, f := range v.Values {
			items[i] = core.Number(f)
		}
		kv.Set("v", core.Array(items...))
		return core.Object(kv)
	case []byte:
		kv.Set("k", core.Str("bytea"))
		kv.Set("v", core.Str(base64.StdEncoding.EncodeToString(v)))
		return core.Object(kv)
	case int64:
		kv.Set("k", core.Str("bigint"))
		kv.Set("v", core.Str(strconv.FormatInt(v, 10)))
		return core.Object(kv)
	case int:
		kv.Set("k", core.Str("bigint"))
		kv.Set("v", core.Str(strconv.Itoa(v)))
		return core.Object(kv)
	case float64:
		kv.Set("k", core.Str("number"))
		kv.Set("v", core.Number(v))
		return core.Object(kv)
	case string:
		kv.Set("k", core.Str("string"))
		kv.Set("v", core.Str(v))
		return core.Object(kv)
	case []any:
		kv.Set("k", core.Str("array"))
		items := make([]core.Value, len(v))
		for i, x := range v {
			items[i] = describeValue(x)
		}
		kv.Set("v", core.Array(items...))
		return core.Object(kv)
	case map[string]any:
		kv.Set("k", core.Str("object"))
		inner := core.NewOrderedObject()
		// descriptor objects compare key-by-key — order is not part of the
		// comparison contract here (the runner deep-compares); sorted output
		// keeps the wire deterministic.
		keys := make([]string, 0, len(v))
		for k := range v {
			keys = append(keys, k)
		}
		sortStrings(keys)
		for _, k := range keys {
			inner.Set(k, describeValue(v[k]))
		}
		kv.Set("v", core.Object(inner))
		return core.Object(kv)
	}
	panic(fmt.Sprintf("cannot describe value of type %T", value))
}

func sortStrings(s []string) {
	for i := 1; i < len(s); i++ {
		for j := i; j > 0 && s[j] < s[j-1]; j-- {
			s[j], s[j-1] = s[j-1], s[j]
		}
	}
}

// materializeValue converts a tagged descriptor into the native go value —
// the exact inverse of describeValue.
func materializeValue(desc core.Value) any {
	obj, ok := desc.AsObject()
	if !ok {
		return nil
	}
	kind := mustStr(obj, "k")
	v, hasV := obj.Get("v")
	switch kind {
	case "null":
		return nil
	case "bool":
		b, _ := v.AsBool()
		return b
	case "number":
		if f, ok := v.AsNumber(); ok {
			return f
		}
		// ext-json types plain integers as bigint — a number descriptor
		// carrying an integer arrives as bigint; convert through big.Float,
		// never silently zero.
		if bi, ok := v.AsBigInt(); ok {
			f, _ := new(big.Float).SetInt(bi).Float64()
			return f
		}
		return float64(0)
	case "bigint":
		s, _ := v.AsString()
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			panic(fmt.Sprintf("bigint descriptor %q does not parse", s))
		}
		return n
	case "string":
		s, _ := v.AsString()
		return s
	case "decimal":
		s, _ := v.AsString()
		d, err := dal.Dec(strings.TrimSuffix(s, "d"))
		if err != nil {
			panic(err)
		}
		return d
	case "instant":
		s, _ := v.AsString()
		t, err := time.Parse(time.RFC3339Nano, s)
		if err != nil {
			panic(fmt.Sprintf("instant descriptor %q does not parse", s))
		}
		return t.UTC()
	case "vector":
		arr, _ := v.AsArray()
		vals := make([]float64, len(arr))
		for i, item := range arr {
			f, _ := item.AsNumber()
			vals[i] = f
		}
		return dal.Vector{Values: vals}
	case "bytea":
		s, _ := v.AsString()
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			panic(fmt.Sprintf("bytea descriptor not base64: %v", err))
		}
		return b
	case "array":
		arr, _ := v.AsArray()
		out := make([]any, len(arr))
		for i, item := range arr {
			out[i] = materializeValue(item)
		}
		return out
	case "object":
		inner, _ := v.AsObject()
		out := make(map[string]any)
		if inner != nil {
			for _, k := range inner.Keys() {
				item, _ := inner.Get(k)
				out[k] = materializeValue(item)
			}
		}
		return out
	}
	if !hasV {
		return nil
	}
	panic(fmt.Sprintf("unknown descriptor kind: %s", kind))
}
