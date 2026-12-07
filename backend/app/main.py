"""FastAPI application entry point."""
from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware

from .api import router, warm_caches
from .db import init_db
from .engine import engine

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
)
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    for attempt in range(30):  # the database may still be starting up
        try:
            await init_db()
            break
        except (OSError, ConnectionError) as e:
            logging.getLogger(__name__).warning("database not ready (%s); retrying", e)
            await asyncio.sleep(2)
    else:
        raise RuntimeError("database unavailable")
    await engine.start()
    warm = asyncio.create_task(warm_caches())
    try:
        yield
    finally:
        warm.cancel()
        await engine.stop()


app = FastAPI(title="ShoalWeb API", version="1.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.include_router(router)
