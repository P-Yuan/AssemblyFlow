// src/app/assembly/DepthCameraModal.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { JointCheck, getPhotoUrl, uploadPhotoToServer } from "./types";

// 瀏覽器無法直接讀深度資料，所以連到本機執行的 camera_server/depth_server.py
const DEPTH_CAMERA_URL = process.env.NEXT_PUBLIC_DEPTH_CAMERA_URL || "http://localhost:8765";
const TEMPLATE_PADDING = 10; // 要跟 depth_server.py 的 TEMPLATE_PADDING 一致，只用來預覽會被截取當範本的藍框
const POLL_INTERVAL_MS = 200;

type Target = "plug" | "socket";
type Point = { x: number; y: number };

interface TrackedLine {
  tracked: boolean;
  score: number;
  line: [[number, number], [number, number]]; // 使用者畫的線（畫線當下的位置）
  x: number | null;
  y: number | null;
  xyz_mm: [number, number, number] | null;
}

interface DepthStatus {
  frame_width: number;
  frame_height: number;
  plug: TrackedLine | null;   // null 代表還沒畫線
  socket: TrackedLine | null;
  distance_mm: number | null;
  seated_distance_mm: number | null;
  diff_mm: number | null;
  ok: boolean | null;         // null 代表還沒判定（追蹤不到兩條線 / 還沒建立距離基準）
  tolerance_mm: number;
  ref_distance_mm: number | null; // 兩條線畫好後，伺服器自動取樣的「離相機多遠」基準，純粹記錄用
  missing_lines: ("插頭" | "插座")[]; // 目前這一幀追蹤不到的線（還會持續偵測下一幀，不代表永久遺失）
  guidance_text: string;      // 伺服器算好的引導文字，空字串代表不用特別提示
}

const TARGET_LABEL: Record<Target, string> = { plug: "插頭上緣", socket: "插座上緣" };
const TARGET_COLOR: Record<Target, string> = { plug: "#22c55e", socket: "#d946ef" };

interface DepthCameraModalProps {
  partName: string;              // 正在替哪個零件辨識，只用來顯示
  savedCheck: JointCheck | null; // 這個零件目前已儲存的結果；null 代表還沒存過
  onSave: (check: JointCheck) => void;
  onClose: () => void;
}

// 彈出視窗：顯示深度攝影機畫面，讓使用者在插頭/插座上緣各畫一條線，追蹤兩條線的 3D 距離判斷是否插緊
export default function DepthCameraModal({ partName, savedCheck, onSave, onClose }: DepthCameraModalProps) {
  const [status, setStatus] = useState<DepthStatus | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null); // null 代表第一次連線中
  const [drawTarget, setDrawTarget] = useState<Target | null>(null); // 目前正在畫哪一條線；null 代表沒有在畫
  const [line, setLine] = useState<[Point, Point] | null>(null);     // 正在畫的線（攝影機畫面的像素座標）
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "info"; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // 這個零件自己的容許值（差距在這個範圍內算插緊）：有存過結果就先用存檔的值，沒有就先空著，
  // 等伺服器端的目前值（全域預設）回來再帶入，之後只靠使用者編輯，不會被輪詢結果蓋掉
  const [toleranceInput, setToleranceInput] = useState(
    savedCheck?.toleranceMm != null ? String(savedCheck.toleranceMm) : ""
  );
  const toleranceLoaded = useRef(savedCheck?.toleranceMm != null);

  const frameW = status?.frame_width ?? 640;
  const frameH = status?.frame_height ?? 480;

  // 剛開啟時：
  // - 全新的辨識結合（還沒存過結果）：先清空伺服器端殘留的狀態。depth_server.py 是持續在背景跑的單一行程，
  //   不知道網站現在換了零件，如果不清，範本/距離會繼續顯示/追蹤上一個零件測試時的結果，看起來就像
  //   「打開又出現上次的資訊」。
  // - 已經存過結果：先看伺服器目前有沒有同時抓到插頭/插座——如果有（例如同一次連線中途關掉再打開），
  //   代表伺服器記憶體裡的範本還是熱的，不用動它，直接沿用。如果沒有（例如 depth_server.py 重開過），
  //   才把存檔裡的截圖 + 畫線座標丟回去，請伺服器照著重建範本，不用使用者重新畫線。
  //   已插緊基準（距離基準）是現場量出來的物理量測結果，沒辦法這樣還原，重建完範本後還是要重新建立。
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      if (!savedCheck) {
        fetch(`${DEPTH_CAMERA_URL}/reset_all`, { method: "POST" }).catch(() => {});
        return;
      }
      if (savedCheck.toleranceMm != null) {
        // 伺服器的容許值是整個行程共用的狀態，不會記得「這是哪個零件」，重新辨識已存過的零件時
        // 要把當初存的值送回去，不然會變成剛啟動時的全域預設
        fetch(`${DEPTH_CAMERA_URL}/set_tolerance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mm: savedCheck.toleranceMm }),
        }).catch(() => {});
      }
      try {
        const statusRes = await fetch(`${DEPTH_CAMERA_URL}/status`);
        if (statusRes.ok) {
          const data: DepthStatus = await statusRes.json();
          if (data.plug && data.socket) return; // 伺服器上已經有範本了，不用重建
        }
        const imgRes = await fetch(getPhotoUrl(savedCheck.snapshot));
        if (!imgRes.ok) throw new Error();
        const blob = await imgRes.blob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const imageB64 = btoa(binary);
        const importRes = await fetch(`${DEPTH_CAMERA_URL}/import_templates`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image: imageB64, plug_line: savedCheck.plugLine, sock_line: savedCheck.socketLine }),
        });
        if (!importRes.ok) throw new Error();
        if (!cancelled) {
          setMessage({ type: "info", text: "已從上次儲存的截圖自動重建範本，請重新建立距離基準" });
        }
      } catch {
        if (!cancelled) setMessage({ type: "error", text: "自動重建範本失敗，請重新畫線" });
      }
    };
    init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在剛開啟時執行一次，之後 savedCheck 變動不用再觸發
  }, []);

  // 定時輪詢追蹤結果，同時用來判斷伺服器是否還連得上
  useEffect(() => {
    let cancelled = false;
    let inFlight = false; // 上一次的 fetch 還沒回來就不要再送新的，不然 setInterval 不會等，會一直疊加連線數
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(`${DEPTH_CAMERA_URL}/status`);
        if (!res.ok) throw new Error();
        const data: DepthStatus = await res.json();
        if (!cancelled) {
          setStatus(data);
          setConnected(true);
        }
      } catch {
        if (!cancelled) setConnected(false);
      } finally {
        inFlight = false;
      }
    };
    poll();
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // 全新的辨識結合（沒有存過的容許值）：第一次輪詢到伺服器目前的容許值（全域預設）時，帶入輸入框一次，
  // 之後只靠使用者自己編輯，不會每 200ms 被輪詢結果蓋掉
  useEffect(() => {
    if (!toleranceLoaded.current && status?.tolerance_mm != null) {
      setToleranceInput(String(status.tolerance_mm));
      toleranceLoaded.current = true;
    }
  }, [status?.tolerance_mm]);

  // 回傳值：成功時是伺服器回的 JSON（可能是空物件），失敗時是 null（錯誤訊息已經用 setMessage 顯示了）
  const postCommand = async (path: string, body?: object): Promise<Record<string, unknown> | null> => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`${DEPTH_CAMERA_URL}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      if (!res.ok) {
        // 伺服器的錯誤是用 text=... 回的（aiohttp HTTPException），不是 JSON，所以失敗時讀 text
        const text = await res.text().catch(() => "");
        throw new Error(text || "指令執行失敗");
      }
      return await res.json().catch(() => ({}));
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "無法連線到深度攝影機伺服器" });
      return null;
    } finally {
      setBusy(false);
    }
  };

  // 滑鼠位置換算成攝影機畫面的像素座標（畫面顯示時會被縮放，所以要用顯示尺寸換算回去）
  const getFramePoint = (e: React.MouseEvent<HTMLDivElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(Math.min(frameW - 1, Math.max(0, ((e.clientX - rect.left) / rect.width) * frameW))),
      y: Math.round(Math.min(frameH - 1, Math.max(0, ((e.clientY - rect.top) / rect.height) * frameH))),
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drawTarget) return;
    const point = getFramePoint(e);
    setLine([point, point]);
    setDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragging || !line) return;
    setLine([line[0], getFramePoint(e)]);
  };

  const handleStartDraw = (target: Target) => {
    setDrawTarget(target);
    setLine(null);
    setMessage({ type: "info", text: `請在畫面中【${TARGET_LABEL[target]}】的邊緣上拖曳畫一條線，畫好後按「確認」` });
  };

  const handleCancelDraw = () => {
    setDrawTarget(null);
    setLine(null);
    setMessage(null);
  };

  const handleConfirmLine = async () => {
    if (!drawTarget || !line) return;
    const [p1, p2] = line;
    if (p1.x === p2.x && p1.y === p2.y) return;
    const data = await postCommand("/template", {
      target: drawTarget,
      points: [[p1.x, p1.y], [p2.x, p2.y]],
    });
    if (data) {
      setMessage({ type: "info", text: `【${TARGET_LABEL[drawTarget]}】範本已擷取` });
      setDrawTarget(null);
      setLine(null);
      // 範本重畫了，伺服器端的距離基準會被清掉（depth_server.py 的 /template），畫面會自動反映
      // seated_distance_mm 變成 null，不用前端另外清狀態
    }
  };

  // 建立距離基準：插頭插緊時按一下，把目前量到的距離存成「已插緊」基準，之後差值在容許範圍內就判定插緊
  const handleCalibrate = async () => {
    if (await postCommand("/calibrate")) {
      setMessage({ type: "info", text: "距離基準已建立，可以開始進行插緊測試" });
    }
  };

  const handleReset = async () => {
    if (await postCommand("/reset")) {
      setMessage({ type: "info", text: "距離基準已清除，請重新建立" });
    }
  };

  // 使用者自己訂這個零件的容許值（取代全域預設），存檔時會一起存進 JointCheck.toleranceMm
  const handleSetTolerance = async () => {
    const mm = Number(toleranceInput);
    if (!Number.isFinite(mm) || mm <= 0) {
      setMessage({ type: "error", text: "容許值必須是大於 0 的數字" });
      return;
    }
    if (await postCommand("/set_tolerance", { mm })) {
      setMessage({ type: "info", text: `容許值已設定為 ${mm} mm` });
    }
  };

  // 抓目前畫面當截圖上傳，連同兩條線與已插緊基準一起交給步驟表單
  const handleSave = async () => {
    if (!status?.plug || !status?.socket || status.seated_distance_mm == null) return;
    setIsSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`${DEPTH_CAMERA_URL}/snapshot`);
      if (!res.ok) throw new Error("無法取得攝影機截圖");
      const blob = await res.blob();
      const snapshot = await uploadPhotoToServer(new File([blob], `joint-check-${Date.now()}.jpg`, { type: "image/jpeg" }));
      onSave({
        frameWidth: status.frame_width,
        frameHeight: status.frame_height,
        plugLine: status.plug.line,
        socketLine: status.socket.line,
        seatedDistanceMm: status.seated_distance_mm,
        toleranceMm: status.tolerance_mm,
        snapshot,
        savedAt: new Date().toISOString(),
        ...(status.ref_distance_mm != null ? { refDistanceMm: status.ref_distance_mm } : {}),
      });
      setMessage({ type: "info", text: `✅ 已儲存到【${partName}】` });
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "儲存失敗，請再試一次" });
    } finally {
      setIsSaving(false);
    }
  };

  const lineIsValid = line !== null && (line[0].x !== line[1].x || line[0].y !== line[1].y);
  const bothLinesDrawn = !!status?.plug && !!status?.socket;

  // 正在畫的線往外擴後，實際會被截取當範本的範圍
  const templateRect = line && {
    x1: Math.max(0, Math.min(line[0].x, line[1].x) - TEMPLATE_PADDING),
    y1: Math.max(0, Math.min(line[0].y, line[1].y) - TEMPLATE_PADDING),
    x2: Math.min(frameW, Math.max(line[0].x, line[1].x) + TEMPLATE_PADDING),
    y2: Math.min(frameH, Math.max(line[0].y, line[1].y) + TEMPLATE_PADDING),
  };

  let resultText = "";
  let resultClass = "";
  if (!bothLinesDrawn) {
    resultText = "請先畫好插頭與插座上緣兩條線";
    resultClass = "bg-gray-100 text-gray-500 border-gray-200";
  } else if (status?.distance_mm == null) {
    // 持續偵測中，不是永久遺失：伺服器會給比較具體的文字（例如追蹤不到哪一條線），沒有的話才用通用訊息
    resultText = status?.guidance_text || "追蹤不到兩條線，持續偵測中...";
    resultClass = "bg-red-50 text-red-600 border-red-200";
  } else if (status.ok == null) {
    // 還沒建立距離基準，伺服器已經把這個訊息算好了
    resultText = status.guidance_text || "請建立距離基準";
    resultClass = "bg-amber-50 text-amber-700 border-amber-200";
  } else {
    const diff = status.diff_mm ?? 0;
    resultText = `${status.ok ? "✅ OK 已插緊" : "❌ NG 未插緊"}（diff = ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} mm）`;
    resultClass = status.ok ? "bg-green-50 text-green-700 border-green-300" : "bg-red-50 text-red-600 border-red-300";
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* 標題列 */}
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h3 className="text-base font-bold text-gray-900">🎥 辨識結合是否正確：{partName}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-xl leading-none"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-3">
          {connected === false && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 space-y-1">
              <p className="font-bold">無法連線到深度攝影機伺服器（{DEPTH_CAMERA_URL}）</p>
              <p>請確認 RealSense 已接上電腦，並在專案資料夾執行：</p>
              <pre className="bg-white border border-red-100 rounded p-2 text-gray-700">
                {"cd camera_server\npip install -r requirements.txt\npython depth_server.py"}
              </pre>
              <p className="text-red-500">伺服器啟動後畫面會自動連上。</p>
            </div>
          )}
          {connected === null && <p className="text-sm text-gray-400">連線到深度攝影機中...</p>}

          {/* 攝影機畫面 + 畫線用的覆蓋層 */}
          {connected && (
            <div className="relative w-full bg-black rounded-lg overflow-hidden select-none">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${DEPTH_CAMERA_URL}/stream`} alt="深度攝影機畫面" draggable={false} className="w-full block" />
              <div
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={() => setDragging(false)}
                onMouseLeave={() => setDragging(false)}
                className={`absolute inset-0 ${drawTarget ? "cursor-crosshair" : ""}`}
              >
                <svg viewBox={`0 0 ${frameW} ${frameH}`} preserveAspectRatio="none" className="w-full h-full pointer-events-none">
                  {drawTarget && line && templateRect && (
                    <>
                      <rect
                        x={templateRect.x1}
                        y={templateRect.y1}
                        width={templateRect.x2 - templateRect.x1}
                        height={templateRect.y2 - templateRect.y1}
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth={1}
                      />
                      <line
                        x1={line[0].x}
                        y1={line[0].y}
                        x2={line[1].x}
                        y2={line[1].y}
                        stroke={TARGET_COLOR[drawTarget]}
                        strokeWidth={2}
                      />
                    </>
                  )}
                </svg>
              </div>
            </div>
          )}

          {message && (
            <p className={`text-xs ${message.type === "error" ? "text-red-500" : "text-blue-600"}`}>{message.text}</p>
          )}

          {/* 容許值設定：差距在這個範圍內算插緊，跟畫線/校準的進度無關，隨時可以調 */}
          <div className="flex items-center gap-2 text-xs bg-gray-50 border border-gray-200 rounded-lg p-2">
            <label htmlFor="toleranceInput" className="text-gray-500 font-medium shrink-0">
              容許值（mm，差距在這個範圍內判定插緊）
            </label>
            <input
              id="toleranceInput"
              type="number"
              step="0.1"
              min="0.1"
              value={toleranceInput}
              onChange={(e) => setToleranceInput(e.target.value)}
              className="w-20 p-1 border border-gray-300 rounded text-xs"
            />
            <button
              type="button"
              onClick={handleSetTolerance}
              disabled={busy || !connected}
              className="border border-gray-300 text-xs px-2 py-1 rounded hover:bg-gray-50 transition disabled:opacity-50"
            >
              套用
            </button>
          </div>

          {/* 畫線控制 */}
          <div className="flex flex-wrap gap-2">
            {drawTarget ? (
              <>
                <button
                  type="button"
                  onClick={handleConfirmLine}
                  disabled={!lineIsValid || busy}
                  className="bg-blue-600 text-white text-sm font-medium px-3 py-1.5 rounded-lg hover:bg-blue-700 transition disabled:bg-blue-300"
                >
                  ✔ 確認【{TARGET_LABEL[drawTarget]}】
                </button>
                <button
                  type="button"
                  onClick={handleCancelDraw}
                  className="border border-gray-300 text-sm px-3 py-1.5 rounded-lg hover:bg-gray-50 transition"
                >
                  取消
                </button>
              </>
            ) : (
              (["plug", "socket"] as Target[]).map((target, index) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => handleStartDraw(target)}
                  disabled={!connected}
                  className="bg-gray-700 text-white text-sm font-medium px-3 py-1.5 rounded-lg hover:bg-gray-800 transition disabled:bg-gray-300"
                >
                  {index + 1}. {status?.[target] ? "重畫" : "畫"}{TARGET_LABEL[target]}
                </button>
              ))
            )}
          </div>

          {/* 建立距離基準：要先畫好兩條線才能按，插頭插緊時按一下，之後差值在容許範圍內就判定插緊 */}
          {bothLinesDrawn && !drawTarget && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCalibrate}
                disabled={busy || status?.distance_mm == null}
                className="bg-green-600 text-white text-sm font-medium px-3 py-1.5 rounded-lg hover:bg-green-700 transition disabled:bg-green-300"
              >
                3. {status?.seated_distance_mm != null ? "重新建立" : "建立"}距離基準
              </button>
              {status?.seated_distance_mm != null && (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={busy}
                  className="border border-gray-300 text-sm px-3 py-1.5 rounded-lg hover:bg-gray-50 transition"
                >
                  清除距離基準
                </button>
              )}
            </div>
          )}

          {/* 追蹤結果 */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            {(["plug", "socket"] as Target[]).map((target) => {
              const tracked = status?.[target];
              return (
                <div key={target} className="p-2 bg-gray-50 border border-gray-200 rounded-lg">
                  <p className="font-bold" style={{ color: TARGET_COLOR[target] }}>● {TARGET_LABEL[target]}</p>
                  {!tracked ? (
                    <p className="text-gray-400">尚未畫線</p>
                  ) : tracked.tracked ? (
                    <>
                      <p className="text-gray-600">相似度 {tracked.score.toFixed(2)}</p>
                      {tracked.xyz_mm && status?.seated_distance_mm != null && (
                        <p className="text-gray-500">
                          3D: ({tracked.xyz_mm.map((v) => v.toFixed(1)).join(", ")}) mm
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-red-500">追蹤不到（相似度 {tracked.score.toFixed(2)}）</p>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`p-3 border rounded-lg text-sm font-bold ${resultClass}`}>{resultText}</div>

          {/* 本步驟已儲存的結果，讓使用者確認自己有存到 */}
          {savedCheck ? (
            <div className="flex items-center gap-3 p-2 bg-green-50 border border-green-300 rounded-lg text-xs text-green-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={getPhotoUrl(savedCheck.snapshot)} alt="已儲存的截圖" className="w-20 h-15 object-cover rounded border border-green-200" />
              <div>
                <p className="font-bold">✅【{partName}】已儲存結合檢查</p>
                <p>已插緊基準 {savedCheck.seatedDistanceMm.toFixed(1)} mm（容許 +{savedCheck.toleranceMm} mm）</p>
                <p className="text-green-600">儲存時間：{new Date(savedCheck.savedAt).toLocaleString()}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-400">【{partName}】尚未儲存結合檢查。畫好兩條線並校準後，按「儲存」即可存到這個零件。</p>
          )}
        </div>

        <div className="p-4 border-t border-gray-200 flex gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={busy || isSaving || !bothLinesDrawn || status?.seated_distance_mm == null}
            className="flex-1 bg-amber-500 text-white font-bold p-2.5 rounded-lg hover:bg-amber-600 transition disabled:bg-amber-200"
          >
            {isSaving ? "儲存中..." : savedCheck ? "💾 重新儲存" : "💾 儲存"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 bg-blue-600 text-white font-bold p-2.5 rounded-lg hover:bg-blue-700 transition"
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}
