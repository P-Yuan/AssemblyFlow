"""
給網站用的深度攝影機伺服器：把 pose_setup.py 的核心邏輯（範本搜尋、朝向/距離量測、姿態引導）包成一套 HTTP API，
讓瀏覽器（Next.js 網站，可能架在遠端）能：

  1. GET  /stream        看即時影像（MJPEG）
  2. POST /template      在影像上拖拉畫插頭/插座上緣的線（{target:"plug"|"socket", points:[[x,y],[x,y]]}）
  3. POST /calibrate     插頭插緊時，把目前距離存成「已插緊」基準
  4. GET  /status        輪詢目前的追蹤/判定結果
  5. POST /reset         清除「已插緊」基準
  6. POST /reset_all     全部清空（連範本也清掉），開始一組新的辨識結合檢查時呼叫
  7. GET  /snapshot       抓一張目前畫面存證
  8. POST /import_templates 從之前存過的截圖＋線段座標，重建插頭/插座範本（不用重新畫線）。
                         已插緊基準無法這樣還原——那是當場量出來的物理量測結果，每次重開 depth_server.py
                         （或連到不同一台機器）後都要重新校準
  9. POST /set_tolerance 設定這個零件自己的容許值（{mm: 數字}），取代全域預設 TOLERANCE_MM；
                         /reset_all 會把它重設回全域預設

跟桌面版 line_tracker_orient_image.py 的差別：這裡完全沒有 cv2 視窗或滑鼠事件，座標都是瀏覽器傳過來的；
也沒有姿態引導（朝向、位置偏移提示那一套）——畫好兩條線、抓到距離，就可以直接校準「已插緊」基準，
不需要先框選/建立基準姿態這個中間步驟。判定邏輯（範本搜尋、3D 距離）跟桌面版共用同一套 pose_setup.py。

距離基準（ref_distance_mm）：兩條線剛畫好、還沒有基準時，在接下來幾幀的畫面裡自動取樣插頭/插座範本框
內的深度（不用使用者框區域、不用等待），取滿幾次之後固定下來，隨 /status 一起回傳；網站存結合檢查時
會把這個值存進 outputJointCheck 的 refDistanceMm 欄位——純粹記錄用，不會像舊版那樣拿去擋 OK/NG。

架構（重要）：相機（開 pipeline + 持續 wait_for_frames）跑在**獨立的作業系統行程**（multiprocessing.Process），
不是執行緒。原本試過好幾種「相機 vs HTTP 伺服器」的執行緒排列組合（兩者分開的執行緒、相機自己一條背景執行緒、
相機搬到主執行緒...），全部都會卡死整個程式——代表問題不是「哪條執行緒」，而是 RealSense 在 Windows 上
等待畫面時很可能沒有正確釋放 Python 的 GIL，只要相機跟 HTTP 伺服器在同一個 process 裡，HTTP 伺服器就會被
一起卡住。獨立成另一個 process 后，兩邊各自有自己的直譯器與 GIL，相機那邊就算真的卡住，也不會拖累 HTTP 伺服器。

相機那個 process 跟這個 process（跑 HTTP 伺服器）之間，透過 multiprocessing 的共用物件溝通：
  - status_dict / jpeg_dict（Manager().dict()）：相機 process 持續寫入「目前的追蹤/判定結果」「目前畫面的 JPEG」，
    /status、/stream、/snapshot 直接讀，不用等相機那邊回應，輪詢永遠不會被卡住。
  - cmd_queue / resp_queue（Queue）：/template、/calibrate、/reset、/reset_all 這幾個「指令」放進 cmd_queue，
    相機 process 在它自己的迴圈裡處理完（LineTemplate 這些物件完全留在相機 process 內部，不會跨 process），
    再把結果放進 resp_queue；這個 process 的 HTTP 處理常式等回應時用執行緒池等待（不會卡住 asyncio 的
    事件迴圈，其他請求照樣能處理）。

執行：python depth_server.py（放在 vision/camera_server/，pose_setup.py 在上一層 vision/，這支會自動把上一層加進 sys.path）
需要：pip install -r requirements.txt（aiohttp、opencv-python、numpy、pyrealsense2）
"""
import asyncio
import base64
import multiprocessing as mp
import os
import sys
import time
import uuid
from collections import deque
from queue import Empty

import cv2
import numpy as np
from aiohttp import web

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from pose_setup import (                                                      # noqa: E402
    FRAME_W, FRAME_H, TOLERANCE_MM, DEPTH_HISTORY_FRAMES, DEPTH_OFFSET_PX, REF_SAMPLE_FRAMES,
    deproject, get_region_depth_m, box_depth_median, distance_mm, texture_score, make_template, find_pair,
)

HOST, PORT = "0.0.0.0", 8765
STREAM_JPEG_QUALITY = 80
SNAPSHOT_JPEG_QUALITY = 90
GRAB_TIMEOUT_MS = 2000  # 等下一幀最多等這麼久；相機卡住或斷線時，寧可讓這裡噴例外、下一輪重試，也不要無限期卡住

# 這幾個在 main() 裡才會真正賦值，是「這個 process（HTTP 伺服器）」跟「相機那個 process」溝通用的共用物件
STATUS = None       # Manager().dict()：相機 process 寫、這裡讀，給 /status 用
JPEGS = None         # Manager().dict()：相機 process 寫、這裡讀，給 /stream、/snapshot 用
CMD_QUEUE = None     # Queue：這裡寫、相機 process 讀，送指令用
RESP_QUEUE = None    # Queue：相機 process 寫、這裡讀，指令的回應
_stream_seq = 0      # 每次新的 /stream 連線進來就 +1；舊連線發現自己的編號過期就自己收掉（見 handle_stream）


# ================= 相機那個獨立 process：裡面才是真正碰 RealSense 的地方 =================
def _camera_process(status_dict, jpeg_dict, cmd_queue, resp_queue):
    """獨立的作業系統行程。開 RealSense pipeline，然後持續抓畫面、找範本、算距離，順便處理從 cmd_queue
    進來的指令。所有實際的追蹤物件（LineTemplate）都只存在這個 process 的區域變數（local 這個 dict）裡，
    完全不會跨 process——跨 process 的只有 status_dict／jpeg_dict 裡那些精簡過、JSON 安全的資料，
    以及 cmd_queue／resp_queue 裡的小指令/結果。"""
    import pyrealsense2 as rs

    local = dict(
        frame=None, gray=None, intr=None,
        plug_hist=deque(maxlen=DEPTH_HISTORY_FRAMES), sock_hist=deque(maxlen=DEPTH_HISTORY_FRAMES),
        plug=None, socket=None, plug_line=None, sock_line=None,
        seated_mm=None, tolerance_mm=TOLERANCE_MM,  # 使用者可以用 /set_tolerance 改這個零件自己的容許值
        # 距離基準（畫完兩條線後，在背景自動取樣幾次建立，不用使用者框區域或等待；見 _process_frame()）
        ref_samples=deque(maxlen=REF_SAMPLE_FRAMES), ref_z=None,
        p_pt=None, s_pt=None, p_score=0.0, s_score=0.0, p_z=0.0, s_z=0.0, dist=None,
    )

    try:
        pipeline = rs.pipeline()
        config = rs.config()
        config.enable_stream(rs.stream.color, FRAME_W, FRAME_H, rs.format.bgr8, 30)
        config.enable_stream(rs.stream.depth, FRAME_W, FRAME_H, rs.format.z16, 30)
        profile = pipeline.start(config)
        align = rs.align(rs.stream.color)
        depth_scale = profile.get_device().first_depth_sensor().get_depth_scale()
    except Exception as e:                                           # noqa: BLE001
        status_dict["camera_error"] = repr(e)
        return

    def grab():
        fs = align.process(pipeline.wait_for_frames(GRAB_TIMEOUT_MS))
        cf, df = fs.get_color_frame(), fs.get_depth_frame()
        if not cf or not df:
            return None
        depth_m = np.asanyarray(df.get_data()).astype(np.float32) * depth_scale
        intr = df.profile.as_video_stream_profile().intrinsics
        return np.asanyarray(cf.get_data()), depth_m, intr

    status_dict["ready"] = True
    print("相機已就緒（獨立行程）")

    try:
        while True:
            _drain_commands(cmd_queue, resp_queue, local)
            try:
                g = grab()
            except Exception as e:                                   # noqa: BLE001
                print("抓相機畫面逾時/失敗（已略過，重試下一幀）:", repr(e))
                continue
            if not g:
                continue
            img, depth_m, intr = g
            try:
                _process_frame(img, depth_m, intr, local, jpeg_dict, status_dict)
            except Exception as e:                                   # noqa: BLE001
                print("追蹤/量姿態時發生例外（已略過這一幀，繼續偵測下一幀）:", repr(e))
    finally:
        pipeline.stop()


def _drain_commands(cmd_queue, resp_queue, local):
    """把 cmd_queue 裡現有的指令都處理掉（非阻塞；沒有指令就立刻回來，不耽誤抓畫面）"""
    while True:
        try:
            cmd = cmd_queue.get_nowait()
        except Empty:
            return
        try:
            resp = _handle_command(cmd, local)
        except Exception as e:                                       # noqa: BLE001
            resp = {"id": cmd.get("id"), "ok": False, "error": f"處理指令時發生例外: {e!r}"}
        resp_queue.put(resp)


def _handle_command(cmd, local):
    t = cmd.get("type")
    if t == "template":
        target, points = cmd["target"], cmd["points"]
        gray, frame = local["gray"], local["frame"]
        if gray is None:
            return {"id": cmd["id"], "ok": False, "error": "還沒有畫面"}
        p0, p1 = tuple(points[0]), tuple(points[1])
        if p0 == p1:
            return {"id": cmd["id"], "ok": False, "error": "兩個點不能是同一個位置"}
        tr = make_template(target, gray, p0, p1)
        tr.reg_frame = frame.copy()
        if target == "plug":
            local["plug"], local["plug_line"] = tr, [list(p0), list(p1)]
        else:
            local["socket"], local["sock_line"] = tr, [list(p0), list(p1)]
        # 範本重畫了，已插緊基準、距離基準都跟著失效：距離基準會在接下來幾幀自動重新取樣（見 _process_frame()）
        local["seated_mm"] = None
        local["ref_samples"].clear()
        local["ref_z"] = None
        return {"id": cmd["id"], "ok": True, "texture_score": round(texture_score(tr.tmpl), 1)}

    if t == "import_templates":
        # 從之前存過的截圖＋線段座標重建範本：跟使用者現場拖拉畫線效果一樣，只是輸入換成「截圖的灰階影像」，
        # 而不是目前這一幀的畫面——這樣重開伺服器或換一台機器接手時，不用逼使用者重新畫線
        image_b64, plug_pts, sock_pts = cmd.get("image"), cmd.get("plug_line"), cmd.get("sock_line")
        if not image_b64 or not plug_pts or not sock_pts:
            return {"id": cmd["id"], "ok": False, "error": "缺少 image / plug_line / sock_line"}
        try:
            raw = base64.b64decode(image_b64)
            img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                raise ValueError("無法解碼圖片")
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        except Exception as e:                                       # noqa: BLE001
            return {"id": cmd["id"], "ok": False, "error": f"圖片解碼失敗: {e!r}"}
        p0, p1 = tuple(plug_pts[0]), tuple(plug_pts[1])
        s0, s1 = tuple(sock_pts[0]), tuple(sock_pts[1])
        if p0 == p1 or s0 == s1:
            return {"id": cmd["id"], "ok": False, "error": "線段的兩點不能相同"}
        plug_tr, sock_tr = make_template("plug", gray, p0, p1), make_template("socket", gray, s0, s1)
        local["plug"], local["plug_line"] = plug_tr, [list(p0), list(p1)]
        local["socket"], local["sock_line"] = sock_tr, [list(s0), list(s1)]
        # 跟現場畫線一樣：範本換了，已插緊基準、距離基準都跟著失效，距離基準會自動重新取樣
        local["seated_mm"] = None
        local["ref_samples"].clear()
        local["ref_z"] = None
        return {"id": cmd["id"], "ok": True,
                "plug_texture_score": round(texture_score(plug_tr.tmpl), 1),
                "socket_texture_score": round(texture_score(sock_tr.tmpl), 1)}

    if t == "calibrate":
        # 建立「已插緊」距離基準：只要抓得到兩個範本、量得到距離就能校準，不需要先建立任何基準姿態
        dist = local["dist"]
        if dist is None:
            return {"id": cmd["id"], "ok": False, "error": "目前抓不到兩個範本，無法校準"}
        local["seated_mm"] = dist
        return {"id": cmd["id"], "ok": True, "seated_distance_mm": round(dist, 2)}

    if t == "reset":
        local["seated_mm"] = None
        return {"id": cmd["id"], "ok": True}

    if t == "set_tolerance":
        # 使用者在網站上自己訂這個零件的容許值（取代全域預設 TOLERANCE_MM），存進 JointCheck 後
        # glasses-sim-v2 讀 JSON 時也會用這個值，不是固定套用 pose_setup.py 的全域預設
        try:
            mm = float(cmd["mm"])
        except (KeyError, TypeError, ValueError):
            return {"id": cmd["id"], "ok": False, "error": "mm 必須是數字"}
        if mm <= 0:
            return {"id": cmd["id"], "ok": False, "error": "容許值必須大於 0"}
        local["tolerance_mm"] = mm
        return {"id": cmd["id"], "ok": True, "tolerance_mm": mm}

    if t == "reset_all":
        # 整個回到剛啟動時的空白狀態：連畫好的兩條線（範本）都清掉，不是只清距離基準。
        # 這支是給「開始一組新的辨識結合」用的——depth_server.py 是一直在背景跑的單一行程，
        # 不會自己知道網站那邊現在是在測哪一個零件，換了零件卻沒有呼叫這支，上一個零件殘留的
        # 範本/距離就會繼續被追蹤、顯示出來，看起來像是「出現上次的資訊」
        local["plug"] = local["socket"] = None
        local["plug_line"] = local["sock_line"] = None
        local["seated_mm"] = None
        local["tolerance_mm"] = TOLERANCE_MM
        local["ref_samples"].clear()
        local["ref_z"] = None
        local["p_pt"] = local["s_pt"] = None
        local["p_score"] = local["s_score"] = local["p_z"] = local["s_z"] = 0.0
        local["dist"] = None
        local["plug_hist"].clear()
        local["sock_hist"].clear()
        return {"id": cmd["id"], "ok": True}

    return {"id": cmd.get("id"), "ok": False, "error": f"未知指令: {t}"}


def _process_frame(img, depth_m, intr, local, jpeg_dict, status_dict):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    local["frame"], local["gray"], local["intr"] = img, gray, intr
    plug, socket = local["plug"], local["socket"]

    p_pt = p_score = s_pt = s_score = None
    p_sc = s_sc = 0.0
    if plug is not None and socket is not None:
        # 已知另一個範本的位置時，只在「預期位置」附近找，減少配對到遠處相似區域的機會（見 find_pair()）
        p_pt, p_score, p_sc, s_pt, s_score, s_sc = find_pair(plug, socket, gray)
    elif plug is not None:
        p_pt, p_score, p_sc = plug.find(gray)
    elif socket is not None:
        s_pt, s_score, s_sc = socket.find(gray)

    dist, pz_s, sz_s = None, 0.0, 0.0
    if p_pt is not None and s_pt is not None:
        po, so = (p_pt[0], p_pt[1] + DEPTH_OFFSET_PX), (s_pt[0], s_pt[1] + DEPTH_OFFSET_PX)
        pz = box_depth_median(depth_m, plug.last_box) if plug.last_box is not None else get_region_depth_m(depth_m, *po)
        sz = box_depth_median(depth_m, socket.last_box) if socket.last_box is not None else get_region_depth_m(depth_m, *so)
        if pz > 0:
            local["plug_hist"].append(pz)
        if sz > 0:
            local["sock_hist"].append(sz)
        pz_s = float(np.median(local["plug_hist"])) if local["plug_hist"] else 0.0
        sz_s = float(np.median(local["sock_hist"])) if local["sock_hist"] else 0.0
        dist = distance_mm(po, pz_s, so, sz_s, intr)

        # 距離基準：兩條線剛畫好、還沒有基準時，自動在接下來幾幀取樣（不用使用者框區域或等待）；
        # 取滿 REF_SAMPLE_FRAMES 次之後就固定下來，直到範本重畫才會重新取樣（見 _handle_command()）
        if local["ref_z"] is None and pz_s > 0 and sz_s > 0:
            local["ref_samples"].append((pz_s + sz_s) / 2.0)
            if len(local["ref_samples"]) >= REF_SAMPLE_FRAMES:
                local["ref_z"] = float(np.median(local["ref_samples"]))

    local["p_pt"], local["p_score"], local["p_z"] = p_pt, (p_score or 0.0), pz_s
    local["s_pt"], local["s_score"], local["s_z"] = s_pt, (s_score or 0.0), sz_s
    local["dist"] = dist

    view = img.copy()
    # 目前即時追蹤到的位置（跟桌面版一樣：插頭綠色、插座洋紅色，旁邊標分數/縮放比例）——
    # 這是給使用者/排查用的，範本比對跳動或分數偏低時，可以直接從畫面上看出目前抓到哪裡、信心多少
    for tr, pt, sc, scale, col in ((local["plug"], p_pt, p_score, p_sc, (0, 255, 0)),
                                    (local["socket"], s_pt, s_score, s_sc, (255, 0, 255))):
        if tr is not None and pt is not None:
            cv2.circle(view, (int(pt[0]), int(pt[1])), 5, col, -1)
            cv2.putText(view, f"{tr.label.split()[0]} {sc:.2f} s={scale:.2f}", (int(pt[0]) + 8, int(pt[1])),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1)
    for tr in (local["plug"], local["socket"]):
        if tr is not None:
            cv2.drawMarker(view, (int(tr.reg_pt[0]), int(tr.reg_pt[1])), (255, 255, 0), cv2.MARKER_CROSS, 18, 1)
    ok_enc, buf = cv2.imencode(".jpg", view, [cv2.IMWRITE_JPEG_QUALITY, STREAM_JPEG_QUALITY])
    if ok_enc:
        jpeg_dict["view"] = buf.tobytes()
    ok_raw, buf_raw = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, SNAPSHOT_JPEG_QUALITY])
    if ok_raw:
        jpeg_dict["raw"] = buf_raw.tobytes()

    status_dict["data"] = _build_status(local, intr)


def _build_status(local, intr):
    """組成 /status 要回的 JSON（跟桌面版畫面上顯示的狀態同一套邏輯，只是用 local 這個 dict 取代 STATE）"""
    plug, socket = local["plug"], local["socket"]
    plug_line, sock_line = local["plug_line"], local["sock_line"]
    p_pt, p_score, p_z = local["p_pt"], local["p_score"], local["p_z"]
    s_pt, s_score, s_z = local["s_pt"], local["s_score"], local["s_z"]
    dist, seated_mm, ref_z = local["dist"], local["seated_mm"], local["ref_z"]
    tolerance_mm = local["tolerance_mm"]

    def tracked(tr, pt, score, z, line):
        if tr is None:
            return None
        xyz = None
        if pt is not None and z and z > 0 and intr is not None:
            xyz = [round(float(v), 1) for v in (deproject(pt, z, intr) * 1000.0)]
        return {"tracked": pt is not None, "score": round(float(score), 3), "line": line,
                "x": (round(float(pt[0]), 1) if pt is not None else None),
                "y": (round(float(pt[1]), 1) if pt is not None else None), "xyz_mm": xyz}

    if plug is None or socket is None or dist is None or seated_mm is None:
        ok, diff = None, None
    else:
        diff = round(dist - seated_mm, 2)
        ok = diff <= tolerance_mm

    missing = []
    if plug is not None and p_pt is None:
        missing.append("插頭")
    if socket is not None and s_pt is None:
        missing.append("插座")

    if plug is None or socket is None:
        guidance = "請先畫好插頭與插座兩條線"
    elif missing:
        guidance = f"追蹤不到{'/'.join(missing)}上緣，請確認零件在畫面中、沒有被擋住"
    elif seated_mm is None:
        guidance = "請在插頭插緊時按「校準已插緊基準」"
    else:
        guidance = ""

    return {
        "frame_width": FRAME_W, "frame_height": FRAME_H,
        "plug": tracked(plug, p_pt, p_score, p_z, plug_line),
        "socket": tracked(socket, s_pt, s_score, s_z, sock_line),
        "distance_mm": (round(dist, 2) if dist is not None else None),
        "seated_distance_mm": seated_mm, "diff_mm": diff, "ok": ok, "tolerance_mm": tolerance_mm,
        "ref_distance_mm": (round(ref_z * 1000.0, 1) if ref_z is not None else None),
        "missing_lines": missing, "guidance_text": guidance,
    }


_DEFAULT_STATUS = {
    "frame_width": FRAME_W, "frame_height": FRAME_H, "plug": None, "socket": None,
    "distance_mm": None, "seated_distance_mm": None, "diff_mm": None, "ok": None, "tolerance_mm": TOLERANCE_MM,
    "ref_distance_mm": None, "missing_lines": [],
}


# ================= 這個 process：HTTP 伺服器 =================
async def _send_command(cmd_type, timeout, **extra):
    """送一個指令給相機 process，等它回應（用執行緒池等 Queue，不會卡住 asyncio 的事件迴圈，
    其他請求、/status、/stream 都還是能正常處理）"""
    cmd_id = uuid.uuid4().hex
    CMD_QUEUE.put({"id": cmd_id, **extra, "type": cmd_type})
    loop = asyncio.get_event_loop()
    deadline = time.time() + timeout
    while True:
        remain = deadline - time.time()
        if remain <= 0:
            raise web.HTTPGatewayTimeout(text="相機端沒有回應，請再試一次")
        try:
            resp = await loop.run_in_executor(None, RESP_QUEUE.get, True, min(remain, 1.0))
        except Empty:
            continue
        if resp.get("id") == cmd_id:
            return resp
        # 不是自己在等的那個回應（理論上單一使用者操作不太會遇到），放回佇列讓真正在等它的人收到
        RESP_QUEUE.put(resp)


async def handle_status(request):
    data = STATUS.get("data")
    if data is not None:
        return web.json_response(data)
    if "camera_error" in STATUS:
        return web.json_response({**_DEFAULT_STATUS, "guidance_text": f"相機啟動失敗：{STATUS['camera_error']}"})
    return web.json_response({**_DEFAULT_STATUS, "guidance_text": "相機啟動中，請稍候..."})


async def handle_stream(request):
    """MJPEG 即時影像。只保留「最新一條」連線：新的 /stream 進來時，上一條會在下一次迴圈就發現自己的編號過期、
    自己退出並關閉連線，不會讓舊連線一直卡著、把瀏覽器對同一個網址最多 6 條的連線額度卡滿"""
    global _stream_seq
    _stream_seq += 1
    my_seq = _stream_seq
    resp = web.StreamResponse(status=200, headers={
        "Content-Type": "multipart/x-mixed-replace; boundary=frame",
        "Cache-Control": "no-cache",
    })
    await resp.prepare(request)
    last = None
    try:
        while True:
            if _stream_seq != my_seq:
                try:
                    request.transport.close()
                except Exception:                                    # noqa: BLE001
                    pass
                break
            buf = JPEGS.get("view")
            if buf is not None and buf is not last:
                last = buf
                await resp.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                  + str(len(buf)).encode() + b"\r\n\r\n" + buf + b"\r\n")
            await asyncio.sleep(0.03)
    except (ConnectionResetError, ConnectionAbortedError, asyncio.CancelledError):
        pass
    return resp


async def handle_snapshot(request):
    buf = JPEGS.get("raw")
    if buf is None:
        raise web.HTTPServiceUnavailable(text="還沒有畫面")
    return web.Response(body=buf, content_type="image/jpeg")


async def _read_json(request):
    try:
        return await request.json()
    except Exception:                                                # noqa: BLE001
        return {}


async def handle_template(request):
    data = await _read_json(request)
    target, points = data.get("target"), data.get("points")
    if target not in ("plug", "socket") or not points or len(points) != 2:
        raise web.HTTPBadRequest(text="target 必須是 plug/socket，points 要是兩個座標")
    resp = await _send_command("template", 5.0, target=target, points=points)
    if not resp.get("ok"):
        raise web.HTTPConflict(text=resp.get("error", "失敗"))
    return web.json_response({"ok": True, "texture_score": resp.get("texture_score")})


async def handle_import_templates(request):
    data = await _read_json(request)
    image, plug_line, sock_line = data.get("image"), data.get("plug_line"), data.get("sock_line")
    if not image or not plug_line or not sock_line:
        raise web.HTTPBadRequest(text="image / plug_line / sock_line 都是必填")
    resp = await _send_command("import_templates", 8.0, image=image, plug_line=plug_line, sock_line=sock_line)
    if not resp.get("ok"):
        raise web.HTTPConflict(text=resp.get("error", "失敗"))
    return web.json_response({"ok": True, "plug_texture_score": resp.get("plug_texture_score"),
                               "socket_texture_score": resp.get("socket_texture_score")})


async def handle_calibrate(request):
    resp = await _send_command("calibrate", 5.0)
    if not resp.get("ok"):
        raise web.HTTPConflict(text=resp.get("error", "失敗"))
    return web.json_response({"ok": True, "seated_distance_mm": resp.get("seated_distance_mm")})


async def handle_reset(request):
    await _send_command("reset", 5.0)
    return web.json_response({"ok": True})


async def handle_set_tolerance(request):
    data = await _read_json(request)
    mm = data.get("mm")
    if mm is None:
        raise web.HTTPBadRequest(text="mm 是必填")
    resp = await _send_command("set_tolerance", 5.0, mm=mm)
    if not resp.get("ok"):
        raise web.HTTPConflict(text=resp.get("error", "失敗"))
    return web.json_response({"ok": True, "tolerance_mm": resp.get("tolerance_mm")})


async def handle_reset_all(request):
    """開始一組新的辨識結合檢查時呼叫：把範本、已插緊基準全部清空，回到剛啟動時的狀態，
    不會讓換了零件卻忘記重畫線時，畫面還在追蹤/顯示上一個零件的結果"""
    await _send_command("reset_all", 5.0)
    return web.json_response({"ok": True})


@web.middleware
async def cors_middleware(request, handler):
    if request.method == "OPTIONS":
        resp = web.Response()
    else:
        try:
            resp = await handler(request)
        except web.HTTPException as exc:
            resp = exc
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


def main():
    global STATUS, JPEGS, CMD_QUEUE, RESP_QUEUE

    manager = mp.Manager()
    STATUS = manager.dict()
    JPEGS = manager.dict()
    CMD_QUEUE = mp.Queue()
    RESP_QUEUE = mp.Queue()

    proc = mp.Process(target=_camera_process, args=(STATUS, JPEGS, CMD_QUEUE, RESP_QUEUE), daemon=True)
    proc.start()

    print("正在開啟 RealSense 相機（獨立行程）...")
    t0 = time.time()
    while "ready" not in STATUS and "camera_error" not in STATUS:
        if time.time() - t0 > 20:
            print("相機啟動逾時（20 秒），請確認 USB 有接好、沒有被其他程式占用，然後重新執行")
            return
        time.sleep(0.2)
    if "camera_error" in STATUS:
        print("相機啟動失敗:", STATUS["camera_error"])
        return
    print("相機已就緒")

    app = web.Application(middlewares=[cors_middleware])
    app.add_routes([
        web.get("/status", handle_status),
        web.get("/stream", handle_stream),
        web.get("/snapshot", handle_snapshot),
        web.post("/template", handle_template),
        web.post("/import_templates", handle_import_templates),
        web.post("/calibrate", handle_calibrate),
        web.post("/reset", handle_reset),
        web.post("/set_tolerance", handle_set_tolerance),
        web.post("/reset_all", handle_reset_all),
        web.route("OPTIONS", "/{tail:.*}", lambda request: web.Response()),
    ])
    print(f"深度攝影機伺服器已啟動：http://localhost:{PORT}")
    print("網站那邊把 NEXT_PUBLIC_DEPTH_CAMERA_URL 指到這台電腦能連到的網址（例如 http://<這台電腦的IP>:8765）")
    try:
        web.run_app(app, host=HOST, port=PORT)
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
