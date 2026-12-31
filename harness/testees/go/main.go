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
	var input any

	parsed, parseErr := core.ParseExtJSON(line)
	if parseErr == nil {
		if req, ok := parsed.(*core.OrderedObject); ok {
			if v, ok := req.Get("id"); ok {
				if s, isStr := v.(string); isStr {
					id = s
				}
			}
			if v, ok := req.Get("op"); ok {
				if s, isStr := v.(string); isStr {
					op = s
				}
			}
			if v, ok := req.Get("input"); ok {
				input = v
			}
		}
	}

	var output any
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
func guardedDispatch(adapter, op string, input any) (output any, outErr error) {
	defer func() {
		if r := recover(); r != nil {
			output = nil
			outErr = fmt.Errorf("panic: %v", r)
		}
	}()
	return dispatch(adapter, op, input)
}

func dispatch(adapter, op string, input any) (any, error) {
	switch adapter {
	case "ext-json":
		return extJSONExecute(op, input)
	default:
		return nil, fmt.Errorf("unknown adapter '%s'", adapter)
	}
}

func respond(id string, output any, outErr error) string {
	body := core.NewOrderedObject()
	body.Set("id", id)
	if outErr != nil {
		body.Set("ok", false)
		body.Set("error", outErr.Error())
	} else {
		body.Set("ok", true)
		body.Set("output", output)
	}
	return core.SerializeExtJSON(body)
}
