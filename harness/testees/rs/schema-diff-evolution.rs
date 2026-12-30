//! schema-diff-evolution conformance adapter — protocol translation only,
//! zero reimplementation. Thin adapter over the REAL Rust schema-diff
//! machinery (primebrick-dal-pg schema_diff — the port of the reference
//! build-entity-snapshot/compareSnapshots/buildSqlPatchFromMetaDiff
//! pipeline), exercised on the EVOLUTION plane: entity declarations vs a
//! synthetic NON-empty database snapshot document. Per
//! harness/testee-protocol.md schema-diff-evolution-run op: materialize the
//! wire-shaped declaration set, derive the persistence metas, build the
//! entity snapshot, compare against the synthetic database, emit the SQL
//! patch bytes, report the raw outcome — never mask, never judge.
//!
//! The outcome capture mirrors the reference exactly: {diff, patch} with
//! the diff JSON as compare_snapshots produces it and the emission bytes
//! byte-exact. Volatile generatedAt is normalized adapter-side to
//! "NORMALIZED" — the clock is noise, never contract (same doctrine as the
//! reference extraction, which normalizes extraction-side).
//!
//! PORT-GAP NOTE (wave feat-schema-diff-evolution-plane): at mirror-writing
//! time the Rust port exposes compare_snapshots_creation only — the
//! creation plane against an EMPTY database. The general
//! compare_snapshots(entity, database) the evolution plane rides is the
//! port surface this mirror measures into existence: the rs lane implements
//! it, wires this adapter in src/main.rs, measures, and only then registers
//! the surface in build-compliance.ts — measurement before registration,
//! never the reverse (RS-W54 doctrine).
//!
//! Input transport is ext-json: integers arrive as BigInt and numeric
//! facts are accepted in both numeric forms — the re-typing IS the
//! honest mirror of the reference JSON.parse boundary, never a divergence.

use primebrick_core::Value;
use primebrick_dal_pg::meta_derivation::{derive_persistence_meta, materialize_decl};
use primebrick_dal_pg::schema_diff::{build_entity_snapshot, build_sql_patch, compare_snapshots};

fn obj_get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.as_object().and_then(|o| o.get(key))
}

pub fn execute(op: &str, input: &Value) -> Result<Value, String> {
    match op {
        "schema-diff-evolution-run" => {
            let decls: Vec<Value> = obj_get(input, "decls")
                .and_then(|v| v.as_array())
                .map(|a| a.to_vec())
                .unwrap_or_default();
            // the real chain, step per step — the same composition the
            // reference testee drives: materialize+derive per decl, entity
            // snapshot over the meta set, compare vs the synthetic database
            // document, emit the patch.
            let mut metas: Vec<Value> = Vec::new();
            for decl in &decls {
                // the meta flows INSERTION-ORDERED into the snapshot — the
                // reference pipeline never serializes in-memory (serialize_meta
                // key-sorting is the wire-canonical form of the meta surface,
                // never the internal representation: column ordinals and
                // mismatch scan order ride the declaration order).
                match materialize_decl(decl).and_then(|spec| derive_persistence_meta(&spec)) {
                    Ok(meta) => metas.push(meta),
                    Err(err) => {
                        let outcome = Value::object([("thrown".to_string(), Value::string(err.render()))]);
                        return Ok(Value::object([
                            ("k".to_string(), Value::string("schema-diff-evolution-outcome")),
                            ("v".to_string(), outcome),
                        ]));
                    }
                }
            }
            let snap = build_entity_snapshot(&metas).map_err(|e| e.render())?;
            // the synthetic database document: the fixture carries tables/
            // indexes/foreign_keys; the envelope fields are fixed facts of
            // the contract shape, never case data.
            let db_tables = obj_get(input, "database")
                .and_then(|d| obj_get(d, "tables"))
                .cloned()
                .unwrap_or(Value::object([]));
            let db_snap = Value::object([
                ("version".to_string(), Value::Number(1.0)),
                ("generatedAt".to_string(), Value::string("2026-01-01T00:00:00.000Z")),
                ("source".to_string(), Value::string("database")),
                ("capturesDefaults".to_string(), Value::Bool(true)),
                ("tables".to_string(), db_tables),
            ]);
            let diff = compare_snapshots(&snap, &db_snap);
            // volatile normalization — the clock is noise, never contract.
            // OrderedObject is immutable-by-construction here: rebuild the
            // top-level pairs with the normalized stamp (same shape the
            // extraction boundary produces for the reference).
            let diff = match diff {
                Value::Object(obj) => {
                    let mut pairs: Vec<(String, Value)> = Vec::new();
                    for (k, v) in obj.iter() {
                        if k == "generatedAt" {
                            pairs.push(("generatedAt".to_string(), Value::string("NORMALIZED")));
                        } else {
                            pairs.push((k.to_string(), v.clone()));
                        }
                    }
                    Value::object(pairs)
                }
                other => other,
            };
            let patch = build_sql_patch(&snap, &diff);
            let outcome = Value::object([
                ("diff".to_string(), diff),
                ("patch".to_string(), Value::string(patch)),
            ]);
            Ok(Value::object([
                ("k".to_string(), Value::string("schema-diff-evolution-outcome")),
                ("v".to_string(), outcome),
            ]))
        }
        other => Err(format!("unknown op '{other}'")),
    }
}
