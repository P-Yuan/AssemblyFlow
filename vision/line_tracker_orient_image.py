"""
畫線追蹤（兩條線 + matchTemplate + 3D 距離）：把零件引導回「註冊時的位置」（左右、上下、離相機遠近）

目的：兩點 3D 距離的誤差，會隨著零件擺放的位置、距離改變。註冊（畫線）的那一刻，零件在什麼狀態，
基準距離就是在那個狀態量的；之後只要使用者把零件擺回同一個位置，系統性的誤差就會抵銷。
所以程式會一直比較「現在」與「註冊時」的位置，偏離太多就提示使用者怎麼移動，並在偏離時不判定 OK / NG。
朝向（繞垂直軸旋轉）不判定、也不提示——只引導前後左右，旋轉交給虛影讓使用者自己對。

這個檔案是「連續判定」：開著相機、每一幀找範本、算距離、判斷插緊與否的 while 迴圈，是程式實際執行的進入點。
「前置設定」（範本搜尋的核心邏輯、畫線後用當下深度建立位置基準）都搬到 pose_setup.py，這個檔案 import
它的常數、類別與函式來用；'y'/'t' 這幾個在迴圈中重新校準的按鍵，也是呼叫 pose_setup 的函式。
實驗記錄（按 k 清空、按 l 存檔）在 pose_logger.py。這三個檔案要放在同一個資料夾。

和前幾版的差別：
  1. 完全不用「上一個位置」找範本。每一幀都重新搜尋，某一幀配錯，下一幀會自己糾正，也沒有範本更新、
     旋轉搜尋、補救：範本固定是註冊時擷取的那一張。唯一用到的「上下文」是同一幀裡另一個範本的位置
     （find_pair()，見 pose_setup.py）：其中一個先整張畫面找到了，就用註冊時兩者的相對位置算出另一個
     大概在哪，只在那附近一小塊範圍內找，減少配對到遠處剛好相似的區域的機會；附近找不到才退回整張畫面找。
  2. 位置引導：左右、上下、離相機遠近，任何一項偏離註冊時超過容許值，就提示怎麼移動，不管範本抓不抓得到
     （左右、上下需要兩個範本都抓到，遠近只靠深度）。畫面上用青色十字標出註冊時的目標位置。基準距離是
     畫完兩條線的當下，直接用插頭/插座範本框內的深度量出來的（見 pose_setup.setup_reference()），
     不用另外框區域、不用等待量測，也沒有朝向（旋轉）判定。
  3. 姿態偏離時不顯示 OK / NG，只顯示提示與距離數值（GATE_RESULT_BY_POSE = False 可關閉）。
  3b. 兩個範本都抓不到、而且最近一次量到的距離也離註冊時太遠時，顯示「Part not detected」，
      用文字請使用者把零件放回畫線時的位置（含離相機的距離），並暫停所有數值提示，因為量到的可能是背景，提示不可信。
      進入與離開這個狀態都要連續維持 0.5 秒才切換。
      引導全部用文字，不靠任何疊在相機畫面上的影像（最終使用者看不到相機畫面）；畫面上的青色十字只是給你除錯時
      對照位置用。
  4. 配對位置做了次像素內插（拋物線擬合）。SUBPIXEL = False 可關掉。

流程：
  1. 零件擺在「想要的位置」，在插頭上緣、插座上緣各畫一條線，以線的中點為中心擷取範本
  2. 程式直接用這一刻插頭/插座範本框內的深度，建立位置基準（離相機多遠）
  3. 每幀：整張畫面搜尋兩個範本 → 兩個中點的 3D 距離；同時量目前位置，與註冊時比較
  4. 位置回到註冊時的範圍內，插頭插緊時按 s 存成「已插緊」基準，之後差值在容許範圍內判定插緊

位置怎麼量（全部只用深度與範本的位置，不需要模型）：
  - 離相機的距離：插頭、插座範本框內有效深度的中位數，取平均，與註冊時相減（dz，遠為正）
  - 左右、上下：兩個範本現在找到的位置（用現在的距離換成 3D），減去註冊時的位置（用註冊時的距離換成 3D），
    得到相機座標系下的平移量（dx 右為正、dy 下為正）。零件只是沿著相機視線前後移動時，兩者會相消，dx、dy 為 0

提示為什麼不會在「要動」與「不用動」之間跳：
  - 每一軸的提示切換用「最近 10 次量測的多數決」，進入與解除之間留一段緩衝，每次切換後至少維持 1 秒
  - 最近量測「超標」與「正常」交替出現、或散布太大（量不穩）時，暫停提示、維持原狀
  - 記錄：按 k 清空、按 l 存成 pose_log_時間.csv（每列含兩個範本的分數與是否找到、距離讀數、dx、dy、dz），
    用 analyze_logs.py 分析，決定 MATCH_THRESHOLD、POS_TOL_MM、DEPTH_TOL_MM

容許值（POS_TOL_MM、DEPTH_TOL_MM）都是預設值，沒有用真實資料驗證；
建議用記錄檔（k 清空、l 存檔）加上 analyze_logs.py，把零件故意移開不同距離，看距離讀數隨偏離量怎麼變，再決定容許值。

按鍵：s 存「已插緊」基準 / r 清除基準 / o 送給平板的影像要不要疊虛影 / k 清空記錄 / l 存下記錄（pose_log_時間.csv）/
      t 重新畫兩條線（會重新建立位置基準）/ y 只重新建立位置基準 / q 離開
需要：pip install pyrealsense2 opencv-python numpy
平板模擬器：早期的 --tablet 模式已由 ../glasses-sim/ 取代（需要的 server.py、tablet_bridge_image.py 未收錄）

"""
import sys
from collections import deque

import cv2
import numpy as np

from pose_logger import PoseLogger
from pose_setup import *      # 常數、類別、以及校準流程用的函式（見 pose_setup.py）


def main():
    import pyrealsense2 as rs

    pipeline = rs.pipeline()
    config = rs.config()
    config.enable_stream(rs.stream.color, FRAME_W, FRAME_H, rs.format.bgr8, 30)
    config.enable_stream(rs.stream.depth, FRAME_W, FRAME_H, rs.format.z16, 30)
    profile = pipeline.start(config)
    align = rs.align(rs.stream.color)
    depth_scale = profile.get_device().first_depth_sensor().get_depth_scale()

    def grab():
        fs = align.process(pipeline.wait_for_frames())
        cf, df = fs.get_color_frame(), fs.get_depth_frame()
        if not cf or not df:
            return None
        depth_m = np.asanyarray(df.get_data()).astype(np.float32) * depth_scale
        intr = df.profile.as_video_stream_profile().intrinsics
        return np.asanyarray(cf.get_data()), depth_m, intr

    print("步驟1: 在插頭上緣畫線")
    plug = capture_line_template(grab, pipeline, "plug top edge")
    print("步驟2: 在插座上緣畫線")
    socket = capture_line_template(grab, pipeline, "socket top edge")

    guide = setup_reference(grab, plug, socket)
    ghost = make_ghost(socket.reg_frame, plug, socket, None)
    ghost_on = True
    presence, was_absent = PresenceTracker(), False
    bridge = None
    if "--tablet" in sys.argv:                          # 把引導送到 server.py 的平板模擬器（見 tablet_bridge_image.py）
        try:
            from tablet_bridge_image import TabletBridge
            bridge = TabletBridge(https="--https" in sys.argv, images="--no-image" not in sys.argv)
            bridge.start()
            print(f"平板模擬器已啟動：只有文字提示請開 {bridge.url()}")
            if bridge.images:
                print(f"                  文字加影像（含虛影）請開 {bridge.url('view')}      （不送影像：加 --no-image；虛影開關：按 o）")
        except Exception as e:
            print("平板模擬器啟動失敗（確認 server.py、tablet_bridge_image.py 在同一個資料夾，且已安裝 aiohttp）:", e)
            bridge = None
    pose_log = PoseLogger(maxlen=600)
    print("零件擺在註冊的位置、插頭插緊時按 's' 校準，'r' 清除基準，'t' 重新畫線，'y' 重新建立位置基準，"
          "'k' 清空記錄，'l' 存記錄，'q' 離開")

    seated_mm = None
    plug_hist, sock_hist = deque(maxlen=DEPTH_HISTORY_FRAMES), deque(maxlen=DEPTH_HISTORY_FRAMES)
    last_top = ()
    have_ref = lambda: guide.ref_z is not None

    try:
        while True:
            g = grab()
            if not g:
                continue
            img, depth_m, intr = g
            raw_view = img.copy() if (bridge is not None and bridge.frame_due()) else None      # 送給平板用的乾淨影像（沒有除錯文字）
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

            # 其中一個範本找到時，另一個只在「預期位置」附近找（見 find_pair()），不是整張畫面搜尋；
            # 兩個都還沒找到過（或附近找不到）時才整張畫面搜尋，跟原來一樣不使用上一幀的位置
            p_pt, p_score, p_sc, s_pt, s_score, s_sc = find_pair(plug, socket, gray)

            # 零件在不在原位：兩個範本都抓不到、而且最近一次量到的距離也離註冊時太遠，才算「未偵測到零件」
            # （guide.dz 是最近一次成功量到的偏移，範本暫時抓不到時仍保留上一次的值，可以當作近況判斷）
            both_missing = p_pt is None and s_pt is None
            region_ok = guide.dz is None or abs(guide.dz) <= NOT_PRESENT_MM
            absent = have_ref() and presence.update(both_missing, region_ok)
            if absent and not was_absent:
                guide.reset_all()
                last_top = ()
                print("未偵測到零件：請把零件放回畫線時的位置"
                      + (f"（離相機約 {guide.ref_z * 1000:.0f} mm）" if guide.ref_z else ""))
            elif was_absent and not absent:
                print("已偵測到零件")
            was_absent = absent

            dist = None
            if p_pt is not None and s_pt is not None:
                po, so = (p_pt[0], p_pt[1] + DEPTH_OFFSET_PX), (s_pt[0], s_pt[1] + DEPTH_OFFSET_PX)
                pz = box_depth_median(depth_m, plug.last_box) if plug.last_box is not None else get_region_depth_m(depth_m, *po)
                sz = box_depth_median(depth_m, socket.last_box) if socket.last_box is not None else get_region_depth_m(depth_m, *so)
                if pz > 0:
                    plug_hist.append(pz)
                if sz > 0:
                    sock_hist.append(sz)
                pz_s = float(np.median(plug_hist)) if plug_hist else 0.0
                sz_s = float(np.median(sock_hist)) if sock_hist else 0.0
                dist = distance_mm(po, pz_s, so, sz_s, intr)
                cv2.line(img, (int(p_pt[0]), int(p_pt[1])), (int(s_pt[0]), int(s_pt[1])), (255, 255, 0), 1)
                if have_ref() and not absent and pz_s > 0 and sz_s > 0:
                    guide.update((pz_s + sz_s) / 2.0, p_pt, s_pt, intr)

            instr = [] if (absent or not have_ref()) else guide.instructions()
            top = tuple(t[0] for t in instr[:2])
            if top != last_top:                     # 提示內容改變時，在終端機印一次
                if not top and last_top:
                    print("位置已回到註冊時的範圍")
                for t in instr[:2]:
                    print(t[2])
                last_top = top

            # 記錄（每一幀一列）：用來決定 MATCH_THRESHOLD、POS_TOL_MM、DEPTH_TOL_MM（按 k 清空、按 l 存檔）
            if have_ref():
                pose_log.record(p_pt, p_score, s_pt, s_score, dist,
                                 guide.dx, guide.dy, guide.dz,
                                 guide.mx.state, guide.my.state, guide.mz.state, absent)

            # 註冊時的目標位置（青色）：把零件移到讓綠色、紫色的點對準這兩個十字
            if have_ref():
                for tr, name in ((plug, "plug"), (socket, "socket")):
                    tx, ty = int(tr.reg_pt[0]), int(tr.reg_pt[1])
                    cv2.drawMarker(img, (tx, ty), (255, 255, 0), cv2.MARKER_CROSS, 18, 1)
                    cv2.putText(img, f"target {name}", (tx + 10, ty - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (255, 255, 0), 1)

            for tr, pt, sc, scale, col in ((plug, p_pt, p_score, p_sc, (0, 255, 0)),
                                           (socket, s_pt, s_score, s_sc, (255, 0, 255))):
                if pt is not None:
                    cv2.circle(img, (int(pt[0]), int(pt[1])), 5, col, -1)
                    cv2.putText(img, f"{tr.label.split()[0]} {sc:.2f} s={scale:.2f}",
                                (int(pt[0]) + 8, int(pt[1])), cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1)

            # 沒過門檻的最佳候選：用空心圈標出來，讓你判斷它是不是其實配對對了、只是分數偏低
            for tr, pt_found, col in ((plug, p_pt, (0, 255, 0)), (socket, s_pt, (255, 0, 255))):
                if pt_found is None and tr.candidate is not None:
                    cpt, csc = tr.candidate
                    cv2.circle(img, (int(cpt[0]), int(cpt[1])), 7, col, 1)
                    cv2.putText(img, f"{tr.label.split()[0]}? {csc:.2f} (< {MATCH_THRESHOLD:.2f})",
                                (int(cpt[0]) + 10, int(cpt[1]) + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.4, col, 1)

            settling = have_ref() and not absent and guide.settling()
            warming = (have_ref() and not absent and not instr and not settling
                       and not guide.ready(need_xy=(p_pt is not None and s_pt is not None)))
            off = bool(instr) or settling
            gate = (off or absent or warming) and GATE_RESULT_BY_POSE

            if both_missing:
                status, color = "Part not detected", (0, 0, 255)
            elif dist is None:
                status, color = f"template not found (plug {p_score:.2f}, socket {s_score:.2f})", (0, 0, 255)
            elif warming and GATE_RESULT_BY_POSE and not off:
                status, color = f"checking pose - not judged yet (distance={dist:.1f}mm)", (0, 200, 255)
            elif gate:
                status, color = f"reposition the part - not judged (distance={dist:.1f}mm)", (0, 165, 255)
            elif seated_mm is None:
                status, color = f"distance={dist:.1f}mm (press 's' to calibrate)", (0, 255, 255)
            else:
                diff = dist - seated_mm
                ok = diff <= TOLERANCE_MM
                status = f"{'OK seated' if ok else 'NG not seated'} (diff={diff:+.1f}mm)"
                color = (0, 255, 0) if ok else (0, 0, 255)
            cv2.putText(img, status, (10, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)

            if not have_ref():
                cv2.putText(img, "position guidance disabled (press y)", (10, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.45,
                            (180, 180, 180), 1)
            elif both_missing:
                cv2.putText(img, f"(plug {p_score:.2f}, socket {s_score:.2f}, threshold {MATCH_THRESHOLD:.2f})"
                                 + ("" if region_ok else "  last known position was far from registered"),
                            (10, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1)
            else:
                dxs = "-" if guide.dx is None else f"{guide.dx:+.0f}"
                dys = "-" if guide.dy is None else f"{guide.dy:+.0f}"
                dzs = "-" if guide.dz is None else f"{guide.dz:+.0f}"
                cv2.putText(img, f"off by: x {dxs}  y {dys}  z {dzs} mm (tol {POS_TOL_MM:.0f}/{POS_TOL_MM:.0f}/{DEPTH_TOL_MM:.0f})",
                            (10, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1)
                if dist is None and not instr:
                    put_text_plate(img, "depth matches the registered position; template not found - align with the cyan"
                                        " targets, or check threshold / light", (10, 84), (0, 200, 255), 0.4)

            if absent:                                     # 文字引導（使用者看不到相機畫面，所以不靠任何疊在畫面上的影像）
                put_text_plate(img, "Put the part back where you drew the lines", (10, FRAME_H - 42), (0, 165, 255), 0.55)
                put_text_plate(img, (f"(~{guide.ref_z * 1000:.0f} mm from the camera)" if guide.ref_z else ""),
                               (10, FRAME_H - 20), (0, 165, 255), 0.5)
            elif instr:                                     # 最需要先處理的兩項，最大的在最下面
                put_text_plate(img, "Move the part back to the registered position:", (10, FRAME_H - 20 - 22 * len(instr[:2])),
                               (0, 200, 255), 0.45)
                for i, t in enumerate(instr[:2]):
                    put_text_plate(img, "-> " + t[1], (10, FRAME_H - 20 - 22 * (len(instr[:2]) - 1 - i)), (0, 165, 255), 0.55)
            elif settling:
                put_text_plate(img, "Position OK - confirming...", (10, FRAME_H - 20), (0, 255, 0), 0.55)
            elif warming and dist is not None:
                put_text_plate(img, "Checking the position... hold still", (10, FRAME_H - 20), (0, 200, 255), 0.55)
            elif have_ref() and dist is not None:
                put_text_plate(img, "Position OK", (10, FRAME_H - 20), (0, 255, 0), 0.5)
            if bridge is not None and have_ref():           # 送給平板：一次只送最需要先處理的一項
                result = None
                if absent:
                    b_state = "absent"
                elif instr:
                    b_state = "adjust"
                elif settling or warming:
                    b_state = "confirming"              # 姿態還在判定中（還沒確認穩定）：提示手離開零件
                elif both_missing or dist is None:
                    b_state = "unmatched"
                else:
                    b_state = "aligned"                 # 已引導到位：送出實際的插緊判定結果，不是單純「已到位」
                    if seated_mm is None:
                        result = (False, f"已到位，尚未校準插緊基準（距離 {dist:.0f} mm，按 's' 校準）")
                    else:
                        diff = dist - seated_mm
                        ok = diff <= TOLERANCE_MM
                        result = (ok, f"{'OK 已插緊' if ok else 'NG 未插緊'}（差 {diff:+.1f} mm）")
                bridge.send_state(b_state, instr, result)
                if raw_view is not None:                    # 影像：即時畫面 + 虛影 + 目標十字，一秒約 10 張
                    if ghost is not None and ghost_on:
                        draw_ghost(raw_view, ghost)
                    for tr in (plug, socket):
                        cv2.drawMarker(raw_view, (int(tr.reg_pt[0]), int(tr.reg_pt[1])), (255, 255, 0), cv2.MARKER_CROSS, 18, 1)
                    if TABLET_IMAGE_SCALE != 1.0:
                        raw_view = cv2.resize(raw_view, None, fx=TABLET_IMAGE_SCALE, fy=TABLET_IMAGE_SCALE,
                                              interpolation=cv2.INTER_AREA)
                    ok_enc, buf = cv2.imencode(".jpg", raw_view, [cv2.IMWRITE_JPEG_QUALITY, TABLET_JPEG_QUALITY])
                    if ok_enc:
                        bridge.send_frame(buf.tobytes())
            cv2.imshow("Line Tracking (pose guidance)", img)

            key = cv2.waitKey(1) & 0xFF
            if 65 <= key <= 90:
                key += 32
            if key == ord('q'):
                break
            elif key == ord('s'):
                if dist is not None and not gate:
                    seated_mm = dist
                    print(f"已插緊基準校準完成: {seated_mm:.1f}mm")
                elif off:
                    print("目前零件的位置偏離註冊時的狀態，請先照提示移動，再校準")
                else:
                    print("目前抓不到兩個範本，無法校準")
            elif key == ord('r'):
                seated_mm = None
                print("已插緊基準已清除，請重新按's'校準")
            elif key == ord('o'):
                ghost_on = not ghost_on
                print("送給平板的影像：", "疊上虛影" if ghost_on else "不疊虛影（只有即時畫面與目標十字）")
            elif key == ord('y'):
                print("請確認零件目前擺在「想要的位置」，正在建立位置基準...")
                guide, last_top = setup_reference(grab, plug, socket), ()
            elif key == ord('l'):
                pose_log.save()
            elif key == ord('k'):
                pose_log.clear()
            elif key == ord('t'):
                print("步驟1: 在插頭上緣畫線")
                plug = capture_line_template(grab, pipeline, "plug top edge")
                print("步驟2: 在插座上緣畫線")
                socket = capture_line_template(grab, pipeline, "socket top edge")
                seated_mm = None
                plug_hist.clear()
                sock_hist.clear()
                guide = setup_reference(grab, plug, socket)
                ghost = make_ghost(socket.reg_frame, plug, socket, None)
                last_top = ()
    finally:
        if bridge is not None:
            bridge.stop()
        pipeline.stop()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
    sys.exit(0)
