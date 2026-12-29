import { isWorking, type Member } from "./roster";

// Keys are the signed character catalog's pack IDs, never seat numbers or provider aliases.
// Hair, tips, iris, jacket, trim, fringe, hairstyle.
export const cast = {
  claude: ["#ef9058", "#a84425", "#bc6633", "#fff6e5", "#45271f", 0, "long"],
  deepseek: ["#5878bd", "#243b78", "#2d90ec", "#233573", "#f2f8ff", 1, "waves"],
  gemini: ["#9987ff", "#f196ee", "#f5b644", "#4c378e", "#ffcb62", 2, "waves"],
  glm: ["#383343", "#0c1326", "#93778f", "#f5f3fc", "#221e2e", 3, "long"],
  gpt: ["#fffaff", "#c6c0eb", "#9976da", "#f4efff", "#a798d7", 1, "waves"],
  grok: ["#ffdb94", "#c28549", "#3a9edc", "#311f36", "#e8b465", 0, "tails"],
  hunyuan: ["#26334e", "#8498c4", "#668fc3", "#20314c", "#dc4544", 3, "long"],
  jev: ["#34273e", "#df4391", "#ec688d", "#211a36", "#f15fa6", 1, "long"],
  kimi: ["#ede8ff", "#a59dd2", "#5964c6", "#282953", "#f4f3ff", 3, "tails"],
  llama: ["#fff3e0", "#e3c3aa", "#95bddd", "#fff6e8", "#69a7ef", 2, "waves"],
  minimax: ["#ff9967", "#e46344", "#e48942", "#fff4e8", "#ff665f", 0, "bob"],
  mistral: ["#ffce73", "#ee4e24", "#dc9331", "#cb3f31", "#ffd994", 1, "waves"],
  perplexity: ["#31838b", "#164354", "#48b8af", "#164650", "#f3bd7e", 3, "long"],
  qwen: ["#929edc", "#454681", "#8db1ff", "#5763a3", "#fff0bf", 1, "waves"],
  rwkv: ["#49378d", "#1a164c", "#9156ff", "#191335", "#936bff", 2, "long"],
  seed: ["#b494ff", "#594abb", "#5e8aea", "#f3fcff", "#4ecbe9", 0, "tails"],
  wenxin: ["#4056ba", "#202066", "#525de3", "#efedff", "#3545a0", 1, "long"],
} as const;
export type CharacterId = keyof typeof cast;
export function characterId(id?: string): CharacterId | null {
  return id && Object.prototype.hasOwnProperty.call(cast, id) ? (id as CharacterId) : null;
}

export type Gesture = "walk" | "coffee" | "stretch" | "nap" | "wave" | "mail";
export type Motion = Gesture | "reply" | "work" | "pause";
export const gestures: Gesture[] = ["coffee", "walk", "stretch", "nap", "wave", "mail"];
export function paired(g: Gesture) {
  return g === "wave" || g === "mail";
}
export const labels: Record<Gesture, [string, string]> = {
  coffee: ["咖啡角", "Café"],
  walk: ["散步", "Walk"],
  stretch: ["伸懒腰", "Stretch"],
  nap: ["趴桌", "Nap"],
  wave: ["打招呼", "Wave"],
  mail: ["纸飞机", "Send note"],
};
export interface Worker extends Member {
  since: number;
  arrival: number | null;
  away: number | null;
  idleSince?: number;
}
export interface Cue {
  first: string;
  other?: string;
  motion: Gesture;
  at: number;
}
export const linger = 90000;
export const duration = { walk: 3500, coffee: 4200, stretch: 3500, nap: 5600, wave: 3600, mail: 4400 };

// Resting characters can fill unused seats only. Their old speed never enters live totals.
export function updateRoster(old: Worker[], live: Member[], now: number, size = 6): Worker[] {
  const current = new Map(live.map((m) => [m.id, m]));
  const staying: Worker[] = [];
  const resting: Worker[] = [];
  for (const m of old) {
    const next = current.get(m.id);
    if (next) {
      staying.push({
        ...next,
        idleSince: isWorking(next) ? undefined : isWorking(m) ? now : m.idleSince,
        since: m.away === null ? m.since : now,
        arrival: m.arrival,
        away: null,
      });
      current.delete(m.id);
    } else {
      const away = m.away ?? now;
      if (now - away < linger)
        resting.push({ ...m, away, taskActive: false, helpers: 0, kind: "idle", streams: 0, tps: 0, estimated: false });
    }
  }
  for (const m of current.values()) staying.push({ ...m, since: now, arrival: now, away: null });
  const room = Math.max(1, Math.ceil(staying.length / size)) * size - staying.length;
  const keep = resting.sort((a, b) => b.away! - a.away!).slice(0, room);
  return [...staying, ...keep];
}

export function neighbor(seats: (Worker | undefined)[], index: number) {
  const distance = (i: number) =>
    Math.abs((i % 3) - (index % 3)) + 1.5 * Math.abs(Math.floor(i / 3) - Math.floor(index / 3));
  return seats
    .map((m, i) => ({ m, i }))
    .filter(({ m, i }) => m && index !== i && m.away === null)
    .sort((a, b) => distance(a.i) - distance(b.i))[0]?.m;
}

export function pose(m: Worker, now: number, cue: Cue | null): Motion {
  if (cue && now >= cue.at && now - cue.at < duration[cue.motion]) {
    if (cue.motion === "mail") {
      if (cue.first === m.id) return "wave";
      if (cue.other === m.id) return now - cue.at < 1300 ? "work" : "reply";
    }
    if (cue.first === m.id) return cue.motion;
    if (cue.other === m.id) return "reply";
  }
  let hash = 0;
  for (const c of m.id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  if (m.away !== null) {
    const gap = now - m.away - Math.max(850, hash % 3000);
    if (gap < 0) return "pause";
    return gap < 3500 ? "stretch" : gap < 8000 ? "coffee" : "nap";
  }
  if (isWorking(m)) return "work";
  // Stagger breaks by stable identity even for sessions that started together.
  const age = now - m.since;
  const cycle = (age + (hash % 38000)) % 61000;
  if (age > 6000) {
    if (cycle < duration.coffee) return "coffee";
    if (cycle >= 30000 && cycle < 30000 + duration.stretch) return "stretch";
  }
  return m.kind === "recent" || m.kind === "idle" || (m.kind === "active" && !m.streams) ? "pause" : "work";
}

export type OfficeLayout = 0 | 3 | 6;
export function deskCount(layout: OfficeLayout, active: number) {
  return layout || (active > 3 ? 6 : 3);
}
// Activity is derived from real samples. A quiet interval is not proof of task completion.
export function dailyPose(m: Worker, now: number, cue: Cue | null, routine: number, night: boolean, reduced: boolean): Motion {
  if (reduced) return isWorking(m) ? "work" : "pause";
  if (cue && (cue.first === m.id || cue.other === m.id)) return pose(m,now,cue);
  if (isWorking(m)) return "work";
  if (routine===2) return "pause";
  const idle = now-(m.idleSince ?? m.since);
  if (m.away===null && m.idleSince!=null && idle < 3500) return "stretch";
  if (night && m.away===null && idle>16000 && idle%45000<14000) return "nap";
  return pose(m,now,null);
}

export function breakPlan(id:string, turn:number, friendly:boolean, routine:number, phase:number) {
  const social = routine===1;
  const night = phase===4;
  const choices = [
    ...(phase===1 ? ["coffee" as const] : night ? ["sofa" as const] : []),
    "coffee","walk","sofa",...(friendly ? ["visit" as const,"duo" as const] : []),
  ] as const;
  const seed = Array.from(id).reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0);
  const kind = turn===0 && (phase===1 || night) ? choices[0]
    : friendly && social && turn%2===0 ? (turn%4===0?"duo":"visit") : choices[(seed+turn)%choices.length];
  return { kind, wait: social ? 7000 : night ? 26000 : 14500 };
}
