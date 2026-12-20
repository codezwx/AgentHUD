import { artCell, type DialPose } from "../dialSkins";
import type { CharacterId } from "../officeModel";
import { teams } from "../teams";
import { dialMarks } from "./dialMarks";
import { dialEyes } from "./dialPose";

// Two expression tiles share the head's bones and are only drawn during a
// blink or a glance. Keep the original illustration and expression at rest.
function expression(ctx: CanvasRenderingContext2D, iris: string, smile: boolean, side: number) {
  ctx.save();
  ctx.translate(side * 160 + 80, 576);
  ctx.scale(side ? 1 : -1, 1);
  const skin = ctx.createRadialGradient(0, 0, 16, 0, 0, 79);
  skin.addColorStop(0, "#ffe5df");
  skin.addColorStop(0.62, "#fce0dc");
  skin.addColorStop(1, "#ffd2cc00");
  ctx.scale(1, 0.77);
  ctx.fillStyle = skin;
  ctx.fillRect(-80, -80, 160, 160);
  ctx.scale(1, 1 / 0.77);
  const lash = "#382336";
  if (smile) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-48, 5);
    ctx.bezierCurveTo(-35, -34, 26, -38, 49, -9);
    ctx.bezierCurveTo(36, 26, -20, 34, -48, 5);
    ctx.clip();
    ctx.fillStyle = "#fffafa";
    ctx.fillRect(-55, -40, 110, 80);
    const color = ctx.createLinearGradient(0, -19, 0, 28);
    color.addColorStop(0, "#22182f");
    color.addColorStop(0.66, "#" + iris);
    color.addColorStop(1, "#fff1e3");
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(-4, -5, 26, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#271c428c";
    ctx.beginPath();
    ctx.ellipse(-5, -6, 11, 19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(8, -9, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = lash;
    ctx.beginPath();
    ctx.moveTo(-50, 6);
    ctx.bezierCurveTo(-39, -39, 19, -42, 47, -18);
    ctx.lineTo(61, -23);
    ctx.lineTo(48, -6);
    ctx.bezierCurveTo(23, -34, -26, -27, -50, 6);
    ctx.fill();
  } else {
    ctx.fillStyle = lash;
    ctx.beginPath();
    ctx.moveTo(-53, 5);
    ctx.bezierCurveTo(-16, 18, 19, 17, 51, -3);
    ctx.lineTo(48, 3);
    ctx.lineTo(63, 1);
    ctx.lineTo(44, 13);
    ctx.quadraticCurveTo(-3, 35, -53, 5);
    ctx.fill();
    ctx.strokeStyle = "#a35f633f";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-36, -7);
    ctx.quadraticCurveTo(1, 1, 32, -9);
    ctx.stroke();
  }
  ctx.restore();
}
export async function dialTexture(id: CharacterId, pose: DialPose) {
  const source = new Image();
  source.src = artCell(id, pose).url;
  await source.decode();
  const slot = teams[id].slot;
  const texture = document.createElement("canvas");
  texture.width = 512;
  texture.height = 640;
  const ctx = texture.getContext("2d");
  if (!ctx) throw Error("Dial texture unavailable");
  ctx.drawImage(source, (slot % 3) * 512, slot % 6 >= 3 ? 512 : 0, 512, 512, 0, 0, 512, 512);
  dialEyes(id, pose).forEach(({ smiling }, i) => expression(ctx, dialMarks[id].iris, smiling, i));
  return texture;
}
