/**
 * 桌面速度悬浮窗根组件。
 * - 数据：每 500ms 轮询 get_speed_hud_snapshot（后端只读近窗行 + 3s 并发聚合）；空闲归零；
 * - 展示：仪表盘与角色模式共用实时快照。
 * - 角色：自动跟随最快模型厂商，或按 config.pin 手选固定（按需安装）；
 * - 配置：Tauri 下经 set_speed_hud_config 落盘 + 热推，预览模式下仅本地生效。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Wardrobe } from "./Wardrobe";
import { customLook, stageWardrobeEnabled, subscribeLook } from "./outfit";
import type { PoseBand, SpeedCharacterPack, SpeedHudConfig, SpeedHudSnapshot } from "./types";
import {
  IS_TAURI,
  characterAdapter,
  getSpeedHudConfig,
  getSpeedHudSnapshot,
  listSpeedCharacters, installSpeedCharacter, onPackChange,
  onSpeedHudConfig,
  setSpeedHudConfig,
} from "./api";
import { useCharacterCatalog } from "./catalog";
import { previewParams } from "./preview";
import { makeT, readSpeedLocale, type SpeedLocale, type SpeedT } from "./i18n";
import {
  AGENT_VENDOR,
  fastestVendor,
  selectCharacter,
  SpeedMotion,
  intensityForTps,
  type CharacterChoice,
} from "./speedModel";
import type { VendorDef } from "./vendors";
import { characterId } from "./officeModel";
import { usePulse } from "./usePulse";
import { visibleInterval } from "../visibleInterval";
import { appendReading, type Reading } from "./monitorModel";
import { Scene } from "./Scene";
import { bubbleIntensity, bubbleStatus } from "./bubbleModel";
import { workStage } from "./crewAssets";
import { Companion } from "./WorkBubble";
import { characterPaint } from "./teams";
import { MiniToolbar } from "./components";
import { Dashboard } from "./Dashboard";
import { Wings } from "./Wings";
import { CharacterStage, type StageInfo } from "./CharacterStage";
import { charDisplayName } from "./stageName";

const MemoCompanion=memo(Companion);
const DRAG: Record<string, string> = IS_TAURI ? { "data-tauri-drag-region": "" } : {};

const EMPTY_STAGE: StageInfo = { source: "empty", packId: null, pose: null, phase: "empty", error: null };

export function SpeedHudApp() {
  const preview = !IS_TAURI;
  const q = useMemo(() => (preview ? previewParams() : new URLSearchParams()), [preview]);
  const forcedPose = preview && q.get("pose") && q.get("pose") !== "auto" ? q.get("pose") : null;
  const freezeSec = useMemo(() => {
    if (!preview) return null;
    const raw = q.get("freeze");
    if (raw == null || raw === "") return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  }, [preview, q]);

  // ===== 语言（与主窗口共用 zbar-locale；预览可用 ?lang=）=====
  const [locale, setLocale] = useState<SpeedLocale>(() => {
    const ql = preview ? previewParams().get("lang") : null;
    if (ql === "en" || ql === "zh") return ql;
    return readSpeedLocale();
  });
  const t: SpeedT = useMemo(() => makeT(locale), [locale]);
  useEffect(() => {
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
  }, [locale]);
  useEffect(() => {
    if (preview) {
      setLocale(q.get("lang") === "en" ? "en" : q.get("lang") === "zh" ? "zh" : readSpeedLocale());
      return;
    }
    const sync = () => setLocale(readSpeedLocale());
    window.addEventListener("storage", sync);
    const stop = visibleInterval(sync, 2000, sync);
    return () => {
      window.removeEventListener("storage", sync);
      stop();
    };
  }, [preview, q]);

  // ===== 配置 =====
  const [config, setConfig] = useState<SpeedHudConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    getSpeedHudConfig()
      .then((c) => {
        if (!cancelled) setConfig(c);
      })
      .catch((e) => {
        if (!cancelled) {
          setConfigError(String(e));
          // 读取失败也渲染一个安全的默认配置（不写回）
          setConfig({
            enabled: true, hideFullscreen: true, mode: "dashboard", pin: null,
            extraDirs: [], customImage: null, clickThrough: false, zoom: 0.7, pos: null,
          });
        }
      });
    onSpeedHudConfig((next) => {
      if (!cancelled) setConfig(next);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const applyConfig = useCallback((next: SpeedHudConfig) => {
    setConfig(next);
    setSpeedHudConfig(next)
      .then((saved) => setConfig(saved))
      .catch((e) => setConfigError(String(e)));
  }, []);

  const patchConfig = useCallback((patch: Partial<SpeedHudConfig>) => {
    if (!config) return;
    setConfigError(null);
    applyConfig({ ...config, ...patch });
  }, [applyConfig, config]);

  // ===== 数据轮询（500ms；页面隐藏不查；请求完成后才排下一次，绝不重叠）=====
  const [snapshot, setSnapshot] = useState<SpeedHudSnapshot | null>(null);
  const pulse = usePulse(snapshot);
  const [stale, setStale] = useState(false);
  const [series, setSeries] = useState<Reading[]>([]);
  const history = useMemo(() => series.slice(-48).map(p => p.tps ?? 0), [series]);
  const scopeKey = JSON.stringify([config?.speedScope, config?.speedDevices, config?.liveSync]);
  const currentScope = useRef(scopeKey);
  const monitorVisible = useRef(false);
  monitorVisible.current = config?.mode === "monitor";
  useEffect(() => {
    currentScope.current = scopeKey;
    setSeries([]);
  }, [scopeKey]);
  const snapshotRef = useRef<SpeedHudSnapshot | null>(null);
  snapshotRef.current = snapshot;
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let failures = 0;
    let busy = false;
    const tick = async () => {
      if (stopped || busy) return;
      if (document.hidden) return;
      busy = true;
      const started = performance.now();
      try {
        const scope = currentScope.current;
        const s = await getSpeedHudSnapshot();
        if (stopped) return;
        if (scope !== currentScope.current) {
          if (!document.hidden) timer = window.setTimeout(tick, 50);
          return;
        }
        failures = 0;
        setSnapshot(s);
        setStale(false);
        const trackModels = monitorVisible.current;
        setSeries(prev => appendReading(prev, s, trackModels));
      } catch {
        if (stopped) return;
        failures += 1;
        if (failures >= 2) { setStale(true); setSnapshot(null); setSeries([]); }
      } finally { busy = false; }
      if (!stopped && !document.hidden) timer = window.setTimeout(tick, Math.max(50,500-(performance.now()-started)));
    };
    void tick();
    const onVisible = () => {
      window.clearTimeout(timer);
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // ===== 角色包列表（配置 extraDirs 变化时重新扫描；只读）=====
  const [packs, setPacks] = useState<SpeedCharacterPack[]>([]);
  const { vendors, ready: catalogReady } = useCharacterCatalog(locale, false, packs);
  const extraKey = config ? config.extraDirs.join("|") : "";
  const [scanned,setScanned] = useState(false);
  const [revision,rescan] = useState(0);
  useEffect(() => {
    const stop = onPackChange(() => rescan(v => v+1));
    return () => { void stop.then(unlisten => unlisten()); };
  }, []);
  const needsPacks = config?.mode === "office" || config?.mode === "crew" || (config?.mode === "character" && !config.customImage);
  useEffect(() => {
    if (!needsPacks) { setScanned(false); return; }
    let cancelled = false;
    listSpeedCharacters()
      .then((list) => {
        if (!cancelled) setPacks(previous => list.map(pack =>
          previous.find(p => p.id === pack.id && p.dir === pack.dir && p.packVersion === pack.packVersion) ?? pack
        ));
      })
      .catch(() => {
        if (!cancelled) setPacks([]);
      }).finally(() => { if (!cancelled) setScanned(true); });
    return () => {
      cancelled = true;
    };
  }, [extraKey, needsPacks, revision]);

  // Movement sleeps after the numeric display and both poses have settled.
  const [actorBand, setActorBand] = useState<PoseBand>("idle");
  const [view, setView] = useState<{ tps: number; band: PoseBand }>({ tps: 0, band: "idle" });
  const motion = useMemo(() => new SpeedMotion(), [config?.mode]);
  // ===== 角色选择：最快模型自动 / 手选固定；空闲保持上一次厂商 =====
  const lastVendorRef = useRef<VendorDef | null>(null);
  // Resolve activity before selecting artwork. A pin never filters work.
  const actor = useMemo(() => config?.mode === "character"
    ? bubbleStatus(snapshot, vendors) : null, [snapshot, vendors, config?.mode]);
  const autoVendor = actor ? actor.row?.vendor : fastestVendor(snapshot, vendors);
  if (autoVendor) lastVendorRef.current = autoVendor;
  const choice: CharacterChoice = useMemo(() => {
    if (!config) {
      return { pack: null, vendor: AGENT_VENDOR, pinned: false };
    }
    return selectCharacter(packs, null, config.pin, lastVendorRef.current, vendors);
  }, [packs, snapshot, config, vendors]);

  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const missingId = config?.mode === "character" && needsPacks && scanned && catalogReady && !choice.pack && IS_TAURI && choice.vendor.id !== "agent" ? choice.vendor.packId : null;
  useEffect(() => {
    if (!missingId) return;
    let cancelled = false;
    // Let the initial snapshot arrive before downloading the idle default.
    const timer = window.setTimeout(() => {
      setFailed(null);
      installSpeedCharacter(missingId, locale).then(() => {
        if (!cancelled) rescan(v => v+1);
      }).catch(() => { if (!cancelled) setFailed(missingId); });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [missingId, attempt, locale]);
  const downloadFailed = !!missingId && failed === missingId;
  const retryDownload = () => { setFailed(null); retry(v => v + 1); };
  // Keep auto-install tied to the actual library, not the temporary display pack.
  const allowBuiltin = config?.mode === "character" && scanned && !config.customImage && q.get("packs") !== "0";
  const [dressing, dress] = useState<string | null>(null);
  useEffect(() => { dress(null); }, [config?.mode, config?.customImage]);
  const localLook = useSyncExternalStore(subscribeLook, () =>
    stageWardrobeEnabled && allowBuiltin && choice.pack?.origin !== "extra" ? customLook(choice.vendor.packId, packs) : undefined);
  const stage = useMemo(() => {
    const local = characterAdapter();
    if (localLook) return { pack: localLook, adapter: local };
    return allowBuiltin
      ? workStage(choice.vendor.packId, choice.pack, local)
      : { pack: choice.pack, adapter: local };
  }, [allowBuiltin, choice.vendor.packId, choice.pack, localLook]);
  const pinned = !!config?.pin;
  const accent = choice.vendor.accent;
  const accent2 = choice.vendor.accent2;
  const favorite = choice.pinned && characterId(choice.vendor.packId) ? choice.vendor : undefined;
  // Unattributed aggregate speed can animate the rig, but is never shown
  // as a model measurement or used to invent a roster entry.
  const rate = actor?.row?.tps ?? snapshot?.totalTps ?? 0;
  const actorId = actor?.row?.id;
  const total = snapshot?.totalTps ?? 0;
  useEffect(() => {
    if (config?.mode !== "character" && config?.mode !== "dashboard") return;
    let timer: number | undefined;
    const tick = () => {
      if (document.hidden) return;
      const { tps, band, actorBand, delay } = motion.step(performance.now(), total,
        config.mode === "character" ? rate : 0, actorId, !IS_TAURI);
      setView(prev => prev.band === band && prev.tps === tps ? prev : { tps, band });
      if (config.mode === "character") setActorBand(actorBand);
      if (delay != null) timer = window.setTimeout(tick, delay);
    };
    const visibility = () => {
      window.clearTimeout(timer);
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", visibility);
    tick();
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [motion, config?.mode, total, rate, actorId]);
  const awake = actor && actor.kind !== "idle" && actor.kind !== "offline";
  const intensity = awake ? Math.max(.12, actor.row ? bubbleIntensity(actor.row) : intensityForTps(rate)) : 0;
  const stageBand = !awake ? "idle" : actorBand === "idle" ? "cruise" : actorBand;
  const workingPose = actor?.row?.taskActive && actor.kind !== "output" &&
    (actor.kind === "active" || actor.kind === "search" ? "think" : "focus");

  const active = view.tps > 0.05;
  const [responsePose, setResponding] = useState<string | null>(null);
  const displayName = charDisplayName(choice.pack, choice.vendor, locale);
  const canPin = !!choice.pack || choice.vendor.id !== "agent";

  // ===== 舞台状态（data-* 供调试/截图验证）=====
  const [stageInfo, setStageInfo] = useState<StageInfo>(EMPTY_STAGE);
  const onStageInfo = useCallback((info: StageInfo) => {
    setStageInfo((prev) =>
      prev.source === info.source && prev.packId === info.packId && prev.pose === info.pose &&
      prev.phase === info.phase && prev.error === info.error
        ? prev
        : info
    );
  }, []);

  const [reducedMotion, setReducedMotion] = useState(false);
  const focused = workingPose && stage.pack?.states.includes(workingPose) && !forcedPose && !reducedMotion
    && !config?.customImage ? workingPose : null;
  const greeting = responsePose && !forcedPose && !reducedMotion && !config?.customImage
    ? stage.pack?.states.includes(responsePose) ? responsePose
      : responsePose === "cheer" && stage.pack?.states.includes("greet") ? "greet" : null
    : null;
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  const togglePin = useCallback(() => {
    if (!config) return;
    setConfigError(null);
    if (config.pin) {
      patchConfig({ pin: null });
    } else if (canPin) {
      patchConfig({ pin: choice.pack ? choice.pack.id : choice.vendor.id });
    }
  }, [canPin, choice, config, patchConfig]);

  const onMode = useCallback((mode: SpeedHudConfig["mode"]) => {
    if (config && config.mode !== mode) patchConfig({ mode });
  }, [config, patchConfig]);

  // Resolve installed/custom packs before any worker requests the bundled sheets.
  if (!config || (config.mode === "office" && !scanned)) {
    return <div className={`speed-hud is-booting ${preview ? "is-preview" : ""}`} aria-busy="true" />;
  }

  const rootStyle = {
    "--hud-accent": accent,
    "--hud-accent2": accent2,
    "--character-ink": characterPaint(choice.vendor.packId,accent2),
    "--hud-glow": intensity.toFixed(3),
  } as CSSProperties;

  return (
    <div
      className={`speed-hud mode-${config.mode} ${preview ? "is-preview" : ""} ${reducedMotion ? "is-reduced" : ""}`}
      style={rootStyle}
      data-minimal={!!config.bubbleMinimal}
      data-passthrough={config.clickThrough}
      data-mode={config.mode}
      data-source={stageInfo.source}
      data-pack={stageInfo.packId ?? ""}
      data-pose={stageInfo.pose ?? ""}
      data-phase={stageInfo.phase}
      data-band={view.band}
      data-tps={view.tps.toFixed(2)}
      data-target-tps={(snapshot?.totalTps ?? 0).toFixed(2)}
      data-locale={locale}
      data-pinned={config.pin ?? ""}
      data-estimated={snapshot?.estimated ? "1" : "0"}
      data-preview={preview ? "1" : "0"}
      {...DRAG}
    >


      {config.mode === "dashboard" ? (
        <Dashboard favorite={favorite} key={scopeKey} reduced={reducedMotion} snapshot={snapshot} speed={view.tps} band={view.band} locale={locale} series={series} vendors={vendors} record={pulse.record} t={t} preview={preview} />
      ) : config.mode !== "character" ? (
        <Scene favorite={favorite} key={scopeKey} pulse={pulse} mode={config.mode} s={snapshot} vendors={vendors} packs={packs} locale={locale} reduced={reducedMotion} series={series}/>
      ) : (
        <CharacterStage
          wardrobe={stageWardrobeEnabled}
          key={stage.pack ? stage.pack.dir + ":" + stage.pack.packVersion : config.customImage ?? "none"}
          choice={{ ...choice, pack: stage.pack }}
          adapter={stage.adapter}
          placeholder={downloadFailed ? t("char.failed") : missingId ? t("char.download") : !scanned || config.customImage ? t("char.loading") : t("char.missing")}
          retry={downloadFailed ? retryDownload : undefined}
          desiredBand={stageBand}
          poseOverride={greeting ?? focused ?? forcedPose}
          intensity={greeting || focused ? Math.max(.25,intensity) : intensity}
          customImage={IS_TAURI ? config.customImage : null}
          frozenTimeSec={freezeSec}
          reducedMotion={reducedMotion}
          t={t}
          onInfo={onStageInfo}
        />
      )}

      {config.mode === "character" && <Wings snapshot={snapshot} reduced={reducedMotion} band={active ? view.band : "idle"} locale={locale} fallback={displayName} history={history} />}
      {config.mode==="character" && <MemoCompanion key={scopeKey+choice.vendor.id} status={actor} onPose={setResponding} files={config.bubbleFiles} fallback={displayName} s={snapshot} locale={locale} vendor={choice.vendor} vendors={vendors}/>}
      {downloadFailed && stage.pack?.origin === "crew" && stageInfo.phase === "ready" && (
        <button className="bubble-retry" title={t("char.failed")} onClick={retryDownload}>
          {locale === "zh" ? "内置角色 · 重试下载" : "Bundled · Retry download"}
        </button>
      )}
      <MiniToolbar
        onDress={stageWardrobeEnabled && config.mode === "character" && !config.customImage && choice.pack?.origin !== "extra"
          ? () => dress(choice.vendor.packId) : undefined}
        config={config}
        pinnedName={pinned ? displayName : ""}
        canPin={canPin}
        onMode={onMode}
        onTogglePin={togglePin}
        t={t}
        dragProps={DRAG}
      />
      {stageWardrobeEnabled && config.mode === "character" && dressing && <Wardrobe initial={dressing} packs={packs}
        zh={locale==="zh"} reduced={reducedMotion} close={()=>dress(null)} />}

      {stale && <div className="stale-badge" role="status">{t("badge.stale")}</div>}
      {configError && <div className="hud-error" role="alert">{configError}</div>}
      {preview && config.clickThrough && <div className="passthrough-note">{t("toolbar.passthrough")}</div>}
    </div>
  );
}
