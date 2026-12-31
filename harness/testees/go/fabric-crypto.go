// fabric-crypto.go — thin fabric-crypto adapter (plan GO-W04): decode the
// harness inputs, delegate to the REAL implementation in
// primebrick-v3-core-go, report outcomes verbatim. Zero judgment here —
// the exact mirror of the rs adapter shape:
//   - derive exercises the converted DeriveMessageKey directly;
//   - seal is harness instrumentation (fixed iv never exists in the product
//     API) — composed from stdlib primitives plus the converted ext-json
//     wire assembly, exactly like the rs adapter composes crate primitives;
//   - open exercises the converted OpenEnvelope end-to-end.
package main

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"math/big"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
)

func fabricCryptoExecute(op string, input core.Value) (core.Value, error) {
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("%s input is not an object", op)
	}
	switch op {
	case "derive":
		partA, err := strOf(obj, "partA")
		if err != nil {
			return core.Value{}, err
		}
		partB, err := strOf(obj, "partB")
		if err != nil {
			return core.Value{}, err
		}
		generation, err := numericOf(obj, "generation")
		if err != nil {
			return core.Value{}, err
		}
		key := core.DeriveMessageKey(partA, partB, generation)
		return kvOut("hex", hex.EncodeToString(key)), nil

	case "seal":
		key, err := hexOf(obj, "key_hex")
		if err != nil {
			return core.Value{}, err
		}
		iv, err := hexOf(obj, "iv_hex")
		if err != nil {
			return core.Value{}, err
		}
		generation, err := numericOf(obj, "generation")
		if err != nil {
			return core.Value{}, err
		}
		plaintext, err := strOf(obj, "plaintext")
		if err != nil {
			return core.Value{}, err
		}
		sealed, err := sealFixedIV(key, iv, []byte(plaintext))
		if err != nil {
			return core.Value{}, err
		}
		// wire assembly through the converted ext-json codec — contractual
		// key order enc/gen/iv/data, integer counters as bigint wire values,
		// unpadded base64url byte-exact with the reference.
		wire := core.NewOrderedObject()
		wire.Set("enc", core.BigInt(big.NewInt(core.EnvelopeMarker)))
		wire.Set("gen", core.BigInt(big.NewInt(generation)))
		wire.Set("iv", core.Str(base64.RawURLEncoding.EncodeToString(iv)))
		wire.Set("data", core.Str(base64.RawURLEncoding.EncodeToString(sealed)))
		return kvOut("wire", core.SerializeExtJSON(core.Object(wire))), nil

	case "open":
		wire, err := strOf(obj, "wire")
		if err != nil {
			return core.Value{}, err
		}
		parsed, err := core.ParseExtJSON(wire)
		if err != nil {
			return core.Value{}, fmt.Errorf("wire does not parse: %v", err)
		}
		tree, ok := parsed.AsObject()
		if !ok {
			return core.Value{}, fmt.Errorf("wire is not an object")
		}
		encV, _ := tree.Get("enc")
		genV, _ := tree.Get("gen")
		ivV, _ := tree.Get("iv")
		dataV, _ := tree.Get("data")
		enc, ok := numericValue(encV)
		if !ok {
			return core.Value{}, fmt.Errorf("enc missing or not numeric")
		}
		gen, ok := numericValue(genV)
		if !ok {
			return core.Value{}, fmt.Errorf("gen missing or not numeric")
		}
		ivs, _ := ivV.AsString()
		datas, _ := dataV.AsString()
		envelope := core.MessageEnvelope{Enc: enc, Gen: gen, IV: ivs, Data: datas}

		keys := map[int64][]byte{}
		if keysV, ok := obj.Get("keys"); ok {
			if keysObj, ok := keysV.AsObject(); ok {
				for i := 0; i < keysObj.Len(); i++ {
					genStr, hexV := keysObj.At(i)
					var genID int64
					if _, err := fmt.Sscan(genStr, &genID); err != nil {
						continue
					}
					if hexS, ok := hexV.AsString(); ok {
						if k, err := hex.DecodeString(hexS); err == nil {
							keys[genID] = k
						}
					}
				}
			}
		}
		resolver := func(generation int64) []byte { return keys[generation] }
		opened, err := core.OpenEnvelope(envelope, resolver)
		if err != nil {
			return core.Value{}, err
		}
		frame := core.NewOrderedObject()
		frame.Set("p", opened.Payload)
		h := core.NewOrderedObject()
		for _, hp := range opened.Headers {
			h.Set(hp.Key, core.Str(hp.Value))
		}
		frame.Set("h", core.Object(h))
		return kvOut("wire", core.SerializeExtJSON(core.Object(frame))), nil

	default:
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
}

// sealFixedIV — harness instrumentation: fixed-iv AES-256-GCM. Never
// product surface: the product API draws a fresh random nonce internally;
// the fixed iv exists only so the wire bytes can be compared exactly
// against the golden vectors.
func sealFixedIV(key, iv, plaintext []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("bad key: %v", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(iv) != gcm.NonceSize() {
		return nil, fmt.Errorf("iv is not %d bytes", gcm.NonceSize())
	}
	return gcm.Seal(nil, iv, plaintext, nil), nil
}

func kvOut(kind, v string) core.Value {
	out := core.NewOrderedObject()
	out.Set("k", core.Str(kind))
	out.Set("v", core.Str(v))
	return core.Object(out)
}

func strOf(obj *core.OrderedObject, key string) (string, error) {
	v, ok := obj.Get(key)
	if !ok {
		return "", fmt.Errorf("%s missing", key)
	}
	s, ok := v.AsString()
	if !ok {
		return "", fmt.Errorf("%s is not a string", key)
	}
	return s, nil
}

func hexOf(obj *core.OrderedObject, key string) ([]byte, error) {
	s, err := strOf(obj, key)
	if err != nil {
		return nil, err
	}
	b, err := hex.DecodeString(s)
	if err != nil {
		return nil, fmt.Errorf("%s undecodable: %v", key, err)
	}
	return b, nil
}

func numericOf(obj *core.OrderedObject, key string) (int64, error) {
	v, ok := obj.Get(key)
	if !ok {
		return 0, fmt.Errorf("%s missing", key)
	}
	n, ok := numericValue(v)
	if !ok {
		return 0, fmt.Errorf("%s is not numeric", key)
	}
	return n, nil
}

// numericValue — numeric coercion at the harness seam: the protocol parse
// materializes integers as BigInt; generations are small counters in the
// int64 domain.
func numericValue(v core.Value) (int64, bool) {
	if bi, ok := v.AsBigInt(); ok {
		if bi.IsInt64() {
			return bi.Int64(), true
		}
		return 0, false
	}
	if f, ok := v.AsNumber(); ok && f == float64(int64(f)) {
		return int64(f), true
	}
	return 0, false
}
