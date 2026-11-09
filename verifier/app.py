"""Private inference HTTP service. Only the attendance Worker calls it."""
import json
import os
from pathlib import Path
from secrets import compare_digest
from threading import Lock

import numpy as np
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.routing import Route

from engine import Engine, FRAME_COUNT, MOVES, Rejected

MAX_FRAME_BYTES = 75 * 1024
MAX_REFERENCE_BYTES = 2 * 1024 * 1024
MAX_REQUEST_BYTES = 3 * 1024 * 1024
SECRET = os.environ["FACE_VERIFIER_SECRET"]
if len(SECRET) < 32 or not SECRET.isascii():
    raise RuntimeError("Set a random ASCII FACE_VERIFIER_SECRET of at least 32 characters")
AUTH_HEADER = f"Bearer {SECRET}".encode()
ENGINE = Engine(Path(os.environ.get("FACE_MODEL_DIR", "/models")))
LOCK = Lock()


def authorize(request):
    supplied = request.headers.get("authorization", "").encode("utf-8")
    if not compare_digest(supplied, AUTH_HEADER):
        raise HTTPException(403)
    try:
        if int(request.headers.get("content-length", 0)) > MAX_REQUEST_BYTES:
            raise HTTPException(413)
    except ValueError:
        raise HTTPException(400) from None


async def jpeg(upload, limit):
    if not isinstance(upload, UploadFile):
        raise Rejected("A JPEG photo is required.")
    data = await upload.read(limit + 1)
    if not data.startswith(b"\xff\xd8\xff") or len(data) > limit:
        raise Rejected("The camera photo must be a JPEG within the size limit.")
    return data


async def run(check, *args):
    if not LOCK.acquire(blocking=False):
        raise HTTPException(503)
    try:
        return await run_in_threadpool(check, *args)
    finally:
        LOCK.release()


async def enroll(request):
    authorize(request)
    async with request.form(max_files=1, max_fields=0) as form:
        photo = await jpeg(form.get("photo"), MAX_REFERENCE_BYTES)
    return JSONResponse({"embedding": await run(ENGINE.enroll, photo)})


async def verify(request):
    authorize(request)
    async with request.form(max_files=FRAME_COUNT, max_fields=2, max_part_size=4096) as form:
        move = form.get("move")
        uploads = form.getlist("frame")
        if not isinstance(move, str) or move not in MOVES or len(uploads) != FRAME_COUNT:
            raise Rejected("The camera evidence did not match the requested movement.")
        try:
            reference = np.array(json.loads(form.get("reference", "")), dtype=np.float32)
        except (TypeError, ValueError, OverflowError) as exc:
            raise Rejected("The face reference is invalid. Ask your admin to update it.") from exc
        if reference.shape != (128,) or not abs(np.linalg.norm(reference) - 1) < 0.01:
            raise Rejected("The face reference is invalid. Ask your admin to update it.")
        frames = [await jpeg(upload, MAX_FRAME_BYTES) for upload in uploads]
    return JSONResponse({"faceScore": await run(ENGINE.verify, frames, move, reference)})


async def rejected(_request, error):
    return JSONResponse({"error": str(error)}, status_code=422)


app = Starlette(routes=[
    Route("/enroll", enroll, methods=["POST"]),
    Route("/step", verify, methods=["POST"]),
], exception_handlers={Rejected: rejected})
