import { memo, useCallback, useState, useEffect, useMemo, type CSSProperties } from "react";
import type { PoseBand, SpeedHudSnapshot } from "./types";
import type { SpeedT } from "./i18n";
import { formatMoney, formatMs, formatTokens, formatTps, formatTpsCompact } from "./format";
import { subscriptions, SubscriptionList } from "./Subscriptions";
import { IconBolt, IconCalendar, IconCoin, IconLayers, IconShield } from "./components";
import { DeviceRates, deviceSummary } from "./DeviceRates";
import { SpeedDial } from "./SpeedDial";
import { FeaturedArt, paint, Portrait } from "./MonitorArt";
import { appearance, snapshotActive, roster, actionLabel, type Member } from "./roster";
import { VENDORS, type VendorDef } from "./vendors";
import { runningMembers, gaugeChoice, dialPref, readDial } from "./dialModel";
import type { Reading } from "./monitorModel";
import type { CharacterId } from "./officeModel";
import { teams } from "./teams";
import { exchangeMs, type CrewGesture } from "./rig/crewMotion";
import { dialRole, skins, poses, turbineStage, dialRoles, type DialPose } from "./dialSkins";
import { catalog, DialCompanion, DialRack, TryControls } from "./DialCompanion";
import "./dashboard.css";
import "./dialSkins.css";

interface Props {
  snapshot: SpeedHudSnapshot | null;
  speed: number;
  band: PoseBand;
  locale: "zh" | "en";
  t: SpeedT;
  preview: boolean;
  reduced: boolean;
  series: Reading[];
  favorite?: VendorDef;
  vendors?: VendorDef[];
  record?: boolean;
}
const drag = { "data-tauri-drag-region": "" };
const inks: Record<PoseBand, string> = {
  idle: "#afc5e0",
  cruise: "#5dffcc",
  boost: "#4eedff",
  overdrive: "#c799ff",
  redline: "#ff91a8",
};
const human = (m: Member, zh: boolean) => (zh ? m.vendor?.zh : m.vendor?.en) ?? m.name;
const modelSpeed = (m: Member) => (m.estimated ? "≈" : "") + formatTps(m.tps);
function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      aria-hidden
    >
      <path d={back ? "M10 5l-7 7 7 7M4 12H21" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

const PilotPanel = memo(function PilotPanel({
  m,
  zh,
  reduced,
  record,
  pinned,
  pose,
  cycle,
  trial,
  gesture,
  open,
}: {
  m: Member;
  zh: boolean;
  reduced: boolean;
  record: boolean;
  pinned: boolean;
  pose: DialPose | null;
  cycle: () => void;
  trial: boolean;
  gesture?: CrewGesture;
  open: () => void;
}) {
  const role = dialRole(appearance(m)?.packId);
  const [covered, cover] = useState(false);
  const interacting = !!pose && !!role;
  useEffect(() => {
    if (!interacting) {
      cover(false);
      return;
    }
    const timer = window.setTimeout(() => cover(true), 460);
    return () => clearTimeout(timer);
  }, [interacting]);
  return (
    <aside className="dial-pilot" style={paint(m)} {...drag} data-pose={pose ?? "live"}>
      <div className="pilot-halo">
        <i />
        <i />
      </div>
      <FeaturedArt
        target={m}
        model={m}
        zh={zh}
        paused={reduced || (covered && interacting)}
        cheer={record}
        gesture={gesture}
      />
      {role && (
        <DialCompanion
          key={String(reduced)}
          reduced={reduced}
          role={role}
          pose={pose}
          cycle={cycle}
          zh={zh}
        />
      )}
      {trial ? (
        <div className="dial-badge">{human(m, zh)}</div>
      ) : (
        <button type="button" className="pilot-label" title={m.source + " · " + m.name} onClick={open}>
          <span>
            <i />
            {pinned ? (zh ? "已关注 · " : "Pin · ") + actionLabel(m.kind, zh) : actionLabel(m.kind, zh)}
            <Arrow />
          </span>
          <strong>{human(m, zh)}</strong>
          <b>
            {m.estimated ? "≈" : ""}
            {formatTpsCompact(m.tps)} <small>tok/s</small>
          </b>
        </button>
      )}
    </aside>
  );
});

type DetailProps = {
  s: Props["snapshot"];
  t: SpeedT;
  zh: boolean;
  models: Member[];
  fixed: string;
  initialDevices: boolean;
  select: (id: string) => void;
  back: () => void;
};
function Details({ s, t, zh, models, fixed, select, back, initialDevices }: DetailProps) {
  const [byDevice, toggle] = useState(initialDevices);
  const [page, turn] = useState(() => Math.max(0, Math.floor(models.findIndex((m) => m.id === fixed) / 4)));
  const accounts = subscriptions(s);
  const devices = byDevice && s?.network;
  const count = Math.max(1, Math.ceil(models.length / 4)),
    current = Math.min(page, count - 1);
  const max = Math.max(0.01, models[0]?.tps ?? 0);
  const today = s?.today,
    price = today?.tokens ? formatMoney((today.cost * 1e6) / today.tokens, today.currency) : "—";
  const stats = [
    [<IconCalendar />, zh ? t("card.today") : "Tokens today", formatTokens(today?.tokens), t("today.tokens")],
    [
      <IconCoin />,
      zh ? "今日费用" : "Cost today",
      formatMoney(today?.cost, today?.currency),
      s?.outputUsdPerSec != null
        ? (zh ? "输出 " : "Output ") + "≈" + formatMoney(s.outputUsdPerSec, "USD") + "/s"
        : t("cost.perM") + " " + price,
    ],
    [
      <IconBolt />,
      t("perf.ttft"),
      formatMs(s?.performance.ttftAvgMs),
      t("perf.samples", { n: s?.performance.ttftSamples ?? 0 }),
    ],
  ] as const;
  return (
    <main className="dash-panel" {...drag}>
      <header {...drag}>
        <button type="button" onClick={back} className="dash-back">
          <Arrow back />
          {zh ? "返回速度表" : "Back to gauge"}
        </button>
        <strong>
          {s?.estimated ? "≈" : ""}
          {s ? formatTps(s.totalTps) : "—"} <small>tok/s</small>
        </strong>
      </header>
      <div className="dash-stats">
        {stats.map(([icon, label, value, hint]) => (
          <div key={label}>
            {icon}
            <span>{label}</span>
            <strong title={value}>{value}</strong>
            <small title={hint}>{hint}</small>
          </div>
        ))}
      </div>
      <div className="dash-lists">
        <section>
          <h3>
            <IconLayers />
            {s?.network ? (
              <button className="dash-switch" type="button" onClick={() => toggle((v) => !v)}>
                {devices ? (zh ? "设备速度" : "Devices") : t("card.models")} ⇄
              </button>
            ) : (
              t("card.models")
            )}
            {!devices && count > 1 ? (
              <button
                type="button"
                className="dial-next"
                aria-label={zh ? "下一页模型" : "Next models"}
                onClick={() => turn((current + 1) % count)}
              >
                {current + 1}/{count} ›
              </button>
            ) : (
              <small>tok/s</small>
            )}
          </h3>
          {devices ? (
            devices.devices.some((d) => d.included) ? (
              <DeviceRates devices={devices.devices} />
            ) : (
              <p>{zh ? "暂无已选设备" : "No devices selected"}</p>
            )
          ) : (
            <>
              {!models.length && <p>{t("models.empty")}</p>}
              {models.slice(current * 4, current * 4 + 4).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="dash-row dial-member"
                  aria-pressed={fixed === m.id}
                  style={paint(m)}
                  title={
                    m.source +
                    " · " +
                    m.name +
                    " · " +
                    t("models.concurrency", { n: m.streams }) +
                    "\n" +
                    (zh ? "点击关注，再点恢复自动" : "Click to follow, again for auto")
                  }
                  onClick={() => select(fixed === m.id ? "" : m.id)}
                >
                  <Portrait model={m} />
                  <span className="dial-member-name">
                    {m.name}
                    <small>{m.source}</small>
                  </span>
                  <b>{modelSpeed(m)}</b>
                  <i>
                    <em style={{ width: (100 * m.tps) / max + "%" }} />
                  </i>
                </button>
              ))}
              {models.length > 0 && (
                <button className="dial-auto" type="button" disabled={!fixed} onClick={() => select("")}>
                  {fixed
                    ? zh
                      ? "↻ 恢复自动跟随"
                      : "↻ Follow fastest"
                    : zh
                      ? "自动跟随 · 点模型固定关注"
                      : "Auto · Select a model to pin"}
                </button>
              )}
            </>
          )}
        </section>
        <section>
          <h3>
            <IconShield />
            {t("card.quota")}
            <small>{zh ? "已用 / 余额" : "Used / balance"}</small>
          </h3>
          {!accounts.length && <p>{t("quota.empty")}</p>}
          <SubscriptionList accounts={accounts} locale={zh ? "zh" : "en"} now={s?.ts ?? 0} />
        </section>
      </div>
      <footer {...drag}>
        {s?.network && <small title={deviceSummary(s.network, zh)}>{deviceSummary(s.network, zh)}</small>}
        {t("today.active")} <b>{s?.activeSessions ?? 0}</b>
        <span />
        {t("today.streams")} <b>{s?.activeStreams ?? 0}</b>
      </footer>
    </main>
  );
}

const empty: Reading[] = [];
export function Dashboard({
  snapshot: s,
  speed,
  series = empty,
  band,
  locale,
  t,
  preview,
  reduced,
  favorite,
  vendors = VENDORS,
  record = false,
}: Props) {
  const [details, show] = useState<"models" | "devices" | null>(null);
  const openModels = useCallback(() => show("models"), []);
  const [pref, set] = useState(readDial);
  const [fixed, pin] = useState("");
  const [following, follow] = useState("");
  const zh = locale === "zh";
  const models = useMemo(() => runningMembers(roster(s, vendors)), [s, vendors]);
  const lead = models[0]?.id ?? "";
  // A brief lead change should not reload the rig. The total speed always stays live.
  const stillPresent = !!following && models.some((m) => m.id === following);
  useEffect(() => {
    if (lead === following) return;
    if (!stillPresent) {
      follow(lead);
      return;
    }
    const timer = window.setTimeout(() => follow(lead), 1500);
    return () => clearTimeout(timer);
  }, [lead, following, stillPresent]);
  useEffect(() => {
    if (fixed && !models.some((m) => m.id === fixed)) pin("");
  }, [fixed, models]);
  useEffect(() => {
    if (!details) return;
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") show(null);
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [details]);
  const current = gaugeChoice(models, fixed, following);
  const [trial, previewRole] = useState<CharacterId | null>(null);
  const [demoLevel, setLevel] = useState(0);
  const [pose, setPose] = useState<DialPose | null>(null);
  const [gesture, signal] = useState<CrewGesture>();
  useEffect(() => {
    if (!gesture) return;
    const timer = window.setTimeout(() => signal(undefined), exchangeMs);
    return () => clearTimeout(timer);
  }, [gesture]);
  const last = current && favorite ? dialRole(favorite.packId) : dialRole(current?.vendor?.packId);
  const role = trial ?? last;
  const design = role ? skins[role] : null;
  const pilot = trial
    ? catalog.find((entry) => entry.role === trial)?.member
    : !pref.solo && current && (favorite ? { ...current, artwork: favorite } : current);
  const [sweep, replay] = useState(0);
  const ready = !!s;
  useEffect(() => {
    if (ready && !reduced) replay(performance.now());
  }, [ready, reduced]);
  useEffect(() => {
    if (!sweep) return;
    const timer = window.setTimeout(() => replay(0), 1550);
    return () => clearTimeout(timer);
  }, [sweep]);
  const level = trial ? demoLevel : turbineStage(band);
  const move = useCallback(
    (next: DialPose | null) => {
      setPose(next);
      if (!reduced)
        signal({
          kind: next === "point" ? "dispatch" : "wave",
          start: performance.now(),
          reply: false,
          direction: -1,
        });
    },
    [reduced],
  );
  const cycle = useCallback(() => move(poses[pose ? poses.indexOf(pose) + 1 : 0] ?? null), [pose, move]);
  useEffect(() => {
    if (!pose || trial) return;
    const timer = window.setTimeout(() => move(null), 4800);
    return () => clearTimeout(timer);
  }, [move, pose, trial]);
  useEffect(() => {
    if (!trial) setPose(null);
  }, [current?.id, trial, pref.solo, details]);
  const inGallery = !!trial;
  useEffect(() => {
    if (!inGallery) return;
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") previewRole(null);
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const n = dialRoles.length;
        previewRole((id) =>
          id ? dialRoles[(dialRoles.indexOf(id) + (e.key === "ArrowLeft" ? n - 1 : 1)) % n] : null,
        );
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [inGallery]);
  useEffect(() => {
    if (reduced || trial || !level) return;
    signal({
      kind: level === 2 ? "cheer" : "dispatch",
      start: performance.now(),
      reply: false,
      direction: -1,
    });
  }, [level, trial, reduced]);
  const today = s?.today;
  // The animation director can be idle during a slow stream or a tool call.
  const status = !s
    ? "—"
    : s.totalTps > 0
      ? band === "idle"
        ? actionLabel("output", zh)
        : t(`status.${band}`)
      : snapshotActive(s)
        ? actionLabel("active", zh)
        : t("status.idle");
  function update(next: typeof pref) {
    set(next);
    try {
      localStorage.setItem(dialPref, JSON.stringify(next));
    } catch {
      /* use window settings */
    }
  }
  function select(id: string) {
    pin(id);
    if (id && pref.solo) update({ ...pref, solo: false });
    show(null);
  }
  const member = current
    ? current.source + " · " + current.name
    : snapshotActive(s)
      ? zh
        ? "工作中，等待模型明细"
        : "Working · Waiting for details"
      : t("status.subIdle");
  const toggle = pref.solo ? (zh ? "显示角色" : "Show pilot") : zh ? "纯表盘" : "Dial only";
  const label = zh ? "查看模型与额度" : "Models and quota";
  return (
    <div
      className="dial-view"
      data-pilot={!!pilot}
      data-detail={!!details}
      {...drag}
      data-skin={role ?? "classic"}
      data-trial={inGallery}
      data-stage={sweep ? 0 : level}
      data-sweep={!!sweep}
      style={
        {
          "--ion": design?.start ?? inks[band],
          "--metal": role ? teams[role].paint : undefined,
          "--dial-start": design?.start,
          "--dial-end": design?.end,
          "--glass": design?.glass,
        } as CSSProperties
      }
    >
      {details ? (
        <Details
          initialDevices={details === "devices"}
          s={s}
          t={t}
          zh={zh}
          models={models}
          fixed={fixed}
          select={select}
          back={() => show(null)}
        />
      ) : (
        <>
          <SpeedDial
            role={role}
            sweep={sweep}
            speed={speed}
            target={s?.totalTps ?? null}
            estimated={!!s?.estimated}
            status={status}
            reduced={reduced}
            seconds={pref.seconds}
            changeWindow={() => update({ ...pref, seconds: pref.seconds === 30 ? 120 : 30 })}
            series={series}
            zh={zh}
          />
          {pilot && (
            <PilotPanel
              m={pilot}
              trial={inGallery}
              pose={pose}
              cycle={cycle}
              gesture={gesture}
              zh={zh}
              reduced={reduced}
              record={record && !trial && pilot.id === models[0]?.id && pilot.tps > 0}
              pinned={!!fixed}
              open={openModels}
            />
          )}
          {current && !trial && (
            <button
              className="dial-layout"
              type="button"
              onClick={() => update({ ...pref, solo: !pref.solo })}
              aria-pressed={pref.solo}
              title={toggle}
            >
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                aria-hidden
              >
                {pref.solo ? (
                  <path d="M5 21v-2a7 6 0 0 1 14 0v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0" />
                ) : (
                  <path d="M4 19a10 10 0 1 1 16 0H4M12 14l6-6M12 15h.01" />
                )}
              </svg>
              {toggle}
            </button>
          )}
          <button
            type="button"
            className="skin-library"
            onClick={() => {
              if (trial) {
                previewRole(null);
                setPose(null);
              } else {
                setLevel(turbineStage(band));
                previewRole(last ?? "gpt");
                setPose(null);
              }
            }}
          >
            {trial ? (zh ? "‹ 返回" : "‹ Back") : zh ? "表盘图鉴" : "Gallery"}
          </button>
          {trial ? (
            <>
              <DialRack role={trial} choose={previewRole} zh={zh} />
              <TryControls
                zh={zh}
                pose={pose}
                act={move}
                stage={demoLevel}
                expand={() => setLevel((demoLevel + 1) % 3)}
                replay={() => replay(performance.now())}
                reduced={reduced}
              />
            </>
          ) : (
            <>
              <button
                type="button"
                className="orb-label"
                aria-label={label}
                title={label}
                onClick={openModels}
              >
                <span className="dash-id">
                  <strong title={member}>{member}</strong>
                  <small>
                    {t("today.active")} {s?.activeSessions ?? 0} · {t("today.streams")}{" "}
                    {s?.activeStreams ?? 0}
                  </small>
                </span>
                <span>
                  <small>{zh ? "今日 Token" : "Tokens today"}</small>
                  <b>{formatTokens(today?.tokens)}</b>
                </span>
                <span>
                  <small>{t("cost.today")}</small>
                  <b>{formatMoney(today?.cost, today?.currency)}</b>
                </span>
                <span>
                  <small>{zh ? "首字" : "TTFT"}</small>
                  <b>{formatMs(s?.performance.ttftAvgMs)}</b>
                </span>
                <Arrow />
              </button>
              {s?.network && (
                <button
                  className="dial-network"
                  type="button"
                  onClick={() => show("devices")}
                  title={deviceSummary(s.network, zh)}
                >
                  {deviceSummary(s.network, zh)}
                </button>
              )}
            </>
          )}
        </>
      )}
      {preview && (
        <small className="orb-preview" title={t("badge.preview")}>
          DEMO
        </small>
      )}
    </div>
  );
}
