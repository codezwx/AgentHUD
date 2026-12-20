import { useEffect, useState, useRef, type CSSProperties } from "react";
import { exchangeMs, nextExchange, type Exchange } from "./rig/crewMotion";
import { teams } from "./teams";
import { characterId } from "./officeModel";
import { sprite } from "./furnishings";
import { appearance, type Member } from "./roster";
import { WorkTracker, workingSeats, type WorkNotice } from "./crewWork";
import type { Delegation } from "./types";
import "./crewExchange.css";

type StageEvent = Exchange & { lineup: string; notice?: WorkNotice };
type WorkSample = { members: Member[]; ts: number; dispatches: Delegation[]; preview: boolean };
export function useCrewExchange(visible: Member[], enabled: boolean, work: WorkSample) {
  const tracker = useRef<WorkTracker | null>(null);
  if (!tracker.current) tracker.current = new WorkTracker();
  const lineup = enabled && visible.length ? JSON.stringify([work.preview, ...visible.map((m) => m.id)]) : "";
  const [hidden, setHidden] = useState(document.hidden);
  const count = visible.length;
  const [event, setEvent] = useState<StageEvent | null>(null);
  const serial = useRef(0);
  const active = !hidden && lineup && event?.lineup === lineup ? event : null;
  function play() {
    if (!lineup || active || document.hidden) return;
    const next = nextExchange(count, serial.current++, performance.now());
    if (next) setEvent({ ...next, lineup });
  }
  useEffect(() => {
    const visibility = () => {
      setHidden(document.hidden);
      if (document.hidden) setEvent(null);
    };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  useEffect(() => {
    setEvent(null);
  }, [lineup]);
  useEffect(() => {
    tracker.current = new WorkTracker();
  }, [work.preview]);
  useEffect(() => {
    if (!work.ts) return;
    const notice = tracker.current!.sample(
      work.ts,
      work.members,
      work.dispatches,
      !hidden && lineup ? visible : [],
      !!active?.notice,
    );
    if (!notice) return;
    const from = visible.findIndex((m) => m.id === notice.actor);
    const to = notice.kind === "dispatch" ? visible.findIndex((m) => m.id === notice.target) : from;
    if (from >= 0) setEvent({ kind: notice.kind, notice, from, to, lineup, start: performance.now() });
  }, [work, visible, active, hidden, lineup]);
  const social = count > 1 && !workingSeats(visible).length;
  useEffect(() => {
    if (!lineup || hidden) return;
    if (active) {
      const timer = setTimeout(() => setEvent(null), exchangeMs);
      return () => clearTimeout(timer);
    }
    if (!social) return;
    const timer = setTimeout(play, 12000 + Math.random() * 9000);
    return () => clearTimeout(timer);
  }, [lineup, active, social, hidden]);
  return { active, play, available: !!lineup && count > 1 };
}

function Spark({ star = false }: { star?: boolean }) {
  return (
    <svg viewBox="0 0 36 36" width="30" height="30" fill="currentColor">
      <path
        d={
          star
            ? "M18 0Q21 15 36 18Q21 21 18 36Q15 21 0 18Q15 15 18 0"
            : "M18 32C-10 15 8 -3 18 10C28 -3 46 15 18 32"
        }
      />
    </svg>
  );
}
export function CrewExchange({ event, visible }: { event: Exchange; visible: Member[] }) {
  const left = Math.min(event.from, event.to);
  const pair = visible.slice(left, left + 2);
  return (
    <div className="crew-exchange" data-kind={event.kind} data-left={left} aria-hidden>
      {pair.map((m, i) => {
        const id = characterId(appearance(m)?.packId);
        const first = event.from === left + i;
        return (
          <span
            className="crew-signal"
            key={m.id}
            data-reply={!first}
            data-side={i}
            style={{ "--hue": id ? teams[id].paint : m.color } as CSSProperties}
          >
            <span className="crew-flight">
              {event.kind === "gift" && id ? (
                <i style={sprite(teams[id].slot)} />
              ) : (
                <Spark star={event.kind === "cheer"} />
              )}
            </span>
          </span>
        );
      })}
      {event.kind === "cheer" && (
        <span className="crew-burst">
          <Spark star />
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} style={{ rotate: i * 36 + "deg" }} />
          ))}
        </span>
      )}
    </div>
  );
}
