module primebrick-fabricspec-testees

go 1.27.5

require github.com/michaelsogos/primebrick-v3-core-go/v3 v3.0.0

require github.com/michaelsogos/primebrick-v3-dal-go/v3 v3.0.0

require github.com/michaelsogos/primebrick-decimal-go/v3 v3.0.1 // indirect

// measurement against lane state, never published releases — the composite
// path-references the implementation constellation exactly as the rust
// composite does (harness doctrine: the implementation is the input, never
// a copy, never a pinned artifact)
replace github.com/michaelsogos/primebrick-v3-core-go/v3 => ../../../../primebrick-v3-core-go

replace github.com/michaelsogos/primebrick-v3-dal-go/v3 => ../../../../primebrick-v3-dal-go

replace github.com/michaelsogos/primebrick-decimal-go/v3 => ../../../../primebrick-decimal-go
