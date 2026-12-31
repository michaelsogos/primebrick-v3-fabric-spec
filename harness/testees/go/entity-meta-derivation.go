// entity-meta-derivation conformance adapter — protocol translation only,
// zero reimplementation. Thin adapter over the REAL go meta-derivation
// machine (primebrick-v3-dal-go DeriveOutcome — the runtime port of the
// reference getEntityPersistenceMeta cascade). Per harness/testee-protocol.md
// entity-meta-derivation-run op: materialize the wire-shaped declaration,
// derive the persistence meta, report the raw outcome — never mask, never
// judge.
//
// The outcome capture mirrors the reference exactly: a positive derivation
// yields the serialized meta directly; a fail-closed validation refusal
// yields {thrown} with the byte-exact error text — the TS error-class
// prefix (TypeError/Error) included, carried by the two-kind deriveError
// of the ported machine. The refusal IS the outcome, measured like any
// other contract — 41 of the 66 frozen cases are refusals.
package main

import (
	"fmt"
	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func entityMetaDerivationExecute(op string, input core.Value) (core.Value, error) {
	if op != "entity-meta-derivation-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("%s input is not an object", op)
	}
	decl, _ := obj.Get("decl")
	meta, err := dal.DeriveOutcomeValue(decl)
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("entity-meta-derivation-outcome"))
	if err != nil {
		thrown := core.NewOrderedObject()
		thrown.Set("thrown", core.Str(dal.RenderDeriveError(err)))
		kv.Set("v", core.Object(thrown))
	} else {
		kv.Set("v", dal.NativeToValue(meta))
	}
	return core.Object(kv), nil
}
