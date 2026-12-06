// src/app/assembly/page.tsx
"use client";

import { useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Steps from "./step";
import Flow from "./flow";
import { useAssemblyData } from "./useAssemblyData";
import { SelectedPartItem, PartPhoto, JointCheck, deletePhotoFromServer } from "./types";

// useSearchParams() 需在 Suspense 內使用，故拆出 inner component
function AssemblyPlannerContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = searchParams.get("projectId");

  const {
    partsList,
    isLoadingParts,
    partsError,
    projectInfo,
    steps,
    setSteps,
    selectedProject,
    versionLabel,
    savedStepsRef,
  } = useAssemblyData(projectId, router);

  const [isSaving, setIsSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [editingStepNumber, setEditingStepNumber] = useState<number | null>(null); // 目前正在編輯哪個步驟；null 代表沒有在編輯，Steps 表單維持「新增」模式
  const editingStep = steps.find((step) => step.stepNumber === editingStepNumber) ?? null;

  const handleSaveStep = (
    stepParts: SelectedPartItem[],
    desc: string,
    outputPartName?: string,
    outputQuantity?: number,
    outputPhotos?: PartPhoto[],
    outputJointCheck?: JointCheck,
  ) => {
    setSteps((prev) => [
      ...prev,
      {
        stepNumber: prev.length + 1,
        parts: stepParts,
        description: desc,
        outputPartName,
        outputQuantity,
        outputPhotos,
        outputJointCheck,
      },
    ]);
  };

  // 刪除某個步驟並從清單移除後，把剩下的步驟重新依序編號（1, 2, 3...）
  const handleDeleteStep = (stepNumber: number) => {
    if (!confirm(`確定要刪除步驟 ${stepNumber} 嗎？`)) return;

    const targetStep = steps.find((step) => step.stepNumber === stepNumber);
    // 請後端把實體檔案刪掉，避免檔案爆炸
    targetStep?.parts.forEach((part) => {
      part.photos?.forEach((photo) => {
        deletePhotoFromServer(photo.fileName);
      });
    });
    targetStep?.outputPhotos?.forEach((photo) => {
      deletePhotoFromServer(photo.fileName);
    });
    if (targetStep?.outputJointCheck) deletePhotoFromServer(targetStep.outputJointCheck.snapshot.fileName);
    setSteps((prev) =>
      prev
        .filter((step) => step.stepNumber !== stepNumber)
        .map((step, index) => ({ ...step, stepNumber: index + 1 }))
    );
    setEditingStepNumber(null); // 如有在編輯步驟，直接取消編輯比較安全
  };

  // 使用者按下某個步驟的「編輯」：把該步驟資料帶回左側表單
  const handleEditStep = (stepNumber: number) => {
    setEditingStepNumber(stepNumber);
  };

  const handleCancelEdit = () => {
    setEditingStepNumber(null);
  };

  // 更新正在編輯的步驟內容，並離開編輯模式
  const handleUpdateStep = (
    stepNumber: number,
    stepParts: SelectedPartItem[],
    desc: string,
    outputPartName?: string,
    outputQuantity?: number,
    outputPhotos?: PartPhoto[],
    outputJointCheck?: JointCheck,
  ) => {
    setSteps((prev) =>
      prev.map((step) =>
        step.stepNumber === stepNumber
          ? { ...step, parts: stepParts, description: desc, outputPartName, outputQuantity, outputPhotos, outputJointCheck }
          : step
      )
    );
    setEditingStepNumber(null);
  };

  //打包 steps 成 JSON 送給後端
  const handleCompleteAndSave = async (): Promise<boolean> => {
    const testServerUrl = process.env.NEXT_PUBLIC_API_URL;
    if (!projectInfo) {
      setSaveMsg({ type: "error", text: "找不到專案版本資訊，請返回專案頁重新進入。" });
      return false;
    }
    setSaveMsg(null);
    setIsSaving(true);
    try {
      const res = await fetch(`${testServerUrl}/aimaker/platform-projects/versions/${projectInfo.id}/step`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: {
            steps: steps
          }
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSaveMsg({ type: "success", text: `流程已成功儲存！` });
        savedStepsRef.current = JSON.stringify(steps);
        setTimeout(() => setSaveMsg((current) => (current?.type === "success" ? null : current)), 5000);
        return true;
      } else {
        setSaveMsg({ type: "error", text: data.message ?? "儲存失敗，請再試一次。" });
        return false;
      }
    } catch {
      setSaveMsg({ type: "error", text: "連線後端失敗，請確認網路後重試。" });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  // 使用者按下「返回專案列表」：如果有步驟變更還沒儲存，先警告並詢問是否要儲存
  const handleBackToProjectList = async () => {
    const hasUnsavedChanges = JSON.stringify(steps) !== savedStepsRef.current;

    if (hasUnsavedChanges) {
      const wantsToSave = confirm(
        "你有尚未儲存的步驟變更，要在離開前先儲存嗎？\n按「確定」會先儲存再離開；按「取消」則直接離開，未儲存的變更將會遺失。"
      );
      if (wantsToSave) {
        const saved = await handleCompleteAndSave();
        if (!saved) return; // 儲存失敗就留在頁面上，讓使用者看到錯誤訊息並可以重試
      }
    }
    router.push("/project");
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800">

      {/* 頂部導覽列 */}
      <header className="bg-white border-b border-gray-200 shadow-sm">
        <div className="max-w-7xl mx-auto px-16 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">

          {/* 左側：專案資訊 */}
          <div className="flex flex-col gap-1 min-w-0">
            <h1 className="text-lg font-bold text-gray-900 truncate">
              {selectedProject ? `${selectedProject.name}` : "載入中..."}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
              <span>
                AIMaker專案 ：
                <span className="font-mono text-gray-700">{selectedProject ? `${selectedProject.aimakerProjectName ?? "—"}` : "—"}</span>
              </span>
              <span>
                AIMaker專案版本：
                <span className="font-medium text-gray-700">
                  {versionLabel ? `版本-${versionLabel}` : projectInfo?.aimakerVersionId ?? "—"}
                </span>
              </span>
            </div>
          </div>

          {/* 右側：操作按鈕 */}
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={handleBackToProjectList}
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
              {isSaving ? "儲存中..." : `✅ 完成並儲存流程`}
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

        {/* 所有類別清單 */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 mb-6">
          <h2 className="text-base font-bold text-gray-700 mb-3">
            所有類別（共 {partsList.length} 項）
          </h2>
          {partsList.length === 0 ? (
            <p className="text-sm text-gray-400">目前尚無任何類別</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {partsList.map((part) => (
                <span
                  key={part.id}
                  className="px-3 py-1 bg-gray-100 text-gray-700 text-xs font-medium rounded-full border border-gray-200"
                >
                   {part.name}
                </span>
              ))}
            </div>
          )}
        </div>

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
                editingStep={editingStep}
                onUpdateStep={handleUpdateStep}
                onCancelEdit={handleCancelEdit}
              />
            )}
          </div>

          {/* 右欄：工藝流程圖（sticky 讓滾動時保持可見） */}
          <div style={{ flex: "1 1 0", minWidth: 0, position: "sticky", top: "1.5rem" }}>
            <Flow steps={steps} onDeleteStep={handleDeleteStep} onEditStep={handleEditStep} />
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
