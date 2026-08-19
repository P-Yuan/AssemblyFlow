// src/app/assembly/useAssemblyData.ts
import { useEffect, useRef, useState } from "react";
import type { useRouter } from "next/navigation";
import { AIMakerVersion, AssemblyStep, ClassConflict, Partinfo, ProjectInfo, SelectedProject } from "./types";

type Router = ReturnType<typeof useRouter>;

// 暫時測試用，/aimaker/versions/{id}/reports/all-class-ap 恢復正常後，把這個開關關掉（改回 false）
const USE_MOCK_PARTS = false;
const MOCK_PARTS: Partinfo[] = [
  { id: 1, name: "apple" },
  { id: 2, name: "orange" },
  { id: 3, name: "banana" },
  { id: 4, name: "pineapple" },
];

// 負責這個頁面所有跟伺服器要資料的邏輯：抓綁定版本、版本排序標籤、已存的步驟、類別清單（含新舊落差比對）
export function useAssemblyData(projectId: string | null, router: Router) {
  const [partsList, setPartsList] = useState<Partinfo[]>([]);
  const [isLoadingParts, setIsLoadingParts] = useState(true);
  const [partsError, setPartsError] = useState("");
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(null);
  const [steps, setSteps] = useState<AssemblyStep[]>([]);
  const [selectedProject, setSelectedProject] = useState<SelectedProject | null>(null);
  const [versionLabel, setVersionLabel] = useState<number | null>(null); //需要改進// 🌟 目前綁定的版本，在該 AIMaker 專案所有版本（由小到大排序）中排第幾個，從 1 開始
  const savedStepsRef = useRef<string>(JSON.stringify([]));  // 記錄「最後一次已儲存」的步驟內容，用來判斷使用者是否有未儲存的變更

  useEffect(() => {
    // 🚧 暫時測試用：跳過類別報告 API，直接用固定假資料
    if (USE_MOCK_PARTS) {
      console.log("USE_MOCK_PARTS");
      setPartsList(MOCK_PARTS)
      setIsLoadingParts(false);
      return;
    }

    //拿取 sessionStorage 的 project 資訊（每個分頁各自獨立，不會被別的分頁蓋掉）
    const stored = sessionStorage.getItem("selectedProject");
    if (!stored) return;
    let parsedProject: SelectedProject | null = null;
    //將sessionStorage轉換成Java物件
    try {
      parsedProject = JSON.parse(stored);
      setSelectedProject(parsedProject);
    } catch (err) {
      console.error("解析 selectedProject 失敗：", err);
    }

    if (!projectId) {
      setIsLoadingParts(false);
      return;
    }
   

    const fetchPageData = async () => {
      setIsLoadingParts(true);
      setPartsError("");
      try {
        const token = localStorage.getItem("token") || "";
        const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

        // 用projectId 查出這個平台專案綁定的 AIMaker 版本
        const versionsRes = await fetch(
          `${testServerUrl}/aimaker/platform-projects/${projectId}/versions`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token, 
            },
          }
        );

        if (versionsRes.status === 401) {
          router.push("/login");
          return;
        }
        if (!versionsRes.ok) throw new Error("無法取得專案綁定的版本資訊");

        const versionsData = await versionsRes.json();
        const projectData: ProjectInfo | undefined = Array.isArray(versionsData) ? versionsData[0] : versionsData; // 一個 projectId 只會對應到一個專案，所以只會有一筆，取第一筆即可
        if (!projectData || !projectData.aimakerVersionId) {
          throw new Error("此專案尚未綁定任何 AIMaker 版本");
        }
        const versionId = projectData.aimakerVersionId;
        setProjectInfo(projectData);


        //需要改進
        // 🛠️ 一起抓這個 AIMaker 專案底下所有版本，計算目前綁定的版本排第幾個（由小到大排序，index 從 1 開始）
        if (parsedProject?.aimakerProjectId) {
          try {
            const aiVersionsRes = await fetch(
              `${testServerUrl}/aimaker/projects/${parsedProject.aimakerProjectId}/versions`,
              {
                method: "GET",
                headers: {
                  "Content-Type": "application/json",
                  "x-aimaker-session": token,
                },
              }
            );
            if (aiVersionsRes.ok) {
              const aiVersionsData = await aiVersionsRes.json();
              const aiVersions: AIMakerVersion[] = Array.isArray(aiVersionsData) ? aiVersionsData : [];
              const sortedAiVersions = [...aiVersions].sort((a, b) => a.id - b.id);
              const index = sortedAiVersions.findIndex((v) => v.id === versionId);
              setVersionLabel(index >= 0 ? index + 1 : null);
            }
          } catch (err) {
            console.error("無法載入版本清單：", err);
          }
        }

        // 如果原本就存過 stepData，載入並顯示在右側的流程圖中
        if (projectData.stepData && projectData.stepData.steps) {
          setSteps(projectData.stepData.steps);
          savedStepsRef.current = JSON.stringify(projectData.stepData.steps);
        }

        // 如果原本就存過 classData，直接沿用舊資料，不用再向後端拿
        if (projectData.classData) {
          setPartsList(projectData.classData.classes);
          return;
        }

        // 沒有存過 classData：跟後端要這個綁定版本的類別
        const reportRes = await fetch(
          `${testServerUrl}/aimaker/versions/${versionId}/reports/all-class-ap`,
          {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              "x-aimaker-session": token,
            },
          }
        );

        if (reportRes.status === 401) {
          router.push("/login");
          return;
        }
        if (!reportRes.ok) throw new Error("無法取得類別清單報告");

        const reportData = await reportRes.json();
        const metrics = reportData.metrics || {}; // 後端結構為 { metrics: { "pen": {...}, "all": {...} } }
        const classNames = Object.keys(metrics).filter((key) => key !== "all"); //濾掉固定的總體統計欄位 "all"，剩下的 Key 就是使用者在 AIMaker 標註的物件類別（如 "pen"）
        const newParts: Partinfo[] = classNames.map((name, index) => ({ // 將抓到的類別字串陣列，轉換成 Part[] 格式；只有類別名稱是真實資料，其餘欄位用不到就給預設值
          id: index + 1, 
          name,
        }));

        //將classData存入後端
        setPartsList(newParts);
        try {
          await fetch(
            `${testServerUrl}/aimaker/platform-projects/versions/${projectData.id}/class`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                "x-aimaker-session": token,
              },
              body: JSON.stringify({ data: { classes: newParts } }),
            }
          );
        } catch (updateErr) {
          console.error("更新 classData 失敗：", updateErr);
        }
      } catch (err) {
        console.error(err);
        setPartsError("無法載入 AIMaker 類別清單，請確認專案設定後重試。");
      } finally {
        setIsLoadingParts(false);
      }
    };
    fetchPageData();
  }, [projectId, router]);

  return {
    partsList,
    isLoadingParts,
    partsError,
    projectInfo,
    steps,
    setSteps,
    selectedProject,
    versionLabel,
    savedStepsRef,
  };
}