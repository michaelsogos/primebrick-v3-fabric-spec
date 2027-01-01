// Composite conformance testee (mirror of the rs composite shape, plan
// §10.5) — harness tooling, never shipped. Reads the JSON-lines batch
// protocol on stdin, dispatches each request to the adapter named by
// argv[1], writes response lines on stdout. Zero judgment: the runner
// alone decides what is expected.
//
// Protocol transport is carried by the ext-json codec under test itself —
// dogfooding, zero exemptions: transport descriptor integers live inside
// the safe domain by contract, so parse-time retyping can never corrupt
// the protocol. Responses serialize through the same codec — compact,
// insertion-ordered.
//
// Panic discipline: a panic inside an adapter is caught per-request and
// reported as the error text — the batch must survive to report every
// case (a dead testee degrades the remaining cases into protocol garbage,
// which is strictly less information). The process still exits 0 after
// stdin closes, whatever happened case-wise — protocol contract.
package main

import (
	"bufio"
	"fmt"
	"os"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
)

func main() {
	adapter := ""
	if len(os.Args) > 1 {
		adapter = os.Args[1]
	}
	in := bufio.NewReaderSize(os.Stdin, 1<<20)
	out := bufio.NewWriterSize(os.Stdout, 1<<20)
	for {
		line, err := in.ReadBytes('\n')
		if len(line) > 0 {
			text := string(line)
			if trimmed := trimLine(text); trimmed != "" {
				out.WriteString(handle(adapter, trimmed))
				out.WriteByte('\n')
				out.Flush()
			}
		}
		if err != nil {
			break
		}
	}
	out.Flush()
}

func trimLine(s string) string {
	for len(s) > 0 && (s[len(s)-1] == '\n' || s[len(s)-1] == '\r' || s[len(s)-1] == ' ' || s[len(s)-1] == '\t') {
		s = s[:len(s)-1]
	}
	return s
}

// handle processes one request line — a malformed envelope is a
// harness/testee bug, but the exit-0 contract holds: report it as the
// request's error outcome when the id is recoverable, otherwise as the
// unidentifiable sentinel.
func handle(adapter, line string) (response string) {
	id := "unidentifiable"
	op := ""
	input := core.Null()

	parsed, parseErr := core.ParseExtJSON(line)
	if parseErr == nil {
		if req, ok := parsed.AsObject(); ok {
			if v, ok := req.Get("id"); ok {
				if s, isStr := v.AsString(); isStr {
					id = s
				}
			}
			if v, ok := req.Get("op"); ok {
				if s, isStr := v.AsString(); isStr {
					op = s
				}
			}
			if v, ok := req.Get("input"); ok {
				input = v
			}
		}
	}

	var output core.Value
	var outErr error
	if parseErr != nil {
		outErr = fmt.Errorf("request envelope did not parse: %v", parseErr)
	} else {
		output, outErr = guardedDispatch(adapter, op, input)
	}
	return respond(id, output, outErr)
}

// guardedDispatch runs the adapter behind a per-request recover — the
// batch survives whatever a single case does.
func guardedDispatch(adapter, op string, input core.Value) (output core.Value, outErr error) {
	defer func() {
		if r := recover(); r != nil {
			output = core.Value{}
			outErr = fmt.Errorf("panic: %v", r)
		}
	}()
	return dispatch(adapter, op, input)
}

func dispatch(adapter, op string, input core.Value) (core.Value, error) {
	switch adapter {
	case "ext-json":
		return extJSONExecute(op, input)
	case "fabric-crypto":
		return fabricCryptoExecute(op, input)
	case "entity-meta-derivation":
		return entityMetaDerivationExecute(op, input)
	case "entity-authoring-parity":
		return entityAuthoringParityExecute(op, input)
	case "type-mapping":
		return typeMappingExecute(op, input)
	case "sql-generation":
		return sqlGenerationExecute(op, input)
	case "dal-error-mapping":
		return dalErrorMappingExecute(op, input)
	case "config-resolution":
		return configResolutionExecute(op, input)
	case "entity-meta-merge":
		return entityMetaMergeExecute(op, input)
	case "schema-domain":
		return schemaDomainExecute(op, input)
	case "nav-derivation":
		return navDerivationExecute(op, input)
	case "schema-ddl-generation":
		return schemaDdlGenerationExecute(op, input)
	case "schema-diff-evolution":
		return schemaDiffEvolutionExecute(op, input)
	case "iana-pair-validation":
		return ianaPairExecute(op, input)
	case "write-path":
		return writePathExecute(op, input)
	case "write-modes-runtime":
		return writeModesRuntimeExecute(op, input)
	default:
		return core.Value{}, fmt.Errorf("unknown adapter '%s'", adapter)
	}
}

func respond(id string, output core.Value, outErr error) string {
	body := core.NewOrderedObject()
	body.Set("id", core.Str(id))
	if outErr != nil {
		body.Set("ok", core.Bool(false))
		body.Set("error", core.Str(outErr.Error()))
	} else {
		body.Set("ok", core.Bool(true))
		body.Set("output", output)
	}
	return core.SerializeExtJSON(core.Object(body))
}
