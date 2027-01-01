module primebrick-fabricspec-testees

go 1.27.5

require (
	github.com/jackc/pgx/v5 v5.9.2
	github.com/michaelsogos/primebrick-decimal-go/v3 v3.0.1
	github.com/michaelsogos/primebrick-v3-core-go/v3 v3.0.0
	github.com/michaelsogos/primebrick-v3-dal-go/v3 v3.0.0
)

require (
	github.com/jackc/pgpassfile v1.0.0 // indirect
	github.com/jackc/pgservicefile v0.0.0-20240606120523-5a60cdf6a761 // indirect
	github.com/jackc/puddle/v2 v2.2.2 // indirect
	golang.org/x/sync v0.17.0 // indirect
	golang.org/x/text v0.29.0 // indirect
)

// measurement against lane state, never published releases — the composite
// path-references the implementation constellation exactly as the rust
// composite does (harness doctrine: the implementation is the input, never
// a copy, never a pinned artifact)
replace github.com/michaelsogos/primebrick-v3-core-go/v3 => ../../../../primebrick-v3-core-go

replace github.com/michaelsogos/primebrick-v3-dal-go/v3 => ../../../../primebrick-v3-dal-go

replace github.com/michaelsogos/primebrick-decimal-go/v3 => ../../../../primebrick-decimal-go
