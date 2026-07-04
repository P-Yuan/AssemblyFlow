// src/app/assembly/page.tsx
"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Part, AssemblyStep, SelectedPartItem } from "../types";
import Steps from "./step";
import Flow from "./flow";

interface ProjectInfo {
  name: string;
  aimaker_project_id?: string;
  aimaker_project_name?: string;
  aimaker_version_id?: string;
  aimaker_version_name?: string;
}

// useSearchParams() 需在 Suspense 內使用，故拆出 inner component
function AssemblyPlannerContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = searchParams.get("projectId");

  const [partsList, setPartsList] = useState<Part[]>([]);
  const [isLoadingParts, setIsLoadingParts] = useState(true);
  const [partsError, setPartsError] = useState("");
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null);
  const [steps, setSteps] = useState<AssemblyStep[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const aimakerVersionId = 3;  //test

  // 頁面掛載：並行抓取專案資訊與 AIMaker 類別
  useEffect(() => {
    // 🌟 確保有 projectId，且有拿到當前專案綁定的 aimakerVersionId 才能執行
    // if (!projectId || !projectInfo?.aimakerVersionId) {
    //   setIsLoadingParts(false);
    //   return;
    // }

    const fetchPageData = async () => {
      setIsLoadingParts(true);
      setPartsError("");
      try {
        const token = localStorage.getItem("token") || "";
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
        const versionId = aimakerVersionId;//projectInfo.aimakerVersionId; // 從專案資訊中取得當初綁定的版本 ID

        // 🛠️ 同步發送請求：1. 平台專案基本資訊，2. AIMaker 的類別指標報告
        const [ reportRes] = await Promise.all([//infoRes,
          //fetch(`/api/my-backend/projects/${projectId}`),
          fetch(`${testServerUrl}/aimaker/versions/${versionId}/reports/all-class-ap`, {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token, // 🌟 記得帶上身分證
            },
          }),
        ]);

        if (reportRes.status === 401) { //nfoRes.status === 401 || 
          router.push("/login");
          return;
        }

        // if (infoRes.ok) {
        //   const info = await infoRes.json();
        //   setProjectInfo(info);
        // } else {
        //   setProjectInfo(null);
        // }

        if (!reportRes.ok) throw new Error("無法取得類別清單報告");
        
        const reportData = await reportRes.json();

        // 🛠️ 核心解析：從後端的 metrics 提取出真正的類別
        // 後端結構為 { metrics: { "pen": {...}, "all": {...} } }
        const metrics = reportData.metrics || {};
        
        // 🌟 濾掉固定的總體統計欄位 "all"，剩下的 Key 就是使用者在 AIMaker 標註的物件類別（如 "pen"）
        const classNames = Object.keys(metrics).filter((key) => key !== "all");

        // 將抓到的類別字串陣列，轉換成你前端元件需要的 Part[] 格式
        const parts: Part[] = classNames.map((name, index) => {
          return {
            id: `CLS-${index + 1}`, // 自動生成前端需要的唯一 ID
            name: name,             // 類別名稱（例如：pen）
            detectedTime: "--",
            totalAvailable: 999,
          };
        });

        setPartsList(parts);
      } catch (err) {
        console.error(err);
        setPartsError("無法載入 AIMaker 類別清單，請確認專案設定後重試。");
      } finally {
        setIsLoadingParts(false);
      }
    };

    fetchPageData();
  // 🌟 監聽依賴調整：當 projectInfo 改變並拿到版本 ID 時，會自動觸發拉取類別清單
  }, [projectId, aimakerVersionId, router]);

  const handleSaveStep = (
    stepParts: SelectedPartItem[],
    desc: string,
    outName: string,
    outQty: number
  ) => {
    const now = new Date().toLocaleTimeString("zh-TW", { hour12: false });

    if (outName.trim()) {
      const newPartId = `NEW-${partsList.length + 1}`;
      setPartsList((prev) => [
        ...prev,
        {
          id: newPartId,
          name: `[產出] ${outName.trim()}`,
          detectedTime: now,
          totalAvailable: outQty,
        },
      ]);
    }

    setSteps((prev) => [
      ...prev,
      {
        stepNumber: prev.length + 1,
        parts: stepParts,
        description: desc,
        outputPartName: outName.trim() ? outName.trim() : undefined,
        outputQuantity: outName.trim() ? outQty : undefined,
      },
    ]);
  };

  const handleDeleteStep = (stepNumberToDelete: number) => {
    if (!confirm(`確定要刪除步驟 ${stepNumberToDelete} 嗎？\n⚠️ 注意：若後續步驟有使用此步驟產出的零件，該零件也會一併從後續步驟中被移除！`)) return;

    const targetStep = steps.find((step) => step.stepNumber === stepNumberToDelete);

    let deletedPartId: string | null = null;
    if (targetStep?.outputPartName) {
      const fullGeneratedName = `[產出] ${targetStep.outputPartName}`;
      const foundPart = partsList.find((part) => part.name === fullGeneratedName);
      if (foundPart) deletedPartId = foundPart.id;
    }

    const filteredSteps = steps.filter((step) => step.stepNumber !== stepNumberToDelete);
    const updatedSteps = filteredSteps.map((step, index) => {
      const updatedStepParts = deletedPartId
        ? step.parts.filter((p) => p.partId !== deletedPartId)
        : step.parts;
      return { ...step, stepNumber: index + 1, parts: updatedStepParts };
    });

    let updatedPartsList = [...partsList];
    if (targetStep?.outputPartName) {
      const fullGeneratedName = `[產出] ${targetStep.outputPartName}`;
      updatedPartsList = partsList.filter((part) => part.name !== fullGeneratedName);

      let newPartCounter = 0;
      const idMap: { [key: string]: string } = {};
      updatedPartsList = updatedPartsList.map((part) => {
        if (part.id.startsWith("NEW-")) {
          newPartCounter++;
          const newId = `NEW-${newPartCounter}`;
          idMap[part.id] = newId;
          return { ...part, id: newId };
        }
        return part;
      });

      updatedSteps.forEach((step) => {
        step.parts = step.parts.map((p) =>
          idMap[p.partId] ? { ...p, partId: idMap[p.partId] } : p
        );
      });
    }

    if (updatedSteps.some((step) => step.parts.length === 0)) {
      alert("📢 溫馨提示：因為連鎖刪除，部分後續步驟內已無任何使用物料，請記得檢查並重新編輯該步驟！");
    }

    setSteps(updatedSteps);
    setPartsList(updatedPartsList);
  };

  // 完成並儲存：打包 steps 送給後端，後端存成 JSON 並更新 step_filename
  const handleCompleteAndSave = async () => {
    if (steps.length === 0) {
      setSaveMsg({ type: "error", text: "尚未建立任何步驟，請至少新增一個步驟後再儲存。" });
      return;
    }
    if (!projectId) {
      setSaveMsg({ type: "error", text: "找不到專案 ID，請返回專案頁重新進入。" });
      return;
    }
    if (!confirm(`確定要完成並儲存此流程嗎？\n共 ${steps.length} 個步驟將送出給後端存檔。`)) return;

    setSaveMsg(null);
    setIsSaving(true);
    try {
      const res = await fetch(`/api/my-backend/projects/${projectId}/steps`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ steps }),
      });
      const data = await res.json();
      if (res.ok) {
        setSaveMsg({ type: "success", text: `流程已成功儲存！（共 ${steps.length} 個步驟）` });
      } else {
        setSaveMsg({ type: "error", text: data.message ?? "儲存失敗，請再試一次。" });
      }
    } catch {
      setSaveMsg({ type: "error", text: "連線後端失敗，請確認網路後重試。" });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800">

      {/* 頂部導覽列 */}
      <header className="bg-white border-b border-gray-200 shadow-sm">
        <div className="max-w-7xl mx-auto px-16 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">

          {/* 左側：專案資訊 */}
          <div className="flex flex-col gap-1 min-w-0">
            <h1 className="text-lg font-bold text-gray-900 truncate">
              {projectInfo?.name ?? "載入中..."}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
              <span>
                專案 ID：
                <span className="font-mono text-gray-700">{projectId ?? "—"}</span>
              </span>
              <span>
                AI 專案：
                <span className="font-medium text-indigo-600">
                  {projectInfo?.aimaker_project_name ?? "—"}
                </span>
                {projectInfo?.aimaker_project_id && (
                  <span className="font-mono text-gray-400 ml-1">
                    (#{projectInfo.aimaker_project_id})
                  </span>
                )}
              </span>
              <span>
                使用版本：
                <span className="font-medium text-blue-600">
                  {projectInfo?.aimaker_version_name ?? projectInfo?.aimaker_version_id ?? "—"}
                </span>
              </span>
            </div>
          </div>

          {/* 右側：操作按鈕 */}
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => router.push("/project")}
              className="text-sm text-gray-500 hover:text-gray-700 border border-gray-300 hover:bg-gray-50 px-4 py-2 rounded-lg transition"
            >
              ← 返回專案列表
            </button>
            <button
              type="button"
              onClick={handleCompleteAndSave}
              disabled={isSaving || steps.length === 0}
              className="text-sm text-gray-500 hover:text-gray-700 border border-gray-300 hover:bg-gray-50 px-8 py-2 rounded-lg transition"
            >
              {isSaving ? "儲存中..." : `✅ 完成並儲存流程（${steps.length} 步）`}
            </button>
          </div>

        </div>
      </header>

      {/* 主內容 */}
      <div className="max-w-7xl mx-auto px-16 py-6">

        {/* 儲存結果提示 */}
        {saveMsg && (
          <div
            className={`mb-4 px-4 py-3 rounded-lg text-sm border ${
              saveMsg.type === "success"
                ? "bg-green-50 border-green-200 text-green-700"
                : "bg-red-50 border-red-200 text-red-600"
            }`}
          >
            {saveMsg.text}
          </div>
        )}

        <div style={{ display: "flex", gap: "1.5rem", alignItems: "flex-start" }}>

          {/* 左欄：步驟制定面板 */}
          <div style={{ flex: "1 1 0", minWidth: 0 }}>
            {isLoadingParts ? (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-10 text-center text-gray-400 text-sm space-y-2">
                <div className="animate-spin inline-block w-5 h-5 border-2 border-current border-t-transparent rounded-full text-blue-500" />
                <p>正在從 AIMaker 載入辨識類別...</p>
              </div>
            ) : partsError ? (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-600 text-sm">
                {partsError}
              </div>
            ) : (
              <Steps
                partsList={partsList}
                nextStepNumber={steps.length + 1}
                onSaveStep={handleSaveStep}
              />
            )}
          </div>

          {/* 右欄：工藝流程圖（sticky 讓滾動時保持可見） */}
          <div style={{ flex: "1 1 0", minWidth: 0, position: "sticky", top: "1.5rem" }}>
            <Flow steps={steps} onDeleteStep={handleDeleteStep} />
          </div>

        </div>
      </div>
    </div>
  );

}

export default function AssemblyPlanner() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-gray-400 text-sm">
          載入中...
        </div>
      }
    >
      <AssemblyPlannerContent />
    </Suspense>
  );
}
