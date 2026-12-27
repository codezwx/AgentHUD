import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveReport } from "../../api";
import { useI18n } from "../../i18n";
import type { RequestLogSource } from "../../types";
import { LOG_SOURCES, sourceLabel } from "../logs/model";
import "./sourceDiagnostics.css";

type Snapshot = {
  source: RequestLogSource;
  roots: { path: string; present: boolean; unreadable: boolean; files: number | null;
    skipped_copies: number; latest_ms: number | null }[];
  index: { sessions: number; records: number; latest_ms: number | null; duplicate_events: number | null } | null;
  index_error: boolean;
  import_error: boolean;
};
type Results = Partial<Record<RequestLogSource, Snapshot | null>>;

const text = {
  zh: {
    title: "本地数据源诊断", check: "检查全部", rescan: "重新扫描", folder: "打开目录",
    hint: "检查只读取目录信息和本机索引。重新扫描会导入新增记录。会话与记录数包含历史数据。",
    privacy: "导出仅含来源、状态和数量，已排除目录、账号、时间与日志内容。",
    export: "导出脱敏报告", saved: "已保存", failed: "操作失败，请重试", checking: "正在检查",
    error: "检查失败", absent: "未找到来源", history: "仅有历史记录", empty: "暂无记录",
    ready: "已有记录", blocked: "部分路径不可读", indexError: "索引读取失败", importError: "增量导入失败",
    sessions: "会话", records: "记录", latest: "最近用量", files: "日志文件", modified: "最近写入",
    duplicate: "重复事件", copies: "跳过副本", missing: "未找到", rescanHint: "完成一次本机请求后重新扫描。",
    sourceHint: "检查客户端的会话目录和自定义配置。", pi: "Pi 仅统计本机用量，缺少耗时的记录不显示速度。",
  },
  en: {
    title: "Local source diagnostics", check: "Check all", rescan: "Rescan", folder: "Open folder",
    hint: "Checks read folder metadata and the local index. Rescanning imports new records. Counts include history.",
    privacy: "Exports include sources, states and counts only. Paths, accounts, timestamps and log contents are excluded.",
    export: "Export redacted report", saved: "Saved", failed: "Action failed. Try again.", checking: "Checking",
    error: "Check failed", absent: "Source missing", history: "History only", empty: "No records",
    ready: "Records found", blocked: "Some paths unreadable", indexError: "Index unavailable", importError: "Import failed",
    sessions: "Sessions", records: "Records", latest: "Last usage", files: "Log files", modified: "Last write",
    duplicate: "Duplicate events", copies: "Skipped copies", missing: "Missing", rescanHint: "Complete a local request, then rescan.",
    sourceHint: "Check the client's session folder and any custom home.", pi: "Pi usage is local. Records without timing have no speed.",
  },
};

export function diagnosticStatus(row: Snapshot | null) {
  if (!row) return "error";
  if (row.import_error) return "importError";
  if (row.index_error) return "indexError";
  if (row.roots.some(r => r.unreadable)) return "blocked";
  if (!row.roots.some(r => r.present)) return row.index?.records ? "history" : "absent";
  return row.index?.records ? "ready" : "empty";
}

// Allowlist fields and source IDs. A new IPC field can never leak into a support report.
export function diagnosticReport(results: Results, locale: keyof typeof text) {
  const labels = text[locale];
  const lines = ["# AgentHUD · " + labels.title, ""];
  for (const id of LOG_SOURCES) {
    const row = results[id];
    if (row === undefined) continue;
    const counts = row?.index;
    lines.push("## " + sourceLabel(id) + " · " + labels[diagnosticStatus(row)]);
    if (counts) {
      lines.push("- " + labels.sessions + " " + counts.sessions + " · " + labels.records + " " + counts.records);
      if (counts.duplicate_events != null) lines.push("- " + labels.duplicate + " " + counts.duplicate_events);
    }
    for (const root of row?.roots ?? []) {
      if (root.files != null) lines.push("- " + labels.files + " " + root.files + " · " + labels.copies + " " + root.skipped_copies);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function SourceDiagnostics() {
  const { locale } = useI18n();
  const labels = text[locale];
  const [results, setResults] = useState<Results>({});
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState<"failed" | "saved">();
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  const check = async (target?: RequestLogSource) => {
    const token = ++generation.current;
    setFeedback(undefined);
    if (!target) setResults({});
    // One source at a time. Closing the section cancels the remaining probes.
    for (const source of target ? [target] : LOG_SOURCES) {
      setBusy(source);
      const value = await invoke<Snapshot>("inspect_usage_source", { source, rescan: !!target }).catch(() => null);
      if (generation.current !== token) return;
      setResults(prev => ({ ...prev, [source]: value }));
    }
    setBusy("");
  };
  const stamp = (ms: number) => new Date(ms).toLocaleString(locale);
  const count = Object.keys(results).length;
  return <details className="db-diagnostics" onToggle={e => {
    if (e.target !== e.currentTarget) return;
    if (e.currentTarget.open) void check();
    else { generation.current++; setResults({}); setBusy(""); }
  }}>
    <summary>{labels.title}</summary>
    <p className="db-set-note">{labels.hint}</p>
    <div className="db-compare__links">
      <button type="button" className="db-btn db-btn--sm" disabled={!!busy} onClick={() => void check()}>{labels.check}</button>
      <button type="button" className="db-linkbtn" disabled={!!busy || !count} onClick={async () => {
        const token = ++generation.current;
        setBusy("save"); setFeedback(undefined);
        try {
          await saveReport(diagnosticReport(results, locale), "AgentHUD-sources-" + Date.now() + ".md");
          if (token === generation.current) setFeedback("saved");
        } catch { if (token === generation.current) setFeedback("failed"); }
        finally { if (token === generation.current) setBusy(""); }
      }}>{labels.export}</button>
      <span role="status">{busy && busy !== "save" ? labels.checking + " · " + sourceLabel(busy) :
        feedback ? labels[feedback] : ""}</span>
    </div>
    <p className="db-set-note">{labels.privacy}</p>
    {LOG_SOURCES.map(id => {
      const row = results[id];
      if (row === undefined) return null;
      const state = diagnosticStatus(row);
      const stats = row?.index;
      return <details key={id} className="db-diagnostics__item">
        <summary><strong>{sourceLabel(id)}</strong>
          <span data-state={state}>{labels[state]}</span>
          {stats && <small>{labels.sessions} {stats.sessions.toLocaleString(locale)} · {labels.records} {stats.records.toLocaleString(locale)}</small>}
        </summary>
        {stats?.latest_ms != null && <p>{labels.latest} · {stamp(stats.latest_ms)}</p>}
        {stats?.duplicate_events != null && <p>{labels.duplicate} · {stats.duplicate_events}</p>}
        {id === "pi" && <p>{labels.pi}</p>}
        {state === "empty" && <p>{labels.rescanHint}</p>}
        {(state === "absent" || state === "history") && <p>{labels.sourceHint}</p>}
        {row?.roots.map(root => <div key={root.path} className="db-diagnostics__path">
          <code>{root.path}</code>
          <div className="db-compare__links">
            {root.unreadable ? labels.blocked : !root.present ? labels.missing :
              <button type="button" className="db-linkbtn" onClick={() => {
                setFeedback(undefined);
                void invoke("open_usage_folder", { source: id, path: root.path }).catch(() => setFeedback("failed"));
              }}>{labels.folder}</button>}
            {root.files != null && <span>{labels.files} {root.files} · {labels.copies} {root.skipped_copies}</span>}
            {root.latest_ms != null && <span>{labels.modified} · {stamp(root.latest_ms)}</span>}
          </div>
        </div>)}
        <button type="button" className="db-btn db-btn--sm" disabled={!!busy}
          onClick={() => void check(id)}>{labels.rescan}</button>
      </details>;
    })}
  </details>;
}
