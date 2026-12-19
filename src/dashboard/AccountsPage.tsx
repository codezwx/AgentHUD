/**
 * 凭证与账号管理页（主窗口第七页）：各 Agent 源账号凭证的统一查看与管理。
 *
 * 三个区块：
 * ① ZCode 账号——复用 accounts.rs 的快照体系（与设置页 AccountsCard 同一批
 *    invoke 命令：list/capture/switch/rename/remove，不重复造后端）。展示
 *    快照表（账号名 / 登录 Provider / 捕获更新时间）+ 当前登录标记
 *    （is_current 由后端按实时指纹回填）；操作含手动捕获、行内重命名、
 *    切换登录与删除快照——后两者是危险操作，全部走确认弹层（db-confirm，
 *    切换后果文案与设置页 AccountsCard 逐字一致：退出并重启 ZCode / 自动
 *    备份 / 失败回滚；删除只清本应用快照）。切换 / 删除期间按钮 busy 防重。
 *    表格下方为自动切换区（自悬浮窗 AccountsCard 迁入）：额度用满无人值守
 *    开关 + 卡头「智能切换」（pickAutoSwitchTarget 挑选 + 确认弹层）+ 最近
 *    一次自动切换记录；各账号额度经 account_quotas 命令自拉（主窗口无
 *    DataCache），仅智能切换时查询，账号变化时作废。
 * ② 手动凭证——本应用保存的各服务凭证（~/.agenthud/credentials/）的增删改，
 *    与悬浮窗的录入入口同一套服务清单、同一份表单内核；独立组件
 *    ManualCredentialsSection，自管列表与弹层，增删改后广播 credentials-changed。
 * ③ 其他源凭证一览——新命令 fetch_credential_overview 聚合各源 CLI 落在
 *    本机的登录/凭证文件静态信息（源 / 账号标识 / 凭证类型 / 文件路径 /
 *    修改时间 / 是否存在），纯只读：后端保证不返回任何凭证明文，本页也不
 *    做任何主动联网校验；单源失败只标红该源，不阻塞其他源。
 *
 * 数据获取与 SyncPage 同款纪律：本页自管数据 + refreshAll 带请求序号守卫
 * （loadReqId，旧响应不覆盖新请求），不自动轮询（后端 60s 自动捕获有事件
 * 推送，见下方监听）。两个数据源各自独立容错：账号列表 / 凭证概览一个失败
 * 不拖垮另一个，失败且无数据的那块在卡内走 AlertBanner + 重试；两者同时
 * 失败且无任何数据才落整页 db-errorstate 错误重试态。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useI18n, type TFn } from "../i18n";
import { AlertBanner } from "../layout";
import { Card, PageTitleWithDesc, Skeleton } from "./primitives";
import { ManualCredentialsSection } from "./ManualCredentialsSection";
import { RefreshIcon } from "./icons";
import { ToggleSwitch } from "./settings/controls";
import type {
  AccountMeta,
  AccountQuotaEntry,
  AccountsState,
  CredentialSourceOverview,
} from "../types";
import {
  accountQuotas,
  captureAccount,
  fetchCredentialOverview,
  listAccounts,
  removeAccount,
  renameAccount,
  switchAccount,
} from "../api";
import {
  pickAutoSwitchTarget,
  readAutoSwitchEnabled,
  readAutoSwitchLog,
  writeAutoSwitchEnabled,
  type AutoSwitchLogEntry,
  type AutoSwitchPick,
} from "../autoSwitch";

/** 后端「ZCode 换账号自动捕获」事件（accounts.rs 的 spawn_auto_capture 每
 * 60s 轮询，捕获到新登录时广播）：打开着的本页立即刷新账号列表，与设置页
 * AccountsCard 同款监听（payload 不用，只当刷新信号）。 */
const ACCOUNTS_AUTO_CAPTURED_EVENT = "zbar://accounts-auto-captured";

/** 自动切换完成事件（autoSwitch.ts 的 AUTO_SWITCH_DONE_EVENT）是悬浮窗内
 *  的同窗 window 事件：无人值守触发时 DataCache 在悬浮窗写完日志后
 *  window.dispatchEvent，主窗口监听不到——本页刻意不挂监听（挂了也收不
 *  到）；最近一次切换日志（zbar-auto-switch-log）靠重进本页（组件重挂载
 *  重读 localStorage）与本页刷新/操作后的重读保持更新。 */

/** 源 id → 品牌名（品牌名不翻译，沿 en.ts 头注释的口径；顺序即展示顺序，
 *  与后端 credential_overview 的返回顺序一致；kimi = Kimi Code CLI，与
 *  agentVisibility.ts SOURCE_META 等全站品牌元数据同字面） */
const SOURCE_NAMES: Record<string, string> = {
  codex: "Codex",
  claude: "Claude",
  gemini: "Gemini",
  grok: "Grok",
  kimi: "Kimi Code",
  opencode: "OpenCode",
  minimax: "MiniMax",
  dsh: "DSH",
};

/** 相对当前时间的友好描述（词条复用 dashboard.sync.* 的时间词组，两侧
 * 语义通用，不为本页重复造词） */
function timeAgo(t: TFn, ms: number | null | undefined): string {
  if (!ms) return t("dashboard.sync.never");
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60000);
  if (min < 1) return t("dashboard.sync.justNow");
  if (min < 60) return t("dashboard.sync.minAgo", { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("dashboard.sync.hourAgo", { n: hr });
  return t("dashboard.sync.dayAgo", { n: Math.floor(hr / 24) });
}

/** 本地时区绝对时间（YYYY-MM-DD HH:mm），用于时间列 title 悬停 */
function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
    d.getHours()
  )}:${p(d.getMinutes())}`;
}

/** 确认弹层状态（切换登录 / 删除快照两种危险操作 + 智能切换确认共用一个
 *  弹层形态；auto 携带 pick 供理由展示，account 为切换命令要的快照元信息） */
type ConfirmState =
  | { kind: "switch"; account: AccountMeta }
  | { kind: "delete"; account: AccountMeta }
  | { kind: "auto"; pick: AutoSwitchPick; account: AccountMeta; expected?: string };

/** 凭证类型 kind → 词条键（oauth / apiKey / unknown 之外的值按 unknown 兜底） */
function kindLabelKey(kind: string) {
  if (kind === "oauth") return "dashboard.accounts.kindOauth" as const;
  if (kind === "apiKey") return "dashboard.accounts.kindApiKey" as const;
  return "dashboard.accounts.kindUnknown" as const;
}

export function AccountsPage() {
  const { t } = useI18n();

  // ---- 数据（两块各自独立容错）----
  const [accounts, setAccounts] = useState<AccountsState | null>(null);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [overview, setOverview] = useState<CredentialSourceOverview[] | null>(
    null
  );
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const overviewReq = useRef(0);
  const eventTimer = useRef<number | undefined>(undefined);

  // ---- 操作状态 ----
  const [capturing, setCapturing] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [renamingBusy, setRenamingBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);

  /** 请求序号守卫（照 SyncPage / ReportPanel 的 loadReqId 先例）：快速连点
   *  刷新时旧请求的响应不再写 state，防止旧数据覆盖新一轮结果 */
  const loadReqId = useRef(0);

  // ---- 行内重命名（编辑中的快照 id + 草稿；Enter 提交 / Esc 取消）----
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // ---- 弹层 ----
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  // ---- 自动切换（无人值守开关 + 智能挑选，自悬浮窗 AccountsCard 迁入）----
  // 开关：localStorage 持久化（zbar-auto-switch），悬浮窗 DataCache 的触发
  // 检查每轮现读，本页改完即时生效
  const [autoEnabled, setAutoEnabled] = useState(() => readAutoSwitchEnabled());
  // 最近一次自动切换记录（悬浮窗 DataCache 写入；挂载与每次 refreshAll 重读，
  // 事件监听收不到，见文件顶部 AUTO_SWITCH_DONE_EVENT 注释）
  const [autoLog, setAutoLog] = useState<AutoSwitchLogEntry | null>(() =>
    readAutoSwitchLog()
  );
  // 额度仅供智能切换使用。缓存限于当前页面、当前快照列表和一分钟内的完整结果。
  const quotaCache = useRef<{
    owner: AccountsState; entries: AccountQuotaEntry[]; at: number;
  } | null>(null);
  const pickReq = useRef(0);
  const [picking, setPicking] = useState(false);

  /** Linux 的切换事务（进程退出/重启）后端未实现：开关禁用并提示（照
   *  AccountsCard 的同名判定） */
  const isLinux =
    typeof navigator !== "undefined" && /linux/i.test(navigator.userAgent);

  /** 额度挑选或任一写操作进行中：禁用全部行内操作与捕获键（防并发写快照目录） */
  const busy =
    picking || capturing || switchingId !== null || deletingId !== null || renamingBusy;

  /** 页头轻提示（短暂展示后自动消失，照 SyncPage 的 flash 模式） */
  function showFlash(msg: string, ms = 2500) {
    setFlash(msg);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), ms);
  }

  const invalidatePick = useCallback(() => {
    pickReq.current++;
    quotaCache.current = null;
    setPicking(false);
    setConfirm(null);
  }, []);

  // ZCode 快照变化不影响其他 CLI 的凭证概览。两路各自维护请求版本。
  const refreshAccounts = useCallback(async () => {
    window.clearTimeout(eventTimer.current);
    const reqId = ++loadReqId.current;
    invalidatePick();
    setRefreshing(true);
    setAutoLog(readAutoSwitchLog());
    try {
      const next = await listAccounts();
      if (reqId !== loadReqId.current) return;
      setAccounts(next);
      setAccountsError(null);
    } catch (e) {
      if (reqId !== loadReqId.current) return;
      setAccounts(null);
      setAccountsError(String(e));
    } finally {
      if (reqId === loadReqId.current) setRefreshing(false);
    }
  }, [invalidatePick]);

  const refreshOverview = useCallback(async () => {
    const reqId = ++overviewReq.current;
    setOverviewLoading(true);
    try {
      const next = await fetchCredentialOverview();
      if (reqId !== overviewReq.current) return;
      setOverview(next);
      setOverviewError(null);
    } catch (e) {
      if (reqId !== overviewReq.current) return;
      setOverview(null);
      setOverviewError(String(e));
    } finally {
      if (reqId === overviewReq.current) setOverviewLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setActionError(null);
    await Promise.all([refreshAccounts(), refreshOverview()]);
    setLoading(false);
  }, [refreshAccounts, refreshOverview]);

  useEffect(() => {
    void refreshAll();
    let cancelled = false;
    const changed = () => {
      if (cancelled) return;
      // 后端切换成功先广播再返回；本窗写操作的直接刷新会取消排队的重复读取。
      loadReqId.current++;
      invalidatePick();
      setRefreshing(true);
      window.clearTimeout(eventTimer.current);
      eventTimer.current = window.setTimeout(() => void refreshAccounts(), 80);
    };
    const subscriptions = [ACCOUNTS_AUTO_CAPTURED_EVENT, "zbar://account-changed"]
      .map(event => listen(event, changed).catch(() => null));
    return () => {
      cancelled = true;
      loadReqId.current++;
      overviewReq.current++;
      pickReq.current++;
      window.clearTimeout(eventTimer.current);
      window.clearTimeout(flashTimer.current);
      for (const listener of subscriptions) void listener.then(stop => stop?.()).catch(() => {});
    };
  }, [refreshAll, refreshAccounts, invalidatePick]);

  /** 手动捕获当前登录（同账号重复捕获为更新；成功后 flash 区分新建/更新） */
  async function handleCapture() {
    setCapturing(true);
    setActionError(null);
    try {
      const out = await captureAccount();
      showFlash(
        out.updated_existing
          ? t("dashboard.accounts.capturedUpdate")
          : t("dashboard.accounts.capturedNew")
      );
      await refreshAccounts();
    } catch (e) {
      setActionError(String(e));
    } finally {
      setCapturing(false);
    }
  }

  /** 切换登录（确认弹层后执行；成功 flash 在重启失败时追加手动打开提示，
   *  文案与 AccountsCard 一致） */
  async function handleSwitch(account: AccountMeta, expected?: string) {
    setSwitchingId(account.id);
    setActionError(null);
    try {
      const out = await switchAccount(account.id, expected);
      showFlash(
        out.zcode_relaunched
          ? t("dashboard.accounts.switched", { name: out.switched_to })
          : t("dashboard.accounts.switched", { name: out.switched_to }) +
              t("dashboard.accounts.relaunchFail")
      );
      setConfirm(null);
      await refreshAccounts();
    } catch (e) {
      setActionError(String(e));
      setConfirm(null);
      await refreshAccounts();
    } finally {
      setSwitchingId(null);
    }
  }

  /** 删除快照（确认弹层后执行；只删本应用快照文件，不影响 ZCode 登录） */
  async function handleDelete(account: AccountMeta) {
    setDeletingId(account.id);
    setActionError(null);
    try {
      await removeAccount(account.id);
      showFlash(t("dashboard.accounts.deleted", { name: account.display_name }));
      setConfirm(null);
      await refreshAccounts();
    } catch (e) {
      setActionError(String(e));
    } finally {
      setDeletingId(null);
    }
  }

  /** 行内重命名提交（32 字上限由后端再截断兜底；name_locked 置位后重捕获
   *  不再覆盖手动命名——语义见 accounts.rs 的 rename_account） */
  async function handleRenameCommit(id: string, name: string) {
    setRenamingBusy(true);
    setActionError(null);
    try {
      const version = loadReqId.current;
      const renamed = await renameAccount(id, name);
      setRenameId(null);
      showFlash(t("dashboard.accounts.renamed", { name: renamed.display_name }));
      if (!accounts || version !== loadReqId.current || refreshing ||
          !accounts.accounts.some(a => a.id === id && a.fingerprint === renamed.fingerprint)) {
        await refreshAccounts();
        return;
      }
      // rename_account 返回落盘元信息，当前登录标记仅由 list_accounts 提供。
      const next = { ...accounts, accounts: accounts.accounts.map(a =>
        a.id === id ? { ...renamed, is_current: a.is_current } : a
      ) };
      const cached = quotaCache.current;
      if (cached?.owner === accounts) {
        quotaCache.current = { ...cached, owner: next, entries: cached.entries.map(entry =>
          entry.id === id ? { ...entry, display_name: renamed.display_name } : entry
        ) };
      }
      setAccounts(next);
    } catch (e) {
      setActionError(String(e));
    } finally {
      setRenamingBusy(false);
    }
  }

  // ---- 区块①自动切换（自悬浮窗 AccountsCard 迁入）----
  /** 无人值守开关写入：localStorage 持久化（异常静默），悬浮窗 DataCache
   *  的触发检查每轮现读，改完即时生效 */
  function changeAutoEnabled(next: boolean) {
    setAutoEnabled(next);
    writeAutoSwitchEnabled(next);
  }

  /** 卡头「智能切换」：按 5h/周剩余挑最合适的其他账号，确认后走现有切换
   *  弹层链路（与 AccountsCard 的 handleAutoSwitch 同口径：数据未就绪 /
   *  单账号 / 无目标分别给引导提示，落 actionError） */
  async function handleAutoPick() {
    if (busy || refreshing) return;
    setActionError(null);
    if (!accounts || !accounts.accounts.length) {
      setActionError(t("dashboard.accounts.autoNoData"));
      return;
    }
    if (accounts.accounts.length === 1) {
      setActionError(t("dashboard.accounts.autoSingle"));
      return;
    }

    const request = ++pickReq.current;
    const cached = quotaCache.current;
    const now = Date.now();
    let entries: AccountQuotaEntry[];
    if (cached?.owner === accounts && now >= cached.at && now - cached.at < 60_000) {
      entries = cached.entries;
    } else {
      setPicking(true);
      try {
        entries = await accountQuotas();
        if (request !== pickReq.current) return;
      } catch {
        if (request === pickReq.current) setActionError(t("dashboard.accounts.autoNoData"));
        return;
      } finally {
        if (request === pickReq.current) setPicking(false);
      }
    }

    // 额度查询期间可能切换登录或重新捕获，不能把另一份快照的额度用于当前确认。
    const byId = new Map(accounts.accounts.map(account => [account.id, account]));
    const expected = accounts.current?.fingerprint;
    if (entries.length !== byId.size || new Set(entries.map(entry => entry.id)).size !== byId.size ||
        entries.some(entry => !entry.fingerprint || byId.get(entry.id)?.fingerprint !== entry.fingerprint ||
          entry.is_current !== (entry.fingerprint === expected))) {
      setActionError(t("dashboard.accounts.autoNoData"));
      void refreshAccounts();
      return;
    }
    if (entries !== cached?.entries && entries.every(entry => entry.quota?.hour5 && entry.quota.weekly && !entry.error)) {
      quotaCache.current = { owner: accounts, entries, at: Date.now() };
    }
    const pick = pickAutoSwitchTarget(entries);
    if (!pick) {
      setActionError(t("dashboard.accounts.autoNoTarget"));
      return;
    }
    // 额度条目按 id 找回快照元信息（切换命令以快照 id 为准；找不到说明
    // 额度数据与快照列表不一致，按无目标处理）
    const meta = byId.get(pick.entry.id);
    if (!meta || meta.is_current) {
      setActionError(t("dashboard.accounts.autoNoTarget"));
      return;
    }
    setConfirm({ kind: "auto", pick, account: meta, expected });
  }

  // ---- 派生状态 ----
  const current = accounts?.current ?? null;
  /** 当前登录匹配到的快照名（未捕获过该账号时 null → 显示未识别） */
  const currentName =
    accounts?.accounts.find((a) => a.id === current?.matched_snapshot_id)
      ?.display_name ?? null;
  /** 区块②副标题：检测到凭证的源数 / 总源数 */
  const foundCount =
    overview?.filter((o) => o.exists && o.error == null).length ?? 0;
  const overviewSub =
    overview != null
      ? t("dashboard.accounts.overviewSub", {
          count: foundCount,
          total: overview.length,
        })
      : undefined;
  /** 两块数据都取失败且无任何数据 → 整页错误重试态（照 SyncPage 的硬错误） */
  const hardError =
    !loading &&
    accounts == null &&
    overview == null &&
    accountsError != null &&
    overviewError != null;

  return (
    <div className="db-page db-acc-page">
      <header className="db-page__header">
        <PageTitleWithDesc title={t("dashboard.accounts")} desc={t("dashboard.accounts.desc")} />
        <div className="db-page__actions">
          {/* 操作反馈锚点（吸顶）：错误优先于成功提示；长错误截断、title 看全文 */}
          {actionError ? (
            <span className="db-acc__error" title={actionError}>
              {actionError}
            </span>
          ) : flash ? (
            <span className="db-acc__flash">{flash}</span>
          ) : null}
          <button
            type="button"
            className="db-btn"
            onClick={() => void refreshAll()}
            disabled={refreshing || overviewLoading || busy}
          >
            <RefreshIcon
              className={`h-3.5 w-3.5 ${refreshing || overviewLoading ? "db-spin" : ""}`}
            />
            {t("common.refresh")}
          </button>
        </div>
      </header>

      {hardError ? (
        /* 两块都失败且无数据：整页错误重试态（db-errorstate，照 SyncPage） */
        <div className="db-errorstate">
          <div className="db-errorstate__title">
            {t("dashboard.accounts.errorTitle")}
          </div>
          <div className="db-errorstate__reason">
            {t("dashboard.accounts.errorReason", {
              error: accountsError ?? overviewError ?? "",
            })}
          </div>
          <button
            type="button"
            className="db-btn"
            onClick={() => void refreshAll()}
            disabled={refreshing || overviewLoading}
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            {t("dashboard.accounts.retry")}
          </button>
        </div>
      ) : loading && accounts == null && overview == null ? (
        /* 首屏骨架：账号卡 + 概览卡的形状占位 */
        <>
          <div className="db-card">
            <div className="db-card__body">
              <Skeleton className="h-32 w-full" />
            </div>
          </div>
          <div className="db-card">
            <div className="db-card__body">
              <Skeleton className="h-48 w-full" />
            </div>
          </div>
        </>
      ) : (
        <>
          {/* ---- 区块①：ZCode 账号（快照表）---- */}
          <Card
            title={t("dashboard.accounts.zcodeTitle")}
            sub={
              accounts
                ? t("dashboard.accounts.zcodeSub", {
                    count: accounts.accounts.length,
                  })
                : undefined
            }
            action={
              <>
                {/* 智能切换：按 5h/周剩余挑最合适的其他账号，确认后走切换
                    弹层链路（与悬浮窗 AccountsCard 的卡头入口同位同语义） */}
                <button
                  type="button"
                  className="db-btn"
                  data-action="smart-switch"
                  onClick={() => void handleAutoPick()}
                  disabled={busy || refreshing}
                >
                  {picking ? t("common.loading") : t("dashboard.accounts.autoPick")}
                </button>
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  onClick={() => void handleCapture()}
                  disabled={busy}
                >
                  {capturing
                    ? t("dashboard.accounts.capturing")
                    : t("dashboard.accounts.capture")}
                </button>
              </>
            }
          >
            {/* 顶部说明：后台每分钟自动捕获 + 手动捕获入口（快照仅存本机） */}
            <p className="db-acc-hint">{t("dashboard.accounts.autoCaptureHint")}</p>

            {accountsError && accounts == null ? (
              <AlertBanner type="error">
                {t("dashboard.accounts.accountsError", { error: accountsError })}
              </AlertBanner>
            ) : accounts == null ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <>
                {/* 当前登录行：匹配快照名 / 未识别（ZCode 源提取不到 email，
                    副文本的邮箱/指纹前 8 位回落值恒为误导信息，不再展示） */}
                <div className="db-acc-current">
                  <span className="db-acc-current__label">
                    {t("dashboard.accounts.currentLogin")}
                  </span>
                  <span className="db-acc-current__name">
                    {current
                      ? (currentName ?? t("dashboard.accounts.unknown"))
                      : t("dashboard.accounts.unknown")}
                  </span>
                </div>

                {accounts.accounts.length === 0 ? (
                  <p className="db-acc-empty">{t("dashboard.accounts.empty")}</p>
                ) : (
                  <div className="db-table-wrap">
                    <table className="db-table db-acc-accounts">
                      <thead>
                        <tr>
                          <th>{t("dashboard.accounts.colName")}</th>
                          <th>{t("dashboard.accounts.colProvider")}</th>
                          <th>{t("dashboard.accounts.colUpdated")}</th>
                          <th className="db-acc-accounts__ops">
                            {t("dashboard.accounts.colOps")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {accounts.accounts.map((a) =>
                          renameId === a.id ? (
                            /* 行内重命名：账号名格变输入框（Enter 提交 /
                               Esc 取消 / blur 取消——误触提交比误取消更难
                               挽救，宁可不提交）；32 字上限与弹层改名一致 */
                            <RenameRow
                              key={a.id}
                              draft={renameDraft}
                              busy={renamingBusy}
                              onChange={setRenameDraft}
                              onCommit={(name) =>
                                void handleRenameCommit(a.id, name)
                              }
                              onCancel={() => setRenameId(null)}
                            />
                          ) : (
                            <tr key={a.id}>
                              <td>
                                <span className="db-acc-name">
                                  {a.display_name}
                                  {a.is_current && (
                                    <span className="db-acc-badge">
                                      {t("dashboard.accounts.currentBadge")}
                                    </span>
                                  )}
                                </span>
                              </td>
                              <td title={a.login_provider ?? undefined}>
                                {a.login_provider ?? (
                                  <span className="db-acc-nodata">
                                    {t("dashboard.sync.noData")}
                                  </span>
                                )}
                              </td>
                              <td
                                className="db-acc-time"
                                title={
                                  a.updated_at
                                    ? formatDateTime(a.updated_at)
                                    : t("dashboard.sync.never")
                                }
                              >
                                {timeAgo(t, a.updated_at)}
                              </td>
                              <td className="db-acc-accounts__ops">
                                {/* 切换到自己是无意义操作：当前登录行不渲染
                                    「切换」键，只留重命名/删除；非当前行三键齐全 */}
                                {!a.is_current && (
                                  <button
                                    type="button"
                                    className="db-linkbtn"
                                    onClick={() => setConfirm({ kind: "switch", account: a })}
                                    disabled={busy || refreshing}
                                    title={t("dashboard.accounts.switch")}
                                  >
                                    {switchingId === a.id
                                      ? t("dashboard.accounts.switching")
                                      : t("dashboard.accounts.switch")}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="db-linkbtn"
                                  onClick={() => {
                                    setRenameId(a.id);
                                    setRenameDraft(a.display_name);
                                  }}
                                  disabled={busy || refreshing}
                                >
                                  {t("dashboard.accounts.rename")}
                                </button>
                                <button
                                  type="button"
                                  className="db-linkbtn db-acc-del"
                                  onClick={() => setConfirm({ kind: "delete", account: a })}
                                  disabled={busy || refreshing}
                                >
                                  {deletingId === a.id
                                    ? t("dashboard.accounts.deleting")
                                    : t("dashboard.accounts.delete")}
                                </button>
                              </td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* ---- 自动切换（无人值守，自悬浮窗 AccountsCard 迁入）：
                    开关 + 最近一次记录（智能挑选入口在卡头 action 槽）。
                    无账号时开关同样展示（可先开再捕获），仅额度挑选不可用 ---- */}
                <div className="db-acc-autosw">
                  <div className="db-acc-autosw__row">
                    <span className="db-acc-autosw__text">
                      <span className="db-acc-autosw__title">
                        {t("dashboard.accounts.autoToggle")}
                      </span>
                      {/* Linux 切换事务后端未实现只给不可用说明；
                          开启时展示无人值守行为提示（照 AccountsCard 口径） */}
                      {isLinux ? (
                        <span className="db-acc-autosw__desc">
                          {t("dashboard.accounts.autoLinuxUnsupported")}
                        </span>
                      ) : autoEnabled ? (
                        <span className="db-acc-autosw__desc">
                          {t("dashboard.accounts.autoToggleHint")}
                        </span>
                      ) : null}
                    </span>
                    <ToggleSwitch
                      checked={autoEnabled}
                      disabled={isLinux}
                      title={t("dashboard.accounts.autoToggle")}
                      onChange={changeAutoEnabled}
                    />
                  </div>

                  {/* 最近一次自动切换记录：无人值守触发发生在悬浮窗
                      （DataCache 写日志 + 同窗事件广播，主窗口收不到），
                      本页靠重进页面与 refreshAll（刷新键/自动捕获事件/
                      操作后）重读 localStorage 保持更新 */}
                  {autoLog && (
                    <p className="db-acc-autosw__log">
                      {autoLog.ok
                        ? t("dashboard.accounts.autoLogOk", {
                            time: formatDateTime(autoLog.ts),
                            name: autoLog.to ?? "",
                          })
                        : t("dashboard.accounts.autoLogFail", {
                            time: formatDateTime(autoLog.ts),
                          })}
                    </p>
                  )}
                </div>
              </>
            )}
          </Card>

          {/* ---- 区块②：手动凭证（本应用保存的各服务凭证，可增删改；独立
              组件，自管列表与弹层）---- */}
          <ManualCredentialsSection />

          {/* ---- 区块③：其他源凭证一览（只读静态信息）---- */}
          <Card
            title={t("dashboard.accounts.overviewTitle")}
            sub={overviewSub}
          >
            {/* 安全说明：只读元信息，不展示凭证内容、不做主动联网校验 */}
            <p className="db-acc-hint">{t("dashboard.accounts.overviewHint")}</p>

            {overviewError && overview == null ? (
              <AlertBanner type="error">
                {t("dashboard.accounts.overviewError", { error: overviewError })}
              </AlertBanner>
            ) : overview == null ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="db-table-wrap">
                <table className="db-table db-acc-sources">
                  <thead>
                    <tr>
                      <th>{t("dashboard.accounts.colSource")}</th>
                      <th>{t("dashboard.accounts.colAccount")}</th>
                      <th>{t("dashboard.accounts.colKind")}</th>
                      <th>{t("dashboard.accounts.colPath")}</th>
                      <th>{t("dashboard.accounts.colModified")}</th>
                      <th>{t("dashboard.accounts.colStatus")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.map((o) => {
                      /** 后端新增源时前端品牌名兜底为源 id 本身 */
                      const name = SOURCE_NAMES[o.source] ?? o.source;
                      const missing = !o.exists && o.error == null;
                      return (
                        <tr key={o.source} className={missing ? "db-acc-miss" : ""}>
                          <td>{name}</td>
                          <td title={o.account ?? undefined}>
                            {o.account ?? (
                              <span className="db-acc-nodata">
                                {t("dashboard.sync.noData")}
                              </span>
                            )}
                          </td>
                          <td>
                            {o.exists && o.error == null ? (
                              <span
                                className={`db-acc-kind db-acc-kind--${o.kind === "oauth" || o.kind === "apiKey" ? o.kind : "unknown"}`}
                              >
                                {t(kindLabelKey(o.kind))}
                              </span>
                            ) : (
                              <span className="db-acc-nodata">
                                {t("dashboard.sync.noData")}
                              </span>
                            )}
                          </td>
                          <td className="num db-mono db-acc-path" title={o.path}>
                            {o.path}
                          </td>
                          <td
                            className="db-acc-time"
                            title={
                              o.modified_at
                                ? formatDateTime(o.modified_at)
                                : t("dashboard.sync.noData")
                            }
                          >
                            {missing ? (
                              <span className="db-acc-nodata">
                                {t("dashboard.sync.noData")}
                              </span>
                            ) : (
                              timeAgo(t, o.modified_at)
                            )}
                          </td>
                          <td>
                            {o.error ? (
                              <span
                                className="db-acc-status db-acc-status--bad"
                                title={o.error}
                              >
                                {t("dashboard.accounts.sourceError")}
                              </span>
                            ) : missing ? (
                              <span className="db-acc-status db-acc-status--dim">
                                {t("dashboard.accounts.statusMissing")}
                              </span>
                            ) : (
                              <span className="db-acc-status db-acc-status--ok">
                                {t("dashboard.accounts.statusFound")}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {/* ---- 确认弹层（切换登录 / 删除快照）：大窗同构形态（照 SyncPage 的
          db-confirm）。切换不删数据用普通主色键（与 AccountsCard 的天蓝确认
          键一致），删除为破坏性红键。busy 期间两键禁用（防双击重复请求）---- */}
      {confirm && (
        <ConfirmDialog
          state={confirm}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm.kind === "delete") void handleDelete(confirm.account);
            else void handleSwitch(confirm.account, confirm.kind === "auto" ? confirm.expected : undefined);
          }}
        />
      )}
    </div>
  );
}

/** 确认弹层：按 kind 切换标题 / 描述 / 确认键文案。切换后果文案与设置页
 *  AccountsCard 逐字一致（退出并重启 ZCode / 自动备份 / 失败回滚）；删除
 *  确认基础后果与 settings.accountsRemoveConfirm 一致（只清本应用快照），
 *  主窗口版额外说明当前登录账号快照会被自动捕获重建。auto（智能切换）为
 *  摘要 + 理由两段（剩余量与挑选理由，照悬浮窗 AccountsCard 确认弹窗口径）。
 *  Escape 关闭、确认键 busy 禁用。文件级组件：弹层打开期间父级重渲染不重
 *  挂载。 */
function ConfirmDialog({
  state,
  busy,
  onCancel,
  onConfirm,
}: {
  state: ConfirmState;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, busy]);

  const isSwitch = state.kind === "switch";
  const isAuto = state.kind === "auto";
  const title = isSwitch
    ? t("dashboard.accounts.confirmSwitchTitle")
    : isAuto
      ? t("dashboard.accounts.autoConfirmTitle", {
          name: state.account.display_name,
        })
      : t("dashboard.accounts.confirmDeleteTitle");
  const desc = isSwitch
    ? t("dashboard.accounts.confirmSwitchDesc", {
        name: state.account.display_name,
      })
    : isAuto
      ? t("dashboard.accounts.autoSummary", {
          h5: Math.round(state.pick.hour5Remain),
          wk: Math.round(state.pick.weeklyRemain),
        })
      : t("dashboard.accounts.confirmDeleteDesc");
  // 智能切换第二段：挑选理由（layer 1 立即可用 / layer 2 等 5h 重置，
  // 重置时间未知时用无时间版文案）
  const autoReason = isAuto
    ? state.pick.layer === 1
      ? t("dashboard.accounts.autoReasonReady")
      : state.pick.resetAt == null
        ? t("dashboard.accounts.autoReasonWaitNoTime")
        : t("dashboard.accounts.autoReasonWait", {
            min: Math.max(
              1,
              Math.round((state.pick.resetAt - Date.now()) / 60_000)
            ),
          })
    : null;
  const confirmLabel = isSwitch
    ? t("dashboard.accounts.confirmSwitch")
    : isAuto
      ? t("dashboard.accounts.switch")
      : t("dashboard.accounts.confirmDelete");

  return (
    <div className="db-confirm-mask">
      <div className="db-confirm" role="alertdialog" aria-modal="true">
        <div className="db-confirm__title">{title}</div>
        <p className="db-confirm__desc">{desc}</p>
        {autoReason && <p className="db-confirm__desc">{autoReason}</p>}
        {isAuto && (
          <p className="db-confirm__desc">
            {t("dashboard.accounts.confirmSwitchDesc", { name: state.account.display_name })}
          </p>
        )}
        <div className="db-confirm__actions">
          <button type="button" className="db-btn" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={`db-btn ${state.kind === "delete" ? "db-btn--danger" : "db-btn--primary"}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 行内重命名行（账号名列展开为整行编辑态）：输入框 + 字数 + 保存/取消。
 *  Enter 提交、Escape 取消、blur 取消（误触提交比误取消更难挽救）；32 字
 *  上限与后端 rename_account 的截断兜底一致。 */
function RenameRow({
  draft,
  busy,
  onChange,
  onCommit,
  onCancel,
}: {
  draft: string;
  busy: boolean;
  onChange: (v: string) => void;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const trimmed = draft.trim();
  const valid = trimmed.length > 0 && trimmed.length <= 32;

  return (
    <tr>
      <td colSpan={4}>
        <span className="db-acc-rename">
          <input
            type="text"
            value={draft}
            maxLength={32}
            autoFocus
            disabled={busy}
            aria-label={t("dashboard.accounts.rename")}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && valid && !busy) onCommit(trimmed);
              if (e.key === "Escape") onCancel();
            }}
            onBlur={() => {
              if (!busy) onCancel();
            }}
          />
          <span className="db-acc-rename__count num">
            {t("dashboard.accounts.renameCount", { n: trimmed.length })}
          </span>
          <button
            type="button"
            className="db-btn db-btn--sm db-btn--primary"
            disabled={!valid || busy}
            onMouseDown={(e) => e.preventDefault() /* 保住输入框焦点，走 blur 前 onClick */}
            onClick={() => onCommit(trimmed)}
          >
            {t("dashboard.accounts.renameSave")}
          </button>
          <button
            type="button"
            className="db-btn db-btn--sm"
            disabled={busy}
            onClick={onCancel}
          >
            {t("common.cancel")}
          </button>
        </span>
      </td>
    </tr>
  );
}
