"""StackOff backend in Python: FastAPI routes, Pydantic validates, Uvicorn serves."""
import hmac
import json
import os
import platform
import re
import sqlite3
import sys
import time
import traceback
from typing import Literal

import fastapi
import pydantic
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.exceptions import HTTPException

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "9106"))
DB_PATH = os.environ.get("DB_PATH", "data/stackoff.db")
WRITE_PASSWORD = os.environ.get("WRITE_PASSWORD", "")
STARTED_AT = time.monotonic()

# The endpoints are async and run the queries on the event loop, one at a time: the single
# connection needs no lock, and each query takes well under a millisecond.
db = sqlite3.connect(DB_PATH, isolation_level=None)  # autocommit, as in the other backends
db.row_factory = sqlite3.Row
db.execute("PRAGMA busy_timeout = 5000")  # six processes share the file: wait, don't fail

STATUSES = ("pending", "shipped", "delivered")
ORDER_COLUMNS = "id, number, customer, total_cents, status, created_by"


class NewOrder(BaseModel):
    # forbid: unknown fields are errors. strict: "100", 10.5 or true is not an integer.
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    customer: str = Field(min_length=1, max_length=80)
    totalCents: int = Field(ge=1, le=100_000_000)
    status: Literal["pending", "shipped", "delivered"] = "pending"


def to_order(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "number": row["number"],
        "customer": row["customer"],
        "totalCents": row["total_cents"],
        "status": row["status"],
        "createdBy": row["created_by"],
    }


def fail(status: int, error: str, fields: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"error": error, "fields": fields} if fields else {"error": error}, status_code=status)


def reject_constant(name: str):
    raise ValueError(f"{name} is not JSON")  # Python's json would accept NaN and Infinity


# The contract lives in contract/openapi.yaml: no generated docs. No slash redirects either,
# they would point outside the /api/python/ prefix the proxy strips.
app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None, redirect_slashes=False)


@app.exception_handler(HTTPException)
async def unknown_route(request: Request, error: HTTPException) -> JSONResponse:
    return fail(404, "not_found") if error.status_code in (404, 405) else fail(error.status_code, "bad_request")


@app.get("/health")
async def health():
    db.execute("SELECT 1")
    return {"status": "ok"}


# @snippet list-orders
@app.get("/orders")
async def list_orders(customer: str = "", status: str | None = None):
    if status is not None and status not in STATUSES:
        return fail(400, "bad_request")
    rows = db.execute(
        f"""SELECT {ORDER_COLUMNS} FROM orders
            WHERE instr(lower(customer), lower(:customer)) > 0
              AND (:status IS NULL OR status = :status)
            ORDER BY id""",
        {"customer": customer, "status": status},
    ).fetchall()
    return [to_order(row) for row in rows]
# @end


# @snippet get-order
@app.get("/orders/{raw_id}")
async def get_order(raw_id: str):
    if not re.fullmatch(r"[1-9][0-9]*", raw_id):
        return fail(400, "bad_request")
    order_id = int(raw_id)
    # SQLite integers stop at 2^63 - 1: a larger id cannot exist.
    row = db.execute(f"SELECT {ORDER_COLUMNS} FROM orders WHERE id = :id", {"id": order_id}).fetchone() if order_id < 2**63 else None
    return to_order(row) if row else fail(404, "not_found")
# @end


# @snippet create-order
def authorized(request: Request) -> bool:
    """Constant-time comparison. With no password configured every write is refused."""
    # Starlette decodes headers as latin-1: encoding back gives the bytes that were sent.
    given = request.headers.get("authorization", "").encode("latin-1")
    return WRITE_PASSWORD != "" and hmac.compare_digest(given, f"Bearer {WRITE_PASSWORD}".encode())


@app.post("/orders")
async def create_order(request: Request):
    if not authorized(request):
        return fail(401, "unauthorized")
    try:
        data = json.loads(await request.body(), parse_constant=reject_constant)
    except ValueError:
        return fail(400, "bad_request")
    if not isinstance(data, dict):
        return fail(400, "bad_request")
    try:
        order = NewOrder.model_validate(data)
    except ValidationError as error:
        return fail(400, "validation", {str(issue["loc"][0]): issue["msg"] for issue in error.errors()})

    (order_id,) = db.execute(
        """INSERT INTO orders (customer, total_cents, status, created_by)
           VALUES (:customer, :totalCents, :status, 'python') RETURNING id""",
        order.model_dump(),
    ).fetchall()[0]
    # Re-read: the order number is set by a database trigger after the insert.
    row = db.execute(f"SELECT {ORDER_COLUMNS} FROM orders WHERE id = :id", {"id": order_id}).fetchone()
    return JSONResponse(to_order(row), status_code=201, headers={"Location": f"/orders/{order_id}"})
# @end


# @snippet customer-stats
@app.get("/stats/customers")
async def customer_stats():
    rows = db.execute(
        """SELECT customer, COUNT(*) AS orders, SUM(total_cents) AS totalCents
           FROM orders GROUP BY customer ORDER BY totalCents DESC, customer"""
    ).fetchall()
    return [dict(row) for row in rows]
# @end


# @snippet memory
# Under systemd (stackoff-*.service) the cgroup counts every process of the service;
# anywhere else fall back to this process's resident memory. Both split it into anonymous
# memory (heap, stacks: freed only when the process ends) and file pages (binaries, libraries,
# the database file: the kernel drops them when memory runs short).
def memory_usage() -> dict:
    try:
        with open("/proc/self/cgroup") as file:
            cgroup = file.read().strip().split("::")[1]
        if re.search(r"/stackoff-[a-z]+\.service\Z", cgroup):
            def read(name: str) -> str:
                with open(f"/sys/fs/cgroup{cgroup}/{name}") as file:
                    return file.read()
            stat = dict(line.split() for line in read("memory.stat").splitlines())
            return {
                "currentBytes": int(read("memory.current")),
                "peakBytes": int(read("memory.peak")),
                "anonBytes": int(stat["anon"]),
                "fileBytes": int(stat["file"]),
                "source": "cgroup",
            }
    except (OSError, IndexError, KeyError, ValueError):
        pass  # not Linux, or cgroup v1: use the process numbers below
    with open("/proc/self/status") as file:
        status = file.read()

    def kib(key: str) -> int:
        return int(re.search(rf"^{key}:\s+(\d+) kB", status, re.MULTILINE).group(1)) * 1024
    return {
        "currentBytes": kib("VmRSS"),
        "peakBytes": kib("VmHWM"),
        "anonBytes": kib("RssAnon"),
        "fileBytes": kib("RssFile"),
        "source": "process",
    }
# @end


@app.get("/info")
async def info():
    return {
        "backend": "python",
        "language": f"Python {sys.version_info.major}.{sys.version_info.minor}",
        "runtime": f"{platform.python_implementation()} {platform.python_version()}",
        "framework": f"FastAPI {fastapi.__version__}, Pydantic {pydantic.VERSION}",
        "server": f"Uvicorn {uvicorn.__version__}",
        "pid": os.getpid(),
        "uptimeSeconds": round(time.monotonic() - STARTED_AT, 2),
        "memory": memory_usage(),
    }


# @snippet server-timing
@app.middleware("http")
async def server_timing(request: Request, call_next):
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        traceback.print_exc()  # details in the log, a generic message to the client
        response = fail(500, "internal")
    response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - start) * 1000:.3f}"
    return response
# @end


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, access_log=False)
