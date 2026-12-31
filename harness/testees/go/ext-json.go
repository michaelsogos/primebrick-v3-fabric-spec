// ext-json.go — thin ext-json adapter: materialize tagged descriptors,
// delegate to the REAL implementation in primebrick-v3-core-go, report
// outcomes verbatim. Zero judgment here — the exact mirror of the rs/cs
// adapter shape. This file is BOTH the adapter source (compiled into the
// composite binary, same package) AND the runner's testee-file argument —
// adapter id derivation mirrors the rs lane (filename minus extension).
//
// Every tree here is a typed core.Value — the transport parse produces
// them, the adapter navigates them with the comma-ok accessors, the
// response serializes them. No type assertion over open interfaces exists
// in this composite, by construction.
package main

import (
	"fmt"
	"math/big"
	"strconv"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
)

func extJSONExecute(op string, input core.Value) (core.Value, error) {
	switch op {
	case "ser":
		native, err := materialize(input)
		if err != nil {
			return core.Value{}, err
		}
		out := core.NewOrderedObject()
		out.Set("k", core.Str("wire"))
		out.Set("v", core.Str(core.SerializeExtJSON(native)))
		return core.Object(out), nil
	case "des":
		obj, ok := input.AsObject()
		if !ok {
			return core.Value{}, fmt.Errorf("des input is not a wire descriptor")
		}
		wv, ok := obj.Get("v")
		if !ok {
			return core.Value{}, fmt.Errorf("des input is not a wire descriptor")
		}
		wire, ok := wv.AsString()
		if !ok {
			return core.Value{}, fmt.Errorf("des input is not a wire descriptor")
		}
		v, err := core.ParseExtJSON(wire)
		if err != nil {
			return core.Value{}, err
		}
		return describe(v), nil
	default:
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
}

// materialize — tagged descriptor → native value. `bigint` descriptors
// carry decimal digits as strings (the frozen golden format); insertion
// order of object descriptors IS the intended wire order — the transport
// parse preserves it, the ordered object keeps it contractually.
func materialize(desc core.Value) (core.Value, error) {
	obj, ok := desc.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("descriptor is not an object")
	}
	kv, ok := obj.Get("k")
	if !ok {
		return core.Value{}, fmt.Errorf("descriptor without k")
	}
	k, ok := kv.AsString()
	if !ok {
		return core.Value{}, fmt.Errorf("descriptor without k")
	}
	v, hasV := obj.Get("v")
	switch k {
	case "bigint":
		digits, ok := v.AsString()
		if !hasV || !ok {
			return core.Value{}, fmt.Errorf("bigint descriptor v is not a digit string")
		}
		bi, parsed := new(big.Int).SetString(digits, 10)
		if !parsed {
			return core.Value{}, fmt.Errorf("bigint descriptor digits malformed: %s", digits)
		}
		return core.BigInt(bi), nil
	case "number":
		// Transport parse types integer-looking numbers as bigint — the
		// number descriptor contract is IEEE754 double, so both shapes
		// convert back to float64 (exact for every transport-carried value).
		if n, ok := v.AsNumber(); ok {
			return core.Number(n), nil
		}
		if bi, ok := v.AsBigInt(); ok {
			f, err := strconv.ParseFloat(bi.String(), 64)
			if err != nil {
				return core.Value{}, fmt.Errorf("number descriptor bigint not finite as float64")
			}
			return core.Number(f), nil
		}
		return core.Value{}, fmt.Errorf("number descriptor v is not numeric")
	case "string":
		s, ok := v.AsString()
		if !hasV || !ok {
			return core.Value{}, fmt.Errorf("string descriptor v is not a string")
		}
		return core.Str(s), nil
	case "bool":
		b, ok := v.AsBool()
		if !hasV || !ok {
			return core.Value{}, fmt.Errorf("bool descriptor v is not a bool")
		}
		return core.Bool(b), nil
	case "null":
		return core.Null(), nil
	case "array":
		out := []core.Value{}
		if items, ok := v.AsArray(); ok {
			for _, item := range items {
				m, err := materialize(item)
				if err != nil {
					return core.Value{}, err
				}
				out = append(out, m)
			}
		}
		return core.Array(out...), nil
	case "object":
		out := core.NewOrderedObject()
		if entries, ok := v.AsObject(); ok {
			for i := 0; i < entries.Len(); i++ {
				key, item := entries.At(i)
				m, err := materialize(item)
				if err != nil {
					return core.Value{}, err
				}
				out.Set(key, m)
			}
		}
		return core.Object(out), nil
	default:
		return core.Value{}, fmt.Errorf("unknown descriptor kind: %s", k)
	}
}

// describe — native value → tagged descriptor. The typed value model
// discriminates natively through the kind accessor — no marker-class
// ceremony, no type assertion.
func describe(v core.Value) core.Value {
	out := core.NewOrderedObject()
	switch v.Kind() {
	case core.KindNull:
		out.Set("k", core.Str("null"))
	case core.KindBool:
		b, _ := v.AsBool()
		out.Set("k", core.Str("bool"))
		out.Set("v", core.Bool(b))
	case core.KindBigInt:
		bi, _ := v.AsBigInt()
		out.Set("k", core.Str("bigint"))
		out.Set("v", core.Str(bi.String()))
	case core.KindNumber:
		n, _ := v.AsNumber()
		out.Set("k", core.Str("number"))
		out.Set("v", core.Number(n))
	case core.KindString:
		s, _ := v.AsString()
		out.Set("k", core.Str("string"))
		out.Set("v", core.Str(s))
	case core.KindArray:
		arr, _ := v.AsArray()
		items := make([]core.Value, len(arr))
		for i, item := range arr {
			items[i] = describe(item)
		}
		out.Set("k", core.Str("array"))
		out.Set("v", core.Array(items...))
	case core.KindObject:
		obj, _ := v.AsObject()
		entries := core.NewOrderedObject()
		for i := 0; i < obj.Len(); i++ {
			key, item := obj.At(i)
			entries.Set(key, describe(item))
		}
		out.Set("k", core.Str("object"))
		out.Set("v", core.Object(entries))
	case core.KindDecimal:
		// semantic kinds degrade to their wire shape BEFORE description —
		// the runner compares wire truth, never internal representation
		return describe(v.ToWire())
	}
	return core.Object(out)
}
