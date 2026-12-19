/**
 * 「Agent 与 Skill」页通用弹层容器（供单项预览/上传/导出/下载安装与批量弹层共用）。
 */
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useI18n } from "../../i18n";
import type { PlannedFile } from "../../api";
import {
  assetFileRows, batchDetailPage, dimText, filterBatchDetails, formatBytes,
  groupToolInstructions, toolDisplayName, transferWarnings,
  inputClass, selectClass, summarizeAssetNotices, transferPathRows, useEscape,
  type AssetNoticeSource, type DetailRow, type TransferResult, type TransferSource,
} from "./shared";

export function Modal({
  title,
  onClose,
  closeDisabled = false,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  /** 批量任务运行中禁用右上角关闭按钮、遮罩点击与 Escape 快捷键。 */
  closeDisabled?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  useEscape(!closeDisabled, onClose);
  return (
    <div
      className="db-confirm-mask"
      onMouseDown={(event) => {
        if (!closeDisabled && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="db-confirm"
        role="dialog"
        aria-modal="true"
        style={{
          width: 760,
          maxWidth: "calc(100vw - 32px)",
          maxHeight: "calc(100vh - 96px)",
          padding: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <header
          className="flex items-center justify-between gap-3 border-b px-4 py-3"
          style={{ borderColor: "var(--db-border)" }}
        >
          <h2
            className="text-[13px] font-semibold"
            style={{ color: "var(--db-text)" }}
          >
            {title}
          </h2>
          <button
            type="button"
            className="db-linkbtn disabled:cursor-default disabled:opacity-40"
            disabled={closeDisabled}
            onClick={() => {
              if (!closeDisabled) onClose();
            }}
            aria-label={t("dashboard.agentAssets.plan.close")}
            title={t("dashboard.agentAssets.plan.close")}
          >
            ✕
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {children}
        </div>
        {footer && (
          <footer
            className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3"
            style={{ borderColor: "var(--db-border)" }}
          >
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}

/** 筛选仅改变展示。可选操作栏接收分页前的全部匹配项，搜索更新期间隐藏。 */
export function DetailList<T extends DetailRow>({
  rows, labels, children, searchHint, allLabel, wrap, filteredActions,
}: {
  rows: T[];
  labels?: Record<string, string>;
  searchHint?: string;
  allLabel?: string;
  children: (row: T) => ReactNode;
  wrap?: (content: ReactNode) => ReactNode;
  filteredActions?: (matches: T[], filtered: boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [requested, setRequested] = useState(1);
  const deferredQuery = useDeferredValue(query);
  const visible = useMemo(
    () => filterBatchDetails(rows, category, deferredQuery), [rows, category, deferredQuery]
  );
  const { page, total, items } = useMemo(() => batchDetailPage(visible, requested), [visible, requested]);
  const content = useMemo(() => items.map(children), [items, children]);
  const hint = searchHint ?? t("dashboard.agentAssets.batch.searchDetails");
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {labels && (
          <select className={selectClass} value={category} onChange={e => { setCategory(e.target.value); setRequested(1); }}
            aria-label={t("dashboard.agentAssets.batch.filterDetails")}>
            <option value="">{allLabel ?? t("dashboard.agentAssets.batch.allDetails")}</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        )}
        <input type="search" className={inputClass + " min-w-0 flex-1"} value={query}
          placeholder={hint} aria-label={hint} onChange={e => { setQuery(e.target.value); setRequested(1); }} />
        <span className="num text-[11px]" style={dimText} aria-live="polite">
          {visible.length} / {rows.length}
        </span>
      </div>
      {query === deferredQuery && filteredActions?.(visible, !!category || !!query.trim())}
      <div key={JSON.stringify([page, category, deferredQuery])} aria-busy={query !== deferredQuery}
        className="max-h-56 overflow-y-auto rounded-lg border" style={{ borderColor: "var(--db-border)" }}>
        {visible.length ? (wrap ? wrap(content) : content) : (
          <p className="p-2 text-[12px]" style={dimText}>{t("dashboard.agentAssets.batch.noDetails")}</p>
        )}
      </div>
      {total > 1 && (
        <div className="flex items-center justify-end gap-2 text-[11px]">
          <button type="button" className="db-btn" disabled={page === 1 || query !== deferredQuery}
            onClick={() => setRequested(page - 1)}>
            {t("dashboard.agentAssets.remote.pagePrev")}
          </button>
          <span className="num" aria-live="polite">{t("dashboard.agentAssets.remote.pageInfo", { page, total })}</span>
          <button type="button" className="db-btn" disabled={page === total || query !== deferredQuery}
            onClick={() => setRequested(page + 1)}>
            {t("dashboard.agentAssets.remote.pageNext")}
          </button>
        </div>
      )}
    </>
  );
}

/** 预览、检查和远端清单共用。计划尚未读取文件，不展示大小列。 */
export function AssetFileList({ files, entryPath }: {
  files: (PlannedFile & { size?: number })[];
  entryPath: string;
}) {
  const { t } = useI18n();
  const { rows, counts } = useMemo(() => assetFileRows(files, entryPath), [files, entryPath]);
  const sized = files[0]?.size != null;
  const labels = {
    entry: t("dashboard.agentAssets.plan.entry") + " (" + counts.entry + ")",
    text: t("dashboard.agentAssets.plan.textFiles") + " (" + counts.text + ")",
    binary: t("dashboard.agentAssets.local.binary") + " (" + counts.binary + ")",
    executable: t("dashboard.agentAssets.local.executable") + " (" + counts.executable + ")",
  };
  return (
    <div className="flex flex-col gap-1.5">
      <DetailList
        rows={rows}
        labels={labels}
        allLabel={t("dashboard.agentAssets.plan.allFiles")}
        searchHint={t("dashboard.agentAssets.plan.searchPath")}
        wrap={content => (
          <table className="db-table">
            <thead>
              <tr>
                <th>{t("dashboard.agentAssets.plan.colPath")}</th>
                {sized && <th className="db-table__num">{t("dashboard.agentAssets.plan.fileSize")}</th>}
                <th>{t("dashboard.agentAssets.plan.colFlags")}</th>
              </tr>
            </thead>
            <tbody>{content}</tbody>
          </table>
        )}
      >
        {({ file, entry }) => (
          <tr key={file.path}>
            <td className="num db-mono break-all">{file.path}</td>
            {sized && (
              <td className="db-table__num num">
                {file.binary || file.size == null ? "—" : formatBytes(file.size)}
              </td>
            )}
            <td>
              <span className="flex flex-wrap gap-1">
                {entry && <span className="db-tag db-tag--new">{t("dashboard.agentAssets.plan.entry")}</span>}
                {file.executable && <span className="db-tag db-tag--manual">{t("dashboard.agentAssets.local.executable")}</span>}
                {file.binary && <span className="db-tag db-tag--unpriced">{t("dashboard.agentAssets.local.binary")}</span>}
              </span>
            </td>
          </tr>
        )}
      </DetailList>
    </div>
  );
}

export function AssetNotices({ source }: { source: AssetNoticeSource | AssetNoticeSource[] }) {
  const { t } = useI18n();
  const { counts, rows, total } = useMemo(
    () => summarizeAssetNotices(Array.isArray(source) ? source : [source]), [source]
  );
  if (!rows.length) return null;
  const labels = {
    external: t("dashboard.agentAssets.notices.external"),
    warning: t("dashboard.agentAssets.local.warningsTitle"),
  };
  const render = (row: typeof rows[number]) => (
    <div key={row.index} className="break-words border-b px-2 py-1 last:border-b-0">
      {row.resource && <p className="font-semibold" style={dimText}>{row.resource}</p>}
      <span className="mr-1 font-medium">{labels[row.category]}</span>
      <span className={row.category === "external" ? "num db-mono break-all" : ""}>{row.text}</span>
      {row.count > 1 && <strong className="ml-2 num">×{row.count}</strong>}
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700">
      <div className="font-semibold">
        {t("dashboard.agentAssets.notices.summary", {
          external: counts.external, warnings: counts.warning, duplicates: total - rows.length,
        })}
      </div>
      {counts.external > 0 && <p>{t("dashboard.agentAssets.notices.excluded")}</p>}
      {rows.length <= 5 ? rows.map(render) : (
        <DetailList rows={rows} labels={counts.external && counts.warning ? labels : undefined}
          searchHint={t("dashboard.agentAssets.notices.search")}>
          {render}
        </DetailList>
      )}
    </div>
  );
}

function CopyText({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "failed">("idle");
  async function copy() {
    setStatus("busy");
    try {
      await writeText(text);
      setStatus("done");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <button type="button" className="db-linkbtn shrink-0" disabled={status === "busy"}
      onClick={copy} aria-live="polite" title={label}>
      {status === "done" ? t("dashboard.agentAssets.paths.copied")
        : status === "failed" ? t("dashboard.agentAssets.paths.copyFailed")
        : label}
    </button>
  );
}

export function TransferPaths({ source }: { source: TransferResult | TransferSource[] }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const batch = Array.isArray(source);
  const details = useMemo(() => {
    if (Array.isArray(source)) return expanded ? transferPathRows(source) : null;
    return transferPathRows([{ resource: "", tool: "", result: source }]);
  }, [source, expanded]);
  if (batch && !source.length) return null;
  const labels = {
    written: t("dashboard.agentAssets.paths.written"),
    skipped: t("dashboard.agentAssets.paths.skipped"),
    backup: t("dashboard.agentAssets.paths.backup"),
  };
  const render = (row: ReturnType<typeof transferPathRows>["rows"][number]) => (
    <div key={row.index} className="border-b px-2 py-1 last:border-b-0">
      {row.resource && <p className="break-words font-medium">{row.resource}</p>}
      <div className="flex items-start gap-2">
        <span className={row.category === "skipped" ? "shrink-0 text-amber-600" : "shrink-0"}>
          {labels[row.category]}
        </span>
        <span className="num db-mono min-w-0 flex-1 select-text break-all">{row.path}</span>
        <CopyText key={row.path} text={row.path} label={t("dashboard.agentAssets.paths.copy")} />
      </div>
      {row.reason && <p className="break-words text-amber-600">{row.reason}</p>}
    </div>
  );
  return (
    <div className="mt-1 flex flex-col gap-1.5 text-[11px]" style={{ color: "var(--db-text)" }}>
      {batch && (
        <button type="button" className="db-linkbtn self-start" aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>
          {expanded ? t("dashboard.agentAssets.paths.hide") : t("dashboard.agentAssets.paths.show")}
        </button>
      )}
      {details && details.rows.length > 0 && (
        <>
          <p style={dimText}>{t("dashboard.agentAssets.paths.summary", details.counts)}</p>
          {!batch && details.rows.length <= 5 ? details.rows.map(render) : (
            <DetailList rows={details.rows} labels={labels}
              searchHint={t("dashboard.agentAssets.paths.search")}>
              {render}
            </DetailList>
          )}
        </>
      )}
    </div>
  );
}

export function ToolInstructions({ sources }: { sources: TransferSource[] }) {
  const { t } = useI18n();
  const groups = useMemo(() => groupToolInstructions(sources), [sources]);
  if (!groups.length) return null;
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px]"
      style={{ color: "var(--db-text)" }}>
      <strong>{t("dashboard.agentAssets.transfer.toolInstructions")}</strong>
      {groups.map(({ tool, instructions }) => (
        <section key={tool}>
          <span className="db-tag db-tag--manual">{toolDisplayName(tool)}</span>
          {instructions.map(({ steps, rows }) => (
            <div key={steps} className="mt-1 flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <pre className="min-w-0 select-text whitespace-pre-wrap break-words">{steps}</pre>
                <CopyText text={steps} label={t("dashboard.agentAssets.transfer.copySteps")} />
              </div>
              {rows.length > 5 ? (
                <DetailList rows={rows} searchHint={t("dashboard.agentAssets.remote.searchPlaceholder")}>
                  {row => <p className="break-all p-1" key={row.index}>{row.search}</p>}
                </DetailList>
              ) : rows.map(row => <p key={row.index} className="break-all" style={dimText}>{row.search}</p>)}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function TransferDetails({ asset, result }: {
  asset: { tool: string; display_name: string; native_id: string };
  result: TransferResult;
}) {
  const resource = [asset.display_name, asset.native_id].join(" / ");
  return (
    <>
      <TransferPaths source={result} />
      <ToolInstructions sources={[{ tool: asset.tool, resource, result }]} />
      <AssetNotices source={{ warnings: transferWarnings(result) }} />
    </>
  );
}
