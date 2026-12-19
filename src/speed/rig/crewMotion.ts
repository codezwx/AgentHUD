import { setParam, type CompiledRig } from "./rigModel";

export const exchangeMs = 4200;
export type ExchangeKind = "gift" | "wave" | "cheer" | "dispatch" | "record";
export type Exchange = { kind: ExchangeKind; from: number; to: number; start: number };
export type CrewGesture = { kind: ExchangeKind; direction: 1 | -1; reply: boolean; start: number };

export function nextExchange(count: number, step: number, start: number): Exchange | null {
  if (count < 2) return null;
  const left = step % (count - 1);
  const reverse = Math.floor(step / (count - 1)) % 2 !== 0;
  return {
    from: left + Number(reverse),
    to: left + Number(!reverse),
    kind: (["gift", "wave", "cheer"] as const)[step % 3],
    start,
  };
}
export function gestureFor(exchange: Exchange | null, seat: number): CrewGesture | undefined {
  if (!exchange) return;
  if (exchange.kind === "record") {
    return {
      kind: "record",
      reply: seat !== exchange.from,
      direction: seat < exchange.from ? 1 : -1,
      start: exchange.start,
    };
  }
  if (seat !== exchange.from && seat !== exchange.to) return;
  if (exchange.kind === "dispatch" && exchange.to < 0) {
    return { kind: "dispatch", reply: false, direction: exchange.from === 0 ? 1 : -1, start: exchange.start };
  }
  const reply = seat === exchange.to;
  return {
    kind: exchange.kind,
    start: exchange.start,
    reply,
    direction: seat === Math.min(exchange.from, exchange.to) ? 1 : -1,
  };
}

function smooth(x: number) {
  const p = Math.max(0, Math.min(1, x));
  return p * p * (3 - 2 * p);
}

// Direct the existing skeleton, leaving the feet, hair dynamics and held props alone.
// Gaze leads the arm, then the partner answers, then both settle into the live pose.
export function crewMotion(
  rig: CompiledRig,
  v: Float64Array,
  cue: CrewGesture,
  now: number,
  seated: boolean,
) {
  const t = (now - cue.start) / 1000;
  if (t <= 0 || t >= exchangeMs / 1000) return;
  const { direction: d, reply, kind } = cue;
  const ease = (a: number, b: number, c: number, e: number) =>
    smooth((t - a) / b) * (1 - smooth((t - c) / e));
  const look = ease(reply ? 0.32 : 0, 0.45, 3.38, 0.75);
  const beat = reply ? 2.02 : 0.58;
  const lift = ease(beat - 0.28, 0.45, beat + 0.63, 0.5);
  const dip = ease(reply ? 1.55 : 3.04, 0.25, reply ? 1.88 : 3.32, 0.34);
  const together = kind === "cheer" || kind === "record" ? ease(1.16, 0.55, 2.63, 0.74) : 0;
  const wave = kind === "wave" ? lift * Math.sin((t - beat) * 12) : 0;
  const set = (key: string, target: number, w = look) => {
    const slot = rig.paramIndex.get(key);
    if (slot !== undefined) setParam(rig, v, key, v[slot] + (target - v[slot]) * w);
  };
  const reach = Math.max(lift, together);
  if (kind === "record" && !reply) {
    set("AngleY", 0.16 * reach - 0.62 * dip);
    set("AngleZ", 0.1 * reach);
    set("EyeBallX", 0);
    set("Var.expr-smile", 1, look);
    if (!seated) set("Squash", -0.18 * dip);
    return;
  }
  if (kind === "record") {
    const clap = 0.5 - 0.5 * Math.cos(t * 14);
    set("Wrist.left", 0.42 * clap * together);
    set("Wrist.right", 0.42 * clap * together);
    set("Forearm.left", (0.11 + 0.34 * clap) * together);
    set("Forearm.right", (0.11 + 0.34 * clap) * together);
    set("AngleX", 0.68 * d);
    set("EyeBallX", 0.86 * d);
    set("AngleY", 0.19 * clap - 0.23 * dip);
    set("BodyAngleZ", 0.18 * d);
    set("Var.expr-excited", 1, together);
    return;
  }
  set("EyeBallX", 0.88 * d);
  set("EyeBallY", -0.22 * reach + 0.13 * together);
  set("AngleX", 0.68 * d);
  set("AngleY", 0.14 * reach - 0.54 * dip + 0.21 * together);
  set("AngleZ", d * (0.17 + 0.15 * lift - 0.25 * dip) + 0.08 * wave);
  set("BodyAngleZ", d * (0.1 + 0.13 * lift));
  set("Lean", 0.13 * d + 0.07 * d * lift);
  if (!seated) {
    set("Hip", -0.12 * d);
    set("Squash", -0.15 * dip);
    set("SkirtFlare", 0.09 + 0.12 * together);
  }
  const near = d === 1 ? "right" : "left";
  const far = near === "left" ? "right" : "left";
  // Some poses expose a single arm, others have only one articulating wrist.
  const hand = [near, far, "single"]
    .filter((side) => rig.paramIndex.has("Arm." + side))
    .sort((a, b) => score(b) - score(a))[0];
  function score(side: string) {
    return (side === rig.landmarks.objectSide ? -4 : 0) + Number(rig.paramIndex.has("Wrist." + side));
  }
  set("EarTwitch." + near, 0.42 * reach);
  set("TailSwish", 0.36 * d * Math.sin(t * 4.5));
  set("Var.expr-excited", 1, together);
  set("Var.expr-smile", 1, dip);
  set("Var.expr-sleepy", 0);
  if (!hand) return;
  set("Shoulder." + hand, 0.27 * reach);
  set("Arm." + hand, 0.38 * reach);
  set("Forearm." + hand, 0.32 * reach + 0.34 * wave);
  set("Wrist." + hand, 0.29 * reach + 0.52 * wave);
  set("Spread." + hand, 0.56 * reach);
}
