// nav-derivation conformance adapter — protocol translation only. Delegates
// to the REAL go DeriveEntityNav over the wire documents consumed natively;
// the absent nav skeleton travels as null exactly like the reference.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func navDerivationExecute(op string, input core.Value) (core.Value, error) {
	if op != "nav-derivation-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("nav-derivation input is not an object")
	}
	decls := []core.Value{}
	if dV, ok := obj.Get("decls"); ok {
		if arr, isArr := dV.AsArray(); isArr {
			decls = arr
		}
	}
	nav := core.Null()
	if nV, ok := obj.Get("nav"); ok {
		nav = nV
	}
	moduleCode := ""
	suppress := map[string]bool{}
	if optsV, ok := obj.Get("opts"); ok {
		if opts, isObj := optsV.AsObject(); isObj {
			if mcV, ok := opts.Get("module_code"); ok {
				moduleCode, _ = mcV.AsString()
			}
			if seV, ok := opts.Get("suppress_entities"); ok {
				if arr, isArr := seV.AsArray(); isArr {
					for _, item := range arr {
						if s, isStr := item.AsString(); isStr {
							suppress[s] = true
						}
					}
				}
			}
		}
	}

	outcome := core.NewOrderedObject()
	derived, err := dal.DeriveEntityNav(decls, nav, moduleCode, suppress)
	if err != nil {
		outcome.Set("kind", core.Str("thrown"))
		outcome.Set("error", core.Str("Error: "+err.Error()))
		outcome.Set("error_code", core.Null())
	} else {
		outcome.Set("kind", core.Str("returned"))
		outcome.Set("result", derived)
	}
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("nav-derivation-outcome"))
	kv.Set("v", core.Object(outcome))
	return core.Object(kv), nil
}
