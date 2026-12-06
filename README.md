# AssemblyFlow：組裝流程平台結合模擬智慧眼鏡

> 把紙本 SOP 轉成在操作者視野中逐步顯示、並**自動確認**的組裝流程。
> 用物件辨識確認零件，用 Intel RealSense D435 深度攝影機從側邊驗證零件「有沒有插到位」，
> 補上現有智慧眼鏡方案只能「提示」、無法「驗證」的缺口。目前以平板模擬智慧眼鏡畫面。

<p align="center">
  <a href="https://www.youtube.com/watch?v=E5DVZL2pJV0">
    <img src="docs/glasses-sim-demo.png" width="80%" alt="平板模擬智慧眼鏡：結合檢測時，左下角顯示深度攝影機的引導影像與虛影（點擊觀看 Demo 影片）">
  </a>
</p>
<p align="center"><b>▶ <a href="https://www.youtube.com/watch?v=E5DVZL2pJV0">觀看 Demo 影片（YouTube）</a></b></p>
<p align="center"><sub>結合檢測步驟：主畫面為平板鏡頭（即時辨識零件），左下角為深度攝影機的引導影像，疊上設定時零件的半透明虛影供對位</sub></p>

## 系統架構

![系統架構圖](docs/architecture.png)

系統分為兩個階段：

**設定階段**：操作者在網頁上完成一次設定即可。
1. 以 AIMaker 平台（實驗室既有的模型訓練平台）訓練的 TFLite 零件辨識模型為基礎，選擇綁定的專案與版本，零件類別會自動帶入。
2. 在步驟設定網頁建立每一步「使用哪些零件 → 產出什麼零件」，形成流程圖。
3. 對需要插接的步驟設定**結合檢測基準**：網頁連到本機的深度服務取得 D435 畫面，使用者在插頭上緣與插座上緣各畫一條基準線，並在零件確實插緊時量測，記錄當下的影像、三維距離與零件位置。
4. 整份流程以 JSON 格式儲存，連同圖片交由後端伺服器保存。

**執行階段**：處理端（PC）＋平板（模擬智慧眼鏡）＋ D435。
1. 平板以瀏覽器開啟處理端提供的頁面，不需安裝 App，每 300 ms 透過 WebSocket 把鏡頭畫面送到處理端。
2. 處理端用 TFLite 模型辨識零件，推送辨識框、步驟說明與提示。
3. 結合檢測步驟中，處理端以範本比對找出插頭與插座的位置，計算兩點的三維距離並和插緊基準比較；同時以虛影與方向提示，引導使用者把零件擺回可信的量測位置。

## 技術重點
- **不需訓練的結合檢測**：以使用者畫的兩條基準線周圍影像作為範本，用 OpenCV `matchTemplate` 定位。採用多尺度範本與「粗搜尋後細調」兩階段搜尋，找到一端後，另一端只在相對位置附近搜尋，以降低誤配。更換零件時只需重新畫線並量一次插緊基準。
- **三維距離而非像素距離**：彩色與深度串流對齊後，於兩個範本框內取深度中位數，加上 5 幀時間濾波，再用相機內參反投影成三維座標、計算實際距離（mm）。量測結果不受拍攝距離影響。
- **擺放引導**：記錄設定時零件的畫面位置與離相機距離。執行時逐幀比較，偏離超過容許值就提示往哪個方向移動幾 mm，並暫停輸出 OK／NG。提示採遲滯設計（進入與解除的門檻不同，切換後至少維持一段時間），避免抖動。
- **狀態機判定**：`absent` / `adjust` / `confirming` / `unmatched` / `aligned` 五種狀態，只有在 `aligned` 時才判定「距離 − 插緊基準 ≤ 容差」，並需連續維持 0.5 秒才回報 OK。
- **用實驗決定參數**：判定過程可存成 CSV，再用 `analyze_logs.py` 分析，以資料決定比對門檻與擺放容許值（見下方〈成果〉）。
- **解決 RealSense 阻塞問題**：`pyrealsense2` 的串流讀取是阻塞式呼叫，會卡住 HTTP 伺服器，因此深度服務用 `multiprocessing` 把「讀取 D435 串流」和「回應網頁請求」拆成兩個獨立行程。

## 專案結構
| 資料夾 | 技術 | 說明 |
|---|---|---|
| [`web/`](web/) | Next.js、React、TypeScript、Tailwind CSS | 步驟設定網頁（前端） |
| [`vision/`](vision/) | Python、OpenCV、pyrealsense2 | 結合檢測核心演算法（`pose_setup.py`）、桌面除錯工具、記錄分析 |
| [`vision/camera_server/`](vision/camera_server/) | aiohttp、multiprocessing | 設定階段給網頁呼叫的本機深度服務 |
| [`glasses-sim/`](glasses-sim/) | aiohttp WebSocket、LiteRT（TFLite）、HTML/JS | 執行階段：處理端（`server.py`、`detector.py`、`depth_check.py`）與平板頁面（`index.html`） |

> 架構圖中的**網頁後端伺服器**（NestJS + PostgreSQL，負責代理 AIMaker 登入、API 轉發、儲存步驟與圖片）由組員林祐群負責，不包含在這個 repo 中。

## 快速開始

**需求**：Python 3.10+、Node.js 20+、Intel RealSense D435（沒有相機時，glasses-sim 可以加 `--no-depth`，用終端機模擬判定結果）

```bash
# 1. 步驟設定網頁（需要搭配後端伺服器）
cd web
cp .env.example .env.local        # 設定 NEXT_PUBLIC_API_URL
npm install
npm run dev

# 2. 本機深度服務（網頁設定結合檢測基準時需要）
cd vision/camera_server
pip install -r requirements.txt
python depth_server.py            # http://localhost:8765

# 3. 執行階段：處理端 + 平板
cd glasses-sim
pip install aiohttp pillow numpy ai-edge-litert pyrealsense2 opencv-python cryptography
python ../vision/gen_cert.py      # 產生自簽憑證（平板瀏覽器開鏡頭需要 HTTPS）
python server.py --steps steps.json --https
# 平板瀏覽器開啟 https://<電腦IP>:8443/
```

各部分的詳細說明請見 [`vision/README.md`](vision/README.md)、[`glasses-sim/README.md`](glasses-sim/README.md)。

## 成果

組裝零件：Grove Temperature & Humidity Sensor Pro、Shield for Arduino（PCB）、4-Pin Cable。
硬體：Intel RealSense D435（640×480 @ 30 fps，彩色＋深度）、筆記型電腦（處理端）、平板（Chrome）。

### 參數實驗
| 實驗 | 方法 | 結果 |
|---|---|---|
| 範本比對門檻<br>`MATCH_THRESHOLD` | 記錄零件正常擺放與完全移出畫面兩種狀態，比較兩組的範本比對分數分布 | 零件不在畫面時，背景的誤配分數最高達 0.80；兩群分布的安全區間為 0.82–0.88，取 **0.85** |
| 擺放容許值<br>`POS_TOL_MM`、`DEPTH_TOL_MM` | 零件全程插緊，沿單一軸（左右 x、遠近 z）緩慢偏離註冊位置，持續記錄距離讀數；以「距離誤差 ≤ 容差一半且判定正確率 ≥ 98%」找出拐點，再乘上 0.7 的安全係數 | 遠近：±8 mm 內誤差 ≤ 0.25 mm → 取 **6 mm**<br>左右：±7 mm 內誤差 < 0.2 mm、正確率 99% → 取 **5 mm** |

### 整體判定準確率
以同一份步驟設定檔，將零件拿起、隨意放在鏡頭前，依虛影與方向提示歸位後按「判定」，每種零件重複 20 次：

| 零件 | 測試次數 | 判定正確 | 判定錯誤 | 範本抓不到 | 正確率 |
|---|---:|---:|---:|---:|---:|
| 較大零件（PCB 結合 Cable） | 20 | 15 | 5 | 0 | **75%** |
| 較小零件（Sensor 結合 Cable） | 20 | 5 | 6 | 9 | **25%** |

- 較大零件的正確率約 75%，顯示在擺放引導的輔助下，側視量測能在消費級深度攝影機上達到可用的判定。
- 較小零件的失敗大多停在「範本抓不到」，而不是進入判定後量錯距離：零件越小，基準線周圍能裁下的範本越小、紋理越少，在 0.85 的門檻下容易被判為未找到。**系統的瓶頸在定位，而非量測。**

### 未來改善
- 依零件大小動態調整範本範圍與比對門檻，或用 TFLite 辨識框輔助定位、取代手動畫線。
- 讓處理端自動從後端取得步驟與模型，去除手動匯出，並把判定結果回寫後端，供品質追溯。
- 部署到實體智慧眼鏡（例如 Epson BT-300）驗證相容性。
- 研究單張影像深度估計（monocular depth estimation），讓設定階段不需要深度攝影機。

## 團隊與分工
國立清華大學資訊工程學系 專題（2026 年）<!-- TODO：指導教授 -->

| 成員 | 負責項目 |
|---|---|
| **王品媛** | 步驟設定網頁前端（登入、專案管理、步驟編輯與流程圖、結合檢測基準設定介面）、步驟 JSON 格式設計；執行階段處理端全部程式（WebSocket 流程控制、TFLite 零件辨識、結合檢測模組、擺放引導、平板端頁面）；本機深度服務 |
| 林祐群 | 步驟設定網頁後端（NestJS、PostgreSQL、代理登入與 AIMaker API 串接、步驟與圖片儲存），不在這個 repo 中 |
