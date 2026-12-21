"""NEGATIVE — entity schemas validator of the wrong shape: create_body must
be a callable, not a dict."""
from primebrick_sdk.service_routes import EntitySchemas


bad = EntitySchemas(create_body={"entity": {}})
