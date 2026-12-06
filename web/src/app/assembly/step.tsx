// src/app/assembly/components/step.tsx
import { useState, useEffect } from "react";
import { Partinfo, SelectedPartItem, AssemblyStep, PartPhoto, PartRegion, JointCheck, getPhotoUrl, deletePhotoFromServer, uploadPhotoToServer } from "./types";
import PhotoAnnotationModal from "./PhotoAnnotationModal";
import DepthCameraModal from "./DepthCameraModal";


interface StepsProps {
  partsList: Partinfo[];
  nextStepNumber: number;
  onSaveStep: (
    stepParts: SelectedPartItem[],
    desc: string,
    outputPartName?: string,
    outputQuantity?: number,
    outputPhotos?: PartPhoto[],
    outputJointCheck?: JointCheck
  ) => void;
  editingStep: AssemblyStep | null;
  onUpdateStep: (
    stepNumber: number,
    stepParts: SelectedPartItem[],
    desc: string,
    outputPartName?: string,
    outputQuantity?: number,
    outputPhotos?: PartPhoto[],
    outputJointCheck?: JointCheck
  ) => void;
  onCancelEdit: () => void;
}

// 照片的縮圖：顯示已標註的範圍數量，可以點進去開啟標註彈出視窗，選填可移除
function PhotoThumbnail({
  photo,
  size = "w-20 h-20",
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 標註功能先關閉（見下面註解掉的按鈕），onAnnotate 暫時用不到
  onAnnotate,
  onRemove,
}: {
  photo: PartPhoto;
  size?: string;
  onAnnotate: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className={`relative ${size} border border-gray-200 rounded-lg overflow-hidden group/photo`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={getPhotoUrl(photo)} alt="已上傳照片" className="w-full h-full object-cover" />

      {/* 照片標註座標功能先註解掉：下面的角標數字跟「🔍 標註」按鈕是它的進入點，先整個關閉，
          底層的 onAnnotate/PhotoAnnotationModal 邏輯都還留著，之後要恢復只要把這段打開即可 */}
      {/* {photo.regions.length > 0 && (
        <span className="absolute bottom-0 right-0 bg-red-500 text-white text-[10px] leading-none px-1 py-0.5 rounded-tl">
          {photo.regions.length}
        </span>
      )}

      <button
        type="button"
        onClick={onAnnotate}
        className="absolute inset-0 z-0 flex items-center justify-center bg-black/0 group-hover/photo:bg-black/40 text-white text-xs opacity-0 group-hover/photo:opacity-100 transition"
      >
        🔍 標註
      </button> */}

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute top-0 right-0 z-10 bg-white/90 hover:bg-red-100 text-gray-500 hover:text-red-500 rounded-bl px-1 text-xs font-bold"
          title="移除照片"
        >
          ✕
        </button>
      )}
    </div>
  );
}

// 合成產出類別已儲存的深度攝影機結合檢查：截圖 + 基準距離，可點「重新辨識」再開視窗，選填可移除
function JointCheckCard({
  check,
  onOpen,
  onRemove,
}: {
  check: JointCheck;
  onOpen: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-3 p-2 bg-green-50 border border-green-300 rounded-lg text-xs text-green-800">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={getPhotoUrl(check.snapshot)} alt="結合檢查截圖" className="w-20 h-15 object-cover rounded border border-green-200" />
      <div className="flex-1">
        <p className="font-bold">✅ 已儲存結合檢查</p>
        <p>已插緊基準 {check.seatedDistanceMm.toFixed(1)} mm（容許 +{check.toleranceMm} mm）</p>
        <p className="text-green-600">儲存時間：{new Date(check.savedAt).toLocaleString()}</p>
        <button type="button" onClick={onOpen} className="mt-0.5 text-green-700 hover:text-green-900 underline">
          🎥 重新辨識
        </button>
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="self-start text-gray-400 hover:text-red-500 font-bold"
        title="移除結合檢查"
      >
        ✕
      </button>
    </div>
  );
}

export default function Steps({ partsList, nextStepNumber, onSaveStep, editingStep, onUpdateStep, onCancelEdit }: StepsProps) {
  const [description, setDescription] = useState("");
  const [currentStepParts, setCurrentStepParts] = useState<SelectedPartItem[]>([]);
  const [selectedPartName, setSelectedPartName] = useState("");
  const [quantity, setQuantity] = useState<number>(1);
  const [outputPartName, setOutputPartName] = useState("");
  const [outputQuantity, setOutputQuantity] = useState<number>(1);
  const [selectedPartPhotos, setSelectedPartPhotos] = useState<PartPhoto[]>([]);  // 目前正在準備要加入本步驟的類別，選填的多張照片（每張各自可以框多個範圍）
  const [annotatingPhotoId, setAnnotatingPhotoId] = useState<string | null>(null); // 目前彈出視窗正在標註哪一張照片的 id；null 代表沒有開啟視窗

  const [pendingUploadCount, setPendingUploadCount] = useState(0);   // 目前有幾個檔案正在上傳中（純粹用來畫 loading 縮圖，跟已上傳完成的 selectedPartPhotos 分開存）

  const [outputPartPhotos, setOutputPartPhotos] = useState<PartPhoto[]>([]);   // 合成產出類別的選填照片，用法同 selectedPartPhotos
  const [pendingOutputUploadCount, setPendingOutputUploadCount] = useState(0); // 合成產出照片的上傳中數量
  const [outputJointCheck, setOutputJointCheck] = useState<JointCheck | null>(null); // 合成產出類別選填的深度攝影機結合檢查結果
  const [showJointCheck, setShowJointCheck] = useState(false);                         // 是否開啟深度攝影機結合檢查視窗

  // 🌟 進入/離開編輯模式時，把表單內容切換成該步驟的資料，或清空回「新增」狀態
  useEffect(() => {
    if (editingStep) {
      setCurrentStepParts(editingStep.parts);
      setDescription(editingStep.description);
      setOutputPartName(editingStep.outputPartName ?? "");
      setOutputQuantity(editingStep.outputQuantity ?? 1);
      setOutputPartPhotos(editingStep.outputPhotos ?? []);
      setOutputJointCheck(editingStep.outputJointCheck ?? null);
    } else {
      setCurrentStepParts([]);
      setDescription("");
      setOutputPartName("");
      setOutputQuantity(1);
      setOutputPartPhotos([]);
      setOutputJointCheck(null);
    }
    setSelectedPartName("");
    setQuantity(1);
    setSelectedPartPhotos([]);
    setAnnotatingPhotoId(null);
    setShowJointCheck(false);
  }, [editingStep]);

  // 讀取使用者選的（可多選）照片檔案，每個檔案都立刻 POST 到 /upload/image，成功後才加進目前準備中的照片清單
  // setPhotos/setPendingCount 讓「1. 選擇類別」與「3. 選擇合成類別」共用同一套上傳邏輯，各自維護自己的照片清單
  const uploadPhotos = (
    fileList: File[],
    setPhotos: React.Dispatch<React.SetStateAction<PartPhoto[]>>,
    setPendingCount: React.Dispatch<React.SetStateAction<number>>
  ) => {
    fileList.forEach(async (file) => {
      setPendingCount((prev) => prev + 1);
      try {
        const photo = await uploadPhotoToServer(file);
        setPhotos((prev) => [...prev, photo]);
      } catch (err) {
        console.error("上傳照片失敗：", err);
        alert(`「${file.name}」上傳失敗，請再試一次。`);
      } finally {
        setPendingCount((prev) => prev - 1);
      }
    });
  };

  // 上傳照片的 UI 先註解掉（見下面），下面這幾支 handler 暫時沒有按鈕會呼叫到，但先留著，之後要恢復就直接可用
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handlePhotosChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileList = Array.from(files); // 先轉成陣列，避免 FileList 是即時綁定 input 的參照，清空 input.value 後就跟著被清空
    e.target.value = ""; // 清空 input 的值，這樣使用者選同一個檔案兩次也還是會觸發 onChange
    uploadPhotos(fileList, setSelectedPartPhotos, setPendingUploadCount);
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handleOutputPhotosChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileList = Array.from(files);
    e.target.value = "";
    uploadPhotos(fileList, setOutputPartPhotos, setPendingOutputUploadCount);
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handleRemovePhoto = (photoId: string) => {
    const photo = selectedPartPhotos.find((p) => p.id === photoId);
    setSelectedPartPhotos((prev) => prev.filter((photo) => photo.id !== photoId));
    if (annotatingPhotoId === photoId) setAnnotatingPhotoId(null);
    if (photo) deletePhotoFromServer(photo.fileName);
  };

  // 新的結果取代舊的時，舊截圖已經用不到，順便請後端刪掉
  const handleSaveOutputJointCheck = (check: JointCheck) => {
    if (outputJointCheck) deletePhotoFromServer(outputJointCheck.snapshot.fileName);
    setOutputJointCheck(check);
  };

  const handleRemoveOutputJointCheck = () => {
    if (!outputJointCheck) return;
    deletePhotoFromServer(outputJointCheck.snapshot.fileName);
    setOutputJointCheck(null);
  };

  // 合成類別換成別的零件時，舊的結合檢查結果是針對「前一個零件」量的，不能繼續沿用——
  // 清掉狀態（順便請後端刪掉舊截圖），這樣再按「辨識結合正確」時才會是全新的資料，不會看到上一個零件的結果
  const handleChangeOutputPart = (newName: string) => {
    if (newName !== outputPartName && outputJointCheck) {
      deletePhotoFromServer(outputJointCheck.snapshot.fileName);
      setOutputJointCheck(null);
    }
    setOutputPartName(newName);
    setOutputQuantity(1);
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handleRemoveOutputPhoto = (photoId: string) => {
    const photo = outputPartPhotos.find((p) => p.id === photoId);
    setOutputPartPhotos((prev) => prev.filter((photo) => photo.id !== photoId));
    if (annotatingPhotoId === photoId) setAnnotatingPhotoId(null);
    if (photo) deletePhotoFromServer(photo.fileName);
  };

  // 移除「已經推入本步驟」的零件底下的某張照片
  const handleRemovePhotoFromAddedPart = (partName: string, photoId: string) => {
    const photo = currentStepParts
      .find((p) => p.partName === partName)
      ?.photos?.find((p) => p.id === photoId);
    setCurrentStepParts((prev) =>
      prev.map((p) =>
        p.partName === partName
          ? { ...p, photos: p.photos?.filter((photo) => photo.id !== photoId) }
          : p
      )
    );
    if (annotatingPhotoId === photoId) setAnnotatingPhotoId(null);
    if (photo) deletePhotoFromServer(photo.fileName);
  };

  // 一張照片可能是「準備中、還沒推入的零件」的，也可能是「已經推入本步驟」的零件的，
  // 因為 photo.id 是全域唯一的 UUID，所以兩邊都試著更新即可，實際上只有找得到的那邊會真的變動
  const handleAddRegionToPhoto = (photoId: string, region: PartRegion) => {
    setSelectedPartPhotos((prev) => {
      if (!prev.some((photo) => photo.id === photoId)) return prev;
      return prev.map((photo) =>
        photo.id === photoId ? { ...photo, regions: [...photo.regions, region] } : photo
      );
    });
    setOutputPartPhotos((prev) => {
      if (!prev.some((photo) => photo.id === photoId)) return prev;
      return prev.map((photo) =>
        photo.id === photoId ? { ...photo, regions: [...photo.regions, region] } : photo
      );
    });
    setCurrentStepParts((prev) => {
      if (!prev.some((p) => p.photos?.some((photo) => photo.id === photoId))) return prev;
      return prev.map((p) =>
        p.photos?.some((photo) => photo.id === photoId)
          ? {
              ...p,
              photos: p.photos.map((photo) =>
                photo.id === photoId ? { ...photo, regions: [...photo.regions, region] } : photo
              ),
            }
          : p
      );
    });
  };

  const handleRemoveRegionFromPhoto = (photoId: string, regionIndex: number) => {
    setSelectedPartPhotos((prev) => {
      if (!prev.some((photo) => photo.id === photoId)) return prev;
      return prev.map((photo) =>
        photo.id === photoId
          ? { ...photo, regions: photo.regions.filter((_, index) => index !== regionIndex) }
          : photo
      );
    });
    setOutputPartPhotos((prev) => {
      if (!prev.some((photo) => photo.id === photoId)) return prev;
      return prev.map((photo) =>
        photo.id === photoId
          ? { ...photo, regions: photo.regions.filter((_, index) => index !== regionIndex) }
          : photo
      );
    });
    setCurrentStepParts((prev) => {
      if (!prev.some((p) => p.photos?.some((photo) => photo.id === photoId))) return prev;
      return prev.map((p) =>
        p.photos?.some((photo) => photo.id === photoId)
          ? {
              ...p,
              photos: p.photos.map((photo) =>
                photo.id === photoId
                  ? { ...photo, regions: photo.regions.filter((_, index) => index !== regionIndex) }
                  : photo
              ),
            }
          : p
      );
    });
  };

  // 正在標註的照片可能來自「準備中的零件」，也可能來自「已經推入本步驟」的零件
  const annotatingPhoto =
    selectedPartPhotos.find((photo) => photo.id === annotatingPhotoId) ??
    outputPartPhotos.find((photo) => photo.id === annotatingPhotoId) ??
    currentStepParts.flatMap((p) => p.photos ?? []).find((photo) => photo.id === annotatingPhotoId) ??
    null;

  const handleAddPart = () => {
    if (!selectedPartName || quantity < 1) return; // !currentSelectedPart ||

    const exists = currentStepParts.find((p) => p.partName === selectedPartName);
    if (exists) {
      setCurrentStepParts(
        currentStepParts.map((p) =>
          p.partName === selectedPartName
            ? {
                ...p,
                quantity: p.quantity + quantity,
                photos: selectedPartPhotos.length > 0 ? selectedPartPhotos : p.photos,
              }
            : p
        )
      );
    } else {
      setCurrentStepParts([
        ...currentStepParts,
        {
          partName: selectedPartName,
          quantity,
          photos: selectedPartPhotos.length > 0 ? selectedPartPhotos : undefined,
        },
      ]);
    }
    setSelectedPartName("");
    setQuantity(1);
    setSelectedPartPhotos([]);
  };

  const handleRemovePart = (partName: string) => {
    setCurrentStepParts(currentStepParts.filter((p) => p.partName !== partName));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentStepParts.length === 0 || !description.trim()) {
      alert("請確認零件已加入且說明已填寫！");
      return;
    }
    const trimmedOutputName = outputPartName.trim();
    const outputPhotos = trimmedOutputName && outputPartPhotos.length > 0 ? outputPartPhotos : undefined;
    const savedOutputJointCheck = trimmedOutputName && outputJointCheck ? outputJointCheck : undefined;
    if (editingStep) {
      onUpdateStep(
        editingStep.stepNumber,
        currentStepParts,
        description,
        trimmedOutputName || undefined,
        trimmedOutputName ? outputQuantity : undefined,
        outputPhotos,
        savedOutputJointCheck
      );
    } else {
      onSaveStep(
        currentStepParts,
        description,
        trimmedOutputName || undefined,
        trimmedOutputName ? outputQuantity : undefined,
        outputPhotos,
        savedOutputJointCheck
      );
      setCurrentStepParts([]);
      setDescription("");
      setOutputPartName("");
      setOutputQuantity(1);
      setOutputPartPhotos([]);
      setOutputJointCheck(null);
    }
  };

  return (
    <div className="bg-white p-6 rounded-xl shadow-md border-2 border-blue-400">
      <h2 className="text-xl font-bold mb-1 text-blue-700">📍編輯區</h2>
      <h3 className="text-lg font-bold mb-4 text-blue-500">
        {editingStep ? `✏️ 編輯步驟 ${editingStep.stepNumber}` : `步驟 ${nextStepNumber}`}
      </h3>

      {/* 1. 選擇 AIMaker 類別 */}
      <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 mb-4 space-y-3">
        <div className="grid grid-cols-3 gap-4">
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              <span className="text-red-500">* </span>
              1. 選擇類別
            </label>
            <select
              value={selectedPartName}
              onChange={(e) => { setSelectedPartName(e.target.value); setQuantity(1); }}
              className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">-- 選擇類別 --</option>
              {partsList.map((part) => (
                <option key={part.name} value={part.name}>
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
              disabled={!selectedPartName}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm disabled:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* 上傳照片（連同框選範圍）的功能先整個註解掉，跟照片標註座標功能是同一組，一起暫停使用；
            底層的 handlePhotosChange / selectedPartPhotos / pendingUploadCount 都還留著，之後要
            恢復只要把這段打開即可 */}
        {/* {selectedPartName && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              上傳照片並框出範圍（選填，可多選、可上傳多張）
            </label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotosChange}
              className="w-full text-xs text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-gray-700 file:text-white file:text-xs file:font-medium file:cursor-pointer hover:file:bg-gray-800"
            />

            {(selectedPartPhotos.length > 0 || pendingUploadCount > 0) && (
              <div className="flex flex-wrap gap-2">
                {selectedPartPhotos.map((photo) => (
                  <PhotoThumbnail
                    key={photo.id}
                    photo={photo}
                    onAnnotate={() => setAnnotatingPhotoId(photo.id)}
                    onRemove={() => handleRemovePhoto(photo.id)}
                  />
                ))}
                {Array.from({ length: pendingUploadCount }).map((_, index) => (
                  <div
                    key={`uploading-${index}`}
                    className="w-20 h-20 border border-gray-200 rounded-lg flex items-center justify-center bg-gray-50"
                  >
                    <div className="animate-spin w-5 h-5 border-2 border-current border-t-transparent rounded-full text-blue-500" />
                  </div>
                ))}
              </div>
            )}
            {pendingUploadCount > 0 && (
              <p className="text-xs text-gray-400">照片上傳中，請稍候再推入本步驟...</p>
            )}
          </div>
        )} */}

        {/* 照片標註彈出視窗 */}
        {annotatingPhoto && (
          <PhotoAnnotationModal
            photo={annotatingPhoto}
            onClose={() => setAnnotatingPhotoId(null)}
            onAddRegion={(region) => handleAddRegionToPhoto(annotatingPhoto.id, region)}
            onRemoveRegion={(index) => handleRemoveRegionFromPhoto(annotatingPhoto.id, index)}
          />
        )}

        <button
          type="button"
          onClick={handleAddPart}
          disabled={!selectedPartName || pendingUploadCount > 0}
          className="w-full bg-gray-700 text-white font-medium py-1.5 rounded-lg text-sm hover:bg-gray-800 transition disabled:bg-gray-300"
        >
          ＋ 將此類別推入本步驟
        </button>

        {/* 暫存區 */}
        {currentStepParts.length > 0 && (
          <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 space-y-2">
            <p className="text-xs font-bold text-amber-800 mb-1">本步驟目前包含的零件：</p>
            {currentStepParts.map((p) => (
              <div key={p.partName} className="bg-white rounded-lg border border-amber-300 shadow-sm p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs">
                    {p.partName} <b className="text-amber-600">× {p.quantity}</b>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemovePart(p.partName)}
                    className="text-gray-400 hover:text-red-500 font-bold"
                  >
                    ✕
                  </button>
                </div>

                {/* 已附的照片：點選可以繼續標註／移除 */}
                {p.photos && p.photos.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {p.photos.map((photo) => (
                      <PhotoThumbnail
                        key={photo.id}
                        photo={photo}
                        size="w-16 h-16"
                        onAnnotate={() => setAnnotatingPhotoId(photo.id)}
                        onRemove={() => handleRemovePhotoFromAddedPart(p.partName, photo.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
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

        {/* 3. 選擇合成類別 */}
        <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-3">
          <div className="grid grid-cols-3 gap-4">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-gray-500 mb-1">
                3. 選擇合成類別
              </label>
              <select
                value={outputPartName}
                onChange={(e) => handleChangeOutputPart(e.target.value)}
                className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">-- 選擇合成類別（可留空表示本步驟無產出）--</option>
                {partsList.map((part) => (
                  <option key={part.name} value={part.name}>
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
                disabled={!outputPartName}
                value={outputQuantity}
                onChange={(e) => setOutputQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full p-2 bg-white border border-gray-300 rounded-lg shadow-sm text-sm disabled:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {outputPartName && (
            <div className="space-y-2">
              {/* 上傳照片（連同框選範圍）的功能先整個註解掉，跟照片標註座標功能是同一組，一起暫停
                  使用；底層的 handleOutputPhotosChange / outputPartPhotos / pendingOutputUploadCount
                  都還留著，之後要恢復只要把這段打開即可 */}
              {/* <label className="block text-xs font-semibold text-gray-500 mb-1">
                上傳照片並框出範圍（選填，可多選、可上傳多張）
              </label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleOutputPhotosChange}
                className="w-full text-xs text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-gray-700 file:text-white file:text-xs file:font-medium file:cursor-pointer hover:file:bg-gray-800"
              />

              {(outputPartPhotos.length > 0 || pendingOutputUploadCount > 0) && (
                <div className="flex flex-wrap gap-2">
                  {outputPartPhotos.map((photo) => (
                    <PhotoThumbnail
                      key={photo.id}
                      photo={photo}
                      onAnnotate={() => setAnnotatingPhotoId(photo.id)}
                      onRemove={() => handleRemoveOutputPhoto(photo.id)}
                    />
                  ))}
                  {Array.from({ length: pendingOutputUploadCount }).map((_, index) => (
                    <div
                      key={`output-uploading-${index}`}
                      className="w-20 h-20 border border-gray-200 rounded-lg flex items-center justify-center bg-gray-50"
                    >
                      <div className="animate-spin w-5 h-5 border-2 border-current border-t-transparent rounded-full text-blue-500" />
                    </div>
                  ))}
                </div>
              )}
              {pendingOutputUploadCount > 0 && (
                <p className="text-xs text-gray-400">照片上傳中，請稍候再儲存本步驟...</p>
              )} */}

              {/* 用深度攝影機量測合成產出的插頭/插座上緣距離，判斷是否結合正確（選填） */}
              {outputJointCheck ? (
                <JointCheckCard
                  check={outputJointCheck}
                  onOpen={() => setShowJointCheck(true)}
                  onRemove={handleRemoveOutputJointCheck}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setShowJointCheck(true)}
                  className="w-full border border-green-600 text-green-700 font-medium py-1.5 rounded-lg text-sm hover:bg-green-50 transition"
                >
                  🎥 辨識結合正確（選填）
                </button>
              )}
            </div>
          )}

          {/* 深度攝影機結合檢查彈出視窗 */}
          {showJointCheck && (
            <DepthCameraModal
              partName={outputPartName}
              savedCheck={outputJointCheck}
              onSave={handleSaveOutputJointCheck}
              onClose={() => setShowJointCheck(false)}
            />
          )}
        </div>

        <div className="flex gap-3">
          {editingStep && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="flex-1 border border-gray-300 hover:bg-gray-50 font-semibold p-2.5 rounded-lg text-sm transition"
            >
              取消編輯
            </button>
          )}
          <button
            type="submit"
            disabled={pendingOutputUploadCount > 0}
            className="flex-1 bg-blue-600 text-white font-bold p-2.5 rounded-lg hover:bg-blue-700 transition shadow-md disabled:bg-blue-300"
          >
            {editingStep ? `💾 更新步驟 ${editingStep.stepNumber}` : `💾 儲存並生成步驟 ${nextStepNumber}`}
          </button>
        </div>
      </form>
    </div>
  );
}
