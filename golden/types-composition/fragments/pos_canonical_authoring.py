"""POSITIVE fragment — the canonical correct brick authoring, fully typed.

This file doubles as the DX documentation of the typed composition layer:
a brick author declares entities as typed constructions, never dicts.
It must typecheck CLEAN against the real sdk contracts — forever.
"""

from primebrick_sdk.service_routes import (
    EntityPermissions,
    EntityRouteDecl,
    EntitySchemas,
    EntitySpec,
    ServiceInfo,
    ServiceRoutesInput,
    ServiceTag,
    make_service_routes,
)

READ_PERMS = ["_authenticated_user"]
WRITE_PERMS = ["_authenticated_admin"]


class CustomersService:
    """Service satisfying the EntityServiceLike protocol — the structural
    contract every entity service implements (the standard entity core:
    list/get/create/update/delete/restore)."""

    async def list(self, query: dict) -> object:
        return {"items": [], "total": 0}

    async def get(self, uuid: str) -> object:
        return {"uuid": uuid}

    async def create(self, body: dict) -> object:
        return body

    async def update(self, uuid: str, body: dict) -> object:
        return body

    async def delete(self, uuid: str, version: int, reasons: dict | None = None) -> object:
        return {"uuid": uuid}

    async def restore(self, uuid: str, version: int, reasons: dict | None = None) -> object:
        return {"uuid": uuid}


def entity_body(raw: object) -> dict:
    """The canonical {entity} write envelope validator — strict, no
    translations sibling (mirror of the BE entityOnlyWriteBody)."""
    body = raw if isinstance(raw, dict) else {}
    return {"entity": body.get("entity") if isinstance(body.get("entity"), dict) else {}}


customer_meta: dict = {
    "entities_ns": "crm",
    "uid": "uuid",
    "table": {},
}

CUSTOMER_ENTITY_DECLS = [
    EntityRouteDecl(
        entity_name="customer",
        service=CustomersService(),
        meta=customer_meta,
        permissions=EntityPermissions(
            meta=READ_PERMS,
            list=READ_PERMS,
            get=READ_PERMS,
            create=WRITE_PERMS,
            update=WRITE_PERMS,
            delete=WRITE_PERMS,
            restore=WRITE_PERMS,
        ),
        schemas=EntitySchemas(create_body=entity_body, update_body=entity_body),
        spec=EntitySpec(tag="customers", label="customer"),
    )
]

route_handler = make_service_routes(
    ServiceRoutesInput(
        info=ServiceInfo(title="CRM", version="1.0.0", description="customer service"),
        schemas=["crm"],
        server_url="http://localhost:3007",
        tags=[ServiceTag(name="customers", description="customer entity")],
        entities=CUSTOMER_ENTITY_DECLS,
        rpc=[],
    )
)
