import { useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Wardrobe } from "./Wardrobe";
import { StillCostume } from "./SeatedPortrait";
import { stageWardrobeEnabled, subscribeLook, suit } from "./outfit";
import { localDelegations, rehearseCrew } from "./crewWork";
import { WorkEffects, StarLinks } from "./CrewWorkEffects";
import { crewAdapter, crewPack } from "./crewAssets";
import { useCrewExchange, CrewExchange } from "./CrewExchange";
import { gestureFor, type CrewGesture } from "./rig/crewMotion";
import { CharacterStage } from "./CharacterStage";
import { bandForTps, intensityForTps } from "./speedModel";
import { makeT } from "./i18n";
import { appearance, officePack, snapshotActive, isWorking, actionLabel, type Member } from "./roster";
import { characterId } from "./officeModel";
import { teams, characterPaint } from "./teams";
import { sprite } from "./furnishings";
import { formatTpsCompact } from "./format";
import { arrangeCrew, crewPage, sampleCrew } from "./crewModel";
import type { SpeedCharacterPack, SpeedHudSnapshot } from "./types";
import "./crew.css";

const drag = { "data-tauri-drag-region": "" };
type CastProps = { zh: boolean; packs: SpeedCharacterPack[]; reduced: boolean };
type PersonProps = { m: Member; zh: boolean; total: number };
const title = (m: Member) => m.vendor?.en ?? m.name;
const speed = (m: Member) => (m.estimated ? "≈" : "") + formatTpsCompact(m.tps);
const hint = (m: Member, zh: boolean) =>
  [m.source, m.name, actionLabel(m.kind, zh), speed(m) + " tok/s"].join(" · ");
const tint = (m: Member, total: number) =>
  ({
    "--tint": characterPaint(appearance(m)?.packId, m.color),
    "--share": (total > 0 ? Math.min(100, (m.tps / total) * 100) : 0) + "%",
    "--energy": intensityForTps(m.tps),
  }) as CSSProperties;

function Crest() {
  return (
    <svg className="crew-crest" viewBox="0 0 40 40" fill="none" aria-hidden>
      <circle cx="20" cy="20" r="13" stroke="currentColor" strokeWidth="1.3" />
      <ellipse cx="20" cy="20" rx="20" ry="6" transform="rotate(-37 20 20)" stroke="currentColor" />
      <path d="M20 0L23 16L34 20L23 23L20 40L17 23L6 20L17 16Z" fill="currentColor" />
      <circle cx="32" cy="9" r="2.5" fill="#fff7dc" />
    </svg>
  );
}

function Charm({ m }: { m: Member }) {
  const id = characterId(appearance(m)?.packId);
  return id ? <i aria-hidden className="crew-charm" style={sprite(teams[id].slot)} /> : <Crest />;
}

function Portrait({ m }: { m: Member }) {
  const id = characterId(appearance(m)?.packId);
  if (!id)
    return (
      <span className="crew-symbol">
        <Crest />
        {title(m).slice(0, 2).toUpperCase()}
      </span>
    );
  const [x, y] = teams[id].face;
  return (
    <img
      className="crew-portrait"
      aria-hidden
      alt=""
      src={"./race/" + id + ".webp"}
      draggable={false}
      style={{ "--face-x": x + "%", "--face-y": y + "%" } as CSSProperties}
    />
  );
}

function Actor({
  m,
  pack,
  zh,
  reduced,
  greet,
  gesture,
}: {
  m: Member;
  pack?: SpeedCharacterPack;
  zh: boolean;
  reduced: boolean;
  greet: boolean;
  gesture?: CrewGesture;
}) {
  const [ready, show] = useState(false);
  const [failed, fail] = useState(false);
  const vendor = appearance(m);
  const builtin = vendor ? crewPack(vendor.packId) : undefined;
  const current = pack && !failed ? pack : builtin;
  const [phase] = useState(() => Math.random() * 4.65);
  const busy = isWorking(m) || (m.kind !== "recent" && m.kind !== "idle");
  const speedBand = bandForTps(m.tps, m.tps > 0);
  const desired = speedBand === "idle" && busy ? "cruise" : speedBand;
  const [band, changeBand] = useState(desired);
  // Keep one drawing through a conversation and ignore transient threshold crossings.
  const hold = !!gesture || greet;
  useEffect(() => {
    if (hold || band === desired) return;
    const timer = setTimeout(() => changeBand(desired), 750);
    return () => clearTimeout(timer);
  }, [desired, band, hold]);
  return (
    <span className="crew-actor" data-ready={ready} data-origin={current?.origin} aria-hidden>
      <Portrait m={m} />
      {current && vendor && (
        <CharacterStage
          wardrobe={stageWardrobeEnabled}
          key={current.dir}
          adapter={current === builtin ? crewAdapter : undefined}
          initialTime={phase}
          crossfade
          gesture={gesture}
          choice={{ pack: current, vendor, pinned: !!m.artwork }}
          placeholder=""
          desiredBand={band}
          poseOverride={greet ? "greet" : null}
          intensity={Math.max(intensityForTps(m.tps), hold ? 0.22 : busy ? 0.07 : 0)}
          customImage={null}
          frozenTimeSec={null}
          reducedMotion={reduced}
          t={makeT(zh ? "zh" : "en")}
          onInfo={({ phase, error }) => {
            if ((error || phase === "error") && current !== builtin && builtin && current.origin !== "extra")
              fail(true);
            if (phase !== "loading") show(phase === "ready");
          }}
        />
      )}
    </span>
  );
}

function Meter({ m, zh, total }: PersonProps) {
  return (
    <span className="crew-meter" data-wide={speed(m).length > 5}>
      <span className="crew-speed">
        {speed(m)} <small>tok/s</small>
      </span>
      <span className="crew-action" key={m.kind}>
        {actionLabel(m.kind, zh)}
      </span>
      <i aria-hidden className="crew-line">
        <i />
      </i>
      <span className="crew-metadata">
        <span>{m.source}</span>
        <span>{total > 0 ? Math.round((100 * m.tps) / total) + "%" : "—"}</span>
      </span>
    </span>
  );
}

function Profile({ m, zh, total }: PersonProps) {
  return (
    <section className="crew-profile" style={tint(m, total)}>
      <div className="crew-identity">
        <Charm m={m} />
        <strong>{title(m)}</strong>
      </div>
      <div className="crew-model" title={m.name}>
        {m.name}
      </div>
      <Meter m={m} zh={zh} total={total} />
      <dl>
        <div>
          <dt>{zh ? "来源" : "Source"}</dt>
          <dd title={m.source}>{m.source}</dd>
        </div>
        <div>
          <dt>{zh ? "并发流" : "Streams"}</dt>
          <dd>{m.streams}</dd>
        </div>
        <div>
          <dt>{zh ? "速度占比" : "Speed share"}</dt>
          <dd>{total > 0 ? ((m.tps / total) * 100).toFixed(1) + "%" : "—"}</dd>
        </div>
        {!!m.helpers && (
          <div>
            <dt>{zh ? "助手" : "Helpers"}</dt>
            <dd>{m.helpers}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function Player({
  m,
  packs,
  zh,
  reduced,
  detail,
  gesture,
  pick,
  total,
}: PersonProps & CastProps & { detail: boolean; gesture?: CrewGesture; pick: () => void }) {
  const pack = useSyncExternalStore(subscribeLook, () => officePack(m, packs, stageWardrobeEnabled));
  const [greeting, wave] = useState(false);
  useEffect(() => {
    if (!detail) wave(false);
  }, [detail]);
  useEffect(() => {
    if (!greeting) return;
    const timer = setTimeout(() => wave(false), 2550);
    return () => clearTimeout(timer);
  }, [greeting]);
  const greet = detail && greeting;
  return (
    <button
      className="crew-player"
      style={tint(m, total)}
      data-wave={greet}
      data-gesture={gesture ? (gesture.reply ? "reply" : "send") : undefined}
      title={hint(m, zh)}
      aria-label={
        hint(m, zh) + " · " + (detail ? (zh ? "打招呼" : "Say hello") : zh ? "查看详情" : "Details")
      }
      onClick={() => (detail ? wave(true) : pick())}
    >
      <span className="crew-orbit" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <Actor
        key={(pack?.dir ?? "") + ":" + pack?.packVersion}
        pack={pack}
        m={m}
        zh={zh}
        reduced={reduced}
        greet={greet}
        gesture={gesture}
      />
      {detail ? (
        <span className="crew-wave">
          {greet ? (zh ? "收到啦 ♡" : "Hello ♡") : zh ? "✧ 打招呼" : "✧ Say hello"}
        </span>
      ) : (
        <span className="crew-plaque">
          <span className="crew-identity">
            <Charm m={m} />
            <strong>{title(m)}</strong>
          </span>
          <Meter m={m} total={total} zh={zh} />
        </span>
      )}
    </button>
  );
}

// Use the spare cell on odd pages for team totals, including off-page members.
function TeamSummary({ members, zh, total }: { members: Member[]; zh: boolean; total: number }) {
  let angle = 0;
  const slices = members
    .filter((m) => m.tps > 0)
    .map((m) => {
      const from = angle;
      angle += (m.tps * 360) / total;
      return characterPaint(appearance(m)?.packId, m.color) + " " + from + "deg " + angle + "deg";
    });
  const streams = members.reduce((sum, m) => sum + m.streams, 0);
  const sources = new Set(members.map((m) => m.source).filter(Boolean)).size;
  return (
    <aside className="crew-summary">
      <div
        className="crew-wheel"
        style={{ background: slices.length ? "conic-gradient(" + slices.join(",") + ")" : undefined }}
        title={zh ? "各成员速度占比" : "Speed distribution"}
      >
        <strong>{streams}</strong>
        <span>{zh ? "并发流" : "Streams"}</span>
      </div>
      <div>
        <b>{zh ? "全队概况" : "Team"}</b>
        <span>
          {zh ? "成员" : "Members"} <strong>{members.length}</strong>
        </span>
        <span>
          {zh ? "来源" : "Sources"} <strong>{sources}</strong>
        </span>
      </div>
    </aside>
  );
}
function GalleryCard({ m, zh, total, pick }: PersonProps & { pick: () => void }) {
  const team = characterId(appearance(m)?.packId);
  const style = useSyncExternalStore(subscribeLook, () => stageWardrobeEnabled && team ? suit(team) : 0);
  return (
    <button
      className="crew-card"
      style={tint(m, total)}
      onClick={pick}
      title={hint(m, zh)}
      aria-label={hint(m, zh)}
    >
      {team && style ? <StillCostume team={team} /> : <Portrait m={m} />}
      <span className="crew-card-text">
        <strong>{title(m)}</strong>
        <span>{m.source}</span>
        <span className="crew-action">{actionLabel(m.kind, zh)}</span>
        <span className="crew-speed">
          {speed(m)} <small>tok/s</small>
        </span>
      </span>
      <i className="crew-line">
        <i />
      </i>
    </button>
  );
}

export function Crew({
  s,
  rows,
  packs,
  zh,
  reduced,
  stats,
  simulated = false,
}: CastProps & {
  s: SpeedHudSnapshot | null;
  rows: Member[];
  stats: ReactNode;
  simulated?: boolean;
}) {
  const [preview, startPreview] = useState<number | null>(null);
  const active = snapshotActive(s);
  const canPreview = !!s && !active && !rows.length;
  const demo = canPreview && preview !== null;
  useEffect(() => {
    if (!canPreview) startPreview(null);
  }, [canPreview]);
  const rehearsal = demo ? rehearseCrew(sampleCrew(0), s.ts - preview, s.ts) : null;
  const members = rehearsal?.cast ?? rows;
  const previous = useRef<string[]>([]);
  const ordered = arrangeCrew(members, previous.current);
  useLayoutEffect(() => {
    previous.current = ordered.map((m) => m.id);
  }, [ordered]);
  const [grid, setGrid] = useState(false);
  const [dressing, dress] = useState<string | null>(null);
  const [anchor, setAnchor] = useState(0);
  const [focus, select] = useState<string | null>(null);
  const count = ordered.length;
  const index = ordered.findIndex((m) => m.id === focus);
  const inspecting = index >= 0;
  const detail = inspecting || count === 1;
  const size = detail ? 1 : grid ? 6 : 3;
  const { page, pages, start } = crewPage(count, size, inspecting ? index : anchor);
  const visible = ordered.slice(start, start + size);
  const exchange = useCrewExchange(visible, (!grid || detail) && !reduced, {
    members,
    ts: s?.ts ?? 0,
    dispatches: rehearsal?.dispatches ?? localDelegations(s),
    preview: demo || simulated,
  });
  const sum = members.reduce((acc, m) => acc + m.tps, 0);
  const total = demo ? sum : (s?.totalTps ?? 0);
  useEffect(() => {
    if (focus && !inspecting) select(null);
    if (anchor >= count) setAnchor(Math.max(0, count - 1));
  }, [focus, inspecting, anchor, count]);
  useEffect(() => {
    setAnchor(0);
    select(null);
    setGrid(false);
  }, [demo]);
  const back = () => {
    setAnchor(start);
    select(null);
  };
  const turn = (delta: number) => {
    const next = ((page + delta + pages) % pages) * size;
    if (inspecting) select(ordered[next].id);
    else setAnchor(next);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (dressing) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "Escape") {
        if (inspecting) back();
        else if (demo) startPreview(null);
      }
      if (pages > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        turn(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <main className="live-scene live-crew" data-grid={grid && !detail} data-detail={detail} {...drag}>
      <div className="crew-sky" aria-hidden>
        {Array.from({ length: 16 }, (_, i) => (
          <i
            key={i}
            style={{
              left: ((i * 37) % 100) + "%",
              top: ((i * 53) % 68) + 16 + "%",
              animationDelay: -i * 1.73 + "s",
            }}
          />
        ))}
      </div>
      <header data-active={active || demo} {...drag}>
        <section>
          <small>
            <i />
            {demo || simulated ? "DEMO" : active ? "LIVE" : "IDLE"}
          </small>
          <b>{zh ? "全员集结" : "Crew"}</b>
          <Crest />
        </section>
        {(count > 1 || stageWardrobeEnabled) && (
          <nav>
            {count > 1 && (inspecting ? (
              <button className="crew-back" onClick={back}>
                ‹　{zh ? "返回全员" : "Back to crew"}
              </button>
            ) : (
              <>
                <button aria-pressed={!grid} onClick={() => setGrid(false)}>
                  {zh ? "舞台" : "Stage"}
                </button>
                {exchange.available && (
                  <button
                    className="crew-play"
                    disabled={!!exchange.active}
                    onClick={exchange.play}
                    title={
                      zh ? "让角色互相问候、交换信物或一起加油" : "Wave, trade keepsakes or cheer together"
                    }
                  >
                    <span aria-hidden>✦ </span>
                    {!exchange.active
                      ? zh
                        ? "互动"
                        : "Pair"
                      : exchange.active.kind === "dispatch"
                        ? zh
                          ? "委派"
                          : "Task"
                        : exchange.active.kind === "record"
                          ? zh
                            ? "纪录"
                            : "Best"
                          : exchange.active.kind === "gift"
                            ? zh
                              ? "交换"
                              : "Gift"
                            : exchange.active.kind === "wave"
                              ? zh
                                ? "招手"
                                : "Hi"
                              : zh
                                ? "加油"
                                : "Cheer"}
                  </button>
                )}
                <button aria-pressed={grid} onClick={() => setGrid(true)}>
                  {zh ? "总览" : "All"} {count}
                </button>
              </>
            ))}
            {stageWardrobeEnabled && <button className="dress-crew" aria-haspopup="dialog"
              onClick={() => dress((visible[0] && appearance(visible[0])?.packId) || "gpt")}>
              {zh ? "衣橱" : "Wardrobe"}
            </button>}
          </nav>
        )}
        <div className="crew-total">
          {!demo && s?.estimated ? "≈" : ""}
          {s ? formatTpsCompact(total) : "—"} <small>tok/s</small>
        </div>
      </header>
      {!count ? (
        <section className="crew-standby">
          <span className="crew-compass">
            <Crest />
          </span>
          <b>
            {active
              ? zh
                ? "等待模型信息"
                : "Waiting for model data"
              : zh
                ? "等待成员入场"
                : "Waiting for the crew"}
          </b>
          {canPreview && (
            <button onClick={() => startPreview(s.ts)}>{zh ? "预览全员" : "Preview crew"}　✧</button>
          )}
        </section>
      ) : (
        <section className={grid && !detail ? "crew-gallery" : "crew-stage"} data-size={visible.length}>
          {visible.map((m, seat) =>
            grid && !detail ? (
              <GalleryCard key={m.id} m={m} total={sum} zh={zh} pick={() => select(m.id)} />
            ) : (
              <Player
                key={m.id}
                m={m}
                total={sum}
                zh={zh}
                pick={() => select(m.id)}
                packs={packs}
                reduced={reduced}
                detail={detail}
                gesture={gestureFor(exchange.active, seat)}
              />
            ),
          )}
          {!grid && !detail && <StarLinks visible={visible} />}
          {exchange.active &&
            (exchange.active.notice ? (
              <WorkEffects
                key={exchange.active.start}
                visible={visible}
                event={exchange.active}
                notice={exchange.active.notice}
                zh={zh}
                detail={detail}
              />
            ) : (
              <CrewExchange key={exchange.active.start} event={exchange.active} visible={visible} />
            ))}
          {grid && !detail && visible.length % 2 === 1 && (
            <TeamSummary members={ordered} total={sum} zh={zh} />
          )}
          {detail && <Profile key={"profile" + visible[0].id} m={visible[0]} zh={zh} total={sum} />}
        </section>
      )}
      <footer {...drag}>
        {demo ? (
          <>
            <span>{zh ? "模拟数据 · 有任务时自动退出" : "Preview · exits on activity"}</span>
            <button onClick={() => startPreview(null)}>{zh ? "退出预览" : "Exit"}</button>
          </>
        ) : (
          stats
        )}
        {pages > 1 && (
          <nav>
            <button aria-label={zh ? "上一页" : "Previous"} onClick={() => turn(-1)}>
              ‹
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button aria-label={zh ? "下一页" : "Next"} onClick={() => turn(1)}>
              ›
            </button>
          </nav>
        )}
      </footer>
      {stageWardrobeEnabled && dressing && <Wardrobe initial={dressing} {...{zh,packs,reduced}} close={()=>dress(null)} />}
    </main>
  );
}
