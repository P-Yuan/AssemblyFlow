"""line_tracker_orient_image.py 的「前置設定」：範本搜尋的核心邏輯，以及校準流程（畫線 → 用當下深度建立
位置/距離基準），一路做到建立好 PoseGuide 這個監視器為止（也就是「設定距離基準」之前的所有準備工作）。
只引導左右/上下/離相機遠近，沒有朝向（旋轉）判定——朝向交給虛影讓使用者自己對。

之後的「連續判定」（每幀抓畫面、找範本、算距離、判斷插緊與否的 while 迴圈）在 line_tracker_orient_image.py 裡，
那邊會 import 這裡的常數、類別與函式來用；'y'/'t' 這幾個在迴圈中重新校準的按鍵，也是呼叫這裡的函式。
"""
import time
from collections import deque

import cv2
import numpy as np

__all__ = [
    # 常數
    "FRAME_W", "FRAME_H", "MATCH_THRESHOLD", "TOLERANCE_MM", "TEMPLATE_PADDING", "DEPTH_REGION",
    "DEPTH_HISTORY_FRAMES", "DEPTH_OFFSET_PX", "MIN_TEMPLATE_PX", "SCALES", "MIN_VARIANT_PX",
    "COARSE_DOWN", "COARSE_MIN", "FINE_FACTORS", "FINE_MARGIN", "SUBPIXEL",
    "POS_TOL_MM", "DEPTH_TOL_MM", "GUIDE_VERTICAL", "GUIDE_RELEASE", "GUIDE_LOST_RESET_S",
    "NOT_PRESENT_MM", "GHOST_ALPHA", "TABLET_JPEG_QUALITY", "TABLET_IMAGE_SCALE", "ABSENT_HOLD_S",
    "NEAR_SEARCH_RADIUS_PX", "REF_SAMPLE_FRAMES", "REF_SAMPLE_TIMEOUT_S",
    "ANGLE_LIMIT_DEG", "ANGLE_RELEASE", "VOTE_WINDOW", "VOTE_MIN", "VOTE_FRAC", "MIN_HOLD_S",
    "MAX_SPREAD_DEG", "MIX_FRAC", "GATE_RESULT_BY_POSE", "FLIP", "TEXTURE_WARN",
    # 類別
    "LineTemplate", "AxisMonitor", "PoseGuide", "PresenceTracker",
    # 函式
    "get_region_depth_m", "box_depth_median", "deproject", "distance_mm", "texture_score",
    "subpixel_offset", "make_template", "find_pair", "make_ghost", "draw_ghost", "put_text_plate",
    "capture_line_template", "setup_reference",
]

# ---------------- 沿用原本的參數 ----------------
FRAME_W, FRAME_H = 640, 480
MATCH_THRESHOLD = 0.7        # matchTemplate 相似度門檻。原本的 0.5 太低：在我的模擬背景上，
                             # 物體不存在時最高分也有 0.62～0.66，會被當成「有找到」。
                             # 請看畫面上顯示的分數調整：物體在時的分數要明顯高於物體不在時
TOLERANCE_MM = 0.3          # 兩條線的 3D 距離跟「已插緊」基準差多少 mm 內算插緊
TEMPLATE_PADDING = 10        # 畫線後往外擴幾個像素當範本範圍
DEPTH_REGION = 5             # 查深度時取樣的範圍（像素半徑）
DEPTH_HISTORY_FRAMES = 5     # 深度值在時間軸上取中位數的幀數
DEPTH_OFFSET_PX = 0          # 量距離時，深度取樣點往下偏移幾像素（0 = 與原本相同；
                             # 線在物體邊緣時取樣區域會混到背景，可試著設 6～10 讓取樣點落在物體內側）

# ---------------- 範本搜尋（每幀整張畫面、不依賴上一幀） ----------------
MIN_TEMPLATE_PX = 40         # 範本最小邊長（線太短時，範本太小沒有紋理可比對）
SCALES = tuple(round(float(s), 3) for s in np.arange(0.60, 1.401, 0.05))   # 縮放比例（距離改變時，大小會變）
MIN_VARIANT_PX = 20          # 縮放後的範本短邊至少幾像素（太小的範本在隨機位置也容易湊出高分）
COARSE_DOWN = 0.5            # 粗搜尋先把影像縮小到幾倍（快）；找到候選後回原圖細調
COARSE_MIN = 0.35            # 粗搜尋的分數至少這麼高，才進入細調
FINE_FACTORS = (0.97, 1.0, 1.03)   # 細調時，相對粗搜尋比例的微調
FINE_MARGIN = 12             # 細調的搜尋範圍：範本大小再往外幾像素
SUBPIXEL = True              # 配對位置做次像素內插

# ---------------- 擺放位置引導（把零件引導回「註冊時」的位置與朝向）----------------
POS_TOL_MM = 5.0             # 左右、上下偏離註冊位置超過這個距離（mm），就提示移動。
                              # 依實測調整：x 軸右側（+0~+10mm）資料乾淨，距離誤差 <0.2mm、100% 判定正確；
                              # 左側資料混到 z 飄移、不夠乾淨，無法算出確切拐點，這裡先保守抓右側驗證過的
                              # 範圍以內（5mm），之後重新量到乾淨的左側資料可以再調整
DEPTH_TOL_MM = 6.0           # 離相機的距離與註冊時相差超過這個值（mm），就提示移近或移遠。
                              # 依實測調整：z 軸前後都測到乾淨資料，誤差 ≤0.25mm、正確率 ≥98% 的範圍是
                              # 兩邊各 8mm 以內，取拐點的 70% 留餘裕 ≈ 6mm
GUIDE_VERTICAL = True        # 是否也提示上下移動
GUIDE_RELEASE = 0.5          # 提示出現後，要回到「限制 × 這個比例」以內才解除
GUIDE_LOST_RESET_S = 1.0     # 範本連續抓不到這麼久，左右、上下的提示就清掉（位置未知，不能再用舊的）
NOT_PRESENT_MM = 100.0       # 兩個範本都抓不到，而且離相機的距離跟註冊時差超過這個值（或還沒量到過），
                             # 就判定「零件不在原位」：顯示「未偵測到零件」，並暫停所有數值提示（量到的可能是背景，不可信）
GHOST_ALPHA = 0.55           # 半透明參考影像（註冊時零件的樣子）疊上去的濃度（只用在送給平板的影像）
TABLET_JPEG_QUALITY = 70     # 送給平板的影像的 JPEG 品質（越高越清楚、越吃頻寬）
TABLET_IMAGE_SCALE = 1.0     # 送給平板的影像縮放比例（0.75 可省約四成頻寬）
ABSENT_HOLD_S = 0.5          # 「零件不在原位」的進入與離開，都要連續維持這麼久才切換（避免偶爾一次配對成功或失敗就跳來跳去）
REF_SAMPLE_FRAMES = 5        # setup_reference()：畫完兩條線後，插頭/插座的深度各取幾次樣本平均，當作參考距離
REF_SAMPLE_TIMEOUT_S = 3.0   # 上面取樣最多等幾秒（通常不太需要這麼久，範本剛畫好應該馬上就抓得到）

# ---------------- AxisMonitor 用的穩定度參數（x/y/z 三軸共用同一套規則） ----------------
ANGLE_LIMIT_DEG = 8.0        # AxisMonitor 內部用來換算「量不穩」門檻的參考尺度（見 MAX_SPREAD_DEG），
                              # 跟軸本身的單位無關，不要跟著某一軸的物理意義解讀
ANGLE_RELEASE = 0.5          # 提示出現後，要回到「限制 × 這個比例」以內才解除（進入與解除之間留一段緩衝）
VOTE_WINDOW = 10             # 看最近幾次量測做「多數決」
VOTE_MIN = 6                 # 至少要有幾次量測才開始判斷
VOTE_FRAC = 0.7              # 最近量測中，至少這個比例都超標，才進入提示；都回到範圍內，才解除
MIN_HOLD_S = 1.0             # 提示狀態每次切換後，至少維持幾秒才允許再切換（用時間算，與幀率無關）
MAX_SPREAD_DEG = 4.0         # 最近量測的散布（第 10～90 百分位的距離換算成標準差）超過「這個值 × 這一軸的
                              # 容許值 ÷ ANGLE_LIMIT_DEG」，代表量不穩：暫停提示（見 AxisMonitor.update()）
MIX_FRAC = 0.25              # 最近量測中，同時有這個比例以上「超標」又有這個比例以上「回到範圍內」，
                             # 代表兩種結果交替出現：暫停提示，維持原狀
GATE_RESULT_BY_POSE = True   # 位置偏離註冊時的狀態時，不顯示 OK / NG（偏離時距離的誤差比較大）
FLIP = False                 # 螢幕或眼鏡的左右跟相機畫面相反時設 True
TEXTURE_WARN = 15.0          # 範本紋理強度低於這個值時，註冊時提醒（經驗值，尚未用真實影像驗證）


# ---------------- 深度與幾何工具 ----------------
def get_region_depth_m(depth_map, cx, cy, region=DEPTH_REGION):
    """取 (cx,cy) 附近一小塊區域的深度中位數（公尺），避開洞洞造成的 0 值"""
    h, w = depth_map.shape
    cx, cy = int(round(cx)), int(round(cy))
    y0, y1 = max(0, cy - region), min(h, cy + region + 1)
    x0, x1 = max(0, cx - region), min(w, cx + region + 1)
    patch = depth_map[y0:y1, x0:x1]
    valid = patch[patch > 0]
    return float(np.median(valid)) if valid.size > 0 else 0.0


def box_depth_median(depth_map, box, trim_frac=0.15):
    """範本比對到的整個框內的深度中位數（公尺）：樣本比單點多很多，邊緣深度孔洞不會讓整次量測落空。
    框先各邊內縮 trim_frac，避開最外圈最容易混到背景/孔洞的像素"""
    h, w = depth_map.shape
    x0, y0, x1, y1 = [float(v) for v in box]
    bw, bh = x1 - x0, y1 - y0
    x0, x1 = x0 + trim_frac * bw, x1 - trim_frac * bw
    y0, y1 = y0 + trim_frac * bh, y1 - trim_frac * bh
    ix0, iy0 = max(0, int(round(x0))), max(0, int(round(y0)))
    ix1, iy1 = min(w, int(round(x1))), min(h, int(round(y1)))
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    patch = depth_map[iy0:iy1, ix0:ix1]
    valid = patch[patch > 0]
    return float(np.median(valid)) if valid.size > 0 else 0.0


def deproject(pt, z, intr):
    return np.array([(pt[0] - intr.ppx) / intr.fx * z, (pt[1] - intr.ppy) / intr.fy * z, z])


def distance_mm(p_pt, p_z, s_pt, s_z, intr):
    if p_pt is None or s_pt is None or p_z <= 0 or s_z <= 0:
        return None
    return float(np.linalg.norm(deproject(p_pt, p_z, intr) - deproject(s_pt, s_z, intr))) * 1000.0


def texture_score(tmpl):
    """範本的平均梯度強度；太小代表範本幾乎是一片平的，比對時位置會飄"""
    gx = cv2.Sobel(tmpl, cv2.CV_32F, 1, 0)
    gy = cv2.Sobel(tmpl, cv2.CV_32F, 0, 1)
    return float(np.mean(np.abs(gx)) + np.mean(np.abs(gy)))


def subpixel_offset(res, loc):
    """相似度圖的峰值附近，用拋物線擬合求次像素偏移 (dx, dy)，各限制在 ±0.5 內"""
    x, y = loc
    h, w = res.shape
    dx = dy = 0.0
    if 0 < x < w - 1:
        l, c, r = float(res[y, x - 1]), float(res[y, x]), float(res[y, x + 1])
        den = l - 2 * c + r
        if den < -1e-9:
            dx = max(-0.5, min(0.5, 0.5 * (l - r) / den))
    if 0 < y < h - 1:
        u, c, d = float(res[y - 1, x]), float(res[y, x]), float(res[y + 1, x])
        den = u - 2 * c + d
        if den < -1e-9:
            dy = max(-0.5, min(0.5, 0.5 * (u - d) / den))
    return dx, dy


# ---------------- 範本：每幀整張畫面獨立搜尋 ----------------
class LineTemplate:
    def __init__(self, label, tmpl, mid_off, reg_pt):
        self.label, self.tmpl = label, tmpl
        self.mid_off = np.array(mid_off, float)      # 線中點相對範本中心的偏移
        self.reg_pt = reg_pt                         # 註冊時線中點的位置（只用來在抓不到時當量朝向的備用位置）
        self._cache = {}
        self.reg_frame = None                        # 註冊（畫線確認）當下的彩色畫面，用來製作半透明參考影像
        self.candidate = None                        # 最近一次搜尋的最佳候選 (位置, 分數)；分數沒過門檻時也有，用來在畫面上檢查
        self.last_box = None                          # 最近一次細調比對到的範本框 (x0,y0,x1,y1)，原圖座標；用來取深度（比單點抗孔洞）

    def _variant(self, sc):
        key = round(sc, 3)
        if key not in self._cache:
            h, w = self.tmpl.shape
            nw, nh = int(round(w * sc)), int(round(h * sc))
            if min(nw, nh) < MIN_VARIANT_PX:
                self._cache[key] = None
            else:
                self._cache[key] = cv2.resize(self.tmpl, (nw, nh),
                                              interpolation=cv2.INTER_AREA if sc < 1 else cv2.INTER_LINEAR)
            if len(self._cache) > 200:
                self._cache.pop(next(iter(self._cache)))
        return self._cache[key]

    def find(self, gray, search_box=None):
        """搜尋這個範本。search_box=None（預設）時整張畫面搜尋，不使用任何上一幀的資訊；
        給 search_box=(x0,y0,x1,y1) 時只在這個子區域裡找（見 find_pair()：已知另一個範本的位置時，
        用註冊時兩者的相對位置算出這個範本大概會在哪裡，只在那附近找，減少配對到遠處相似區域的機會）。
        區域太小（裁完連範本都放不下）就當作沒給，退回整張畫面搜尋。
        回傳 (線中點 或 None, 分數, 比例)。分數沒過門檻時回傳 None，但最佳候選仍記在 self.candidate，
        畫面上會用空心圈標出來"""
        self.candidate = None
        self.last_box = None
        ox, oy = 0, 0
        region = gray
        if search_box is not None:
            bx0, by0 = max(0, int(search_box[0])), max(0, int(search_box[1]))
            bx1, by1 = min(gray.shape[1], int(search_box[2])), min(gray.shape[0], int(search_box[3]))
            if bx1 - bx0 >= MIN_TEMPLATE_PX and by1 - by0 >= MIN_TEMPLATE_PX:
                region, ox, oy = gray[by0:by1, bx0:bx1], bx0, by0
        small = cv2.resize(region, None, fx=COARSE_DOWN, fy=COARSE_DOWN, interpolation=cv2.INTER_AREA)
        best = None
        for sc in SCALES:
            t = self._variant(sc)
            if t is None:
                continue
            ts = cv2.resize(t, None, fx=COARSE_DOWN, fy=COARSE_DOWN, interpolation=cv2.INTER_AREA)
            if small.shape[0] < ts.shape[0] or small.shape[1] < ts.shape[1]:
                continue
            res = np.nan_to_num(cv2.matchTemplate(small, ts, cv2.TM_CCOEFF_NORMED), nan=-1.0, posinf=-1.0, neginf=-1.0)
            _, mv, _, ml = cv2.minMaxLoc(res)
            if best is None or mv > best[0]:
                best = (float(mv), (ox + (ml[0] + ts.shape[1] / 2.0) / COARSE_DOWN,
                                     oy + (ml[1] + ts.shape[0] / 2.0) / COARSE_DOWN), sc)
        if best is None or best[0] < COARSE_MIN:
            if best is not None:
                self.candidate = ((best[1][0] + self.mid_off[0] * best[2], best[1][1] + self.mid_off[1] * best[2]), best[0])
            return None, (best[0] if best else 0.0), 0.0

        # 細調：回原圖，只在「這一幀」粗搜尋找到的候選位置附近
        cx, cy, sc0 = best[1][0], best[1][1], best[2]
        fine = None
        for k in FINE_FACTORS:
            sc = sc0 * k
            t = self._variant(sc)
            if t is None:
                continue
            th, tw = t.shape
            x0, y0 = max(0, int(cx - tw / 2 - FINE_MARGIN)), max(0, int(cy - th / 2 - FINE_MARGIN))
            x1, y1 = min(gray.shape[1], int(cx + tw / 2 + FINE_MARGIN)), min(gray.shape[0], int(cy + th / 2 + FINE_MARGIN))
            sub = gray[y0:y1, x0:x1]
            if sub.shape[0] < th or sub.shape[1] < tw:
                continue
            res = np.nan_to_num(cv2.matchTemplate(sub, t, cv2.TM_CCOEFF_NORMED), nan=-1.0, posinf=-1.0, neginf=-1.0)
            _, mv, _, ml = cv2.minMaxLoc(res)
            if fine is None or mv > fine[0]:
                dx, dy = subpixel_offset(res, ml) if SUBPIXEL else (0.0, 0.0)
                box = (x0 + ml[0], y0 + ml[1], x0 + ml[0] + tw, y0 + ml[1] + th)
                fine = (float(mv), (x0 + ml[0] + dx + tw / 2.0, y0 + ml[1] + dy + th / 2.0), sc, box)
        if fine is not None:
            self.candidate = ((fine[1][0] + self.mid_off[0] * fine[2], fine[1][1] + self.mid_off[1] * fine[2]), fine[0])
            self.last_box = fine[3]
        if fine is None or fine[0] < MATCH_THRESHOLD:
            return None, (fine[0] if fine else best[0]), 0.0
        score, center, sc, _box = fine
        return (center[0] + self.mid_off[0] * sc, center[1] + self.mid_off[1] * sc), score, sc


NEAR_SEARCH_RADIUS_PX = 80   # find_pair()：已知一個範本的位置時，另一個範本只在「預期位置」附近
                             # 這個半徑內找，不整張畫面搜尋——配對到遠處剛好相似的區域的機會大幅下降


def _expected_point(found_tr, found_pt, found_scale, other_tr):
    """已知一個範本現在找到的位置／縮放比例，用註冊時兩個範本中點的相對位置，推算另一個範本大概在哪裡
    （兩者的相對位置隨縮放比例等比例變化，縮放比例近似共用同一個，因為兩者通常離相機差不多遠）"""
    dx = (other_tr.reg_pt[0] - found_tr.reg_pt[0]) * found_scale
    dy = (other_tr.reg_pt[1] - found_tr.reg_pt[1]) * found_scale
    return found_pt[0] + dx, found_pt[1] + dy


def find_pair(plug, socket, gray, radius=NEAR_SEARCH_RADIUS_PX):
    """插頭、插座範本比對：先整張畫面找其中一個，找到的話就用註冊時兩者的相對位置，推算另一個
    大概會在哪裡，只在那附近一個小範圍內找。附近找不到（零件可能移動比較多）才退回整張畫面找一次；
    兩個都整張畫面找不到時，行為跟各自呼叫 find(gray) 一樣。回傳 (p_pt, p_score, p_sc, s_pt, s_score, s_sc)"""
    p_pt, p_score, p_sc = plug.find(gray)
    if p_pt is not None:
        ex, ey = _expected_point(plug, p_pt, p_sc, socket)
        box = (ex - radius, ey - radius, ex + radius, ey + radius)
        s_pt, s_score, s_sc = socket.find(gray, box)
        if s_pt is None:
            s_pt, s_score, s_sc = socket.find(gray)
        return p_pt, p_score, p_sc, s_pt, s_score, s_sc

    s_pt, s_score, s_sc = socket.find(gray)
    if s_pt is not None:
        ex, ey = _expected_point(socket, s_pt, s_sc, plug)
        box = (ex - radius, ey - radius, ex + radius, ey + radius)
        p_pt2, p_score2, p_sc2 = plug.find(gray, box)
        if p_pt2 is not None:
            return p_pt2, p_score2, p_sc2, s_pt, s_score, s_sc
    return p_pt, p_score, p_sc, s_pt, s_score, s_sc


def make_template(label, gray, p0, p1):
    """由你畫的線建立範本：以線的中點為中心擷取"""
    (x0, y0), (x1, y1) = p0, p1
    mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    tw = int(max(abs(x1 - x0) + 2 * TEMPLATE_PADDING, MIN_TEMPLATE_PX)) // 2 * 2
    th = int(max(abs(y1 - y0) + 2 * TEMPLATE_PADDING, MIN_TEMPLATE_PX)) // 2 * 2
    tx0 = int(min(max(0, round(mx - tw / 2)), FRAME_W - tw))
    ty0 = int(min(max(0, round(my - th / 2)), FRAME_H - th))
    tmpl = gray[ty0:ty0 + th, tx0:tx0 + tw].copy()
    mid_off = (mx - (tx0 + tw / 2.0), my - (ty0 + th / 2.0))
    return LineTemplate(label, tmpl, mid_off, (mx, my))


class AxisMonitor:
    """追蹤單一軸「目前值與註冊值的差」（角度用度、位置用 mm）。為了不在「要動」與「不用動」之間跳：
      - 多數決：最近 VOTE_WINDOW 次量測中，要有 VOTE_FRAC 以上都超標（或都回到範圍內）才切換
      - 時間保持：每次切換後至少維持 MIN_HOLD_S 秒
      - 量不穩時暫停：最近量測的散布太大、或「超標」與「正常」交替出現時，維持原狀，不亂提示
    state：'ok' / 'pos'（偏正向）/ 'neg'（偏負向）"""

    def __init__(self, limit, release=ANGLE_RELEASE):
        self.limit, self.release = limit, release
        self.win = deque(maxlen=VOTE_WINDOW)
        self.state, self.diff, self.spread = "ok", None, 0.0
        self.stable = True
        self.last_change = 0.0
        self.state, self.diff, self.spread, self.stable = "ok", None, 0.0, True

    def update(self, value, now=None):
        """送入一次量測的偏差值。回傳 True 代表狀態改變了"""
        now = time.time() if now is None else now
        self.win.append(value)
        d = np.array(self.win)
        self.diff = float(np.median(d))
        self.spread = float((np.percentile(d, 90) - np.percentile(d, 10)) / 2.563)   # 高斯分布時等於標準差
        if len(d) < VOTE_MIN:
            return False
        lim_in, lim_out = self.limit, self.limit * self.release
        f_pos, f_neg = float(np.mean(d > lim_in)), float(np.mean(d < -lim_in))
        f_in = float(np.mean(np.abs(d) < lim_out))
        mixed = (f_pos + f_neg) >= MIX_FRAC and f_in >= MIX_FRAC
        # 散布的上限跟著限制值等比例縮放（角度的 MAX_SPREAD_DEG 對應 ANGLE_LIMIT_DEG）
        self.stable = (self.spread <= MAX_SPREAD_DEG * self.limit / ANGLE_LIMIT_DEG) and not mixed
        if not self.stable:
            return False                                   # 量不穩：維持目前狀態
        want = self.state
        pos_ok = f_pos >= VOTE_FRAC and self.diff > lim_in        # 多數超標，而且中位數也超標，才算
        neg_ok = f_neg >= VOTE_FRAC and self.diff < -lim_in
        if self.state == "ok":
            if pos_ok:
                want = "pos"
            elif neg_ok:
                want = "neg"
        else:
            if f_in >= VOTE_FRAC:
                want = "ok"
            elif self.state == "pos" and neg_ok:
                want = "neg"
            elif self.state == "neg" and pos_ok:
                want = "pos"
        if want != self.state and now - self.last_change >= MIN_HOLD_S:
            self.state, self.last_change = want, now
            return True
        return False

    def ready(self):
        """累積的量測夠不夠做判斷（剛開始、或被清空之後，在量測夠多之前，預設的「正常」不能當作證據）"""
        return len(self.win) >= VOTE_MIN

    def settling(self):
        """狀態還沒切回 ok，但最新的偏差已經回到解除範圍內（多數決與保持時間需要一點時間）"""
        return (self.state != "ok" and self.diff is not None
                and abs(self.diff) <= self.limit * self.release)

    def active(self):
        """要不要顯示移動指示：狀態不是 ok，而且偏差還在解除範圍之外"""
        return self.state != "ok" and self.diff is not None and not self.settling()

    def reset(self):
        """清空累積的量測、state 回到 ok（零件被判定「不在原位」時用：舊的量測不該繼續影響之後的判斷）"""
        self.win.clear()
        self.state, self.diff, self.spread, self.stable = "ok", None, 0.0, True
        self.last_change = 0.0


class PoseGuide:
    """把零件引導回「註冊時」的位置（左右、上下、離相機遠近）。朝向判定已經拿掉，不提供旋轉提示。
    做法：註冊時記下兩條線中點的畫面位置，以及零件那一面的距離 ref_z。
    之後每次量測，把「現在找到的兩個位置（用現在的距離換成 3D）」減去「註冊時的兩個位置（用註冊時的距離換成 3D）」，
    得到零件在相機座標系下的平移量 dx（右為正）、dy（下為正）；dz = 現在的距離 − 註冊時的距離（遠為正）。
    左右、上下需要兩個範本都抓到；距離只需要深度，範本抓不到時照常提示"""

    def __init__(self, ref_z, reg_plug, reg_sock):
        self.ref_z = ref_z if (ref_z is not None and ref_z > 0) else None
        self.reg = (reg_plug, reg_sock)
        self.mx, self.my = AxisMonitor(POS_TOL_MM, GUIDE_RELEASE), AxisMonitor(POS_TOL_MM, GUIDE_RELEASE)
        self.mz = AxisMonitor(DEPTH_TOL_MM, GUIDE_RELEASE)
        self.dx = self.dy = self.dz = None
        self.lost_since = None
        self.invalid = 0

    def update(self, z_now, p_pt, s_pt, intr, now=None):
        now = time.time() if now is None else now
        if self.ref_z is None or z_now is None or z_now <= 0:
            self.invalid += 1
            return
        self.invalid = 0
        self.dz = (z_now - self.ref_z) * 1000.0
        self.mz.update(self.dz, now)
        if p_pt is not None and s_pt is not None:
            self.lost_since = None
            now3 = [deproject(p_pt, z_now, intr), deproject(s_pt, z_now, intr)]
            ref3 = [deproject(self.reg[0], self.ref_z, intr), deproject(self.reg[1], self.ref_z, intr)]
            d = np.mean([a - b for a, b in zip(now3, ref3)], axis=0) * 1000.0
            self.dx, self.dy = float(d[0]), float(d[1])
            self.mx.update(self.dx, now)
            if GUIDE_VERTICAL:
                self.my.update(self.dy, now)
        else:
            self.lost_since = self.lost_since if self.lost_since is not None else now
            if now - self.lost_since >= GUIDE_LOST_RESET_S:
                self.mx.reset()
                self.my.reset()
                self.dx = self.dy = None

    def reset_all(self):
        """零件不在原位時：清掉所有軸的狀態，等它回來再重新判斷"""
        for _, m in self.monitors():
            m.reset()
        self.dx = self.dy = self.dz = None
        self.lost_since = None

    def monitors(self):
        return [("x", self.mx), ("y", self.my), ("z", self.mz)]

    def instructions(self):
        """目前要顯示的移動指示，依「偏差 ÷ 限制」由大到小排列。
        每項：(軸, 英文, 中文, 偏差÷限制, 結構化資料)；結構化資料是相機座標系下的方向與數量，給平板模擬器之類的輸出用"""
        out = []

        def amt5(v, unit):
            return f"{max(5, round(abs(v) / 5) * 5):.0f} {unit}"

        for axis, m in self.monitors():
            if not m.active():
                continue
            v = m.diff
            if axis == "x":
                right = v > 0                      # 零件在目標的右邊 → 要往左移
                if FLIP:
                    right = not right
                direction = "left" if right else "right"
                en = f"move the part {direction.upper()} (~{amt5(v, 'mm')})"
                zh = f"請把零件往{'左' if right else '右'}移約 {amt5(v, 'mm')}"
            elif axis == "y":
                direction = "up" if v > 0 else "down"
                en = f"move the part {direction.upper()} (~{amt5(v, 'mm')})"
                zh = f"請把零件往{'上' if v > 0 else '下'}移約 {amt5(v, 'mm')}"
            else:
                direction = "toward_camera" if v > 0 else "away_from_camera"
                en = f"move the part {'CLOSER to' if v > 0 else 'AWAY from'} the camera (~{amt5(v, 'mm')})"
                zh = f"請把零件{'移近' if v > 0 else '移遠'}相機約 {amt5(v, 'mm')}"
            out.append((axis, en, zh, abs(v) / m.limit,
                        {"axis": axis, "direction_cam": direction, "amount": round(abs(v), 1), "unit": "mm"}))
        out.sort(key=lambda t: -t[3])
        return out

    def ready(self, need_xy=True):
        """各軸累積的量測都夠了嗎？不夠的時候，預設的「正常」不能當作證據，不可以判定 OK / NG"""
        if self.ref_z is not None and self.invalid <= 30:
            if not self.mz.ready():
                return False
            if need_xy and not (self.mx.ready() and (self.my.ready() or not GUIDE_VERTICAL)):
                return False
        return True

    def settling(self):
        return any(m.settling() for _, m in self.monitors())

    def aligned(self):
        return all(m.state == "ok" for _, m in self.monitors())


class PresenceTracker:
    """判斷零件是不是「不在原位」：兩個範本都抓不到、而且量測區域裡也不像零件，才算不在。
    進入與離開都要連續維持 ABSENT_HOLD_S 秒才切換，所以偶爾一次配對成功、或偶爾一次抓不到，畫面不會跳來跳去"""

    def __init__(self, hold=ABSENT_HOLD_S):
        self.hold = hold
        self.absent = False
        self._since = None

    def update(self, both_missing, region_ok, now=None):
        now = time.time() if now is None else now
        looks_absent = bool(both_missing and not region_ok)
        if looks_absent != self.absent:
            self._since = now if self._since is None else self._since
            if now - self._since >= self.hold:
                self.absent, self._since = looks_absent, None
        else:
            self._since = None
        return self.absent


def make_ghost(frame, plug, socket, region_box):
    """半透明參考影像（虛影）：註冊當下的畫面，裁出涵蓋兩個範本與量測區域的一塊。回傳 (x0, y0, x1, y1, 影像) 或 None"""
    if frame is None:
        return None
    rects = []
    for tr in (plug, socket):
        h, w = tr.tmpl.shape
        cx, cy = tr.reg_pt
        rects.append((cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0))
    if region_box is not None:
        rects.append(tuple(float(v) for v in region_box))
    x0, y0 = max(0, int(min(r[0] for r in rects) - 12)), max(0, int(min(r[1] for r in rects) - 12))
    x1, y1 = min(FRAME_W, int(max(r[2] for r in rects) + 12)), min(FRAME_H, int(max(r[3] for r in rects) + 12))
    if x1 - x0 < 20 or y1 - y0 < 20:
        return None
    return (x0, y0, x1, y1, frame[y0:y1, x0:x1].copy())


def draw_ghost(img, ghost, alpha=GHOST_ALPHA):
    """把註冊時零件的樣子半透明地疊在原來的位置：使用者把真的零件對上去（位置、遠近、方向一次都看得到）"""
    x0, y0, x1, y1, patch = ghost
    roi = img[y0:y1, x0:x1]
    if roi.shape != patch.shape:
        return
    img[y0:y1, x0:x1] = cv2.addWeighted(roi, 1.0 - alpha, patch, alpha, 0)
    cv2.rectangle(img, (x0, y0), (x1, y1), (255, 255, 0), 1)


def put_text_plate(img, text, org, color=(255, 255, 255), scale=0.5):
    """在深色底板上寫字，任何背景都看得清楚"""
    (tw, th), base = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
    x, y = org
    cv2.rectangle(img, (x - 3, y - th - 4), (x + tw + 3, y + base + 2), (0, 0, 0), -1)
    cv2.putText(img, text, (x, y), cv2.FONT_HERSHEY_SIMPLEX, scale, color, 1, cv2.LINE_AA)


# ---------------- 校準流程：畫線 → 框角度區域 → 量基準姿態 ----------------
line_points = []
_dragging = False


def _draw_line(event, x, y, flags, param):
    global _dragging, line_points
    x = min(max(x, 0), FRAME_W - 1)
    y = min(max(y, 0), FRAME_H - 1)
    if event == cv2.EVENT_LBUTTONDOWN:
        _dragging = True
        line_points = [(x, y), (x, y)]
    elif event == cv2.EVENT_MOUSEMOVE and _dragging:
        line_points[1] = (x, y)
    elif event == cv2.EVENT_LBUTTONUP:
        _dragging = False
        line_points[1] = (x, y)


def capture_line_template(grab, pipeline, label):
    """跳出視窗讓你在物體邊緣上畫一條線，回傳範本。grab 是取一幀 (彩色, 深度公尺, 內參) 的函式，
    pipeline 只在按 'q' 離開時用來停止相機"""
    global line_points
    line_points = []
    win = f"Draw line on {label} edge - drag, press c to confirm"
    cv2.namedWindow(win)
    cv2.setMouseCallback(win, _draw_line)
    print(f"請用滑鼠在【{label}】的邊緣上拖曳畫一條線，畫好後按 'c' 確認（輸入法請切到英文）")
    while True:
        g = grab()
        if not g:
            continue
        frame = g[0]
        disp = frame.copy()
        if len(line_points) == 2:
            cv2.line(disp, line_points[0], line_points[1], (0, 255, 0), 2)
            (lx1, ly1), (lx2, ly2) = line_points
            mx, my = (lx1 + lx2) / 2, (ly1 + ly2) / 2
            tw = max(abs(lx2 - lx1) + 2 * TEMPLATE_PADDING, MIN_TEMPLATE_PX)
            th = max(abs(ly2 - ly1) + 2 * TEMPLATE_PADDING, MIN_TEMPLATE_PX)
            cv2.rectangle(disp, (int(mx - tw / 2), int(my - th / 2)), (int(mx + tw / 2), int(my + th / 2)),
                          (255, 0, 0), 1)      # 藍框：實際會被擷取當範本的範圍
        cv2.imshow(win, disp)
        key = cv2.waitKey(1) & 0xFF
        if 65 <= key <= 90:
            key += 32
        if key == ord('c') and len(line_points) == 2 and line_points[0] != line_points[1]:
            break
        if key == ord('q'):
            pipeline.stop()
            cv2.destroyAllWindows()
            raise SystemExit
    cv2.destroyWindow(win)
    tr = make_template(label, cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), line_points[0], line_points[1])
    tr.reg_frame = frame.copy()
    ts = texture_score(tr.tmpl)
    cv2.imshow(f"Template: {label}", tr.tmpl)
    cv2.waitKey(1)
    print(f"【{label}】範本已擷取，尺寸 {tr.tmpl.shape[1]}x{tr.tmpl.shape[0]}，紋理強度 {ts:.1f}"
          + ("  ⚠ 紋理很少（大部分是平坦的白色），位置容易飄，建議重畫、讓範本包含明顯的邊緣" if ts < TEXTURE_WARN else ""))
    return tr


def setup_reference(grab, plug, socket):
    """畫完兩條線後，直接用這一刻的深度建立位置/距離基準：不用另外框朝向區域、不用使用者配合等待——
    插頭、插座各自的深度，用跟即時追蹤一樣的方式（整張畫面找一次範本、取範本框內深度中位數）取樣幾次，
    平均起來當作 ref_z。回傳 PoseGuide（只引導左右/上下/遠近，沒有朝向/旋轉提示）"""
    pz_list, sz_list, t0 = [], [], time.time()
    while (len(pz_list) < REF_SAMPLE_FRAMES or len(sz_list) < REF_SAMPLE_FRAMES) \
            and time.time() - t0 < REF_SAMPLE_TIMEOUT_S:
        g = grab()
        if not g:
            continue
        img, dm, _it = g
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        p_pt, _, _ = plug.find(gray)
        if p_pt is not None and plug.last_box is not None:
            pz = box_depth_median(dm, plug.last_box)
            if pz > 0:
                pz_list.append(pz)
        s_pt, _, _ = socket.find(gray)
        if s_pt is not None and socket.last_box is not None:
            sz = box_depth_median(dm, socket.last_box)
            if sz > 0:
                sz_list.append(sz)
    if len(pz_list) < 3 or len(sz_list) < 3:
        print("量不到零件離相機的距離：插頭或插座範本抓不到，或深度有大片空洞。位置提示停用，請按 't' 重新畫線")
        return PoseGuide(None, plug.reg_pt, socket.reg_pt)
    ref_z = float(np.median(pz_list + sz_list))
    print(f"基準距離已記下：離相機 {ref_z * 1000:.0f} mm；之後會把零件引導回這個位置")
    return PoseGuide(ref_z, plug.reg_pt, socket.reg_pt)
