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
  const [toastMsg, setToastMsg] = useState<{ type: "success" | "error"; text: string } | null>(null); // 建立成功/失敗後顯示的提示訊息；type 決定 toast 顏色

  useEffect(() => {
    // 向後端請求 AIMaker 的 Object Detection 專案清單
    const fetchAIMakerProjects = async () => {
      setLoadingProjects(true);
      setErrorMsg("");
      try {
        const token = localStorage.getItem("token") || "";
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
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

        //確保 data 是陣列，並加上 filter 過濾器，只保留 taskType 為 "Object Detection" 的專案
        if (Array.isArray(data)) {
          const filteredProjects = data.filter(
            (project) => project.taskType === "Object Detection"
          );
          setAiProjects(filteredProjects);
        } else {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- router 物件在某些 Next.js 版本每次 render 參照都不同，放進依賴陣列會讓這個 effect 無限重複觸發
  }, []);

  useEffect(() => {
    if (!selectedAiProjectId) {
      setAiVersions([]);
      return;
    }
    //向後端要求aimaker project底下的版本
    const fetchVersions = async () => {
      setLoadingVersions(true);
      setErrorMsg("");
      try {
        const token = localStorage.getItem("token") || "";
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
        const res = await fetch(
          `${testServerUrl}/aimaker/projects/${selectedAiProjectId}/versions`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token, 
            },
          }
        );

        if (!res.ok) throw new Error("後端回應錯誤");
        
        const data = await res.json();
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

  //提交 project information給後端
  const handleCreateAndBind = async (e: React.SubmitEvent<HTMLFormElement>) => {
  e.preventDefault(); // 擋掉瀏覽器的表單預設的整頁送出/重新整理行為，否則 fetch 會被導航打斷
  try {
    setIsCreating(true);
    const token = localStorage.getItem("token") || "";
    const userId = localStorage.getItem("userId") || "";
    const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
    const selectedAiProject = aiProjects.find(
      (p) => p.id === Number(selectedAiProjectId)
    );
    const sortedVersions = [...aiVersions].sort((a, b) => a.id - b.id);
    const selectedVersionIndex = sortedVersions.findIndex(
      (v) => v.id === Number(selectedVersionId)
    );
    const requestBody = {
      platformProjectName: newProjectName,
      aimakerProjectId: Number(selectedAiProjectId),
      aimakerProjectName: selectedAiProject?.name ?? "",
      aimakerVersionId: Number(selectedVersionId),
      aimakerVersionNumber: Number(selectedVersionIndex + 1),
      aimakerUserId:  Number(userId)
    };

    const res = await fetch(`${testServerUrl}/aimaker/platform-projects/bind`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-aimaker-session": token
      },
      body: JSON.stringify(requestBody)
    });

    if (res.status === 400) {
      const errorDetails = await res.json();
      console.error("後端回傳的 400 詳細報錯原因：", errorDetails);
      setToastMsg({
        type: "error",
        text: `綁定失敗(400): ${JSON.stringify(errorDetails.message || errorDetails)}`,
      });
      return;
    }

    if (!res.ok) throw new Error("綁定失敗");
    setToastMsg({ type: "success", text: "專案建立並綁定成功！" });
    setTimeout(() => {
      router.push("/project");
    }, 1000);
  } catch (error) {
    console.error(error);
    setToastMsg({ type: "error", text: "建立專案失敗" });
  } finally {
    setIsCreating(false);
  }
};

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6 text-gray-800">
      {/* 建立結果提示：自動消失，不需要使用者按確認；成功綠色、失敗紅色 */}
      {toastMsg && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 text-white text-sm font-medium px-4 py-2 rounded-lg shadow-lg z-50 ${
            toastMsg.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
        >
          {toastMsg.type === "success" ? "✅" : "⚠️"} {toastMsg.text}
        </div>
      )}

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
              {[...aiVersions]
                .sort((a, b) => a.id - b.id)
                .map((v, index) => (
                  <option key={v.id} value={v.id}>
                    版本-{index + 1}，Creator: {v.creator.name}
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
              {isCreating ? "建立並綁定中..." : "建立專案"}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}
