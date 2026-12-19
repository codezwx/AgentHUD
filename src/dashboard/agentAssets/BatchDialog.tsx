/**
 * 「Agent 与 Skill」页批量操作弹层（全部上传 / 全部下载 / 全部安装统一三阶段）：
 * 阶段 1（准备 & 确认）：
 *   - upload：逐项生成计划和指纹基线并预查同名远端资源；
 *     预检失败项不进入执行队列并在确认页单独列出；含敏感字段必须勾选确认
 *   - download：跨分页拉取当前远端筛选下的全部可导出资源，选目标目录（须绝对路径）
 *   - install：跨分页拉取全部可安装资源，选目标作用域 / 项目根（须绝对路径）/ 是否覆盖
 * 阶段 2（串行执行）：
 *   - 逐项串行，进度条 + 第 i / n 项，可取消（当前项做完后停止；重试时取消保留已有失败记录），
 *     单项失败不中断；upload 重新 pack 并校验与阶段 1 基线逐字节指纹一致才上传，且复用 requestId
 * 阶段 3（结果汇总）：
 *   - 成功 / 跳过 / 失败计数 + 按「失败 → 跳过 → 成功」排序的逐项明细（含 backup_dir 与 warnings）
 *     + 仅重试失败项（排除预检失败与内容已修改项）
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { AlertBanner } from "../../layout";
import {
  exportAssetSource,
  installRemoteAsset,
  localAssetSource,
  uploadLocalAsset,
} from "../../api";
import type {
  AssetErrorInfo,
  AssetManifest,
  AssetKind,
  AssetScope,
  CapabilityEntry,
  DiscoveredAsset,
  RemoteAsset,
} from "../../api";
import { AssetNotices, DetailList, Modal, ToolInstructions, TransferPaths } from "./Modal";
import {
  actionErrorText,
  dimText,
  errorText,
  collectRemoteAssets,
  createRemoteMatcher,
  prepareUploadPreviews,
  summarizePreviews,
  summarizeSensitiveFields,
  createBatchProgress,
  orderedBatchResults,
  type UploadPrepItem,
  type BatchUploadTarget,
  checkedUploadTarget,
  type TransferResult,
  transferWarnings,
  inputClass,
  installableScopes,
  installBlockedByFormat,
  isAbsolutePath,
  isRemoteExportable,
  partitionInstallAssets,
  checkDownloadDestinations,
  checkInstallTargets,
  resolveInstallChoices,
  buildInstallReview,
  applyInstallEdit,
  initialInstallEdits,
  installEditTargets,
  type InstallEdit,
  nextPendingGroup,
  type InstallSnapshot,
  remoteScopeLabel,
  shortHash,
  downloadDestinations,
  kindLabel,
  numberDetail,
  PROJECT_DATALIST_ID,
  SCOPE_ORDER,
  scopeLabel,
  toAssetError,
  toolDisplayName,
  toolUnverified,
} from "./shared";

export type BatchMode = "upload" | "download" | "install";

export interface BatchRemoteFilter {
  tool?: string;
  kind?: AssetKind;
  scope?: AssetScope;
  q?: string;
}

export interface BatchLocalScopeContext {
  tool: string;
  kind: AssetKind;
  scope: AssetScope;
  query: string;
}

type BatchPhase = "preparing" | "confirm" | "running" | "result";
type ItemStatus = "success" | "skipped" | "failed";

interface BatchItemResult {
  key: string;
  tool: string;
  displayName: string;
  nativeId: string;
  status: ItemStatus;
  detail: string;
  warnings: string[];
  transfer?: TransferResult;
  /** 是否允许在结果页走「仅重试失败项」（阶段 1 预检失败与内容被篡改项不可直接重试）。 */
  retryable: boolean;
}

/** 超过此数量在确认阶段显示大批量提示 */
const LARGE_BATCH_THRESHOLD = 500;

function revisionFingerprint(asset: RemoteAsset) {
  return {
    manifest_sha256: asset.latest_manifest_sha256,
    bundle_sha256: asset.latest_bundle_sha256,
  };
}

function InstallReview({ review, onEdit, canUndo }: {
  review: ReturnType<typeof buildInstallReview>;
  onEdit: (edit: InstallEdit) => void;
  canUndo: boolean;
}) {
  const { t } = useI18n();
  const [focus, setFocus] = useState<number | null>(null);
  const { counts, groupCount, pending } = review;
  const rows = useMemo(() => focus == null ? review.rows : review.rows.filter(r => r.group === focus),
    [review, focus]);
  const actions = {
    create: t("dashboard.agentAssets.review.create"),
    replace: t("dashboard.agentAssets.review.replace"),
    skip: t("dashboard.agentAssets.review.skip"),
    invalid: t("dashboard.agentAssets.targets.invalid"),
  };
  return (
    <>
      {(groupCount > 0 || focus != null) && (
        <>
          <p className="text-amber-600" aria-live="polite">
            {t("dashboard.agentAssets.targets.chooseHint", {
              chosen: groupCount - pending.length, pending: pending.length,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="db-btn db-btn--sm" disabled={!pending.length}
              onClick={() => setFocus(nextPendingGroup(pending, focus))}>
              {t("dashboard.agentAssets.review.nextPending")}
            </button>
            {focus != null && (
              <>
                <strong>{t("dashboard.agentAssets.targets.group", { n: focus })}</strong>
                <button type="button" className="db-linkbtn" onClick={() => setFocus(null)}>
                  {t("dashboard.agentAssets.review.all")}
                </button>
              </>
            )}
          </div>
        </>
      )}
      <p className="font-semibold" aria-live="polite">
        {t("dashboard.agentAssets.review.summary", counts)}
      </p>
      {(review.excludedCount > 0 || canUndo) && (
        <div className="flex flex-wrap items-center gap-2">
          {review.excludedCount > 0 && (
            <>
              <span>{t("dashboard.agentAssets.review.excludedCount", { n: review.excludedCount })}</span>
              <button type="button" className="db-linkbtn"
                onClick={() => onEdit({ type: "restore", rows: review.rows })}>
                {t("dashboard.agentAssets.review.restoreAll")}
              </button>
            </>
          )}
          {canUndo && (
            <button type="button" className="db-btn db-btn--sm" onClick={() => onEdit({ type: "undo" })}>
              {t("dashboard.agentAssets.review.undo")}
            </button>
          )}
        </div>
      )}
      <DetailList key={focus ?? "all"} rows={rows} searchHint={t("dashboard.agentAssets.targets.search")}
        filteredActions={(matches, filtered) => {
          if (!filtered && focus == null) return null;
          const { exclude, restore } = installEditTargets(matches);
          if (!exclude.length && !restore.length) return null;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <span style={dimText}>{t("dashboard.agentAssets.review.allPages")}</span>
              {exclude.length > 0 && (
                <button type="button" className="db-btn db-btn--sm"
                  onClick={() => onEdit({ type: "exclude", rows: exclude })}>
                  {t("dashboard.agentAssets.review.excludeMatches", { n: exclude.length })}
                </button>
              )}
              {restore.length > 0 && (
                <button type="button" className="db-btn db-btn--sm"
                  onClick={() => onEdit({ type: "restore", rows: restore })}>
                  {t("dashboard.agentAssets.review.restoreMatches", { n: restore.length })}
                </button>
              )}
            </div>
          );
        }}
        labels={{
          ...(focus == null && review.rows.some(row => row.group != null) ? {
            pending: t("dashboard.agentAssets.review.pending"),
            selected: t("dashboard.agentAssets.review.selected"),
            conflict: t("dashboard.agentAssets.targets.conflict"),
          } : {}),
          excluded: t("dashboard.agentAssets.review.excluded"),
          write: t("dashboard.agentAssets.review.write"),
          ...actions,
          existing: t("dashboard.agentAssets.targets.existing"),
          scope: t("dashboard.agentAssets.review.scope"),
        }}>
        {row => {
          const { asset, group, source, selected, action, excluded } = row;
          return (
            <div key={asset.asset_id} className="break-all border-b p-2 last:border-b-0">
              <strong>{toolDisplayName(asset.tool)} · {asset.display_name} · {asset.native_id}</strong>
              <span className={action === "create" ? "ml-2" : "ml-2 text-amber-600"}>
                {excluded ? t("dashboard.agentAssets.review.excluded") : actions[action]}
              </span>
              {(source || excluded) && (
                <button type="button" className="db-linkbtn ml-2" onClick={() => onEdit({ type: excluded ? "restore" : "exclude", rows: [row] })}>
                  {excluded ? t("dashboard.agentAssets.review.restore") : t("dashboard.agentAssets.review.exclude")}
                </button>
              )}
              {!source && <span> · {t("dashboard.agentAssets.review.scope")}</span>}
              {source?.preview?.exists && <span> · {t("dashboard.agentAssets.targets.existing")}</span>}
              {group != null && (
                <div className="my-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {focus == null && (
                      <button type="button" className="db-linkbtn" onClick={() => setFocus(group)}>
                        {t("dashboard.agentAssets.review.focus", { n: group })}
                      </button>
                    )}
                    <button type="button" className="db-btn db-btn--sm" disabled={excluded} aria-pressed={selected}
                      onClick={() => onEdit({ type: "choose", group, asset })}>
                      {selected ? t("dashboard.agentAssets.targets.chosen") : t("dashboard.agentAssets.targets.choose")}
                    </button>
                  </div>
                  <p style={dimText}>
                    {remoteScopeLabel(t, asset.origin_scope)} · v{asset.latest_version} · {asset.updated_by_device}
                  </p>
                  <p className="num db-mono" title={asset.latest_bundle_sha256}>
                    ID {asset.asset_id} · SHA-256 {shortHash(asset.latest_bundle_sha256)}
                  </p>
                </div>
              )}
              {source?.preview && (
                <p className="num db-mono">
                  {t(source.preview.directory ? "dashboard.agentAssets.targets.installDir"
                    : "dashboard.agentAssets.targets.installFile")} · {source.preview.path}
                </p>
              )}
              {source?.preview?.shared && <p className="text-amber-600">{t("dashboard.agentAssets.targets.shared")}</p>}
              {source?.error && <p className="text-rose-600">{errorText(t, source.error)}</p>}
            </div>
          );
        }}
      </DetailList>
    </>
  );
}

function SensitiveDetails({ summary }: { summary: ReturnType<typeof summarizeSensitiveFields> }) {
  const { t } = useI18n();
  const [focusId, setFocusId] = useState<string | null>(null);
  const rows = useMemo(() => focusId == null ? summary.rows :
    summary.rows.filter(row => row.requestId === focusId), [summary, focusId]);
  return (
    <div className="flex flex-col gap-2">
      <p className="font-semibold">
        {t("dashboard.agentAssets.batch.sensitiveWarningTitle", {
          assets: summary.assets, files: summary.files, hints: summary.rows.length,
        })}
      </p>
      {focusId != null && (
        <button className="db-linkbtn self-start" type="button" onClick={() => setFocusId(null)}>
          {t("dashboard.agentAssets.batch.showAllSensitive")}
        </button>
      )}
      <DetailList
        key={focusId ?? "all"}
        rows={rows}
        labels={focusId == null && Object.keys(summary.labels).length > 1 ? summary.labels : undefined}
        allLabel={t("dashboard.agentAssets.remote.allTools")}
        searchHint={t("dashboard.agentAssets.batch.searchSensitive")}
      >
        {({ asset, context, requestId, hint, index, count }) => (
          <div key={requestId + "-" + index} className="break-words border-b px-3 py-2 last:border-b-0">
            <div className="flex flex-wrap items-center gap-x-2">
              <strong>{asset.display_name}</strong>
              <span style={dimText}>{asset.native_id} · {context}</span>
              {focusId == null && summary.assets > 1 && (
                <button type="button" className="db-linkbtn" onClick={() => setFocusId(requestId)}>
                  {t("dashboard.agentAssets.batch.focusSensitive", { n: count })}
                </button>
              )}
            </div>
            <p className="break-all"><span className="num db-mono">{hint.file} · {hint.field}</span> · {hint.reason}</p>
          </div>
        )}
      </DetailList>
    </div>
  );
}

export function BatchDialog({
  mode,
  localAssets,
  localProjectRoot,
  localScopeContext,
  remoteFilter,
  capabilities,
  defaultDestDir,
  defaultProjectRoot,
  dirHint,
  pickDirectory,
  onDestDirUsed,
  onUploadCompleted,
  onClose,
}: {
  mode: BatchMode;
  localAssets: DiscoveredAsset[];
  localProjectRoot: string | null;
  localScopeContext: BatchLocalScopeContext;
  remoteFilter: BatchRemoteFilter;
  capabilities: CapabilityEntry[] | null;
  defaultDestDir: string;
  defaultProjectRoot: string;
  dirHint: string | null;
  pickDirectory: (onPicked: (dir: string) => void) => Promise<void>;
  onDestDirUsed: (dir: string) => void;
  onUploadCompleted: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();

  // 冻结弹层打开时的输入快照：阶段 1、派生统计与阶段 2 全链路统一读此快照，
  // 避免父组件刷新远端列表 / capabilities / dirHint 导致弹层状态漂移或被重置。
  const initSnapshotRef = useRef({
    mode,
    localAssets,
    localProjectRoot,
    localScopeContext,
    remoteFilter,
    capabilities,
  });
  const [manualDownload, setManualDownload] = useState(false);
  const snap = useMemo(() => manualDownload
    ? { ...initSnapshotRef.current, mode: "download" as const }
    : initSnapshotRef.current, [manualDownload]);

  const [phase, setPhase] = useState<BatchPhase>("preparing");
  const retrySnapshot = useRef<UploadPrepItem[]>([]);
  const attemptedTargets = useRef(new Map<string, BatchUploadTarget>());
  const [prepareNonce, setPrepareNonce] = useState(0);
  const [prepareError, setPrepareError] = useState<AssetErrorInfo | null>(null);
  const [prepareProgress, setPrepareProgress] = useState<{
    current: number;
    total: number;
  }>({ current: 0, total: snap.localAssets.length });

  // 阶段 1 准备好的候选数据
  const [uploadItems, setUploadItems] = useState<UploadPrepItem[]>([]);
  const [primaryItems, setPrimaryItems] = useState<RemoteAsset[]>([]);
  const [manualAssets, setManualAssets] = useState<RemoteAsset[]>([]);
  const remoteItems = manualDownload ? manualAssets : primaryItems;
  const [excludedCount, setExcludedCount] = useState(0);

  // 阶段 1 确认表单状态
  const [sensitiveConfirmed, setSensitiveConfirmed] = useState(false);
  const [destDir, setDestDir] = useState(defaultDestDir);
  const [targetScope, setTargetScope] = useState<AssetScope>("user");
  const [installProjectRoot, setInstallProjectRoot] =
    useState(defaultProjectRoot);
  const [overwrite, setOverwrite] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [overrides, setOverrides] = useState(new Map<string, string>());
  const [checkNonce, setCheckNonce] = useState(0);
  const targets = useMemo(() => snap.mode === "download" && remoteItems.length && isAbsolutePath(destDir)
    ? downloadDestinations(remoteItems, destDir, overrides) : null,
    [snap.mode, remoteItems, destDir, overrides]);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof checkDownloadDestinations>>>();
  const [probeError, setProbeError] = useState<AssetErrorInfo | null>(null);
  const destinations = preview?.targets === targets ? preview : undefined;
  const collision = !!destinations?.counts.conflict;
  useEffect(() => {
    setProbeError(null);
    if (!targets) return;
    let stale = false;
    const timer = setTimeout(() => {
      checkDownloadDestinations(targets, () => stale).then(result => {
        if (!stale) setPreview(result);
      }).catch(error => {
        if (!stale) setProbeError(toAssetError(error));
      });
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [targets, checkNonce]);

  function setDownloadRoot(dir: string) {
    setDestDir(dir);
    setOverrides(new Map());
    setOverwrite(false);
    setFormError(null);
  }

  function changeDestination(id: string, dir?: string) {
    setOverrides(previous => {
      const next = new Map(previous);
      if (dir) next.set(id, dir);
      else next.delete(id);
      return next;
    });
    setOverwrite(false);
    setFormError(null);
  }

  // 阶段 2 运行态与阶段 3 结果
  const [runProgress, setRunProgress] = useState<{
    current: number;
    total: number;
    name: string;
  }>({ current: 0, total: 0, name: "" });
  const [cancelling, setCancelling] = useState(false);
  const [stats, setStats] = useState(() => createBatchProgress([]).snapshot());
  const [results, setResults] = useState<(BatchItemResult | null)[]>([]);
  const cancelRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRef.current = true;
    };
  }, []);

  // ===== 阶段 1 准备逻辑（挂载及失败重试时执行） =====
  useEffect(() => {
    const currentSnap = initSnapshotRef.current;
    let aborted = false;
    setPhase("preparing");
    setPrepareError(null);
    setFormError(null);
    setSensitiveConfirmed(false);

    if (currentSnap.mode === "upload") {
      const controller = new AbortController();
      prepareUploadPreviews(
        currentSnap.localAssets, currentSnap.localProjectRoot, retrySnapshot.current,
        controller.signal, setPrepareProgress,
      ).then(items => {
        if (!items || controller.signal.aborted) return;
        setUploadItems(items);
        setPhase("confirm");
      }).catch(error => {
        if (controller.signal.aborted) return;
        setPrepareError(toAssetError(error));
        setPhase("confirm");
      });
      return () => controller.abort();
    }

    // download / install：循环分页拉取当前筛选条件下的全部远端资源
    setPrepareProgress({ current: 0, total: 0 });
    (async () => {
      try {
        const collected = await collectRemoteAssets(
          { ...currentSnap.remoteFilter, q: currentSnap.remoteFilter.q?.trim() || undefined },
          () => aborted,
          (current, total) => setPrepareProgress({ current, total })
        );
        if (aborted) return;
        if (currentSnap.mode === "download") {
          const downloads = collected.filter(asset => isRemoteExportable(currentSnap.capabilities, asset));
          setPrimaryItems(downloads);
          setExcludedCount(collected.length - downloads.length);
        } else {
          const { install: filtered, manual } = partitionInstallAssets(currentSnap.capabilities, collected);
          setPrimaryItems(filtered);
          setExcludedCount(collected.length - filtered.length);
          setManualAssets(manual);
          const scopes = SCOPE_ORDER.filter((s) =>
            filtered.some((a) =>
              installableScopes(currentSnap.capabilities, a).includes(s)
            )
          );
          setTargetScope(
            scopes.includes("user") ? "user" : scopes[0] ?? "user"
          );
        }
        setPhase("confirm");
      } catch (e) {
        if (aborted) return;
        setPrepareError(toAssetError(e));
        setPhase("confirm");
      }
    })();

    return () => {
      aborted = true;
    };
  }, [prepareNonce]);

  // ===== 阶段 1 派生汇总信息（统一基于快照 snap） =====
  const { ready: readyUploadItems, issues, counts: uploadMatchSummary } = useMemo(
    () => summarizePreviews(uploadItems), [uploadItems]
  );
  const retryCount = issues.length;
  const issueRows = useMemo(() => issues.map(({ item, category }) => {
    const { asset } = item;
    const error = category === "local" ? item.planError : item.matchError;
    const reason = error ? errorText(t, error) : t("dashboard.agentAssets.server.unknown");
    const context = [toolDisplayName(asset.tool), kindLabel(t, asset.kind), scopeLabel(t, asset.scope)].join(" / ");
    return {
      item, category, reason, context,
      search: [asset.display_name, asset.native_id, asset.tool, context, error?.code, reason].join(" "),
    };
  }), [issues, t]);

  const uploadTotalFiles = useMemo(
    () =>
      readyUploadItems.reduce(
        (sum, item) => sum + (item.plan ? item.plan.files.length : 0),
        0
      ),
    [readyUploadItems]
  );

  const notices = useMemo(() => readyUploadItems.flatMap(({ asset, plan }) => {
    if (!plan || (!plan.warnings.length && !plan.external_references.length)) return [];
    const resource = [toolDisplayName(asset.tool), kindLabel(t, asset.kind), scopeLabel(t, asset.scope),
      asset.display_name, asset.native_id].join(" / ");
    return [{ resource, warnings: plan.warnings, external_references: plan.external_references }];
  }), [readyUploadItems, t]);

  const sensitive = useMemo(
    () => summarizeSensitiveFields(readyUploadItems, t), [readyUploadItems, t]
  );
  const hasSensitive = sensitive.assets > 0;

  const [edits, dispatchEdit] = useReducer(applyInstallEdit, undefined, initialInstallEdits);
  const excludedAssets = edits.excluded;
  const queuedItems = useMemo(() => snap.mode === "install" && excludedAssets.size
    ? remoteItems.filter(asset => !excludedAssets.has(asset)) : remoteItems,
    [snap.mode, remoteItems, excludedAssets]);
  const involvedToolsText = useMemo(() => {
    const tools =
      snap.mode === "upload"
        ? readyUploadItems.map((i) => i.asset.tool)
        : queuedItems.map((i) => i.tool);
    const unique = Array.from(new Set(tools)).map(toolDisplayName);
    return unique.length > 0
      ? unique.join(t("dashboard.agentAssets.batch.listSeparator"))
      : "—";
  }, [readyUploadItems, queuedItems, snap.mode, t]);

  const scopeSummaryText = useMemo(() => {
    if (snap.mode === "upload") {
      const ctx = snap.localScopeContext;
      const base = `${toolDisplayName(ctx.tool)} / ${kindLabel(t, ctx.kind)} / ${scopeLabel(t, ctx.scope)}`;
      return ctx.query
        ? `${base} · ${t("dashboard.agentAssets.batch.scopeLocalFiltered", {
            q: ctx.query,
          })}`
        : base;
    }
    const rf = snap.remoteFilter;
    const parts = [
      rf.tool
        ? toolDisplayName(rf.tool)
        : t("dashboard.agentAssets.remote.allTools"),
      rf.kind
        ? kindLabel(t, rf.kind)
        : t("dashboard.agentAssets.remote.allKinds"),
      rf.scope
        ? scopeLabel(t, rf.scope)
        : t("dashboard.agentAssets.remote.allScopes"),
    ];
    const queryPart = rf.q?.trim()
      ? ` · ${t("dashboard.agentAssets.batch.scopeKeyword", { q: rf.q.trim() })}`
      : "";
    return `${parts.join(" / ")}${queryPart} · ${t(
      "dashboard.agentAssets.batch.scopeRemoteAllPages"
    )}`;
  }, [snap.localScopeContext, snap.mode, snap.remoteFilter, t]);

  const availableInstallScopes = useMemo(() => {
    if (snap.mode !== "install") return [] as AssetScope[];
    return SCOPE_ORDER.filter((s) =>
      remoteItems.some((a) =>
        installableScopes(snap.capabilities, a).includes(s)
      )
    );
  }, [remoteItems, snap.capabilities, snap.mode]);

  const manifests = useRef(new Map<RemoteAsset, AssetManifest>());
  const [installRound, setInstallRound] = useState<{ previous?: InstallSnapshot }>({});
  const [checkedCount, setCheckedCount] = useState(0);
  const eligible = useMemo(() => snap.mode === "install" ? remoteItems.filter(a =>
    installableScopes(snap.capabilities, a).includes(targetScope)
  ) : [], [remoteItems, snap.capabilities, snap.mode, targetScope]);
  const scopeSkipCount = useMemo(() => queuedItems.length -
    eligible.filter(asset => !excludedAssets.has(asset)).length, [queuedItems, eligible, excludedAssets]);
  const installRequest = useMemo(() =>
    eligible.length && (targetScope === "user" || isAbsolutePath(installProjectRoot))
      ? { eligible, targetScope, installProjectRoot, installRound } : null,
    [eligible, targetScope, installProjectRoot, installRound]);
  const [installResult, setInstallResult] = useState<{
    request: typeof installRequest;
    checks: NonNullable<Awaited<ReturnType<typeof checkInstallTargets>>>;
  }>();
  const installChecks = installResult?.request === installRequest ? installResult?.checks : undefined;
  useEffect(() => {
    if (!installRequest) return;
    let stale = false;
    setCheckedCount(0);
    const timer = setTimeout(() => {
      const { eligible, targetScope, installProjectRoot } = installRequest;
      void checkInstallTargets(eligible, targetScope, installProjectRoot, () => stale,
        setCheckedCount, manifests.current, undefined, undefined, installRequest.installRound.previous).then(checks => {
        if (!stale && checks) {
          dispatchEdit({ type: "recheck" });
          setInstallResult({ request: installRequest, checks });
        }
      });
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [installRequest]);
  const installSelection = useMemo(() => installChecks
    ? resolveInstallChoices(installChecks, edits.choices, excludedAssets) : null,
    [installChecks, edits.choices, excludedAssets]);
  const installCount = installSelection?.allowed.size ?? 0;
  const installReview = useMemo(() => installChecks && installSelection
    ? buildInstallReview(remoteItems, installChecks, installSelection, overwrite) : null,
    [remoteItems, installChecks, installSelection, overwrite]);
  const checkTotal = installRound.previous
    ? installRound.previous.checks.filter(check => !check.preview).length : eligible.length;

  function editInstallReview(edit: InstallEdit) {
    setOverwrite(false);
    dispatchEdit(edit);
  }

  const hasUnverifiedInstallTool = useMemo(() => {
    if (snap.mode !== "install") return false;
    return queuedItems.some((a) => toolUnverified(snap.capabilities, a));
  }, [queuedItems, snap.capabilities, snap.mode]);

  const actionableCount =
    snap.mode === "upload" ? readyUploadItems.length : remoteItems.length;

  const queuedCount = snap.mode === "install" ? queuedItems.length : actionableCount;

  // ===== 阶段 2 串行执行引擎 =====
  const executeBatch = useCallback(
    async (indices: number[], baseResults: (BatchItemResult | null)[]) => {
      const currentSnap = snap;
      cancelRef.current = false;
      setCancelling(false);
      setPhase("running");
      const { results: nextResults, record, snapshot } = createBatchProgress(baseResults);
      setStats(snapshot());
      let lastPublish = performance.now();
      const publishProgress = () => {
        if (!mountedRef.current || performance.now() - lastPublish < 100) return;
        lastPublish = performance.now();
        setStats(snapshot());
      };
      const trimmedRoot =
        targetScope === "project" ? installProjectRoot.trim() : null;

      // 首次执行复查预览目标，已发出的请求重试时沿用原目标。
      const findRemoteMatches = createRemoteMatcher(
        currentSnap.mode === "upload" ? indices.map(i => uploadItems[i].asset) : [],
        () => cancelRef.current
      );
      let uploadHadRun = false;
      let lastWrittenDir: string | null = null;

      for (let pos = 0; pos < indices.length; pos += 1) {
        const idx = indices[pos];
        if (cancelRef.current) {
          for (let rem = pos; rem < indices.length; rem += 1) {
            const remIdx = indices[rem];
            // 重试过程中取消时，保留该项已有的失败结果，不覆盖为「已取消」
            if (nextResults[remIdx] != null) continue;
            if (currentSnap.mode === "upload") {
              const a = uploadItems[remIdx].asset;
              record(remIdx, {
                key: `${a.tool}:${a.kind}:${a.scope}:${a.native_id}`,
                tool: a.tool,
                displayName: a.display_name,
                nativeId: a.native_id,
                status: "skipped",
                detail: t("dashboard.agentAssets.batch.cancelledReason"),
                warnings: [],
                retryable: false,
              });
            } else {
              const a = remoteItems[remIdx];
              record(remIdx, {
                key: a.asset_id,
                tool: a.tool,
                displayName: a.display_name,
                nativeId: a.native_id,
                status: "skipped",
                detail: t("dashboard.agentAssets.batch.cancelledReason"),
                warnings: [],
                retryable: false,
              });
            }
          }
          publishProgress();
          break;
        }

        if (currentSnap.mode === "upload") {
          const prep = uploadItems[idx];
          const asset = prep.asset;
          const itemKey = `${asset.tool}:${asset.kind}:${asset.scope}:${asset.native_id}`;
          if (mountedRef.current) {
            setRunProgress({
              current: pos + 1,
              total: indices.length,
              name: asset.display_name,
            });
          }
          // 防御：预检无基线项绝不执行上传
          if (!prep.baseline || prep.planError) {
            record(idx, {
              key: itemKey,
              tool: asset.tool,
              displayName: asset.display_name,
              nativeId: asset.native_id,
              status: "failed",
              detail: prep.planError
                ? errorText(t, prep.planError)
                : t("dashboard.agentAssets.server.unknown"),
              warnings: [],
              retryable: false,
            });
            publishProgress();
            continue;
          }

          uploadHadRun = true;
          const root =
            asset.scope === "project" ? currentSnap.localProjectRoot : null;
          try {
            // 响应丢失时原请求可能已提交。重放同一幂等键或原目标版本，不能改为更新最新版本。
            const target = attemptedTargets.current.get(prep.requestId)
              ?? checkedUploadTarget(prep, await findRemoteMatches(asset));
            if (!target) {
              record(idx, {
                key: itemKey,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "skipped",
                detail: t(
                  "dashboard.agentAssets.batch.multipleMatchesSkipped"
                ),
                warnings: [],
                retryable: false,
              });
              publishProgress();
              continue;
            }

            attemptedTargets.current.set(prep.requestId, target);
            const res = await uploadLocalAsset(
              localAssetSource(asset, root),
              prep.baseline,
              target
            );

            const tags: string[] = [];
            if (res.replayed) {
              tags.push(t("dashboard.agentAssets.plan.replayed"));
            }
            if (res.deduplicated) {
              tags.push(t("dashboard.agentAssets.plan.deduplicated"));
            }
            const detail =
              tags.length > 0
                ? t("dashboard.agentAssets.batch.uploadedDetailWithTag", {
                    version: res.revision.version,
                    tags: tags.join(" / "),
                  })
                : t("dashboard.agentAssets.batch.uploadedDetail", {
                    version: res.revision.version,
                  });
            record(idx, {
              key: itemKey,
              tool: asset.tool,
              displayName: asset.display_name,
              nativeId: asset.native_id,
              status: "success",
              detail,
              warnings: [],
              retryable: false,
            });
          } catch (e) {
            const err = toAssetError(e);
            if (err.code === "VERSION_CONFLICT") {
              const current = numberDetail(err, "current_version");
              record(idx, {
                key: itemKey,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "failed",
                detail: t("dashboard.agentAssets.batch.conflictFailed", {
                  current: current ?? "?",
                }),
                warnings: [],
                retryable: false,
              });
            } else {
              record(idx, {
                key: itemKey,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "failed",
                detail: err.code === "CONTENT_CHANGED"
                  ? t("dashboard.agentAssets.batch.contentChanged")
                  : errorText(t, err),
                warnings: [],
                retryable: err.code !== "CONTENT_CHANGED" && err.code !== "UPLOAD_TARGET_CHANGED",
              });
            }
          }
        } else if (currentSnap.mode === "download") {
          const asset = remoteItems[idx];
          if (mountedRef.current) {
            setRunProgress({
              current: pos + 1,
              total: indices.length,
              name: asset.display_name,
            });
          }
          try {
            const target = destinations?.rows[idx];
            if (!target || target.asset !== asset) throw new Error("Missing destination preview");
            // 瞬时检查失败可以恢复；未在确认页看到的已有目录永远不覆盖。
            if (target.error) {
              const refreshed = await checkDownloadDestinations([target], () => cancelRef.current);
              if (!refreshed || refreshed.rows[0].error) throw refreshed?.rows[0].error ?? target.error;
            }
            const res = await exportAssetSource(
              {
                mode: "remote", asset_id: asset.asset_id, version: asset.latest_version,
                baseline: revisionFingerprint(asset),
              },
              target.dir,
              manualDownload && overwrite && !collision && target.exists && !target.error,
              manualDownload && overwrite && !collision && target.exists ? target.preview ?? undefined : undefined
            );
            if (res.written.length > 0) lastWrittenDir = target.dir;
            if (res.written.length === 0 && res.skipped.length > 0) {
              record(idx, {
                key: asset.asset_id,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "skipped",
                detail: t("dashboard.agentAssets.batch.downloadSkippedExisting", {
                  n: res.skipped.length,
                }),
                warnings: transferWarnings(res),
                transfer: res,
                retryable: false,
              });
            } else {
              record(idx, {
                key: asset.asset_id,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "success",
                detail:
                  res.skipped.length > 0
                    ? t(
                        "dashboard.agentAssets.batch.downloadWrittenWithSkipped",
                        {
                          written: res.written.length,
                          skipped: res.skipped.length,
                        }
                      )
                    : t("dashboard.agentAssets.batch.downloadWritten", {
                        n: res.written.length,
                      }),
                warnings: transferWarnings(res),
                transfer: res,
                retryable: false,
              });
            }
          } catch (e) {
            record(idx, {
              key: asset.asset_id,
              tool: asset.tool,
              displayName: asset.display_name,
              nativeId: asset.native_id,
              status: "failed",
              detail: actionErrorText(t, toAssetError(e)),
              warnings: [],
              retryable: toAssetError(e).code !== "DESTINATION_CHANGED",
            });
          }
        } else {
          // install
          const asset = remoteItems[idx];
          if (mountedRef.current) {
            setRunProgress({
              current: pos + 1,
              total: indices.length,
              name: asset.display_name,
            });
          }
          const reviewed = installReview?.byAsset.get(asset);
          const check = reviewed?.source;
          if (installBlockedByFormat(asset)) {
            record(idx, {
              key: asset.asset_id,
              tool: asset.tool,
              displayName: asset.display_name,
              nativeId: asset.native_id,
              status: "skipped",
              detail: t("dashboard.agentAssets.batch.installSkippedFormat"),
              warnings: [],
              retryable: false,
            });
          } else if (
            !installableScopes(currentSnap.capabilities, asset).includes(
              targetScope
            )
          ) {
            record(idx, {
              key: asset.asset_id,
              tool: asset.tool,
              displayName: asset.display_name,
              nativeId: asset.native_id,
              status: "skipped",
              detail: t("dashboard.agentAssets.batch.installSkippedScope", {
                scope: scopeLabel(t, targetScope),
              }),
              warnings: [],
              retryable: false,
            });
          } else if (!check?.preview || !reviewed?.selected) {
            record(idx, {
              key: asset.asset_id, tool: asset.tool, displayName: asset.display_name,
              nativeId: asset.native_id, status: check?.error ? "failed" : "skipped",
              detail: check?.error ? errorText(t, check.error) : t("dashboard.agentAssets.targets.conflictSkipped"),
              warnings: [], retryable: false,
            });
          } else {
            try {
              const res = await installRemoteAsset(
                asset.asset_id,
                asset.latest_version,
                targetScope,
                trimmedRoot,
                reviewed.action === "replace",
                revisionFingerprint(asset),
                check.preview
              );
              if (res.installed_paths.length === 0 && res.skipped.length > 0) {
                record(idx, {
                  key: asset.asset_id,
                  tool: asset.tool,
                  displayName: asset.display_name,
                  nativeId: asset.native_id,
                  status: "skipped",
                  detail: t(
                    "dashboard.agentAssets.batch.installSkippedExisting",
                    {
                      n: res.skipped.length,
                    }
                  ),
                  warnings: transferWarnings(res),
                  transfer: res,
                  retryable: false,
                });
              } else {
                record(idx, {
                  key: asset.asset_id,
                  tool: asset.tool,
                  displayName: asset.display_name,
                  nativeId: asset.native_id,
                  status: "success",
                  detail:
                    res.skipped.length > 0
                      ? t(
                          "dashboard.agentAssets.batch.installWrittenWithSkipped",
                          {
                            installed: res.installed_paths.length,
                            skipped: res.skipped.length,
                          }
                        )
                      : t("dashboard.agentAssets.batch.installWritten", {
                          n: res.installed_paths.length,
                        }),
                  warnings: transferWarnings(res),
                  transfer: res,
                  retryable: false,
                });
              }
            } catch (e) {
              record(idx, {
                key: asset.asset_id,
                tool: asset.tool,
                displayName: asset.display_name,
                nativeId: asset.native_id,
                status: "failed",
                detail: actionErrorText(t, toAssetError(e)),
                warnings: [],
                retryable: !["INSTALL_TARGET_CHANGED", "CONTENT_CHANGED"].includes(toAssetError(e).code),
              });
            }
          }
        }

        publishProgress();
      }

      if (currentSnap.mode === "upload" && uploadHadRun) {
        onUploadCompleted();
      }
      if (currentSnap.mode === "download" && lastWrittenDir) {
        onDestDirUsed(lastWrittenDir);
      }
      if (mountedRef.current) {
        setCancelling(false);
        setStats(snapshot());
        setResults(nextResults);
        setPhase("result");
      }
    },
    [
      destinations,
      installReview,
      installProjectRoot,
      onDestDirUsed,
      onUploadCompleted,
      snap,
      manualDownload,
      collision,
      overwrite,
      remoteItems,
      t,
      targetScope,
      uploadItems,
    ]
  );

  const handleStart = useCallback(() => {
    setFormError(null);
    if (actionableCount === 0 || (snap.mode === "install" && !installCount)) return;
    if (snap.mode === "upload" && hasSensitive && !sensitiveConfirmed) return;
    if (snap.mode === "download") {
      if (!destDir.trim()) {
        setFormError(t("dashboard.agentAssets.plan.destDirRequired"));
        return;
      }
      if (targets && !destinations) return;
      if (!isAbsolutePath(destDir)) {
        setFormError(t("dashboard.agentAssets.batch.absolutePathRequired"));
        return;
      }
    }
    if (snap.mode === "install" && targetScope === "project") {
      if (!installProjectRoot.trim()) {
        setFormError(t("dashboard.agentAssets.transfer.projectRootRequired"));
        return;
      }
      if (!isAbsolutePath(installProjectRoot)) {
        setFormError(t("dashboard.agentAssets.batch.absolutePathRequired"));
        return;
      }
    }

    if (snap.mode === "upload") {
      // 预检失败项直接标为 failed 且不进入阶段 2 执行队列
      const execIndices: number[] = [];
      const baseResults: (BatchItemResult | null)[] = uploadItems.map(
        (prep, idx) => {
          if (prep.planError != null || prep.baseline == null) {
            return {
              key: `${prep.asset.tool}:${prep.asset.kind}:${prep.asset.scope}:${prep.asset.native_id}`,
              tool: prep.asset.tool,
              displayName: prep.asset.display_name,
              nativeId: prep.asset.native_id,
              status: "failed",
              detail: prep.planError
                ? errorText(t, prep.planError)
                : t("dashboard.agentAssets.server.unknown"),
              warnings: [],
              retryable: false,
            };
          }
          execIndices.push(idx);
          return null;
        }
      );
      void executeBatch(execIndices, baseResults);
      return;
    }

    if (snap.mode === "install" && installReview) {
      // 排除项保留在原序号，取消、失败重试均不将它们放回执行队列。
      const base = installReview.rows.map<BatchItemResult | null>(({ asset, excluded }) =>
        excluded ? {
          key: asset.asset_id, tool: asset.tool, displayName: asset.display_name,
          nativeId: asset.native_id, status: "skipped", retryable: false, warnings: [],
          detail: t("dashboard.agentAssets.review.excluded"),
        } : null
      );
      void executeBatch(installReview.executionIndices, base);
      return;
    }

    const allIndices = Array.from({ length: remoteItems.length }, (_, i) => i);
    const emptyBase = Array.from(
      { length: remoteItems.length },
      () => null as BatchItemResult | null
    );
    void executeBatch(allIndices, emptyBase);
  }, [
    actionableCount,
    installCount,
    installReview,
    targets,
    destinations,
    destDir,
    executeBatch,
    hasSensitive,
    installProjectRoot,
    remoteItems.length,
    sensitiveConfirmed,
    snap.mode,
    t,
    targetScope,
    uploadItems,
  ]);

  const handleRetryFailed = useCallback(() => {
    const failedIndices: number[] = [];
    results.forEach((item, idx) => {
      if (item?.status === "failed" && item.retryable) failedIndices.push(idx);
    });
    if (failedIndices.length === 0) return;
    void executeBatch(failedIndices, results);
  }, [executeBatch, results]);

  // 仅在结果页分组，组内保持原始执行顺序。搜索时才拼接可能很长的警告文本。
  const sortedResults = useMemo(() => {
    if (phase !== "result") return [];
    return orderedBatchResults(results).map(({ item, idx, category }) => ({
      item, idx, category,
      get search() {
        return [item.displayName, item.nativeId, item.tool, toolDisplayName(item.tool),
          item.detail, item.transfer?.backup_dir, ...item.warnings].join(" ");
      },
    }));
  }, [phase, results]);

  const manualRows = useMemo(() => manualAssets.map(asset => ({
    asset, category: asset.tool,
    search: [asset.tool, toolDisplayName(asset.tool), asset.display_name, asset.native_id, asset.native_format].join(" "),
  })), [manualAssets]);

  const transferSources = useMemo(() => {
    if (phase !== "result" || snap.mode === "upload") return [];
    return results.flatMap(item => item?.transfer ? [{
      resource: [toolDisplayName(item.tool), item.displayName, item.nativeId].join(" / "),
      tool: item.tool, result: item.transfer,
    }] : []);
  }, [phase, results, snap.mode]);

  function switchManualDownload(enabled: boolean) {
    // 两个操作使用独立确认，不能把安装覆盖授权带到下载目录。
    setManualDownload(enabled);
    setInstallRound({});
    setOverrides(new Map());
    setOverwrite(false);
    setFormError(null);
    setResults([]);
    setPhase("confirm");
  }

  const title = manualDownload
    ? t("dashboard.agentAssets.transfer.manualTitle")
    : snap.mode === "upload"
      ? t("dashboard.agentAssets.batch.uploadTitle")
      : snap.mode === "download"
        ? t("dashboard.agentAssets.batch.downloadTitle")
        : t("dashboard.agentAssets.batch.installTitle");

  const startDisabled =
    actionableCount === 0 ||
    prepareError != null ||
    (targets != null && !destinations) ||
    (snap.mode === "upload" && hasSensitive && !sensitiveConfirmed) ||
    (snap.mode === "install" && !installCount);

  const percent =
    runProgress.total > 0
      ? Math.min(100, Math.round((runProgress.current / runProgress.total) * 100))
      : 0;

  return (
    <Modal
      title={title}
      closeDisabled={phase === "running"}
      onClose={() => {
        if (phase !== "running") onClose();
      }}
      footer={
        <>
          {phase === "preparing" && (
            <button type="button" className="db-btn" onClick={onClose}>
              {t("dashboard.agentAssets.batch.cancel")}
            </button>
          )}
          {phase === "confirm" && (
            <>
              <button type="button" className="db-btn" onClick={onClose}>
                {t("dashboard.agentAssets.batch.close")}
              </button>
              {!prepareError && retryCount > 0 && (
                <button
                  type="button"
                  className="db-btn"
                  onClick={() => {
                    retrySnapshot.current = uploadItems;
                    setPrepareNonce(n => n + 1);
                  }}
                >
                  {t("dashboard.agentAssets.batch.retryPreviews", { n: retryCount })}
                </button>
              )}
              {prepareError ? (
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  onClick={() => setPrepareNonce((n) => n + 1)}
                >
                  {t("dashboard.agentAssets.batch.retryPrepare")}
                </button>
              ) : (
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  disabled={startDisabled}
                  onClick={handleStart}
                >
                  {snap.mode === "upload"
                    ? t("dashboard.agentAssets.batch.startUpload", {
                        n: actionableCount,
                      })
                    : snap.mode === "download"
                      ? t("dashboard.agentAssets.batch.startDownload", {
                          n: actionableCount,
                        })
                      : t("dashboard.agentAssets.batch.startInstall", {
                          n: installReview ? installReview.counts.create + installReview.counts.replace : 0,
                        })}
                </button>
              )}
            </>
          )}
          {phase === "running" && (
            <button
              type="button"
              className="db-btn"
              disabled={cancelling}
              onClick={() => {
                cancelRef.current = true;
                setCancelling(true);
              }}
            >
              {cancelling
                ? t("dashboard.agentAssets.batch.cancelling")
                : t("dashboard.agentAssets.batch.cancel")}
            </button>
          )}
          {phase === "result" && (
            <>
              {manualDownload && primaryItems.length > 0 && (
                <button type="button" className="db-btn" onClick={() => switchManualDownload(false)}>
                  {t("dashboard.agentAssets.transfer.backToInstall")}
                </button>
              )}
              {stats.retryableFailed > 0 && (
                <button
                  type="button"
                  className="db-btn"
                  onClick={handleRetryFailed}
                >
                  {t("dashboard.agentAssets.batch.retryFailed", {
                    n: stats.retryableFailed,
                  })}
                </button>
              )}
              <button
                type="button"
                className="db-btn db-btn--primary"
                onClick={onClose}
              >
                {t("dashboard.agentAssets.batch.close")}
              </button>
            </>
          )}
        </>
      }
    >
      {/* 阶段 1a：准备中 */}
      {phase === "preparing" && (
        <div className="py-6 text-center text-[12px]" style={dimText}>
          {snap.mode === "upload"
            ? t("dashboard.agentAssets.batch.preparingUpload", {
                current: prepareProgress.current,
                total: prepareProgress.total,
              })
            : t("dashboard.agentAssets.batch.preparingRemote", {
                count: prepareProgress.current,
              })}
        </div>
      )}

      {/* 阶段 1b：确认 */}
      {phase === "confirm" && (
        <div className="flex flex-col gap-3">
          {prepareError ? (
            <AlertBanner type="error">
              {t("dashboard.agentAssets.batch.prepareFailed", {
                error: errorText(t, prepareError),
              })}
              <button
                type="button"
                className="db-linkbtn ml-2"
                onClick={() => setPrepareNonce((n) => n + 1)}
              >
                {t("dashboard.agentAssets.batch.retryPrepare")}
              </button>
            </AlertBanner>
          ) : (
            <>
              {/* 摘要卡 */}
              <div
                className="rounded-xl border px-3 py-2.5 text-[12px]"
                style={{
                  borderColor: "var(--db-border)",
                  background: "var(--db-hover)",
                }}
              >
                <p className="mb-1 text-[11px]" style={dimText}>
                  {t("dashboard.agentAssets.batch.scopeLabel", {
                    scope: manualDownload ? t("dashboard.agentAssets.transfer.manualScope") : scopeSummaryText,
                  })}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span style={{ color: "var(--db-text)" }}>
                    {t("dashboard.agentAssets.batch.summaryCount", {
                      n: queuedCount,
                    })}
                  </span>
                  <span style={dimText}>
                    {t("dashboard.agentAssets.batch.summaryTools", {
                      tools: involvedToolsText,
                    })}
                  </span>
                  {snap.mode === "upload" && (
                    <span style={dimText}>
                      {t("dashboard.agentAssets.batch.summaryFiles", {
                        n: uploadTotalFiles,
                      })}
                    </span>
                  )}
                </div>
                {snap.mode === "upload" && readyUploadItems.length > 0 && (
                  <p className="mt-1 text-[11px]" style={dimText}>
                    {t("dashboard.agentAssets.batch.uploadActionSummary", {
                      update: uploadMatchSummary.update,
                      create: uploadMatchSummary.create,
                      multi: uploadMatchSummary.multi,
                      unknown: uploadMatchSummary.unknown,
                    })}
                  </p>
                )}
                {snap.mode === "download" && !manualDownload && excludedCount > 0 && (
                  <p className="mt-1 text-[11px]" style={dimText}>
                    {t("dashboard.agentAssets.batch.excludedExport", {
                      n: excludedCount,
                    })}
                  </p>
                )}
                {snap.mode === "install" && excludedCount > 0 && (
                  <p className="mt-1 text-[11px]" style={dimText}>
                    {t("dashboard.agentAssets.batch.excludedInstall", {
                      n: excludedCount,
                    })}
                  </p>
                )}
              </div>

              {manualRows.length > 0 && (
                <button type="button" className="db-btn self-start"
                  onClick={() => switchManualDownload(!manualDownload)}>
                  {manualDownload ? t("dashboard.agentAssets.transfer.backToInstall")
                    : t("dashboard.agentAssets.transfer.reviewManual", { n: manualRows.length })}
                </button>
              )}
              {manualRows.length > 0 && (
                <details className="text-[11px]">
                  <summary className="cursor-pointer text-amber-600">
                    {manualDownload
                      ? t("dashboard.agentAssets.transfer.manualList", { n: manualRows.length })
                      : t("dashboard.agentAssets.transfer.manualDownload", { n: manualRows.length })}
                  </summary>
                  <div className="mt-2 flex flex-col gap-1">
                    <DetailList rows={manualRows}
                      labels={Object.fromEntries(manualRows.map(({ asset }) => [asset.tool, toolDisplayName(asset.tool)]))}
                      allLabel={t("dashboard.agentAssets.remote.allTools")}
                      searchHint={t("dashboard.agentAssets.remote.searchPlaceholder")}>
                      {({ asset }) => (
                        <p className="break-all p-1" key={asset.asset_id}>
                          {toolDisplayName(asset.tool)} · {asset.display_name} · {asset.native_id} · {asset.native_format}
                        </p>
                      )}
                    </DetailList>
                  </div>
                </details>
              )}

              {issueRows.length > 0 && (
                <div className="flex flex-col gap-2 text-[11px]">
                  {retryCount > uploadMatchSummary.unknown && (
                    <p className="font-semibold text-rose-600">
                      {t("dashboard.agentAssets.batch.precheckFailedTitle", {
                        n: retryCount - uploadMatchSummary.unknown,
                      })}
                    </p>
                  )}
                  {uploadMatchSummary.unknown > 0 && (
                    <p className="font-semibold text-amber-600">
                      {t("dashboard.agentAssets.batch.matchFailed", { n: uploadMatchSummary.unknown })}
                    </p>
                  )}
                  <DetailList rows={issueRows} labels={{
                    local: t("dashboard.agentAssets.batch.localFailure"),
                    remote: t("dashboard.agentAssets.batch.remoteFailure"),
                  }}>
                    {({ item, category, reason, context }) => (
                      <div key={item.requestId} className="break-words border-b px-3 py-2 last:border-b-0">
                        <strong>{item.asset.display_name}</strong>{" "}
                        <span style={dimText}>{item.asset.native_id} · {context}</span>
                        <p className={category === "local" ? "text-rose-600" : "text-amber-600"}>
                          {category === "local" ? t("dashboard.agentAssets.batch.localFailure")
                            : t("dashboard.agentAssets.batch.remoteFailure")} · {reason}
                        </p>
                      </div>
                    )}
                  </DetailList>
                </div>
              )}

              {actionableCount === 0 ? (
                manualRows.length ? null : <p className="db-empty">{t("dashboard.agentAssets.batch.noEligibleItems")}</p>
              ) : (
                <>
                  {queuedCount > LARGE_BATCH_THRESHOLD && (
                    <AlertBanner type="warning">
                      {t("dashboard.agentAssets.batch.largeCountWarning", {
                        count: queuedCount,
                        n: LARGE_BATCH_THRESHOLD,
                      })}
                    </AlertBanner>
                  )}

                  {formError && (
                    <AlertBanner type="error">{formError}</AlertBanner>
                  )}

                  {/* upload：更新策略提示 + 敏感字段汇总 + 强制勾选确认 */}
                  {snap.mode === "upload" && (
                    <>
                      <p className="text-[11px]" style={dimText}>
                        {t("dashboard.agentAssets.batch.uploadUpdateNote")}
                      </p>
                      <AssetNotices source={notices} />
                      {hasSensitive && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-[11px] text-rose-600">
                          <SensitiveDetails summary={sensitive} />
                          <label className="mt-2.5 flex cursor-pointer items-center gap-2 font-medium">
                            <input
                              type="checkbox"
                              checked={sensitiveConfirmed}
                              onChange={(e) =>
                                setSensitiveConfirmed(e.target.checked)
                              }
                            />
                            {t("dashboard.agentAssets.batch.sensitiveConfirm")}
                          </label>
                        </div>
                      )}
                    </>
                  )}

                  {/* download：目标目录 */}
                  {snap.mode === "download" && (
                    <>
                      <label className="flex flex-col gap-1">
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: "var(--db-text)" }}
                        >
                          {t("dashboard.agentAssets.plan.destDir")}
                        </span>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            className={`${inputClass} flex-1`}
                            value={destDir}
                            placeholder={t(
                              "dashboard.agentAssets.plan.destDirPlaceholder"
                            )}
                            onChange={(e) => {
                              setDownloadRoot(e.target.value);
                            }}
                          />
                          <button
                            type="button"
                            className="db-btn db-btn--sm"
                            onClick={() =>
                              void pickDirectory((dir) => {
                                setDownloadRoot(dir);
                              })
                            }
                          >
                            {t("dashboard.agentAssets.select.chooseDir")}
                          </button>
                        </div>
                        {dirHint && (
                          <span className="text-[11px]" style={dimText}>
                            {dirHint}
                          </span>
                        )}
                      </label>
                      <div className="space-y-1 text-[11px]" style={dimText}>
                        <p>{t("dashboard.agentAssets.transfer.downloadHint")}</p>
                        {targets && !destinations && (probeError ? (
                          <p className="text-rose-600">
                            {errorText(t, probeError)}{" "}
                            <button className="db-linkbtn" type="button" onClick={() => setCheckNonce(n => n + 1)}>
                              {t("dashboard.agentAssets.batch.retryPrepare")}
                            </button>
                          </p>
                        ) : <p role="status">{t("dashboard.agentAssets.targets.checking")}</p>)}
                        {destinations && (
                          <div className="flex flex-col gap-2">
                            <p className="font-medium" style={{ color: "var(--db-text)" }}>
                              {t("dashboard.agentAssets.targets.summary", destinations.counts)}
                              <button type="button" className="db-linkbtn ml-2" onClick={() => {
                                setPreview(undefined);
                                setOverwrite(false);
                                setCheckNonce(n => n + 1);
                              }}>
                                {t("dashboard.agentAssets.targets.refresh")}
                              </button>
                            </p>
                            <DetailList rows={destinations.rows}
                              searchHint={t("dashboard.agentAssets.targets.search")}
                              labels={{
                                conflict: t("dashboard.agentAssets.targets.conflict"),
                                existing: t("dashboard.agentAssets.targets.existing"),
                                invalid: t("dashboard.agentAssets.targets.invalid"),
                                ready: t("dashboard.agentAssets.targets.ready"),
                              }}>
                              {row => (
                                <div key={row.asset.asset_id} className="break-all border-b p-2 last:border-b-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <strong>{row.asset.display_name} · {row.asset.native_id}</strong>
                                    <span className={row.category === "ready" ? "" : "text-amber-600"}>
                                      {t(`dashboard.agentAssets.targets.${row.category}` as const)}
                                      {row.category === "conflict" && row.exists && " · " + t("dashboard.agentAssets.targets.existing")}
                                    </span>
                                    <button type="button" className="db-linkbtn" onClick={() =>
                                      void pickDirectory(dir => changeDestination(row.asset.asset_id, dir))}>
                                      {t("dashboard.agentAssets.targets.redirect")}
                                    </button>
                                    {row.custom && (
                                      <button type="button" className="db-linkbtn" onClick={() => changeDestination(row.asset.asset_id)}>
                                        {t("dashboard.agentAssets.targets.reset")}
                                      </button>
                                    )}
                                  </div>
                                  <p className="num db-mono">{row.path}</p>
                                  {row.error && <p className="text-rose-600">{errorText(t, row.error)}</p>}
                                </div>
                              )}
                            </DetailList>
                          </div>
                        )}
                        {manualDownload && !!destinations?.counts.existing && !collision && (
                          <label className="flex items-center gap-2">
                            <input type="checkbox" checked={overwrite}
                              onChange={e => setOverwrite(e.target.checked)} />
                            {t("dashboard.agentAssets.transfer.replaceFolder")}
                          </label>
                        )}
                        {collision ? (
                          <p className="text-amber-600">{t("dashboard.agentAssets.transfer.collision")}</p>
                        ) : !overwrite && (
                          <p>{t("dashboard.agentAssets.batch.downloadSkipExistingHint")}</p>
                        )}
                      </div>
                    </>
                  )}

                  {/* install：作用域 + 项目根 + 覆盖开关 + 未实测提示 */}
                  {snap.mode === "install" && (
                    <>
                      {hasUnverifiedInstallTool && (
                        <AlertBanner type="warning">
                          {t("dashboard.agentAssets.transfer.unverifiedHint")}
                        </AlertBanner>
                      )}
                      <div>
                        <div
                          className="mb-1 text-[11px] font-semibold"
                          style={{ color: "var(--db-text)" }}
                        >
                          {t("dashboard.agentAssets.transfer.installScope")}
                        </div>
                        <div className="db-seg db-seg--sm" role="group">
                          {availableInstallScopes.map((s) => (
                            <button
                              key={s}
                              type="button"
                              className={`db-seg__btn ${
                                targetScope === s ? "db-seg__btn--active" : ""
                              }`}
                              onClick={() => {
                                setTargetScope(s);
                                setInstallRound({});
                                setOverwrite(false);
                                setFormError(null);
                              }}
                              aria-pressed={targetScope === s}
                            >
                              {scopeLabel(t, s)}
                            </button>
                          ))}
                        </div>
                        {scopeSkipCount > 0 && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            {t("dashboard.agentAssets.batch.scopeSkipHint", {
                              n: scopeSkipCount,
                            })}
                          </p>
                        )}
                      </div>

                      {targetScope === "project" && (
                        <label className="flex flex-col gap-1">
                          <span
                            className="text-[11px] font-semibold"
                            style={{ color: "var(--db-text)" }}
                          >
                            {t("dashboard.agentAssets.transfer.projectRoot")}
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              className={`${inputClass} flex-1`}
                              value={installProjectRoot}
                              list={PROJECT_DATALIST_ID}
                              placeholder={t(
                                "dashboard.agentAssets.select.projectRootPlaceholder"
                              )}
                              onChange={(e) => {
                                setInstallProjectRoot(e.target.value);
                                setInstallRound({});
                                setOverwrite(false);
                                setFormError(null);
                              }}
                            />
                            <button
                              type="button"
                              className="db-btn db-btn--sm"
                              onClick={() =>
                                void pickDirectory((dir) => {
                                  setInstallProjectRoot(dir);
                                  setInstallRound({});
                                  setOverwrite(false);
                                  setFormError(null);
                                })
                              }
                            >
                              {t("dashboard.agentAssets.select.chooseDir")}
                            </button>
                          </div>
                          {dirHint && (
                            <span className="text-[11px]" style={dimText}>
                              {dirHint}
                            </span>
                          )}
                        </label>
                      )}

                      {!installRequest ? (
                        <p className="text-[11px]" style={dimText}>{t("dashboard.agentAssets.batch.absolutePathRequired")}</p>
                      ) : !installChecks ? (
                        <p role="status" className="text-[11px]" style={dimText}>
                          {t("dashboard.agentAssets.targets.installChecking")} {checkedCount} / {checkTotal}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2 text-[11px]">
                          <p>
                            {t("dashboard.agentAssets.targets.summary", installChecks.counts)}
                            <button className="db-linkbtn ml-2" type="button" onClick={() => {
                              setOverwrite(false);
                              setInstallRound({});
                            }}>
                              {t("dashboard.agentAssets.targets.refresh")}
                            </button>
                            {installChecks.counts.invalid > 0 && (
                              <button className="db-linkbtn ml-2" type="button" onClick={() => {
                                setOverwrite(false);
                                setInstallRound({ previous: installChecks.snapshot });
                              }}>
                                {t("dashboard.agentAssets.batch.retryPreviews", { n: installChecks.counts.invalid })}
                              </button>
                            )}
                          </p>
                          {installReview && (
                            <InstallReview review={installReview} canUndo={!!edits.previous} onEdit={editInstallReview} />
                          )}
                          {!!installSelection?.existing && (
                            <label className="flex items-center gap-2 text-amber-600">
                              <input type="checkbox" checked={overwrite}
                                onChange={e => setOverwrite(e.target.checked)} />
                              {t("dashboard.agentAssets.targets.installOverwrite")}
                            </label>
                          )}
                        </div>
                      )}

                      <p className="text-[11px]" style={dimText}>
                        {t("dashboard.agentAssets.transfer.installHint")}
                      </p>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* 阶段 2：串行执行中 */}
      {phase === "running" && (
        <div className="flex flex-col gap-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span
              className="truncate font-medium"
              style={{ color: "var(--db-text)" }}
            >
              {t("dashboard.agentAssets.batch.progress", {
                current: runProgress.current,
                total: runProgress.total,
                name: runProgress.name,
              })}
            </span>
            <span className="num db-mono shrink-0 text-[11px]" style={dimText}>
              {percent}%
            </span>
          </div>
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ background: "var(--db-track)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${percent}%`,
                background: "var(--db-accent, #2563eb)",
              }}
            />
          </div>
          <div className="text-[11px]" style={dimText}>
            {t("dashboard.agentAssets.batch.summaryResult", {
              success: stats.success,
              skipped: stats.skipped,
              failed: stats.failed,
            })}
          </div>
        </div>
      )}

      {/* 阶段 3：结果汇总（按 失败 → 跳过 → 成功 排序） */}
      {phase === "result" && (
        <div className="flex flex-col gap-3">
          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-[12px]"
            style={{
              borderColor: "var(--db-border)",
              background: "var(--db-hover)",
            }}
          >
            <span className="font-semibold" style={{ color: "var(--db-text)" }}>
              {t("dashboard.agentAssets.batch.summaryResult", {
                success: stats.success,
                skipped: stats.skipped,
                failed: stats.failed,
              })}
            </span>
          </div>

          <ToolInstructions sources={transferSources} />
          <TransferPaths source={transferSources} />
          <DetailList rows={sortedResults} labels={{
            failed: t("dashboard.agentAssets.batch.statusFailed"),
            skipped: t("dashboard.agentAssets.batch.statusSkipped"),
            success: t("dashboard.agentAssets.batch.statusSuccess"),
          }}>
            {({ item, idx }) => {
              const badgeClass =
                item.status === "success"
                  ? "bg-emerald-500/15 text-emerald-700"
                  : item.status === "skipped"
                    ? "bg-amber-500/15 text-amber-700"
                    : "bg-rose-500/15 text-rose-600";
              const statusLabel =
                item.status === "success"
                  ? t("dashboard.agentAssets.batch.statusSuccess")
                  : item.status === "skipped"
                    ? t("dashboard.agentAssets.batch.statusSkipped")
                    : t("dashboard.agentAssets.batch.statusFailed");
              return (
                <div
                  key={`${item.key}-${idx}`}
                  className="flex flex-wrap items-start justify-between gap-2 border-b px-3 py-2 text-[11px] last:border-b-0"
                  style={{ borderColor: "var(--db-row-border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-semibold"
                        style={{ color: "var(--db-text)" }}
                      >
                        {item.displayName}
                      </span>
                      <span className="num db-mono text-[10px]" style={dimText}>
                        {item.nativeId}
                      </span>
                      <span className="db-tag db-tag--manual">
                        {toolDisplayName(item.tool)}
                      </span>
                    </div>
                    <p
                      className="mt-0.5 break-words text-[11px]"
                      style={dimText}
                    >
                      {item.detail}
                    </p>
                    {item.transfer?.backup_dir && (
                      <p
                        className="num db-mono mt-0.5 break-all text-[10px]"
                        style={dimText}
                      >
                        {t("dashboard.agentAssets.transfer.backupDir", {
                          dir: item.transfer?.backup_dir,
                        })}
                      </p>
                    )}
                    <AssetNotices source={item} />
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badgeClass}`}
                  >
                    {statusLabel}
                  </span>
                </div>
              );
            }}
          </DetailList>
        </div>
      )}
    </Modal>
  );
}
