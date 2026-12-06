"""TFLite 物件辨識（EfficientDet-Lite / Model Maker 格式）"""
import io, zipfile, numpy as np
from PIL import Image

try:
    from ai_edge_litert.interpreter import Interpreter
except ImportError:
    try:
        from tflite_runtime.interpreter import Interpreter
    except ImportError:
        from tensorflow.lite import Interpreter

class Detector:
    def __init__(self, model_path, threshold=0.5):
        self.threshold = threshold
        self.labels = self._read_labels(model_path)
        self.it = Interpreter(model_path=model_path, num_threads=4)
        self.it.allocate_tensors()
        inp = self.it.get_input_details()[0]
        self.in_idx = inp["index"]
        self.in_h, self.in_w = inp["shape"][1], inp["shape"][2]
        self.in_dtype = inp["dtype"]
        outs = self.it.get_output_details()
        # 依形狀辨認輸出：[1,N,4]=框, [1]=數量, 兩個[1,N] 之後用數值判斷哪個是分數
        self.o_boxes = next(o for o in outs if len(o["shape"]) == 3)
        self.o_count = next(o for o in outs if len(o["shape"]) == 1)
        self.o_vec = [o for o in outs if len(o["shape"]) == 2]

    @staticmethod
    def _read_labels(path):
        try:
            with zipfile.ZipFile(path) as z:
                name = next(n for n in z.namelist() if n.endswith(".txt"))
                return z.read(name).decode().split()
        except Exception:
            return []

    def detect(self, jpg_bytes):
        img = Image.open(io.BytesIO(jpg_bytes)).convert("RGB").resize((self.in_w, self.in_h))
        x = np.expand_dims(np.asarray(img, dtype=self.in_dtype), 0)
        self.it.set_tensor(self.in_idx, x)
        self.it.invoke()
        boxes = self.it.get_tensor(self.o_boxes["index"])[0]
        n = int(self.it.get_tensor(self.o_count["index"])[0])
        v0 = self.it.get_tensor(self.o_vec[0]["index"])[0]
        v1 = self.it.get_tensor(self.o_vec[1]["index"])[0]
        # 分數在 0~1 之間且不是整數；類別是整數
        if np.all(np.mod(v0[:n], 1) == 0) and not np.all(np.mod(v1[:n], 1) == 0):
            classes, scores = v0, v1
        else:
            classes, scores = v1, v0
        res = []
        for i in range(n):
            if scores[i] < self.threshold:
                continue
            ymin, xmin, ymax, xmax = [float(min(max(v, 0), 1)) for v in boxes[i]]
            c = int(classes[i])
            res.append({
                "label": self.labels[c] if c < len(self.labels) else str(c),
                "score": round(float(scores[i]), 3),
                "x": xmin, "y": ymin, "w": xmax - xmin, "h": ymax - ymin,
            })
        return res
