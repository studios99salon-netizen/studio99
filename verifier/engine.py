"""Pixel-based attendance face matching, active liveness and passive PAD."""
from dataclasses import dataclass
from io import BytesIO

import cv2
import mediapipe as mp
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps, UnidentifiedImageError

FRAME_COUNT = 36
MOVE_FRAME = 6
CENTER_FRAME = 28
MOVES = {"blink", "look-left", "look-right", "turn-left", "turn-right", "tilt-left", "tilt-right"}
MATCH_THRESHOLD = 0.45
PAD_THRESHOLD = 0.80


class Rejected(Exception):
    """A failed check with a message suitable for the camera UI."""


def decode(data, enrollment=False):
    try:
        with Image.open(BytesIO(data), formats=["JPEG"]) as photo:
            if min(photo.size) < 160 or max(photo.size) > (4096 if enrollment else 640):
                raise Rejected("Use a clear photo with your whole face in view.")
            if enrollment:
                photo = ImageOps.exif_transpose(photo)
                photo.thumbnail((960, 960))
            return np.array(photo.convert("RGB"))
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise Rejected("Could not read a camera frame. Try again.") from exc


@dataclass
class Signals:
    yaw: float
    roll: float
    pitch: float
    blink_left: float
    blink_right: float
    gaze_left: float
    gaze_right: float

    def neutral(self):
        return (abs(self.yaw) <= 13 and abs(self.roll) <= 13 and abs(self.pitch) <= 20
                and max(self.blink_left, self.blink_right) <= 0.37
                and abs(self.gaze_left - self.gaze_right) <= 0.28)


@dataclass
class Face:
    bbox: np.ndarray
    keypoints: np.ndarray
    signals: Signals


def movement_index(move, observations):
    """Return the frame showing the movement, after a frontal start and before a frontal finish."""
    start = [frame for frame in observations[:MOVE_FRAME] if frame.neutral()]
    if len(start) < 3 or sum(frame.neutral() for frame in observations[-5:]) < 2 or not observations[-1].neutral():
        raise Rejected("Look straight into the camera at the start and end of each step.")
    active = observations[MOVE_FRAME:CENTER_FRAME]
    if move == "blink":
        closed = False
        blinks = []
        open_score = min(0.40, np.median([max(f.blink_left, f.blink_right) for f in start]) + 0.12)
        for index, frame in enumerate(active, MOVE_FRAME):
            if abs(frame.yaw) <= 15 and abs(frame.roll) <= 15 and min(frame.blink_left, frame.blink_right) >= 0.47:
                closed = True
                peak = index
            if max(frame.blink_left, frame.blink_right) <= open_score and closed:
                blinks.append(peak)
                closed = False
        if len(blinks) == 2:
            return blinks[0]
    else:
        direction, side = move.split("-")
        sign = 1 if side == "left" else -1
        if direction == "turn":
            base = np.median([f.yaw for f in start])
            passed = [sign * f.yaw >= 17 and sign * (f.yaw - base) >= 18 and abs(f.roll) <= 16 for f in active]
        elif direction == "tilt":
            base = np.median([f.roll for f in start])
            passed = [-sign * f.roll >= 15 and -sign * (f.roll - base) >= 16 and abs(f.yaw) <= 14 for f in active]
        else:
            def gaze(frame):
                return sign * (frame.gaze_left - frame.gaze_right)
            base = np.median([gaze(f) for f in start])
            passed = [gaze(f) >= 0.24 and gaze(f) - base >= 0.20 and abs(f.yaw) <= 12 and abs(f.roll) <= 12
                      and max(f.blink_left, f.blink_right) <= 0.37 for f in active]
        for i in range(1, len(passed)):
            if passed[i - 1] and passed[i]:
                return i + MOVE_FRAME
    raise Rejected("The requested movement was missed. Try again and follow each prompt as it appears.")


class Engine:
    def __init__(self, models):
        cv2.setNumThreads(1)
        tasks = mp.tasks.vision
        self.landmarker = tasks.FaceLandmarker.create_from_options(tasks.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(
                model_asset_path=str(models / "landmarker.task"), delegate=mp.tasks.BaseOptions.Delegate.CPU,
            ),
            num_faces=2,
            output_face_blendshapes=True,
            output_facial_transformation_matrixes=True,
        ))
        self.matcher = cv2.FaceRecognizerSF.create(str(models / "sface.onnx"), "")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        self.pad_models = [(scale, ort.InferenceSession(
            str(models / filename), sess_options=options, providers=["CPUExecutionProvider"],
        )) for scale, filename in [(2.7, "mini-v2.onnx"), (4.0, "mini-v1se.onnx")]]

    def detect(self, rgb):
        h, w = rgb.shape[:2]
        result = self.landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
        if len(result.face_landmarks) != 1:
            raise Rejected("Keep exactly one face in view and use good lighting.")
        points = np.array([(p.x * w, p.y * h) for p in result.face_landmarks[0][:468]], dtype=np.float32)
        x, y = points.min(axis=0)
        fw, fh = points.max(axis=0) - [x, y]
        if fw < max(w * 0.15, 72) or fh < 85 or x < 0 or y < 0 or x + fw >= w or y + fh >= h:
            raise Rejected("Keep your whole face in view and move a little closer.")
        bbox = np.array([x, y, fw, fh], dtype=np.float32)
        keypoints = np.concatenate(((points[33] + points[133]) / 2, (points[362] + points[263]) / 2,
                                    points[1], points[61], points[291]))
        r = result.facial_transformation_matrixes[0]
        yaw, roll, pitch = np.degrees([
            np.arctan2(r[0, 2], r[2, 2]),
            np.arctan2(r[1, 0], r[0, 0]),
            np.arctan2(-r[1, 2], np.hypot(r[0, 2], r[2, 2])),
        ])
        blend = {entry.category_name: entry.score for entry in result.face_blendshapes[0]}
        signals = Signals(yaw, roll, pitch, blend["eyeBlinkLeft"], blend["eyeBlinkRight"],
                          min(blend["eyeLookOutLeft"], blend["eyeLookInRight"]),
                          min(blend["eyeLookInLeft"], blend["eyeLookOutRight"]))
        return Face(bbox, keypoints, signals)

    def embedding(self, rgb, face):
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        # alignCrop takes the YuNet row format (bbox, five landmarks, confidence).
        features = np.r_[face.bbox, face.keypoints, np.float32(1)].astype(np.float32)
        aligned = self.matcher.alignCrop(bgr, features)
        embedding = self.matcher.feature(aligned).ravel()
        norm = np.linalg.norm(embedding)
        if not np.isfinite(norm) or norm <= 0:
            raise Rejected("Could not read the face clearly. Try again.")
        return embedding / norm

    def live_score(self, rgb, face):
        h, w = rgb.shape[:2]
        x, y, fw, fh = face.bbox
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        scores = []
        for scale, model in self.pad_models:
            factor = min((w - 1) / fw, (h - 1) / fh, scale)
            cw, ch = int(fw * factor), int(fh * factor)
            left = int(np.clip(x + (fw - cw) / 2, 0, w - cw))
            top = int(np.clip(y + (fh - ch) / 2, 0, h - ch))
            crop = cv2.resize(bgr[top:top + ch, left:left + cw], (80, 80))
            # MiniFASNet uses unscaled BGR values and class 1 for live.
            tensor = np.ascontiguousarray(crop.transpose(2, 0, 1)[None], dtype=np.float32)
            logits = model.run(None, {model.get_inputs()[0].name: tensor})[0][0]
            probs = np.exp(logits - np.max(logits))
            scores.append(float(probs[1] / probs.sum()))
        return sum(scores) / len(scores)

    def enroll(self, image):
        rgb = decode(image, enrollment=True)
        face = self.detect(rgb)
        if not face.signals.neutral():
            raise Rejected("Choose a front-facing reference photo with eyes open.")
        return self.embedding(rgb, face).tolist()

    def verify(self, frames, move, reference):
        if len(set(frames)) != FRAME_COUNT:
            raise Rejected("Camera frames repeated. Keep the camera open and try again.")
        images = [decode(data) for data in frames]
        if any(rgb.shape != images[0].shape for rgb in images):
            raise Rejected("Keep your phone in the same orientation for the whole face check.")
        faces = [self.detect(rgb) for rgb in images]
        peak = movement_index(move, [face.signals for face in faces])
        for previous, current in zip(faces, faces[1:]):
            x, y, w, h = previous.bbox
            nx, ny, nw, nh = current.bbox
            offset = np.hypot(nx + nw / 2 - x - w / 2, ny + nh / 2 - y - h / 2)
            if offset > 0.28 * h or not 0.70 <= nw / w <= 1.42 or not 0.70 <= nh / h <= 1.42:
                raise Rejected("Keep your face centered while following each prompt.")
        # Check identity throughout the sequence to catch a face swap between checkpoints.
        for rgb, face in zip(images, faces):
            similarity = float(self.embedding(rgb, face) @ reference)
            if not similarity >= MATCH_THRESHOLD:
                raise Rejected("The camera face did not match your reference. Ask your admin if it needs updating.")
        score = min(self.live_score(images[i], faces[i]) for i in (1, peak, FRAME_COUNT - 1))
        if not score >= PAD_THRESHOLD:
            raise Rejected("The camera feed did not pass the live face check. Use your front camera in good lighting.")
        return score
