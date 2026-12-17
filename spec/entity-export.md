# Entity Export Engine

Specification version: 0.1.0

Status: Draft — the golden vector format is frozen (`spec/golden-format.md`)

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** in this document are to be interpreted as described in RFC2119. These words are
normative only when they appear in uppercase.

## 1. Scope

The entity export engine renders entity rows into downloadable documents in
three formats: **csv**, **xlsx**, and **html**. It is driven by the entity's
metadata, never by per-export imperative configuration: the metadata knows,
the export derives.

This chapter is the language-neutral contract for implementations in
TypeScript, Python, C#, and future languages. The TypeScript implementation in
`primebrick-v3-sdk` is the reference implementation, not the owner of the
contract. The executable oracle is `golden/entity-export-engine/vectors.json`.

An implementation conforms to this specification version when it satisfies the
normative requirements in this chapter and passes the conformance vectors under
the comparison rules in §10.

The contract surface is the **end-user observable output**: response status and
headers, exact file bytes for csv and html, and normalized workbook semantics
(sheet structure, cell kinds, typed values, number formats) for xlsx. The xlsx
binary container is deliberately NOT contract surface: any library in any
language may produce the workbook, provided the normalized semantics match.

## 2. Terminology

- **instant** — a physical point in time, independent of any timezone. What the
  platform persists for `datetime` columns.
- **civil date** — a calendar date (year/month/day) with no time-of-day and no
  timezone. A civil date is not an instant and never becomes one.
- **wall-clock components** — the year/month/day/hour/minute/second fields a
  human reads on a clock in a specific timezone.
- **culture** — the request-scoped locale (BCP-47, e.g. `en-GB`, `it-IT`) that
  fills every localized aspect the dev did not pin down.
- **request timezone** — the timezone parameter carried by the export request;
  it is a culture input, never an ambient guess.
- **pattern** — the dev-declared per-column LDML datetime pattern override
  (§7), the layer-2 dev voice over the meta-derived defaults.
- **zone suffix** — the optional `:{...}` trailing segment of a pattern that
  declares WHERE zone conversion happens (§8).

## 3. Surface Doctrines

The three formats are different surfaces with different truths. An
implementation MUST NOT blur them.

1. **csv is a data surface.** Values serialize in canonical machine forms:
   never locale-shaped, never zone-converted, never decorated. The bytes are
   the data. Evidence: `happy/csv-en-gb-canonical-utc`.
2. **xlsx is a typed data surface.** Cells carry native spreadsheet types
   (real dates, real booleans, real numbers) with number formats driving
   display. Textual pre-formatting into strings is forbidden for typed values:
   the file must stay sortable, filterable, re-formattable. Evidence:
   `happy/xlsx-it-it-pattern-numfmt-culture-utc`.
3. **html is a human document.** Values render byte-exact in the request
   culture — grouping, decimal separators, currency placement, month names.
   Evidence: `happy/html-it-it-pattern-culture`.

## 4. Canonical csv Serialization

1. Datetime-family values MUST serialize as ISO-UTC `YYYY-MM-DDTHH:mm:ss.sssZ`
   with exactly three millisecond digits. Naive date-time inputs (no offset
   designator) MUST be read as UTC — the platform's storage zone is UTC by
   construction; process-local interpretation is forbidden. Evidence:
   `happy/csv-en-gb-canonical-utc` — the same instant renders byte-identical
   under every pinned process timezone.
2. Civil-date values MUST serialize as `YYYY-MM-DD` verbatim, never as
   instants. Evidence: `happy/csv-en-gb-canonical-utc`.
3. Booleans MUST serialize lowercase `true`/`false`. Numbers MUST serialize in
   shortest round-trip form (`1234.5`, `100` — never `100.0`). Strings MUST
   pass verbatim always, including values leading with `=`, `+`, `-`, `@`: no
   injection mangling, ever. Null/empty MUST render as the empty cell.
4. The dialect MUST be: UTF-8 BOM once at stream start, RFC 4180 minimal
   quoting (quote only when quote/comma/CR/LF present, embedded quotes
   doubled), CRLF record terminators, and LF/CR-bearing fields always quoted.
   Evidence: `happy/csv-en-gb-quoting`.
5. Unparseable temporal input MUST pass through verbatim — never a hidden
   transformation, never silent corruption.
6. An invalid `file_type` request parameter MUST be refused with a 400
   problem-details response naming the constraint. Evidence:
   `denial/file-type-invalid`.

## 5. Meta-Derived Typing

With zero dev declaration, the export type of every column MUST derive from
the entity metadata alone:

1. `boolean` meta type → typed boolean in xlsx, canonical `true`/`false` in
   csv and html. The canonical form is never localized. Evidence:
   `happy/xlsx-en-gb-table-semantics-utc` and `happy/html-it-it-formatting-escaping`.
2. `date` meta type → civil-date handling in every format: never zone-shifted,
   never a fake midnight. Evidence: `happy/html-it-it-formatting-escaping`.
3. `number` meta type with `uom.kind = "currency"` and a currency-field
   sibling → currency rendering resolved **per-row** from the row's own
   currency value. The decimal width is `max(ISO 4217 minor units of the
   row's currency, the column's physical scale)` — money is the only padded
   surface, because fiscal convention pads there and only there. Evidence:
   `happy/html-it-it-formatting-escaping` — two rows carrying EUR and USD render with
   different currency displays in one export.
4. `number` meta type with `uom.kind = "percent"` → percentage rendering: the
   stored canonical fraction times 100, percent sign suffixed. Evidence:
   `happy/html-it-it-formatting-escaping`.
5. `numeric(p,s)` physical type carries its scale as a fact; the scale feeds
   the precision derivations above.
6. Plain numbers and percentages render with **up to 5 decimal digits, never
   zero-padded** — quality is preserved, noise is never invented. Grouping is
   uniform: the integer part groups every three digits in every locale
   (grouping-always — a deliberate, declared deviation from CLDR
   minimumGroupingDigits). Evidence: `happy/html-it-it-formatting-escaping` — `1234.5`
   renders `1.234,5` in it-IT.
7. Datetime columns whose meta carries a `datetime_iana_toggle` relationship
   render in xlsx/html at the row's own persisted timezone; columns without
   it render at the request timezone. The toggle fires with zero dev
   declaration. Evidence: `happy/xlsx-en-gb-table-semantics-utc`.

## 6. Culture Tables

1. Localized rendering data (month names, grouping/decimal separators,
   currency display and placement, spacing) MUST reproduce the contract bytes
   exactly. The golden vectors are the adjudicator: en-GB September is `Sept`
   (four letters), it-IT currency follows the number with a U+00A0 separator,
   en-GB currency precedes it without space. Evidence:
   `happy/csv-en-gb-pattern-zone-grammar-utc` and `happy/html-it-it-pattern-culture`.
2. Implementations MAY derive culture data from the platform's ICU, from
   probe-derived static tables, or from any other source — the bytes are the
   judge, never the mechanism. Locales outside the measured set are unspecified
   in this version; adding a locale means measuring the reference and extending
   the golden corpus.

## 7. Pattern Override

The dev MAY declare a per-column pattern at `formats.fields.<column>.pattern`.
The pattern is the dev's voice and MUST win over every meta-derived rendering,
in every format, transversally.

### 7.1 Token grammar

The pattern body is a sequence of tokens and literals. The supported token
subset is closed:

```
yyyy  year, 4+ digits           yy    year, 2 digits
MMMM  month, full culture name  MMM   month, short culture name
MM    month, 2 digits           dd    day of month, 2 digits
HH    hour, 2 digits, 24h       mm    minute, 2 digits
ss    second, 2 digits
```

1. Any other ASCII letter inside the pattern body MUST be a construction
   error — letters never pass silently (the typo-guard). Evidence: the
   construction-error family in §9.
2. Punctuation and whitespace pass verbatim as literals.
3. LDML quoting is supported: text inside single quotes is literal content —
   the only way to carry letters that are not tokens (e.g. `'at'`). A doubled
   single quote `''` is a literal apostrophe **inside and outside** quoted
   sections. Unterminated quoted sections MUST be construction errors.
   Evidence: `happy/csv-en-gb-pattern-token-forms-utc` — the rendered value
   carries the apostrophe byte `o'clock`.
4. A pattern carrying no date tokens at all MUST be a construction error.
   Evidence: `denial/pattern-no-tokens`.

### 7.2 Type applicability

1. In this specification version patterns apply to datetime-family columns
   only. A pattern declared on any other column type MUST be a construction
   error. Evidence: `denial/pattern-on-string-column`.
2. On civil-date columns, time tokens (`HH`, `mm`, `ss`) MUST be construction
   errors — a calendar date has no hours and is never a fake midnight.
   Evidence: `denial/pattern-time-token-on-dateonly`.

### 7.3 Pattern rendering per format

1. **csv**: the pattern MUST render byte-exact in the request culture,
   replacing the canonical machine form for that column. Evidence:
   `happy/csv-en-gb-pattern-token-forms-utc`.
2. **html**: same rendering as csv — byte-exact in the request culture.
   Evidence: `happy/html-it-it-pattern-culture`.
3. **xlsx**: cells MUST remain typed dates. The pattern converts to an Excel
   number format by token mapping: `yyyy→yyyy`, `yy→yy`, `MM→mm`, `MMM→mmm`,
   `MMMM→mmmm`, `dd→dd`, `HH→hh`, `mm→mm`, `ss→ss`. Note that LDML month
   (`MM`) and minute (`mm`) both map to the Excel `mm` token — no
   positional conversion logic exists or is needed: Excel itself
   disambiguates month-vs-minute by position at render time, and `hh`
   without an AM/PM designator carries 24h semantics in Excel exactly as
   `HH` does in LDML. Literals consisting only of whitespace and the
   punctuation characters `/ . : -` pass verbatim; any other literal
   MUST be double-quoted the Excel way (embedded quotes doubled). When the pattern carries
   textual month tokens, the number format MUST be culture-pinned with the
   `[$-<culture>]` prefix so the textual month renders in the pinned culture
   for every reader. Evidence: `happy/xlsx-it-it-pattern-numfmt-culture-utc`.

## 8. Zone Grammar

Zone conversion happens ONLY where the dev declares it — no ambient,
arbitrary, or per-export implicit conversion is permitted:

1. **A naked pattern extracts wall-clock components in UTC, always.**
   Evidence: `happy/csv-en-gb-pattern-zone-grammar-utc` — the unconverted
   column carries the UTC clock in every row.
2. `:{<IANA-name>}` — conversion to the declared IANA zone before extraction.
   An invalid IANA name MUST be a construction error. Evidence:
   `denial/pattern-invalid-iana`.
3. `:{+hh:mm}` / `:{-hh:mm}` — conversion by the declared fixed offset.
   Evidence: `happy/csv-en-gb-pattern-offset` (+02:00) and
   `happy/csv-en-gb-pattern-token-forms-utc` (−05:00).
4. `:{iana}` — per-row conversion reading the row's own timezone-field
   sibling, valid only when the column carries the meta-derived toggle; a
   missing row value falls back to the request timezone. Declaring `{iana}`
   without the meta-derived sibling MUST be a construction error. Evidence:
   `happy/csv-en-gb-pattern-zone-grammar-utc` — the same physical instant
   renders `16:30` on the Europe/Rome row and `10:30` on the America/New_York
   row — and `denial/pattern-iana-without-sibling`.
5. A zone suffix on a civil-date column is meaningless and MUST be a
   construction error — a calendar date belongs to no timezone. Evidence:
   `denial/pattern-zone-on-dateonly`.

## 9. Error Contract

1. Every malformed or misapplied pattern MUST be a loud construction error
   surfaced **before the first response byte** — the export is refused, never
   delivered broken or silently degraded. Evidence: the measured denials all
   carry non-200 status with the construction detail naming the column and
   the violation: `denial/pattern-iana-without-sibling`,
   `denial/pattern-time-token-on-dateonly`, `denial/pattern-invalid-iana`,
   `denial/pattern-on-string-column`, `denial/pattern-no-tokens`,
   `denial/pattern-zone-on-dateonly`.
2. Construction-error messages are contract surface: they name the column and
   state the violation in terms of what the dev must fix. The exact bytes are
   adjudicated by the golden vectors.
3. Silent fallbacks are forbidden everywhere in this surface: an
   unimplemented deviation is a conformance failure, never a design option.

## 10. Conformance Vectors

1. The executable oracle is `golden/entity-export-engine/vectors.json`. Cases
   carry scenario inputs (rows, export configuration, probes) and expected
   outcomes (response status, headers, and format-specific body
   representations).
2. csv and html bodies compare byte-exactly after the volatile masking rules
   of the harness (timestamps in file names, ephemera). xlsx bodies compare as
   normalized workbook semantics: sheet names, row structure, per-cell kind,
   value, and number format.
3. Multi-TZ cases MUST pass under every pinned process timezone — rendering
   determinism is part of the contract, not an implementation detail.
4. Denial cases are as contractual as acceptance cases: the refusal behavior
   is part of the surface.

## 11. Non-Goals

1. Numeric pattern overrides (decimal shapes, grouping control, currency
   patterns) are out of scope in version 0.1.0 — they arrive with a later
   version bump of this chapter.
2. Time-of-day columns (meta `format: "time"`) are deliberately underived and
   unspecified: no real consumer exists; they will be designed on evidence.
3. The xlsx binary container format is not contract surface (§1).
4. Sheet templating internals (loop tags, appendix mechanics) are observable
   only through the measured outcomes; their syntax is not normative in this
   version.
