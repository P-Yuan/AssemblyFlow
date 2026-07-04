// src/app/assembly/components/step.tsx
import { useState } from "react";
import { Part, SelectedPartItem } from "../types";

interface StepsProps {
  partsList: Part[];
  nextStepNumber: number;
  onSaveStep: (stepParts: SelectedPartItem[], desc: string, outName: string, outQty: number) => void;
}

export default function Steps({ partsList, nextStepNumber, onSaveStep }: StepsProps) {
  const [description, setDescription] = useState("");
  const [currentStepParts, setCurrentStepParts] = useState<SelectedPartItem[]>([]);
  const [selectedPartId, setSelectedPartId] = useState("");
  const [quantity, setQuantity] = useState<number>(1);
  const [outputName, setOutputName] = useState("");
  const [outputQty, setOutputQty] = useState<number>(1);

  const currentSelectedPart = partsList.find((p) => p.id === selectedPartId);

  const handleAddPart = () => {
    if (!selectedPartId || !currentSelectedPart || quantity < 1) return;

    const exists = currentStepParts.find((p) => p.partId === selectedPartId);
    if (exists) {
      setCurrentStepParts(
        currentStepParts.map((p) =>
          p.partId === selectedPartId ? { ...p, quantity: p.quantity + quantity } : p
        )
      );
    } else {
      setCurrentStepParts([
        ...currentStepParts,
        { partId: selectedPartId, partName: currentSelectedPart.name, quantity },
      ]);
    }
    setSelectedPartId("");
    setQuantity(1);
  };

  const handleRemovePart = (partId: string) => {
    setCurrentStepParts(currentStepParts.filter((p) => p.partId !== partId));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentStepParts.length === 0 || !description.trim()) {
      alert("請確認零件已加入且說明已填寫！");
      return;
    }
    onSaveStep(currentStepParts, description, outputName, outputQty);
    setCurrentStepParts([]);
    setDescription("");
    setOutputName("");
    setOutputQty(1);
  };

  return (
    <div className="bg-white p-6 rounded-xl shadow-md border-2 border-blue-400">
      <h2 className="text-xl font-bold mb-1 text-blue-700">📍 步驟編輯</h2>
      <h3 className="text-lg font-bold mb-4 text-blue-500">步驟 {nextStepNumber}</h3>

      {/* 1. 選擇 AIMaker 類別 */}
      <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 mb-4 space-y-3">
        <div className="grid grid-cols-3 gap-4">
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              <span className="text-red-500">* </span>
              1. 選擇 AIMaker 辨識類別
            </label>
            <select
              value={selectedPartId}
              onChange={(e) => { setSelectedPartId(e.target.value); setQuantity(1); }}
              className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">-- 選擇類別 --</option>
              {partsList.map((part) => (
                <option key={part.id} value={part.id}>
                  {part.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">數量</label>
            <input
              type="number"
              min="1"
              disabled={!selectedPartId}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm disabled:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleAddPart}
          disabled={!selectedPartId}
          className="w-full bg-gray-700 text-white font-medium py-1.5 rounded-lg text-sm hover:bg-gray-800 transition disabled:bg-gray-300"
        >
          ＋ 將此類別推入本步驟
        </button>

        {/* 暫存區 */}
        {currentStepParts.length > 0 && (
          <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
            <p className="text-xs font-bold text-amber-800 mb-2">本步驟目前包含的零件：</p>
            <div className="flex flex-wrap gap-2">
              {currentStepParts.map((p) => (
                <span
                  key={p.partId}
                  className="bg-white px-2.5 py-1 rounded text-xs border border-amber-300 shadow-sm flex items-center gap-2"
                >
                  <span>
                    {p.partName} <b className="text-amber-600">× {p.quantity}</b>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemovePart(p.partId)}
                    className="text-gray-400 hover:text-red-500 font-bold ml-1"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 主表單 */}
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* 2. 操作說明 */}
        <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-3">
          <label className="block text-sm font-medium text-gray-600">
            <span className="text-red-500">* </span>
            2. 填寫本步驟的操作說明
          </label>
          <input
            type="text"
            placeholder="例如：將 A1 與 B4 扣合，並用螺絲固定。"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full p-2.5 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* 3. 產出零件 */}
        <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-3">
          <label className="block text-sm font-semibold text-blue-900">
            3. 本步驟完成後，是否會產生新組合零件？
          </label>
          <div className="grid grid-cols-3 gap-4">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-gray-500 mb-1">
                結合後的零件名稱（留空代表無產出）
              </label>
              <input
                type="text"
                placeholder="例如：已固定之主機板總成"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="w-full p-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">產出數量</label>
              <input
                type="number"
                min="1"
                disabled={!outputName.trim()}
                value={outputQty}
                onChange={(e) => setOutputQty(parseInt(e.target.value) || 1)}
                className="w-full p-2 bg-white border border-gray-300 rounded-lg text-sm disabled:bg-gray-100"
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          className="w-full bg-blue-600 text-white font-bold p-2.5 rounded-lg hover:bg-blue-700 transition shadow-md"
        >
          💾 儲存並生成步驟 {nextStepNumber}
        </button>
      </form>
    </div>
  );
}
