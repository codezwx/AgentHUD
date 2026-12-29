import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useI18n } from "../../i18n";
import { networkLabel, taskText } from "../../speed/network";
import type { SpeedDevice } from "../../speed/types";
import { Card } from "../primitives";
import "./taskCenter.css";

type Device = { id: string; name: string; sessions: number; streams: number;
  taskCounts: NonNullable<SpeedDevice["taskCounts"]> };
type Board = { status: string; devices: Device[] };

export function orderedDevices(board: Board, attention: boolean) {
  if (board.status !== "ws" && board.status !== "http") return [];
  return board.devices.filter(d => !attention || d.taskCounts.waiting || d.taskCounts.errors)
    .sort((a,b) => b.taskCounts.waiting - a.taskCounts.waiting || b.taskCounts.errors - a.taskCounts.errors ||
      b.sessions - a.sessions || a.id.localeCompare(b.id));
}

export function RemoteTaskBoard({ direct = false }: { direct?: boolean }) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";
  const [board, setBoard] = useState<Board | null>();
  const [attention, setAttention] = useState(false);
  useEffect(() => {
    let timer: number | undefined, revision = 0, alive = true;
    async function load(version: number) {
      if (!alive || document.hidden || version !== revision) return;
      const next = await invoke<Board | null>("get_remote_task_board").catch(() => null);
      if (!alive || document.hidden || version !== revision) return;
      setBoard(next);
      if (next || direct) timer = window.setTimeout(() => void load(version), next ? 2000 : 15000);
    }
    const reset = () => {
      window.clearTimeout(timer);
      setBoard(undefined);
      void load(++revision);
    };
    const stop = listen("zbar://speed-hud-config", reset).catch(() => undefined);
    document.addEventListener("visibilitychange", reset);
    reset();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", reset);
      void stop.then(off => off?.());
    };
  }, [direct]);
  const title = zh ? "远端任务 · 近 5 分钟" : "Remote tasks · Last 5 minutes";
  if (!board) return direct ? <Card title={title}><p className="db-set-note" role="status">
    {board === undefined ? t("common.loading") : zh
      ? "当前无法读取任务共享状态。请检查桌面速度悬浮窗的共享设置和客户端版本。"
      : "Task sharing is unavailable. Check your speed HUD settings and client version."}
  </p></Card> : null;
  const rows = orderedDevices(board, attention);
  return <Card title={title}
    sub={networkLabel(board.status,zh) + (zh ? " · 每台设备最多 32 个近期会话，按设备分别统计，未计入本机账本。" :
      " · Up to 32 recent sessions per device. Excluded from local totals.")}
    action={<button className="db-btn" type="button" aria-pressed={attention} onClick={() => setAttention(!attention)}>
      {attention ? (zh ? "显示全部" : "Show all") : (zh ? "只看等待和出错" : "Waiting or errors")}
    </button>}>
    {!rows.length && <p className="db-set-note">{attention && (board.status === "ws" || board.status === "http") && board.devices.length ?
      (zh ? "所选设备暂时没有等待或出错的任务。" : "No waiting or failed tasks.") : <>
        {t("speedHud.liveTasksNone")} {zh
          ? "请在另一台设备开启「多设备实时速度」和「共享任务状态」，并在本机的统计范围中包含它。"
          : "Enable live speed and task sharing on the other device and include it in this device’s scope."}
      </>}</p>}
    {rows.map(d => <div key={d.id} className="db-center__row">
      <div className="db-center__head">
        <strong>{d.name || d.id.slice(0,8)}</strong>
        <span>{zh ? "活跃会话 " : "Active sessions "}{d.sessions} · {zh ? "并发 " : "Streams "}{d.streams}</span>
        <span data-status={d.taskCounts.errors ? "error" : d.taskCounts.waiting ? "waiting" : "idle"}>
          {taskText(d.taskCounts,zh)}
        </span>
      </div>
    </div>)}
  </Card>;
}
