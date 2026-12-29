import { Wardrobe } from "./Wardrobe";
import { Upstairs } from "./Upstairs";
import { useOfficeSky } from "./officeSky";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { officePack, appearance, isWorking, slots, actionLabel, type Member } from "./roster";
import { formatTpsCompact } from "./format";
import { TaskSignal } from "./TaskSignal";
import { roomAttention } from "./network";
import {
  deskCount,
  linger,
  type OfficeLayout,
  duration,
  gestures,
  paired,
  labels,
  neighbor,
  dailyPose, breakPlan,
  updateRoster,
  type Cue,
  type Worker,
  type Gesture,
} from "./officeModel";
import { RoomInterior } from "./OfficeRoom";
import {
  commute,
  planBreak,
  atPoint,
  resumeEntry,
  leisureLabels,
  type Leisure,
  type Trip,
} from "./officeTrips";
import { DeviceMenu, RoomMenu, RoomLife, DeskLife, useDecor } from "./RoomLife";
import { characterPaint } from "./teams";
import type { SpeedDevice } from "./types";
import { hasOfficeSheets } from "./officeFrames";
import { IS_TAURI } from "./api";
import { OfficeActor, OfficeInstall } from "./OfficeActor";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";

interface OfficeFrame {
  now: number;
  size: number;
  people: Worker[];
  order: string[];
  cue: Cue | null;
  nextGreeting: number;
  outing: { automatic?: boolean; id: string; trip: Trip; other?: string; companion?: Trip } | null;
  rest: number;
  nextTrip: number;
  traveller: number;
  turn: number;
}

// Opening or resuming a room shows its existing occupants at their desks.
// Only changes between consecutive live samples create an entrance trip.
function seatedFrame(rows: Member[], now: number, size: number): OfficeFrame {
  const people = updateRoster([], rows, now, size);
  for (const m of people) m.arrival = null;
  return {
    now, size, people, order: people.map(m => m.id),
    cue: null, nextGreeting: now + 16500, turn: 0, rest: 0,
    outing: null, nextTrip: now + 15500, traveller: 0,
  };
}

function frameAt(previous: OfficeFrame, rows: Member[], now: number): OfficeFrame {
  const { size } = previous;
  if (!previous.now || !now || now < previous.now || now - previous.now > linger) {
    return seatedFrame(rows, now, size);
  }
  const people = updateRoster(previous.people, rows, now, size);
  const capacity = Math.max(1, Math.ceil(people.length / size)) * size;
  const seats = slots(
    people,
    Array.from({ length: capacity }, (_, i) => previous.order[i] ?? ""),
  );
  const order = seats.map((m) => m?.id ?? "");
  const prior = new Map(previous.people.map((m) => [m.id, m]));
  seats.forEach((m, i) => {
    if (!m || m.away !== null) return;
    const away = prior.get(m.id)?.away;
    if (away != null) m.arrival = resumeEntry(away, (i % size) + (6 - size), now, m.arrival, 6 - size);
  });
  const { cue } = previous;
  const running =
    cue &&
    now - cue.at < duration[cue.motion] &&
    [cue.first, cue.other].every((id) => {
      if (!id) return true;
      const before = previous.people.find((p) => p.id === id);
      const after = people.find((p) => p.id === id);
      return after && !(before?.away != null && after.away == null);
    });
  const visit = previous.outing;
  const outing =
    visit &&
    Math.max(visit.trip.end, visit.companion?.end ?? 0) > now &&
    (!visit.other ||
      (order.includes(visit.other) &&
        (order.indexOf(visit.other) % size) + 6 - size === visit.trip.host &&
        Math.floor(order.indexOf(visit.id) / size) === Math.floor(order.indexOf(visit.other) / size))) &&
    order.includes(visit.id) &&
    (order.indexOf(visit.id) % size) + (6 - size) === visit.trip.seat
      ? visit
      : null;
  return { ...previous, now, people, order, outing, cue: running ? cue : null };
}
export function Office({
  rooms,
  roomId,
  switchDevice,
  onSplit,
  rows: members,
  packs,
  adapter,
  ts,
  zh,
  footer,
  reduced = false,
}: {
  rooms: SpeedDevice[];
  roomId: string;
  switchDevice: (id: string) => void;
  onSplit?: () => void;
  rows: Member[];
  packs: SpeedCharacterPack[];
  adapter?: CharacterSourceAdapter;
  ts: number | null;
  zh: boolean;
  footer: ReactNode;
  reduced?: boolean;
}) {
  const now = ts ?? 0;
  const rows = members.map((m) => ({ ...m, color: characterPaint(appearance(m)?.packId, m.color) }));
  const [decor, changeDecor] = useDecor(roomId);
  const sky = useOfficeSky(decor.weather,decor.time,now);
  const attention = roomAttention(rooms, roomId);
  const [area,setArea]=useState(0);
  const [menu, setMenu] = useState<"decor" | "devices" | "wardrobe" | null>(null);
  const closeDevices = useCallback(() => setMenu(null), []);
  const [layout, setLayout] = useState<OfficeLayout>(() => {
    try {
      const n = Number(localStorage.getItem("office-desks"));
      if (n === 3 || n === 6) return n;
    } catch {}
    return 0;
  });
  const [directory, showDirectory] = useState(false);
  const [lastCrowded, setCrowded] = useState<number | null>(null);
  if (rows.length > 3 && now !== lastCrowded) setCrowded(now);
  const hold = lastCrowded !== null && now >= lastCrowded && now - lastCrowded < linger;
  const size = deskCount(layout, hold ? Math.max(4, rows.length) : rows.length);
  const offset = 6 - size;
  const changeLayout = (n: OfficeLayout) => {
    setLayout(n);
    setPage(0);
    select("");
    try {
      localStorage.setItem("office-desks", String(n));
    } catch {}
  };
  const packFor = (m: Member) => officePack(m, packs);
  const hasActor = (m: Member) => !!packFor(m) || hasOfficeSheets(appearance(m)?.packId);
  const [page, setPage] = useState(0);
  const [focus, select] = useState("");
  const [frame, setFrame] = useState<OfficeFrame>(() => seatedFrame(rows, now, size));
  // Snapshot timestamps drive all choreography. A hidden window needs no timers.
  // The local preview can switch modes between two speed samples.
  const activityChanged =
    frame.now === now &&
    rows.some((row) => {
      const prior = frame.people.find((p) => p.id === row.id);
      return (
        prior &&
        (prior.kind !== row.kind || prior.streams !== row.streams || prior.artwork?.id !== row.artwork?.id)
      );
    });
  if (frame.now !== now || frame.size !== size || activityChanged) {
    const next = frameAt({ ...frame, size }, rows, now);
    if (frame.size !== size) {
      next.outing = null;
      next.cue = null;
      next.people.forEach((m) => {
        if (frame.order.includes(m.id)) m.arrival = null;
      });
    }
    if (page * size >= next.order.length) setPage(0);
    if (focus && !next.order.includes(focus)) select("");
    const social = !reduced && decor.routine !== 2;
    if (next.outing?.automatic && (!social || next.people.some(m =>
      (m.id===next.outing?.id || m.id===next.outing?.other) && isWorking(m)))) next.outing=null;
    const current = next.order.slice(page * size, page * size + size).map((id, i) => {
      const m = next.people.find((p) => p.id === id);
      return !m ||
        !hasActor(m) ||
        isWorking(m) ||
        next.outing?.id === id ||
        next.outing?.other === id ||
        (!reduced && commute(m, i + offset, now, null, offset))
        ? undefined
        : m;
    });
    if (social && now >= next.nextTrip && !next.outing && !next.cue) {
      const candidates = current.filter((m) => m?.away === null);
      if (candidates.length) {
        const worker = candidates[next.traveller % candidates.length]!;
        const seat = current.indexOf(worker);
        const friend = neighbor(current, seat);
        const {kind, wait} = breakPlan(worker.id,next.traveller,!!friend,decor.routine,sky.phase);
        const other = kind === "duo" || kind === "visit" ? friend : undefined;
        const { first: trip, second } = planBreak(
          kind,
          seat + offset,
          now,
          other ? current.indexOf(other) + offset : undefined,
          next.rest,
        );
        if (kind === "sofa") next.rest++;
        next.outing = { automatic:true, id: worker.id, trip, other: other?.id, companion: second };
        if (other) current[current.indexOf(other)] = undefined;
        current[seat] = undefined;
        next.traveller++;
        next.nextTrip = Math.max(trip.end, second?.end ?? 0) + wait;
      } else next.nextTrip = now + 4000;
    }
    if (social && now >= next.nextGreeting && !next.cue) {
      const awake = current.filter((m) => m?.away === null && packFor(m));
      if (awake.length > 1) {
        const first = awake[next.turn % awake.length]!;
        const other = neighbor(
          current.map((m) => (m && packFor(m) ? m : undefined)),
          current.indexOf(first),
        );
        next.cue = { motion: next.turn % 2 ? "mail" : "wave", first: first.id, other: other?.id, at: now };
        next.turn++;
        next.nextGreeting = now + (decor.routine===1 ? 18000 : 38000);
      } else next.nextGreeting = now + 8000;
    }
    setFrame(next);
  }
  const pages = Math.max(1, Math.ceil(frame.order.length / size));
  const seats = Array.from({ length: size }, (_, i) =>
    frame.people.find((m) => m.id === frame.order[page * size + i]),
  );
  const movement = seats.map((m, i) =>
    m && hasActor(m) && !reduced
      ? commute(
          m,
          i + offset,
          now,
          frame.outing?.id === m.id
            ? frame.outing.trip
            : frame.outing?.other === m.id
              ? (frame.outing.companion ?? null)
              : null,
          offset,
        )
      : null,
  );
  const available = seats.map((m, i) => (movement[i] || (m && !packFor(m)) ? undefined : m));
  const selected = seats.find((m, i) => m?.id === focus && movement[i] !== "gone");
  const lite = selected && !packFor(selected) && hasOfficeSheets(appearance(selected)?.packId);
  const moving = selected && movement[seats.indexOf(selected)];
  const partner = selected ? neighbor(available, seats.indexOf(selected)) : null;
  const friend = selected
    ? neighbor(
        seats.map((m, i) => (m && !movement[i] && hasActor(m) ? m : undefined)),
        seats.indexOf(selected),
      )
    : null;
  const tooLate = selected?.away != null && now - selected.away > 63000;
  const open = movement.some(
    (t) =>
      t &&
      typeof t !== "string" &&
      ((t.kind === "in" && now - t.start < 690) || (t.kind === "out" && t.end - now < 690)),
  );
  const brewing = movement.some(
    (t) => t && typeof t !== "string" && (t.kind === "coffee" || t.kind === "duo") && atPoint(t, now).waiting,
  );
  function play(motion: Gesture | Leisure) {
    if (
      motion === "visit" ||
      motion === "duo" ||
      motion === "sofa" ||
      (!reduced && (motion === "coffee" || motion === "walk"))
    ) {
      if (reduced || !selected || moving || frame.outing || tooLate) return;
      const other = motion === "visit" || motion === "duo" ? friend : undefined;
      if (!other && (motion === "visit" || motion === "duo")) return;
      const { first: trip, second } = planBreak(
        motion,
        seats.indexOf(selected) + offset,
        now,
        other ? seats.indexOf(other) + offset : undefined,
        frame.rest,
      );
      setFrame({
        ...frame,
        outing: { id: selected.id, trip, other: other?.id, companion: second },
        rest: frame.rest + Number(motion === "sofa"),
        nextTrip: Math.max(trip.end, second?.end ?? 0) + 20000,
        cue: null,
      });
      return;
    }
    if (!selected || moving || (paired(motion) && !partner)) return;
    setFrame({
      ...frame,
      nextGreeting: now + 24000,
      cue: { motion, at: now, first: selected.id, other: paired(motion) ? partner?.id : undefined },
    });
  }
  if(area) return <Upstairs key={area} area={area} people={frame.people} go={setArea}
    {...{zh,reduced,packs,adapter,now,sky,footer}} furniture={decor.furniture}
    visit={m=>{ setArea(0); setPage(Math.max(0,Math.floor(frame.order.indexOf(m.id)/size))); select(m.id); }} />;
  const from = seats.findIndex((m) => m && m.id === frame.cue?.first);
  const to = seats.findIndex((m) => m && m.id === frame.cue?.other);

  return (
    <>
      <div className="office-navigation" data-network={rooms.length > 0}>
        {rooms.length > 0 && <button type="button" className="room-menu-button device-toggle" aria-haspopup="dialog"
          aria-expanded={menu === "devices"} onClick={() => {
            showDirectory(false);
            setMenu(menu === "devices" ? null : "devices");
          }}>{zh ? "设备" : "Devices"} {rooms.filter(d=>!d.lastSeen).length} {menu === "devices" ? "▴" : "▾"}</button>}
        <button
          className="switch-desks"
          title={zh ? "切换布局" : "Layout"}
          onClick={() => changeLayout(layout === 0 ? (size === 3 ? 6 : 3) : 0)}
        >
          {layout === 0 ? (zh ? "自动" : "Auto") : zh ? "固定" : "Fixed"} · {size}
        </button>
        <button
          className="open-directory"
          aria-expanded={directory}
          onClick={() => {
            setMenu(null);
            showDirectory(!directory);
          }}
        >
          {zh ? "全员" : "Team"} {rows.length} {directory ? "▴" : "▾"}
        </button>
        <button
          className="room-menu-button"
          aria-expanded={menu === "decor"}
          onClick={() => {
            showDirectory(false);
            setMenu(menu === "decor" ? null : "decor");
          }}
        >
          {zh ? "布置" : "Room"}
        </button>
      </div>
      {!directory && !menu && !!(attention.waiting || attention.errors) &&
        <button type="button" className="office-attention"
          title={zh ? "远端任务 · 近 5 分钟 · 查看设备" : "Remote tasks · last 5 min · View devices"}
          onClick={() => attention.target && attention.target !== roomId ? switchDevice(attention.target) : setMenu("devices")}>
          <TaskSignal waiting={attention.waiting} errors={attention.errors} reduced={reduced} />
          {attention.waiting > 0 && <span>{zh ? "等待 " : "Waiting "}{attention.waiting}</span>}
          {attention.errors > 0 && <span data-error>{zh ? "出错 " : "Errors "}{attention.errors}</span>}
        </button>}
      {menu === "devices" && <DeviceMenu {...{ rooms, roomId, switchDevice, zh, onSplit }} close={closeDevices} />}
      {menu === "wardrobe" && <Wardrobe {...{zh,packs,adapter,reduced}}
        initial={selected ? appearance(selected)?.packId : seats[0] ? appearance(seats[0])?.packId : undefined}
        back={()=>setMenu("decor")} close={()=>setMenu(null)} />}
      {menu === "decor" && <RoomMenu dress={()=>setMenu("wardrobe")} go={n=>{setArea(n);setMenu(null);select("");}} sky={sky} {...{ decor, changeDecor, zh }} close={() => setMenu(null)} />}
      {directory && (
        <div
          className="office-directory"
          onKeyDown={(e) => {
            if (e.key === "Escape") showDirectory(false);
          }}
        >
          <div className="directory-head">
            <strong>{zh ? "全部工位" : "All desks"}</strong>
            {([0, 3, 6] as const).map((n) => (
              <button key={n} aria-pressed={layout === n} onClick={() => changeLayout(n)}>
                {n === 0
                  ? zh
                    ? "自动"
                    : "Auto"
                  : n === 3
                    ? zh
                      ? "三人近景"
                      : "Close-up"
                    : zh
                      ? "六工位"
                      : "6 desks"}
              </button>
            ))}
            <button onClick={() => showDirectory(false)} aria-label={zh ? "关闭" : "Close"}>
              ×
            </button>
          </div>
          <div className="directory-list">
            {frame.order.map((id, i) => {
              const m = frame.people.find((w) => w.id === id);
              if (!m) return null;
              const floor = Math.floor(i / size);
              return (
                <button
                  key={id}
                  data-floor={floor}
                  aria-pressed={floor === page}
                  title={m.source + " · " + m.name}
                  onClick={() => {
                    setPage(floor);
                    select(id);
                    showDirectory(false);
                  }}
                >
                  <small>
                    {floor + 1}F · {(i % size) + 1}
                  </small>
                  <span>
                    <b>
                      {m.source} · {m.name}
                    </b>
                    <em>
                      {actionLabel(m.kind, zh)}
                      {m.streams > 1 ? " ×" + m.streams : ""}
                    </em>
                  </span>
                  <strong style={{ color: m.color }}>
                    {m.tps > 0 ? (m.estimated ? "≈" : "") + formatTpsCompact(m.tps) + " t/s" : "—"}
                  </strong>
                </button>
              );
            })}
            {!frame.people.length && <span>{zh ? "暂无在岗角色" : "No active characters"}</span>}
          </div>
        </div>
      )}
      <div
        className={"room " + (sky.phase === 4 ? "night" : "")}
        data-size={size}
        data-phase={sky.phase} data-floor={decor.floor}
        data-furniture={decor.furniture}
        data-light={decor.light}
        data-vacant={!seats.some((m, i) => m && movement[i] !== "gone")}
      >
        <RoomInterior open={open} brewing={brewing} />
        <RoomLife sky={sky} {...{ decor, now, reduced, size, seats }} />

        {seats.map((m, i) => {
          const move = movement[i];
          if (!m || move === "gone") return null;
          const greeting =
            frame.outing?.trip.kind === "visit" &&
            frame.outing.other === m.id &&
            atPoint(frame.outing.trip, now).waiting;
          const motion = greeting ? "reply" : dailyPose(m,now,frame.cue,decor.routine,sky.phase===4,reduced);
          const friend = greeting
            ? frame.outing?.id
            : motion === "wave"
              ? frame.cue?.other
              : frame.cue?.first;
          const partnerIndex = seats.findIndex((w) => w?.id === friend);
          return (
            <OfficeActor
              key={m.id}
              m={m}
              seat={i + offset}
              action={motion}
              direction={partnerIndex % 3 < i % 3 ? -1 : 1}
              closeUp={size === 3}
              queued={move === "queued"}
              trip={move && typeof move !== "string" ? move : null}
              now={now}
              pack={packFor(m)}
              adapter={adapter}
              reduced={reduced}
              zh={zh}
              choose={() => select(m.id)}
            />
          );
        })}
        <div className="desks">
          {frame.cue?.motion === "mail" && from >= 0 && to >= 0 && (
            <div
              className="office-mail"
              aria-hidden="true"
              key={frame.cue.at}
              style={
                {
                  left: (from % 3) * 198 + 65,
                  top: Math.floor(from / 3) * 161 + 43,
                  "--dx": ((to % 3) - (from % 3)) * 198 + "px",
                  "--dy": (Math.floor(to / 3) - Math.floor(from / 3)) * 161 + "px",
                } as CSSProperties
              }
            >
              <svg viewBox="0 0 40 34" style={{ scale: to % 3 < from % 3 ? "-1 1" : "1 1" }}>
                <path
                  fill="#fff4d9"
                  stroke="#593b77"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  d="M1 9L39 2L27 32L17 19L9 26L9 16Z"
                />
                <path fill="#feb1cc" d="M9 16L38 3L14 17L9 26Z" />
                <path fill="#ccaedb" d="M9 26L14 17L17 19Z" />
                <path fill="#ff798c" d="M22 17Q18 11 25 13Q29 8 29 15L26 20Z" />
              </svg>
            </div>
          )}
          {seats.map((m, i) => {
            const trip = movement[i];
            if (trip === "gone") m = undefined;
            const motion = m && !trip ? dailyPose(m,now,frame.cue,decor.routine,sky.phase===4,reduced) : "empty";
            const status =
              trip === "queued" || (trip && typeof trip !== "string" && trip.kind === "in")
                ? zh
                  ? "上班中"
                  : "Arriving"
                : trip && typeof trip !== "string" && trip.kind === "out"
                  ? zh
                    ? "下班中"
                    : "Leaving"
                  : trip && typeof trip !== "string" && trip.kind !== "in" && trip.kind !== "out"
                    ? leisureLabels[trip.kind][zh ? 0 : 1]
                    : null;
            const state = m ? !isWorking(m) && (motion==="nap" || motion==="stretch" || motion==="coffee")
              ? motion==="coffee" ? (zh?"喝咖啡":"Coffee") : labels[motion][zh?0:1]
              : actionLabel(m.kind, zh) : "";
            const waving = motion === "wave" || motion === "reply";
            const friend = motion === "wave" ? frame.cue?.other : frame.cue?.first;
            const friendIndex = seats.findIndex((w) => w?.id === friend);
            const direction =
              friendIndex % 3 === i % 3 ? (friendIndex < i ? -1 : 1) : friendIndex % 3 < i % 3 ? -1 : 1;
            return (
              <button
                key={i}
                className="desk"
                data-seat={i + offset}
                data-lite={!!m && !packFor(m)}
                disabled={!m}
                aria-pressed={!!m && focus === m.id}
                data-motion={status ? "moving" : motion}
                onClick={() => m && select(focus === m.id ? "" : m.id)}
                title={m ? m.source + " · " + m.name + " · " + state : undefined}
                style={
                  {
                    "--tint": m?.color ?? "#b4b1c6",
                    "--door-x": -(135 + (i % 3) * 198) + "px",
                    "--door-y": -(65 + Math.floor((i + offset) / 3) * 161) + "px",
                    "--pace": Math.max(0.16, 0.54 - (m?.tps ?? 0) / 400) + "s",
                    "--lag": -i * 0.68 + "s",
                  } as CSSProperties
                }
              >
                <div className="desk-top">
                  {m && <DeskLife key={m.id} m={m} idle={!status && !isWorking(m)} zh={zh} />}
                  <i className="cup" />
                  <i className="computer">
                    <b />
                  </i>
                </div>
                {motion === "nap" && (
                  <span className="office-sign">
                    Z<small> z</small>
                  </span>
                )}
                {waving && (
                  <span className={"office-sign awake " + (direction === -1 ? "left" : "")}>
                    {motion === "wave" ? "✦" : "♥"}
                  </span>
                )}
                <span className="nameplate">
                  {m ? (
                    <>
                      <b>
                        {seats.some(
                          (w) => w && w.id !== m.id && w.vendor?.id === m.vendor?.id && w.source !== m.source,
                        )
                          ? m.source
                          : (m.vendor?.en ?? m.name)}
                      </b>
                      <em>
                        {status ??
                          (m.tps > 0 ? (m.estimated ? "≈" : "") + formatTpsCompact(m.tps) + " t/s" : state)}
                      </em>
                    </>
                  ) : zh ? (
                    "空位"
                  ) : (
                    "Open"
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <footer lang={zh ? "zh" : "en"} data-tauri-drag-region="" className={selected ? "office-actions" : ""}>
        {selected ? (
          <>
            <span className="office-model" title={selected.name + " · " + actionLabel(selected.kind, zh)}>
              {selected.source} · {selected.name} · {actionLabel(selected.kind, zh)}
            </span>
            {lite && IS_TAURI && <OfficeInstall key={selected.id} inline m={selected} zh={zh} />}
            {([...gestures, "sofa", "visit", "duo"] as (Gesture | Leisure)[])
              .filter(
                (g) => (!reduced || !(g in leisureLabels) || g === "coffee") && (!lite || g in leisureLabels),
              )
              .map((g) => (
                <button
                  key={g}
                  disabled={
                    !hasActor(selected) ||
                    !!moving ||
                    ((g === "wave" || g === "mail") && !partner) ||
                    ((g === "duo" || g === "visit") && !friend) ||
                    (!reduced && (!!frame.outing || tooLate) && g in leisureLabels)
                  }
                  title={
                    g === "visit" || g === "duo"
                      ? friend
                        ? (zh ? "邀请 " : "Invite ") + friend.name
                        : zh
                          ? "需要同页有另一位在岗角色"
                          : "Needs a neighbor"
                      : g === "wave" || g === "mail"
                        ? partner
                          ? (zh ? "发给 " : "To ") + (partner.vendor?.en ?? partner.name)
                          : zh
                            ? "需要同页有另一位在岗角色"
                            : "Needs another active character on this page"
                        : undefined
                  }
                  data-gesture={g}
                  aria-pressed={
                    (frame.outing?.id === selected.id && frame.outing.trip.kind === g) ||
                    (frame.cue?.first === selected.id && frame.cue.motion === g)
                  }
                  onClick={() => play(g)}
                >
                  {{ ...labels, ...leisureLabels }[g][zh ? 0 : 1]}
                </button>
              ))}
            <button aria-label={zh ? "关闭" : "Close"} onClick={() => select("")}>
              ×
            </button>
          </>
        ) : (
          <>
            {footer}
            {pages > 1 && (
              <button className="floor-next" onClick={() => setPage((page + 1) % pages)}>
                {page + 1}F / {pages} →
              </button>
            )}
          </>
        )}
      </footer>
    </>
  );
}
