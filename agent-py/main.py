from __future__ import annotations

import json
import logging
import threading
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

import cv2
import faiss
import numpy as np
import open_clip
import torch
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from PIL import Image
from pydantic import BaseModel

logger = logging.getLogger(__name__)

app = FastAPI(title="CreatorFlow Embedding Agent")

MODEL_NAME = "ViT-B-32"
MODEL_PRETRAINED = "openai"
VECTOR_DIM = 512
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

DATA_DIR = Path(__file__).resolve().parent / "_vector_store"
DATA_DIR.mkdir(exist_ok=True)
VECTORS_FILE = DATA_DIR / "vectors.npy"
METADATA_FILE = DATA_DIR / "metadata.json"
THUMB_PREFIX = "creatorflow-thumb-"

IMAGE_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".bmp",
    ".tiff",
    ".tif",
    ".webp",
}

VIDEO_EXTENSIONS = {
    ".mp4",
    ".mov",
    ".avi",
    ".mkv",
    ".webm",
    ".mpg",
    ".mpeg",
}

HUE_BIN_COUNT = 36
HUE_RANGE = (0, 180)
HUE_BIN_EDGES = np.linspace(HUE_RANGE[0], HUE_RANGE[1], HUE_BIN_COUNT + 1)
HUE_BIN_SIZE_DEGREES = 360.0 / HUE_BIN_COUNT


def _hue_bin_mid_degree(index: int) -> float:
    start = HUE_BIN_EDGES[index]
    end = HUE_BIN_EDGES[index + 1]
    return ((start + end) / 2.0) * 2.0


def _is_warm_degree(degree: float) -> bool:
    return degree <= 60.0 or degree >= 300.0


def _is_cool_degree(degree: float) -> bool:
    return 180.0 <= degree <= 260.0


WARM_BIN_MASK = np.array(
    [_is_warm_degree(_hue_bin_mid_degree(idx)) for idx in range(HUE_BIN_COUNT)],
    dtype=bool,
)
COOL_BIN_MASK = np.array(
    [_is_cool_degree(_hue_bin_mid_degree(idx)) for idx in range(HUE_BIN_COUNT)],
    dtype=bool,
)

_CASCADE_PATH = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
FACE_CASCADE = (
    cv2.CascadeClassifier(str(_CASCADE_PATH))
    if _CASCADE_PATH.exists()
    else None
)

model, _, preprocess = open_clip.create_model_and_transforms(
    MODEL_NAME, pretrained=MODEL_PRETRAINED
)
model = model.to(DEVICE)
model.eval()
tokenizer = open_clip.get_tokenizer(MODEL_NAME)


def _resolve_resample_filter() -> int:
    try:
        return Image.Resampling.LANCZOS  # type: ignore[attr-defined]
    except AttributeError:  # pragma: no cover
        return Image.LANCZOS


RESAMPLE_FILTER = _resolve_resample_filter()


class TextEmbeddingRequest(BaseModel):
    text: str


class ImageEmbeddingRequest(BaseModel):
    path: str


class ThumbnailRequest(BaseModel):
    image_path: str
    size: int | None = 256


class IndexMediaRequest(BaseModel):
    path: str
    asset_id: str
    version_id: str


class SearchRequest(BaseModel):
    text: str
    top_k: int = 5


class VectorStore:
    def __init__(self, dim: int) -> None:
        self.dim = dim
        self.index = faiss.IndexFlatIP(dim)
        self.entries: List[Dict[str, Any]] = []
        self._vectors: List[np.ndarray] = []
        self._lock = threading.Lock()
        self._load()

    def _load(self) -> None:
        if METADATA_FILE.exists():
            try:
                with METADATA_FILE.open("r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, list):
                    self.entries = [entry for entry in data if "id" in entry]
            except json.JSONDecodeError as exc:
                logger.warning("Failed to parse metadata store: %s", exc)
                self.entries = []

        if VECTORS_FILE.exists():
            try:
                vectors = np.load(VECTORS_FILE)
                if vectors.ndim == 2 and vectors.shape[1] == self.dim:
                    self._vectors = [vec.astype("float32") for vec in vectors]
                else:
                    logger.warning("Vector store shape mismatch, resetting store")
                    self._vectors = []
            except Exception as exc:  # pragma: no cover - defensive
                logger.warning("Failed to load vectors: %s", exc)
                self._vectors = []

        if self._vectors and len(self._vectors) == len(self.entries):
            stacked = np.stack(self._vectors)
            self.index.add(stacked)
        elif self.entries or self._vectors:
            logger.warning("Vector metadata mismatch, resetting store")
            self.entries = []
            self._vectors = []
            self.index.reset()

    def _persist(self) -> None:
        with METADATA_FILE.open("w", encoding="utf-8") as fh:
            json.dump(self.entries, fh, ensure_ascii=False, indent=2)

        if self._vectors:
            stacked = np.stack(self._vectors)
        else:
            stacked = np.empty((0, self.dim), dtype="float32")
        np.save(VECTORS_FILE, stacked)

    def add_batch(
        self, vectors: Iterable[np.ndarray], metadata: Iterable[Dict[str, Any]]
    ) -> List[str]:
        vectors_list = list(vectors)
        metadata_list = list(metadata)
        if not vectors_list:
            return []
        if len(vectors_list) != len(metadata_list):
            raise ValueError("Vectors and metadata length mismatch")

        ids: List[str] = []
        arr = np.stack([np.asarray(vec, dtype="float32") for vec in vectors_list])
        with self._lock:
            self.index.add(arr)
            for vector, meta in zip(arr, metadata_list):
                vector_id = str(uuid.uuid4())
                ids.append(vector_id)
                self._vectors.append(vector)
                self.entries.append({"id": vector_id, "metadata": meta})
            self._persist()
        return ids

    def search(self, query: np.ndarray, top_k: int) -> List[Dict[str, Any]]:
        if not self.entries:
            return []
        top_k = max(1, min(top_k, len(self.entries)))
        query_arr = np.asarray(query, dtype="float32").reshape(1, self.dim)
        scores, indices = self.index.search(query_arr, top_k)
        results: List[Dict[str, Any]] = []
        for score, idx in zip(scores[0], indices[0]):
            if idx == -1:
                continue
            entry = self.entries[idx]
            results.append(
                {
                    "id": entry["id"],
                    "score": float(score),
                    "metadata": entry.get("metadata", {}),
                }
            )
        return results


vector_store = VectorStore(VECTOR_DIM)


def _detect_face(rgb: np.ndarray) -> bool:
    if FACE_CASCADE is None:
        return False
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    faces = FACE_CASCADE.detectMultiScale(
        gray,
        scaleFactor=1.1,
        minNeighbors=4,
        minSize=(64, 64),
    )
    return len(faces) > 0


def _analyze_frame(rgb: np.ndarray) -> dict[str, Any]:
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    brightness = float(np.mean(hsv[:, :, 2]) / 255.0)
    hue_channel = hsv[:, :, 0]
    counts, _ = np.histogram(hue_channel, bins=HUE_BIN_COUNT, range=HUE_RANGE)
    return {
        "brightness": brightness,
        "counts": counts.astype("float64"),
        "has_face": _detect_face(rgb),
    }


def _summarize_color_metrics(analyses: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, bool]]:
    if not analyses:
        return (
            {
                "mean_brightness": None,
                "warm_ratio": None,
                "cool_ratio": None,
                "temperature": "unknown",
                "hue_histogram": {
                    "bins": [],
                    "bin_size_degrees": HUE_BIN_SIZE_DEGREES,
                    "range": [0, 360],
                },
            },
            {"warm": False, "cool": False, "face": False},
        )

    total_counts = np.zeros(HUE_BIN_COUNT, dtype="float64")
    total_brightness = 0.0
    face_present = False

    for sample in analyses:
        total_counts += sample["counts"]
        total_brightness += sample["brightness"]
        face_present = face_present or bool(sample.get("has_face"))

    hist_sum = float(total_counts.sum())
    if hist_sum > 0:
        normalized = total_counts / hist_sum
    else:
        normalized = np.zeros(HUE_BIN_COUNT, dtype="float64")

    warm_ratio = float(normalized[WARM_BIN_MASK].sum()) if hist_sum > 0 else 0.0
    cool_ratio = float(normalized[COOL_BIN_MASK].sum()) if hist_sum > 0 else 0.0

    temperature = "neutral"
    if warm_ratio > cool_ratio + 0.05:
        temperature = "warm"
    elif cool_ratio > warm_ratio + 0.05:
        temperature = "cool"

    metrics = {
        "mean_brightness": round(total_brightness / len(analyses), 4),
        "warm_ratio": round(warm_ratio, 4),
        "cool_ratio": round(cool_ratio, 4),
        "temperature": temperature,
        "hue_histogram": {
            "bins": [round(float(value), 6) for value in normalized.tolist()],
            "bin_size_degrees": round(HUE_BIN_SIZE_DEGREES, 2),
            "range": [0, 360],
        },
    }

    flags = {
        "warm": temperature == "warm",
        "cool": temperature == "cool",
        "face": face_present,
    }

    return metrics, flags


def _normalize_tensor(tensor: torch.Tensor) -> torch.Tensor:
    norm = tensor.norm(dim=-1, keepdim=True)
    norm = torch.where(norm == 0, torch.ones_like(norm), norm)
    return tensor / norm


def _encode_text(text: str) -> np.ndarray:
    tokens = tokenizer([text]).to(DEVICE)
    with torch.no_grad():
        features = model.encode_text(tokens)
    features = _normalize_tensor(features)
    return features[0].detach().cpu().numpy().astype("float32")


def _encode_image(image: Image.Image) -> np.ndarray:
    processed = preprocess(image).unsqueeze(0).to(DEVICE)
    with torch.no_grad():
        features = model.encode_image(processed)
    features = _normalize_tensor(features)
    return features[0].detach().cpu().numpy().astype("float32")


def _encode_image_path(path: Path) -> np.ndarray:
    try:
        with Image.open(path) as img:
            return _encode_image(img.convert("RGB"))
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="unable to open image") from exc


def _detect_media_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in IMAGE_EXTENSIONS:
        return "image"
    if ext in VIDEO_EXTENSIONS:
        return "video"
    try:
        with Image.open(path) as img:
            img.verify()
        return "image"
    except Exception:  # pragma: no cover
        return "video"


def _process_video_frames(
    path: Path, asset_id: str, version_id: str
) -> Tuple[List[Tuple[np.ndarray, Dict[str, Any]]], List[dict[str, Any]]]:
    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        raise HTTPException(status_code=400, detail="unable to open video")

    fps = capture.get(cv2.CAP_PROP_FPS) or 0.0
    if fps <= 0:
        fps = 1.0
    next_sample_time = 0.0
    frame_index = 0
    vectors: List[Tuple[np.ndarray, Dict[str, Any]]] = []
    analyses: List[dict[str, Any]] = []

    try:
        while True:
            success, frame = capture.read()
            if not success:
                break
            timestamp = frame_index / fps
            if timestamp + 1e-6 >= next_sample_time:
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                analyses.append(_analyze_frame(rgb))
                image = Image.fromarray(rgb)
                vector = _encode_image(image)
                metadata = {
                    "asset_id": asset_id,
                    "version_id": version_id,
                    "path": str(path),
                    "type": "video",
                    "timestamp": timestamp,
                }
                vectors.append((vector, metadata))
                next_sample_time += 1.0
            frame_index += 1
    finally:
        capture.release()

    if not vectors:
        raise HTTPException(status_code=400, detail="no frames extracted")
    return vectors, analyses


def _index_media_sync(payload: IndexMediaRequest) -> Dict[str, Any]:
    media_path = Path(payload.path).expanduser().resolve()
    if not media_path.exists():
        raise HTTPException(status_code=400, detail="media path does not exist")

    media_type = _detect_media_type(media_path)
    analyses: List[dict[str, Any]] = []
    if media_type == "image":
        try:
            with Image.open(media_path) as img:
                image = img.convert("RGB")
                analyses.append(_analyze_frame(np.array(image)))
                vector = _encode_image(image)
        except (OSError, ValueError) as exc:
            raise HTTPException(status_code=400, detail="unable to open image") from exc

        metadata = {
            "asset_id": payload.asset_id,
            "version_id": payload.version_id,
            "path": str(media_path),
            "type": "image",
        }
        vector_ids = vector_store.add_batch([vector], [metadata])
    else:
        vectors_with_meta, analyses = _process_video_frames(
            media_path, payload.asset_id, payload.version_id
        )
        vectors, metadata_list = zip(*vectors_with_meta)
        vector_ids = vector_store.add_batch(list(vectors), list(metadata_list))

    color_metrics, flags = _summarize_color_metrics(analyses)

    return {
        "vector_ids": vector_ids,
        "count": len(vector_ids),
        "media_type": media_type,
        "color_metrics": color_metrics,
        "flags": flags,
    }


def _search_sync(query: np.ndarray, top_k: int) -> List[Dict[str, Any]]:
    return vector_store.search(query, top_k)


@app.get("/health")
async def health_check() -> Dict[str, str]:
    return {"status": "ok"}


@app.post("/embed_text")
async def embed_text(payload: TextEmbeddingRequest) -> Dict[str, List[float]]:
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="text must not be empty")
    vector = await run_in_threadpool(_encode_text, payload.text)
    return {"embedding": vector.tolist()}


@app.post("/embed_image")
async def embed_image(payload: ImageEmbeddingRequest) -> Dict[str, List[float]]:
    image_path = Path(payload.path).expanduser().resolve()
    if not image_path.exists():
        raise HTTPException(status_code=400, detail="image path does not exist")
    vector = await run_in_threadpool(_encode_image_path, image_path)
    return {"embedding": vector.tolist()}


@app.post("/thumbnail")
async def create_thumbnail(payload: ThumbnailRequest) -> Dict[str, str]:
    if payload.size is not None and payload.size <= 0:
        raise HTTPException(status_code=400, detail="size must be positive")

    size = payload.size or 256
    image_path = Path(payload.image_path).expanduser().resolve()
    if not image_path.exists():
        raise HTTPException(status_code=400, detail="image path does not exist")

    try:
        with Image.open(image_path) as img:
            img = img.convert("RGBA")
            img.thumbnail((size, size), RESAMPLE_FILTER)
            temp_dir = Path(tempfile.mkdtemp(prefix=THUMB_PREFIX))
            thumbnail_path = temp_dir / "thumbnail.png"
            img.save(thumbnail_path, format="PNG")
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="unable to process image") from exc

    return {"thumbnail_path": str(thumbnail_path)}


@app.post("/index_media")
async def index_media(payload: IndexMediaRequest) -> Dict[str, Any]:
    result = await run_in_threadpool(_index_media_sync, payload)
    return result


@app.post("/search_knn")
async def search_knn(payload: SearchRequest) -> Dict[str, Any]:
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="text must not be empty")
    if payload.top_k <= 0:
        raise HTTPException(status_code=400, detail="top_k must be positive")

    query_vector = await run_in_threadpool(_encode_text, payload.text)
    results = await run_in_threadpool(_search_sync, query_vector, payload.top_k)
    return {"results": results}


@app.post("/embed_image_vectors")
async def embed_image_vectors(payload: ImageEmbeddingRequest) -> Dict[str, List[float]]:
    """Deprecated alias retained for compatibility."""
    return await embed_image(payload)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8060,
        reload=True,
    )
