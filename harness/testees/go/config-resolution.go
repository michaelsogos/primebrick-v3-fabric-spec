// config-resolution conformance adapter — protocol translation only, zero
// reimplementation. Plays the loader scenarios over the REAL go ConfigLoader
// with an in-memory repository port (the reference testee shape: the port is
// injected, the loader never knows what backs it). The shared-config NATS
// scenarios are transport-live by contract and belong to the SDK wave — the
// adapter reports them as unsupported rather than faking them.
package main

import (
	"fmt"
	"strconv"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

type memoryPort struct {
	rows []dal.ConfigRow
}

func (m *memoryPort) FindAll() ([]dal.ConfigRow, error) {
	out := make([]dal.ConfigRow, len(m.rows))
	copy(out, m.rows)
	return out, nil
}

func rowsFromInput(v core.Value) []dal.ConfigRow {
	arr, ok := v.AsArray()
	if !ok {
		return nil
	}
	rows := make([]dal.ConfigRow, 0, len(arr))
	for _, item := range arr {
		obj, ok := item.AsObject()
		if !ok {
			continue
		}
		row := dal.ConfigRow{}
		if kv, ok := obj.Get("key"); ok {
			if s, isStr := kv.AsString(); isStr {
				row.Key = s
			}
		}
		if vv, ok := obj.Get("value"); ok && !vv.IsNull() {
			if s, isStr := vv.AsString(); isStr {
				val := s
				row.Value = &val
			}
		}
		rows = append(rows, row)
	}
	return rows
}

func strPtrValue(p *string) core.Value {
	if p == nil {
		return core.Null()
	}
	return core.Str(*p)
}

func configResolutionExecute(op string, input core.Value) (core.Value, error) {
	if op != "config-resolution-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("config-resolution input is not an object")
	}
	opKind := mustStr(obj, "op_kind")

	out := core.NewOrderedObject()
	out.Set("kind", core.Str("returned"))

	if opKind == "loader_preload_error" {
		loader := dal.NewConfigLoader(&memoryPort{})
		var errText core.Value = core.Null()
		if _, err := loader.Get("any_key"); err != nil {
			errText = core.Str(err.Error())
		}
		out.Set("error", errText)
		return wrapOutcome(out), nil
	}

	rowsV, _ := obj.Get("rows")
	mem := &memoryPort{rows: rowsFromInput(rowsV)}
	loader := dal.NewConfigLoader(mem)
	if _, err := loader.Load(); err != nil {
		return core.Value{}, err
	}

	switch opKind {
	case "loader_get":
		present, _ := loader.Get("nats_url")
		nullValued, _ := loader.Get("nullable_key")
		absent, _ := loader.Get("absent_key")
		out.Set("get_present", strPtrValue(present))
		out.Set("get_null_valued", strPtrValue(nullValued))
		out.Set("get_absent", strPtrValue(absent))
		keys, cache, err := loader.OrderedEntries()
		if err != nil {
			return core.Value{}, err
		}
		all := core.NewOrderedObject()
		for _, k := range keys {
			all.Set(k, strPtrValue(cache[k]))
		}
		out.Set("get_all", core.Object(all))
		return wrapOutcome(out), nil

	case "loader_require":
		capture := func(key string) core.Value {
			if _, err := loader.Require(key); err != nil {
				return core.Str(err.Error())
			}
			return core.Null()
		}
		out.Set("require_missing_error", capture("absent_key"))
		out.Set("require_null_error", capture("null_key"))
		out.Set("require_empty_error", capture("empty_key"))
		presentVal, err := loader.Require("present_key")
		if err != nil {
			out.Set("require_present_value", core.Null())
		} else {
			out.Set("require_present_value", core.Str(presentVal))
		}
		return wrapOutcome(out), nil

	case "loader_typed":
		toInt := func(v string) (any, error) {
			n, err := strconv.Atoi(v)
			if err != nil {
				return nil, err
			}
			return float64(n), nil
		}
		gtp, err := loader.GetTyped("http_port", toInt)
		if err != nil {
			return core.Value{}, err
		}
		gtm, err := loader.GetTyped("absent_key", toInt)
		if err != nil {
			return core.Value{}, err
		}
		rtp, err := loader.RequireTyped("http_port", toInt)
		if err != nil {
			return core.Value{}, err
		}
		var missingErr core.Value = core.Null()
		if _, err := loader.RequireTyped("absent_key", toInt); err != nil {
			missingErr = core.Str(err.Error())
		}
		out.Set("get_typed_present", numOrNull(gtp))
		out.Set("get_typed_missing", numOrNull(gtm))
		out.Set("require_typed_present", numOrNull(rtp))
		out.Set("require_typed_missing_error", missingErr)
		return wrapOutcome(out), nil

	case "loader_invalidate":
		stale, _ := loader.Get("mutable_key")
		if ra, ok := obj.Get("rows_after"); ok {
			mem.rows = rowsFromInput(ra)
		}
		loader.Invalidate()
		var errAfter core.Value = core.Null()
		if _, err := loader.Get("mutable_key"); err != nil {
			errAfter = core.Str(err.Error())
		}
		if _, err := loader.Load(); err != nil {
			return core.Value{}, err
		}
		fresh, _ := loader.Get("mutable_key")
		out.Set("stale_before_invalidate", strPtrValue(stale))
		out.Set("error_after_invalidate", errAfter)
		out.Set("fresh_after_reload", strPtrValue(fresh))
		return wrapOutcome(out), nil
	}

	return core.Value{}, fmt.Errorf("unsupported op_kind '%s' — shared-config NATS scenarios belong to the SDK wave (transport-live by contract)", opKind)
}

func numOrNull(v any) core.Value {
	if v == nil {
		return core.Null()
	}
	if f, ok := v.(float64); ok {
		return core.Number(f)
	}
	return core.Null()
}

func wrapOutcome(out *core.OrderedObject) core.Value {
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("config-resolution-outcome"))
	kv.Set("v", core.Object(out))
	return core.Object(kv)
}
