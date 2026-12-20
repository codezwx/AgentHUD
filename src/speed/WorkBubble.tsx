import { useEffect, useState, useId, type CSSProperties } from "react";
import { actionLabel } from "./roster";
import { BubbleFrame } from "./BubbleFrame";
import { voices, callNames } from "./bubbleVoices";
import { Pilot } from "./RaceCar";
import {
  bubbleContext,
  bubbleIntensity,
  bubbleStatus,
  elapsedText,
  observeStep,
  observeRate,
  type RateSample,
  type BubbleKind,
  type BubbleStep,
} from "./bubbleModel";
import type { SpeedHudSnapshot } from "./types";
import type { SpeedLocale } from "./i18n";
import type { VendorDef } from "./vendors";
import { characterId, type CharacterId } from "./officeModel";
import { teams } from "./teams";
import { sprite } from "./furnishings";
import { formatTpsCompact } from "./format";
import "./workBubble.css";

const replies: Record<CharacterId, [string, string]> = {
  gpt: ["小白龙也想被摸摸", "The dragon wants pats!"],
  deepseek: ["小鲸鱼冒泡啦", "A whale says hi!"],
  claude: ["给你留了一朵书签花", "A flower for your book"],
  gemini: ["送你两颗小星星", "Two stars for you!"],
  glm: ["再眯一小会儿嘛", "Five more minutes…"],
  grok: ["斧头放好啦，来吧", "Axe down, pats please"],
  hunyuan: ["企鹅也来蹭蹭手", "Penguin hug!"],
  jev: ["天平偏向你这边啦", "You tipped the scales"],
  kimi: ["今晚的月亮分你一半", "Half a moon for you"],
  llama: ["手感是不是很软呀", "Fluffy, right?"],
  minimax: ["这一幕我要收藏", "Saving this moment"],
  mistral: ["分你一块小面包", "Bread for you!"],
  perplexity: ["罗盘指向你啦", "My compass found you"],
  qwen: ["给你扇扇风", "A breeze for you"],
  rwkv: ["小乌鸦也点了点头", "The raven nods too"],
  seed: ["耳机分你一边", "Want an earbud?"],
  wenxin: ["这一页画颗爱心", "A heart on this page"],
};

function ModelTrace({ now, value }: { now: number; value?: number }) {
  const [samples, record] = useState<RateSample[]>([]);
  useEffect(() => {
    record((prev) => observeRate(prev, now, value));
  }, [now, value]);
  const peak = Math.max(1, ...samples.map((p) => p.value));
  const points = samples.map((p) => [
    40 - (36 * (samples[samples.length - 1].at - p.at)) / 8000,
    24 - (20 * p.value) / peak,
  ]);
  if (points.length < 2 || now - samples[0].at > 8500) return null;
  return (
    <svg className="bubble-trace" aria-hidden viewBox="0 0 44 28">
      <path d={"M" + points.join(" ") + "V27H" + points[0][0] + "Z"} fill="currentColor" opacity=".13" />
      <polyline
        points={points.join(" ")}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        fill="none"
      />
      <circle cx="40" cy={points[points.length - 1][1]} r="2.5" fill="currentColor" />
    </svg>
  );
}

const actions: Record<BubbleKind, [string, string, string]> = {
  read: ["我在读文件", "Reading a file", "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15M6 9h3M15 9h3"],
  edit: ["我在修改文件", "Editing a file", "M4 16 16 4l4 4L8 20H4zM13 7l4 4M12 20h9"],
  search: ["我在找线索", "Searching", "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M7 10h6M10 7v6"],
  shell: ["我在执行命令", "Running a command", "M3 5h18v14H3zM6 9l3 3-3 3M12 15h5"],
  delegate: [
    "请小助手来帮忙了",
    "Calling a helper",
    "M12 3v5M5 14v-3h14v3M3 15h5v5H3zM16 15h5v5h-5zM9 3h6v5H9z",
  ],
  tool: ["我在调用工具", "Using a tool", "M20 9a6 6 0 0 1-7 6l-6 6-4-4 6-6a6 6 0 0 1 7-7l-4 4 4 4 4-4z"],
  active: [
    "还在忙，稍等一下",
    "Working on it",
    "M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3",
  ],
  output: ["我正在输出", "Streaming", "M3 10v4M7 6v12M12 3v18M17 7v10M21 10v4"],
  recent: ["刚刚有输出", "Recent output", "M3 12a9 9 0 1 0 9-9 10 10 0 0 0-9 5M3 3v5h5M12 7v5l4 2"],
  idle: ["休息一下，有事叫我", "Resting for a bit", "M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11M17 3v6M14 6h6"],
  offline: ["正在等数据", "Waiting for data", "M3 8c4-4 14-4 18 0M6 12c3-3 9-3 12 0M9 16q3-3 6 0M12 20v.2"],
};
function Glyph({ kind }: { kind: BubbleKind }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={actions[kind][2]} />
    </svg>
  );
}

type Props = {
  s: SpeedHudSnapshot | null;
  locale: SpeedLocale;
  vendor: VendorDef;
  vendors: VendorDef[];
  status?: ReturnType<typeof bubbleStatus> | null;
  fallback: string;
  files?: boolean;
  onPose: (pose: string | null) => void;
};
export function Companion({ s, locale, vendor, vendors, status, fallback, files, onPose }: Props) {
  const { row, kind } = status ?? bubbleStatus(s, vendors);
  const zh = locale === "zh";
  const id = characterId(vendor.packId);
  const [lastRow, remember] = useState(row?.id);
  useEffect(() => {
    if (row?.id) remember(row.id);
  }, [row?.id]);
  const anonymous = !row && kind === "active";
  const context = bubbleContext(anonymous ? null : s, row, lastRow, vendors, !!files);
  const power = bubbleIntensity(row);
  const [expanded, expand] = useState(false);
  const logId = useId();
  const label = zh ? "最近动态" : "Recent activity";
  useEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expanded]);
  return (
    <div
      className="bubble-host"
      data-kind={kind}
      data-skin={id}
      data-busy={power >= 0.75}
      style={
        { "--bubble-tempo": 3.8 - power * 2.3 + "s", "--dot-tempo": 1.5 - power * 0.8 + "s" } as CSSProperties
      }
    >
      {id && <BubbleFrame id={id} />}
      <Speech
        key={anonymous ? "session" : row?.id ?? lastRow ?? vendor.id}
        id={id}
        context={context}
        onPose={onPose}
        reply={id ? replies[id][zh ? 0 : 1] : undefined}
        row={row}
        kind={kind}
        zh={zh}
        fallback={anonymous ? (zh ? "活跃任务" : "Active task") : fallback}
        slot={id ? teams[id].slot : 17}
        now={s?.ts ?? 0}
        logId={logId}
        expanded={expanded}
      />
      <button
        type="button"
        className="bubble-history"
        aria-label={label}
        title={label}
        aria-expanded={expanded}
        aria-controls={logId}
        onClick={() => expand((v) => !v)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path
            d={expanded ? "M6 6l12 12M18 6 6 18" : "M3 12a9 9 0 1 0 9-9 10 10 0 0 0-9 5M3 3v5h5M12 7v5l4 2"}
          />
        </svg>
      </button>
    </div>
  );
}

function Speech({
  id,
  context,
  row,
  kind,
  zh,
  fallback,
  slot,
  reply,
  onPose,
  now,
  expanded,
  logId,
}: ReturnType<typeof bubbleStatus> & {
  id: CharacterId | null;
  context: ReturnType<typeof bubbleContext>;
  zh: boolean;
  fallback: string;
  slot: number;
  reply?: string;
  onPose: Props["onPose"];
  now: number;
  expanded: boolean;
  logId: string;
}) {
  const [taps, tap] = useState(0);
  const [steps, set] = useState<BubbleStep[]>([]);
  useEffect(() => {
    set((prev) => observeStep(prev, kind, now));
  }, [kind, now]);
  useEffect(() => {
    if (!taps) return;
    const timer = window.setTimeout(() => tap(0), 2500);
    return () => window.clearTimeout(timer);
  }, [taps]);
  const { check, receiver, other, file } = context;
  const result = check?.result;
  const pose =
    taps || (receiver && !result) ? "greet" : result === "failed" ? "think" : result ? "cheer" : null;
  useEffect(() => {
    if (!pose) return;
    onPose(pose);
    return () => onPose(null);
  }, [pose, onPose]);
  const pat = () => tap((n) => n + 1);
  const key = result ?? (receiver ? "delegate" : kind);
  // Advance on a new work episode or every twelve seconds of sustained work.
  // Do not restart the typewriter on every 500 ms poll.
  const [takes, change] = useState<Partial<Record<typeof key, number>>>({});
  useEffect(() => {
    change((previous) => ({ ...previous, [key]: (previous[key] ?? -1) + 1 }));
  }, [key]);
  const ageMs = steps[0]?.kind === kind ? now - steps[0].at : 0;
  const take = zh ? ((takes[key] ?? 0) + Math.floor(Math.max(0, ageMs) / 12000)) % 2 : 2;
  const line = id && key !== "offline" ? voices[id][key][take] : actions[kind][zh ? 0 : 1];
  const handoff =
    !result && receiver && other ? (zh ? callNames[receiver] + "，接棒啦" : other.en + ", your turn!") : line;
  const text =
    taps > 2
      ? zh
        ? "有点痒啦！"
        : "That tickles!"
      : taps
        ? (reply ?? (zh ? "收到你的鼓励啦 ♡" : "Thanks for the pat ♡"))
        : handoff;
  const activity = kind === "offline" ? actions.offline[zh ? 0 : 1] : actionLabel(kind, zh);
  const subject = check?.kind === "test" ? (zh ? "测试" : "Tests") : zh ? "构建" : "Build";
  const outcome = {
    passed: ["通过", " passed"],
    failed: ["失败", " failed"],
    recovered: ["重试通过", " retry OK"],
  };
  let label = activity;
  let mood = "";
  if (result) {
    label = subject + outcome[result][zh ? 0 : 1];
    mood = result === "failed" ? "!" : "✦";
  } else if (receiver) {
    label = actionLabel("delegate", zh);
    mood = "↗";
  } else if (kind === "active" || kind === "search") mood = "?";
  else if (kind === "output" && bubbleIntensity(row) >= 0.75) mood = "ϟ";
  else if (kind === "idle") mood = "zZ";
  const thinking =
    !result &&
    !receiver &&
    kind === "output" &&
    steps[1] &&
    ["search", "active"].includes(steps[1].kind) &&
    ageMs < 2800;
  const model = row?.name ?? check?.model ?? fallback;
  const rate = row && row.tps > 0 ? (row.estimated ? "≈" : "") + formatTpsCompact(row.tps) : null;
  const age = elapsedText(now - (steps[0]?.at ?? now));
  return (
    <>
      <button
        type="button"
        className="companion"
        onClick={pat}
        title={[model, row?.source, label, text, zh ? "点击鼓励她" : "Click to encourage"]
          .filter(Boolean)
          .join(" · ")}
      >
        <span className="bubble-emblem" aria-hidden>
          <i style={sprite(slot)} />
        </span>
        <span className="bubble-copy">
          <span className="bubble-name">
            {row?.source && <small>{row.source}</small>}
            <b>{model}</b>
            <em data-result={result}>{label}</em>
          </span>
          <span
            className="bubble-speech"
            data-long={zh ? text.length > 9 : text.length > 16}
            key={text + taps}
          >
            {taps ? (
              <i>♥</i>
            ) : result ? (
              <i data-result={result}>{result === "failed" ? "!" : "✓"}</i>
            ) : (
              <Glyph kind={receiver ? "delegate" : kind} />
            )}
            <strong style={{ "--letters": text.length } as CSSProperties}>{text}</strong>
            {!taps && !result && kind !== "idle" && kind !== "recent" && (
              <i className="bubble-typing" aria-hidden>
                <i />
                <i />
                <i />
              </i>
            )}
          </span>
        </span>
        <span className="bubble-reading" data-trace={!!rate && rate.length <= 5}>
          <ModelTrace now={now} value={row?.tps} />
          <strong>{rate ?? (kind === "offline" ? "—" : age)}</strong>
          <small>{rate ? "tok/s" : zh ? "持续时间" : "Elapsed"}</small>
        </span>
      </button>
      <button type="button" className="pat-zone" aria-label={zh ? "摸摸头" : "Pat"} onClick={pat}>
        {taps > 0 && <span key={taps}>{taps > 2 ? "！" : "♥"}</span>}
      </button>
      {!taps && (thinking || mood) && (
        <span key={String(thinking) + mood} className="bubble-mood" data-result={result} aria-hidden>
          {thinking ? (
            <svg width="23" height="23" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
              <path d="M9 17C9 14 5 14 5 9a7 7 0 1 1 14 0c0 5-4 5-4 8ZM9 20h6M10 23h4M12 17v-5l-3-3m3 3 3-3" />
            </svg>
          ) : (
            mood
          )}
        </span>
      )}
      {!expanded &&
        !result &&
        !taps &&
        (receiver && other ? (
          <aside className="bubble-relay" style={{ "--relay-color": teams[receiver].paint } as CSSProperties}>
            <Pilot team={receiver} />
            <div>
              <b>{zh ? other.zh : other.en}</b>
              <strong>{voices[receiver].accept[take]}</strong>
            </div>
          </aside>
        ) : (
          file && (
            <aside className="bubble-file" title={file}>
              <Glyph kind={kind} />
              <b>{file}</b>
            </aside>
          )
        ))}
      {expanded && (
        <section id={logId} className="bubble-log">
          <div>
            <b>{zh ? "最近动态" : "Activity"}</b>
            <time>{age}</time>
          </div>
          {steps.length ? (
            steps.map((step, i) => (
              <div key={step.at + "-" + i}>
                <Glyph kind={step.kind} />
                <span>
                  {step.kind === "offline" ? actions.offline[zh ? 0 : 1] : actionLabel(step.kind, zh)}
                </span>
                <time>{new Date(step.at).toTimeString().slice(0, 8)}</time>
              </div>
            ))
          ) : (
            <div>{actions.offline[zh ? 0 : 1]}</div>
          )}
        </section>
      )}
    </>
  );
}
