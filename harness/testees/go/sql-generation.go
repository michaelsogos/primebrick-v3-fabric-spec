// sql-generation conformance adapter — protocol translation only, zero
// reimplementation. Thin adapter over the REAL go sqlgen implementation
// under test (primebrick-v3-dal-go sqlgen.go). Per harness/testee-protocol.md
// sql-generate op: materialize tagged descriptors, delegate generation to
// the implementation, report the transcript verbatim — never mask, never
// judge (the tmp-hex masking lives runner-side).
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func sqlGenerationExecute(op string, input core.Value) (core.Value, error) {
	if op != "sql-generate" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("sql-generate input is not an object")
	}
	entityName := mustStr(obj, "entity")
	operation := mustStr(obj, "operation")

	entity, err := dal.EntityByName(entityName)
	if err != nil {
		return core.Value{}, err
	}

	// args is an object of tagged descriptors — materialize each, then pop
	// the actor out of the operation arguments (the python mirror shape).
	args := map[string]any{}
	if av, ok := obj.Get("args"); ok {
		if ao, ok := av.AsObject(); ok {
			for i := 0; i < ao.Len(); i++ {
				k, v := ao.At(i)
				args[k] = materializeValue(v)
			}
		}
	}
	actor, _ := args["actor"].(string)
	delete(args, "actor")

	steps, err := dal.GenerateSQL(entity, operation, args, actor)
	if err != nil {
		return core.Value{}, err
	}

	transcript := make([]core.Value, len(steps))
	for i, step := range steps {
		stepObj := core.NewOrderedObject()
		stepObj.Set("sql", core.Str(step.Sql))
		params := make([]core.Value, len(step.Params))
		for j, p := range step.Params {
			params[j] = describeValue(p)
		}
		stepObj.Set("params", core.Array(params...))
		transcript[i] = core.Object(stepObj)
	}

	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("sql-transcript"))
	kv.Set("v", core.Array(transcript...))
	return core.Object(kv), nil
}
