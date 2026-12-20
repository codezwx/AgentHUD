import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { actionLabel, appearance, type Member } from "./roster";
import { seriesFor, type Reading } from "./monitorModel";
import {
  metrics,
  metricValue,
  units,
  titles,
  leader,
  liveValue,
  plotColors,
  pickOpponent,
  type Metric,
} from "./arenaModel";
import { FeaturedArt, Portrait } from "./MonitorArt";
import { characterId } from "./officeModel";
import { teams } from "./teams";
import { sprite } from "./furnishings";

type Props = {
  models: Member[];
  series: Reading[];
  seconds: number;
  paused: boolean;
  zh: boolean;
  selection: Member[];
  choose: (items: Member[]) => void;
  overlay: boolean;
};
const styleFor = (paint: string) => ({ "--paint": paint }) as CSSProperties;
const name = (m: Member) => m.vendor?.en ?? m.name;
const at = (ts: number) => new Date(ts).toTimeString().slice(0, 8);
function compareName(model: Member) {
  return model.source + " · " + model.name;
}

function ModelPicker({
  models,
  zh,
  selection,
  choose,
  overlay,
  slot,
  close,
}: Props & { slot: number; close: () => void }) {
  const [list] = useState(() => [
    ...selection,
    ...models.filter((m) => !selection.some((x) => x.id === m.id)),
  ]);
  const [draft, update] = useState(selection);
  const available = [...list, ...models.filter((m) => !list.some((x) => x.id === m.id))];
  const all = available.length > 0 && draft.length === available.length;
  return (
    <div
      className="battle-picker"
      role="dialog"
      aria-label={zh ? "选择模型" : "Choose models"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div>
        <b>
          {overlay
            ? zh
              ? "叠加模型"
              : "Overlay"
            : slot === 0
              ? zh
                ? "左侧选手"
                : "Left slot"
              : zh
                ? "右侧选手"
                : "Right slot"}
        </b>
        {overlay && (
          <>
            <span>
              {draft.length} / {available.length}
            </span>
            <button onClick={() => update(all ? [] : available)}>
              {all ? (zh ? "清空" : "Clear") : zh ? "全选" : "All"}
            </button>
            <button
              className="apply-picks"
              disabled={!draft.length}
              onClick={() => {
                choose(draft);
                close();
              }}
            >
              {zh ? "应用" : "Apply"}
            </button>
          </>
        )}
        <button autoFocus onClick={close} aria-label={zh ? "关闭" : "Close"}>
          ×
        </button>
      </div>
      <section>
        {available.map((item) => {
          const m = models.find((x) => x.id === item.id);
          const selected = draft.some((x) => x.id === item.id);
          const id = characterId(appearance(item)?.packId);
          return (
            <button
              key={item.id}
              data-role={id}
              title={compareName(item)}
              aria-pressed={overlay ? selected : selection[slot]?.id === item.id}
              style={styleFor(id ? teams[id].paint : "#8cdfff")}
              onClick={() => {
                if (overlay) update(selected ? draft.filter((x) => x.id !== item.id) : [...draft, item]);
                else {
                  choose(pickOpponent(selection, slot, item));
                  close();
                }
              }}
            >
              <Portrait model={item} />
              <span>
                <b>{item.name}</b>
                <small>
                  {item.source} · {m ? metricValue(m.tps, m.estimated) : "—"}
                </small>
              </span>
              {overlay && selected ? (
                <i>✓</i>
              ) : !overlay && selected ? (
                <i>{selection[0]?.id === item.id ? "L" : "R"}</i>
              ) : null}
            </button>
          );
        })}
        {!available.length && <p>{zh ? "等待工作中的模型" : "Waiting for models"}</p>}
      </section>
    </div>
  );
}

function Duelist({
  side,
  model,
  entry,
  win,
  cheer,
  color,
  paused,
  zh,
  open,
  metric,
  value,
}: {
  side: number;
  model?: Member;
  entry?: Member;
  win: boolean;
  cheer: boolean;
  color: string;
  paused: boolean;
  zh: boolean;
  open: () => void;
  metric: Metric;
  value: number | null;
}) {
  const id = characterId(entry && appearance(entry)?.packId);
  return (
    <div
      className="fighter"
      data-side={side}
      data-cheer={cheer}
      data-winning={win}
      data-id={id}
      style={styleFor(color)}
    >
      <div className="battle-lights" />
      <div className="speed-lines" />
      {entry ? (
        <FeaturedArt key={entry.id} target={entry} model={model} paused={paused} zh={zh} cheer={cheer} />
      ) : (
        <span className="fighter-empty">?</span>
      )}
      {cheer && (
        <div className="pass-flare" aria-hidden>
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} style={{ left: 9 + 9 * i + "%", animationDelay: (i % 4) * 0.08 + "s" }} />
          ))}
        </div>
      )}
      <button className="pick-side" onClick={open} title={entry ? compareName(entry) : undefined}>
        {id && <i style={sprite(teams[id].slot)} />}
        <span>
          <b>{entry ? name(entry) : zh ? "选择模型" : "Select model"} ▾</b>
          <small>{entry ? compareName(entry) : zh ? "等待加入" : "Waiting"}</small>
        </span>
      </button>
      <div className="duel-score">
        <div>
          {win && (
            <svg aria-hidden viewBox="0 0 24 18">
              <path d="M3 12L1 2l6 5 5-7 5 7 6-5-2 10ZM3 14h18v3H3Z" fill="currentColor" />
            </svg>
          )}
          <span>{model ? actionLabel(model.kind, zh) : zh ? "暂无活动" : "Inactive"}</span>
        </div>
        <strong>{metricValue(value, metric === "tps" && model?.estimated)}</strong>
        <small>{units[metric]}</small>
      </div>
    </div>
  );
}

function duelSide(values: (number | null)[], metric: Metric) {
  const [a, b] = values;
  if (a == null || b == null || a + b === 0) return 0.5;
  return metric === "ttft" ? b / (a + b) : a / (a + b);
}

export function MonitorArena(props: Props) {
  const { zh, selection, models, seconds, series, overlay, paused } = props;
  const [slot, pick] = useState<number | null>(null);
  const [metric, setMetric] = useState<Metric>("tps");
  const [pos, move] = useState<number | null>(null);
  const [pinned, traceOnly] = useState<string | null>(null);
  const latest = series[series.length - 1];
  const active = selection.map((p) => models.find((m) => m.id === p.id));
  const traces = useMemo(
    () => selection.map((s) => seriesFor(series, metric, seconds, s.id)),
    [selection, series, metric, seconds],
  );
  const colors = plotColors(selection);
  const values = (key: Metric) => active.map((m) => liveValue(m, latest, key));
  const current = values(metric);
  const best = leader(current, metric);
  const [cheering, celebrate] = useState<string | null>(null);
  const winner = best < 0 ? null : selection[best]?.id;
  const raceKey = JSON.stringify([metric, selection.map((m) => m.id)]);
  const heldWinner = useRef<string | null>(null);
  useEffect(() => {
    heldWinner.current = null;
    celebrate(null);
    traceOnly(null);
  }, [raceKey]);
  useEffect(() => {
    if (!winner || overlay || paused || metric === "streams") return;
    let release = 0;
    const timer = window.setTimeout(() => {
      if (heldWinner.current && heldWinner.current !== winner) {
        celebrate(winner);
        release = window.setTimeout(() => celebrate(null), 1850);
      }
      heldWinner.current = winner;
    }, 1000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(release);
      celebrate(null);
    };
  }, [winner, paused, raceKey, metric, overlay]);
  const ceiling = Math.max(1, ...traces.map((t) => t.ceiling));
  const windowStart = (latest?.ts ?? 0) - seconds * 1000;
  const samples = series.filter((s) => s.ts > windowStart);
  const index =
    pos === null || !samples.length
      ? -1
      : samples.reduce(
          (best, p, i) => (Math.abs(p.ts - pos) < Math.abs(samples[best].ts - pos) ? i : best),
          0,
        );
  const focus = samples[index];
  const x = (v: number) => 9 + 531 * v;
  const top = 13,
    base = overlay ? 140 : 91;
  const y = (v: number) => base - ((base - top) * v) / ceiling;
  const read = (i: number) =>
    focus && selection[i] ? focus.members?.get(selection[i].id)?.[metric] : current[i];
  const show = (i: number) =>
    metricValue(
      read(i),
      metric === "tps" &&
        (focus && selection[i] ? focus.members?.get(selection[i].id)?.estimated : active[i]?.estimated),
    );
  const title =
    metric === "streams"
      ? zh
        ? "并发流"
        : "Streams"
      : metric === "ttft"
        ? zh
          ? "首字延迟"
          : "TTFT"
        : zh
          ? "吞吐速度"
          : "Speed";
  const tied = best === -1 && current.length === 2 && current.every((v) => v != null);
  const diff = best < 0 ? null : Math.abs(current[0]! - current[1]!);
  const chart = (
    <div className="multi-chart">
      <div className="multi-caption">
        {overlay ? (
          <b>
            {title}　{units[metric]}
          </b>
        ) : (
          <span style={styleFor(colors[0]?.color ?? "#bcdcff")}>
            {selection[0] ? name(selection[0]) : "L"}　<b>{show(0)}</b>
          </span>
        )}
        <time>
          {focus
            ? at(focus.ts)
            : seconds + "s · " + (paused ? (zh ? "已暂停" : "Hold") : zh ? "实时趋势" : "Trend")}
        </time>
        {overlay ? (
          <span>
            {selection.length} {zh ? "条曲线" : "traces"}
          </span>
        ) : (
          <span style={styleFor(colors[1]?.color ?? "#ffad82")}>
            <b>{show(1)}</b>　{selection[1] ? name(selection[1]) : "R"}
          </span>
        )}
      </div>
      <svg
        viewBox={"0 0 598 " + (base + 22)}
        tabIndex={0}
        role="slider"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, samples.length - 1)}
        aria-valuenow={index >= 0 ? index : Math.max(0, samples.length - 1)}
        aria-valuetext={selection.map((m, i) => name(m) + " " + show(i)).join(", ")}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          move(windowStart + (seconds * 1000 * (((e.clientX - r.left) / r.width) * 598 - 9)) / 531);
        }}
        onPointerLeave={() => move(null)}
        onBlur={() => move(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            move(null);
            return;
          }
          if (!samples.length || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const n =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? samples.length - 1
                : (index < 0 ? samples.length - 1 : index) + (e.key === "ArrowLeft" ? -1 : 1);
          move(samples[Math.max(0, Math.min(samples.length - 1, n))].ts);
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <path
              stroke="currentColor"
              opacity=".22"
              strokeDasharray="3 5"
              d={"M9 " + y(ceiling * f) + "H540M" + x(f) + " 13V" + base}
            />
            {f % 0.5 === 0 && (
              <text textAnchor="end" x="594" y={y(ceiling * f) + 4}>
                {metricValue(ceiling * f)}
              </text>
            )}
            {f % 0.5 === 0 && (
              <text x={x(f)} y={base + 17} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}>
                {f === 1 ? (zh ? "当前" : "Now") : "−" + seconds * (1 - f) + "s"}
              </text>
            )}
          </g>
        ))}
        {traces.map((tr, i) => (
          <g
            key={selection[i].id}
            style={{ color: colors[i].color, opacity: pinned && pinned !== selection[i].id ? 0.12 : 1 }}
          >
            {tr.segments.map((seg, k) => {
              const line = seg.map((v) => [x(v.x), y(v.v)]);
              const [cx, cy] = line[line.length - 1];
              return (
                <g key={k}>
                  {!overlay && (
                    <path
                      d={"M" + line.join(" ") + "V" + base + "H" + line[0][0] + "Z"}
                      fill="currentColor"
                      opacity=".08"
                    />
                  )}
                  <polyline
                    points={line.join(" ")}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={overlay ? 2.3 : 2.9}
                    strokeDasharray={colors[i].dash}
                    strokeLinejoin="round"
                  />
                  <circle cx={cx} cy={cy} r="3.3" fill="currentColor" />
                </g>
              );
            })}
            {focus && read(i) != null && (
              <circle
                cx={x((focus.ts - windowStart) / (1000 * seconds))}
                cy={y(read(i)!)}
                r="4.5"
                fill="currentColor"
                stroke="#fff"
              />
            )}
          </g>
        ))}
        {focus && (
          <path
            d={"M" + x((focus.ts - windowStart) / (seconds * 1000)) + " 6V" + base}
            stroke="currentColor"
            strokeDasharray="4 2"
          />
        )}
        {!traces.some((t) => t.count > 0) && (
          <text x="265" y={base / 2 + 7} textAnchor="middle">
            {metric === "ttft"
              ? zh
                ? "暂无模型首字样本"
                : "No model latency samples"
              : zh
                ? "等待模型采样"
                : "Waiting for models"}
          </text>
        )}
      </svg>
    </div>
  );
  return (
    <div
      className={"battle-view " + (overlay ? "overlay-view" : "arena-view")}
      data-hold={paused}
      onKeyDown={(e) => {
        if (e.key === "Escape") pick(null);
      }}
    >
      {!overlay && (
        <div className="duel">
          {[0, 1].map((i) => (
            <Duelist
              key={i}
              side={i}
              entry={selection[i]}
              model={active[i]}
              win={i === best && metric !== "streams"}
              cheer={!!cheering && cheering === selection[i]?.id}
              color={colors[i]?.color ?? (i ? "#ffc282" : "#89d9ff")}
              paused={paused}
              zh={zh}
              open={() => pick(i)}
              metric={metric}
              value={current[i] ?? null}
            />
          ))}
          <div className="versus" style={styleFor(colors[best]?.color ?? "#c8def0")}>
            <div>
              <i>VS</i>
            </div>
            <b>
              {tied
                ? zh
                  ? "持平"
                  : "Tie"
                : best < 0
                  ? zh
                    ? "等待数据"
                    : "Waiting"
                  : (best === 0 ? "◀ " : "") +
                    (metric === "streams"
                      ? zh
                        ? "更多"
                        : "More"
                      : cheering
                        ? zh
                          ? "反超"
                          : "Pass"
                        : zh
                          ? "领先"
                          : "Lead") +
                    (best === 1 ? " ▶" : "")}
            </b>
            {diff != null && (
              <span>
                {metric === "tps" && active.some((m) => m?.estimated) ? "≈" : ""}
                {metricValue(diff)} {units[metric]}
              </span>
            )}
          </div>
          <div className="duel-meter" style={{ background: best < 0 ? "#58708c" : colors[1]?.color }}>
            <i
              style={{
                width: 100 * duelSide(current, metric) + "%",
                background: best < 0 ? "#58708c" : colors[0]?.color,
              }}
            />
          </div>
        </div>
      )}
      <div className="arena-signals">
        {metrics.map((key) => (
          <button
            key={key}
            aria-pressed={key === metric}
            onClick={() => {
              setMetric(key);
              move(null);
            }}
          >
            {!overlay && (
              <b style={{ color: colors[0]?.color }}>
                {metricValue(values(key)[0], key === "tps" && active[0]?.estimated)}
              </b>
            )}
            <span>
              {titles[key][zh ? 0 : 1]}
              {key === "ttft" ? " ms" : ""}
            </span>
            {!overlay && (
              <b style={{ color: colors[1]?.color }}>
                {metricValue(values(key)[1], key === "tps" && active[1]?.estimated)}
              </b>
            )}
          </button>
        ))}
        {overlay && (
          <button className="add-line" onClick={() => pick(0)}>
            ＋ {zh ? "选择模型" : "Models"}
          </button>
        )}
      </div>
      {chart}
      {overlay && (
        <div className="line-key">
          {selection.map((m, i) => (
            <button
              key={m.id}
              aria-pressed={pinned === m.id}
              style={styleFor(colors[i].color)}
              onClick={() => traceOnly(pinned === m.id ? null : m.id)}
              title={compareName(m)}
            >
              <Portrait model={m} />
              <span>
                <b>{m.name}</b>
                <small>{m.source}</small>
              </span>
              <strong>{show(i)}</strong>
            </button>
          ))}
          {!selection.length && <p>{zh ? "等待模型开始工作" : "Waiting for models"}</p>}
        </div>
      )}
      {slot != null && <ModelPicker {...props} slot={slot} close={() => pick(null)} />}
    </div>
  );
}
