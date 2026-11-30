"""Automatic human facial landmarks (MediaPipe Face Landmarker, 478 points) mapped to the object annotation
schema. No identity recognition: only the visible configuration of eyes and mouth is used.

Model: face_landmarker.task (float16), downloaded to CACHE_DIR/models/ from
https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task
(sha256 64184e22...e0bc9ff at download time, 2026-11-30).

Points returned, in image pixels, using IMAGE left/right (as for objects):
  le, re   eye centres (iris centres)
  ml, mr   mouth corners
  mu, md   upper / lower mouth centre (inner lip midpoints; coincide when the mouth is closed)
  eye_open mean eye openness (lid gap / eye width), face_box [x, y, w, h] from the face oval
"""

import urllib.request

import numpy as np

from .utils import CACHE_DIR

MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/"
             "float16/latest/face_landmarker.task")
MODEL_PATH = CACHE_DIR / "models" / "face_landmarker.task"

# MediaPipe face-mesh indices (subject's right eye appears on the image left in a non-mirrored photo)
IRIS = (468, 473)
EYE = {"a": dict(outer=33, inner=133, top=159, bottom=145), "b": dict(outer=263, inner=362, top=386, bottom=374)}
MOUTH = dict(c1=61, c2=291, up=13, down=14)
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149,
        150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]


class HumanLandmarker:
    def __init__(self, num_faces=4):
        import mediapipe as mp
        from mediapipe.tasks.python import BaseOptions, vision
        if not MODEL_PATH.exists():
            MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
            urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
        self.mp = mp
        opts = vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(MODEL_PATH)),
                                            running_mode=vision.RunningMode.IMAGE, num_faces=num_faces)
        self.det = vision.FaceLandmarker.create_from_options(opts)

    def __call__(self, img):
        """PIL RGB image -> dict for the largest face, or None if no face is found."""
        a = np.ascontiguousarray(np.asarray(img.convert("RGB")))
        res = self.det.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=a))
        if not res.face_landmarks:
            return None
        H, W = a.shape[:2]
        faces = [np.array([[p.x * W, p.y * H] for p in lm]) for lm in res.face_landmarks]
        P = max(faces, key=lambda f: np.ptp(f[:, 0]) * np.ptp(f[:, 1]))
        return points_from_mesh(P, n_faces=len(faces))


def points_from_mesh(P, n_faces=1):
    e1, e2 = P[IRIS[0]], P[IRIS[1]]
    le, re = (e1, e2) if e1[0] <= e2[0] else (e2, e1)
    c1, c2 = P[MOUTH["c1"]], P[MOUTH["c2"]]
    ml, mr = (c1, c2) if c1[0] <= c2[0] else (c2, c1)

    def openness(e):
        return np.linalg.norm(P[e["top"]] - P[e["bottom"]]) / max(np.linalg.norm(P[e["outer"]] - P[e["inner"]]), 1e-6)
    oval = P[OVAL]
    x0, y0 = oval.min(0)
    x1, y1 = oval.max(0)
    return {"le": le.tolist(), "re": re.tolist(), "ml": ml.tolist(), "mr": mr.tolist(),
            "mu": P[MOUTH["up"]].tolist(), "md": P[MOUTH["down"]].tolist(),
            "eye_open": float((openness(EYE["a"]) + openness(EYE["b"])) / 2),
            "face_box": [float(x0), float(y0), float(x1 - x0), float(y1 - y0)], "n_faces": n_faces,
            "mesh": P.tolist()}
