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
  assert.match(menu("b"), /aria-pressed="true"[^>]*><svg[^]*?title="Laptop"/);
  assert.match(menu("b"), /全部设备/);
  const single = renderToStaticMarkup(createElement(DeviceMenu, {
    rooms:[{...devices[1],name:"4090",tps:81}], roomId:"", zh:true, switchDevice(){}, close(){}, onSplit(){},
  }));
  assert.equal(single.match(/aria-pressed=/g).length,1);
  assert.match(single,/本机/);
  assert.match(single,/81 /);
  assert.doesNotMatch(single,/全部设备|分屏查看|等待 1/);
  assert.match(single,/room-preview/);
  assert.match(single,/置顶/);
  assert.match(single,/编辑本机显示名称/);
  const decor = renderToStaticMarkup(createElement(RoomMenu,{decor:{}, zh:true, changeDecor(){}, close(){}}));
  assert.doesNotMatch(decor, /设备房间|远端任务/);
  for (const text of ["放大预览","天气与光线","室内装饰","角色衣橱","作息","休息室","完成"]) assert.ok(decor.includes(text));
  const noWeather = renderToStaticMarkup(createElement(RoomMenu,{
    decor:{weather:6,time:3,light:1},sky:{live:null,phase:3},zh:true
  }));
  assert.match(noWeather,/天气暂不可用 · 黄昏 · 暖灯/);
  assert.match(noWeather,/data-full="false"/);
});
await withDesktopModule("/src/speed/roomDirectory.ts", ({ recentRooms,roomTitle })=>{
  const rows=recentRooms({status:"ws",devices:[{...peer,models:[],tps:3}]},[],10000);
  assert.equal(rows[0].lastSeen,10000);
  assert.equal(rows[0].taskCounts,undefined);
  assert.equal(roomTitle(peer,{room:"Studio",device:"123"}),"Studio");
  assert.equal(recentRooms({status:"ws",devices:[{...peer,included:false}]},rows,11000).length,0);
  assert.equal(recentRooms({status:"disabled",devices:[]},rows,11000).length,0);
  assert.equal(recentRooms({status:"ws",devices:[]},rows,11000).length,1);
});
await withDesktopModule("/src/speed/Office.tsx", ({ Office }) => {
  const worker = { id:"codex-gpt", vendor:{packId:"gpt",en:"GPT"}, source:"codex",
    name:"GPT", tps:81, streams:1, kind:"output", color:"#abc" };
  const html = renderToStaticMarkup(createElement(Office, {
    rooms:[], roomId:"", switchDevice(){}, rows:[worker], packs:[], ts:10000, zh:true,
  }));
  assert.doesNotMatch(html,/上班中|data-motion="moving"/);
  assert.match(html,/data-motion="work"/);
  assert.doesNotMatch(html,/task-signal/);
  const active = renderToStaticMarkup(createElement(Office, {
    rooms:devices, roomId:"b", switchDevice(){}, rows:[worker], packs:[], ts:10000, zh:true, reduced:true,
  }));
  assert.match(active,/class="task-signal"[^>]+data-reduced="true" data-error="true"/);
  assert.match(active,/class="signal-hand"/);
  assert.match(active,/data-motion="work"/);
});
await withDesktopModule("/src/speed/OfficeBoard.tsx", ({OfficeBoard})=>{
  const task={source:"codex",project:"Project A",seconds:125,status:"waiting"};
  const board=(...rooms)=>renderToStaticMarkup(createElement(OfficeBoard,{rooms,zh:true}));
  const shared={...peer,tps:42,taskRows:[task]};
  assert.match(board(shared),/Project A[\s\S]+2:05[\s\S]+等待确认/);
  assert.doesNotMatch(board({...shared,included:false}),/Project A/);
  assert.doesNotMatch(board({...shared,lastSeen:1}),/Project A/);
  assert.doesNotMatch(board({...shared,taskCounts:undefined}),/Project A/);
});
await withDesktopModule("/src/speed/TaskSignal.tsx", ({ TaskSignal }) => {
  const icon = (waiting, errors) => renderToStaticMarkup(createElement(TaskSignal, {waiting, errors}));
  assert.equal(icon(0,0),"");
  assert.match(icon(1,0),/data-error="false"/);
  assert.match(icon(1,0),/signal-hand/);
  assert.doesNotMatch(icon(0,1),/signal-hand/);
  assert.match(icon(0,1),/data-error="true"/);
});
await withDesktopModule("/src/speed/SplitOffice.tsx", ({splitPage,SplitOffice}) => {
  const rooms = Array.from({length:6},(_,i)=>({...peer,id:"room"+i,local:i===4,name:"Room"+i,tps:0,models:[]}));
  assert.deepEqual(splitPage([...rooms,devices[3]],0).visible.map(r=>r.id),["room4","room0","room1","room2"]);
  assert.equal(splitPage(rooms,1).visible.length,2);
  assert.equal(splitPage(rooms.slice(0,2),1).current,0);
  rooms[0].models=[{source:"codex",modelId:"sample",streams:1,tps:4}];
  const html=renderToStaticMarkup(createElement(SplitOffice,{rooms,zh:true,select(){},snapshot:null,vendors:[]}));
  assert.match(html,/退出分屏/);
  assert.equal(html.match(/class="split-room"/g).length,4);
  assert.doesNotMatch(html,/chibi/);
  const view = reduced => renderToStaticMarkup(createElement(SplitOffice,{
    rooms:rooms.slice(0,2),zh:true,select(){},snapshot:null,vendors:[],favorite:{packId:"gpt"},reduced,
  }));
  assert.match(view(false),/data-team="gpt"/);
  assert.match(view(true),/gpt-seated.webp/);
  assert.equal(view(true).match(/split-backdrop/g).length,2);
  assert.match(view(true),/studio-sofa/);
  const away=renderToStaticMarkup(createElement(SplitOffice,{
    rooms:[rooms[0],{...rooms[1],lastSeen:10000,models:[]}],zh:true,select(){},snapshot:null,vendors:[],reduced:true,
  }));
  assert.match(away,/上次在线/);
  assert.match(away,/disabled/);
  assert.doesNotMatch(view(true),/<canvas|chibi/);
  assert.equal(html.match(/class="task-signal"/g).length,3);
  assert.match(html,/等待 1/);
  assert.doesNotMatch(html,/Room5/);
});
await withDesktopModule("/src/dashboard/sessions/RemoteTaskBoard.tsx", ({ orderedDevices }) => {
  const board = { status:"ws", devices:[{ ...peer, taskCounts:{ waiting:0, errors:0, done:5, interrupted:1 } }, devices.at(-1)] };
  assert.deepEqual(orderedDevices(board,false).map(d => d.id), ["c","b"]);
  assert.deepEqual(orderedDevices(board,true).map(d => d.id), ["c"]);
  assert.deepEqual(orderedDevices({ ...board, status:"offline" },false), []);
  assert.equal(board.devices[0].id, "b");
});
console.log("Office task counts, selection, legacy peers, board filters and room rendering passed.");
