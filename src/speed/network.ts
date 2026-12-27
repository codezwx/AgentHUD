import type { SpeedDevice } from "./types";

export function roomActive(room: SpeedDevice) {
  return room.included && (room.tps > 0 || !!room.models?.some(m => m.tps > 0 || m.streams > 0));
}

export function roomAttention(devices: SpeedDevice[], id: string) {
  const rows = remoteTasks(devices).filter(d => (!id || d.id === id) && (d.counts.waiting || d.counts.errors));
  return {
    waiting:rows.reduce((n,d) => n+d.counts.waiting,0),
    errors:rows.reduce((n,d) => n+d.counts.errors,0),
    target:rows.length === 1 ? rows[0].id : "",
  };
}

export function remoteTasks(devices: SpeedDevice[]) {
  return devices.flatMap(d => {
    const c = d.taskCounts;
    if (d.local || !d.included || !c) return [];
    const values = [c.waiting, c.errors, c.done, c.interrupted];
    if (values.some(v => !Number.isInteger(v) || v < 0) || values.reduce((a,b) => a+b,0) > 32) return [];
    return [{ id: d.id, name: d.name || d.id.slice(0,8), counts: c }];
  }).sort((a,b) => b.counts.waiting - a.counts.waiting || b.counts.errors - a.counts.errors ||
    a.name.localeCompare(b.name));
}

export function taskText(c: NonNullable<SpeedDevice["taskCounts"]>, zh: boolean) {
  return zh ? "等待 " + c.waiting + " · 出错 " + c.errors + " · 结束 " + c.done + " · 中断 " + c.interrupted :
    "Waiting " + c.waiting + " · Errors " + c.errors + " · Done " + c.done + " · Stopped " + c.interrupted;
}

export function networkLabel(status:string, zh:boolean) {
  switch(status) {
    case "http": return zh ? "已连接 · HTTP" : "Connected · HTTP";
    case "ws": return zh ? "已连接 · WebSocket" : "Connected · WebSocket";
    case "disabled": return zh ? "请先启用多设备同步 · 仅本机" : "Enable sync · Local only";
    case "unsupported": return zh ? "请更新同步服务端 · 仅本机" : "Update server · Local only";
    case "unauthorized": return zh ? "设备授权失效 · 仅本机" : "Check device token · Local only";
    case "connecting": return zh ? "连接中 · 仅本机" : "Connecting · Local only";
    default: return zh ? "同步离线 · 仅本机" : "Offline · Local only";
  }
}
