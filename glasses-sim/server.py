"""
平板組裝引導 v2 — 步驟 + 持續零件辨識 + 按「判定」才跳下一步 + D435 深度判定
  python server.py --steps Test1-steps.json --model model.tflite [--https] [--uploads 資料夾] [--no-depth]

判定規則：
  - 一般步驟：按「判定」→ 當下畫面辨識到產出零件（outputPartName）就跳下一步
  - 有 outputJointCheck 的步驟：按「判定」→ 開始 D435 深度判定（depth_check.py，演算法來自 vision/pose_setup.py），
    引導使用者把零件擺到正確位置（平板左下角會多顯示一個小視窗：D435 的即時影像疊上虛影，平板自己的
    鏡頭畫面照常顯示）；深度回報「插入正確」，而且平板畫面最近有辨識到產出零件，才跳下一步。
    判定中再按一次「判定」= 取消。
終端機：a/d/w/s 方向、q/e 逆/順時針、空白=到位（沒有 D435 時用來模擬深度 OK）、c=清除、n/p 下一步/上一步
"""
import asyncio, json, ssl, sys, os, base64, argparse, socket, threading, time
from aiohttp import web
from detector import Detector

for _f in (sys.stdout, sys.stderr):          # Windows 中文主控台（cp950）印不出 ✓ 之類的字元時，不要讓程式當掉
    try: _f.reconfigure(errors="replace")
    except Exception: pass

HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument("--steps", default="steps.json")
ap.add_argument("--model", default="model.tflite")
ap.add_argument("--threshold", type=float, default=0.5)
ap.add_argument("--https", action="store_true")
ap.add_argument("--no-depth", action="store_true", help="不開 D435（深度 OK 用終端機空白鍵模擬）")
ap.add_argument("--local", default=os.path.join(HERE, "..", "vision"), help="pose_setup.py 所在的資料夾")
ap.add_argument("--uploads", default=None, help="步驟 JSON 中 snapshot 圖檔所在的資料夾（預設：步驟 JSON 旁的 upload）")
ap.add_argument("--no-window", action="store_true", help="不顯示電腦端的深度除錯視窗")
args = ap.parse_args()

steps = json.load(open(args.steps, encoding="utf-8"))
steps.sort(key=lambda s: s.get("stepNumber", 0))
detector = Detector(args.model, args.threshold)
print("模型類別:", detector.labels)

clients: set[web.WebSocketResponse] = set()
NO_HINT = {"direction": "none", "text": "", "ok": False}
state = {"step": 0, "hint": dict(NO_HINT),
         "judging": False,      # 深度判定進行中（按「判定」開始）
         "judge_id": 0,         # 每次開始判定 +1，讓深度執行緒知道要重新開始
         "last_done_t": 0.0,    # 最近一次平板畫面辨識到產出零件的時間
         "depth": False}        # D435 有沒有在跑
ADVANCE_DELAY = 0.8  # 判定通過後，顯示結果幾秒再跳下一步
DET_FRESH_S = 1.5    # 深度 OK 時，產出零件要在最近幾秒內被辨識到才算

def need_depth(s):
    return bool(s.get("outputJointCheck"))

def step_payload():
    s = steps[state["step"]]
    return {"type": "step", "index": state["step"], "total": len(steps),
            "stepNumber": s.get("stepNumber"), "description": s.get("description", ""),
            "parts": [{"name": p["partName"], "qty": p.get("quantity", 1)} for p in s.get("parts", [])],
            "output": s.get("outputPartName", ""),
            "needDepth": need_depth(s)}

async def broadcast(obj):
    msg = json.dumps(obj, ensure_ascii=False)
    for ws in list(clients):
        try: await ws.send_str(msg)
        except Exception: clients.discard(ws)

async def set_step(i):
    state["step"] = max(0, min(len(steps) - 1, i))
    state["judging"] = False
    state["hint"] = dict(NO_HINT)
    await broadcast(step_payload())
    await broadcast({"type": "hint", **state["hint"]})

# ---------- 提示（鍵盤模擬與 D435 都走這裡）----------
async def send_hint(direction, text, ok=False):
    state["hint"] = {"direction": direction, "text": text, "ok": ok}
    await broadcast({"type": "hint", **state["hint"]})
    await try_complete()

def send_hint_threadsafe(loop, *a, **kw):
    asyncio.run_coroutine_threadsafe(send_hint(*a, **kw), loop)

async def depth_hint(jid, direction, text, ok):
    """D435 執行緒送來的提示：只在同一次判定還在進行時才採用（避免判定結束後還有舊訊息進來）"""
    if state["judging"] and jid == state["judge_id"]:
        await send_hint(direction, text, ok)

async def depth_frame(jid, jpg_b64):
    """D435 執行緒送來的虛影畫面（JPEG base64）：同樣只在同一次判定還在進行時才轉送給平板"""
    if state["judging"] and jid == state["judge_id"]:
        await broadcast({"type": "depth_frame", "jpg": jpg_b64})

# ---------- 深度判定 ----------
async def start_judging():
    state["judging"] = True
    state["judge_id"] += 1
    state["hint"] = dict(NO_HINT)
    await broadcast({"type": "hint", **state["hint"]})
    msg = "結合檢測中：請依提示把零件擺好並插入"
    if not state["depth"]:
        msg += "（未接 D435：終端機按空白鍵模擬插入正確）"
    print(f"[判定] 步驟 {state['step'] + 1}: 開始深度判定")
    await broadcast({"type": "judge", "active": True, "ok": False, "msg": msg})

async def stop_judging(msg):
    state["judging"] = False
    state["hint"] = dict(NO_HINT)
    await broadcast({"type": "hint", **state["hint"]})
    await broadcast({"type": "judge", "active": False, "ok": False, "msg": msg})

async def try_complete():
    """深度判定中：深度回報插入正確 + 最近辨識到產出零件 → 通過，跳下一步"""
    if not state["judging"] or not state["hint"]["ok"]:
        return
    if time.time() - state["last_done_t"] > DET_FRESH_S:
        return
    step_at = state["step"]
    s = steps[step_at]
    state["judging"] = False
    last = step_at >= len(steps) - 1
    msg = f"✓ 插入正確，並辨識到「{s.get('outputPartName', '')}」" + ("，全部完成！" if last else "，進入下一步")
    print(f"[判定] 步驟 {step_at + 1}: {msg}")
    await broadcast({"type": "judge", "active": False, "ok": True, "msg": msg})
    if not last:
        asyncio.create_task(delayed_advance(step_at))

# ---------- 平板畫面辨識 ----------
async def evaluate(b64):
    """辨識一張畫面，回傳該步驟的判定結果"""
    s = steps[state["step"]]
    dets = await asyncio.get_running_loop().run_in_executor(
        None, detector.detect, base64.b64decode(b64))
    labels = {d["label"] for d in dets}
    have = [p["partName"] for p in s.get("parts", []) if p["partName"] in labels]
    done_part = s.get("outputPartName") in labels
    if done_part:
        state["last_done_t"] = time.time()
    complete = done_part and (state["hint"]["ok"] or not need_depth(s))
    return {"boxes": dets, "have": have, "donePart": done_part, "complete": complete}, labels

async def handle_frame(ws, b64):
    """持續辨識：更新畫面上的框與零件狀態；只有在深度判定中，才會檢查是否通過"""
    r, _ = await evaluate(b64)
    await ws.send_str(json.dumps({"type": "det", **r}, ensure_ascii=False))
    await try_complete()

async def handle_check(ws, b64):
    """使用者按「判定」"""
    step_at = state["step"]
    s = steps[step_at]
    if need_depth(s):                          # 深度步驟：開始（或取消）D435 判定
        if state["judging"]: await stop_judging("已取消判定")
        else: await start_judging()
        return
    r, labels = await evaluate(b64)            # 一般步驟：當下畫面有產出零件就通過
    last = step_at >= len(steps) - 1
    if r["complete"]: msg = "✓ 判定通過" + ("，全部完成！" if last else "，進入下一步")
    else: msg = f"畫面中找不到「{s.get('outputPartName', '')}」"
    print(f"[判定] 步驟 {step_at + 1}: {msg}  偵測到={sorted(labels)}")
    await ws.send_str(json.dumps({"type": "check", **r, "msg": msg}, ensure_ascii=False))
    if r["complete"] and not last:
        asyncio.create_task(delayed_advance(step_at))

async def delayed_advance(step_at):
    await asyncio.sleep(ADVANCE_DELAY)
    if state["step"] == step_at:   # 等待期間沒被手動換步驟才跳
        await set_step(step_at + 1)

async def ws_handler(request):
    ws = web.WebSocketResponse(heartbeat=10, max_msg_size=4 * 1024 * 1024)
    await ws.prepare(request)
    clients.add(ws)
    print(f"平板已連線，目前 {len(clients)} 台")
    await ws.send_str(json.dumps(step_payload(), ensure_ascii=False))
    await ws.send_str(json.dumps({"type": "hint", **state["hint"]}, ensure_ascii=False))
    if state["judging"]:
        await ws.send_str(json.dumps({"type": "judge", "active": True, "ok": False, "msg": "深度判定中"},
                                     ensure_ascii=False))
    try:
        async for msg in ws:
            if msg.type != web.WSMsgType.TEXT: continue
            m = json.loads(msg.data)
            if m.get("type") == "frame":
                try: await handle_frame(ws, m["jpg"])
                except Exception as e:
                    print("辨識錯誤:", e)
                    await ws.send_str(json.dumps({"type": "det", "boxes": [], "have": [],
                                                  "donePart": False, "complete": False}))
            elif m.get("type") == "check":
                try: await handle_check(ws, m.get("jpg", ""))
                except Exception as e:
                    print("辨識錯誤:", e)
                    await ws.send_str(json.dumps({"type": "check", "boxes": [], "have": [],
                                                  "donePart": False, "complete": False,
                                                  "msg": f"辨識錯誤：{e}"}, ensure_ascii=False))
            elif m.get("type") == "next": await set_step(state["step"] + 1)
            elif m.get("type") == "prev": await set_step(state["step"] - 1)
    finally:
        clients.discard(ws); print("平板斷線")
    return ws

async def index(request):
    return web.FileResponse(os.path.join(HERE, "index.html"))

async def keyboard_stub(app):
    loop = asyncio.get_running_loop()
    table = {"a": ("left", "向左轉"), "d": ("right", "向右轉"), "w": ("up", "往前推"),
             "s": ("down", "往後拉"), "q": ("ccw", "逆時針轉"), "e": ("cw", "順時針轉"),
             " ": ("none", "已到位"), "c": ("none", "")}
    print("鍵盤：a/d/w/s 方向、q/e 逆/順時針、空白=到位、c=清除、n/p 換步驟，Enter 送出")
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line: break
        raw = line.rstrip("\n"); key = " " if raw == " " else raw.strip()[:1]
        if key in table: await send_hint(*table[key], ok=(key == " "))
        elif key == "n": await set_step(state["step"] + 1)
        elif key == "p": await set_step(state["step"] - 1)

async def on_startup(app):
    app["stub"] = asyncio.create_task(keyboard_stub(app))

app = web.Application()
app.add_routes([web.get("/", index), web.get("/ws", ws_handler)])
app.on_startup.append(on_startup)

def start_web_thread(ctx, port):
    """網頁伺服器放在背景執行緒（主執行緒要跑 D435 與 OpenCV 視窗）。回傳它的事件迴圈"""
    loop, ready, err = asyncio.new_event_loop(), threading.Event(), []
    def run():
        asyncio.set_event_loop(loop)
        try:
            runner = web.AppRunner(app)
            loop.run_until_complete(runner.setup())
            loop.run_until_complete(web.TCPSite(runner, "0.0.0.0", port, ssl_context=ctx).start())
        except Exception as e:
            err.append(e); ready.set(); return
        ready.set(); loop.run_forever()
    threading.Thread(target=run, daemon=True).start()
    ready.wait(10)
    if err: raise err[0]
    return loop

if __name__ == "__main__":
    ctx, port = None, 8000
    if args.https:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(os.path.join(HERE, "cert.pem"), os.path.join(HERE, "key.pem"))
        port = 8443
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]; s.close()
    except Exception: ip = "<電腦IP>"

    judge = None
    if not args.no_depth and any(need_depth(s) for s in steps):
        try:
            sys.path.append(os.path.abspath(args.local))
            from depth_check import DepthJudge
            uploads = args.uploads or os.path.join(os.path.dirname(os.path.abspath(args.steps)), "upload")
            judge = DepthJudge(steps, uploads, show=not args.no_window)
            judge.open()
            state["depth"] = True
        except Exception as e:
            print("D435 深度判定無法啟動，改用終端機空白鍵模擬深度 OK：", e)
            judge = None

    print(f"平板請開 {'https' if ctx else 'http'}://{ip}:{port}/")
    if judge is None:
        web.run_app(app, host="0.0.0.0", port=port, ssl_context=ctx, print=None)
    else:
        loop = start_web_thread(ctx, port)
        send = lambda jid, d, t, ok: asyncio.run_coroutine_threadsafe(depth_hint(jid, d, t, ok), loop)
        send_frame = lambda jid, b64: asyncio.run_coroutine_threadsafe(depth_frame(jid, b64), loop)
        get_state = lambda: (state["judging"], state["judge_id"], state["step"])
        try:
            judge.run(get_state, send, send_frame)     # 深度視窗按 q 或 Ctrl+C 結束
        except KeyboardInterrupt:
            pass
