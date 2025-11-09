from __future__ import annotations

from pathlib import Path
from typing import Iterable

import cv2
import numpy as np
from PIL import Image


ASSET_DIR = Path(__file__).resolve().parent


def _ensure_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)


def _write_blend(path: Path) -> None:
    # Minimal Blender header followed by padding so Blender can at least identify the file.
    header = b"BLENDER-v300" + bytes([0]) + b"RELEASE" + bytes(64)
    path.write_bytes(header)


def _generate_gradient(width: int, height: int, start_rgb: tuple[int, int, int], end_rgb: tuple[int, int, int]) -> Image.Image:
    start = np.array(start_rgb, dtype=np.float32)
    end = np.array(end_rgb, dtype=np.float32)
    gradient = np.zeros((height, width, 3), dtype=np.float32)
    for x in range(width):
        t = x / max(1, width - 1)
        gradient[:, x] = start * (1.0 - t) + end * t
    gradient = np.clip(gradient, 0, 255).astype(np.uint8)
    return Image.fromarray(gradient)


def _create_images(base_dir: Path) -> Iterable[Path]:
    specs = [
        ("palette-city.png", (255, 99, 71), (30, 144, 255)),
        ("studio-lights.png", (255, 215, 0), (199, 21, 133)),
        ("forest-trail.png", (34, 139, 34), (176, 196, 222)),
        ("sunrise-overlook.png", (255, 140, 0), (106, 90, 205)),
        ("noon-plaza.png", (245, 245, 245), (112, 128, 144)),
    ]
    generated: list[Path] = []
    for filename, start, end in specs:
        path = base_dir / filename
        image = _generate_gradient(800, 450, start, end)
        image.save(path, format="PNG")
        generated.append(path)
    return generated


def _create_video(path: Path) -> None:
    width, height = 640, 360
    fps = 24
    frames = 72
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (width, height))

    for index in range(frames):
        t = index / (frames - 1)
        bg = np.zeros((height, width, 3), dtype=np.uint8)
        bg[:, :] = (int(40 + 120 * t), int(30 + 180 * (1 - t)), int(200 * t))
        radius = 40 + int(120 * t)
        center_x = int((0.2 + 0.6 * t) * width)
        center_y = int(height * (0.6 - 0.2 * t))
        color = (int(255 * (1 - t)), int(180 * t), 255)
        cv2.circle(bg, (center_x, center_y), radius, color, thickness=-1)
        writer.write(bg)

    writer.release()


def main() -> None:
    _ensure_dir(ASSET_DIR)
    _write_blend(ASSET_DIR / "demo-scene.blend")
    _create_images(ASSET_DIR)
    _create_video(ASSET_DIR / "motion-preview.mp4")


if __name__ == "__main__":
    main()
