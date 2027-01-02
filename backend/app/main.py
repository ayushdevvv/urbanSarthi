from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.api import field_live, admin, agent, alerts, analytics, aqi, auth, aqi_vision, air_intelligence, command_center, ingestion, integrations, mobility, mobile_intelligence, predictions, signals, ticketing, traffic, traffic_detection, transit
from app.core.config import settings
from app.db import engine
from app.dependencies import guard_writes


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Intentionally do not call Base.metadata.create_all() here. All schema changes go
    # through Alembic revision files so deployments and schema versions stay controlled.
    yield
    engine.dispose()


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    description="UrbanSaarthi smart mobility, air-quality, transit and city operations API.",
    lifespan=lifespan,
    openapi_url="/openapi.json" if settings.app_env != "production" or __import__("os").getenv("ENABLE_API_DOCS")=="true" else None,
    docs_url="/docs" if settings.app_env != "production" or __import__("os").getenv("ENABLE_API_DOCS")=="true" else None,
    redoc_url="/redoc" if settings.app_env != "production" or __import__("os").getenv("ENABLE_API_DOCS")=="true" else None,
)

@app.middleware("http")
async def limit_video_uploads(request: Request, call_next):
    # Added before CORS, so that a refusal still carries the headers the website needs to read it.
    if request.method == "POST" and request.url.path.endswith("/traffic-detection/analyze-video"):
        try:
            traffic_detection.refuse_video_early(request)
        except HTTPException as refused:
            return JSONResponse({"detail": refused.detail}, status_code=refused.status_code)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Ingestion-Key", "X-Device-ID", "X-Device-Key", "X-IoT-Admin-Key", "X-Visitor-ID"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Cache-Control", "no-store" if request.url.path.startswith(settings.api_v1_prefix) else "no-cache")
    return response


@app.get("/", tags=["Health"])
def root():
    return {"service": settings.app_name, "status": "running", "version": app.version, "api_prefix": settings.api_v1_prefix}


@app.get("/healthz", tags=["Health"])
def healthz():
    return {"status": "ok"}


@app.get("/readyz", tags=["Health"])
def readyz():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return {"status": "ready", "database": "reachable"}
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"status": "not_ready", "database": "unavailable"})


prefix = settings.api_v1_prefix.rstrip("/")
for route_module in (auth, agent, mobility, traffic, traffic_detection, air_intelligence, aqi, aqi_vision, transit, signals, command_center, alerts, ticketing, analytics, admin, integrations, ingestion, predictions, mobile_intelligence, field_live):
    app.include_router(route_module.router, prefix=prefix, dependencies=[Depends(guard_writes)])
