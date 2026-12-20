import { characterId, type CharacterId } from "./officeModel";
import { teams } from "./teams";
import type { PoseBand } from "./types";

type Words = [string, string];
function face(name: Words, start: string, end: string, glass: string, line: Words, seat: number) {
  return { name, start, end, glass, line, seat };
}
// Per-character metal, lamp and glass colors. The seat height is the contact
// point of the supporting hand (or wheels) in the seated atlas, in pixels.
export const skins = {
  claude: face(
    ["橘花书匣", "Amber Folio"],
    "#fff0b0",
    "#ff793d",
    "#411c12",
    ["翻到这一页了", "Found our page"],
    320,
  ),
  deepseek: face(
    ["潮汐鲸歌", "Whale Tide"],
    "#65fffa",
    "#5086ff",
    "#0a2856",
    ["鲸尾掀起浪花啦", "Catch the wave"],
    322,
  ),
  gemini: face(
    ["双星霓彩", "Prism Twins"],
    "#6cffff",
    "#ff80e8",
    "#32195b",
    ["两颗星都亮啦", "Both stars lit up"],
    330,
  ),
  glm: face(
    ["绒夜梦境", "Dream Veil"],
    "#ffffff",
    "#b4bcee",
    "#2a253a",
    ["让我眯一小会", "Just a catnap"],
    307,
  ),
  gpt: face(
    ["霜翼龙鳞", "Frostwing"],
    "#f6efff",
    "#bb8bff",
    "#302254",
    ["看，鳞片亮起来了", "Watch the scales glow"],
    304,
  ),
  grok: face(
    ["黑曜双刃", "Obsidian Edge"],
    "#ffda79",
    "#fc5067",
    "#371420",
    ["斧刃已就位", "Axes at the ready"],
    305,
  ),
  hunyuan: face(
    ["雪原红绫", "Polar Scarf"],
    "#b9efff",
    "#ff5757",
    "#142a47",
    ["企鹅也来搭车啦", "Penguin on board"],
    345,
  ),
  jev: face(
    ["玫羽天平", "Rose Scales"],
    "#ffe4fa",
    "#ff4194",
    "#431534",
    ["天平正好平衡", "Perfect balance"],
    340,
  ),
  kimi: face(
    ["银弧星幕", "Moonlit Sky"],
    "#fff1bc",
    "#899cff",
    "#151e50",
    ["今晚的月色真好", "What a moon"],
    342,
  ),
  llama: face(
    ["云绒回环", "Fleece Loop"],
    "#fff1ce",
    "#71bcff",
    "#203b57",
    ["给云朵打个结", "A knot in the clouds"],
    330,
  ),
  minimax: face(
    ["珊瑚映像", "Coral Reel"],
    "#ffe48b",
    "#ff7b64",
    "#432332",
    ["这一镜，开拍！", "Lights, camera, go!"],
    325,
  ),
  mistral: face(
    ["金穗佩剑", "Golden Sabre"],
    "#ffe892",
    "#ff7350",
    "#461b18",
    ["西风正好，出发！", "West wind, let’s go!"],
    337,
  ),
  perplexity: face(
    ["探星罗盘", "Star Compass"],
    "#58ffe5",
    "#ffcc65",
    "#062f37",
    ["罗盘找到方向了", "Course plotted"],
    302,
  ),
  qwen: face(
    ["青岚折扇", "Silk Fan"],
    "#f9df9e",
    "#75acff",
    "#1d2e62",
    ["扇起一阵清风", "A breeze from my fan"],
    299,
  ),
  rwkv: face(
    ["夜鸦紫焰", "Raven Flare"],
    "#c8a4ff",
    "#984dff",
    "#29114b",
    ["跟上夜鸦的轨迹", "Follow the raven"],
    300,
  ),
  seed: face(
    ["流光星拍", "Prism Pulse"],
    "#47fff9",
    "#e77aff",
    "#203067",
    ["节拍对上啦", "In perfect sync"],
    303,
  ),
  wenxin: face(
    ["蓝墨心跳", "Blue Pulse"],
    "#69fbff",
    "#508aff",
    "#162f68",
    ["脉搏清晰，收到", "Pulse received"],
    482,
  ),
} satisfies Record<CharacterId, ReturnType<typeof face>>;
export const dialRoles = Object.keys(skins) as CharacterId[];
export const dialRole = (pack?: string) => characterId(pack);
export const poses = ["point", "lean", "seats"] as const;
export type DialPose = (typeof poses)[number];
// Contact points in each 512 px illustration, in the same order as the atlases.
const contact = [
  [15, 193, 449],
  [13, 194, 450],
  [10, 201, 461],
  [9, 186, 440],
  [11, 192, 443],
  [8, 193, 445],
  [12, 197, 472],
  [9, 200, 472],
  [8, 199, 470],
  [8, 185, 451],
  [6, 186, 445],
  [9, 188, 444],
  [11, 188, 477],
  [8, 187, 478],
  [4, 193, 482],
  [15, 186, 476],
  [8, 186, 476],
];
export function dialContact(role: CharacterId) {
  const [x, y, leanY] = contact[teams[role].slot];
  return { x, y, leanY };
}
export function artCell(role: CharacterId, kind: "rims" | DialPose) {
  const index = teams[role].slot;
  return {
    url: "./gauge/" + kind + "-" + Math.floor(index / 6) + ".webp",
    left: -(index % 3) * 100 + "%",
    top: -Math.floor((index % 6) / 3) * 100 + "%",
  };
}
export function turbineStage(band: PoseBand) {
  return band === "redline" ? 2 : band === "overdrive" ? 1 : 0;
}
