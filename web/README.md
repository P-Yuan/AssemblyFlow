# web：組裝步驟編輯網站

Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS。

> ⚠️ 網站的資料都透過實驗室的後端伺服器存取，後端目前已關閉，因此登入之後的功能無法實際操作。各頁面截圖請見[專案首頁 README](../README.md#步驟設定網頁畫面)。

## 頁面
- `/login`：登入 AIMaker 帳號
- `/project`：專案列表，可以把專案的步驟 JSON 和照片打包成 zip 下載（給 `../glasses-sim/` 使用）
- `/project/new_project`：建立平台專案，並綁定 AIMaker 上的物件辨識專案與版本
- `/assembly`：編輯組裝步驟（使用的零件 → 產出零件）、流程圖、照片標註，以及用深度相機註冊「結合檢查」（`DepthCameraModal.tsx`，呼叫 `../vision/camera_server/depth_server.py`）

## 執行
```bash
cp .env.example .env.local   # NEXT_PUBLIC_API_URL：AIMaker 平台後端網址
                             # NEXT_PUBLIC_DEPTH_CAMERA_URL：深度相機 API（預設 http://localhost:8765）
npm install
npm run dev                  # http://localhost:3000
```
`next.config.ts` 設定為 `output: 'export'`（靜態輸出），`npm run build` 會產生 `out/`。
