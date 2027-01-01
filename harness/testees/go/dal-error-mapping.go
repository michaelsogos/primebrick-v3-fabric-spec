// dal-error-mapping conformance adapter — protocol translation only, zero
// reimplementation. Thin adapter over the REAL go mapper under test
// (primebrick-v3-dal-go errormap.go). Inputs are data-shaped error facts
// exactly like the extraction authored them; the adapter materializes
// structural error objects and reports the mapper outcome. The detail
// payload passes through as the RAW ext-json tree — never materialized,
// because the number/bigint provenance inside it IS the contract.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func dalErrorMappingExecute(op string, input core.Value) (core.Value, error) {
	if op != "map" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("map input is not an object")
	}

	var serr dal.StructuralError
	if ev, ok := obj.Get("error"); ok && !ev.IsNull() {
		if eo, ok := ev.AsObject(); ok {
			if ne, ok := eo.Get("non_error"); ok {
				if s, isStr := ne.AsString(); isStr {
					switch s {
					case "string":
						serr.IsBare = true
					case "null-object":
						serr.IsNull = true
					}
				}
			}
			if !serr.IsBare && !serr.IsNull {
				if mv, ok := eo.Get("message"); ok {
					if s, isStr := mv.AsString(); isStr {
						serr.Message = s
					}
				}
				if cv, ok := eo.Get("code"); ok {
					if s, isStr := cv.AsString(); isStr {
						serr.Code = s
					}
				}
				if dv, ok := eo.Get("detail"); ok {
					serr.Detail = dv
				} else {
					serr.Detail = core.Null()
				}
			}
		}
	}

	instance := ""
	if iv, ok := obj.Get("instance"); ok {
		if s, isStr := iv.AsString(); isStr {
			instance = s
		}
	}

	mapped, owned := dal.MapDalError(serr, instance)
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("outcome"))
	if !owned {
		kv.Set("v", core.Null())
	} else {
		kv.Set("v", mapped)
	}
	return core.Object(kv), nil
}
