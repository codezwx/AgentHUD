import type { SpeedDevice, SpeedHudConfig, SpeedHudSnapshot } from "./types";

type SharingOptions = Pick<SpeedHudConfig, "liveSync" | "liveTasks" | "speedScope" | "speedDevices">;
export function sharingDiagnosis(config: SharingOptions, network: SpeedHudSnapshot["network"], zh: boolean) {
  if (!config.liveSync) return zh ? "多设备实时速度已关闭，当前仅显示本机。" : "Live speed is off. Local device only.";
  if (network?.status !== "ws" && network?.status !== "http") return networkLabel(network?.status ?? "connecting",zh);
  if (!config.liveTasks) return zh ? "连接正常，本机未开启任务共享。" : "Connected. Task sharing is off on this device.";
  const local = network.devices.find(d => d.local);
  if (config.speedScope === "local" || (config.speedScope === "selected" &&
    !(config.speedDevices ?? []).some(id => id !== local?.id))) {
    return zh ? "接收范围只有本机，请在统计范围中选择远端设备。" : "Local scope. Include a remote device in the speed scope.";
  }
  const online = network.devices.filter(d => !d.local);
  if (!online.length) return zh ? "尚无在线远端设备，请检查另一台设备是否已运行并开启实时速度。" :
    "No remote devices online. Check that another device is running with live speed enabled.";
  const peers = online.filter(d => d.included);
  if (!peers.length) return zh ? "在线设备不在接收范围内，请检查设备选择和离线状态。" :
    "No online peers in scope. Check selected devices and offline status.";
  const received = remoteTasks(peers).length;
  const state = zh ? `已收到 ${received}/${peers.length} 台所选在线设备的任务摘要。` :
    `Received summaries from ${received}/${peers.length} selected online peers.`;
  if (received === peers.length) return state;
  return state + (zh ? " 未收到时请检查对端是否开启任务共享、双方客户端和同步服务端是否支持此功能。" :
    " Check peer opt-in and client and server compatibility for missing summaries.");
}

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
