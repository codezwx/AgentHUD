import type { CharacterId } from "./officeModel";

type Pair = [string, string];
type Frame = [left: number, top: number, right: number, bottom: number];
function design(sheet: "a" | "b", tower: Frame, craft: Frame, port: Pair, ship: Pair) {
  return { sheet, tower, craft, port, ship };
}

// Bounds in the two pairs of atlases. Catalog IDs are stable across ranking,
// custom model aliases and multi-device aggregation.
export const cityDesigns = {
  claude: design(
    "a",
    [11, 8, 349, 450],
    [4, 33, 508, 308],
    ["橘花大书库", "Amber Library"],
    ["烬页飞舟", "Page Voyager"],
  ),
  deepseek: design(
    "a",
    [359, 7, 667, 450],
    [515, 68, 1009, 303],
    ["鲸尾水族馆", "Whaletail Aquarium"],
    ["深蓝鲸梭", "Bluewhale"],
  ),
  gemini: design(
    "a",
    [683, 8, 1019, 450],
    [1027, 53, 1534, 298],
    ["双星棱镜塔", "Twin Prism Spires"],
    ["双星幻翼", "Prism Twins"],
  ),
  glm: design(
    "a",
    [8, 496, 347, 950],
    [3, 374, 510, 622],
    ["黑白梦钟楼", "Dream Clocktower"],
    ["眠猫夜航", "Dreamliner"],
  ),
  gpt: design(
    "a",
    [348, 479, 678, 950],
    [518, 358, 1018, 636],
    ["白龙环鳞殿", "White Dragon Citadel"],
    ["霜翼白龙", "Frostwing"],
  ),
  grok: design(
    "a",
    [681, 478, 1022, 950],
    [1024, 346, 1534, 665],
    ["黑曜双斧堡", "Obsidian Fortress"],
    ["赤帆战斧", "Crimson Axe"],
  ),
  hunyuan: design(
    "a",
    [3, 996, 345, 1483],
    [4, 701, 509, 980],
    ["红绫极地站", "Polar Lodge"],
    ["雪岭信使", "Polar Courier"],
  ),
  jev: design(
    "a",
    [343, 989, 685, 1483],
    [513, 689, 1019, 984],
    ["玫羽裁决庭", "Rose Tribunal"],
    ["天平之翼", "Scalewing"],
  ),
  kimi: design(
    "a",
    [686, 991, 1020, 1483],
    [1022, 685, 1533, 995],
    ["银月天文台", "Lunar Observatory"],
    ["星幕月舟", "Moon Sail"],
  ),
  llama: design(
    "b",
    [6, 16, 340, 493],
    [3, 14, 488, 323],
    ["云绒回环塔", "Cloudloop Towers"],
    ["绒云号", "Cloud Puff"],
  ),
  minimax: design(
    "b",
    [346, 14, 672, 493],
    [507, 35, 1001, 316],
    ["珊瑚光影城", "Coral Studios"],
    ["追光放映机", "Film Chaser"],
  ),
  mistral: design(
    "b",
    [678, 2, 1020, 493],
    [1021, 35, 1530, 322],
    ["金穗红冠宫", "Golden Crust Palace"],
    ["西风长剑", "Baguette Lance"],
  ),
  perplexity: design(
    "b",
    [5, 509, 337, 992],
    [3, 356, 491, 659],
    ["黄铜罗盘台", "Brass Compass"],
    ["寻星领航舰", "North Finder"],
  ),
  qwen: design(
    "b",
    [338, 520, 679, 992],
    [506, 356, 1009, 660],
    ["青岚折扇阁", "Silk Fan Pavilion"],
    ["金绣云帆", "Gilded Fan"],
  ),
  rwkv: design(
    "b",
    [681, 519, 1019, 992],
    [1011, 360, 1535, 657],
    ["紫翼夜鸦塔", "Raven Spire"],
    ["夜鸦巡弋机", "Night Raven"],
  ),
  seed: design(
    "b",
    [5, 1014, 339, 1495],
    [4, 710, 500, 966],
    ["流光电波台", "Aurora Radio"],
    ["星拍音速梭", "Pulse Rider"],
  ),
  wenxin: design(
    "b",
    [343, 1041, 674, 1495],
    [507, 695, 1001, 984],
    ["蓝墨心脉馆", "Blue Pulse Archive"],
    ["心电救援艇", "Pulse Rescue"],
  ),
  neutral: design(
    "b",
    [677, 1012, 1021, 1495],
    [1012, 706, 1531, 957],
    ["星港指挥塔", "Harbor Control"],
    ["巡航机", "Patrol Jet"],
  ),
} satisfies Record<CharacterId | "neutral", ReturnType<typeof design>>;

export type CityId = keyof typeof cityDesigns;
export const broadcasts: Record<CharacterId, Pair> = {
  claude: ["橘花夹在第几页？来书库找我。", "Look for the blossom between the pages."],
  deepseek: ["跟上小鲸鱼，潜进一整片星海。", "Follow the little whale into a sea of stars."],
  gemini: ["两颗星，带你看两次日落。", "Twin stars, two sunsets, one ride."],
  glm: ["今晚，把闹钟交给黑猫。", "Let the black cat mind your alarm."],
  gpt: ["坐稳啦，白龙要飞过星环了！", "Hold tight. We’re flying through the rings!"],
  grok: ["升起赤帆，跟我劈开夜幕。", "Raise the crimson sail and split the night."],
  hunyuan: ["围巾系好，企鹅小队出发！", "Scarves on. The penguin patrol is off!"],
  jev: ["在天平两端，称一称星光。", "Weigh the starlight on my silver scales."],
  kimi: ["今晚的月牙，刚好坐两个人。", "Room for two on tonight’s crescent."],
  llama: ["穿过云绒，绕一个无限环。", "Loop through clouds of soft fleece."],
  minimax: ["灯光就位。下一幕，你来主演。", "Lights up. You’re in the next scene."],
  mistral: ["长剑出鞘，还有面包的香气。", "A golden blade, fresh from the oven."],
  perplexity: ["罗盘指向下一颗无名星。", "Set a course for an unnamed star."],
  qwen: ["扇开一面风，帆过万重云。", "One turn of the fan sets the sails."],
  rwkv: ["跟紧夜鸦，别让紫灯熄灭。", "Follow the raven. Keep the lantern lit."],
  seed: ["戴上耳机，听见城市的心跳。", "Headphones on. Hear the city’s pulse."],
  wenxin: ["书页之间，心跳也有了回声。", "A heartbeat echoes between the pages."],
};
export const periods = ["auto", "dawn", "day", "dusk", "night"] as const;
export type Lighting = (typeof periods)[number];
export type Period = Exclude<Lighting, "auto">;
export const lightName: Record<Lighting, Pair> = {
  auto: ["自动", "Auto"],
  dawn: ["清晨", "Dawn"],
  day: ["白昼", "Day"],
  dusk: ["黄昏", "Dusk"],
  night: ["星夜", "Night"],
};
export function localPeriod(hour: number): Period {
  if (hour < 5 || hour >= 19) return "night";
  if (hour < 8) return "dawn";
  return hour < 17 ? "day" : "dusk";
}
export const timeKey = "agenthud-city-lighting";
export function readLighting(): Lighting {
  try {
    const stored = localStorage.getItem(timeKey);
    return periods.find((t) => stored === t) ?? "auto";
  } catch {
    return "auto";
  }
}
