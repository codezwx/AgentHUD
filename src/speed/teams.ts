import { characterId, type CharacterId } from "./officeModel";

// All accents and details are keyed by the artwork, independent of provider / rank.
function team(
  slot: number,
  paint: string,
  face: [number, number],
  name: [string, string],
  motif: [string, string],
  idle: string,
) {
  return { slot, paint, face, name, motif, idle };
}
export const teams = {
  claude: team(
    0,
    "#ffad75",
    [49, 10],
    ["烬页 GT", "Ember GT"],
    ["橘色花饰 · 皮面书", "Amber flower · Leather book"],
    "pages",
  ),
  deepseek: team(
    1,
    "#80baff",
    [48, 13],
    ["深海回响", "Blue Wake"],
    ["蓝白裙摆 · 鲸尾", "Blue apron · Whale tail"],
    "dive",
  ),
  gemini: team(
    2,
    "#eba2ff",
    [52, 15],
    ["双子星棱", "Twin Prism"],
    ["幻彩双星 · 猫耳", "Twin stars · Cat ears"],
    "twinkle",
  ),
  glm: team(
    3,
    "#cdd1e6",
    [50, 11],
    ["黑白梦境", "Nightfall"],
    ["黑白裙装 · 睡眠眼罩", "Monochrome · Sleep mask"],
    "solve",
  ),
  gpt: team(
    4,
    "#dfd0ff",
    [48, 15],
    ["霜翼白龙", "Frostwing"],
    ["银白龙角 · 淡紫翼膜 · 鳞尾", "Ivory horns · Lilac wings"],
    "soar",
  ),
  grok: team(
    5,
    "#ffc880",
    [56, 22],
    ["黑曜战斧", "Obsidian Axe"],
    ["黑金双刃斧 · 酒红裙摆", "Gilded axe · Burgundy"],
    "spark",
  ),
  hunyuan: team(
    6,
    "#ff938c",
    [49, 12],
    ["雪岭红绫", "Snowbound"],
    ["红围巾 · 企鹅挂件", "Red scarf · Penguin charm"],
    "wave",
  ),
  jev: team(
    7,
    "#ff83cb",
    [51, 15],
    ["玫影天平", "Rose Verdict"],
    ["银色天平 · 玫红羽翼", "Silver scales · Pink feathers"],
    "dash",
  ),
  kimi: team(
    8,
    "#c1ccff",
    [50, 13],
    ["月弧", "Lunar Arc"],
    ["银发 · 星空披风", "Silver hair · Starry cape"],
    "orbit",
  ),
  llama: team(
    9,
    "#c3e4ff",
    [51, 17],
    ["雪绒回环", "Snow Loop"],
    ["奶白绒衣 · 蓝色无限环", "Cream fleece · Blue loop"],
    "hop",
  ),
  minimax: team(
    10,
    "#ffad94",
    [45, 13],
    ["珊瑚映像", "Coral Reel"],
    ["珊瑚色发梢 · 场记板", "Coral hair · Clapperboard"],
    "snap",
  ),
  mistral: team(
    11,
    "#ffba74",
    [50, 15],
    ["西风佩剑", "Sunset Sabre"],
    ["红金礼服 · 法棍剑", "Scarlet dress · Bread sword"],
    "roll",
  ),
  perplexity: team(
    12,
    "#7cddd9",
    [52, 18],
    ["星海罗盘", "Polar Compass"],
    ["青绿长袍 · 黄铜罗盘", "Teal robe · Brass compass"],
    "search",
  ),
  qwen: team(
    13,
    "#b9c8ff",
    [49, 12],
    ["青岚折扇", "Silk Fan"],
    ["蓝白折扇 · 金边刺绣", "Silk fan · Gold embroidery"],
    "flutter",
  ),
  rwkv: team(
    14,
    "#b395ff",
    [49, 12],
    ["夜鸦紫翼", "Violet Raven"],
    ["紫黑羽翼 · 肩上夜鸦", "Indigo wings · Raven"],
    "drift",
  ),
  seed: team(
    15,
    "#88eaff",
    [47, 12],
    ["流光星拍", "Prism Beat"],
    ["蓝紫马尾 · 青色耳机", "Violet ponytail · Headset"],
    "grow",
  ),
  wenxin: team(
    16,
    "#9caeff",
    [52, 20],
    ["蓝墨心跳", "Ink Pulse"],
    ["钴蓝书册 · 心电波形", "Blue books · Pulse trace"],
    "write",
  ),
} satisfies Record<CharacterId, ReturnType<typeof team>>;
export type TeamId = keyof typeof teams;
export function characterPaint(packId: string | undefined, fallback: string) {
  const id = characterId(packId);
  return id ? teams[id].paint : fallback;
}
