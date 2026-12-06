"""
D435 深度判定（把 vision/line_tracker_orient_image.py 的連續判定搬過來，給 server.py 用）

流程：
  - server.py 在平板按下「判定」、而且這一步有 outputJointCheck 時，把 state["judging"] 設為 True
  - 這裡的迴圈（在主執行緒跑，因為 OpenCV 視窗要在主執行緒）看到開始判定，就載入這一步的基準：
      outputJointCheck 裡的 plugLine / socketLine / seatedDistanceMm / toleranceMm，加上 snapshot
      那張註冊時的彩色畫面（用來擷取兩個範本）。snapshot 圖檔要放在 uploads_dir（見 README）。
      距離基準（左右/上下/遠近的位置提示要用）沒辦法從靜態的 snapshot 量到，第一次用到這一步時，
      會在相機已經連著的狀態下現場補量一次（零件那時候擺的位置就當基準）；找不到 snapshot 圖檔時，
      才改成在電腦端的視窗現場畫線、建立位置基準（插緊基準要在視窗按 s）
  - 每幀找範本、量位置，把「怎麼移動」或「插緊與否」送到平板（send_fn），已插緊且穩定 SEATED_HOLD_S 秒才送 ok=True
  - 同時把「即時畫面疊上註冊時的半透明參考影像（虛影）+ 目標十字」編碼成 JPEG，約每秒 10 張送給平板
    （send_frame_fn，同 vision/line_tracker_orient_image.py 的 --tablet 影像模式），顯示在平板畫面左下角的
    小視窗（平板自己的鏡頭畫面照常顯示），讓使用者能直接看著虛影把零件對上去，不用只靠文字猜方向
  - 真正跳下一步由 server.py 決定：深度 ok + 平板畫面辨識到產出零件

只引導左右/上下/離相機遠近，沒有朝向（旋轉）判定——朝向交給虛影讓使用者自己對，不會因為量角度的區域
不穩定（常因為範本配對跳動、或框到的面不夠平整而量不到/量錯）卡在「請旋轉零件」。

核心演算法全部 import 自 vision/pose_setup.py（server.py 會把 vision 資料夾加進 sys.path）。
電腦端視窗按鍵：s 存目前距離為插緊基準 / r 清除插緊基準 / t 這一步重新畫線設定 / q 離開
"""
import base64
import os
import time
from collections import deque

import cv2
import numpy as np

from pose_setup import *      # noqa: F401,F403  常數、類別、函式（見 vision/pose_setup.py）

SEATED_HOLD_S = 0.5     # 插緊判定要連續維持幾秒，才回報 ok
HEARTBEAT_S = 1.0       # 內容沒變時，每隔幾秒再送一次
MIN_INTERVAL_S = 0.1    # 內容有變時，兩次送出至少相隔幾秒
FRAME_INTERVAL_S = 0.1  # 送給平板的虛影畫面，兩張之間至少相隔幾秒（0.1 = 每秒最多 10 張，同 tablet_bridge_image.py）
WINDOW = "Depth check (D435)"

# ---- 提示文字對應（沿用早期 tablet_bridge_image.py 的對應）----
USER_VIEW = "facing"    # "same" = 使用者與相機看同一方向；"facing" = 面對相機（左右、遠近相反）
DIRECTION_MAP = {
    "left":                          ("left",  "往左移約 {n} mm"),
    "right":                         ("right", "往右移約 {n} mm"),
    "up":                            ("none",  "往上抬約 {n} mm"),
    "down":                          ("none",  "往下放約 {n} mm"),
    "toward_camera":                 ("down",  "往後拉，遠離相機約 {n} mm"),
    "away_from_camera":              ("up",    "往前推，靠近相機約 {n} mm"),
    "turn_right_side_toward_camera": ("cw",    "順時針轉約 {n} 度（從上往下看）"),
    "turn_left_side_toward_camera":  ("ccw",   "逆時針轉約 {n} 度（從上往下看）"),
}
STATE_HINTS = {
    "aligned":    ("none", "已到位", True),
    "confirming": ("none", "請將手移開零件，系統判定中", False),
    "absent":     ("none", "未偵測到零件，請將零件按照虛擬影像擺置正確位置", False),
    "unmatched":  ("none", "未偵測到零件，請將零件按照虛擬影像擺置正確位置", False),
}


def _n5(v):
    return max(5, int(round(abs(float(v)) / 5.0)) * 5)


def to_hint(state, instr=None, result=None):
    """(state, 指示, 插緊結果) → 平板訊息 (direction, text, ok)"""
    if state == "adjust" and instr:
        item = instr[0][4]
        d = item["direction_cam"]
        if USER_VIEW == "facing":
            d = {"left": "right", "right": "left", "toward_camera": "away_from_camera",
                 "away_from_camera": "toward_camera"}.get(d, d)
        direction, template = DIRECTION_MAP[d]
        return direction, template.format(n=_n5(item["amount"])), False
    if state == "aligned" and result is not None:
        ok, text = result
        return "none", text, ok
    return STATE_HINTS.get(state, ("none", "", False))


# ---------------- 基準：從步驟 JSON + 快照建立 ----------------
def load_registration(jc, uploads_dir):
    """用 outputJointCheck 建立基準（plugLine、socketLine、refDistanceMm、seatedDistanceMm、toleranceMm
    都直接讀步驟 JSON，不用使用者在平板或電腦端重新畫線）。回傳 (reg, 錯誤訊息)

    範本要從 snapshot 那張截圖擷取：照片都放在 uploads_dir（見 README），直接照檔名找。
    refDistanceMm 是舊版網站存下來的距離基準，有的話直接拿來用；沒有的話 ref_z 先回傳 None——
    snapshot 是靜態圖片，沒有深度資料可以量，距離基準要等 DepthJudge._activate() 連到即時相機後
    現場補量一次（零件那時候擺的位置就當基準）"""
    snap = jc.get("snapshot") or {}
    names = [n for n in (snap.get("fileName"), os.path.basename(snap.get("url") or "")) if n]
    path = next((os.path.join(uploads_dir, n) for n in names if os.path.isfile(os.path.join(uploads_dir, n))), None)
    if path is None:
        return None, f"找不到快照圖檔 {names[0] if names else '(未指定)'}（請放到 {uploads_dir}）"
    img, src_desc = cv2.imread(path), os.path.basename(path)
    if img is None:
        return None, f"快照圖檔讀不到：{src_desc}"
    fw, fh = jc.get("frameWidth") or img.shape[1], jc.get("frameHeight") or img.shape[0]
    if img.shape[1] != FRAME_W or img.shape[0] != FRAME_H:
        img = cv2.resize(img, (FRAME_W, FRAME_H), interpolation=cv2.INTER_AREA)
    sx, sy = FRAME_W / float(fw), FRAME_H / float(fh)
    pt = lambda p: (float(p[0]) * sx, float(p[1]) * sy)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    try:
        plug = make_template("plug top edge", gray, *[pt(p) for p in jc["plugLine"]])
        sock = make_template("socket top edge", gray, *[pt(p) for p in jc["socketLine"]])
    except (KeyError, TypeError, ValueError) as e:
        return None, f"outputJointCheck 缺少畫線資料：{e}"
    plug.reg_frame = sock.reg_frame = img
    ref_z = jc.get("refDistanceMm")
    ghost = make_ghost(img, plug, sock, None)  # 半透明參考影像，疊在送給平板的畫面上引導對位
    print(f"已從步驟 JSON 載入深度基準（快照 {src_desc}）")
    return {"plug": plug, "socket": sock, "ghost": ghost, "ref_z": (ref_z / 1000.0) if ref_z else None,
            "seated": jc.get("seatedDistanceMm"), "tol": jc.get("toleranceMm") or TOLERANCE_MM}, None


def register_interactive(grab, pipeline, jc):
    """沒有快照時：在電腦端視窗現場畫線、建立位置基準（零件要先擺在正確位置）"""
    try:
        cv2.destroyWindow(WINDOW)
    except cv2.error:
        pass
    print("步驟1: 在插頭上緣畫線")
    plug = capture_line_template(grab, pipeline, "plug top edge")
    print("步驟2: 在插座上緣畫線")
    sock = capture_line_template(grab, pipeline, "socket top edge")
    guide = setup_reference(grab, plug, sock)
    ghost = make_ghost(sock.reg_frame, plug, sock, None)
    print("基準設定完成。零件插緊時，在深度視窗按 s 存插緊基準")
    return {"plug": plug, "socket": sock, "ghost": ghost, "ref_z": guide.ref_z,
            "seated": None, "tol": jc.get("toleranceMm") or TOLERANCE_MM}


# ---------------- 一次判定（從按下判定到結束）----------------
class Session:
    def __init__(self, reg):
        self.reg = reg
        self.plug, self.sock = reg["plug"], reg["socket"]
        self.ghost = reg.get("ghost")
        self.guide = PoseGuide(reg["ref_z"], self.plug.reg_pt, self.sock.reg_pt)
        self.presence, self.region_ok, self.was_absent = PresenceTracker(), True, False
        self.plug_hist, self.sock_hist = deque(maxlen=DEPTH_HISTORY_FRAMES), deque(maxlen=DEPTH_HISTORY_FRAMES)
        self.ok_since = None
        self.dist, self.gate = None, True

    def have_ref(self):
        return self.guide.ref_z is not None

    def process(self, img, depth_m, intr, want_frame=False):
        """處理一幀。回傳 (direction, text, ok, 除錯畫面, 送給平板的虛影畫面 base64 jpeg 或 None)"""
        guide = self.guide
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        p_pt, p_score, p_sc, s_pt, s_score, s_sc = find_pair(self.plug, self.sock, gray)

        both_missing = p_pt is None and s_pt is None
        have_ref = self.have_ref()
        # 零件在不在原位：兩個範本都抓不到、而且最近一次量到的距離也離註冊時太遠，才算「不在原位」
        self.region_ok = guide.dz is None or abs(guide.dz) <= NOT_PRESENT_MM
        absent = have_ref and self.presence.update(both_missing, self.region_ok)
        if absent and not self.was_absent:
            guide.reset_all()
        self.was_absent = absent

        dist = None
        if p_pt is not None and s_pt is not None:
            po, so = (p_pt[0], p_pt[1] + DEPTH_OFFSET_PX), (s_pt[0], s_pt[1] + DEPTH_OFFSET_PX)
            pz = box_depth_median(depth_m, self.plug.last_box) if self.plug.last_box is not None else get_region_depth_m(depth_m, *po)
            sz = box_depth_median(depth_m, self.sock.last_box) if self.sock.last_box is not None else get_region_depth_m(depth_m, *so)
            if pz > 0:
                self.plug_hist.append(pz)
            if sz > 0:
                self.sock_hist.append(sz)
            pz_s = float(np.median(self.plug_hist)) if self.plug_hist else 0.0
            sz_s = float(np.median(self.sock_hist)) if self.sock_hist else 0.0
            dist = distance_mm(po, pz_s, so, sz_s, intr)
            if have_ref and not absent and pz_s > 0 and sz_s > 0:
                guide.update((pz_s + sz_s) / 2.0, p_pt, s_pt, intr)
        self.dist = dist

        instr = [] if (absent or not have_ref) else guide.instructions()
        settling = have_ref and not absent and guide.settling()
        warming = (have_ref and not absent and not instr and not settling
                   and not guide.ready(need_xy=(p_pt is not None and s_pt is not None)))
        self.gate = (bool(instr) or settling or absent or warming) and GATE_RESULT_BY_POSE

        result, seated, tol = None, self.reg["seated"], self.reg["tol"]
        if absent:
            b_state = "absent"
        elif instr:
            b_state = "adjust"
        elif settling or warming:
            b_state = "confirming"
        elif both_missing or dist is None:
            b_state = "unmatched"
        else:
            b_state = "aligned"
            if seated is None:
                result = (False, f"已到位，尚未設定插緊基準（距離 {dist:.0f} mm，電腦端按 s）")
            else:
                diff = dist - seated
                ok = diff <= tol
                result = (ok, f"{'OK 已插緊' if ok else 'NG 未插緊，請再插入一點'}（差 {diff:+.1f} mm）")

        # 插緊要連續維持一段時間才算數
        now = time.time()
        if result is not None and result[0]:
            self.ok_since = self.ok_since or now
            if now - self.ok_since < SEATED_HOLD_S:
                result = (False, "OK 已插緊，確認中…")
        else:
            self.ok_since = None
        direction, text, ok = to_hint(b_state, instr, result)

        # ---- 電腦端除錯畫面 ----
        disp = img.copy()
        for tr in (self.plug, self.sock):
            cv2.drawMarker(disp, (int(tr.reg_pt[0]), int(tr.reg_pt[1])), (255, 255, 0), cv2.MARKER_CROSS, 18, 1)
        for tr, pt, sc, col in ((self.plug, p_pt, p_score, (0, 255, 0)), (self.sock, s_pt, s_score, (255, 0, 255))):
            if pt is not None:
                cv2.circle(disp, (int(pt[0]), int(pt[1])), 5, col, -1)
                cv2.putText(disp, f"{tr.label.split()[0]} {sc:.2f}", (int(pt[0]) + 8, int(pt[1])),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1)
        dxs = lambda v: "-" if v is None else f"{v:+.0f}"
        put_text_plate(disp, f"[{b_state}] dist={'-' if dist is None else f'{dist:.1f}'}mm  seated="
                       f"{'-' if seated is None else f'{seated:.1f}'}  tol={tol}", (10, 20),
                       (0, 255, 0) if ok else (0, 200, 255), 0.5)
        put_text_plate(disp, f"off x {dxs(guide.dx)} y {dxs(guide.dy)} z {dxs(guide.dz)} mm", (10, 42),
                       (255, 255, 255), 0.42)

        # ---- 送給平板的虛影畫面：乾淨畫面（沒有除錯文字）疊上註冊時的半透明參考影像 + 目標十字 ----
        frame_b64 = None
        if want_frame:
            view = img.copy()
            if self.ghost is not None:
                draw_ghost(view, self.ghost)
            for tr in (self.plug, self.sock):
                cv2.drawMarker(view, (int(tr.reg_pt[0]), int(tr.reg_pt[1])), (255, 255, 0), cv2.MARKER_CROSS, 18, 1)
            if TABLET_IMAGE_SCALE != 1.0:
                view = cv2.resize(view, None, fx=TABLET_IMAGE_SCALE, fy=TABLET_IMAGE_SCALE,
                                  interpolation=cv2.INTER_AREA)
            ok_enc, buf = cv2.imencode(".jpg", view, [cv2.IMWRITE_JPEG_QUALITY, TABLET_JPEG_QUALITY])
            if ok_enc:
                frame_b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        return direction, text, ok, disp, frame_b64


# ---------------- 主迴圈 ----------------
class DepthJudge:
    """get_state() -> (judging, judge_id, step_index)；send_fn(judge_id, direction, text, ok) 送提示給平板"""

    def __init__(self, steps, uploads_dir, show=True):
        self.steps, self.uploads_dir, self.show = steps, uploads_dir, show
        self.regs = {}                         # step index -> 基準（載入一次就重複使用）
        self.session, self.active_id = None, None
        self._last, self._last_t = None, 0.0
        self._frame_last_t = 0.0               # 上一次送虛影畫面給平板的時間（節流用，見 FRAME_INTERVAL_S）
        self.pipeline = None

    def open(self):
        import pyrealsense2 as rs
        self.pipeline = rs.pipeline()
        cfg = rs.config()
        cfg.enable_stream(rs.stream.color, FRAME_W, FRAME_H, rs.format.bgr8, 30)
        cfg.enable_stream(rs.stream.depth, FRAME_W, FRAME_H, rs.format.z16, 30)
        profile = self.pipeline.start(cfg)
        self.align = rs.align(rs.stream.color)
        self.depth_scale = profile.get_device().first_depth_sensor().get_depth_scale()
        print("D435 已啟動")

    def grab(self):
        fs = self.align.process(self.pipeline.wait_for_frames())
        cf, df = fs.get_color_frame(), fs.get_depth_frame()
        if not cf or not df:
            return None
        depth_m = np.asanyarray(df.get_data()).astype(np.float32) * self.depth_scale
        intr = df.profile.as_video_stream_profile().intrinsics
        return np.asanyarray(cf.get_data()), depth_m, intr

    def _send(self, send_fn, jid, direction, text, ok):
        now, key = time.time(), (jid, direction, text, bool(ok))
        if key == self._last and now - self._last_t < HEARTBEAT_S:
            return
        if key != self._last and now - self._last_t < MIN_INTERVAL_S:
            return
        self._last, self._last_t = key, now
        send_fn(jid, direction, text, ok)

    def _activate(self, step_i, send_fn, jid, force_interactive=False):
        jc = self.steps[step_i].get("outputJointCheck") or {}
        reg = None if force_interactive else self.regs.get(step_i)
        if reg is None and not force_interactive:
            reg, err = load_registration(jc, self.uploads_dir)
            if reg is None:
                print("無法從步驟 JSON 建立深度基準：", err)
        if reg is None:
            self._last = None
            self._send(send_fn, jid, "none", "電腦端正在設定深度判定基準，請稍候", False)
            reg = register_interactive(self.grab, self.pipeline, jc)
        elif reg.get("ref_z") is None:
            # 從快照重建範本時沒有距離基準（快照只是一張圖，沒有深度資料；網站現在也不會存這個值了）。
            # 相機這時候已經連著，現場直接量一次（零件現在擺的位置就當基準），不用使用者重新畫線
            self._last = None
            self._send(send_fn, jid, "none", "正在量測距離基準，請將零件擺好並保持不動", False)
            print("步驟 JSON 沒有距離基準，現場量測中（零件請先擺在正確位置）...")
            reg["ref_z"] = setup_reference(self.grab, reg["plug"], reg["socket"]).ref_z
        self.regs[step_i] = reg
        print(f"步驟 {step_i + 1} 開始深度判定")
        return Session(reg)

    def run(self, get_state, send_fn, send_frame_fn=None):
        try:
            while True:
                g = self.grab()
                if not g:
                    continue
                img, depth_m, intr = g
                judging, jid, step_i = get_state()
                if not judging:
                    self.session, self.active_id = None, None
                    disp = img.copy()
                    put_text_plate(disp, "idle - waiting for a depth step's check", (10, 20), (180, 180, 180), 0.5)
                else:
                    if jid != self.active_id:
                        self.active_id = jid
                        self.session = self._activate(step_i, send_fn, jid)
                        continue                      # 設定可能花了不少時間：重新抓一幀
                    now = time.time()
                    want_frame = send_frame_fn is not None and now - self._frame_last_t >= FRAME_INTERVAL_S
                    d, t, ok, disp, frame_b64 = self.session.process(img, depth_m, intr, want_frame)
                    self._send(send_fn, jid, d, t, ok)
                    if frame_b64 is not None:
                        self._frame_last_t = now
                        send_frame_fn(jid, frame_b64)
                if not self.show:
                    continue
                cv2.imshow(WINDOW, disp)
                key = cv2.waitKey(1) & 0xFF
                if 65 <= key <= 90:
                    key += 32
                if key == ord('q'):
                    break
                s = self.session
                if s is None:
                    continue
                if key == ord('s'):
                    if s.dist is not None and not s.gate:
                        s.reg["seated"] = s.dist
                        print(f"插緊基準已設定：{s.dist:.1f} mm（這一步之後都用這個值）")
                    else:
                        print("目前無法設定：零件位置/朝向還沒到位，或抓不到兩個範本")
                elif key == ord('r'):
                    s.reg["seated"] = None
                    print("插緊基準已清除，零件插緊時按 s 重新設定")
                elif key == ord('t'):
                    self.session = self._activate(step_i, send_fn, jid, force_interactive=True)
        finally:
            self.pipeline.stop()
            cv2.destroyAllWindows()
