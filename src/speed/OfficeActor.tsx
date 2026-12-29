import { appearance, isWorking } from "./roster";
import { suit, subscribeLook } from "./outfit";
import { patternSource } from "./rig/costume";
import { useSyncExternalStore, useEffect, useLayoutEffect, useRef, useState, type RefObject, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { SpeedCharacterPack, CharacterSourceAdapter } from "./types";
import { characterAdapter, installSpeedCharacter, IS_TAURI } from "./api";
import { SeatedPortrait } from "./SeatedPortrait";
import { RigPlayer } from "./rig/RigPlayer";
import { intensityForTps } from "./speedModel";
import { atPoint, deskPoint, type Trip } from "./officeTrips";
import { characterId, type Motion, type Worker } from "./officeModel";
import {
  chooseFrame,
  deskAdapter,
  deskPortrait,
  paintFrame,
  loadOfficeSheet,
  hasOfficeSheets,
  type Sheet,
} from "./officeFrames";
import "./officeCast.css";

export function officePose(pack: SpeedCharacterPack, motion: Motion) {
  const order: Record<Motion, string[]> = {
    work: pack.origin !== "extra" && characterId(pack.id) ? ["wait", "cruise", "focus"] : ["cruise", "focus"],
    coffee: ["think", "wait"],
    walk: ["idle"],
    nap: ["sleepy", "wait"],
    pause: ["wait", "idle"],
    stretch: ["redline", "cheer"],
    wave: ["cheer", "greet"],
    mail: ["greet", "cheer"],
    reply: ["greet", "cheer"],
  };
  return order[motion].find((p) => pack.states.includes(p) || pack.poses.includes(p)) ?? "idle";
}

export function Portrait({
  id,
  ready,
  pack,
  action,
  direction,
  reduced,
  tps,
  adapter,
  zh,
  player,
}: {
  player: RefObject<RigPlayer | null>;
  id: string;
  ready: (pose: string | null) => void;
  pack?: SpeedCharacterPack;
  action: Motion;
  direction: number;
  reduced: boolean;
  tps: number;
  adapter?: CharacterSourceAdapter;
  zh: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  const [phase, set] = useState<"loading" | "ready" | "error">("loading");
  const pose = pack ? officePose(pack, action) : "wait";
  useLayoutEffect(() => {
    const canvas = ref.current!;
    ready(null);
    const rig = new RigPlayer({
      canvas,
      motion: pack?.motion,
      office: true,
      externalPack: pack?.origin === "extra",
      onStatus: (s) => {
        if (s.phase === "ready") {
          set("ready");
          ready(s.pose);
        }
        if (s.phase === "error" && (!rig.getState() || !rig.webgl2Available)) {
          set("error");
          ready("error");
        }
      },
    });
    if (!rig.webgl2Available) {
      set("error");
      ready("error");
      return () => rig.dispose();
    }
    rig.setAdapter(pack ? (adapter ?? characterAdapter()) : deskAdapter);
    rig.start();
    player.current = rig;
    return () => {
      player.current = null;
      rig.dispose();
    };
  }, [pack, adapter, ready]);
  useEffect(() => {
    const rig = player.current;
    if (!rig) return;
    let cancelled = false;
    void rig.setPose(id, pose).then((ok) => {
      if (pack && !ok && !cancelled && !rig.getState() && pose !== "idle") void rig.setPose(id, "idle");
    });
    return () => {
      cancelled = true;
    };
  }, [id, pack, adapter, pose]);
  useLayoutEffect(() => {
    const rig = player.current;
    if (!rig) return;
    rig.setReducedMotion(reduced);
    rig.setOfficeActivity(action, direction);
    rig.setIntensity(action === "nap" ? 0 : action === "work" ? 0.14 + 0.33 * intensityForTps(tps) : 0.25);
  }, [action, reduced, tps, direction, pack, adapter, phase]);
  return (
    <div className="office-portrait" data-pack={id} data-ready={phase}>
      <canvas ref={ref} />
      {pack &&
        phase !== "ready" &&
        (phase !== "error" || pack.origin === "extra" || !hasOfficeSheets(id)) && (
          <small>{phase === "error" ? (zh ? "角色加载失败" : "Unavailable") : "···"}</small>
        )}
    </div>
  );
}

export function OfficeInstall({ m, zh, inline = false }: { m: Worker; zh: boolean; inline?: boolean }) {
  const [state, set] = useState<"idle" | "loading" | "error">("idle");
  const id = appearance(m)?.packId;
  const install = async () => {
    if (!id || !IS_TAURI || state === "loading") return;
    set("loading");
    try {
      await installSpeedCharacter(id, zh ? "zh" : "en");
      set("idle");
    } catch {
      set("error");
    }
  };
  return (
    <button
      className={inline ? "office-install-inline" : "office-install"}
      disabled={!id || !IS_TAURI || state === "loading"}
      onClick={() => void install()}
    >
      {!inline && <b>{appearance(m)?.en ?? m.name}</b>}
      <span>
        {state === "loading"
          ? zh
            ? "下载中…"
            : "Installing…"
          : state === "error"
            ? zh
              ? "重试"
              : "Retry"
            : !id || !IS_TAURI
              ? zh
                ? "暂无角色包"
                : "No character"
              : zh
                ? inline
                  ? "↓ 安装完整角色包"
                  : "↓ 安装角色"
                : inline
                  ? "↓ Full character"
                  : "↓ Install"}
      </span>
    </button>
  );
}

export function useOfficeSheet(
  id: string | undefined,
  pack: SpeedCharacterPack | undefined,
  adapter: CharacterSourceAdapter | undefined,
  pose: "office" | "office-front",
) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  useEffect(() => {
    setSheet(null);
    if (!id || (!pack?.states.includes(pose) && (pack?.origin === "extra" || !hasOfficeSheets(id)))) return;
    let cancelled = false;
    let loaded: Sheet | undefined;
    void loadOfficeSheet(adapter ?? characterAdapter(), pack, id, pose)
      .then((result) => {
        if (cancelled) {
          result.bitmap.close();
          return;
        }
        loaded = result;
        setSheet(result);
      })
      .catch(() => {
        /* Older or damaged optional sheets use the standard rig. */
      });
    return () => {
      cancelled = true;
      loaded?.bitmap.close();
    };
  }, [id, pack, adapter, pose]);
  return sheet?.bitmap.width ? sheet : undefined;
}

export function OfficeActor({
  m,
  closeUp,
  queued,
  seat,
  action,
  trip,
  direction,
  now,
  pack,
  adapter,
  reduced,
  zh,
  choose,
}: {
  m: Worker;
  closeUp: boolean;
  queued: boolean;
  seat: number;
  action: Motion;
  trip: Trip | null;
  direction: number;
  now: number;
  pack?: SpeedCharacterPack;
  adapter?: CharacterSourceAdapter;
  reduced: boolean;
  zh: boolean;
  choose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const player = useRef<RigPlayer | null>(null);
  const artwork = useRef<HTMLCanvasElement>(null);
  const id = pack?.id ?? appearance(m)?.packId;
  const [loadedPose, ready] = useState<string | null>(null);
  const animate = !!pack || (!reduced && hasOfficeSheets(id));
  const live = animate && !!loadedPose && loadedPose !== "error";
  const fallback = !live && (!pack || (loadedPose === "error" && pack.origin !== "extra"));
  const style=useSyncExternalStore(subscribeLook,()=>id && pack?.origin!=="extra" ? suit(id) : 0,()=>0 as const);
  const [loaded,refresh]=useState(false);
  useLayoutEffect(()=>{
    if(!style) return;
    const source=patternSource();
    if(source.naturalWidth) return;
    const onLoad=()=>refresh(true);
    source.addEventListener("load",onLoad);
    source.addEventListener("error",onLoad);
    return ()=>{
      source.removeEventListener("load",onLoad);
      source.removeEventListener("error",onLoad);
    };
  },[style]);
  const still = fallback && !style ? deskPortrait(id, isWorking(m)) : undefined;
  const team = characterId(id);
  const [seatReady, setSeatReady] = useState(false);
  const showKeyboard = !!team && !reduced && pack?.origin !== "extra";
  const atKeyboard = showKeyboard && !trip && !queued && (action === "work" || action === "pause");
  const [keyboard, setKeyboard] = useState<HTMLElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The complete cel sits behind the laptop and the desktop ornaments.
    setKeyboard(
      showKeyboard
        ? (ref.current
            ?.closest(".room")
            ?.querySelector<HTMLElement>(`.desk[data-seat="${seat}"] .desk-top`) ?? null)
        : null,
    );
  }, [showKeyboard, seat, closeUp]);
  const seatedVisible = seatReady && atKeyboard && !!keyboard;
  const approach = seatReady && !!trip && !queued && (action === "work" || action === "pause");
  const sheet = useOfficeSheet(id, pack, adapter, "office");
  const front = useOfficeSheet(id, pack, adapter, "office-front");
  const seated = pack?.motion?.seated ?? id === "wenxin";
  const clock = useRef<{ start: number; origin: number } | null>(null);
  const position = trip && atPoint(trip, now);
  const waiting = position?.waiting;
  const drinking = trip?.kind === "coffee" || trip?.kind === "duo";
  const resting = trip?.kind === "sofa" && waiting;
  const docking = (front || sheet) && position && position.seating > 0;
  const activity = docking
    ? action
    : queued
      ? "walk"
      : trip
        ? waiting
          ? drinking
            ? "coffee"
            : trip.kind === "visit"
              ? "wave"
              : resting
                ? "pause"
                : "stretch"
          : "walk"
        : action;
  // Use the full seated cel only while stationary. Travel and break actions keep their own poses.
  useLayoutEffect(() => {
    const node = ref.current!;
    const closeup = stage.current;
    const [x, y] = deskPoint(seat);
    if (!trip) {
      node.dataset.drawing = "";
      if (seatedVisible) node.dataset.drawing = "keyboard";
      else if ((pack || style) && action === "coffee" && sheet?.bitmap.width && artwork.current) {
        paintFrame(artwork.current, sheet, { mode: "coffee", index: 7, flip: false }, true, style);
        node.dataset.drawing = "coffee";
      } else if (fallback && front && artwork.current) {
        paintFrame(artwork.current, front, { mode: "sit", index: 7, flip: false }, true, style);
        artwork.current.style.setProperty("--height", "143px");
        node.dataset.drawing = "sit";
      }
      clock.current = null;
      node.style.transform = `translate(${x}px,${y}px)`;
      node.style.zIndex = String(y);
      node.style.opacity = "1";
      node.style.setProperty("--approach", "1");
      node.style.setProperty("--lip", "0px");
      player.current?.setStep(0, 0, 0, closeUp ? 610 : 260, !!node.dataset.drawing);
      return;
    }
    const base = performance.now();
    // Snapshot delivery jitter must not restart a stride or rewind a turn.
    const prev = clock.current;
    const origin =
      prev?.start === trip.start && Math.abs(prev.origin + base - now) < 220 ? prev.origin : now - base;
    clock.current = { start: trip.start, origin };
    let raf = 0;
    const draw = (t: number) => {
      const stamp = Math.min(trip.end, origin + t);
      const pos = atPoint(trip, stamp);
      const lounge = trip.kind === "sofa" && front && pos.waiting;
      const restTime = Math.min(stamp - trip.start - trip.travel, trip.end - stamp - trip.travel);
      const settle = Math.min(3, Math.max(0, Math.floor(restTime / 160)));
      const drawing = artwork.current
        ? lounge
          ? { mode: "sit", index: 4 + settle, flip: false }
          : (chooseFrame(pos, drinking, front) ??
            (!pack && front ? { mode: "front", index: 1, flip: false } : null))
        : null;
      if (pos.waiting && drawing && trip.flip) drawing.flip = true;
      const atlas = drawing?.mode === "front" || (drawing?.mode === "sit" && front) ? front : sheet;
      const mode = atlas && drawing ? drawing.mode : "";
      if (drawing && atlas && artwork.current) {
        paintFrame(artwork.current, atlas, drawing, false, style);
        let height = drawing.mode === "coffee" ? 149 : 143;
        if (drawing.mode === "sit") {
          // Apply one scale to the four drawings. Normalizing each frame
          // separately would stretch the chair as the character sits down.
          if (front) height *= front.frames[drawing.index][3] / front.frames[4][3];
          else if (!seated) height -= 24 * pos.seating;
        }
        artwork.current.style.setProperty("--height", height + "px");
      }
      if (node.dataset.drawing !== mode) node.dataset.drawing = mode;
      // Finish the sitting animation directly on the full keyboard portrait.
      // The reverse runs when leaving the desk. Both layers use the same zoom.
      if (approach && closeup) {
        const alpha = Math.max(0, Math.min(1, (pos.zoom - 0.62) / 0.36));
        if (alpha > 0) {
          closeup.dataset.approach = "";
          closeup.style.opacity = String(alpha);
          closeup.style.scale = String(0.7 + 0.3 * pos.zoom);
        } else delete closeup.dataset.approach;
      }
      const scale = 1 + (0.93 + (pos.y - 190) * 0.00048 - 1) * (1 - pos.zoom);
      player.current?.setStep(
        pos.phase,
        pos.weight,
        pos.facing,
        143 + pos.zoom * (closeUp ? 467 : 117),
        !!mode && pos.zoom < 0.72,
      );
      node.style.setProperty("--approach", pos.zoom.toFixed(4));
      // Keep the crop under the tabletop as the camera closes in.
      const lip = pos.zoom > 0 ? Math.max(0, Math.min(32, y - pos.y + 13 - 15 * pos.zoom)) : 0;
      node.style.setProperty("--lip", lip + "px");
      const transfer = mode === "front" && !seated ? Math.sin(pos.phase) * pos.weight * 1.55 : 0;
      node.style.transform = `translate3d(${pos.x + transfer}px,${pos.y}px,0) scale(${scale})`;
      node.style.zIndex = String(Math.round(pos.y));

      const fade = trip.kind === "in" ? stamp - trip.start : trip.kind === "out" ? trip.end - stamp : 270;
      node.style.opacity = String(Math.min(1, Math.max(0, fade / 270)));
      if ((!pos.waiting || (lounge && restTime <= 510)) && stamp < trip.end)
        raf = requestAnimationFrame(draw);
    };
    draw(base);
    return () => {
      cancelAnimationFrame(raf);
      if (closeup && approach) {
        delete closeup.dataset.approach;
        closeup.style.opacity = "";
        closeup.style.scale = "";
      }
    };
  }, [
    now,
    seat,
    trip,
    closeUp,
    pack,
    sheet,
    front,
    action,
    seated,
    drinking,
    style,
    loaded,
    fallback,
    seatedVisible,
    approach,
  ]);
  return (
    <div
      ref={ref}
      className={"office-person " + (trip ? "travelling" : "at-desk")}
      data-queued={queued}
      data-docking={approach}
      data-motion={activity}
      data-trip={trip?.kind}
      data-rest={
        resting ? ((trip.rest ?? 0) + Math.floor((now - trip.start - trip.travel) / 3150)) % 3 : undefined
      }
      data-stop={!!waiting}
      data-seat={seat}
      style={{ "--tone": m.color } as CSSProperties}
    >
      {pack || hasOfficeSheets(id) ? (
        <div className="actor-view" data-lite={fallback}>
          {animate && id && !seatedVisible && (
            <Portrait
              id={id}
              ready={ready}
              player={player}
              key={pack ? pack.dir + ":" + pack.packVersion : id}
              pack={pack}
              action={activity}
              direction={direction}
              tps={m.tps}
              reduced={reduced}
              adapter={adapter}
              zh={zh}
            />
          )}
          {showKeyboard &&
            team &&
            keyboard &&
            createPortal(
              <SeatedPortrait
                key={team}
                team={team}
                stage={stage}
                seat={seat}
                active={atKeyboard}
                ready={setSeatReady}
                visible={seatedVisible}
                working={action === "work"}
                tps={m.tps}
                closeUp={closeUp}
              />,
              keyboard,
            )}
          <canvas
            key={pack ? "sheet-" + pack.dir + pack.packVersion : "bundled-" + id}
            ref={artwork}
            className="office-frame"
            aria-hidden="true"
          />
          {still && !seatedVisible && (
            <img
              key={id}
              className="office-closeup"
              src={still}
              alt=""
              draggable={false}
              onLoad={(e) => (e.currentTarget.dataset.ready = "true")}
              onError={(e) => delete e.currentTarget.dataset.ready}
            />
          )}
          {trip && <button className="select-actor" aria-label={m.name} onClick={choose} />}
        </div>
      ) : (
        <OfficeInstall m={m} zh={zh} />
      )}
      {resting && (
        <span className="sofa-prop">
          {["📖", "📱", "Z z"][((trip.rest ?? 0) + Math.floor((now - trip.start - trip.travel) / 3150)) % 3]}
        </span>
      )}
      {waiting && trip && (trip.kind === "visit" || trip.kind === "duo") && (
        <span className="office-chat">{trip.flip ? "♥" : "•••"}</span>
      )}
      {waiting && pack && trip?.kind === "walk" && <span className="stop-symbol">✦</span>}
    </div>
  );
}
