/**
 * 桌面速度悬浮窗（Speed HUD）数据契约。与 Rust `speed_hud.rs` 的 camelCase
 * 序列化一一对应；浏览器预览模式使用 `preview.ts` 生成同构假数据（不发生产用）。
 */

export const HUD_MODES = ["dashboard","character","crew","office","race","monitor","city"] as const;
export type SpeedHudMode = typeof HUD_MODES[number];
export type WorkKind = "read"|"edit"|"search"|"delegate"|"shell"|"tool"|"active"|"output"|"idle"|"recent";

/** 落盘 `~/.agenthud/speed_hud.json` 的配置（get/set_speed_hud_config）。 */
export interface SpeedHudConfig {
  enabled: boolean;
  hideFullscreen: boolean;
  liveSync?: boolean;
  liveTasks?: boolean;
  liveTaskDetails?: boolean;
  liveTaskAlerts?: "zh" | "en" | null;
  speedScope?: "local" | "all" | "selected";
  speedDevices?: string[];
  mode: SpeedHudMode;
  wallpaper?: boolean;
  /** null = 自动跟随最快模型；否则为固定展示的 vendor key 或角色包 id。 */
  pin: string | null;
  /** 额外角色包目录（父目录或包目录），只读。 */
  extraDirs: string[];
  /** 可选本地自选角色图片绝对路径（静态展示）。 */
  customImage: string | null;
  /** 鼠标穿透（原生 set_ignore_cursor_events）；开启后请在设置页关闭。 */
  clickThrough: boolean;
  bubbleMinimal?: boolean;
  bubbleFiles?: boolean;
  /** 用户缩放：1.0 = 660×600 设计稿；默认 0.7（约 462×420），小屏自动再等比缩小。 */
  zoom: number;
  /** 窗口逻辑坐标（Moved 事件节流持久化）；null = 默认右下角。 */
  pos: [number, number] | null;
}

export interface CharacterName {
  "zh-Hans"?: string | null;
  "zh-Hant"?: string | null;
  en?: string | null;
  ja?: string | null;
}

/** 只读扫描到的本地 Agent Speed 角色包（list_speed_characters）。 */
export interface SpeedCharacterPack {
  motion?: { tempo?: number; sway?: number; bounce?: number; energy?: number; seated?: boolean } | null;
  id: string;
  dir: string;
  origin: "agenthud" | "extra" | string;
  name: CharacterName;
  vendors: string[];
  accent: string;
  artist: Record<string, unknown> | string | null;
  license: string | null;
  packVersion: number;
  /** 可用的速度档姿势 key（idle 必有；其余按档位顺序）。 */
  poses: string[];
  /** 情绪姿势 key。 */
  states: string[];
  previewPath: string | null;
}

/** 实时聚合里的单个模型（source + provider + model 分组；并发流相加）。 */
export interface SpeedHudModel {
  modelId: string;
  provider: string;
  source: string;
  /** 近 3 秒窗口内的输出速度 tok/s。 */
  tps: number;
  measuredTps: number;
  estimatedTps: number;
  /** 含估算/近似成分 → UI 显示 ≈。 */
  estimated: boolean;
  streams: number;
  sessions: number;
  lastEndMs: number;
  ttftMs: number | null;
  ttftSamples?: number;
  generation: boolean;
}

export interface SpeedHudPerformance {
  ttftAvgMs: number | null;
  ttftMinMs: number | null;
  ttftSamples: number;
  activeRequests: number;
  activeSessions: number;
  peakModelTps: number | null;
}

export interface TodayTotals {
  tokens: number;
  cost: number;
  currency: string;
  updatedAt: number;
}

export interface QuotaWindow {
  key: string;
  labelZh: string;
  labelEn: string;
  usedPct: number;
  resetAt: number | null;
}

export interface QuotaBalance {
  amount: number;
  currency: string;
  granted?: number;
  toppedUp?: number;
  spent?: number;
}

export interface QuotaAgent {
  id: string;
  source: string;
  account?: string;
  plan?: string;
  status?: string;
  quotas: QuotaWindow[];
  balance?: QuotaBalance;
}

export interface QuotaUsage {
  ts: number;
  agents: QuotaAgent[];
}

export interface OfficeTask {
  project:string;
  source:string;
  seconds:number;
  status:"active"|"idle"|"done"|"waiting"|"error"|"interrupted";
}
export interface SpeedDevice {
  taskRows?: OfficeTask[];
  sessions?: number;
  streams?: number;
  lastSeen?: number;
  taskCounts?: { waiting: number; errors: number; done: number; interrupted: number };
  models?: Pick<SpeedHudModel,"source"|"modelId"|"tps"|"streams"|"estimated">[];
  id: string;
  name: string;
  tps: number;
  local: boolean;
  estimated: boolean;
  included: boolean;
}

export interface Delegation {
  source: string;
  model: string;
  target?: string | null;
  at: number;
}
export type CheckResult = "passed" | "failed" | "recovered";
export type BubbleCue = {
  source: string;
  model: string;
  at: number;
} & ({ kind: "read" | "edit"; file: string; result?: never } |
     { kind: "test" | "build"; result: CheckResult; file?: never });

export interface SpeedHudSnapshot {
  cues?: BubbleCue[];
  delegations?: Delegation[];
  actions?: {source:string;model:string;kind:WorkKind;at:number}[];
  network?: {status:string;devices:SpeedDevice[]} | null;
  ts: number;
  windowMs: number;
  totalTps: number;
  outputUsdPerSec: number | null;
  estimated: boolean;
  activeStreams: number;
  activeSessions: number;
  models: SpeedHudModel[];
  performance: SpeedHudPerformance;
  today: TodayTotals | null;
  quota: QuotaUsage | null;
}

/** 角色数据来源适配器：Tauri 走真实命令，浏览器预览走只读夹具服务。 */
export interface CharacterSourceAdapter {
  listPacks(): Promise<SpeedCharacterPack[]>;
  loadRig(packId: string, pose: string): Promise<unknown>;
  loadAtlas(packId: string, pose: string): Promise<ArrayBuffer>;
  loadLocalImage?(path: string): Promise<string>;
}

/** 速度档（与上游 poses 的五个 band key 对齐）。 */
export type PoseBand = "idle" | "cruise" | "boost" | "overdrive" | "redline";
