// schema-ddl-generation conformance adapter — protocol translation only.
// Delegates to the REAL go schema-diff chain (dal.SchemaDdlGenerationOutcome):
// the creation plane against the empty database, byte-exact patch emission.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func schemaDdlGenerationExecute(op string, input core.Value) (core.Value, error) {
	if op != "schema-ddl-generation-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("schema-ddl-generation input is not an object")
	}
	declsV, _ := obj.Get("decls")
	outcome, err := dal.SchemaDdlGenerationOutcome(declsV)
	if err != nil {
		return core.Value{}, err
	}
	body := core.NewOrderedObject()
	body.Set("k", core.Str("schema-ddl-generation-outcome"))
	body.Set("v", dal.OrderedToValue(outcome))
	return core.Object(body), nil
}
