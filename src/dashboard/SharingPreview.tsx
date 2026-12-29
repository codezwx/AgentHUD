import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { OfficeTaskLine } from "../speed/OfficeBoard";
import { taskText } from "../speed/network";
import type { OfficeTask, SpeedDevice } from "../speed/types";
import "./sharingPreview.css";

type Props = { sharing?: boolean; details?: boolean };
type Counts = NonNullable<SpeedDevice["taskCounts"]>;

export function SharingPreview({ sharing, details }: Props) {
  const zh = useI18n().locale === "zh";
  const [open, setOpen] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    const hide = () => { if (document.hidden) setOpen(false); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [open]);
  return <div className="db-sharing-preview">
    <button type="button" className="db-linkbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? (zh ? "收起预览" : "Close preview") : (zh ? "本机共享预览" : "Preview local sharing")}
    </button>
    {open && <Preview key={revision} zh={zh} sharing={sharing} details={details}
      reload={() => refresh(n => n + 1)} />}
  </div>;
}

function Preview({ zh, sharing, details, reload }: Props & { zh: boolean; reload: () => void }) {
  const t = (cn: string, en: string) => zh ? cn : en;
  const [counts, setCounts] = useState<Counts | null>();
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState(false);
  useEffect(() => {
    let current = true;
    void invoke<Counts | null>("preview_task_counts").then(
      value => { if (current) setCounts(value); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, []);
  const mode = sharing == null ? t("尚未确认", "Unknown")
    : !sharing ? t("任务共享已关闭", "Task sharing off")
    : details ? t("计数和明细已开启", "Counts and details enabled")
    : t("仅开启计数", "Counts only");
  return <section aria-label={t("本机共享预览", "Preview local sharing")}>
    <div className="db-preview-head">
      <strong>{t("当前设置", "Current setting")} · {mode}</strong>
      <button type="button" className="db-linkbtn" onClick={reload} disabled={!failed && counts === undefined}>
        {t("刷新预览", "Refresh preview")}
      </button>
    </div>
    <p>{t("仅从本机读取近 5 分钟的快照。预览不会上传数据或更改共享设置。双方开启对应选项后，对方才可接收。",
      "Local snapshot of the last 5 minutes. Previewing never uploads data or changes settings. Both devices must opt in to each level.")}</p>
    <strong>{t("共享任务状态", "Task status")}</strong>
    <div role="status" className="db-preview-counts">
      {failed ? t("计数读取失败，请确认已重启新版客户端后重试。", "Could not read counts. Restart the updated client and retry.")
        : counts === undefined ? t("正在读取…", "Loading…")
        : counts === null ? t("暂无可采样的会话", "No sessions available to sample") : taskText(counts, zh)}
    </div>
    <p>{t("最多采样 32 个 Codex 和 Claude 会话，只共享这四项数量。", "Up to 32 Codex and Claude sessions. Only these four counts are shared.")}</p>
    <button type="button" className="db-linkbtn" aria-expanded={show} onClick={() => setShow(!show)}>
      {show ? t("隐藏项目明细", "Hide project details") : t("预览项目明细（含文件夹名）", "Preview details including folder names")}
    </button>
    {show && <DetailPreview zh={zh} />}
  </section>;
}

function DetailPreview({ zh }: { zh: boolean }) {
  const [rows, setRows] = useState<OfficeTask[] | null>();
  useEffect(() => {
    let current = true;
    void invoke<OfficeTask[]>("get_office_tasks").then(
      value => { if (current) setRows(value); },
      () => { if (current) setRows(null); },
    );
    return () => { current = false; };
  }, []);
  return <>
    <p>{zh ? "最多显示 12 项主会话，涵盖多个平台。只显示平台、项目文件夹名、估算时长和状态，不包含完整路径或对话。"
      : "Up to 12 recent main sessions across providers. Platform, folder name, estimated duration and state only. No full paths or messages."}</p>
    <div className="db-preview-rows" role="status">
      {rows === undefined ? (zh ? "正在读取…" : "Loading…")
        : rows === null ? (zh ? "明细读取失败，请收起后重试。" : "Details unavailable. Close and retry.")
        : !rows.length ? (zh ? "近 5 分钟无项目明细" : "No details in the last 5 minutes")
        : rows.map((row, i) => <OfficeTaskLine key={i} row={row} zh={zh} />)}
    </div>
  </>;
}
