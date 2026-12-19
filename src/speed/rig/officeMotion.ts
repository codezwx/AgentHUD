import { setParam, type CompiledRig } from "./rigModel";
import { characterId, type CharacterId, type Motion } from "../officeModel";

// Gaze, pitch, roll, left/right wrist, period. Keep idle gestures small
// so the supplied rig's own breathing and hair physics remain visible.
const idleGestures: Record<CharacterId, number[]> = {
  claude: [-0.44, -0.31, 0.09, 0, 0.4, 5.6],
  deepseek: [0.26, 0.21, -0.32, 0.34, 0, 4.3],
  gemini: [0.62, 0.15, 0.25, 0.26, -0.26, 4],
  glm: [-0.32, -0.22, 0.18, 0, 0.24, 6.1],
  gpt: [0.47, 0.12, -0.21, 0, 0.49, 5],
  grok: [0.6, 0.24, 0.21, 0.3, 0.33, 3.9],
  hunyuan: [-0.33, 0.22, 0.28, -0.28, 0.18, 6],
  jev: [-0.31, -0.11, -0.21, 0.27, 0, 4.7],
  kimi: [0.35, 0.32, 0.14, 0, 0.21, 6.8],
  llama: [0.12, 0.26, 0.32, 0.34, 0.34, 4.1],
  minimax: [-0.55, 0.04, 0.28, 0.26, 0.37, 4.35],
  mistral: [0.44, 0.08, 0.32, 0.37, 0, 5.3],
  perplexity: [0.69, -0.1, 0.09, -0.19, 0.24, 4.5],
  qwen: [-0.25, 0.24, -0.17, 0.48, -0.23, 5.7],
  rwkv: [-0.63, 0.12, 0.19, 0.23, 0, 5.4],
  seed: [0.24, 0.17, -0.28, 0, 0.38, 3.6],
  wenxin: [-0.16, -0.23, 0.06, 0.19, 0.41, 6.3],
};

// Each worker has an independent blink phase. The lids close quickly, hold
// briefly and reopen more slowly. A short double blink breaks up the rhythm.
export function eyelids(t: number, period: number) {
  const close = (elapsed: number) => {
    const u = Math.max(0, Math.min(1, elapsed / 0.085, (0.235 - elapsed) / 0.108));
    return u * u * (3 - 2 * u);
  };
  const cycle = t % (period * 3);
  return (
    1 -
    Math.max(
      close(cycle - 0.8),
      close(cycle - period - 1.13),
      close(cycle - 2 * period - 0.48),
      close(cycle - 2 * period - 0.82),
    )
  );
}

// Keep the original deformations, expression layers and dynamics. Only direct
// the bones relevant to the current office action, when supplied by the pack.
export function officeMotion(
  rig: CompiledRig,
  values: Float64Array,
  motion: Motion,
  time: number,
  direction: number,
  seated: boolean,
  walk: { phase: number; weight: number; facing: number },
  id?: string,
  focus = motion === "work" ? 1 : 0,
) {
  const put = (key: string, value: number) => setParam(rig, values, key, value);
  const beat = Math.sin(time * 9.24);
  const character = characterId(id);
  if (character && (motion === "work" || motion === "pause") && time > 0) {
    const [x, y, z, left, right, period] = idleGestures[character];
    const t = time + period * 3.79;
    const idle = 1 - focus;
    const breath = 0.5 - 0.5 * Math.cos(t * 1.69);
    const eyes = eyelids(t, period * 0.6 + 1);
    for (const side of ["left", "right"]) put("EyeOpen." + side, eyes);
    put("Breath", breath);
    put("BodySway", (0.045 + 0.06 * idle) * Math.sin(t * 1.3));
    put("BodyAngleZ", 0.1 * Math.cos(t * 1.3 - 0.5));
    put("PosY", 0.009 * breath);
    put("Lean", 0.07 * focus);
    put("Squash", 0);
    put("Hip", 0);
    // Roots react first. The ends and side locks follow the same gust later.
    const breeze = (delay: number) =>
      0.45 * Math.sin((t - delay) * 1.78) + 0.2 * Math.sin((t - delay) * 3.12 + 0.65);
    put("HairBack1", breeze(0));
    put("HairBack2", breeze(0.31));
    put("HairLock1", breeze(0.09));
    put("HairLock2", breeze(0.27));
    const phase = (time * 2 * Math.PI) / period;
    const strength = (1 - Math.cos(phase)) * 0.5;
    const glance = x * Math.sin(phase);
    put("EyeBallX", idle * glance + focus * (0.34 + 0.21 * Math.sin(time * 1.85)));
    put("EyeBallY", idle * 0.1 * Math.cos(phase) - focus * 0.42);
    put("AngleX", idle * 0.5 * glance + focus * (0.25 + 0.16 * Math.cos(t * 0.8)));
    put("AngleY", idle * y * strength + focus * (-0.13 + 0.035 * beat));
    put("AngleZ", idle * z * strength + focus * 0.095 * Math.sin(t * 1.3));
    put("Wrist.left", idle * left * Math.sin(phase * 2) * strength + focus * 0.21 * beat);
    put("Wrist.right", idle * right * Math.sin(phase * 2) * strength - focus * 0.21 * beat);
    return;
  }
  if (motion === "walk") {
    const { phase, weight, facing } = walk;
    const step = Math.sin(phase) * weight;
    const lift = Math.cos(phase) ** 2 * weight;
    const yaw = facing * weight;
    put("AngleX", 0.93 * yaw);
    put("EyeBallX", 0.86 * yaw);
    put("AngleY", 0.07 * lift);
    put("BodySway", 0.11 * step);
    put("AngleZ", 0.085 * step);
    if (seated) return;
    // Replace the player's free-running bounce with a rise on the supporting
    // leg. The hem and hair follow the hips a fraction of a step later.
    put("Spin", 0.095 * Math.abs(yaw));
    put("PosY", 0);
    put("Squash", -0.05 * (weight - lift));
    put("Hip", 0.49 * step);
    put("BodyAngleZ", -0.23 * step);
    put("Lean", 0.38 * yaw);
    put("SkirtFlare", 0.13 * lift);
    put("Skirt", 0.32 * Math.sin(phase - 0.36) * weight - 0.23 * yaw);
    put("SkirtHem", -0.42 * Math.sin(phase - 0.72) * weight);
    put("HairBack1", -0.29 * yaw + 0.12 * step);
    put("HairBack2", -0.35 * yaw + 0.21 * Math.sin(phase - 0.66) * weight);
    put("TailSwish", 0.48 * Math.sin(phase - 0.44) * weight);
    for (const side of ["left", "right"]) {
      const swing = side === "left" ? step : -step;
      put("Shoulder." + side, 0.34 * swing);
      put("Arm." + side, 0.5 * swing);
      put("Forearm." + side, 0.23 * swing);
    }
  } else if (motion === "wave" || motion === "reply" || motion === "mail") {
    put("AngleX", 0.65 * direction);
    put("EyeBallX", 0.8 * direction);
    put("AngleZ", direction * 0.3);
    put("Var.expr-smile", 1);
    put("Var.wave", 1);
    for (const side of ["left", "right"]) put("Wrist." + side, 0.56 * beat);
  } else if (motion === "stretch") {
    put("AngleY", 0.52);
    put("AngleZ", 0.44 * Math.sin(time * 2.4));
    put("Var.expr-laugh", 1);
  } else if (motion === "nap") {
    put("AngleY", -0.78);
    put("AngleZ", 0.48);
    put("Squash", -0.45);
    put("EyeOpen.left", 0);
    put("EyeOpen.right", 0);
  } else if (motion === "coffee") {
    put("AngleY", -0.06 + 0.15 * Math.cos(time * 1.65));
    put("Var.chin", 1);
  } else if (motion === "work") {
    put("EyeBallY", -0.42);
    put("EyeBallX", 0.34 + 0.21 * Math.sin(time * 1.85));
    put("Wrist.left", 0.21 * beat);
    put("Wrist.right", -0.21 * beat);
    put("AngleY", -0.13 + 0.06 * beat);
  }
}

export function officeFraming(canvas: HTMLCanvasElement, rig: CompiledRig) {
  const face = rig.landmarks.face;
  const valid = Array.isArray(face) && face.length === 4 && face.every(Number.isFinite);
  const x = valid ? (face[0] + face[2]) / (2 * rig.canvasW) : 0.5;
  const y = valid ? (face[1] + face[3]) / (2 * rig.canvasH) : 0.13;
  // Offset the unscaled canvas, preserving the renderer's transparent overscan.
  canvas.style.setProperty("--actor-x", -100 * x + "%");
  canvas.style.setProperty("--actor-y", -100 * y + "%");
}
