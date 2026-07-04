// src/app/assembly/components/list.tsx
import { Part } from "../types";

interface ListProps {
  partsList: Part[];
  getUsedQuantity: (partId: string) => number;
}

export default function List({ partsList, getUsedQuantity }: ListProps) {
  return (
    <div className="bg-white p-6 rounded-xl shadow-md border border-gray-200 h-fit">
      <h2 className="text-xl font-bold mb-4 text-blue-600 flex items-center">
        AIMaker 辨識類別
      </h2>
      <div className="space-y-3">
        {partsList.map((part) => {
          const used = getUsedQuantity(part.id);
          const remaining = part.totalAvailable - used;
          const isNewPart = part.id.startsWith("NEW-");

          return (
            <div
              key={part.id}
              className={`p-3 rounded-lg flex justify-between items-center ${
                isNewPart ? "bg-amber-50" : "bg-gray-100"
              }`}
            >
              <div>
                <span
                  className={`text-xs font-mono px-2 py-1 rounded mr-2 ${
                    isNewPart ? "bg-amber-200 text-amber-900" : "bg-blue-100 text-blue-800"
                  }`}
                >
                  {part.id}
                </span>
                <span className="font-medium">{part.name}</span>
              </div>
              <span
                className={`text-xs font-bold px-2 py-1 rounded ${
                  remaining === 0 ? "bg-red-100 text-red-700" : "bg-gray-200 text-gray-700"
                }`}
              >
                <p>剩餘: {remaining}</p>
                <p>已使用: {used}  </p>
                <p>總數: {part.totalAvailable} </p>
              </span>
            
            </div>
          );
        })}
      </div>
    </div>
  );
}