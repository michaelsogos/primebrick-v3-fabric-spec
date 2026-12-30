/**
 * meta-merge-fixture — fixture entities + authored fragments for the
 * entity-meta-merge surface (W1): the wire meta is a MERGE — authored UX
 * fragment + class-derived facts through `withColumnConstraints`.
 * Pure function extraction (no live PG): the input pair is
 * (authored fragment, fixture entity key); native ports redeclare the
 * same fixture entities in their own declaration vocabulary and run
 * their merge machinery — outcomes are byte-compared.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  FieldSecured,
  SequenceField,
  Ref,
  AuditableField,
  DeletableField,
  AuditableFieldType,
  DeletableFieldType,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { withColumnConstraints } from "../../primebrick-dal-v3/dist/meta/column-constraints.js";
import type { EntityMeta } from "../../primebrick-v3-core/src/entity-meta.ts";
import { describeValue } from "./read-fixture.ts";
import { maskWriteVolatileDeep } from "./write-fixture.ts";

// ── fixture entity A — the canonical audit+deletable family, three domain
// columns with constraint variety: length-bound varchar, plain text nullable,
// boolean with constant default. Mirrors the boilerplate test_item shape. ──
@Entity("merge_items")
export class MergeItemEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 120, nullable: false })
  name!: string;
  @Column({ pgType: "text", nullable: true })
  note?: string;
  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  enabled!: boolean;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

// ── fixture entity B — the canonical family plus the FLE vocabulary (W-META.1):
// a COLD secured text column (ciphertext at rest, no query power) and a HOT
// secured personal-data text column (RAM-indexed, query power intact). The
// merge must serve the class facts (secured/hot always explicit, personal_data
// marker) and enforce the cold query-power contract byte-exactly. ──────────
@Entity("merge_secured_items")
export class MergeSecuredEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 120, nullable: false })
  name!: string;
  @Column({ pgType: "text", nullable: true })
  note?: string;
  @FieldSecured()
  @Column({ pgType: "text", nullable: true })
  secret_note?: string;
  @FieldSecured({ hot: true, personal_data: true })
  @Column({ pgType: "text", nullable: true })
  hot_note?: string;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

// ── fixture entity C — the canonical family plus a sequence-bound varchar
// column (W-SEQDER.1): the mirror of the production authoring shape (crm
// customer_entity.ts:52-54). The merge must serve the derived facts —
// format:"sequence", system_generated:true, seq.uuid/seq.name deterministic
// — fuse the authored surface half (modes/default_mode/allow_create) UNDER
// the bound identity, and refuse every hand-authored restatement. ────────
@Entity("merge_seq_items")
export class MergeSeqEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 120, nullable: false })
  name!: string;
  @SequenceField({ pattern: "INV-{seq:5}", step: 1n, start: 1n })
  @Column({ pgType: "varchar", length: 30, nullable: true })
  doc_number?: string;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

// ── fixture entity D — the canonical family plus two @Ref-declared uuid
// columns (residuo root 18 — depends_on cascade): the declaration path the
// @Ref doc nominates for domain FK display refs. `customer_uuid` is the
// cascade parent, `local_address_uuid` the dependent column a brick author
// scopes with authored `depends_on`. The merge must derive type:"ref" +
// ref.entity from the class facts on both, and preserve the authored
// depends_on verbatim — derived facts and authored cascade facts coexist
// on the same column, never stomp each other. ────────────────────────────
@Entity("merge_ref_items")
export class MergeRefEntity {
  @Key()
  id!: bigint;
  @Unique()
  uuid!: UUID;
  @Column({ pgType: "varchar", length: 120, nullable: false })
  name!: string;
  @Column({ pgType: "uuid", nullable: true })
  @Ref("customer")
  customer_uuid?: string;
  @Column({ pgType: "uuid", nullable: true })
  @Ref("local_address")
  local_address_uuid?: string;
  @AuditableField(AuditableFieldType.CREATED_AT)
  created_at!: Date;
  @AuditableField(AuditableFieldType.CREATED_BY)
  created_by!: string;
  @AuditableField(AuditableFieldType.UPDATED_AT)
  updated_at!: Date;
  @AuditableField(AuditableFieldType.UPDATED_BY)
  updated_by!: string;
  @AuditableField(AuditableFieldType.VERSION)
  version!: bigint;
  @DeletableField(DeletableFieldType.DELETED_AT)
  deleted_at?: Date;
  @DeletableField(DeletableFieldType.DELETED_BY)
  deleted_by?: string;
}

export const FIXTURE_ENTITIES = {
  merge_item: MergeItemEntity,
  merge_secured: MergeSecuredEntity,
  merge_seq: MergeSeqEntity,
  merge_ref: MergeRefEntity,
} as const;
export type FixtureEntityKey = keyof typeof FIXTURE_ENTITIES;

export interface MergeScenario {
  /** fixture entity key — the class is NOT serialized; native ports mirror
   *  the declaration in their own vocabulary. */
  entity: FixtureEntityKey;
  /** the authored UX fragment exactly as a brick author writes it. */
  authored: Record<string, unknown>;
}

export function executeMergeScenario(scenario: MergeScenario): Record<string, unknown> {
  try {
    const entityClass = FIXTURE_ENTITIES[scenario.entity];
    if (!entityClass) throw new Error(`unknown fixture entity ${scenario.entity}`);
    const merged = withColumnConstraints(scenario.authored as never, entityClass);
    return { kind: "returned", result: maskWriteVolatileDeep(describeValue(merged)) };
  } catch (err) {
    const e = err as Error & { code?: string };
    return { kind: "thrown", error: `${e.name}: ${e.message}`, error_code: e.code ?? null };
  }
}

/** Canonical authored fragment builders — shared so extractor and testees
 *  reference identical shapes. */
export const FRAG = {
  basic: (): Record<string, unknown> => ({
    entity: "merge_item",
    translation_key: "merge_item",
    entities_ns: "fixture",
    uid: "uuid",
    display_field: "name",
    columns: [
      { key: "name", label_key: "fixture.entities.merge_item.fields.name", type: "text", order: 10 },
      { key: "note", label_key: "fixture.entities.merge_item.fields.note", type: "text", order: 20 },
      { key: "enabled", label_key: "fixture.entities.merge_item.fields.enabled", type: "boolean", order: 30 },
    ],
    table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [10, 25, 50] },
  }),
};
