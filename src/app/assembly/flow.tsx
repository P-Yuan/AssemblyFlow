// src/app/assembly/components/AssemblyTimeline.tsx
import { AssemblyStep } from "../types";

interface AssemblyTimelineProps {
  steps: AssemblyStep[];
  onDeleteStep: (stepNumber: number) => void; // ✨ 新增 Props 型別定義
}

export default function AssemblyTimeline({ steps, onDeleteStep }: AssemblyTimelineProps) {
  return (
    <div className="bg-white p-6 rounded-xl shadow-md border border-gray-200">
      <h2 className="text-xl font-bold mb-4 text-gray-700">流程圖</h2>
      {steps.length === 0 ? (
        <p className="text-gray-400 text-center py-8">尚未建立任何步驟。</p>
      ) : (
        <div className="relative border-l-2 border-blue-400 ml-4 space-y-6">
          {steps.map((step) => (
            <div key={step.stepNumber} className="mb-2 relative pl-6">
              {/* 步驟編號圓圈 */}
              <div className="absolute -left-2.5 top-1 bg-blue-500 text-white rounded-full h-5 w-5 flex items-center justify-center text-xs font-bold">
                {step.stepNumber}
              </div>
              
              {/* 步驟主卡片 (加上 relative 方便右上角按鈕定位) */}
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-100 shadow-sm space-y-3 relative group">
                
                {/* ✨ 新增：右上角刪除按鈕 */}
                <button
                  type="button"
                  onClick={() => onDeleteStep(step.stepNumber)}
                  className="absolute top-3 right-3 text-gray-400 hover:text-red-500 hover:bg-red-50 p-1.5 rounded-md text-xs font-semibold transition-all duration-150"
                  title={`刪除步驟 ${step.stepNumber}`}
                >
                  🗑️ 刪除步驟
                </button>

                {/* 該步驟使用的多個零件 */}
                <div className="pr-16"> {/* 加上右側內縮，防止文字和刪除按鈕重疊 */}
                  <p className="text-xs font-semibold text-gray-400 mb-1">使用物料：</p>
                  <div className="flex flex-wrap gap-2">
                    {step.parts.map((part) => (
                      <span
                        key={part.partId}
                        className="bg-blue-50 text-blue-700 text-xs font-medium px-2 py-0.5 rounded border border-blue-100"
                      >
                        [{part.partId}] {part.partName} × {part.quantity}
                      </span>
                    ))}
                  </div>
                </div>
                
                {/* 該步驟的說明 */}
                <div className="border-t pt-2">
                  <p className="text-xs font-semibold text-gray-400">操作指引：</p>
                  <p className="text-sm text-gray-700 mt-0.5 font-medium">{step.description}</p>
                </div>

                {/* 次組合新零件產出提示 */}
                {step.outputPartName && (
                  <div className="bg-amber-50 p-2 rounded border border-amber-200 text-xs text-amber-800 flex justify-between items-center">
                    <span>
                      <b>產出零件：</b> {step.outputPartName}
                    </span>
                    <span className="font-bold">數量：{step.outputQuantity}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}