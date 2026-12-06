# vision：D435 深度判定（插頭是否插緊）

用 Intel RealSense D435 的彩色和深度畫面，追蹤插頭與插座兩個位置的 3D 距離，判斷零件有沒有插到位。

## 檔案
| 檔案 | 說明 |
|---|---|
| `pose_setup.py` | **核心演算法**：範本擷取與搜尋、深度換算 3D 座標、位置基準建立。`camera_server/` 和 `../glasses-sim/` 都 import 這支 |
| `line_tracker_orient_image.py` | 桌面版判定程式（OpenCV 視窗）：畫線、即時追蹤、姿態引導、OK/NG 判定，用來開發和除錯 |
| `pose_logger.py` | 判定過程的記錄工具，存成 `pose_log_*.csv` |
| `analyze_logs.py` | 分析記錄檔，用來決定比對門檻、容許值，以及評估量測雜訊 |
| `camera_server/depth_server.py` | 把判定邏輯包成 HTTP API（port 8765），給 `../web/` 的網站使用 |
| `gen_cert.py` | 產生自簽 HTTPS 憑證（`cert.pem` / `key.pem`） |
| `test_connect.py` | 測試 D435 是否連線成功 |
| `sample_logs/` | 兩份實際量測的記錄檔範例 |

## 安裝
```bash
pip install pyrealsense2 opencv-python numpy
```

## 桌面版判定
```bash
python line_tracker_orient_image.py
```
1. 零件擺在想要的位置，在插頭上緣、插座上緣各畫一條線。程式會以線的中點擷取範本，並建立位置基準。
2. 每一幀都會在整張畫面搜尋兩個範本，算出兩個中點的 3D 距離，並和註冊時的位置比較，提示左右、上下、遠近要怎麼移動。
3. 插頭插緊時按 `s` 存成「已插緊」基準，之後距離差在容許範圍內就判定插緊。

按鍵：`s` 存插緊基準 / `r` 清除基準 / `k` 清空記錄 / `l` 存記錄 / `t` 重新畫線 / `y` 只重建位置基準 / `q` 離開

## 分析記錄檔
```bash
python analyze_logs.py noise --files sample_logs/pose_log_20261114_155203.csv
python analyze_logs.py threshold --present a.csv b.csv --absent c.csv d.csv
python analyze_logs.py tolerance --axis x --seated s1.csv s2.csv --unseated u1.csv u2.csv --tol-mm 0.5
```

## 深度相機 API（camera_server）
```bash
cd camera_server
pip install -r requirements.txt
python depth_server.py
```
主要端點：`GET /stream`（MJPEG 即時畫面）、`POST /template`（畫線）、`POST /calibrate`（存插緊基準）、`GET /status`、
`POST /import_templates`（用存過的截圖和線段重建範本）、`POST /set_tolerance`。完整說明見 `depth_server.py` 開頭的註解。
