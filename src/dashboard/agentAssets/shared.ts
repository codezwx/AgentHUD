/**
 * 「Agent 与 Skill」页共用常量、配置表与纯工具函数。
 *
 * 供 AgentAssetsPage、ToolTabs 与 BatchDialog 共享，避免重复实现。
 */
import { useEffect } from "react";
import type { CSSProperties } from "react";
import type { BrandIconName } from "../../BrandIcon";
import type { MessageKey, TFn } from "../../i18n";
import { cancelAssetPreview, listRemoteAgentAssets, previewAssetBatch, previewExportDestinations, previewInstallTarget, previewRemoteAsset } from "../../api";
import type {
  AssetErrorInfo,
  AssetManifest,
  DiskExportResult,
  InstallResult,
  InstallPreview,
  ExportPlan,
  PlannedFile,
  SensitiveFieldHint,
  UploadBaseline,
  AssetKind,
  AssetScope,
  CapabilityEntry,
  DiscoveredAsset,
  RemoteAsset,
  RemoteAssetQuery,
} from "../../api";

// ===== 工具、类型与作用域配置表 =====

/** 工具展示顺序、品牌全名、页签短名与 BrandIcon 映射（品牌名不翻译，与全站口径一致）。 */
export const TOOL_ORDER: readonly {
  id: string;
  name: string;
  tabName: string;
  brand?: BrandIconName;
}[] = [
  { id: "zcode", name: "ZCode", tabName: "ZCode", brand: "zai" },
  { id: "codex", name: "Codex", tabName: "Codex", brand: "codex" },
  { id: "claude", name: "Claude Code", tabName: "Claude Code", brand: "claude" },
  { id: "kimi", name: "Kimi Code", tabName: "Kimi Code", brand: "kimi" },
  // 全站 BrandIcon 的 OpenCode 官方 mark 键名为 "opencodego"（见 ModelSpeedPanel / logs/model）
  { id: "opencode", name: "OpenCode", tabName: "OpenCode", brand: "opencodego" },
  {
    id: "dsh",
    name: "DeepSeek Harness",
    tabName: "DeepSeek",
    brand: "dsh",
  },
  { id: "minimax", name: "MiniMax Code", tabName: "MiniMax", brand: "minimax" },
];

/** 资源类型配置表（所有类型遍历与标签均读此表）。 */
export const KIND_DEFS: readonly { id: AssetKind; labelKey: MessageKey }[] = [
  { id: "agent", labelKey: "dashboard.agentAssets.select.kindAgent" },
  { id: "skill", labelKey: "dashboard.agentAssets.select.kindSkill" },
  { id: "prompt", labelKey: "dashboard.agentAssets.select.kindPrompt" },
];

export const SCOPE_ORDER: readonly AssetScope[] = ["user", "project"];

/** 项目根候选下拉的 id（<datalist>） */
export const PROJECT_DATALIST_ID = "agenthud-agent-assets-projects";

// ===== 通用样式常量 =====

export const dimText: CSSProperties = { color: "var(--db-text-dim)" };

/** 表单控件统一外观（复用 --db-* 变量，亮暗自动翻转）。 */
export const selectClass =
  "h-[30px] rounded-[9px] border border-[var(--db-control-border)] bg-[var(--db-control-bg)] px-2 text-[12px] text-[var(--db-text)] outline-none transition-colors hover:bg-[var(--db-control-bg-hover)] focus:border-[var(--db-cal-accent-border)] focus:bg-[var(--db-card-bg)]";

export const inputClass =
  "h-[30px] rounded-[9px] border border-[var(--db-control-border)] bg-[var(--db-control-bg)] px-2 text-[12px] text-[var(--db-text)] outline-none transition-colors hover:bg-[var(--db-control-bg-hover)] focus:border-[var(--db-cal-accent-border)] focus:bg-[var(--db-card-bg)]";

// ===== 格式化与标签 =====

/** 字节数展示（契约容量一律按二进制单位 KiB/MiB/GiB）。 */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = n;
  let idx = -1;
  do {
    value /= 1024;
    idx += 1;
  } while (value >= 1024 && idx < units.length - 1);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

/** 本地时区绝对时间（YYYY-MM-DD HH:mm:ss），资源版本/更新时间展示用。 */
export function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
    d.getHours()
  )}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 哈希缩写（完整值放 title）。 */
export function shortHash(hash: string): string {
  if (!hash) return "—";
  return hash.length > 16 ? `${hash.slice(0, 16)}…` : hash;
}

export function toolDisplayName(toolId: string): string {
  return TOOL_ORDER.find((item) => item.id === toolId)?.name ?? toolId;
}

export function kindLabel(t: TFn, kind: AssetKind): string {
  const def = KIND_DEFS.find((item) => item.id === kind);
  return def ? t(def.labelKey) : kind;
}

export function scopeLabel(t: TFn, scope: AssetScope): string {
  return scope === "user"
    ? t("dashboard.agentAssets.select.scopeUser")
    : t("dashboard.agentAssets.select.scopeProject");
}

/** 远端返回的 kind/scope 是字符串透传（未知值原样显示，不报错）。 */
export function remoteKindLabel(t: TFn, kind: string): string {
  const def = KIND_DEFS.find((item) => item.id === kind);
  return def ? t(def.labelKey) : kind;
}

export function remoteScopeLabel(t: TFn, scope: string): string {
  if (scope === "user") return t("dashboard.agentAssets.select.scopeUser");
  if (scope === "project") {
    return t("dashboard.agentAssets.select.scopeProject");
  }
  return scope;
}

// ===== 能力矩阵纯判断 =====

/** 是否整款工具均为占位条目。 */
export function isToolPending(
  capabilities: CapabilityEntry[] | null,
  toolId: string
): boolean {
  if (!capabilities) return false;
  const caps = capabilities.filter((c) => c.tool === toolId);
  return caps.length > 0 && caps.every((c) => c.status !== "verified");
}

/** 远端行对应的能力条目（同时按 native_format 过滤，避免同工具多格式误判）。 */
export function capsForRemote(
  capabilities: CapabilityEntry[] | null,
  asset: RemoteAsset
): CapabilityEntry[] {
  return (
    capabilities?.filter(
      (c) =>
        c.tool === asset.tool &&
        c.kind === asset.kind &&
        c.native_format === asset.native_format
    ) ?? []
  );
}

/** 远端资源是否可原生导出。 */
export function isRemoteExportable(
  capabilities: CapabilityEntry[] | null,
  asset: RemoteAsset
): boolean {
  if (!capabilities) return true; // 能力未加载：先允许，命令失败会报错
  const caps = capsForRemote(capabilities, asset);
  if (caps.length === 0) return true; // 未知 tool/kind/format 容忍（契约 §2.3）
  return caps.some((c) => c.status === "verified" && c.native_exportable);
}

/** 内联/旧 YAML 只能下载后手动合并/加载，前端直接置灰（不等后端拒绝）。 */
export function installBlockedByFormat(asset: RemoteAsset): boolean {
  return (
    asset.native_format === "jsonc-inline" ||
    asset.native_format === "yaml-legacy"
  );
}

/** 远端资源支持自动安装的作用域列表。 */
export function installableScopes(
  capabilities: CapabilityEntry[] | null,
  asset: RemoteAsset
): AssetScope[] {
  if (!capabilities || installBlockedByFormat(asset)) return [];
  return capsForRemote(capabilities, asset)
    .filter((c) => c.status === "verified" && c.installable)
    .map((c) => c.scope);
}

/** 安装预览只分流明确可导出、没有自动安装目标的资源，保留预览时版本和指纹。 */
export function partitionInstallAssets(capabilities: CapabilityEntry[] | null, assets: RemoteAsset[]) {
  const install: RemoteAsset[] = [];
  const manual: RemoteAsset[] = [];
  for (const asset of assets) {
    if (installableScopes(capabilities, asset).length) {
      install.push(asset);
    } else if (capsForRemote(capabilities, asset).some(c => c.status === "verified" && c.native_exportable)) {
      manual.push(asset);
    }
  }
  return { install, manual };
}

export function installTargetProbe(
  manifest: AssetManifest | undefined,
  scope: AssetScope,
  projectRoot: string,
  probe = previewInstallTarget,
) {
  const root = scope === "project" ? projectRoot.trim() : null;
  if (!manifest || (root != null && !isAbsolutePath(root))) return null;
  return () => probe(manifest, scope, root);
}

type InstallCheck = {
  asset: RemoteAsset;
  preview?: InstallPreview;
  error?: AssetErrorInfo;
};

// 同时检查显示路径和已有目标的规范路径。父目录整体替换也会影响后代文件。
function conflictingInstallTargets(checks: InstallCheck[]) {
  const paths = new Map<string, Set<number>>();
  checks.forEach(({ preview }, index) => {
    if (!preview) return;
    for (const path of [preview.path, preview.identity]) {
      if (!path) continue;
      const key = path.replace(/\\/g, "/").replace(/^\/\/\?\//, "").normalize().toLowerCase();
      const owners = paths.get(key) ?? new Set<number>();
      owners.add(index);
      paths.set(key, owners);
    }
  });
  // 同名、父子和规范路径别名可能串联，每个连通组只允许选择一项。
  const parents = checks.map((_, index) => index);
  function root(index: number) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  for (const [path, owners] of paths) {
    const first = owners.values().next().value!;
    for (const index of owners) parents[root(index)] = root(first);
    for (let end = path.indexOf("/"); end >= 0; end = path.indexOf("/", end + 1)) {
      const parent = paths.get(path.slice(0, end));
      if (parent) parents[root(first)] = root(parent.values().next().value!);
    }
  }
  const groups = new Map<number, number[]>();
  checks.forEach((_, index) => {
    const id = root(index);
    const group = groups.get(id) ?? [];
    group.push(index);
    groups.set(id, group);
  });
  const conflicts = new Map<number, number>();
  let groupId = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    groupId++;
    for (const index of group) conflicts.set(index, groupId);
  }
  return conflicts;
}

export type InstallSnapshot = {
  assets: RemoteAsset[];
  scope: AssetScope;
  root: string;
  checks: InstallCheck[];
};

export async function checkInstallTargets(
  assets: RemoteAsset[], scope: AssetScope, root: string,
  cancelled: () => boolean, progress: (done: number) => void,
  cache: Map<RemoteAsset, AssetManifest>,
  fetchPreview = previewRemoteAsset, probe = previewInstallTarget,
  previous?: InstallSnapshot,
) {
  const checks = previous?.assets === assets && previous.scope === scope && previous.root === root
    ? previous.checks.slice() : [];
  const pending = assets.flatMap((asset, index) =>
    checks[index]?.asset === asset && checks[index].preview ? [] : [index]);
  await runAssetPreviews(pending.length, async position => {
    const index = pending[position];
    const asset = assets[index];
    try {
      let manifest = cache.get(asset);
      if (!manifest) {
        const response = await fetchPreview(asset.asset_id, asset.latest_version);
        if (cancelled()) return;
        if (response.manifest_sha256 !== asset.latest_manifest_sha256 ||
            response.bundle_sha256 !== asset.latest_bundle_sha256) {
          throw { code: "REVISION_CHANGED", message: "Asset revision changed" };
        }
        manifest = response.manifest;
        // 仅在本弹窗内复用清单，不缓存旧服务端返回的文件内容或磁盘检查结果。
        if (cache.size < 256 && manifest.files.length <= 100) cache.set(asset, manifest);
      }
      const run = installTargetProbe(manifest, scope, root, probe);
      if (!run) throw new Error("Invalid installation target");
      checks[index] = { asset, preview: await run() };
    } catch (error) {
      checks[index] = { asset, error: toAssetError(error) };
    }
  }, cancelled, progress);
  if (cancelled()) return;
  const conflicts = conflictingInstallTargets(checks);
  const counts = { ready: 0, existing: 0, conflict: 0, invalid: 0 };
  const rows = checks.map(({ asset, preview, error }, index) => {
    const category: keyof typeof counts = !preview ? "invalid" : conflicts.has(index)
      ? "conflict" : preview.exists ? "existing" : "ready";
    counts[category]++;
    return {
      asset, preview, error, category, group: conflicts.get(index),
      get search() {
        return [asset.display_name, asset.native_id, asset.tool, toolDisplayName(asset.tool),
          asset.asset_id, asset.origin_scope, asset.updated_by_device, asset.latest_bundle_sha256,
          asset.latest_manifest_sha256, "v" + asset.latest_version, pathSearchText(preview?.path ?? ""),
          error?.message].join(" ");
      },
    };
  });
  return { rows, counts, byAsset: new Map(rows.map(row => [row.asset, row])),
    snapshot: { assets, scope, root, checks } };
}

export function resolveInstallChoices(
  checks: NonNullable<Awaited<ReturnType<typeof checkInstallTargets>>>,
  choices: ReadonlyMap<number, RemoteAsset>,
  excluded: ReadonlySet<RemoteAsset> = new Set(),
) {
  const allowed = new Set<RemoteAsset>();
  let existing = 0;
  let chosen = 0;
  for (const row of checks.rows) {
    if (!row.preview || excluded.has(row.asset)) continue;
    if (row.group != null) {
      if (choices.get(row.group) !== row.asset) continue;
      chosen++;
    }
    allowed.add(row.asset);
    if (row.preview.exists) existing++;
  }
  return { allowed, existing, chosen, excluded };
}

/** 按执行顺序核对所有项，包括当前作用域不支持的资源。筛选只改变展示。 */
export function buildInstallReview(
  assets: RemoteAsset[],
  checks: NonNullable<Awaited<ReturnType<typeof checkInstallTargets>>>,
  selection: ReturnType<typeof resolveInstallChoices>,
  overwrite: boolean,
) {
  const counts = { create: 0, replace: 0, skip: 0, invalid: 0 };
  const groups = new Set<number>();
  const resolved = new Set<number>();
  for (const row of checks.rows) {
    if (row.group == null || selection.excluded.has(row.asset)) continue;
    groups.add(row.group);
    if (selection.allowed.has(row.asset)) resolved.add(row.group);
  }
  const pending = [...groups].filter(id => !resolved.has(id));
  const executionIndices: number[] = [];
  const rows = assets.map((asset, index) => {
    const source = checks.byAsset.get(asset);
    const excluded = selection.excluded.has(asset);
    if (!excluded) executionIndices.push(index);
    const group = source?.group;
    const selected = selection.allowed.has(asset);
    const action: keyof typeof counts = excluded || !source ? "skip" : !source.preview ? "invalid"
      : !selected ? "skip" : !source.preview.exists ? "create" : overwrite ? "replace" : "skip";
    counts[action]++;
    const category = new Set<string>([action, source?.category ?? "scope"]);
    if (excluded) category.add("excluded");
    if (action === "create" || action === "replace") category.add("write");
    if (group != null) {
      if (!excluded && !resolved.has(group)) category.add("pending");
      if (selected) category.add("selected");
      if (source?.preview?.exists) category.add("existing");
    }
    return {
      asset, group, selected, action, source, excluded, category: [...category],
      get search() {
        return source?.search ?? [asset.tool, asset.native_id, asset.display_name, asset.asset_id].join(" ");
      },
    };
  });
  return { rows, counts, pending, groupCount: groups.size, executionIndices,
    excludedCount: rows.length - executionIndices.length,
    byAsset: new Map(rows.map(row => [row.asset, row])) };
}

type ReviewRow = ReturnType<typeof buildInstallReview>["rows"][number];
type InstallSelection = {
  excluded: Set<RemoteAsset>;
  choices: Map<number, RemoteAsset>;
};
type InstallEdits = InstallSelection & { previous?: InstallSelection };
export type InstallEdit =
  | { type: "choose"; group: number; asset: RemoteAsset }
  | { type: "exclude" | "restore"; rows: ReviewRow[] }
  | { type: "undo" }
  | { type: "recheck" };

export function initialInstallEdits(): InstallEdits {
  return { excluded: new Set(), choices: new Map() };
}

export function installEditTargets(rows: ReviewRow[]) {
  const exclude: ReviewRow[] = [];
  const restore: ReviewRow[] = [];
  for (const row of rows) {
    if (row.excluded) restore.push(row);
    else if (row.source) exclude.push(row);
  }
  return { exclude, restore };
}

// 一个批量动作保存一份快照，不保留覆盖授权。重查可能改变冲突组编号。
export function applyInstallEdit(state: InstallEdits, edit: InstallEdit): InstallEdits {
  const { excluded, choices } = state;
  if (edit.type === "recheck") return { excluded, choices: new Map() };
  if (edit.type === "undo") return state.previous ?? state;
  const previous = { excluded, choices };
  const nextChoices = new Map(choices);
  if (edit.type === "choose") {
    if (excluded.has(edit.asset)) return state;
    if (choices.get(edit.group) === edit.asset) nextChoices.delete(edit.group);
    else nextChoices.set(edit.group, edit.asset);
    return { previous, excluded, choices: nextChoices };
  }

  const next = new Set(excluded);
  for (const { asset, source, group } of edit.rows) {
    if (edit.type === "restore") {
      next.delete(asset);
    } else if (source) {
      next.add(asset);
      if (group != null && choices.get(group) === asset) nextChoices.delete(group);
    }
  }
  if (next.size === excluded.size) return state;
  return { previous, excluded: next, choices: nextChoices };
}

export function nextPendingGroup(pending: number[], current: number | null) {
  return pending.find(id => id > (current ?? 0)) ?? pending[0] ?? null;
}

export async function checkSingleDestination(
  asset: Pick<RemoteAsset, "tool" | "kind" | "native_id">,
  dir: string,
  probe = previewExportDestinations,
) {
  const { tool, kind, native_id } = asset;
  const [reply] = await probe([{ tool, kind, native_id, dest_dir: dir.trim() }]);
  if (!reply) throw new Error("Missing destination preview");
  if ("Err" in reply) throw reply.Err;
  return reply.Ok;
}

export function downloadDestinations(assets: RemoteAsset[], root: string, overrides: Map<string, string>) {
  return assets.map(asset => ({
    asset, dir: overrides.get(asset.asset_id) ?? root.trim(), custom: overrides.has(asset.asset_id),
  }));
}

export async function checkDownloadDestinations(
  targets: ReturnType<typeof downloadDestinations>,
  cancelled: () => boolean,
  probe = previewExportDestinations,
) {
  const results: Awaited<ReturnType<typeof probe>> = [];
  const keys = new Map<string, number>();
  for (let i = 0; i < targets.length; i += 256) {
    if (cancelled()) return;
    const chunk = targets.slice(i, i + 256);
    const replies = await probe(chunk.map(({ asset, dir }) => ({
      tool: asset.tool, kind: asset.kind, native_id: asset.native_id, dest_dir: dir,
    })));
    if (cancelled()) return;
    if (replies.length !== chunk.length) throw new Error("Incomplete destination preview");
    for (const reply of replies) {
      if ("Ok" in reply) {
        const key = reply.Ok.identity.normalize().toLowerCase();
        keys.set(key, (keys.get(key) ?? 0) + 1);
      }
      results.push(reply);
    }
  }
  const counts = { conflict: 0, existing: 0, ready: 0, invalid: 0 };
  const rows = targets.map((target, i) => {
    const reply = results[i];
    const info = "Ok" in reply ? reply.Ok : null;
    const error = "Err" in reply ? reply.Err : null;
    const category: keyof typeof counts = !info ? "invalid"
      : (keys.get(info.identity.normalize().toLowerCase()) ?? 0) > 1 ? "conflict"
      : info.exists ? "existing" : "ready";
    counts[category]++;
    const path = info?.path ?? target.dir;
    const { asset } = target;
    return {
      ...target, category, path, error, preview: info, exists: !!info?.exists,
      get search() {
        return [asset.tool, asset.display_name, asset.native_id, pathSearchText(path), error?.message].join(" ");
      },
    };
  });
  return { targets, rows, counts };
}

/** 该工具未在本机实测（verified_versions 全空）：安装弹层展示知情提示。 */
export function toolUnverified(
  capabilities: CapabilityEntry[] | null,
  asset: RemoteAsset
): boolean {
  const caps = capsForRemote(capabilities, asset);
  return caps.length > 0 && caps.every((c) => c.verified_versions.length === 0);
}

// ===== 错误处理、幂等键与匹配查询 =====

/**
 * Tauri 错误归一：契约命令的 Err 是 `{code,message,details?}` 对象；
 * 命令未注册 / ACL 拒绝等宿主错误是字符串。两类都折成统一形状，
 * 前端只按 code 分支（字符串错误归 UNKNOWN，保留原文供展示）。
 */
export function toAssetError(e: unknown): AssetErrorInfo {
  if (e && typeof e === "object" && "code" in e) {
    const obj = e as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    return {
      code: typeof obj.code === "string" ? obj.code : "INTERNAL",
      message: typeof obj.message === "string" ? obj.message : "",
      details:
        obj.details && typeof obj.details === "object"
          ? (obj.details as Record<string, unknown>)
          : undefined,
    };
  }
  return {
    code: "UNKNOWN",
    message: typeof e === "string" ? e : String(e),
  };
}

/** 错误提示正文：在通用错误码上追加本地化引导，后端 message 原样保留。 */
export function errorText(t: TFn, err: AssetErrorInfo): string {
  const base = err.message;
  switch (err.code) {
    case "REVISION_CHANGED":
      return t("dashboard.agentAssets.targets.revisionChanged");
    case "UPLOAD_TARGET_CHANGED":
      return t("dashboard.agentAssets.batch.targetChanged");
    case "INSTALL_TARGET_CHANGED":
      return t("dashboard.agentAssets.targets.installChanged");
    case "DESTINATION_CHANGED":
      return t("dashboard.agentAssets.targets.changed");
    case "ASSET_PAGE_CHANGED":
      return t("dashboard.agentAssets.error.pageChanged");
    case "UNAUTHORIZED":
      return `${t("dashboard.agentAssets.error.unauthorized")} ${base}`;
    case "OLD_SERVER_UNSUPPORTED":
      return `${t("dashboard.agentAssets.error.oldServer")} ${base}`;
    case "NETWORK_ERROR":
      return `${t("dashboard.agentAssets.error.network")} ${base}`;
    case "ADAPTER_NOT_FOUND":
      return `${t("dashboard.agentAssets.error.adapter")} ${base}`;
    default:
      return base || t("dashboard.agentAssets.server.unknown");
  }
}

/** 命令未提供（C/D 未合并 / ACL 拒绝）时给出人读引导，其余错误保持原样。 */
export function actionErrorText(t: TFn, err: AssetErrorInfo): string {
  const lower = err.message.toLowerCase();
  if (
    err.code === "NOT_IMPLEMENTED" ||
    (err.code === "UNKNOWN" &&
      (lower.includes("not found") ||
        lower.includes("not allowed") ||
        lower.includes("not registered")))
  ) {
    return t("dashboard.agentAssets.transfer.commandUnavailable", {
      error: err.message,
    });
  }
  return errorText(t, err);
}

/** 从 details 读数值（409 的 current_version 等）。 */
export function numberDetail(err: AssetErrorInfo, key: string): number | null {
  const raw = err.details?.[key];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** UUIDv4：创建资源的幂等键（断网重试必须复用；仅在重新预览/另存为新资源时换新）。 */
export function newRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* 极老 WebView 无 randomUUID：走下方手工生成 */
  }
  const bytes = new Uint8Array(16);
  try {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      throw new Error("no crypto");
    }
  } catch {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // RFC 4122 version 4 variant
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20)}`;
}

/** 资源唯一键（发现列表 / inspect 展开态共用）。 */
export function assetKey(asset: DiscoveredAsset): string {
  return `${asset.tool}\u0000${asset.kind}\u0000${asset.scope}\u0000${asset.native_id}`;
}

// 只在搜索时建立索引，重新扫描后旧资源可随列表释放。
const searchText = new WeakMap<DiscoveredAsset, string>();

export function filterLocalAssets(items: DiscoveredAsset[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return items;
  return items.filter(item => {
    let text = searchText.get(item);
    if (text === undefined) {
      text = [item.display_name, item.native_id, item.description].join("\n").toLowerCase();
      searchText.set(item, text);
    }
    return terms.every(term => text.includes(term));
  });
}

export interface UploadPrepItem {
  asset: DiscoveredAsset;
  /** 契约 §8.6 幂等键：阶段 1 生成，整个弹层内首次上传与失败重试一律复用。 */
  requestId: string;
  plan: ExportPlan | null;
  baseline: UploadBaseline | null;
  planError: AssetErrorInfo | null;
  /** 阶段 1 预查的同名远端资源数（null 表示查询失败，复查后仅可新建）。 */
  matchCount: number | null;
  match: Pick<RemoteAsset, "asset_id" | "latest_version"> | null;
  matchError: AssetErrorInfo | null;
}

export type BatchUploadTarget =
  | { mode: "create"; request_id: string }
  | { mode: "update"; asset_id: string; expected_version: number };

/** 执行时复查，只允许预览确认过的目标与版本。多重匹配始终跳过。 */
export function checkedUploadTarget(prep: UploadPrepItem, matches: RemoteAsset[]): BatchUploadTarget | null {
  if (matches.length > 1 || (prep.matchCount ?? 0) > 1) return null;
  const match = matches[0];
  if ((prep.matchCount ?? 0) !== matches.length ||
    (match && (match.asset_id !== prep.match?.asset_id || match.latest_version !== prep.match?.latest_version))
  ) {
    throw { code: "UPLOAD_TARGET_CHANGED", message: "Upload target changed" };
  }
  return match
    ? { mode: "update", asset_id: match.asset_id, expected_version: match.latest_version }
    : { mode: "create", request_id: prep.requestId };
}

export function summarizePreviews(items: UploadPrepItem[]) {
  const ready: UploadPrepItem[] = [];
  const issues: { item: UploadPrepItem; category: "local" | "remote" }[] = [];
  const counts = { create: 0, update: 0, multi: 0, unknown: 0 };
  for (const item of items) {
    if (item.planError || !item.plan || !item.baseline) {
      issues.push({ item, category: "local" });
      continue;
    }
    ready.push(item);
    if (item.matchCount == null) {
      counts.unknown++;
      issues.push({ item, category: "remote" });
    } else if (item.matchCount === 0) counts.create++;
    else if (item.matchCount === 1) counts.update++;
    else counts.multi++;
  }
  return { ready, issues, counts };
}

export function singleSensitiveDetails(fields: SensitiveFieldHint[]) {
  const files = new Set<string>();
  const rows = fields.map((hint, index) => {
    files.add(hint.file);
    return {
      hint, index, category: "",
      get search() { return [hint.file, hint.field, hint.reason].join(" "); },
    };
  });
  return { rows, files: files.size };
}

export function needsSensitiveConfirmation(plan: ExportPlan, confirmed: boolean) {
  return plan.sensitive_fields.length > 0 && !confirmed;
}

/** 按提示分页，同一路径在不同资源中分别计数。统计始终覆盖整个可上传队列。 */
export function summarizeSensitiveFields(items: UploadPrepItem[], t: TFn) {
  const tools = new Map<string, number>();
  let assets = 0;
  let files = 0;
  const rows = items.flatMap(({ asset, requestId, plan }) => {
    const fields = plan?.sensitive_fields;
    if (!fields?.length) return [];
    assets++;
    files += new Set(fields.map(hint => hint.file)).size;
    tools.set(asset.tool, (tools.get(asset.tool) ?? 0) + fields.length);
    const context = [toolDisplayName(asset.tool), kindLabel(t, asset.kind), scopeLabel(t, asset.scope)].join(" / ");
    return fields.map((hint, index) => ({
      asset, requestId, hint, index, context, count: fields.length, category: asset.tool,
      get search() {
        return [asset.display_name, asset.native_id, asset.tool, context,
          hint.file, hint.field, hint.reason].join(" ");
      },
    }));
  });
  const labels = Object.fromEntries(Array.from(tools, ([tool, count]) =>
    [tool, toolDisplayName(tool) + " (" + count + ")"]
  ));
  return { rows, labels, assets, files };
}

// 明细行在本轮内不可变。仅在首次文本查询时建立小写索引，行释放后缓存随之释放。
const detailText = new WeakMap<object, string>();

export function batchDetailPage<T>(rows: T[], requested: number) {
  const size = 50;
  const total = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(total, Math.max(1, requested));
  return { page, total, items: rows.slice((page - 1) * size, page * size) };
}

type BatchOutcome = { status: "failed" | "skipped" | "success"; retryable: boolean };

/** 重试替换原结果时扣回原计数，取消时未重试的失败记录保持不变。 */
export function createBatchProgress<T extends BatchOutcome>(initial: (T | null)[]) {
  const results = initial.slice();
  const counts = { success: 0, skipped: 0, failed: 0, retryableFailed: 0 };
  function count(item: T | null, delta: number) {
    if (!item) return;
    counts[item.status] += delta;
    if (item.status === "failed" && item.retryable) counts.retryableFailed += delta;
  }
  for (const item of results) count(item, 1);
  return {
    results,
    snapshot: () => ({ ...counts }),
    record(index: number, item: T) {
      count(results[index], -1);
      results[index] = item;
      count(item, 1);
    },
  };
}

export function orderedBatchResults<T extends BatchOutcome>(results: (T | null)[]) {
  type Row = { item: T; idx: number; category: BatchOutcome["status"] };
  const groups: Record<BatchOutcome["status"], Row[]> = { failed: [], skipped: [], success: [] };
  results.forEach((item, idx) => {
    if (item) groups[item.status].push({ item, idx, category: item.status });
  });
  return groups.failed.concat(groups.skipped, groups.success);
}

function pathSearchText(value: string) {
  const path = value.replace(/\\/g, "/");
  return path + " " + path.replace(/\//g, "\\");
}

export type TransferResult = DiskExportResult | InstallResult;
export type TransferSource = { resource: string; result: TransferResult; tool: string };

export function transferWarnings(result: TransferResult) {
  return result.warnings.filter(warning => warning !== result.tool_instructions);
}

/** 只收集实际写入成功的资源。同一工具内合并相同说明，保留每个资源的对应关系。 */
export function groupToolInstructions(sources: TransferSource[]) {
  const groups = new Map<string, Map<string, string[]>>();
  for (const { tool, resource, result } of sources) {
    const steps = result.tool_instructions;
    const paths = "written" in result ? result.written : result.installed_paths;
    if (!steps?.trim() || !paths.length) continue;
    const byText = groups.get(tool) ?? new Map<string, string[]>();
    groups.set(tool, byText);
    const names = byText.get(steps) ?? [];
    names.push(resource);
    byText.set(steps, names);
  }
  return Array.from(groups, ([tool, byText]) => ({
    tool,
    instructions: Array.from(byText, ([steps, names]) => ({
      steps,
      rows: names.map((name, index) => ({ index, search: name, category: tool })),
    })),
  }));
}

export function transferPathRows(sources: TransferSource[]) {
  const counts = { written: 0, skipped: 0, backup: 0 };
  const rows: {
    index: number; category: keyof typeof counts; resource: string;
    path: string; reason: string; search: string;
  }[] = [];
  for (const { resource, result } of sources) {
    function add(category: keyof typeof counts, path: string, reason = "") {
      counts[category]++;
      rows.push({
        index: rows.length, category, resource, path, reason,
        get search() { return [resource, pathSearchText(path), reason].join(" "); },
      });
    }
    // 只显示后端实际返回的路径，不从目标目录或资源名称推算。
    if (result.backup_dir) add("backup", result.backup_dir);
    for (const { path, reason } of result.skipped) add("skipped", path, reason);
    for (const path of "written" in result ? result.written : result.installed_paths) {
      add("written", path);
    }
  }
  return { rows, counts };
}

export interface AssetNoticeSource {
  warnings: string[];
  external_references?: string[];
  resource?: string;
}

/** 仅合并同一资源、同一类别中的完全相同文本，保留原始路径、顺序和次数。 */
export function summarizeAssetNotices(sources: AssetNoticeSource[]) {
  const counts = { external: 0, warning: 0 };
  let total = 0;
  const rows: { index: number; category: keyof typeof counts; resource?: string; text: string; count: number; search: string }[] = [];
  for (const source of sources) {
    function collect(category: keyof typeof counts, messages: string[]) {
      if (!messages.length) return;
      const frequencies = new Map<string, number>();
      for (const message of messages) {
        frequencies.set(message, (frequencies.get(message) ?? 0) + 1);
      }
      total += messages.length;
      counts[category] += frequencies.size;
      for (const [text, count] of frequencies) {
        rows.push({
          index: rows.length, category, resource: source.resource, text, count,
          get search() { return [source.resource, pathSearchText(text)].join(" "); },
        });
      }
    }
    collect("external", source.external_references ?? []);
    collect("warning", source.warnings);
  }
  return { counts, rows, total };
}

export type DetailRow = { category: string | string[]; search: string };

export function assetFileRows<T extends PlannedFile>(files: T[], entryPath: string) {
  const counts = { entry: 0, text: 0, binary: 0, executable: 0 };
  const rows = files.map(file => {
    const category: (keyof typeof counts)[] = [file.binary ? "binary" : "text"];
    const entry = file.path === entryPath;
    if (entry) category.push("entry");
    if (file.executable) category.push("executable");
    for (const key of category) counts[key]++;
    return {
      file, entry, category,
      get search() {
        // 同时支持粘贴 Windows 路径和清单中的相对路径。
        return pathSearchText(file.path);
      },
    };
  });
  return { counts, rows };
}

export function filterBatchDetails<T extends DetailRow>(
  rows: T[], category: string, query: string,
) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length && !category) return rows;
  return rows.filter(row => {
    if (category && (typeof row.category === "string"
      ? row.category !== category
      : !row.category.includes(category))) return false;
    if (!terms.length) return true;
    let text = detailText.get(row);
    if (text === undefined) {
      text = row.search.toLowerCase();
      detailText.set(row, text);
    }
    return terms.every(term => text.includes(term));
  });
}

export function needsPreviewRetry(item: UploadPrepItem) {
  return !item.baseline || !item.plan || item.planError != null || item.matchCount == null;
}

/** 只对同一弹窗的固定列表复用基线。远端查询失败时不重新读取本地文件。 */
export async function prepareUploadPreviews(
  assets: DiscoveredAsset[],
  projectRoot: string | null,
  previous: UploadPrepItem[],
  signal: AbortSignal,
  progress: (value: { current: number; total: number }) => void,
  preview = previewAssetBatch,
  matcher = createRemoteMatcher,
  cancel = cancelAssetPreview,
) {
  if (signal.aborted) return;
  const prepared = previous.slice();
  const pending = assets.flatMap((asset, i) =>
    previous[i]?.asset === asset && !needsPreviewRetry(previous[i]) ? [] : [i]
  );
  const list = pending.map(i => assets[i]);
  const groups = groupAssetPreviews(list);
  const cancelled = () => signal.aborted;
  const findMatches = matcher(list, cancelled);
  const previewId = newRequestId();
  const stop = () => { void cancel(previewId).catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    progress({ current: 0, total: pending.length });
    await runAssetPreviews(groups.length, async group => {
      const indices = groups[group].map(i => pending[i]);
      const local = indices.filter(i => {
        const old = previous[i];
        return old?.asset !== assets[i] || !old.plan || !old.baseline || old.planError != null;
      });
      if (local.length) {
        const first = assets[local[0]];
        const root = first.scope === "project" ? projectRoot : null;
        const results = await preview(previewId, first, local.map(i => assets[i].native_id), root)
          .catch(e => local.map(() => ({ Err: toAssetError(e) })));
        if (cancelled()) return;
        local.forEach((i, offset) => {
          const asset = assets[i];
          const requestId = previous[i]?.asset === asset ? previous[i].requestId : newRequestId();
          const result = results[offset];
          prepared[i] = result && "Ok" in result
            ? { asset, requestId, ...result.Ok, planError: null, matchCount: null, match: null, matchError: null }
            : { asset, requestId, plan: null, baseline: null, matchCount: null, match: null, matchError: null,
                planError: result?.Err ?? toAssetError(new Error("Missing preview result")) };
        });
      }
      for (const i of indices) {
        if (cancelled()) return;
        if (prepared[i].planError) continue;
        try {
          const matches = await findMatches(assets[i]);
          const match = matches.length === 1 ? matches[0] : null;
          prepared[i] = {
            ...prepared[i], matchCount: matches.length, matchError: null,
            match: match && { asset_id: match.asset_id, latest_version: match.latest_version },
          };
        } catch (error) {
          prepared[i] = { ...prepared[i], matchCount: null, match: null, matchError: toAssetError(error) };
        }
      }
      return indices.length;
    }, cancelled, current => progress({ current, total: pending.length }));
    if (!cancelled()) return prepared;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** 一次对话框只有一个项目根。分组保留原下标，大小与 Rust 命令上限一致。 */
export function groupAssetPreviews(items: DiscoveredAsset[]) {
  const groups: number[][] = [];
  const tails = new Map<string, number[]>();
  items.forEach(({ tool, kind, scope }, index) => {
    const key = JSON.stringify([tool, kind, scope]);
    let group = tails.get(key);
    if (!group || group.length === 32) {
      group = [];
      tails.set(key, group);
      groups.push(group);
    }
    group.push(index);
  });
  return groups;
}

/** 仅用于只读预检，限制同时驻留的打包结果。执行阶段仍按确认顺序串行写入。 */
export async function runAssetPreviews(
  count: number,
  prepare: (index: number) => Promise<number | void>,
  cancelled: () => boolean,
  progress: (completed: number) => void,
) {
  let cursor = 0;
  let completed = 0;
  async function worker() {
    while (!cancelled() && cursor < count) {
      const size = await prepare(cursor++);
      if (!cancelled()) {
        completed += size ?? 1;
        progress(completed);
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

/** 批量操作只能使用完整列表。分页期间数据漂移时拒绝用残缺结果决定新建或覆盖。 */
export async function collectRemoteAssets(
  query: RemoteAssetQuery,
  cancelled: () => boolean = () => false,
  progress?: (current: number, total: number) => void,
): Promise<RemoteAsset[]> {
  const items = new Map<string, RemoteAsset>();
  let total: number | undefined;
  const invalid = () => ({ code: "ASSET_PAGE_CHANGED", message: "Remote asset list changed" });
  for (let page = 1; page <= 500; page++) {
    if (cancelled()) throw invalid();
    const result = await listRemoteAgentAssets({ ...query, page, pageSize: 100 });
    if (cancelled() || result.page !== page || (total != null && result.total !== total)) throw invalid();
    total = result.total;
    for (const item of result.items) {
      if (items.has(item.asset_id)) throw invalid();
      items.set(item.asset_id, item);
    }
    if (items.size > total) throw invalid();
    progress?.(items.size, total);
    if (items.size === total) return [...items.values()];
    if (!result.items.length || result.items.length < result.page_size) throw invalid();
  }
  throw invalid();
}

/** 同一轮按工具、类型、作用域分组。限制编码后查询长度，避免长中文 ID 撑爆 URL。 */
export function createRemoteMatcher(assets: DiscoveredAsset[], cancelled?: () => boolean) {
  type Group = { ids: string[]; length: number; pending?: Promise<Map<string, RemoteAsset[]>> };
  const tails = new Map<string, Group>();
  const byAsset = new Map<string, Group>();
  for (const asset of assets) {
    const key = assetKey(asset);
    if (byAsset.has(key)) continue;
    const scope = JSON.stringify([asset.tool, asset.kind, asset.scope]);
    const length = encodeURIComponent(asset.native_id).length + 11;
    let group = tails.get(scope);
    if (!group || group.ids.length >= 100 || group.length + length > 5000) {
      group = { ids: [], length: 0 };
      tails.set(scope, group);
    }
    group.ids.push(asset.native_id);
    group.length += length;
    byAsset.set(key, group);
  }
  return async (asset: DiscoveredAsset) => {
    const key = assetKey(asset);
    const group = byAsset.get(key);
    if (!group) throw new Error("Missing asset group");
    group.pending ??= collectRemoteAssets({
      tool: asset.tool, kind: asset.kind, scope: asset.scope, nativeIds: group.ids,
    }, cancelled).then(items => {
      const index = new Map<string, RemoteAsset[]>();
      for (const item of items) {
        // 旧版可能忽略 native_id，仍在本地按完整身份精确匹配。
        if (item.tool !== asset.tool || item.kind !== asset.kind || item.origin_scope !== asset.scope) continue;
        const list = index.get(item.native_id) ?? [];
        list.push(item);
        index.set(item.native_id, list);
      }
      return index;
    });
    return (await group.pending).get(asset.native_id) ?? [];
  };
}

export function findRemoteMatches(asset: DiscoveredAsset) {
  return createRemoteMatcher([asset])(asset);
}

/** 路径是否为绝对路径（Windows 盘符 X:\ 或 X:/、UNC \\server\share 或 Unix /）。 */
export function isAbsolutePath(raw: string): boolean {
  const p = raw.trim();
  if (!p) return false;
  return /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\[^\\]/.test(p) || p.startsWith("/");
}

/** Escape 关闭弹层（与 AccountsPage 的 ConfirmDialog 同款）。 */
export function useEscape(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, onClose]);
}
