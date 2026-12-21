"""NEGATIVE — RPC method outside the closed HTTP vocabulary.
Expected: mypy rejects [arg-type] — "FETCH" is not an RpcMethod."""
from primebrick_sdk.rpc_router import RpcRoute


async def handler(ctx: dict) -> object:
    return {}


bad = RpcRoute("FETCH", "/api/v1/actions/nope", handler)
