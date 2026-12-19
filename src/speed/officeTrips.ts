import { linger, type Worker } from "./officeModel";

// Feet coordinates in the 634 × 501 room. Each column has a clear aisle on its left.
export type Point = readonly [number, number];
export const entrance: Point = [56, 190];
export const cafe: Point = [465, 190];
const windowSeat: Point = [305, 190];
export type Leisure = "coffee" | "walk" | "sofa" | "visit" | "duo";
export type TripKind = "in" | "out" | Leisure;
export interface Trip {
  kind: TripKind;
  start: number;
  path: Point[];
  distances: number[];
  travel: number;
  hold: number;
  end: number;
  seat: number;
  host?: number;
  rest?: number;
  flip?: boolean;
}
// Camera depth foreshortens a step down the aisle. Use the same ground
// distance for both frame selection and travel time.
const speed = 0.14;
const ramp = 460;
const deskPause = 1290;
const smooth = (n: number) => n * n * (3 - 2 * n);
export function deskPoint(seat: number): Point {
  return [100 + (seat % 3) * 198, 271 + Math.floor(seat / 3) * 161];
}
function length(a: Point, b: Point) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
export function route(kind: TripKind, seat: number, start: number, host?: number, flip = false): Trip {
  const desk = deskPoint(seat),
    aisle = seat % 3 === 0 ? 43 : 26 + (seat % 3) * 198;
  const [hx, hy] = deskPoint(host ?? seat);
  const side = hx + (hx > desk[0] ? -74 : 93);
  const goal: Point =
    kind === "coffee"
      ? cafe
      : kind === "walk"
        ? windowSeat
        : kind === "duo"
          ? [flip ? 523 : 434, 190]
          : kind === "sofa"
            ? [242, 190]
            : kind === "visit"
              ? [side, hy + 20]
              : entrance;
  // Ease through corners with quadratic fillets. Tabulate arc lengths once
  // so the stride stays in sync even on a short turn.
  const path: Point[] = [desk];
  const corners: Point[] =
    kind === "visit"
      ? hy === desk[1]
        ? [desk, [(side + desk[0]) / 2, hy - 26], goal]
        : [desk, [aisle, desk[1] - 20], [aisle, (hy + desk[1]) / 2], [side, (hy + desk[1]) / 2], goal]
      : [desk, [aisle, desk[1] - 20], [aisle, 190], goal];
  for (let i = 1; i < corners.length - 1; i++) {
    const center = corners[i],
      before = corners[i - 1],
      after = corners[i + 1];
    const radius = Math.min(45, length(before, center) * 0.48, length(center, after) * 0.48);
    if (!radius) continue;
    const trim = (p: Point) => mix(center, p, radius / length(center, p));
    const a = trim(before),
      b = trim(after);
    for (let step = 0; step <= 12; step++) {
      const t = step / 12;
      path.push(mix(mix(a, center, t), mix(center, b, t), t));
    }
  }
  path.push(goal);
  if (kind === "in") path.reverse();
  const distances = [0];
  for (let i = 1; i < path.length; i++)
    distances.push(
      distances[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], 1.34 * (path[i][1] - path[i - 1][1])),
    );
  const travel = Math.ceil(distances[distances.length - 1] / speed) + ramp + deskPause;
  const hold =
    kind === "coffee"
      ? 4600
      : kind === "walk"
        ? 3400
        : kind === "duo"
          ? 6000
          : kind === "sofa"
            ? 9400
            : kind === "visit"
              ? 5500
              : 0;
  return {
    kind,
    host,
    flip,
    seat,
    start,
    path,
    distances,
    travel,
    hold,
    end: start + travel + (hold ? travel + hold : 0),
  };
}

export const leisureLabels = {
  sofa: ["沙发", "Sofa"],
  visit: ["串门", "Visit"],
  duo: ["双人咖啡", "Coffee date"],
  walk: ["散步", "Walk"],
  coffee: ["咖啡角", "Café"],
};

export function planBreak(kind: Leisure, seat: number, now: number, other?: number, rest = 0) {
  const first = route(kind, seat, now, other);
  first.rest = rest;
  if (kind !== "duo" || other == null) return { first };
  const second = route(kind, other, now, seat, true);
  // Keep each person's stride length, letting the closer one wait for the other.
  const together = Math.max(first.travel, second.travel);
  for (const trip of [first, second]) {
    trip.hold += together - trip.travel;
    trip.end = trip.start + trip.travel * 2 + trip.hold;
  }
  return { first, second };
}

function mix(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
function along(trip: Trip, distance: number): Point {
  const { distances, path } = trip;
  if (distance <= 0) return path[0];
  for (let i = 1; i < path.length; i++) {
    if (distance <= distances[i])
      return mix(path[i - 1], path[i], (distance - distances[i - 1]) / (distances[i] - distances[i - 1]));
  }
  return path[path.length - 1];
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function atPoint(trip: Trip, now: number) {
  const elapsed = now - trip.start;
  const waiting = elapsed >= trip.travel && elapsed < trip.travel + trip.hold;
  const returning = !!trip.hold && elapsed >= trip.travel + trip.hold;
  const full = trip.distances[trip.distances.length - 1];
  const inbound = trip.kind === "in";
  const t = Math.max(0, Math.min(trip.travel, returning ? trip.end - now : elapsed));
  const span = trip.travel - deskPause;
  const walk = Math.max(0, Math.min(span, inbound ? t : t - deskPause));
  const left = span - walk;
  const eased =
    walk < ramp
      ? (walk * walk) / (2 * ramp)
      : left < ramp
        ? span - ramp - (left * left) / (2 * ramp)
        : walk - ramp / 2;
  const distance = (full * eased) / (span - ramp);
  const [x, y] = along(trip, distance);
  const [x0, y0] = along(trip, distance - 15),
    [x1, y1] = along(trip, distance + 15);
  const weight = clamp(Math.min(walk, left) / ramp);
  const facing = ((returning ? -1 : 1) * (x1 - x0)) / Math.max(0.001, Math.hypot(x1 - x0, y1 - y0));
  const atDesk = inbound ? trip.travel - t : t;
  // Finish transferring weight to the chair before the close-up. The
  // exact reverse plays on departure, with feet stationary until upright.
  const z = clamp(1 - atDesk / 590);
  const seating = clamp((deskPause - atDesk) / 650);
  const vertical = ((returning ? -1 : 1) * (y1 - y0)) / Math.max(0.001, Math.hypot(x1 - x0, y1 - y0));
  return {
    x,
    y,
    waiting,
    returning,
    facing,
    vertical,
    seating,
    weight,
    phase: ((returning ? 2 * full - distance : distance) * Math.PI) / 51,
    zoom: smooth(z),
  };
}

const entryDelay = (seat: number, firstSeat: number) => (seat - firstSeat) * 640 + 320;
export function departure(away: number, seat: number) {
  const exit = route("out", seat, 0);
  const end = away + linger - 100 - (5 - seat) * 730;
  return { ...exit, start: end - exit.travel, end };
}

// The entry path is the exact reverse of the exit path. Preserve distance
// already covered if a model becomes active on the way to the door.
export function resumeEntry(away: number, seat: number, now: number, previous: number | null, firstSeat = 0) {
  const exit = departure(away, seat);
  if (now <= exit.start) return previous;
  return now - entryDelay(seat, firstSeat) - Math.max(0, exit.end - now);
}

export function commute(m: Worker, seat: number, now: number, outing: Trip | null, firstSeat = 0) {
  if (m.away !== null) {
    // Stagger by arrival at the door, not departure from desks at different distances.
    const exit = departure(m.away, seat);
    if (now >= exit.end) return "gone";
    if (now >= exit.start) return exit;
  }
  if (outing && now < outing.end) return outing;
  if (m.arrival != null && now - m.arrival < 13000) {
    const entry = route("in", seat, m.arrival + entryDelay(seat, firstSeat));
    if (now < entry.start) return "queued";
    if (now < entry.end) return entry;
  }
  return null;
}
