# 平板模擬智慧眼鏡 v2（步驟 + 辨識 + 深度提示）

## 檔案
- server.py — 電腦端伺服器：讀步驟 JSON、跑 TFLite 辨識、推送步驟與提示
- detector.py — TFLite 辨識（自動讀取模型內的 labelmap）
- index.html — 平板網頁：鏡頭當視野、畫辨識框、顯示步驟與箭頭
- model.tflite — 零件辨識模型（類別：whole、cable+sensor、PCB、cable、sensor）
- steps.json + upload/ — 範例步驟（由網站匯出的步驟 zip 解壓縮而來）
- 模型與步驟只適用於本專題的 Grove 零件（cable、sensor、PCB），詳見[專案首頁 README 的〈範例資料適用的零件〉](../README.md#範例資料適用的零件)

## 安裝
```
pip install aiohttp pillow numpy ai-edge-litert
```
（ai-edge-litert 裝不起來就改 `pip install tflite-runtime`，再不行就 `pip install tensorflow`）

## 執行
```
python server.py --steps steps.json --https
```
不加 --https 走 8000 port（Android Chrome 需開 flag）；加 --https 走 8443（需 cert.pem / key.pem，在這個資料夾執行 `python ../vision/gen_cert.py` 產生，需 `pip install cryptography`）。

## 運作方式
- 平板每秒送約 3 張畫面到電腦持續辨識（畫框、零件變綠），**不會自動跳步驟**。
- 說明在右上角，正下方是「判定」按鈕：
  - 一般步驟：按判定 → 當下畫面辨識到 outputPartName 就跳下一步。
  - 有 outputJointCheck 的步驟：按判定 → 開始 D435 深度判定，依提示引導擺放位置；
    深度回報「插入正確」（穩定 0.5 秒）**而且**平板最近 1.5 秒內辨識到產出零件，才跳下一步。判定中再按一次 = 取消。
- 平板右下角有上一步／下一步按鈕；終端機也可按 n / p。

## D435 深度判定（depth_check.py）
演算法用 `../vision/pose_setup.py`（`--local` 可改路徑），需要 `pip install pyrealsense2 opencv-python`。
- 基準直接讀步驟 JSON 的 outputJointCheck（plugLine、socketLine、refDistanceMm、seatedDistanceMm、
  toleranceMm），不用使用者在平板或電腦端重新畫線，直接進入連續判定。只引導左右/上下/離相機遠近，
  沒有朝向（旋轉）判定——朝向交給虛影讓使用者自己對。
- 範本要從 snapshot 圖檔擷取：把 `snapshot.fileName` 那張圖放進步驟 JSON 旁的 `upload/`
  （或用 `--uploads 資料夾` 指定）。
- 判定時平板左下角會多顯示一個小視窗：D435 的即時影像疊上「虛影」（註冊當下零件的半透明參考影像）+
  目標十字，使用者直接對著虛影把零件擺上去；平板自己的鏡頭畫面照常顯示、照常辨識零件。
- 找不到圖檔時，按判定後會在電腦端跳出視窗現場畫線、建立位置基準；零件插緊時在深度視窗按 `s` 存插緊基準。
- 深度視窗按鍵：s 存插緊基準 / r 清除 / t 這一步重新畫線 / q 離開。
- 沒有 D435 或加 `--no-depth`：深度步驟按判定後，用終端機空白鍵 + Enter 模擬「插入正確」。
