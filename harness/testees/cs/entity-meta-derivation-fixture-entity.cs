// entity-meta-derivation-fixture-entity.cs — the attribute-proof fixture
// entity (batch-12 spec): the customer shape declared with the native C#
// attributes, the end-user authoring path proven against the reference
// derivation byte-exactly. The declaration mirrors the spec decl document:
//
//   table probe_customer schema fixture
//   uuid       — key, pgType uuid, authored non-null
//   vat_number — varchar(100), authored non-null, unique
//   notes      — text, authored nullable
//
// The class name IS wire contract: the reference materialization names its
// constructor "FixtureEntity" and the derivation carries entityClassName
// verbatim — byte-equality requires the same simple name here. Property
// names are snake_case per D-CS5 — the member name IS the property key the
// reference decorators receive, no rename layer anywhere.

using PrimeBrick.Dal.Pg;

[Entity("probe_customer", Schema = "fixture")]
internal sealed class FixtureEntity
{
    [Key]
    [Column(SqlName = "uuid", PgType = "uuid", Nullable = false)]
    public string uuid { get; set; } = "";

    [Column(SqlName = "vat_number", PgType = "varchar", Length = 100, Nullable = false)]
    [Unique]
    public string vat_number { get; set; } = "";

    [Column(SqlName = "notes", PgType = "text", Nullable = true)]
    public string? notes { get; set; }
}
