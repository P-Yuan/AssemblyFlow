// src/app/projects/page.tsx
"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";

interface SavedProject {
  id: number;
  name: string;
  // creatorId: number;
  // organizationId: number;
  // taskType: string;
  // CVATOrganizationId: number;
  // CVATOrganizationSlug: string;
  // soundPlatformProjectId: number | null;
  // createdAt: string;
  // updatedAt: string;
}

export default function ProjectLobbyPage() {
  const router = useRouter();
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [username, setUsername] = useState<string>("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const fetchPageData = async () => {
      try {
        setIsLoading(true);

        // 🛠️ 1. 從本地儲存取得登入時存下來的 sessionToken
        const token = localStorage.getItem("token") || "";

        // 請確保這裡有定義測試機的 Base URL（如果你是用環境變數，可以用 process.env.NEXT_PUBLIC_API_URL）
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL; 

        // 並行抓取使用者資訊與歷史專案
        const [projectsRes] = await Promise.all([ //userRes, 
          // 備註：/me 這隻 API 如果後端夥伴也有做，記得也要同步加上對應的 header 與測試機網址喔！
          //fetch(`${testServerUrl}/aimaker/projects`), 
          
          // 🛠️ 2. 修正專案列表的網址，並帶入後端指定的認證 Header
          fetch(`${testServerUrl}/my-backend/projects`, {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              // 🌟 關鍵：將 token 填入後端限定的 x-aimaker-session 欄位中
              "x-aimaker-session": token
            }
          }),
        ]);

        // 若未登入（401）則導回登入頁
        if (projectsRes.status === 401) { //userRes.status === 401 || 
          router.push("/login");
          return;
        }

        // if (userRes.ok) {
        //   const userData = await userRes.json();
        //   setUsername(userData.email ?? userData.username ?? "");
        // }

        if (projectsRes.ok) {
          const data = await projectsRes.json();
          
          // 🌟 3. 關鍵修正：圖片顯示後端回傳的是「純陣列 [ {...} ]」，而非物件。
          // 原本的 data.projects 會變成 undefined。我們直接判斷 data 本身是不是陣列即可。
          setSavedProjects(Array.isArray(data) ? data : []);
        } else {
          setSavedProjects([]);
        }
      } catch (err) {
        console.error("頁面資料載入失敗：", err);
        setSavedProjects([]);
      } finally {
        setIsLoading(false);
      }
    };

    fetchPageData();
  }, [router]);

  // const handleSelectProject = (id: number) => {
  //   router.push(`/assembly?projectId=${id}`);
  // };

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
            <h1 className="text-3xl font-bold text-gray-900">Steps Flow System with AI Maker</h1>
            {/* <p className="text-gray-500 text-sm mt-1">歡迎回來！請選擇要繼續編輯的歷史專案，或建立新專案。</p> */}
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
          <h2 className="text-lg font-bold text-gray-700 mb-4">您的歷史專案</h2>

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
                  // onClick={() => handleSelectProject(proj.id)}
                  className="p-5 border border-gray-200 rounded-xl hover:border-blue-500 hover:bg-blue-50/20 cursor-pointer transition group flex flex-col justify-between h-36 shadow-sm"
                >
                  <div>
                    <div className="flex justify-between items-start">
                      <span className="text-xs font-mono bg-gray-100 text-gray-500 px-2 py-0.5 rounded">
                        ID: #{proj.id}
                      </span>
                      {/* <span className="text-xs bg-indigo-50 text-indigo-600 px-2.5 py-0.5 rounded-full font-medium">
                      {proj.taskType}
                      </span> */}
                    </div>
                    <h3 className="text-base font-bold text-gray-800 mt-3 group-hover:text-blue-600 transition">
                      {proj.name}
                    </h3>
                  </div>

                  <div className="text-right text-xs font-semibold text-blue-600 group-hover:underline mt-2">
                    進入編輯主工作區 →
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