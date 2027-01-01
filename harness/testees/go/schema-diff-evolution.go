// schema-diff-evolution conformance adapter — protocol translation only.
// Delegates to the REAL go schema-diff chain (dal.SchemaDiffEvolutionOutcome):
// decls vs the synthetic non-empty database document, diff + patch byte-exact.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func schemaDiffEvolutionExecute(op string, input core.Value) (core.Value, error) {
	if op != "schema-diff-evolution-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("schema-diff-evolution input is not an object")
	}
	declsV, _ := obj.Get("decls")
	databaseV, hasDb := obj.Get("database")
	if !hasDb {
		databaseV = core.Null()
	}
	outcome, err := dal.SchemaDiffEvolutionOutcome(declsV, databaseV)
	if err != nil {
		return core.Value{}, err
	}
	body := core.NewOrderedObject()
	body.Set("k", core.Str("schema-diff-evolution-outcome"))
	body.Set("v", dal.OrderedToValue(outcome))
	return core.Object(body), nil
}
