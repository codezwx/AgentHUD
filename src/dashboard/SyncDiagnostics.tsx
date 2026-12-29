import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import type { DeviceInfo } from "../types";
import { Card } from "./primitives";
import { SharingPreview } from "./SharingPreview";
import "./syncDiagnostics.css";

type Features = {
  serverRevision: number;
  syncProtocol: number;
  liveProtocol: number;
  websocket: boolean;
  taskCounts: boolean | null;
  taskRows: boolean | null;
};
type Report = { status: string; knownRevision: number; capabilities: Features | null };
type Peer = { id: string; included: boolean; protocol: number | null; counts: boolean; details: boolean };
type Live = { status: string; ageMs: number | null; sharing: boolean; details: boolean; peers: Peer[] };
type Props = { devices: DeviceInfo[] | null; localId: string; paused: boolean };
type Tone = "good" | "warn" | "muted";

export function compatibility(report: Report, zh: boolean): [Tone, string, string] {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const c = report.capabilities;
  const hints: Record<string, string> = {
    unreported: t(
      "未找到版本接口。若服务端尚未升级，请更新 app.py 和 live_speed.py 并重启服务后再检测。",
      "Version endpoint not found. Update app.py and live_speed.py and restart the service to enable reporting.",
    ),
    unauthorized: t("设备授权失效，请检查设备注册。", "Device authorization failed. Check registration."),
    busy: t("服务繁忙，请稍后重试。", "Server is busy. Try again later."),
    identity: t(
      "返回的设备身份不一致，请核对服务器地址。",
      "Unexpected device identity. Check the server address.",
    ),
    offline: t(
      "版本请求未连通，请检查网络和服务器地址。",
      "Version check failed. Check the network and server address.",
    ),
    invalid: t(
      "响应格式异常。请检查服务端文件和反向代理配置。",
      "Unexpected response. Check the server files and reverse proxy.",
    ),
    http: t(
      "诊断接口请求失败，请检查服务端和反向代理。",
      "Endpoint error. Check the server and reverse proxy.",
    ),
  };
  if (!c)
    return [
      report.status === "unreported" ? "muted" : "warn",
      report.status === "unreported"
        ? t("未上报版本", "Version not reported")
        : t("检测未完成", "Check incomplete"),
      hints[report.status] ??
        t("请确认客户端已更新并重启。", "Check that the client has been updated and restarted."),
    ];
  if (c.liveProtocol > 1)
    return [
      "warn",
      t("实时协议不匹配", "Live protocol mismatch"),
      t("请检查客户端是否需要升级。", "Check for a compatible client update."),
    ];
  if (
    c.serverRevision < report.knownRevision ||
    c.syncProtocol < 15 ||
    !c.liveProtocol ||
    c.taskCounts === false ||
    c.taskRows === false
  )
    return [
      "warn",
      t("部分功能受限", "Limited support"),
      t(
        "请检查 app.py、db.py 和 live_speed.py 是否配套，并在更新后重启服务。",
        "Check that app.py, db.py and live_speed.py are in sync. Restart after updating.",
      ),
    ];
  if (c.taskCounts == null || c.taskRows == null)
    return [
      "warn",
      t("部分能力未上报", "Partial report"),
      t("请核对 live_speed.py 是否已更新并重启服务。", "Check live_speed.py and restart the service."),
    ];
  if (!c.websocket)
    return [
      "warn",
      t("仅 HTTP", "HTTP only"),
      t(
        "实时速度可通过 HTTP 传输。请检查服务启动方式及 WebSocket 依赖。",
        "Live speed can use HTTP. Check the server launch mode and WebSocket dependencies.",
      ),
    ];
  return [
    "good",
    t("协议兼容", "Compatible"),
    c.serverRevision > report.knownRevision
      ? t("服务端修订号高于本客户端已知版本。", "Server revision is newer than this client recognizes.")
      : "",
  ];
}

export function SyncDiagnostics({ devices, localId, paused }: Props) {
  const zh = useI18n().locale === "zh";
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const [retry, request] = useState(0);
  const [report, setReport] = useState<Report>();
  const [live, setLive] = useState<Live & { receivedAt: number | null }>();
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (paused) return;
    let disposed = false,
      started = false;
    setReport(undefined);
    async function check() {
      if (document.hidden || disposed || started) return;
      started = true;
      const data = await invoke<Report>("sync_server_diagnostics").catch(() => null);
      if (!disposed) {
        setReport(data ?? { status: "client", knownRevision: 0, capabilities: null });
        setTime(Date.now());
      }
    }
    void check();
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", check);
    };
  }, [retry, paused, localId]);
  useEffect(() => {
    if (paused) return;
    let timer = 0,
      revision = 0;
    async function update() {
      const seq = ++revision;
      clearTimeout(timer);
      if (document.hidden) {
        setLive(undefined);
        return;
      }
      const next = await invoke<Live>("sync_live_diagnostics").catch(() => null);
      if (seq !== revision) return;
      setLive(
        next ? { ...next, receivedAt: next.ageMs == null ? null : Date.now() - next.ageMs } : undefined,
      );
      timer = window.setTimeout(update, next ? 3000 : 12000);
    }
    void update();
    document.addEventListener("visibilitychange", update);
    return () => {
      revision++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [paused, localId, retry]);

  const title = tr("同步服务端与兼容性", "Sync server & compatibility");
  if (paused)
    return (
      <Card title={title}>
        <p className="db-set-note">
          {tr("同步已暂停，恢复后自动检测。", "Checks resume when sync is enabled.")}
        </p>
      </Card>
    );
  const c = report?.capabilities;
  const [tone, summary, hint] = report
    ? compatibility(report, zh)
    : ["muted", tr("正在检测…", "Checking…"), ""];
  const connected = live?.status === "ws" || live?.status === "http";
  const peers = connected && live ? live.peers : [];
  const known = devices?.filter((d) => d.device_id !== localId);
  const names = new Map(known?.map((d) => [d.device_id, d.device_name]));
  const total = new Set([...names.keys(), ...peers.map((p) => p.id)]).size;
  const transport: Record<string, string> = {
    ws: "WebSocket",
    http: "HTTP",
    connecting: tr("连接中", "Connecting"),
    disabled: tr("本机未开启", "Disabled locally"),
    offline: tr("实时连接离线", "Offline"),
    unauthorized: tr("设备授权失效", "Unauthorized"),
    unsupported: tr("服务端不支持", "Unsupported"),
  };
  const local = devices?.find((d) => d.device_id === localId);
  const history = (local?.record_count ?? 0) > 0 && report?.status === "unreported";
  const liveHint = () => {
    if (!live) return "";
    switch (live.status) {
      case "disabled":
        return tr(
          "请在设置 → 桌面速度悬浮窗开启多设备实时速度。",
          "Enable live speed in Settings → Desktop speed overlay.",
        );
      case "offline":
        return tr(
          "实时连接已中断，请检查网络及服务端进程。",
          "Live connection lost. Check the network and service.",
        );
      case "unsupported":
        return tr(
          "实时接口不可用，请核对服务端文件和代理路由。",
          "Live API unavailable. Check server files and proxy routes.",
        );
      case "unauthorized":
        return tr(
          "实时连接鉴权失败，请检查设备注册。",
          "Live authentication failed. Check device registration.",
        );
      case "connecting":
        return tr("正在等待实时连接。", "Waiting for a live connection.");
    }
    if (!peers.length)
      return tr(
        "暂无其他实时在线设备。请在另一台设备连接同一服务器并开启多设备实时速度。",
        "No live peers. Connect another device to this server and enable live speed.",
      );
    if (!peers.some((p) => p.included))
      return tr(
        "在线设备均未纳入接收范围。请检查桌面速度悬浮窗的统计范围。",
        "All peers are excluded. Check the scope in Desktop speed overlay.",
      );
    if (!live.sharing)
      return tr(
        "请在设置 → 桌面速度悬浮窗开启共享任务状态。",
        "Enable task status sharing in Settings → Desktop speed overlay.",
      );
    return tr(
      "共享需两台设备分别开启，且接收范围包含对方。",
      "Both sides must enable sharing and include the peer in scope.",
    );
  };
  const features: [string, boolean | null | undefined, string][] = [
    [
      tr("普通数据同步", "Data sync"),
      c ? c.syncProtocol >= 2 : history ? true : null,
      c
        ? "v" + c.syncProtocol
        : history
          ? tr("已有本机同步记录", "Local records found")
          : local && report?.status === "unreported"
            ? tr("设备鉴权正常", "Device authenticated")
            : "",
    ],
    [
      "WebSocket",
      live?.status === "ws" ? true : c?.websocket,
      live?.status === "ws"
        ? tr("已连接", "Connected")
        : live?.status === "http"
          ? tr("使用 HTTP", "Using HTTP")
          : "",
    ],
    [
      tr("跨设备办公室", "Shared office"),
      c ? c.liveProtocol === 1 : connected ? true : null,
      c ? "v" + c.liveProtocol : connected ? tr("实时已连接", "Live connected") : "",
    ],
    [
      tr("共享任务状态", "Task status"),
      peers.some((p) => p.counts) ? true : c?.taskCounts,
      live
        ? live.sharing
          ? tr("本机已开启", "Enabled locally")
          : tr("本机未开启", "Disabled locally")
        : "",
    ],
    [
      tr("共享办公室项目明细", "Project details"),
      peers.some((p) => p.details) ? true : c?.taskRows,
      live
        ? live.details
          ? tr("本机已开启", "Enabled locally")
          : tr("本机未开启", "Disabled locally")
        : "",
    ],
  ];
  return (
    <Card
      title={title}
      className="db-diagnostic"
      sub={tr(
        "服务端修订号独立于客户端版本。最新参考值随客户端更新。",
        "Server revisions are separate from app releases. The reference revision ships with the client.",
      )}
      action={
        <button className="db-btn" disabled={!report} onClick={() => request((n) => n + 1)}>
          {tr("重新检测", "Check again")}
        </button>
      }
    >
      <div className="sync-check-top" role="status">
        <strong data-tone={tone}>{summary}</strong>
        {report && (
          <small>
            {tr("检测于 ", "Checked ")}
            {new Date(time).toLocaleTimeString()}
          </small>
        )}
      </div>
      <dl className="sync-check-kpis">
        <div>
          <dt>{tr("服务端版本", "Server revision")}</dt>
          <dd>{c ? "R" + c.serverRevision : "—"}</dd>
        </div>
        <div>
          <dt>{tr("客户端已知最新", "Latest known")}</dt>
          <dd>{report?.knownRevision ? "R" + report.knownRevision : "—"}</dd>
        </div>
        <div>
          <dt>{tr("在线远端设备", "Online peers")}</dt>
          <dd>
            {connected ? peers.length : "—"} / {known ? total : "—"}
          </dd>
        </div>
        <div>
          <dt>{tr("实时连接", "Live connection")}</dt>
          <dd>{live ? (transport[live.status] ?? "—") : "—"}</dd>
        </div>
      </dl>
      {hint && <p className="db-set-note">{hint}</p>}
      {live?.status === "http" && c?.websocket && (
        <p className="db-set-note">
          {tr(
            "服务端支持 WebSocket，当前回退到 HTTP。若持续如此，请检查反向代理是否允许 WebSocket 升级。",
            "Server supports WebSocket. If HTTP fallback persists, check proxy upgrade headers.",
          )}
        </p>
      )}
      <div className="sync-check-list">
        {features.map(([name, supported, note]) => (
          <div key={name}>
            <span>{name}</span>
            <small>{note}</small>
            <b data-tone={supported == null ? "muted" : supported ? "good" : "warn"}>
              {supported == null
                ? tr("未确认", "Unknown")
                : supported
                  ? tr("支持", "Supported")
                  : tr("不支持", "Unsupported")}
            </b>
          </div>
        ))}
      </div>
      <p className="db-set-note">
        {live?.receivedAt != null &&
          tr("最近实时响应 ", "Last live response ") +
            new Date(live.receivedAt).toLocaleTimeString() +
            " · "}
        {liveHint()}
      </p>
      <SharingPreview sharing={live?.sharing} details={live?.details} />
      {peers.length > 0 && (
        <div className="sync-check-list">
          {peers.map((p, i) => (
            <div key={p.id}>
              <span>{names.get(p.id) || tr("设备 ", "Device ") + (i + 1)}</span>
              <small>
                {p.protocol === 1
                  ? tr("客户端兼容", "Compatible client")
                  : p.protocol
                    ? tr("请核对客户端协议", "Check client protocol")
                    : tr("客户端版本未上报", "Client version unknown")}
              </small>
              <b>
                {!p.included
                  ? tr("未纳入范围", "Excluded")
                  : p.details
                    ? tr("已收到明细", "Details received")
                    : p.counts
                      ? tr("已收到计数", "Counts received")
                      : tr("仅实时速度", "Live speed only")}
              </b>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
