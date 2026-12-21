"""NEGATIVE — camelCase leak: the TS spelling entityName used in python.
Expected: mypy rejects [call-arg] — the leak is caught at authoring time."""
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
    entityName="customer",  # type: ignore[call-arg] removed deliberately — this IS the seeded error
    service=S(),
    permissions=EntityPermissions(list=["_authenticated_user"]),
)
