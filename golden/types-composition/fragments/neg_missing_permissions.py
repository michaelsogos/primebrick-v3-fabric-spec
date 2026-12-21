"""NEGATIVE — required field omitted: EntityRouteDecl without permissions.
Expected: mypy rejects [call-arg]."""
from primebrick_sdk.service_routes import EntityRouteDecl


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


bad = EntityRouteDecl(entity_name="customer", service=S())
