// src/app/assembly/PhotoAnnotationModal.tsx
"use client";

import { useState } from "react";
import { PartPhoto, PartRegion, getPhotoUrl } from "./types";

interface PhotoAnnotationModalProps {
  photo: PartPhoto;
  onClose: () => void;
  onAddRegion: (region: PartRegion) => void;
  onRemoveRegion: (index: number) => void;
}

const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 25;

// 彈出視窗：放大檢視單張照片，可拖曳框出多個矩形範圍
export default function PhotoAnnotationModal({ photo, onClose, onAddRegion, onRemoveRegion }: PhotoAnnotationModalProps) {
  const [zoom, setZoom] = useState(100);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null); // 拖曳畫框時的暫存狀態：起點與目前滑鼠位置（皆為相對於照片顯示尺寸的百分比座標）
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  // 座標一律換算成「相對於照片顯示尺寸」的百分比，縮放時 rect 本身也會跟著放大，所以不用另外處理 zoom
  const getRelativePercent = (e: React.MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLImageElement>) => {
    const point = getRelativePercent(e);
    setDragStart(point);
    setDragCurrent(point);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!dragStart) return;
    setDragCurrent(getRelativePercent(e));
  };

  const finishDrawing = () => {
    if (dragStart && dragCurrent) {
      const x = Math.min(dragStart.x, dragCurrent.x);
      const y = Math.min(dragStart.y, dragCurrent.y);
      const width = Math.abs(dragCurrent.x - dragStart.x);
      const height = Math.abs(dragCurrent.y - dragStart.y);
      // 避免不小心點一下就存成一個看不到的極小框
      if (width > 1 && height > 1) {
        onAddRegion({ x, y, width, height });
      }
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* 標題列 */}
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h3 className="text-base font-bold text-gray-900">
            🔍 標註照片（共 {photo.regions.length} 個範圍）
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-xl leading-none"
          >
            ✕
          </button>
        </div>

        {/* 縮放控制 */}
        <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-100 text-sm">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_STEP))}
            className="w-7 h-7 border border-gray-300 rounded hover:bg-gray-50 font-bold"
          >
            －
          </button>
          <span className="w-14 text-center text-gray-600">{zoom}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP))}
            className="w-7 h-7 border border-gray-300 rounded hover:bg-gray-50 font-bold"
          >
            ＋
          </button>
          <button
            type="button"
            onClick={() => setZoom(100)}
            className="ml-2 text-xs text-gray-400 hover:text-gray-600 underline"
          >
            重置縮放
          </button>
          <span className="ml-auto text-xs text-gray-400">在照片上拖曳可框選範圍</span>
        </div>

        {/* 照片標註區（放大後可捲動） */}
        <div className="flex-1 overflow-auto p-4 bg-gray-100">
          <div className="relative inline-block" style={{ width: `${zoom}%` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={getPhotoUrl(photo)}
              alt="標註照片"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={finishDrawing}
              onMouseLeave={finishDrawing}
              draggable={false}
              className="w-full block cursor-crosshair select-none"
            />

            {/* 拖曳中的即時框選預覽 */}
            {dragStart && dragCurrent && (
              <div
                className="absolute border-2 border-red-500 bg-red-500/10 pointer-events-none"
                style={{
                  left: `${Math.min(dragStart.x, dragCurrent.x)}%`,
                  top: `${Math.min(dragStart.y, dragCurrent.y)}%`,
                  width: `${Math.abs(dragCurrent.x - dragStart.x)}%`,
                  height: `${Math.abs(dragCurrent.y - dragStart.y)}%`,
                }}
              />
            )}

            {/* 已標註完成的框，各自標上編號 */}
            {photo.regions.map((region, index) => (
              <div
                key={index}
                className="absolute border-2 border-red-500 bg-red-500/10 pointer-events-none"
                style={{
                  left: `${region.x}%`,
                  top: `${region.y}%`,
                  width: `${region.width}%`,
                  height: `${region.height}%`,
                }}
              >
                <span className="bg-red-500 text-white text-[10px] leading-none px-1 py-0.5 rounded-br">
                  {index + 1}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 已標註範圍清單 */}
        <div className="p-4 border-t border-gray-200 max-h-32 overflow-auto">
          {photo.regions.length === 0 ? (
            <p className="text-xs text-gray-400">尚未框選任何範圍，直接在上方照片拖曳即可新增。</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {photo.regions.map((region, index) => (
                <span
                  key={index}
                  className="flex items-center gap-1 bg-gray-100 border border-gray-200 rounded-full px-2.5 py-1 text-xs text-gray-600"
                >
                  範圍 {index + 1}（寬 {region.width.toFixed(0)}% × 高 {region.height.toFixed(0)}%）
                  <button
                    type="button"
                    onClick={() => onRemoveRegion(index)}
                    className="text-gray-400 hover:text-red-500 font-bold ml-1"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-200">
          <button
            type="button"
            onClick={onClose}
            className="w-full bg-blue-600 text-white font-bold p-2.5 rounded-lg hover:bg-blue-700 transition"
          >
            完成標註
          </button>
        </div>
      </div>
    </div>
  );
}
