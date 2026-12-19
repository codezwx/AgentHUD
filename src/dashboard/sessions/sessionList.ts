import type { LiveSession } from "../../types";

// 增量刷新沿用未变化的会话对象。只在搜索时构建索引，旧对象释放后索引随之释放。
const searchText = new WeakMap<LiveSession, string>();

export function filterSessions(
  sessions: LiveSession[], state: string, source: string, query: string,
): LiveSession[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (state === "all" && source === "all" && !terms.length) return sessions;
  return sessions.filter(session => {
    if (state !== "all" && session.state !== state) return false;
    if (source !== "all" && session.source !== source) return false;
    if (!terms.length) return true;
    let text = searchText.get(session);
    if (text === undefined) {
      text = [session.title, session.project, session.model_id, session.session_id, session.source]
        .join("\n").toLowerCase();
      searchText.set(session, text);
    }
    return terms.every(term => text.includes(term));
  });
}

// 采样按时间升序。以指针横坐标为界向两侧搜索，横向距离已超出最优值即可停止。
// 同一时间仍比较纵向距离，等距时保留原来顺序靠前的点。
export function nearestContextPoint(
  points: LiveSession["points"], xOf: (ts: number) => number,
  yOf: (tokens: number) => number, x: number, y: number,
): number | null {
  let low = 0, high = points.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (xOf(points[mid].ts) < x) low = mid + 1;
    else high = mid;
  }
  let best = Infinity;
  let nearest: number | null = null;
  for (const step of [-1, 1]) {
    for (let i = step < 0 ? low - 1 : low; i >= 0 && i < points.length; i += step) {
      const dx = xOf(points[i].ts) - x;
      if (dx * dx > best) break;
      const dy = yOf(points[i].prompt_tokens) - y;
      const distance = dx * dx + dy * dy;
      if (distance < best || (distance === best && nearest != null && i < nearest)) {
        best = distance;
        nearest = i;
      }
    }
  }
  return nearest;
}
