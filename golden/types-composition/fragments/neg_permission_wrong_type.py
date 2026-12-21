"""NEGATIVE — permission value of the wrong type: a bare string, not a list.
Expected: mypy rejects [arg-type]."""
from primebrick_sdk.service_routes import EntityPermissions, EntityRouteDecl


class S:
    async def list(self, query: dict) -> object:
        return []

    async def get(self, uuid: str) -> object:
        return {}

    async def create(self, body: dict) -> object:
        return body

    async def update(self, uuid: str, body: dict) -> object:
        return body

    async def delete(self, uuid: str, version: int, reasons: dict | None = None) -> object:
        return {}

    async def restore(self, uuid: str, version: int, reasons: dict | None = None) -> object:
        return {}


bad = EntityRouteDecl(
    entity_name="customer",
    service=S(),
    permissions=EntityPermissions(list="_authenticated_user"),
)
