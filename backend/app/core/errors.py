import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError, OperationalError

log = logging.getLogger("modai")


class AppError(Exception):
    status_code = 400
    code = "bad_request"

    def __init__(self, message: str, *, code: str | None = None, status_code: int | None = None):
        super().__init__(message)
        self.message = message
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code


class NotFound(AppError):
    status_code = 404
    code = "not_found"


class Forbidden(AppError):
    status_code = 403
    code = "forbidden"


class Unauthorized(AppError):
    status_code = 401
    code = "unauthorized"


class Conflict(AppError):
    status_code = 409
    code = "conflict"


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError):
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(DBAPIError)
    async def _database(request: Request, exc: DBAPIError):
        """Name the two setup problems an operator can fix; anything else is an ordinary 500."""
        state = getattr(exc.orig, "sqlstate", None)
        if isinstance(exc, OperationalError) and state is None:  # never reached the server
            code, message = "database_unavailable", "The database can't be reached. Ask your administrator to check it."
        elif state == "42P01":  # undefined table
            from starlette.concurrency import run_in_threadpool

            from app.core.schema import upgrade_quietly

            if await run_in_threadpool(upgrade_quietly):
                message = "modAI has just updated its database. Please try again."
                return JSONResponse(status_code=503, headers={"Retry-After": "1"}, content={"error": {"code": "database_updated", "message": message}})
            code, message = "database_not_ready", "The database is missing tables this version of modAI needs. Ask your administrator to run the migrations."
        else:
            return await _unhandled(request, exc)
        log.error(code, exc_info=exc, extra={"path": request.url.path})
        return JSONResponse(status_code=503, content={"error": {"code": code, "message": message}})

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.error("unhandled error", exc_info=exc, extra={"path": request.url.path})
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "internal_error", "message": "Something went wrong."}},
        )
