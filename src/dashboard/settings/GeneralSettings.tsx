/**
 * 主窗口设置页「通用」分区：自悬浮窗设置面板迁移的应用级配置——
 * 开机自启 / 网络代理 / 全局快捷键 / 重置时间展示 / 汇率五项。
 * 各项独立读取，读取成功后才允许修改。
 *
 * 跨窗实时性：重置时间展示写入后经 zbar://reset-display-changed 广播，
 * 悬浮窗各 Agent 面板与本窗额度驾驶舱的 useResetDisplay 实时重读；
 * 其余三项落 Rust 配置文件（~/.agenthud），由各消费方按既有节奏读取。
 */
import { useSetting } from "./useSetting";
import { useState } from "react";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { useI18n } from "../../i18n";
import {
  fetchFxRate,
  getCursorConfig,
  getProxyConfig,
  getShortcutConfig,
  setCursorConfig,
  setProxyConfig,
  setShortcutConfig,
} from "../../api";
import type { ShortcutConfig } from "../../types";
import { formatResetStamp } from "../../format";
import {
  loadResetDisplay,
  saveResetDisplay,
  type ResetDisplay,
} from "../../resetDisplay";
import { ToggleSwitch } from "./controls";

function fxFields(config: Awaited<ReturnType<typeof getCursorConfig>>) {
  const { usd_cny_rate, fx_rate_auto, fx_rate_fetched_at, fx_rate_source } = config;
  return { usd_cny_rate, fx_rate_auto, fx_rate_fetched_at, fx_rate_source };
}

async function readFx() {
  return fxFields(await getCursorConfig());
}

export function GeneralSettings() {
  const { locale, t } = useI18n();
  const autostart = useSetting(isAutostartEnabled);
  const [savingAutostart, setSavingAutostart] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  // ===== 网络代理（models.dev 价格同步与汇率更新共用的出站代理）=====
  // proxySaved：已持久化的地址（空串 = 直连）；proxyDraft：输入草稿（null = 未编辑）
  const proxy = useSetting(getProxyConfig);
  const proxySaved = proxy.value?.proxy;
  const [proxyDraft, setProxyDraft] = useState<string | null>(null);
  const [savingProxy, setSavingProxy] = useState(false);
  const [proxySavedFlash, setProxySavedFlash] = useState(false);
  const [proxyError, setProxyError] = useState<string | null>(null);

  // ===== 全局快捷键（唤起/隐藏面板）=====
  const shortcut = useSetting(getShortcutConfig);
  const [shortcutDraft, setShortcutDraft] = useState<ShortcutConfig | null>(null);
  const shortcutCfg = shortcutDraft ?? shortcut.value;
  const shortcutChanged = shortcutCfg && (
    shortcutCfg.accelerator.trim() !== shortcut.value?.accelerator ||
    (shortcutCfg.clean_accelerator ?? "").trim() !== (shortcut.value?.clean_accelerator ?? "") ||
    !!shortcutCfg.keep_island !== !!shortcut.value?.keep_island ||
    shortcutCfg.enabled !== shortcut.value?.enabled
  );
  const [savingShortcut, setSavingShortcut] = useState(false);
  const [shortcutSavedFlash, setShortcutSavedFlash] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  // ===== 重置时间展示（localStorage 持久化，改完即存并跨窗广播）=====
  const [resetDisplay, setResetDisplay] = useState<ResetDisplay>(loadResetDisplay);

  // ===== 汇率：Cursor 配置（本页仅消费其中的汇率字段）=====
  const fx = useSetting(readFx);
  const cursorCfg = fx.value;
  const [savingCursor, setSavingCursor] = useState(false);
  const [cursorSavedFlash, setCursorSavedFlash] = useState(false);
  // 汇率「立即更新」进行中（防重复点击）与结果反馈（✓ 成功 / ✗ 失败）
  const [fxUpdating, setFxUpdating] = useState(false);
  const [fxUpdateResult, setFxUpdateResult] = useState<string | null>(null);
  // 汇率手动输入草稿：失焦再解析，避免清空输入时被 parseFloat(NaN) 立即跳回默认值
  const [fxDraft, setFxDraft] = useState<string | null>(null);

  const fxBusy = savingCursor || fxUpdating;
  const rate = Number(fxDraft);
  const rateChanged = Number.isFinite(rate) && rate > 0 && rate !== cursorCfg?.usd_cny_rate;

  // 应用开机自启设置：成功后回写 UI 态，失败提示（不动已写入的系统状态，
  // 插件内部保证失败时不残留半套启动项）
  const handleAutostartChange = async (enabled: boolean) => {
    setSavingAutostart(true);
    setAutostartError(null);
    try {
      if (enabled) {
        await enableAutostart();
      } else {
        await disableAutostart();
      }
      autostart.setValue(enabled);
    } catch (e) {
      setAutostartError(
        enabled
          ? t("settings.autostartFailOn", { msg: String(e) })
          : t("settings.autostartFailOff", { msg: String(e) })
      );
    } finally {
      setSavingAutostart(false);
    }
  };

  // 保存代理地址：草稿失焦才提交（与手动汇率输入同款），空串 = 直连。
  // 仅持久化不探测——代理是否可用由实际同步/汇率更新时的报错暴露
  const commitProxy = async () => {
    if (savingProxy || !proxy.value || proxyDraft === null) return;
    const v = proxyDraft.trim();
    setProxyDraft(null);
    if (v === proxySaved) return;
    setSavingProxy(true);
    setProxyError(null);
    try {
      await setProxyConfig({ proxy: v });
      proxy.setValue({ proxy: v });
      setProxySavedFlash(true);
      setTimeout(() => setProxySavedFlash(false), 1500);
    } catch (e) {
      // 保存失败：输入框回到已保存值，错误单独展示（与快捷键卡片同款）
      setProxyError(String(e));
    } finally {
      setSavingProxy(false);
    }
  };

  // 保存并应用快捷键（注册失败时提示用户改键）；启用开关与键位一并落盘
  const handleSaveShortcut = async () => {
    if (!shortcutCfg || !shortcutChanged || savingShortcut) return;
    setSavingShortcut(true);
    setShortcutError(null);
    try {
      const next = {
        ...shortcutCfg,
        accelerator: shortcutCfg.accelerator.trim(),
        clean_accelerator: (shortcutCfg.clean_accelerator ?? "").trim(),
      };
      await setShortcutConfig(next);
      shortcut.setValue(next);
      setShortcutDraft(null);
      setShortcutSavedFlash(true);
      setTimeout(() => setShortcutSavedFlash(false), 1500);
    } catch (e) {
      setShortcutError(String(e));
    } finally {
      setSavingShortcut(false);
    }
  };

  // 开关立即保存。写入前重新读取，避免用打开页面时的旧凭证和旧汇率覆盖新配置。
  const handleSaveCursor = async (auto: boolean) => {
    if (!cursorCfg || fxBusy || (auto === cursorCfg.fx_rate_auto && !rateChanged)) return;
    setSavingCursor(true);
    setFxUpdateResult(null);
    try {
      const latest = await getCursorConfig();
      const next = {
        ...latest,
        fx_rate_auto: auto,
        usd_cny_rate: rateChanged ? rate : latest.usd_cny_rate,
      };
      await setCursorConfig(next);
      fx.setValue(fxFields(next));
      setFxDraft(null);
      setCursorSavedFlash(true);
      setTimeout(() => setCursorSavedFlash(false), 1500);
      if (auto && !next.fx_rate_fetched_at) await handleFetchFxRate(auto);
    } catch (e) {
      setFxUpdateResult(String(e));
    } finally {
      setSavingCursor(false);
    }
  };

  // 后端会持久化联网结果，无需先写回旧配置。
  const handleFetchFxRate = async (auto: boolean) => {
    setFxUpdating(true);
    setFxUpdateResult(null);
    try {
      const [rate, source] = await fetchFxRate();
      setFxDraft(null);
      fx.setValue({
        fx_rate_auto: auto,
        usd_cny_rate: rate,
        fx_rate_fetched_at: Date.now(),
        fx_rate_source: source,
      });
      setFxUpdateResult(
        `✓ ${rate.toFixed(2)}${locale === "zh" ? "（" : " ("}${source}${locale === "zh" ? "）" : ")"}`
      );
    } catch (e) {
      // 失败保留旧汇率值，只提示错误
      setFxUpdateResult(`✗ ${String(e)}`);
    } finally {
      setFxUpdating(false);
    }
  };

  return (
    <>
      {/* 开机自启 */}
      <section className="db-set-row">
        <div className="db-set-row__text">
          <h2 className="db-set-row__title">{t("settings.autostart")}</h2>
          <p className="db-set-row__desc">{t("settings.autostartHint")}</p>
          {autostart.status}
          {autostartError && (
            <p className="db-set-note db-set-note--error">{autostartError}</p>
          )}
        </div>
        <ToggleSwitch
          checked={autostart.value === true}
          disabled={autostart.value === null || savingAutostart}
          title={t("settings.autostart")}
          onChange={handleAutostartChange}
        />
      </section>

      {/* 网络代理：models.dev 价格在线同步与汇率更新共用的出站代理（空 = 直连） */}
      <section className="db-set-row db-set-row--block">
        <div className="db-set-row__text">
          <h2 className="db-set-row__title">{t("settings.proxyCard")}</h2>
          <p className="db-set-row__desc">{t("settings.proxyHint")}</p>
          {proxy.status}
        </div>
        <div className="db-set-blockbody">
          <input
            type="text"
            className="db-set-input"
            value={proxyDraft ?? proxySaved ?? ""}
            placeholder="http://127.0.0.1:7890"
            disabled={!proxy.value || savingProxy}
            onChange={(e) => setProxyDraft(e.target.value)}
            onBlur={commitProxy}
            spellCheck={false}
          />
          <p className="db-set-note">
            {savingProxy
              ? t("common.saving")
              : proxySavedFlash
                ? t("common.saved")
                : proxySaved === ""
                  ? t("settings.proxyDirect")
                  : proxySaved}
          </p>
          {proxyError && (
            <p className="db-set-note db-set-note--error">{proxyError}</p>
          )}
        </div>
      </section>

      {/* 全局快捷键：唤起/隐藏面板；启用开关与键位点「应用」一并生效 */}
      {shortcut.status && <section className="db-set-row">
        <h2 className="db-set-row__title">{t("settings.shortcut")}</h2>
        {shortcut.status}
      </section>}
      {shortcutCfg && (
        <section className="db-set-row db-set-row--block">
          <div className="db-set-row__text">
            <h2 className="db-set-row__title">{t("settings.shortcut")}</h2>
            <p className="db-set-row__desc">{t("settings.shortcutHint")}</p>
          </div>
          <div className="db-set-blockbody">
            <div className="db-set-inline">
              <input
                type="text"
                className="db-set-input db-set-input--mono"
                value={shortcutCfg.accelerator}
                disabled={savingShortcut}
                placeholder="alt+shift+z"
                onChange={(e) => setShortcutDraft({ ...shortcutCfg, accelerator: e.target.value })}
                spellCheck={false}
              />
              <label className="db-set-check" title={t("settings.shortcutEnable")}>
                <span>{t("settings.shortcutEnable")}</span>
                <ToggleSwitch
                  checked={shortcutCfg.enabled}
                  disabled={savingShortcut}
                  title={t("settings.shortcutEnable")}
                  onChange={(next) =>
                    setShortcutDraft({ ...shortcutCfg, enabled: next })
                  }
                />
              </label>
            </div>
            <label className="db-set-note" htmlFor="clean-shortcut">
              {locale === "zh" ? "一键清爽模式" : "Clear desktop"}
            </label>
            <div className="db-set-inline">
              <input
                id="clean-shortcut"
                type="text"
                className="db-set-input db-set-input--mono"
                value={shortcutCfg.clean_accelerator ?? ""}
                disabled={savingShortcut}
                placeholder={locale === "zh" ? "可选，如 alt+shift+h" : "Optional, e.g. alt+shift+h"}
                onChange={e => setShortcutDraft({ ...shortcutCfg, clean_accelerator: e.target.value })}
                spellCheck={false}
              />
              <label className="db-set-check">
                <span>{locale === "zh" ? "保留灵动岛" : "Keep island"}</span>
                <ToggleSwitch
                  checked={!!shortcutCfg.keep_island}
                  disabled={savingShortcut}
                  title={locale === "zh" ? "清爽模式下保留灵动岛" : "Keep island in clear mode"}
                  onChange={next => setShortcutDraft({ ...shortcutCfg, keep_island: next })}
                />
              </label>
            </div>
            <p className="db-set-note">
              {locale === "zh"
                ? "托盘右键 → 快捷 → 一键清爽模式，临时隐藏 AgentHUD 挂件和贴图，再次切换恢复。快捷键留空即不绑定，保留灵动岛的设置下次进入时生效。"
                : "Use Quick actions in the tray to hide or restore AgentHUD widgets and pins. Leave blank for no shortcut. The island preference applies next time."}
            </p>
            <div className="db-set-inline">
              <button
                type="button"
                className="db-btn db-btn--primary"
                onClick={handleSaveShortcut}
                disabled={savingShortcut || !shortcutChanged}
              >
                {savingShortcut
                  ? t("settings.applying")
                  : shortcutSavedFlash
                    ? t("settings.applied")
                    : t("settings.apply")}
              </button>
            </div>
            {shortcutError && (
              <p className="db-set-note db-set-note--error">{shortcutError}</p>
            )}
          </div>
        </section>
      )}

      {/* 重置时间展示：倒计时 / 具体时间点可同时开启，写入即跨窗广播 */}
      <section className="db-set-row">
        <div className="db-set-row__text">
          <h2 className="db-set-row__title">{t("settings.resetDisplay")}</h2>
          <p className="db-set-row__desc">{t("settings.resetDisplayHint")}</p>
        </div>
        <div className="db-set-checks">
          {(
            [
              ["countdown", t("settings.resetCountdown")],
              ["datetime", t("settings.resetDatetime")],
            ] as [keyof ResetDisplay, string][]
          ).map(([key, label]) => (
            <label key={key} className="db-set-check">
              <span>{label}</span>
              <ToggleSwitch
                checked={resetDisplay[key]}
                title={label}
                onChange={(next) => {
                  const nextDisplay = { ...resetDisplay, [key]: next };
                  // 落盘 + 广播（zbar://reset-display-changed），两窗实时生效
                  saveResetDisplay(nextDisplay);
                  setResetDisplay(nextDisplay);
                }}
              />
            </label>
          ))}
        </div>
      </section>

      {/* 汇率：USD→CNY 折算（价格只存美元，人民币花费实时折算） */}
      <section className="db-set-row db-set-row--block">
        <div className="db-set-row__text">
          <h2 className="db-set-row__title">{t("settings.fxCard")}</h2>
          <p className="db-set-row__desc">{t("settings.fxNote")}</p>
          {fx.status}
        </div>
        {cursorCfg && (
          <div className="db-set-blockbody">
            <div className="db-set-inline">
              <span className="db-set-inline__label">USD→CNY</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                className="db-set-input db-set-input--num"
                value={fxDraft !== null ? fxDraft : String(cursorCfg.usd_cny_rate)}
                disabled={fxBusy}
                readOnly={cursorCfg.fx_rate_auto}
                title={
                  cursorCfg.fx_rate_auto
                    ? t("settings.fxAutoNote")
                    : undefined
                }
                onChange={(e) => setFxDraft(e.target.value)}
                onBlur={() => {
                  if (!rateChanged) setFxDraft(null);
                }}
              />
              <button
                type="button"
                className="db-btn"
                onClick={() => handleSaveCursor(false)}
                disabled={fxBusy || !rateChanged || cursorCfg.fx_rate_auto}
              >
                {savingCursor
                  ? t("common.saving")
                  : cursorSavedFlash
                    ? t("common.saved")
                    : t("common.save")}
              </button>
            </div>
            <div className="db-set-inline">
              <label className="db-set-check" title={t("settings.fxDailyTitle")}>
                <span>{t("settings.fxDaily")}</span>
                <ToggleSwitch
                  checked={cursorCfg.fx_rate_auto}
                  title={t("settings.fxDaily")}
                  disabled={fxBusy}
                  onChange={handleSaveCursor}
                />
              </label>
              <button
                type="button"
                className="db-btn"
                onClick={() => handleFetchFxRate(cursorCfg.fx_rate_auto)}
                disabled={fxBusy}
                title={t("settings.updateNowTitle")}
              >
                {fxUpdating ? t("settings.updating") : t("settings.updateNow")}
              </button>
              {fxUpdateResult && (
                <span
                  className={`db-set-note ${
                    fxUpdateResult.startsWith("✓")
                      ? "db-set-note--ok"
                      : "db-set-note--error"
                  }`}
                >
                  {fxUpdateResult}
                </span>
              )}
              <span className="db-set-note">
                {cursorCfg.fx_rate_fetched_at
                  ? `${cursorCfg.fx_rate_source ?? t("settings.fxUnknownSource")} · ${formatResetStamp(cursorCfg.fx_rate_fetched_at)}`
                  : t("settings.fxNever")}
              </span>
            </div>
            {cursorCfg.fx_rate_auto && (
              <p className="db-set-note">{t("settings.fxAutoNote")}</p>
            )}
          </div>
        )}
      </section>
    </>
  );
}
