import { useRoomHistory } from "./roomDirectory";
import "./scene.css";
import type { usePulse } from "./usePulse";
import { useEffect, useState } from "react";
import { type SpeedHudSnapshot, type SpeedHudMode, type SpeedCharacterPack } from "./types";
import { type VendorDef } from "./vendors";
import { makeT, type SpeedLocale } from "./i18n";
import { Crew } from "./Crew";
import { formatTpsCompact } from "./format";
import { dressSolo, snapshotActive, roster, type Member } from "./roster";
import { Office } from "./Office";
import { SplitOffice } from "./SplitOffice";
import { roomActive } from "./network";
import { hasOfficeSheets } from "./officeFrames";
import { City } from "./City";
import { Race } from "./Race";
import type { Reading } from "./monitorModel";
import { Monitor } from "./Telemetry";

type Props = { s: SpeedHudSnapshot | null; locale: SpeedLocale; vendors: VendorDef[] };
const drag = { "data-tauri-drag-region": "" };

export function Scene({
  pulse,
  favorite,
  mode,
  s,
  vendors,
  locale,
  packs,
  reduced,
  series,
}: Props & {
  favorite?: VendorDef;
  pulse: ReturnType<typeof usePulse>;
  mode: SpeedHudMode;
  packs: SpeedCharacterPack[];
  reduced: boolean;
  series: Reading[];
}) {
  const zh = locale === "zh",
    t = makeT(locale);
  const rows = dressSolo(roster(s, vendors), favorite);
  const [device, switchDevice] = useState("");
  const [split, setSplit] = useState(false);
  const rooms = mode === "office" ? (s?.network?.devices.filter((d) => d.included && d.models) ?? []) : [];
  const offline = useRoomHistory(mode==="office" ? s?.network : null, s?.ts??0);
  const room = rooms.find((d) => d.id === device);
  const roomCount=rooms.length+offline.length;
  const divided = split && roomCount > 1 && rooms.length>0;
  useEffect(() => { if (roomCount < 2) setSplit(false); }, [roomCount]);
  const roomRows = room ? dressSolo(roster(s, vendors, room), favorite) : rows;
  useEffect(() => {
    if (!room) switchDevice("");
  }, [room]);
  const active = room ? roomActive(room) || roomRows.some(m => m.taskActive) : snapshotActive(s);
  const [sample, setSample] = useState<number | null>(null);
  const [demoWork, setDemoWork] = useState(false);
  const mayPreview = mode === "office" && !divided && !room && !!s && !active && rows.length === 0;
  const previewing = mayPreview && sample !== null;
  useEffect(() => {
    if (!mayPreview) setSample(null);
  }, [mayPreview]);
  // An opt-in preview is local to this window and never enters the live roster.
  const sampleCast = mayPreview
    ? vendors
        .filter((v) => hasOfficeSheets(v.packId))
        .sort(
          (a, b) =>
            Number(packs.some((p) => p.id === b.packId)) - Number(packs.some((p) => p.id === a.packId)),
        )
    : [];
  const sampleRows: Member[] = previewing
    ? sampleCast.slice(sample, sample + 3).map((v, i) => ({
        helpers: i === 0 ? 1 : 0,
        id: "preview-" + v.packId,
        name: v.en,
        source: zh ? "动作预览" : "Preview",
        vendor: v,
        kind: demoWork ? "output" : "idle",
        tps: 0,
        streams: demoWork ? 1 : 0,
        estimated: false,
        color: v.accent2,
      }))
    : [];
  const { peak, elapsed, record } = pulse;
  const stats = (
    <>
      <span>
        {zh ? "会话" : "Sessions"}　{s?.activeSessions ?? "–"}
      </span>
      <span>
        {zh ? "连续活跃" : "Active"}　{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
      </span>
      <span style={record ? { color: "#ffd877" } : undefined}>
        {record ? (zh ? "★ 新纪录" : "★ Record") : zh ? "今日峰值" : "Day peak"}
        {"\u2002"}
        {peak?.estimated ? "≈" : ""}
        {formatTpsCompact(peak?.value ?? 0)} t/s
      </span>
    </>
  );
  if (mode === "city") return <City s={s} rows={rows} stats={stats} record={record} zh={zh} reduced={reduced} />;
  if (mode === "crew")
    return <Crew s={s} rows={rows} packs={packs} zh={zh} reduced={reduced} stats={stats} />;
  if (mode === "monitor") return <Monitor s={s} rows={rows} series={series} zh={zh} stats={stats} />;
  if (mode === "race") return <Race s={s} rows={rows} zh={zh} active={active} stats={stats} />;
  return (
    <main className={"live-scene live-" + mode} {...drag}>
      <header {...drag} data-active={active}>
        <section>
          <small>
            <i />
            {previewing ? "DEMO" : active ? "LIVE" : "IDLE"}
          </small>
          <b>{t(`mode.${mode}`)}</b>
        </section>
        {previewing ? (
          <button className="office-end-preview" onClick={() => setSample(null)}>
            {zh ? "退出预览" : "End preview"}
          </button>
        ) : (
          <div>
            <em>{(room?.estimated ?? s?.estimated) ? "≈" : ""}</em>
            {formatTpsCompact(room?.tps ?? s?.totalTps ?? 0)} <small>tok/s</small>
          </div>
        )}
      </header>
      {divided ? <SplitOffice rooms={[...rooms,...offline]} snapshot={s} vendors={vendors} zh={zh} reduced={reduced} packs={packs} favorite={favorite}
        select={id => { setSplit(false); switchDevice(id); }} /> : mode === "office" && (
        <Office
          key={previewing ? "sample-" + sample : "live-" + (room?.id ?? "")}
          rooms={previewing ? [] : [...rooms,...offline]}
          roomId={room?.id ?? ""}
          switchDevice={switchDevice}
          onSplit={() => { switchDevice(""); setSplit(true); }}
          packs={packs}
          reduced={reduced}
          rows={previewing ? sampleRows : roomRows}
          ts={s?.ts ?? null}
          zh={zh}
          footer={
            previewing ? (
              <>
                <span>{zh ? "动作预览 · 有任务时自动退出" : "Preview · Stops on real activity"}</span>
                <button
                  className="office-demo-work"
                  aria-pressed={demoWork}
                  onClick={() => setDemoWork(!demoWork)}
                >
                  {demoWork ? (zh ? "切回待机" : "Rest") : zh ? "模拟工作" : "Simulate work"}
                </button>
                <button
                  className="office-next-sample"
                  onClick={() => setSample(sample + 3 >= sampleCast.length ? 0 : sample + 3)}
                >
                  {zh ? "换一组" : "Next group"}
                </button>
              </>
            ) : (
              <>
                {room ? (
                  <span className="room-id">
                    {room.name} · {roomRows.length} {zh ? "个工位" : roomRows.length === 1 ? "desk" : "desks"}
                  </span>
                ) : (
                  stats
                )}
                {mayPreview && sampleCast.length > 0 && (
                  <button
                    className="office-preview"
                    onClick={() => {
                      setDemoWork(false);
                      setSample(0);
                    }}
                  >
                    {zh ? "预览动作" : "Preview"}
                  </button>
                )}
              </>
            )
          }
        />
      )}
      {mode !== "office" && <footer {...drag}>{stats}</footer>}
    </main>
  );
}
