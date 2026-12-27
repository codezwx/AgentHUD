import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const peer = { id:"b", name:"Laptop", included:true, local:false, taskCounts:{ waiting:1, errors:2, done:3, interrupted:0 } };
const devices = [peer, { ...peer, id:"local", local:true }, { ...peer, id:"legacy", taskCounts:undefined },
  { ...peer, id:"off", included:false }, { ...peer, id:"invalid", taskCounts:{ ...peer.taskCounts, waiting:32 } },
  { ...peer, id:"c", name:"Desktop", taskCounts:{ ...peer.taskCounts, waiting:3 } }];
await withDesktopModule("/src/speed/network.ts", ({ remoteTasks, taskText, roomActive, roomAttention }) => {
  assert.equal(roomActive({...peer,tps:0,models:[]}),false);
  assert.equal(roomActive({...peer,tps:0,models:[{streams:1}]}),true);
  assert.equal(roomActive({...peer,tps:12,included:false}),false);
  assert.deepEqual(roomAttention(devices,""),{waiting:4,errors:4,target:""});
  assert.deepEqual(roomAttention(devices,"b"),{waiting:1,errors:2,target:"b"});
  assert.deepEqual(roomAttention(devices,"local"),{waiting:0,errors:0,target:""});
  const rows = remoteTasks(devices);
  assert.deepEqual(rows.map(r => r.id), ["c","b"]);
  assert.equal(taskText(rows[1].counts,true),"等待 1 · 出错 2 · 结束 3 · 中断 0");
  assert.deepEqual(remoteTasks([]), []);
});
await withDesktopModule("/src/speed/network.ts", ({ sharingDiagnosis }) => {
  const explain = (opts={},rows=devices,status="ws") => sharingDiagnosis(
    {liveSync:true,liveTasks:true,...opts}, {status,devices:rows},true);
  assert.match(explain({liveTasks:false}), /未开启/);
  assert.match(explain({},[],"unsupported"),/更新同步/);
  assert.match(explain({},[],"unauthorized"),/授权失效/);
  assert.match(explain({speedScope:"local"}),/接收范围/);
  assert.match(explain({},[devices[1]]),/尚无在线/);
  assert.match(explain({},[devices[3]]),/不在接收范围/);
  assert.match(explain(),/2\/4.*检查对端/);
  assert.doesNotMatch(explain({},[peer]), /检查对端/);
});
await withDesktopModule("/src/speed/RoomLife.tsx", ({ DeviceMenu, RoomMenu }) => {
  const menu = roomId => renderToStaticMarkup(createElement(DeviceMenu, {
    rooms:[peer, devices.at(-1)].map(d=>({...d,tps:42})), roomId, zh:true, switchDevice(){}, close(){},
  }));
  assert.match(menu(""), /等待 3/);
  assert.match(menu("b"), /等待 1/);
  assert.match(menu("b"), /等待 3/);
  assert.match(menu("b"), /aria-pressed="true"[^>]*><span title="Laptop"/);
  assert.match(menu("b"), /全部设备/);
  const decor = renderToStaticMarkup(createElement(RoomMenu,{decor:{}, zh:true, changeDecor(){}, close(){}}));
  assert.doesNotMatch(decor, /设备房间|远端任务/);
});
await withDesktopModule("/src/dashboard/sessions/RemoteTaskBoard.tsx", ({ orderedDevices }) => {
  const board = { status:"ws", devices:[{ ...peer, taskCounts:{ waiting:0, errors:0, done:5, interrupted:1 } }, devices.at(-1)] };
  assert.deepEqual(orderedDevices(board,false).map(d => d.id), ["c","b"]);
  assert.deepEqual(orderedDevices(board,true).map(d => d.id), ["c"]);
  assert.deepEqual(orderedDevices({ ...board, status:"offline" },false), []);
  assert.equal(board.devices[0].id, "b");
});
console.log("Office task counts, selection, legacy peers, board filters and room rendering passed.");
