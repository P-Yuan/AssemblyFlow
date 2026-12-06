// src/app/assembly/types.ts

// crypto.randomUUID() 只能在安全上下文（HTTPS 或 localhost）使用，
// 測試機是用 http://IP 存取，瀏覽器會直接不提供這個函式，因此需要 fallback
export function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// 在照片上框出的矩形範圍，x/y 是左上角座標，全部用相對於照片顯示尺寸的百分比（0-100），不受原始解析度或縮放影響
export interface PartRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PartPhoto {
  id: string;
  // 🌟 選擇照片後就立刻 POST /upload/image 上傳，這兩個欄位是後端回傳的 data.fileName / data.url
  fileName: string;
  url: string;
  regions: PartRegion[];
}

// 後端回傳的 url 是相對路徑（例如 /uploads/xxx.jpg），組上主機網址才能直接當圖片來源使用
export function getPhotoUrl(photo: PartPhoto) {
  return `${process.env.NEXT_PUBLIC_API_URL}${photo.url}`;
}

// 呼叫後端把實體圖片檔案刪掉；背景清理用，失敗只記 log，不影響呼叫端已經做的畫面異動
export async function deletePhotoFromServer(fileName: string) {
  try {
    const token = localStorage.getItem("token") || "";
    const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
    await fetch(`${testServerUrl}/upload/image/${encodeURIComponent(fileName)}`, {
      method: "DELETE",
      headers: {
        "x-aimaker-session": token,
      },
    });
  } catch (err) {
    console.error("刪除後端圖片檔案失敗：", err);
  }
}

// 把單一檔案 POST 到 /upload/image，回傳後端給的 fileName / url 組成的照片物件（還沒有任何框選範圍）
export async function uploadPhotoToServer(file: File): Promise<PartPhoto> {
  const token = localStorage.getItem("token") || "";
  const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(`${testServerUrl}/upload/image`, {
    method: "POST",
    headers: {
      "x-aimaker-session": token,
    },
    body: formData,
  });
  if (!res.ok) throw new Error("圖片上傳失敗");

  const result = await res.json();
  const { fileName, url } = result.data;
  return { id: generateId(), fileName, url, regions: [] };
}

// 深度攝影機「辨識結合正確」校準完成後存下來的結果；線的座標是攝影機畫面的像素座標
export interface JointCheck {
  frameWidth: number;
  frameHeight: number;
  plugLine: [[number, number], [number, number]];
  socketLine: [[number, number], [number, number]];
  seatedDistanceMm: number; // 已插緊時兩條線的 3D 距離基準
  toleranceMm: number;      // 比基準遠超過這個值就判定未插緊
  snapshot: PartPhoto;      // 儲存當下的攝影機畫面，讓使用者確認存的是哪個狀態
  savedAt: string;          // ISO 時間字串
  // refDistanceMm：畫好兩條線後，depth_server.py 自動取樣幾幀算出的「離相機多遠」，純粹記錄用，
  // 不會拿來擋 OK/NG（跟舊版「基準姿態」不同，沒有框選步驟、也不會卡住判定）。
  // angleRegion／refYawDeg 是舊版「使用者手動框選朝向區域、量朝向」留下的欄位，現在已經不會再寫入，
  // 只是舊資料可能還有，型別留著相容
  angleRegion?: [[number, number], [number, number]];
  refYawDeg?: number;
  refDistanceMm?: number;
}

export interface SelectedPartItem {
  partName: string;
  quantity: number;
  photos?: PartPhoto[];
}

export interface AssemblyStep {
  stepNumber: number;
  parts: SelectedPartItem[];
  description: string;
  outputPartName?: string;
  outputQuantity?: number;
  outputPhotos?: PartPhoto[];
  outputJointCheck?: JointCheck; // 選填：合成產出類別用深度攝影機做的結合檢查
}

export interface Partinfo {
  name: string;
  id: number;
}

export interface ProjectInfo {
  id: number;
  aimakerVersionId: number;
  aimakerVersionNumber: number;
  classData: { classes: Partinfo[] } | null;
  stepData: { steps: AssemblyStep[] } | null;
  flowData: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ClassConflict {
  oldParts: Partinfo[];
  newParts: Partinfo[];
  versionRecordId: number;
  token: string;
  testServerUrl: string;
}

// 對應 project/page.tsx 存進 sessionStorage 的 selectedProject 內容
export interface SelectedProject {
  id: number;
  name: string;
  aimakerUserId: number;
  aimakerProjectId: number;
  createdAt: string;
  updatedAt: string;
  aimakerProjectName?: string;
}