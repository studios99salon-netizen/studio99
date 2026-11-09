"""Fetch the exact model versions used by the verifier."""
import hashlib
import sys
from pathlib import Path
from urllib.request import urlopen

SFACE_COMMIT = "ba91a3b91d00d76e86540d4013f944bd6b514e39"
SFACE_URL = f"https://media.githubusercontent.com/media/opencv/opencv_zoo/{SFACE_COMMIT}/models/face_recognition_sface"
MINIFAS_URL = "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights"
MODELS = {
    "landmarker.task": (
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
    ),
    "sface.onnx": (
        f"{SFACE_URL}/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    ),
    "mini-v2.onnx": (
        f"{MINIFAS_URL}/MiniFASNetV2.onnx",
        "b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907",
    ),
    "mini-v1se.onnx": (
        f"{MINIFAS_URL}/MiniFASNetV1SE.onnx",
        "ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676",
    ),
}


def main(directory):
    directory.mkdir(parents=True, exist_ok=True)
    for name, (url, expected) in MODELS.items():
        target = directory / name
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == expected:
            continue
        with urlopen(url, timeout=90) as response:
            data = response.read(64 * 1024 * 1024)
        if hashlib.sha256(data).hexdigest() != expected:
            raise RuntimeError(f"Unexpected SHA-256 for {name}")
        target.write_bytes(data)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
