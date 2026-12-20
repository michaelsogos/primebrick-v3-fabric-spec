/**
 * iana-pair-fixture — the ONE shared scenario-execution path for the
 * iana-pair-validation behavioral surface. Used by BOTH the golden
 * extractor (tools/extract-iana-pair-validation.ts) and the TS reference
 * testee (harness/testees/ts/iana-pair-testee.ts): if the two paths
 * diverge, calibration fails — drift is condemned by construction.
 *
 * Native ports never read this file: they reimplement the scenario
 * contract documented in harness/testee-protocol.md.
 *
 * The measured unit is the REAL enforcement stack, exactly as wired into
 * every entity router by default:
 *  - core level: `checkEntityFields` (primebrick-v3-core) — the predicate
 *    the FE form binds into zod, presence-based and stateless;
 *  - http level: `entityFieldValidator` (primebrick-v3-sdk) — the
 *    server-side write-envelope enforcement, ValidationError with the
 *    issues array in extra.
 * Both levels consume the SAME served meta — derived from the REAL entity
 * class through `withColumnConstraints` (never hand-authored: the
 * `datetime_iana_toggle` fact is a class binding, authoring it is drift).
 *
 * PURE surface — validation is a pure function of meta × wire entity, no
 * database involved (like the crypto surfaces). Scenario shape:
 *   { op: { kind: "validate", phase: "create"|"update", entity: {...} } }
 * Outcome projection: { core: { issues }, http: { kind, result|error,
 * error_code, issues } } — deterministic strings only, zero volatile
 * content by construction.
 */
import "../../primebrick-dal-v3/node_modules/reflect-metadata/Reflect.js";
import {
  Entity,
  Key,
  Unique,
  Column,
  IanaOf,
  AuditableField,
  AuditableFieldType,
  withColumnConstraints,
  type UUID,
} from "../../primebrick-dal-v3/dist/index.js";
import { checkEntityFields } from "../../primebrick-v3-core/src/index.js";
import { entityFieldValidator } from "../../primebrick-v3-sdk/src/http/entity-field-validator.js";

// ── fixture entity — an appointment-like record: `starts_at` the instant,
//    `starts_at_tz` its IANA zone partner (`@IanaOf` binding, both nullable
//    so every coherence shape is expressible), `title` the display field. ──
@Entity("iana_appointments")
export class IanaAppointmentEntity {
  @Key()
  id!: bigint;

  @Unique()
  uuid!: UUID;

  @Column({ pgType: "varchar", length: 255, nullable: false })
  title!: string;

  @Column({ pgType: "timestamptz", nullable: true })
  starts_at?: Date;

  @IanaOf("starts_at")
  @Column({ pgType: "text", nullable: true })
  starts_at_tz?: string;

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
}

const AUTHORED_META = {
  entity: "iana_appointment",
  translation_key: "iana_appointment",
  entities_ns: "fixture",
  uid: "uuid",
  display_field: "title",
  columns: [
    { key: "title", label_key: "fixture.entities.iana_appointment.fields.title", type: "text", order: 10 },
    { key: "starts_at", label_key: "fixture.entities.iana_appointment.fields.starts_at", type: "datetime", order: 20 },
    { key: "starts_at_tz", label_key: "fixture.entities.iana_appointment.fields.starts_at_tz", type: "text", order: 30 },
  ],
  table: { default_view: "table", default_sort: { key: "updated_at", dir: "desc" }, default_page_size: 25, page_size_options: [25] },
};

/** The REAL served meta — class facts derived, never hand-authored. */
export function servedMeta(): never {
  return withColumnConstraints(structuredClone(AUTHORED_META) as never, IanaAppointmentEntity as never) as never;
}

export interface IanaPairScenario {
  op: {
    kind: "validate";
    phase: "create" | "update";
    entity: Record<string, unknown>;
  };
}

/** Execute one validation scenario through BOTH enforcement levels.
 *  Deterministic by construction — issues are plain string arrays, the
 *  http error shape is the exact ValidationError wire contract. */
export async function executeIanaPairScenario(scenario: IanaPairScenario): Promise<Record<string, unknown>> {
  const meta = servedMeta();
  const partial = scenario.op.phase === "update";
  const entity = scenario.op.entity;

  // ── core level — the raw predicate outcome. ──────────────────────────
  const issues = checkEntityFields(meta as never, entity, { partial } as never) as unknown as {
    path: string; code: string; message: string;
  }[];

  // ── http level — the wired validator envelope/throw shape. ───────────
  const validator = entityFieldValidator(meta as never, { partial } as never);
  let http: Record<string, unknown>;
  try {
    const result = validator({ entity } as never);
    http = { kind: "returned", result };
  } catch (err) {
    const e = err as Error & { internal_code?: string; extra?: { issues?: unknown } };
    http = {
      kind: "thrown",
      error: `${e.name}: ${e.message}`,
      error_code: e.internal_code ?? null,
      issues: e.extra?.issues ?? null,
    };
  }
  return { core: { issues }, http };
}
