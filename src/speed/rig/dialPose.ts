import type { CharacterId } from "../officeModel";
import { dialContact, skins, type DialPose } from "../dialSkins";
import { dialMarks } from "./dialMarks";
import { eyelids } from "./officeMotion";
import { setParam, type CompiledRig } from "./rigModel";

function ease(a: number, b: number, x: number) {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function dialEyes(id: CharacterId, pose: DialPose) {
  const [lx, ly, rx, ry, , , , , expression] = dialMarks[id][pose];
  const spacing = Math.hypot(rx - lx, ry - ly);
  const angle = Math.atan2(ry - ly, rx - lx);
  return [
    [lx, ly],
    [rx, ry],
  ].map(([x, y], i) => ({
    x,
    y,
    angle,
    width: spacing * (pose === "point" ? (i ? 0.77 : 0.47) : i ? 0.65 : 0.57),
    height: spacing * (pose === "point" ? 0.47 : pose === "seats" ? 0.4 : 0.345),
    smiling: expression === "smile",
    wink: expression === "wink" && i === 0,
  }));
}

function axis(center: number, radius: number) {
  const ticks = [1];
  while (ticks[ticks.length - 1] < 511) {
    const n = ticks[ticks.length - 1];
    ticks.push(Math.min(511, n + (Math.abs(n - center) < radius ? 3 : 13)));
  }
  return ticks;
}
function mesh(name: string) {
  return {
    name,
    vertices: [] as number[],
    uv: [] as number[],
    triangles: [] as number[],
    bones: [] as number[],
    weights: [] as number[],
    influences: 4,
  };
}
// One shared skinned surface. Hand, elbow and chair contacts terminate on
// the stationary root. Only the lashes and alternate eye art are separate.
export function dialRig(id: CharacterId, pose: DialPose) {
  const lean = pose === "lean",
    point = pose === "point",
    seated = pose === "seats";
  const [lx, ly, rx, ry, ax, ay, bx, by] = dialMarks[id][pose];
  const cx = (lx + rx) / 2,
    cy = (ly + ry) / 2;
  const eyes = dialEyes(id, pose);
  const base = lean ? dialContact(id).leanY : seated ? skins[id].seat : 505;
  const bones = [{ name: "contact", parent: null as string | null, pivot: [0, 0] }];
  const drivers: { bone: string; param: string; channel: string; keys: number[][] }[] = [];
  function joint(name: string, x: number, y: number, parent = "contact") {
    bones.push({ name, pivot: [x, y], parent });
    return bones.length - 1;
  }
  function drive(bone: string, param: string, channel: string, n: number) {
    drivers.push({
      bone,
      param,
      channel,
      keys: [
        [-1, -n],
        [1, n],
      ],
    });
  }
  const chest = joint("chest", cx, base),
    head = joint("head", cx, cy + (lean ? 55 : 42), "chest");
  drive("chest", "Breath", "y", lean ? -2.5 : -4);
  drive("chest", "Sway", "x", lean ? 2 : 4);
  drive("head", "Nod", "y", lean ? 3.3 : 4.5);
  drive("head", "Tilt", "rotate", lean ? 1.6 : 2.7);
  const legs = joint("ankles", cx, base);
  drive("ankles", "Swing", "rotate", 3.1);
  const hair = [
    [ax, ay],
    [bx, by],
  ].map(([x, y], i) => {
    const a = joint("root" + i, cx, cy, "head");
    const b = joint("tip" + i, (x + cx) * 0.5, (y + cy) * 0.5, "root" + i);
    drive("root" + i, "Breeze" + i, "x", lean ? 3 : 4.5);
    drive("tip" + i, "Lag" + i, "x", lean ? 5 : 7.5);
    drive("tip" + i, "Lag" + i, "y", i ? -2.2 : 2.2);
    return { a, b, x, y };
  });
  const layers = eyes.map(({ x, y, width, height, angle, smiling, wink }, i) => {
    const lid = joint("lid" + i, x, y + height * 0.15, "head");
    const iris = joint("iris" + i, x, y, "lid" + i);
    if (!wink && !smiling) {
      drive("lid" + i, "Lid", "scaleY", -0.62);
      drive("iris" + i, "Gaze", "x", width * 0.065);
      drive("iris" + i, "Glance", "y", height * 0.055);
    }
    const part = mesh("expression" + i);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const dx = (u - 0.5) * width * 1.52,
        dy = (v - 0.5) * height * 1.85;
      part.vertices.push(x + c * dx - s * dy, y + s * dx + c * dy);
      part.uv.push(i * 160 + u * 160, 512 + v * 128);
      part.bones.push(head, 0, 0, 0);
      part.weights.push(1, 0, 0, 0);
    }
    part.triangles.push(0, 1, 2, 0, 2, 3);
    return { part, lid, iris, wink };
  });
  const main = mesh("portrait");
  const xs = axis(cx, (rx - lx) * 1.22),
    ys = axis(cy, (rx - lx) * 0.86);
  for (const [row, y] of ys.entries())
    for (const [col, x] of xs.entries()) {
      const i = row * xs.length + col;
      main.vertices.push(x, y);
      main.uv.push(x, y);
      if (row && col) main.triangles.push(i - xs.length - 1, i - xs.length, i, i - xs.length - 1, i, i - 1);
      const side = x < cx ? 0 : 1;
      const eye = eyes[side],
        layer = layers[side];
      const radius = Math.hypot((x - eye.x) / eye.width, (y - eye.y) / eye.height);
      if (radius < 1.04) {
        const w = 1 - ease(0.35, 1.04, radius);
        const iris = w * (1 - ease(0.12, 0.48, radius));
        main.bones.push(head, layer.lid, layer.iris, 0);
        main.weights.push(1 - w, w - iris, iris, 0);
        continue;
      }
      let free = 1 - ease(base - 90, base - 24, y);
      if (point) free *= ease(122, 268, x);
      if (lean) free *= 1 - ease(cy + 36, cy + 86, y) * (1 - ease(55, 168, Math.abs(x - cx)));
      if (id === "wenxin" && !lean) {
        // The drip, books, monitor and wheel rims are rigid.
        free *= 1 - ease(seated ? 155 : 241, seated ? 204 : 293, y);
        free *= 1 - ease(seated ? 328 : 390, seated ? 355 : 433, x);
        if (seated) free *= ease(170, 215, x);
      }
      const lock = hair[side];
      const length = Math.max(42, lock.y - cy);
      const f = Math.max(0, Math.min(1, (y - cy) / length));
      const line = cx + (lock.x - cx) * (0.52 + 0.48 * f);
      const width = lean ? 116 : seated ? 67 : 106;
      const strand =
        (1 - ease(width * 0.32, width, Math.abs(x - line))) *
        ease(cy - 42, cy + 30, y) *
        (1 - ease(lock.y, lock.y + width * 0.55, y)) *
        ease(lean ? 84 : 40, lean ? 131 : 79, Math.abs(x - cx));
      const influence = free * strand;
      const neck = 1 - ease(cy + (lean ? 48 : 32), cy + (lean ? 100 : 98), y);
      if (seated && y > base - 24 && id !== "wenxin" && id !== "rwkv") {
        const swing = ease(base, base + 109, y);
        main.bones.push(0, legs, 0, 0);
        main.weights.push(1 - swing, swing, 0, 0);
      } else if (influence > 0 && free === 1) {
        const tip = influence * ease(0.15, 0.92, f);
        main.bones.push(chest, head, lock.a, lock.b);
        main.weights.push((1 - influence) * (1 - neck), (1 - influence) * neck, influence - tip, tip);
      } else {
        // Preserve both head and neck weights all the way down to a resting
        // elbow. Blend out the secondary joint before the pinned vertices.
        const rest = free - influence;
        main.bones.push(0, chest, head, lock.b);
        main.weights.push(1 - free, rest * (1 - neck), rest * neck, influence);
      }
    }
  const overlays = layers.filter((l) => !l.wink).map((l) => l.part);
  return {
    format: "agent-speed-character",
    version: 1,
    name: id + " dial " + pose,
    canvas: [512, 512],
    atlas: { size: [512, 640] },
    bones,
    drivers,
    parts: [main, ...overlays],
    params: [...new Set([...drivers.map((d) => d.param), "Expression"])].map((id) => ({ id })),
    partDrivers: overlays.map((p) => ({
      part: p.name,
      param: "Expression",
      keys: [
        [0, 0],
        [1, 1],
      ],
    })),
  };
}

// Semi-implicit damped joints follow the head, then transfer the impulse to the tips.
class Lock {
  x = 0;
  v = 0;
  step(target: number, dt: number, k: number) {
    this.v += (k * (target - this.x) - 1.42 * Math.sqrt(k) * this.v) * dt;
    this.x += this.v * dt;
  }
}
export class DialMotion {
  private t = 0;
  private locks = [new Lock(), new Lock(), new Lock(), new Lock()];
  constructor(
    private id: CharacterId,
    private pose: DialPose,
  ) {}
  update(rig: CompiledRig, values: Float64Array, delta: number) {
    const dt = Math.max(0, Math.min(0.08, delta));
    this.t += dt;
    const t = this.t,
      profile = dialMarks[this.id],
      p = profile.period;
    const lean = this.pose === "lean",
      smile = profile[this.pose][8] === "smile";
    const phase = (t * 2 * Math.PI) / p;
    const tilt = Math.sin(phase * 0.83 + 0.42 * p) * 0.67;
    const breathing = Math.sin(phase * (lean ? 0.83 : 1.1) - 0.35);
    const nod = Math.sin(phase * 1.56) * 0.37 + Math.cos(phase * 0.74) * 0.22;
    const settle = 1 - ease(0.13, 0.36, t);
    const blink = Math.max(0.82 * settle, 1 - eyelids(t, p * 0.73));
    const peek = t % (p * 1.28);
    const look = ease(1.04, 1.23, peek) * (1 - ease(2.45, 2.66, peek));
    const set = (key: string, value: number) => setParam(rig, values, key, value);
    set("Expression", smile ? look * (1 - blink) : ease(0.33, 0.84, blink));
    set("Lid", smile ? 0 : blink);
    set("Gaze", Math.tanh(4 * Math.sin(phase * 0.9 - 0.33)) * (lean ? 0.38 : 0.64));
    set("Glance", Math.sin(phase * 0.91) * 0.58);
    set("Sway", Math.sin(phase * 0.78));
    set("Breath", breathing);
    set("Tilt", tilt);
    set("Nod", nod + 0.25 * blink + (lean ? -0.55 : 0.38) * settle);
    set("Swing", Math.sin(phase * 1.85) * (0.42 + 0.26 * Math.sin(phase * 0.55)));
    const steps = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < 2; i++) {
      const root = this.locks[i * 2],
        tip = this.locks[i * 2 + 1];
      const air = Math.sin(phase * 1.65 + 0.48 * i) + 0.37 * Math.sin(phase * 2.83 + 1.1 * i);
      for (let j = 0; j < steps; j++) {
        root.step(0.6 * air - 0.35 * tilt, dt / steps, 68);
        tip.step(root.x + 0.16 * air, dt / steps, 29);
      }
      set("Breeze" + i, root.x);
      set("Lag" + i, tip.x);
    }
  }
}
