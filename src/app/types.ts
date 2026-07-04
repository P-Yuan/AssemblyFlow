// src/app/assembly/types.ts
export interface Part {
  id: string;
  name: string;
  detectedTime: string;
  totalAvailable: number;
}

export interface SelectedPartItem {
  partId: string;
  partName: string;
  quantity: number;
}

export interface AssemblyStep {
  stepNumber: number;
  parts: SelectedPartItem[];
  description: string;
  outputPartName?: string;
  outputQuantity?: number;
}