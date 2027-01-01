// entity-meta-merge conformance adapter — protocol translation only, zero
// reimplementation. Declares the fixture entities in the go declaration
// vocabulary (mirror of the TS/python fixture classes) and delegates to the
// REAL go WithColumnConstraints. Reports raw outcomes — never masks, never
// judges.
package main

import (
	"fmt"

	core "github.com/michaelsogos/primebrick-v3-core-go/v3"
	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

func mergeFixtureEntity(key string) (dal.EntityDecl, error) {
	auditCols := func() []dal.Column {
		return []dal.Column{
			{Name: "created_at", PgType: "timestamptz", Audit: dal.AuditCreatedAt},
			{Name: "created_by", PgType: "text", Audit: dal.AuditCreatedBy},
			{Name: "updated_at", PgType: "timestamptz", Audit: dal.AuditUpdatedAt},
			{Name: "updated_by", PgType: "text", Audit: dal.AuditUpdatedBy},
			{Name: "version", PgType: "int4", Audit: dal.AuditVersion},
			{Name: "deleted_at", PgType: "timestamptz", Deletable: dal.DeletableDeletedAt, Nullable: true},
			{Name: "deleted_by", PgType: "text", Deletable: dal.DeletableDeletedBy, Nullable: true},
		}
	}
	switch key {
	case "merge_item":
		cols := []dal.Column{
			{Name: "id", PgType: "bigint", Key: true, Nullable: true},
			{Name: "uuid", PgType: "text", Unique: true},
			{Name: "name", PgType: "varchar", Length: intLen(120)},
			{Name: "note", PgType: "text", Nullable: true},
			{Name: "enabled", PgType: "boolean", DefaultSql: "true", HasDefaultSql: true},
		}
		cols = append(cols, auditCols()...)
		return dal.EntityDecl{
			EntityClass: "MergeItemEntity", Table: "merge_items", Schema: "fixture",
			Columns:       cols,
			DomainColumns: cols[2:5],
		}, nil
	case "merge_secured":
		cols := []dal.Column{
			{Name: "id", PgType: "bigint", Key: true, Nullable: true},
			{Name: "uuid", PgType: "text", Unique: true},
			{Name: "name", PgType: "varchar", Length: intLen(120)},
			{Name: "note", PgType: "text", Nullable: true},
			{Name: "secret_note", PgType: "text", Nullable: true, FieldSecured: true},
			{Name: "hot_note", PgType: "text", Nullable: true, FieldSecured: true, SecuredHot: true, PersonalData: true},
		}
		cols = append(cols, auditCols()...)
		// piece 7.5 — the write-once erasure marker lands LAST (injection
		// order is contract).
		cols = append(cols, dal.Column{Name: "anonymized_at", PgType: "timestamptz", Nullable: true, WriteOnce: true, WriteMode: "once"})
		return dal.EntityDecl{
			EntityClass: "MergeSecuredEntity", Table: "merge_secured_items", Schema: "fixture",
			Columns:       cols,
			DomainColumns: cols[2:6],
		}, nil
	case "merge_seq":
		cols := []dal.Column{
			{Name: "id", PgType: "bigint", Key: true, Nullable: true},
			{Name: "uuid", PgType: "text", Unique: true},
			{Name: "name", PgType: "varchar", Length: intLen(120)},
			{Name: "doc_number", PgType: "varchar", Length: intLen(30), Nullable: true,
				Sequence: &dal.SequenceDecl{Pattern: "INV-{seq:5}", Step: 1, Start: 1}},
		}
		cols = append(cols, auditCols()...)
		return dal.EntityDecl{
			EntityClass: "MergeSeqEntity", Table: "merge_seq_items", Schema: "fixture",
			Columns:       cols,
			DomainColumns: cols[2:4],
		}, nil
	case "merge_ref":
		cols := []dal.Column{
			{Name: "id", PgType: "bigint", Key: true, Nullable: true},
			{Name: "uuid", PgType: "text", Unique: true},
			{Name: "name", PgType: "varchar", Length: intLen(120)},
			{Name: "customer_uuid", PgType: "uuid", Nullable: true, RefEntity: "customer"},
			{Name: "local_address_uuid", PgType: "uuid", Nullable: true, RefEntity: "local_address"},
		}
		cols = append(cols, auditCols()...)
		return dal.EntityDecl{
			EntityClass: "MergeRefEntity", Table: "merge_ref_items", Schema: "fixture",
			Columns:       cols,
			DomainColumns: cols[2:5],
		}, nil
	}
	return dal.EntityDecl{}, fmt.Errorf("unknown fixture entity %s", key)
}

func intLen(n int) *int { return &n }

func entityMetaMergeExecute(op string, input core.Value) (core.Value, error) {
	if op != "meta-merge-run" {
		return core.Value{}, fmt.Errorf("unknown op '%s'", op)
	}
	obj, ok := input.AsObject()
	if !ok {
		return core.Value{}, fmt.Errorf("meta-merge input is not an object")
	}
	entityKey := mustStr(obj, "entity")
	decl, err := mergeFixtureEntity(entityKey)
	if err != nil {
		return core.Value{}, err
	}
	authoredV, ok := obj.Get("authored")
	if !ok {
		return core.Value{}, fmt.Errorf("meta-merge input carries no authored fragment")
	}
	authored, isObj := authoredV.AsObject()
	if !isObj {
		return core.Value{}, fmt.Errorf("authored fragment is not an object")
	}

	outcome := core.NewOrderedObject()
	merged, merr := dal.WithColumnConstraints(authored, decl)
	if merr != nil {
		outcome.Set("kind", core.Str("thrown"))
		outcome.Set("error", core.Str("Error: "+merr.Error()))
		outcome.Set("error_code", core.Null())
	} else {
		outcome.Set("kind", core.Str("returned"))
		outcome.Set("result", core.Object(merged))
	}
	kv := core.NewOrderedObject()
	kv.Set("k", core.Str("meta-merge-outcome"))
	kv.Set("v", core.Object(outcome))
	return core.Object(kv), nil
}
