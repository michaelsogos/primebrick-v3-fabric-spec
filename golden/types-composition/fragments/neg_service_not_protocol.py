"""NEGATIVE — the service does not satisfy the EntityServiceLike protocol.
Expected: mypy rejects [arg-type]."""
from primebrick_sdk.service_routes import EntityPermissions, EntityRouteDecl


class NotAService:
    """No list/get/create/update — structurally not an entity service."""


bad = EntityRouteDecl(
    entity_name="customer",
    service=NotAService(),
    permissions=EntityPermissions(list=["_authenticated_user"]),
)
