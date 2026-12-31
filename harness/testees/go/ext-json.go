// ext-json.go — thin ext-json adapter: materialize tagged descriptors,
// delegate to the REAL implementation in primebrick-v3-core-go, report
// outcomes verbatim. Zero judgment here — the exact mirror of the rs/cs
// adapter shape. This file is BOTH the adapter source (compiled into the
// composite binary, same package) AND the runner's testee-file argument —
// adapter id derivation mirrors the rs lane (filename minus extension).
package main

import (
	"fmt"
	"math/big"
	"strconv"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
)

func extJSONExecute(op string, input any) (any, error) {
	switch op {
	case "ser":
		native, err := materialize(input)
		if err != nil {
			return nil, err
		}
		out := core.NewOrderedObject()
		out.Set("k", "wire")
		out.Set("v", core.SerializeExtJSON(native))
		return out, nil
	case "des":
		obj, ok := input.(*core.OrderedObject)
		if !ok {
			return nil, fmt.Errorf("des input is not a wire descriptor")
		}
		wv, ok := obj.Get("v")
		if !ok {
			return nil, fmt.Errorf("des input is not a wire descriptor")
		}
		wire, ok := wv.(string)
		if !ok {
			return nil, fmt.Errorf("des input is not a wire descriptor")
		}
		v, err := core.ParseExtJSON(wire)
		if err != nil {
			return nil, err
		}
		return describe(v), nil
	default:
		return nil, fmt.Errorf("unknown op '%s'", op)
	}
}

// materialize — tagged descriptor → native value. `bigint` descriptors
// carry decimal digits as strings (the frozen golden format); insertion
// order of object descriptors IS the intended wire order — the transport
// parse preserves it, the ordered object keeps it contractually.
func materialize(desc any) (any, error) {
	obj, ok := desc.(*core.OrderedObject)
	if !ok {
		return nil, fmt.Errorf("descriptor is not an object")
	}
	kv, ok := obj.Get("k")
	if !ok {
		return nil, fmt.Errorf("descriptor without k")
	}
	k, ok := kv.(string)
	if !ok {
		return nil, fmt.Errorf("descriptor without k")
	}
	v, hasV := obj.Get("v")
	switch k {
	case "bigint":
		digits, ok := v.(string)
		if !hasV || !ok {
			return nil, fmt.Errorf("bigint descriptor v is not a digit string")
		}
		bi, parsed := new(big.Int).SetString(digits, 10)
		if !parsed {
			return nil, fmt.Errorf("bigint descriptor digits malformed: %s", digits)
		}
		return bi, nil
	case "number":
		// Transport parse types integer-looking numbers as bigint — the
		// number descriptor contract is IEEE754 double, so both shapes
		// convert back to float64 (exact for every transport-carried value).
		switch n := v.(type) {
		case float64:
			return n, nil
		case *big.Int:
			f, err := strconv.ParseFloat(n.String(), 64)
			if err != nil {
				return nil, fmt.Errorf("number descriptor bigint not finite as float64")
			}
			return f, nil
		default:
			return nil, fmt.Errorf("number descriptor v is not numeric")
		}
	case "string":
		s, ok := v.(string)
		if !hasV || !ok {
			return nil, fmt.Errorf("string descriptor v is not a string")
		}
		return s, nil
	case "bool":
		b, ok := v.(bool)
		if !hasV || !ok {
			return nil, fmt.Errorf("bool descriptor v is not a bool")
		}
		return b, nil
	case "null":
		return nil, nil
	case "array":
		out := []any{}
		if items, ok := v.([]any); ok {
			for _, item := range items {
				m, err := materialize(item)
				if err != nil {
					return nil, err
				}
				out = append(out, m)
			}
		}
		return out, nil
	case "object":
		out := core.NewOrderedObject()
		if entries, ok := v.(*core.OrderedObject); ok {
			for i := 0; i < entries.Len(); i++ {
				key, item := entries.At(i)
				m, err := materialize(item)
				if err != nil {
					return nil, err
				}
				out.Set(key, m)
			}
		}
		return out, nil
	default:
		return nil, fmt.Errorf("unknown descriptor kind: %s", k)
	}
}

// describe — native value → tagged descriptor. The value model
// discriminates natively: *big.Int is the bigint analog, float64 the
// number analog — no marker-class ceremony.
func describe(v any) any {
	out := core.NewOrderedObject()
	switch x := v.(type) {
	case nil:
		out.Set("k", "null")
	case bool:
		out.Set("k", "bool")
		out.Set("v", x)
	case *big.Int:
		out.Set("k", "bigint")
		out.Set("v", x.String())
	case float64:
		out.Set("k", "number")
		out.Set("v", x)
	case string:
		out.Set("k", "string")
		out.Set("v", x)
	case []any:
		items := make([]any, len(x))
		for i, item := range x {
			items[i] = describe(item)
		}
		out.Set("k", "array")
		out.Set("v", items)
	case *core.OrderedObject:
		entries := core.NewOrderedObject()
		for i := 0; i < x.Len(); i++ {
			key, item := x.At(i)
			entries.Set(key, describe(item))
		}
		out.Set("k", "object")
		out.Set("v", entries)
	default:
		out.Set("k", "unknown")
	}
	return out
}
