"""NEGATIVE — the exact sin that motivated this wave: make_service_routes
fed a raw untyped dict instead of the typed ServiceRoutesInput.
Expected: mypy rejects [arg-type]."""
from primebrick_sdk.service_routes import make_service_routes


bad = make_service_routes({
    "info": {"title": "CRM", "version": "1.0.0"},
    "schemas": ["crm"],
    "entities": [],
})
