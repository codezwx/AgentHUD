import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { formatCountdown, formatMoney, formatSeconds, formatTokens, formatTpsCompact } from "./format";
import { characterPaint } from "./teams";
import { MonitorScope } from "./MonitorScope";
import { appearance, isWorking, snapshotActive, actionLabel, type Member } from "./roster";
import { seriesFor, type Reading, type Signal } from "./monitorModel";
import type { SpeedHudSnapshot } from "./types";
import { Portrait, paint, FeaturedArt } from "./MonitorArt";
import { MonitorArena } from "./MonitorArena";
import { fillPair, themeNames, readTheme, type Theme } from "./arenaModel";
import { HardwarePanel, useHardware } from "./MonitorHardware";
import { IS_TAURI } from "./preview";
import "./monitor.css";
import "./arena.css";
const pagesMenu = {
  overview: ["总览", "Overview"],
  arena: ["擂台", "Duel"],
  overlay: ["曲线", "Overlay"],
  hardware: ["硬件", "Hardware"],
};
type MonitorPage = keyof typeof pagesMenu;

const glyphs = [
  "M4 4h16v12H9l-5 4zM8 8h8M8 12h5",
  "M3 12h4l3-9 4 18 3-9h4",
  "M13 2L4 14h7l-1 8 10-13h-8z",
  "M12 2l10 6-10 6L2 8zM2 12l10 6 10-6M2 16l10 6 10-6",
  "M12 2v20M17 7Q16 5 12 5C5 5 5 12 12 12S19 19 12 19Q8 19 6 16",
  "M12 7v5l4 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9",
];
function MetricGlyph({ id }: { id: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={glyphs[id]} />
    </svg>
  );
}

type Frame = { s: SpeedHudSnapshot | null; rows: Member[]; series: Reading[]; stats: ReactNode };
type Target = Pick<Member, "id" | "name" | "source" | "color" | "vendor" | "artwork">;

const percent = (n: number, total: number) =>
  total > 0 ? Math.round(100 * Math.min(1, n / total)) + "%" : "—";

function Spotlight({
  target,
  models,
  zh,
  total,
  paused,
  back,
  close,
  choose,
}: {
  target: Target;
  models: Member[];
  zh: boolean;
  total: number;
  paused: boolean;
  back: () => void;
  close: () => void;
  choose: (m: Member) => void;
}) {
  const index = models.findIndex((m) => m.id === target.id);
  const m = models[index];
  const step = (dir: number) => choose(models[index < 0 ? 0 : (index + dir + models.length) % models.length]);
  const only = !models.length || (models.length === 1 && index === 0);
  const share = m && total > 0 ? Math.min(1, m.tps / total) : 0;
  return (
    <section className="model-focus" style={paint(target)}>
      <FeaturedArt key={target.id} target={target} model={m} zh={zh} paused={paused} />
      <div className="model-console">
        <div className="model-controls">
          <button onClick={close}>‹ {zh ? "模型列表" : "Models"}</button>
          <button aria-label={zh ? "上个模型" : "Previous model"} disabled={only} onClick={() => step(-1)}>
            ‹
          </button>
          <button aria-label={zh ? "下个模型" : "Next model"} disabled={only} onClick={() => step(1)}>
            ›
          </button>
          <button onClick={back}>{zh ? "返回总览" : "Overview"} ×</button>
        </div>
        <div className="focus-source">
          <b>{target.source}</b>
          <span>{m ? actionLabel(m.kind, zh) : zh ? "暂无活动" : "Inactive"}</span>
        </div>
        <h2 title={target.name}>{target.name}</h2>
        <div className="focus-readings">
          <div>
            <span>{zh ? "模型速度" : "Speed"} · tok/s</span>
            <b>{m ? (m.estimated ? "≈" : "") + formatTpsCompact(m.tps) : "—"}</b>
          </div>
          <div>
            <span>{zh ? "并发流" : "Streams"}</span>
            <b>{m?.streams ?? "—"}</b>
          </div>
          <div>
            <span>{zh ? "吞吐占比" : "Share"}</span>
            <b>{m ? percent(m.tps, total) : "—"}</b>
          </div>
        </div>
        <div className="focus-meter">
          <i style={{ width: 100 * share + "%" }} />
        </div>
      </div>
    </section>
  );
}

export function Monitor({
  zh,
  simulated = false,
  initialPage = "overview",
  ...live
}: Frame & { zh: boolean; simulated?: boolean; initialPage?: MonitorPage }) {
  const [tab, view] = useState<MonitorPage>(initialPage);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [palette, reveal] = useState(false);
  const [pair, setPair] = useState<Member[]>([]);
  const [lines, setLines] = useState<Member[]>([]);
  const hardware = useHardware(tab === "hardware", simulated || !IS_TAURI);
  const [seconds, range] = useState(30);
  const [held, freeze] = useState<(Frame & { hardware: typeof hardware }) | null>(null);
  const [details, expand] = useState(false);
  const [target, select] = useState<Target | null>(null);
  const [page, flip] = useState(0);
  const { s, series, rows, stats } = held ?? live;
  const active = snapshotActive(s);
  const models = rows.filter(isWorking);
  useEffect(() => {
    if (!models.length) return;
    if (tab === "arena" && pair.length < 2) setPair(fillPair(pair, models));
    if (tab === "overlay" && !lines.length) setLines(models.slice(0, 6));
  }, [tab, rows, pair, lines]);
  // Keep selections by model identity, picking up changes to the active artwork.
  const selection = (tab === "arena" ? pair : lines).map(
    (entry) => models.find((m) => m.id === entry.id) ?? entry,
  );
  const focused = target && (models.find((m) => m.id === target.id) ?? target);
  const colorOwner = tab === "arena" || tab === "overlay" ? selection[0] : (focused ?? models[0]);
  const tint =
    theme === "actor" && colorOwner
      ? characterPaint(appearance(colorOwner)?.packId, colorOwner.color)
      : themeNames[theme][2];
  const total = s?.totalTps ?? 0;
  const pages = Math.max(1, Math.ceil(models.length / 3));
  const current = Math.min(page, pages - 1);
  const pause = held
    ? zh
      ? "继续实时显示"
      : "Resume live view"
    : zh
      ? "暂停显示，后台继续采样"
      : "Hold display while sampling continues";
  const back = () => {
    expand(false);
    select(null);
    flip(0);
  };
  const choose = (m: Member) => {
    select(m);
    expand(true);
  };
  return (
    <main
      className="live-scene live-monitor"
      data-tauri-drag-region=""
      data-hold={!!held}
      data-theme={theme}
      data-view={tab}
      style={
        { "--theme": tint, "--theme-ray": theme === "actor" ? tint : themeNames[theme][3] } as CSSProperties
      }
      onKeyDown={(e) => {
        if (e.key === "Escape" && !(e.target as Element).closest(".scope")) {
          if (palette) reveal(false);
          else if (tab !== "overview") view("overview");
          else if (target) select(null);
          else if (details) back();
          else freeze(null);
        }
      }}
    >
      <header data-tauri-drag-region="">
        <div className="monitor-pages">
          {(Object.keys(pagesMenu) as MonitorPage[]).map((key) => (
            <button
              key={key}
              data-tab={key}
              aria-pressed={tab === key}
              onClick={() => {
                if (held && key !== tab && (tab === "hardware" || key === "hardware")) freeze(null);
                if (key === "overview") back();
                view(key);
                reveal(false);
              }}
            >
              {pagesMenu[key][zh ? 0 : 1]}
            </button>
          ))}
        </div>
        <small
          className="monitor-state"
          title={held && s ? new Date(s.ts).toLocaleTimeString() : (s?.windowMs ?? 3000) / 1000 + "s"}
        >
          {held ? "HOLD" : simulated || !IS_TAURI ? "DEMO" : active ? "LIVE" : "IDLE"}
        </small>
        <nav aria-label={zh ? "观察窗口" : "History window"}>
          <button
            className="theme-toggle"
            aria-label={zh ? "仪表盘主题" : "Themes"}
            title={zh ? "仪表盘主题" : "Themes"}
            aria-expanded={palette}
            onClick={() => reveal(!palette)}
          >
            <i />
          </button>
          <div>
            {[30, 120].map((n) => (
              <button key={n} aria-pressed={seconds === n} onClick={() => range(n)}>
                {n}s
              </button>
            ))}
          </div>
          <button
            className="monitor-hold"
            title={pause}
            aria-label={pause}
            aria-pressed={!!held}
            disabled={!s}
            onClick={() => freeze(held ? null : { ...live, hardware })}
          >
            <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden>
              <path fill="currentColor" d={held ? "M5 2L18 10L5 18Z" : "M4 3H8V17H4ZM12 3H16V17H12Z"} />
            </svg>
          </button>
        </nav>
      </header>
      {palette && (
        <div className="theme-shade" onClick={() => reveal(false)}>
          <div className="theme-list">
            {(Object.keys(themeNames) as Theme[]).map((key) => (
              <button
                key={key}
                data-skin={key}
                aria-pressed={key === theme}
                onClick={() => {
                  setTheme(key);
                  try {
                    localStorage.setItem("agenthud-monitor-theme", key);
                  } catch {}
                }}
              >
                <i style={{ background: themeNames[key][2] }} />
                {themeNames[key][zh ? 0 : 1]}
                {theme === key ? " ✓" : ""}
              </button>
            ))}
          </div>
        </div>
      )}
      {tab === "hardware" ? (
        <HardwarePanel
          hardware={held?.hardware ?? hardware}
          series={series}
          seconds={seconds}
          zh={zh}
          simulated={simulated || !IS_TAURI}
        />
      ) : tab !== "overview" ? (
        <MonitorArena
          key={tab}
          overlay={tab === "overlay"}
          models={models}
          selection={selection}
          choose={tab === "arena" ? setPair : setLines}
          zh={zh}
          seconds={seconds}
          series={series}
          paused={!!held}
        />
      ) : (
        <>
          <MonitorScope
            key={target?.id ?? "all"}
            modelId={target?.id}
            series={series}
            seconds={seconds}
            zh={zh}
            paused={!!held}
          />
          {focused ? (
            <Spotlight
              target={focused}
              models={models}
              zh={zh}
              total={total}
              paused={!!held}
              back={back}
              close={() => select(null)}
              choose={choose}
            />
          ) : details ? (
            <div className="monitor-detail">
              <div className="monitor-detail-head">
                <button onClick={back}>‹　{zh ? "总览" : "Overview"}</button>
                <span>{zh ? "选择模型查看独立曲线" : "Select a model to inspect"}</span>
                <div>
                  <button
                    disabled={pages === 1}
                    aria-label={zh ? "上一页" : "Previous"}
                    onClick={() => flip((current + pages - 1) % pages)}
                  >
                    ‹
                  </button>
                  {current + 1}/{pages}
                  <button
                    disabled={pages === 1}
                    aria-label={zh ? "下一页" : "Next"}
                    onClick={() => flip((current + 1) % pages)}
                  >
                    ›
                  </button>
                </div>
              </div>
              {models.slice(current * 3, current * 3 + 3).map((m) => (
                <button
                  className="monitor-model"
                  key={m.id}
                  style={paint(m)}
                  onClick={() => choose(m)}
                  title={m.source + " · " + m.name}
                >
                  <Portrait model={m} />
                  <span className="monitor-identity">
                    <b>{m.name}</b>
                    <small>
                      {m.source}　·　{actionLabel(m.kind, zh)}
                    </small>
                  </span>
                  <Spark series={series} seconds={seconds} signal="tps" id={m.id} />
                  <span className="model-weight">
                    {percent(m.tps, total)}
                    <i>
                      <i style={{ width: (total > 0 ? (100 * m.tps) / total : 0) + "%" }} />
                    </i>
                  </span>
                  <span className="model-output">
                    <b>
                      {m.estimated ? "≈" : ""}
                      {formatTpsCompact(m.tps)}
                    </b>{" "}
                    tok/s
                  </span>
                </button>
              ))}
              {!models.length && (
                <p className="monitor-empty">
                  {active
                    ? zh
                      ? "工作中，等待模型明细"
                      : "Working · Waiting for model details"
                    : zh
                      ? "当前没有活跃模型"
                      : "No active models"}
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="monitor-split">
                {models.length ? (
                  models.slice(0, 3).map((m) => (
                    <button
                      className="monitor-leader"
                      style={paint(m)}
                      key={m.id}
                      onClick={() => choose(m)}
                      title={m.name + " · " + m.source + " · " + formatTpsCompact(m.tps) + " tok/s"}
                    >
                      <Portrait model={m} />
                      <b>{m.vendor?.en ?? m.name}</b>
                      <em>{percent(m.tps, total)}</em>
                    </button>
                  ))
                ) : (
                  <span>
                    {!s
                      ? zh
                        ? "等待连接"
                        : "Connecting"
                      : active
                        ? zh
                          ? "工作中，等待模型明细"
                          : "Working · Waiting for details"
                        : zh
                          ? "等待模型开始工作"
                          : "Waiting for model activity"}
                  </span>
                )}
                <button className="monitor-more" disabled={!models.length} onClick={() => expand(true)}>
                  {zh ? "模型" : "Models"} {models.length} <b>›</b>
                </button>
                <div className="monitor-share" aria-hidden>
                  {total > 0 &&
                    models
                      .slice(0, 3)
                      .map((m) => (
                        <i key={m.id} style={{ ...paint(m), width: (100 * m.tps) / total + "%" }} />
                      ))}
                </div>
              </div>
              <Tiles s={s} series={series} zh={zh} seconds={seconds} />
            </>
          )}
        </>
      )}
      <footer data-tauri-drag-region="">{stats}</footer>
    </main>
  );
}

type WindowProps = { series: Reading[]; seconds: number };
function Spark({ series, seconds, signal, id }: { signal: Signal | "cost"; id?: string } & WindowProps) {
  const { segments, max } = seriesFor(series, signal, seconds, id);
  if (max === null) return <span className="spark-empty" />;
  return (
    <svg className="signal-spark" aria-hidden viewBox="0 0 84 32">
      {segments.map((seg, i) => {
        const xy = seg.map((p) => [2 + p.x * 79, 28 - (p.v * 24) / (max || 1)]);
        const [x, y] = xy[xy.length - 1];
        return (
          <g key={i}>
            <path d={"M" + xy.join(" ") + "V32H" + xy[0][0] + "Z"} opacity=".13" fill="currentColor" />
            <polyline
              points={xy.join(" ")}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              fill="none"
            />
            <circle cx={x} cy={y} r="2.5" fill="currentColor" />
          </g>
        );
      })}
    </svg>
  );
}

function Tiles({ s, series, zh, seconds }: Pick<Frame, "s"> & WindowProps & { zh: boolean }) {
  const next = s?.quota?.agents
    .flatMap((a) => a.quotas.map((q) => ({ ...q, source: a.source })))
    .filter((q) => q.resetAt && q.resetAt > s.ts)
    .sort((a, b) => a.resetAt! - b.resetAt!)[0];
  const tiles = [
    [zh ? "活跃会话" : "Sessions", s?.activeSessions ?? "—"],
    [zh ? "并发流" : "Streams", s?.activeStreams ?? "–"],
    [zh ? "平均首字" : "Avg. TTFT", formatSeconds(s?.performance.ttftAvgMs)],
    [zh ? "今日 Token" : "Today", formatTokens(s?.today?.tokens)],
    [
      zh ? "输出估价 / 秒" : "Est. output / s",
      s?.outputUsdPerSec != null ? "≈" + formatMoney(s.outputUsdPerSec, "USD") : "–",
    ],
    [
      next ? next.source + " · " + (zh ? next.labelZh : next.labelEn) : zh ? "下次重置" : "Next reset",
      next && s ? formatCountdown(next.resetAt, s.ts) : "–",
    ],
  ];
  const [order, sort] = useState<number[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem("speed-tile-order") ?? "null");
      if (Array.isArray(ids) && ids.length === 6 && [0, 1, 2, 3, 4, 5].every((id) => ids.includes(id)))
        return ids;
    } catch {}
    return [0, 1, 2, 3, 4, 5];
  });
  const [picked, pick] = useState<number | null>(null);

  return (
    <section
      className="metrics"
      onKeyDown={(e) => {
        if (e.key === "Escape") pick(null);
      }}
    >
      {order.map((id, i) => (
        <button
          key={id}
          style={
            {
              "--signal": ["#ad9cff", "#55efcd", "#ffc37a", "#73bcff", "#ffa4d6", "#62e5fa"][id],
            } as CSSProperties
          }
          title={tiles[id][0] + " · " + (zh ? "依次点击两个指标交换位置" : "Select two tiles to swap")}
          aria-pressed={picked === i}
          onClick={() => {
            if (picked == null) {
              pick(i);
              return;
            }
            const copy = order.slice();
            [copy[picked], copy[i]] = [copy[i], copy[picked]];
            sort(copy);
            pick(null);
            try {
              localStorage.setItem("speed-tile-order", JSON.stringify(copy));
            } catch {}
          }}
        >
          <span>
            <MetricGlyph id={id} />
            <span>{tiles[id][0]}</span>
          </span>
          <strong data-length={String(tiles[id][1]).length} data-wide={String(tiles[id][1]).length > 5}>
            {tiles[id][1]}
          </strong>
          {(id < 3 || id === 4) && String(tiles[id][1]).length <= 8 && (
            <Spark
              series={series}
              seconds={seconds}
              signal={(["sessions", "streams", "ttft", "tps", "cost"] as const)[id]}
            />
          )}
          {id === 5 && next && (
            <span className="quota-track">
              <i style={{ width: Math.max(0, Math.min(100, next.usedPct)) + "%" }} />
            </span>
          )}
          {id === 3 && s?.today && <small>{formatMoney(s.today.cost, s.today.currency)}</small>}
        </button>
      ))}
    </section>
  );
}
