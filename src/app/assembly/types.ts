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