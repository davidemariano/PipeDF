export interface ProcessedFile {
  id: string;
  filename: string;
  original_path: string;
  output_path: string;
  tool_used: string;
  metadata_info: any;
  created_at: string;
}

export type ParamType = 'select' | 'number' | 'text' | 'password' | 'pages';

export interface ParamDef {
  key: string;
  label: string;
  type: ParamType;
  default?: any;
  options?: { value: string; label: string }[];
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  help?: string;
}

export type InteractiveMode = 'editor' | 'thumbnails' | 'crop' | 'bulk-redact';

export interface ToolDef {
  id: string;
  name: string;
  desc: string;
  icon: string;        // bootstrap-icon class, e.g. 'bi-files'
  color: string;       // hex background for the icon tile
  category: string;
  badge?: string;      // e.g. 'Novità'
  endpoint: string;    // /api/process/<endpoint>
  accept: string;      // input accept attribute
  multiple?: boolean;  // accept multiple files
  minFiles?: number;
  twoFiles?: boolean;  // compare: two separate uploads
  ranges?: boolean;    // split: repeatable start/end page-range editor
  interactive?: InteractiveMode;  // routes to the visual workspace
  params?: ParamDef[];
  resultNote?: string; // shown on the result card
}

export interface BulkRedactReport {
  checked: number;
  flagged: { page: number; issues: { type: string; detail: string }[] }[];
}
