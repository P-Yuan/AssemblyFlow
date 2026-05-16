"use client"; // 因為有下拉選單和按鈕互動，必須是 Client Component

import { useState } from "react";

// 視覺辨識產生的零件標籤型別
interface Part {
  id: string;
  name: string;
  detectedTime: string; // 辨識到的時間
}

// 使用者制定的組裝步驟型別
interface AssemblyStep {
  stepNumber: number;
  partId: string;
  description: string;
}



// 模擬從視覺辨識 API 撈出來的零件標籤資料
const mockDetectedParts = [
  { id: "P001", name: "A1-上外殼", detectedTime: "10:30:12" },
  { id: "P002", name: "B4-主機板", detectedTime: "10:30:15" },
  { id: "P003", name: "C2-鋰電池", detectedTime: "10:30:18" },
  { id: "P004", name: "D7-固定螺絲", detectedTime: "10:30:22" },
];

export default function AssemblyPlanner() {
  // 儲存目前排好的組裝步驟
  const [steps, setSteps] = useState<any[]>([]);
  
  // 記錄目前下拉選單與說明文字的暫存狀態
  const [selectedPartId, setSelectedPartId] = useState("");
  const [description, setDescription] = useState("");

  // 新增步驟的處理函式
  const handleAddStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPartId) {
      alert("請選擇一個零件！");
      return;
    }

    // 找到對應的零件名稱
    const part = mockDetectedParts.find((p) => p.id === selectedPartId);

    const newStep = {
      stepNumber: steps.length + 1,
      partId: selectedPartId,
      partName: part?.name,
      description: description || "無特殊說明",
    };

    setSteps([...steps, newStep]);
    
    // 清空輸入欄位
    setSelectedPartId("");
    setDescription("");
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8 text-gray-800">
      <h1 className="text-3xl font-bold mb-8 border-b pb-4">🔧 智慧組裝流程制定系統</h1>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* 左側：視覺辨識零件標籤 (唯讀面板) */}
        <div className="bg-white p-6 rounded-xl shadow-md border border-gray-200">
          <h2 className="text-xl font-bold mb-4 text-blue-600 flex items-center">
            <span className="animate-pulse mr-2 h-3 w-3 rounded-full bg-green-500"></span>
            即時視覺辨識清單
          </h2>
          <div className="space-y-3">
            {mockDetectedParts.map((part) => (
              <div key={part.id} className="p-3 bg-gray-100 rounded-lg flex justify-between items-center">
                <div>
                  <span className="text-xs font-mono bg-blue-100 text-blue-800 px-2 py-1 rounded mr-2">{part.id}</span>
                  <span className="font-medium">{part.name}</span>
                </div>
                <span className="text-xs text-gray-400">{part.detectedTime}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 右側：流程制定與步驟展示 */}
        <div className="lg:col-span-2 space-y-6">
          
          {/* 表單：選擇零件並加入步驟 */}
          <div className="bg-white p-6 rounded-xl shadow-md border border-gray-200">
            <h2 className="text-xl font-bold mb-4 text-gray-700">＋ 新增組裝步驟</h2>
            <form onSubmit={handleAddStep} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1">選擇辨識出的零件</label>
                <select
                  value={selectedPartId}
                  onChange={(e) => setSelectedPartId(e.target.value)}
                  className="w-full p-2.5 bg-white border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="">-- 請選擇零件 --</option>
                  {mockDetectedParts.map((part) => (
                    <option key={part.id} value={part.id}>
                      [{part.id}] {part.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1">步驟操作說明</label>
                <input
                  type="text"
                  placeholder="例如：將主機板卡入槽中，注意金手指方向"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full p-2.5 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-blue-600 text-white font-medium p-2.5 rounded-lg hover:bg-blue-700 transition"
              >
                加入組裝步驟
              </button>
            </form>
          </div>

          {/* 顯示最終流程 */}
          <div className="bg-white p-6 rounded-xl shadow-md border border-gray-200">
            <h2 className="text-xl font-bold mb-4 text-gray-700">📋 目前制定的組裝流程</h2>
            {steps.length === 0 ? (
              <p className="text-gray-400 text-center py-8">尚未建立任何步驟，請從上方新增。</p>
            ) : (
              <div className="relative border-l-2 border-blue-400 ml-4 space-y-6">
                {steps.map((step) => (
                  <div key={step.stepNumber} className="mb-2 relative pl-6">
                    {/* 時間軸圓圈 */}
                    <div className="absolute -left-2.5 top-1 bg-blue-500 text-white rounded-full h-5 w-5 flex items-center justify-center text-xs font-bold">
                      {step.stepNumber}
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg border border-gray-100 shadow-sm">
                      <span className="font-semibold text-blue-600 mr-2">[{step.partId}] {step.partName}</span>
                      <p className="text-sm text-gray-600 mt-1">{step.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}