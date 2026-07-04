// src/app/project/new_project/page.tsx
"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";

interface AIMakerProject {
  id: number;
  name: string;
  creatorId: number;
  organizationId: number;
  taskType: string;
  CVATOrganizationId: number;
  CVATOrganizationSlug: string;
  soundPlatformProjectId: number | null;
  createdAt: string;
  updatedAt: string;
}

interface AIMakerVersion {
  id: number;
  projectId: number;
  versionNum: number;
  creatorId: number;
  sessionId: number;
  datasetId: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  creator: {
    id: number;
    name: string;
    email: string;
  };
}


export default function CreateNewProjectPage() {
  const router = useRouter();

  const [newProjectName, setNewProjectName] = useState("");
  const [aiProjects, setAiProjects] = useState<AIMakerProject[]>([]);
  const [selectedAiProjectId, setSelectedAiProjectId] = useState("");
  const [aiVersions, setAiVersions] = useState<AIMakerVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Step 1: 向後端請求 AIMaker 的 Object Detection 專案清單
  useEffect(() => {
    const fetchAIMakerProjects = async () => {
      setLoadingProjects(true);
      setErrorMsg("");
      try {
        // 1. 從本地儲存拿到登入時存下來的 token
        const token = localStorage.getItem("token") || "";

        // 2. 讀取寫在 .env.local 的測試機網址
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

        // 3. 呼叫測試機 API 並帶入自訂 Header
        const res = await fetch(`${testServerUrl}/aimaker/projects`, {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            "x-aimaker-session": token,
          },
        });

        if (res.status === 401) {
          router.push("/login");
          return;
        }
        
        if (!res.ok) throw new Error("後端回應錯誤");
        
        const data = await res.json();

        // 🛠️ 4. 核心功能：確保 data 是陣列，並加上 filter 過濾器
        if (Array.isArray(data)) {
          // 🌟 只保留 taskType 為 "Object Detection" 的專案
          const filteredProjects = data.filter(
            (project) => project.taskType === "Object Detection"
          );
          
          // 將過濾後的精簡清單塞進 state
          setAiProjects(filteredProjects);
        } else {
          // 如果後端回傳的不是陣列，防呆清空
          setAiProjects([]);
        }

      } catch (err) {
        console.error(err);
        setErrorMsg("無法載入 AIMaker 專案清單，請重新整理或重新登入。");
      } finally {
        setLoadingProjects(false);
      }
    };
    fetchAIMakerProjects();
  }, [router]);

  // Step 2: 選定 AI 專案後，動態撈取其底下的版本
  useEffect(() => {
    if (!selectedAiProjectId) {
      setAiVersions([]);
      return;
    }
    
    const fetchVersions = async () => {
      setLoadingVersions(true);
      setErrorMsg("");
      try {
        // 🛠️ 1. 從本地儲存拿到登入時存下來的 token
        const token = localStorage.getItem("token") || "";

        // 🛠️ 2. 讀取寫在 .env.local 的測試機網址
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

        // 🛠️ 3. 修改路徑指向測試機，並帶入動態的 selectedAiProjectId 與自訂 Header
        const res = await fetch(
          `${testServerUrl}/aimaker/projects/${selectedAiProjectId}/versions`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token, // 🌟 帶上身分驗證權杖
            },
          }
        );

        if (!res.ok) throw new Error("後端回應錯誤");
        
        const data = await res.json();

        // 🌟 4. 關鍵修正：後端回傳的是純陣列 [ {...} ]
        // 我們直接判斷 data 本身是不是陣列，如果是就直接塞進 state
        if (Array.isArray(data)) {
          setAiVersions(data);
        } else {
          setAiVersions([]);
        }

      } catch (err) {
        console.error(err);
        setErrorMsg("無法載入版本清單，請重新選取專案。");
        setAiVersions([]);
      } finally {
        setLoadingVersions(false);
      }
    };
    
    fetchVersions();
  }, [selectedAiProjectId]);

  // Step 3: 提交 — 打包 project table 所需欄位送給後端
  const handleCreateAndBind = async () => {
  try {
    setIsCreating(true);
    const token = localStorage.getItem("token") || "";
    const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

    // 🛠️ 根據當前選取的項目，動態生成前端與後端約定好的唯一檔名
    // 假設選了專案 20, 版本 37
    const classFilename = `classes_project${selectedAiProjectId}_v${selectedVersionId}.json`;
    const stepFilename = `steps_project${selectedAiProjectId}_v${selectedVersionId}.json`;

    const requestBody = {
      platformProjectName: newProjectName, // 使用者手打的平台專案名稱
      aimakerProjectId: Number(selectedAiProjectId),  // 20
      aimakerVersionId: Number(selectedVersionId),  // 37
      aimakerUserId: 2,                       // 你們系統固定的或是從 /me 拿到的 user ID
      classFilename: classFilename,           // 傳送字串："classes_project20_v37.json"
      stepFilename: stepFilename              // 傳送字串："steps_project20_v37.json"
    };

    const res = await fetch(`${testServerUrl}/aimaker/platform-projects/bind`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-aimaker-session": token
      },
      body: JSON.stringify(requestBody)
    });

    if (!res.ok) throw new Error("綁定失敗");

    if (res.status === 400) {
      // 🌟 關鍵：把 400 錯誤的詳細原因印出來
      const errorDetails = await res.json();
      console.error("後端回傳的 400 詳細報錯原因：", errorDetails);
      
      // 通常會長這樣：{ message: ["aimakerProjectId must be a number"], error: "Bad Request" }
      alert(`綁定失敗(400): ${JSON.stringify(errorDetails.message || errorDetails)}`);
      return;
    }
    
    alert("專案建立並綁定成功！");
    router.push("/project"); // 跳轉回大廳

  } catch (error) {
    console.error(error);
    alert("建立專案失敗");
  }
};

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6 text-gray-800">
      <div className="bg-white rounded-2xl shadow-xl border border-gray-200 w-full max-w-xl overflow-hidden">

        {/* 頂部標題 */}
        <div className="bg-linear-to-r from-blue-600 to-indigo-600 p-6 text-white flex justify-between items-center">
          <div>
            <h2 className="text-xl font-bold">➕ 建立全新平台專案</h2>
            <p className="text-blue-100 text-xs mt-0.5">
              請填寫專案名稱並綁定對應的 AIMaker AI 模型版本
            </p>
          </div>
        </div>

        {/* 表單內容 */}
        <form onSubmit={handleCreateAndBind} className="p-6 space-y-5">

          {/* 錯誤訊息 */}
          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-600 text-sm rounded-lg px-4 py-3">
              {errorMsg}
            </div>
          )}

          {/* 1. 專案名稱 */}
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">
              1. 專案名稱
            </label>
            <input
              type="text"
              //placeholder="例如: 第四代主機板黃光組裝線"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              className="w-full p-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
          </div>

          {/* 2. 選擇 AIMaker 專案 */}
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">
              2. 選擇 AIMaker AI 專案
            </label>
            <select
              value={selectedAiProjectId}
              disabled={loadingProjects}
              onChange={(e) => {
                setSelectedAiProjectId(e.target.value);
                setSelectedVersionId("");
              }}
              className="w-full p-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-400"
              required
            >
              <option value="">
                {loadingProjects
                  ? "載入 AIMaker 專案中..."
                  : aiProjects.length === 0
                  ? "— 目前無可用的 Object Detection 專案 —"
                  : "-- 請選取 Object Detection 專案 --"}
              </option>
              {aiProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (ID: {p.id})
                </option>
              ))}
            </select>
          </div>

          {/* 3. 選擇版本 */}
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">
              3. 選擇欲綁定的模型版本 (Version)
            </label>
            <select
              value={selectedVersionId}
              disabled={!selectedAiProjectId || loadingVersions}
              onChange={(e) => setSelectedVersionId(e.target.value)}
              className="w-full p-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-400"
              required
            >
              <option value="">
                {!selectedAiProjectId
                  ? "請先選擇上方 AI 專案"
                  : loadingVersions
                  ? "載入版本中..."
                  : aiVersions.length === 0
                  ? "— 此專案目前無可用版本 —"
                  : "-- 請選取訓練版本 --"}
              </option>
              {aiVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  ID:#{v.versionNum}, Creator: {v.creator.name}
                </option>
              ))}
            </select>
          </div>

          {/* 操作按鈕 */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => router.push("/project")}
              className="flex-1 border border-gray-300 hover:bg-gray-50 font-semibold p-2.5 rounded-lg text-sm transition"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={isCreating || loadingProjects || loadingVersions}
              className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-bold p-2.5 rounded-lg text-sm shadow transition disabled:bg-blue-300"
            >
              {isCreating ? "建立並綁定中..." : "確認並開始流程制定"}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}
