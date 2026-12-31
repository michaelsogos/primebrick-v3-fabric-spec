// entity-authoring-fixture — the three census entities of the
// entity-authoring-parity surface, declared in the NATIVE Go authoring form
// (D-GO11: struct tags + capability embedding + explicit registration).
// Mirror of the TS reference fixture classes byte-for-byte in capability
// composition and column vocabulary — never a parallel construction.
package main

import (
	"time"

	dal "github.com/michaelsogos/primebrick-v3-dal-go/v3"
)

// customer-full — Auditable+Deletable, the ratified example shape enriched
// with inference coverage (int/decimal/bool/datetime/plain-convention).
type CustomerEntity struct {
	dal.Auditable
	dal.Deletable
	Uuid      string    `pb:"column,key,type=uuid"`
	VatNumber string    `pb:"column,unique,length=100"`
	Notes     *string   `pb:"column,nullable"`
	Label     string    `pb:"column"`
	LineCount int64     `pb:"column"`
	Active    bool      `pb:"column"`
	PlacedAt  time.Time `pb:"column"`
}

// apikey-audit-only — Auditable alone, the hard-delete shape.
type ApiKeyEntity struct {
	dal.Auditable
	Uuid   string `pb:"column,key,type=uuid"`
	Prefix string `pb:"column,length=16"`
}

// telemetry-plain — capability-free composition.
type TelemetryEntity struct {
	dal.EntityBase
	Uuid    string `pb:"column,key,type=uuid"`
	Payload string `pb:"column,type=jsonb"`
}

// registered once at package init — the explicit boot registry of D-GO11.
var parityEntities = map[string]*dal.EntityRegistration{}

func init() {
	parityEntities["customer"] = dal.RegisterEntity(CustomerEntity{}, "customer", "crm")
	parityEntities["apikey"] = dal.RegisterEntity(ApiKeyEntity{}, "api_key", "iam")
	parityEntities["telemetry"] = dal.RegisterEntity(TelemetryEntity{}, "telemetry", "ops")
}
