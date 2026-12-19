import type { CharacterSourceAdapter } from "../types";
import { characterId, type CharacterId } from "../officeModel";
import { setParam, type CompiledRig } from "./rigModel";

// Landmarks in the hands-on-keys drawing, in original 627 px cell coordinates.
// Each hand anchor lies between the index and middle fingertip.
type Pair = readonly [number, number];
type Portrait = { keys: Pair; fingers: Pair; tipY: number; eyes: readonly [Pair, Pair]; blinkX: number };
const poses: Record<CharacterId, Portrait> = {
  claude: {
    keys: [314, 599],
    fingers: [292, 361],
    tipY: 568,
    eyes: [
      [284, 163],
      [343, 143],
    ],
    blinkX: 0,
  },
  deepseek: {
    keys: [333, 596],
    fingers: [304, 372],
    tipY: 558,
    eyes: [
      [300, 204],
      [366, 190],
    ],
    blinkX: -8,
  },
  gemini: {
    keys: [314, 588],
    fingers: [294, 356],
    tipY: 550,
    eyes: [
      [308, 181],
      [367, 170],
    ],
    blinkX: 0,
  },
  glm: {
    keys: [326, 596],
    fingers: [293, 364],
    tipY: 556,
    eyes: [
      [298, 170],
      [364, 159],
    ],
    blinkX: 0,
  },
  gpt: {
    keys: [315, 606],
    fingers: [286, 357],
    tipY: 569,
    eyes: [
      [293, 201],
      [358, 190],
    ],
    blinkX: 0,
  },
  grok: {
    keys: [313, 600],
    fingers: [289, 355],
    tipY: 555,
    eyes: [
      [290, 197],
      [356, 185],
    ],
    blinkX: 0,
  },
  hunyuan: {
    keys: [314, 608],
    fingers: [289, 362],
    tipY: 571,
    eyes: [
      [290, 157],
      [351, 144],
    ],
    blinkX: 0,
  },
  jev: {
    keys: [325, 597],
    fingers: [294, 365],
    tipY: 559,
    eyes: [
      [294, 171],
      [362, 161],
    ],
    blinkX: -26,
  },
  kimi: {
    keys: [310, 598],
    fingers: [290, 355],
    tipY: 555,
    eyes: [
      [278, 185],
      [348, 170],
    ],
    blinkX: 0,
  },
  llama: {
    keys: [331, 603],
    fingers: [298, 371],
    tipY: 568,
    eyes: [
      [305, 200],
      [368, 188],
    ],
    blinkX: -26,
  },
  minimax: {
    keys: [313, 601],
    fingers: [286, 351],
    tipY: 563,
    eyes: [
      [289, 199],
      [359, 189],
    ],
    blinkX: 0,
  },
  mistral: {
    keys: [337, 601],
    fingers: [313, 377],
    tipY: 567,
    eyes: [
      [326, 204],
      [386, 194],
    ],
    blinkX: 0,
  },
  perplexity: {
    keys: [326, 608],
    fingers: [305, 362],
    tipY: 568,
    eyes: [
      [296, 155],
      [359, 140],
    ],
    blinkX: -16,
  },
  qwen: {
    keys: [335, 609],
    fingers: [315, 382],
    tipY: 574,
    eyes: [
      [313, 201],
      [383, 189],
    ],
    blinkX: -23,
  },
  rwkv: {
    keys: [315, 599],
    fingers: [290, 355],
    tipY: 573,
    eyes: [
      [288, 230],
      [355, 220],
    ],
    blinkX: 0,
  },
  seed: {
    keys: [316, 598],
    fingers: [292, 359],
    tipY: 564,
    eyes: [
      [285, 176],
      [357, 158],
    ],
    blinkX: -26,
  },
  wenxin: {
    keys: [317, 604],
    fingers: [300, 359],
    tipY: 569,
    eyes: [
      [290, 211],
      [355, 192],
    ],
    blinkX: 0,
  },
};
const size = 627;
function ease(a: number, b: number, x: number) {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}
function grid(start: number, end: number, step: number) {
  const points: number[] = [];
  for (let i = start; i < end; i += step) points.push(i);
  return points;
}
const digits = ["IndexL", "MiddleL", "IndexR", "MiddleR"];

export function typingRig(id: CharacterId) {
  const {
    keys: [cx, base],
    fingers,
    tipY,
    eyes,
    blinkX,
  } = poses[id];
  const px = (x: number) => x - cx + 314,
    py = (y: number) => y - base + 600;
  const bones = [{ name: "keys", pivot: [314, 600], parent: null as string | null }];
  const drivers: { param: string; bone: string; channel: string; keys: number[][] }[] = [];
  function joint(name: string, x: number, y: number, parent = "keys") {
    bones.push({ name, pivot: [px(x), py(y)], parent });
    return bones.length - 1;
  }
  function drive(bone: string, param: string, channel: string, amount: number) {
    drivers.push({
      bone,
      param,
      channel,
      keys: [
        [-1, -amount],
        [1, amount],
      ],
    });
  }
  const body = joint("chest", cx, 510);
  const head = joint("head", cx, eyes[0][1] + 78, "chest");
  drive("chest", "Breath", "y", -3.2);
  drive("chest", "Lean", "y", 6);
  drive("chest", "Lean", "x", 4);
  drive("head", "Nod", "y", 4);
  drive("head", "Tilt", "rotate", 2.3);
  const sides = eyes.map(([ex, ey], side) => {
    const suffix = side ? "R" : "L",
      sign = side ? 1 : -1;
    const hair = joint("hair" + suffix, ex + sign * 70, ey, "head");
    const lid = joint("lid" + suffix, ex, ey + 5, "head");
    const pupil = joint("pupil" + suffix, ex, ey, "lid" + suffix);
    const hand = joint("wrist" + suffix, fingers[side] + sign * 70, tipY - 63);
    drive("hair" + suffix, "Wind" + suffix, "rotate", 2.3);
    drive("lid" + suffix, "Lid", "scaleY", -0.54);
    drive("pupil" + suffix, "LookX", "x", 4.5);
    drive("pupil" + suffix, "LookY", "y", 3.5);
    drive("wrist" + suffix, "Reach" + suffix, "x", 4.8);
    drive("wrist" + suffix, "Wrist" + suffix, "rotate", sign * 2.7);
    const digitBones = digits.slice(side * 2, side * 2 + 2).map((digit, i) => {
      const bone = joint(digit, fingers[side] + sign * (i * 22 + 1), tipY - 36, "wrist" + suffix);
      drive(digit, digit, "y", -8);
      drive(digit, digit, "rotate", sign * 3);
      return bone;
    });
    return { hair, lid, pupil, hand, digitBones };
  });

  // One uninterrupted mesh, with closer spacing around eyes and fingertips.
  // The only alternate texture is the closed-eye expression. Its vertices
  // share the exact head transform, so blinking cannot move a wrist or a key.
  const xs = [...grid(2, 195, 18), ...grid(195, 453, 6), ...grid(453, 625, 18), 625];
  const ys = [
    ...grid(2, 96, 18),
    ...grid(96, 264, 6),
    ...grid(264, 456, 16),
    ...grid(456, 588, 6),
    ...grid(588, 625, 12),
    625,
  ];
  const mesh = () => ({
    vertices: [] as number[],
    uv: [] as number[],
    triangles: [] as number[],
    bones: [] as number[],
    weights: [] as number[],
    influences: 4,
  });
  const main = mesh(),
    blink = mesh();
  const rowWidth = xs.length;
  for (let row = 0; row < ys.length; row++)
    for (let col = 0; col < xs.length; col++) {
      const x = xs[col],
        y = ys[row],
        side = x < cx ? 0 : 1;
      const { hair, hand, digitBones } = sides[side];
      const nearEye = x < (eyes[0][0] + eyes[1][0]) / 2 ? 0 : 1;
      const [ex, ey] = eyes[nearEye];
      const dx = x - ex,
        dy = y - ey;
      const radius = Math.hypot(dx / 30, dy / 21);
      const fingerX = (x - fingers[side]) * (side ? 1 : -1);
      // Keep the edge of the keyboard stationary even on shallow keyboards.
      const edge = ease(0, 19, Math.abs(x - cx)) * (1 - ease(base - 30, base - 20, y));
      const finger =
        edge *
        ease(tipY - 48, tipY - 12, y) *
        (1 - ease(tipY - 3, tipY + 13, y)) *
        ease(-23, -6, fingerX) *
        (1 - ease(22, 43, fingerX));
      const wrist =
        edge *
        ease(tipY - 118, tipY - 57, y) *
        (1 - ease(tipY - 25, tipY + 9, y)) *
        ease(-37, -8, fingerX) *
        (1 - ease(61, 102, fingerX));
      const point = (indices: number[], weights: number[]) => {
        main.bones.push(...indices);
        main.weights.push(...weights);
      };
      if (radius < 1.4) {
        const aperture = 1 - ease(0.5, 1.35, radius);
        const iris = aperture * (1 - ease(0.2, 1, Math.hypot(dx / 19, dy / 14)));
        point([head, sides[nearEye].lid, sides[nearEye].pupil, 0], [1 - aperture, aperture - iris, iris, 0]);
      } else if (finger > 0 || wrist > 0) {
        const middle = ease(0, 12, fingerX);
        const palm = (1 - finger) * wrist;
        if (!finger) {
          const torso = (1 - wrist) * (1 - ease(340, tipY - 37, y));
          point([0, body, hand, 0], [1 - torso - wrist, torso, wrist, 0]);
        } else
          point([0, hand, ...digitBones], [1 - finger - palm, palm, finger * (1 - middle), finger * middle]);
      } else {
        const mobile = 1 - ease(340, tipY - 37, y);
        const locks = ease(120, 228, Math.abs(x - cx)) * ease(145, 300, y) * (1 - ease(425, tipY - 25, y));
        const neck = 1 - ease(eyes[0][1] + 45, eyes[0][1] + 132, y);
        const upper = (1 - locks) * mobile;
        point([0, body, head, hair], [1 - locks - upper, upper * (1 - neck), upper * neck, locks]);
      }
      main.vertices.push(px(x), py(y));
      main.uv.push(x, y);
      if (row && col) {
        const i = row * rowWidth + col;
        main.triangles.push(i - rowWidth - 1, i - rowWidth, i, i - rowWidth - 1, i, i - 1);
      }
    }
  // Draw the lids on the same triangles, avoiding a whole portrait switch.
  const remap = new Map<number, number>();
  for (let i = 0; i < main.triangles.length; i += 3) {
    const tri = main.triangles.slice(i, i + 3);
    const x = tri.reduce((s, j) => s + main.uv[j * 2], 0) / 3,
      y = tri.reduce((s, j) => s + main.uv[j * 2 + 1], 0) / 3;
    if (!eyes.some(([ex, ey]) => Math.hypot((x - ex) / 31, (y - ey) / 20) < 1)) continue;
    for (const j of tri) {
      if (!remap.has(j)) {
        remap.set(j, remap.size);
        blink.vertices.push(...main.vertices.slice(2 * j, 2 * j + 2));
        blink.uv.push(size + blinkX + main.uv[j * 2], size + main.uv[j * 2 + 1]);
        blink.weights.push(...main.weights.slice(j * 4, j * 4 + 4));
        blink.bones.push(...main.bones.slice(j * 4, j * 4 + 4));
      }
      blink.triangles.push(remap.get(j)!);
    }
  }
  return {
    format: "agent-speed-character",
    version: 1,
    name: id + " seated",
    canvas: [size, size],
    atlas: { size: [size * 2, size * 2] },
    bones,
    drivers,
    parts: [
      { name: "portrait", ...main },
      { name: "eyelids", ...blink },
    ],
    params: [...new Set([...drivers.map((d) => d.param), "Blink"])].map((id) => ({ id })),
    partDrivers: [
      {
        part: "eyelids",
        param: "Blink",
        keys: [
          [0, 0],
          [1, 1],
        ],
      },
    ],
  };
}
export function typingAsset(id: string) {
  if (!characterId(id)) throw Error("Unknown seated character");
  return `./office-motion/${id}-seated.webp`;
}
export const typingAdapter: CharacterSourceAdapter = {
  async listPacks() {
    return [];
  },
  async loadRig(id) {
    const team = characterId(id);
    if (!team) throw Error("Unknown seated character");
    return typingRig(team);
  },
  async loadAtlas(id) {
    const response = await fetch(typingAsset(id));
    if (!response.ok) throw Error("Missing seated pose");
    return response.arrayBuffer();
  },
};

// A short run of key presses, then a reading pause. Sample each tap from
// elapsed seconds so changing the output speed never cancels a key mid-stroke.
export class TypingMotion {
  private clock = 0;
  private focus = 0;
  private randomState = 1;
  private offset: number;
  private nextKey = 0;
  private run = 0;
  private last = -1;
  private taps = digits.map(() => ({ at: -1, span: 0.19, strength: 1 }));
  private nextLook = 0;
  private gaze = 0;
  private target = 0;
  private posture = 0;
  private nextBlink: number;
  private blinkAt = -1;
  private reach = [0, 0];
  private destinations = [0, 0];

  constructor(id: CharacterId, seat: number) {
    this.randomState = seat + 1;
    for (const ch of id) this.randomState = (Math.imul(this.randomState, 31) + ch.charCodeAt(0)) >>> 0;
    this.offset = this.random() * 60;
    this.nextBlink = 1.1 + this.random() * 2.7;
    this.nextKey = 0.18 + this.random() * 0.2;
  }
  private random() {
    this.randomState = (Math.imul(1664525, this.randomState) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }
  update(rig: CompiledRig, values: Float64Array, dt: number, working: boolean, intensity: number) {
    const elapsed = Math.min(0.075, Math.max(0, dt));
    this.clock += elapsed;
    const now = this.clock,
      t = now + this.offset;
    const follow = (rate: number) => 1 - Math.exp(-rate * elapsed);
    const put = (k: string, v: number) => setParam(rig, values, k, v);
    this.focus = Math.min(1, Math.max(0, this.focus + elapsed * (working ? 1 / 0.67 : -1 / 0.8)));
    const focus = ease(0.04, 0.84, this.focus);
    const energy = ease(0.18, 0.88, this.focus);
    if (!working) {
      this.nextKey = Math.max(this.nextKey, now + 0.16);
      this.run = 0;
    } else if (this.focus > 0.28 && now >= this.nextKey) {
      if (this.run === 0) this.run = 4 + Math.floor(this.random() * 7);
      // Allow successive strikes from one hand, but let each finger release.
      let key =
        this.last < 0 ? Math.floor(this.random() * 4) : (this.last + 1 + Math.floor(this.random() * 3)) % 4;
      for (let i = 0; i < 3 && now - this.taps[key].at < this.taps[key].span; i++) key = (key + 1) % 4;
      this.last = key;
      this.taps[key] = {
        at: now,
        span: 0.185 + 0.045 * this.random() - 0.035 * intensity,
        strength: 0.72 + 0.28 * this.random(),
      };
      this.destinations[key >> 1] = this.random() * 2 - 1;
      this.run--;
      this.nextKey =
        now +
        (0.18 - 0.076 * intensity) * (0.8 + 0.45 * this.random()) +
        (this.run === 0 ? 0.18 + 0.32 * this.random() : 0);
    }
    for (let side = 0; side < 2; side++) {
      const suffix = side ? "R" : "L";
      let lead = 0;
      for (let j = side * 2; j < side * 2 + 2; j++) {
        const tap = this.taps[j],
          u = (now - tap.at) / tap.span;
        const up = ease(0, 0.39, u) * (1 - ease(0.39, 0.73, u));
        const down = ease(0.58, 0.74, u) * (1 - ease(0.74, 1, u));
        put(digits[j], energy * tap.strength * (up - 0.24 * down));
        lead = Math.max(lead, ease(0, 0.34, u) * (1 - ease(0.34, 1, u)) * tap.strength);
      }
      this.reach[side] += (this.destinations[side] * energy - this.reach[side]) * follow(10);
      put("Reach" + suffix, this.reach[side]);
      put("Wrist" + suffix, lead * energy);
    }
    if (now >= this.nextLook) {
      this.target = this.random() * 2 - 1;
      this.nextLook = now + 1.15 + this.random() * 2.45;
    }
    this.gaze += (this.target - this.gaze) * follow(19);
    this.posture += (this.gaze - this.posture) * follow(3.5);
    if (now >= this.nextBlink) {
      this.blinkAt = now;
      this.nextBlink = now + 2.7 + this.random() * 3.1;
    }
    const b = now - this.blinkAt;
    const lid = ease(0, 0.08, b) * (1 - ease(0.116, 0.225, b));
    put("Blink", ease(0.4, 0.87, lid));
    put("Lid", lid);
    put("LookX", (0.86 - 0.55 * focus) * this.gaze + 0.52 * focus);
    put("LookY", 0.14 * Math.sin(0.77 * t) + 0.74 * focus);
    put("Tilt", this.posture * (0.72 - 0.4 * focus) + 0.19 * Math.sin(t * 0.93));
    put("Nod", 0.62 * focus + 0.2 * Math.sin(0.94 * t) + 0.16 * lid);
    put("Breath", 0.83 * Math.sin(t * 1.61) + 0.15 * Math.sin(t * 2.8));
    put("Lean", focus);
    put("WindL", 0.68 * Math.sin(t * 1.69) + 0.21 * Math.sin(t * 2.5));
    put("WindR", 0.65 * Math.sin(t * 1.69 - 0.52) + 0.25 * Math.sin(t * 2.5 - 0.28));
  }
}
