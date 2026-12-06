// src/app/projects/page.tsx
"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import JSZip from "jszip";
import { AssemblyStep, PartPhoto, getPhotoUrl } from "../assembly/types";

interface Projectinfo {
  id: number;
  name: string;
  aimakerUserId: number;
  aimakerProjectId: number;
  createdAt: string;
  updatedAt: string;
  aimakerProjectName?: string;
}

interface AIMakerProject {
  id: number;
  name: string;
}

// 把步驟裡會用到的照片都蒐集出來（零件照片、產出照片、結合檢查的截圖），用 fileName 去重，
// 同一張照片在多個步驟/欄位被引用到也只下載一次
function collectStepPhotos(steps: AssemblyStep[]): PartPhoto[] {
  const all: PartPhoto[] = [];
  for (const step of steps) {
    for (const part of step.parts ?? []) all.push(...(part.photos ?? []));
    all.push(...(step.outputPhotos ?? []));
    if (step.outputJointCheck?.snapshot) all.push(step.outputJointCheck.snapshot);
  }
  const seen = new Set<string>();
  return all.filter((p) => {
    if (!p?.fileName || seen.has(p.fileName)) return false;
    seen.add(p.fileName);
    return true;
  });
}

export default function ProjectLobbyPage() {
  const router = useRouter();
  const [savedProjects, setSavedProjects] = useState<Projectinfo []>([]);
  const [isLoading, setIsLoading] = useState(true);
  //const [username, setUsername] = useState<string>("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null); // 正在下載哪個專案的步驟 JSON；null 代表沒有在下載

  useEffect(() => {
    const fetchPageData = async () => {
      try {
        setIsLoading(true);
        const token = localStorage.getItem("token") || "";
        const userId = localStorage.getItem("userId") || "";
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

        const [projectsRes, aiProjectsRes] = await Promise.all([ //抓取所有專案
          fetch(`${testServerUrl}/aimaker/platform-projects/user/${userId}`, {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token
            }
          }),//需要改進
          fetch(`${testServerUrl}/aimaker/projects`, { //抓取aimaker的所有專案，用來對照出project中aimakerProjectId的專案名稱
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token
            }
          }),
        ]);

        if (projectsRes.status === 401 || aiProjectsRes.status === 401) {
          router.push("/login");
          return;
        }
        if (!projectsRes.ok) {
          setSavedProjects([]);
          return;
        }

        const data = await projectsRes.json();
        const projects: Projectinfo[] = Array.isArray(data) ? data : [];

        // 用 aimakerProjectId 對應出 AIMaker 專案清單裡的真實名稱
        const aiProjectsData = aiProjectsRes.ok ? await aiProjectsRes.json() : [];
        const aiProjects: AIMakerProject[] = Array.isArray(aiProjectsData) ? aiProjectsData : [];
        const nameMap = new Map(aiProjects.map((p) => [p.id, p.name]));

        // 用 aimakerProjectId 補上每個專案對應的 AIMaker 專案名稱
        const enrichedProjects = projects.map((proj) => ({
          ...proj,
          aimakerProjectName: nameMap.get(proj.aimakerProjectId) ?? proj.name,
        }));
        setSavedProjects(enrichedProjects);
      } catch (err) {
        console.error("頁面資料載入失敗：", err);
        setSavedProjects([]);
      } finally {
        setIsLoading(false);
      }
    };
    fetchPageData();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- router 物件在某些 Next.js 版本每次 render 參照都不同，放進依賴陣列會讓這個 effect 無限重複觸發
  }, []);

  const handleSelectProject = (proj: Projectinfo) => {
    // 用 sessionStorage記錄這個專案，避免多分頁同時開不同專案時互相覆蓋
    sessionStorage.setItem("selectedProject", JSON.stringify(proj));
    router.push(`/assembly?projectId=${proj.id}`);
  };

  // 下載某個專案目前已儲存的步驟：跟 assembly 頁面讀步驟資料走同一支 API（GET .../versions），
  // 把 stepData.steps 連同步驟中用到的照片（零件照片、產出照片、結合檢查截圖）一起打包成一個 zip，
  // 不用使用者自己一張一張另外下載照片
  const handleDownloadSteps = async (proj: Projectinfo, e: React.MouseEvent) => {
    e.stopPropagation(); // 不要觸發外層卡片的 onClick（進入編輯頁）
    setDownloadingId(proj.id);
    try {
      const token = localStorage.getItem("token") || "";
      const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
      const res = await fetch(`${testServerUrl}/aimaker/platform-projects/${proj.id}/versions`, {
        method: "GET",
        headers: { "Content-Type": "application/json", "x-aimaker-session": token },
      });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) throw new Error("無法取得這個專案的版本資訊");
      const data = await res.json();
      const projectData = Array.isArray(data) ? data[0] : data;
      const steps: AssemblyStep[] = projectData?.stepData?.steps ?? [];
      const photos = collectStepPhotos(steps);

      const zip = new JSZip();
      zip.file("steps.json", JSON.stringify(steps, null, 2));
      const uploadFolder = zip.folder("upload"); // 跟 glasses-sim-v2 預設找 snapshot 圖檔的資料夾名稱一致
      await Promise.all(
        photos.map(async (photo) => {
          try {
            const imgRes = await fetch(getPhotoUrl(photo));
            if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
            uploadFolder?.file(photo.fileName, await imgRes.blob());
          } catch (err) {
            console.error(`下載照片失敗（${photo.fileName}），這張不會包進 zip：`, err);
          }
        })
      );

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${proj.name || "project"}-steps.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("下載步驟失敗：", err);
      alert("下載失敗，請再試一次。");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await fetch("/api/my-backend/logout", { method: "POST" });
    } catch (err) {
      console.error("登出請求失敗：", err);
    } finally {
      router.push("/login");
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8 text-gray-800">
      <div className="max-w-4xl mx-auto">

        {/* 頂部標題列 */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center pb-6 mb-8 border-b border-gray-200 gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">AssemblyFlow with AIMaker</h1>
          </div> 

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => router.push("/project/new_project")}
              className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 rounded-xl text-sm shadow-md transition flex items-center gap-2"
            >
              <span>➕ 建立新專案</span>
            </button>

            {/* 使用者帳號與登出 */}
            <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2 shadow-sm">
              {/* <span className="text-xs text-gray-400">帳號</span> */}
              {/* <span className="text-sm font-medium text-gray-700 max-w-40 truncate">
                {username || "—"}
              </span> */}
              {/* <span className="text-gray-300">|</span> */}
              <button
                onClick={handleLogout}
                disabled={isLoggingOut}
                className="text-xs text-red-500 hover:text-red-700 font-semibold transition disabled:opacity-50"
              >
                {isLoggingOut ? "登出中..." : "登出"}
              </button>
            </div>
          </div>
        </div>

        {/* 專案內容區域 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
          <h2 className="text-lg font-bold text-gray-700 mb-4">所有專案</h2>

          {isLoading ? (
            <div className="text-center text-gray-400 py-16">
              <div className="animate-spin inline-block w-6 h-6 border-2 border-current border-t-transparent text-blue-600 rounded-full mb-2" role="status"></div>
              <p className="text-sm">正在載入專案列表中...</p>
            </div>
          ) : savedProjects.length === 0 ? (
            <div className="text-center py-16 border border-dashed border-gray-300 rounded-xl bg-gray-50/50">
              <p className="text-gray-500 text-sm font-medium">📭 目前無歷史專案</p>
              <p className="text-gray-400 text-xs mt-1">您可以點擊右上方或下方的按鈕來開始您的第一個工藝規劃。</p>
              <button
                onClick={() => router.push("/project/new_project")}
                className="mt-4 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold px-4 py-2 rounded-lg transition"
              >
                現在就去建立新專案
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {savedProjects.map((proj) => (
                <div
                  key={proj.id}
                  onClick={() => handleSelectProject(proj)}
                  className="relative p-5 border border-gray-200 rounded-xl hover:border-blue-500 hover:bg-blue-50/20 cursor-pointer transition group flex flex-col justify-between h-36 shadow-sm"
                >
                  <button
                    type="button"
                    onClick={(e) => handleDownloadSteps(proj, e)}
                    disabled={downloadingId === proj.id}
                    title="下載這個專案目前已儲存的步驟 JSON，連同用到的照片打包成 zip"
                    className="absolute top-3 right-3 text-xs text-gray-400 hover:text-blue-600 border border-gray-200 hover:border-blue-300 rounded-lg px-2 py-1 bg-white/80 transition disabled:opacity-50"
                  >
                    {downloadingId === proj.id ? "下載中..." : "⬇ ZIP"}
                  </button>

                  <div>
                    <h3 className="text-base font-bold text-gray-800 mt-3 group-hover:text-blue-600 transition">
                      {proj.name}
                    </h3>
                    <div className="text-xs font-mono bg-gray-100 text-gray-500 px-2 py-1 rounded inline-flex flex-col">
                      {/*<span className="text-gray-400">AIMaker Project ID: #{proj.aimakerProjectId}</span>*/}
                      <span className="text-gray-400">AIMaker專案: {proj.aimakerProjectName ?? proj.name}</span>
                    </div>
                  </div>

                  <div className="text-right text-xs font-semibold text-blue-600 group-hover:underline mt-2">
                    進入編輯
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}