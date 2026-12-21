"""NEGATIVE — permission action outside the closed vocabulary.
Expected: mypy rejects [call-arg] — destroy_all is not an EntityAction."""
from primebrick_sdk.service_routes import EntityPermissions


bad = EntityPermissions(destroy_all=["_authenticated_admin"])
