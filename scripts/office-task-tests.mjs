import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const peer = { id:"b", name:"Laptop", included:true, local:false, taskCounts:{ waiting:1, errors:2, done:3, interrupted:0 } };
const devices = [peer, { ...peer, id:"local", local:true }, { ...peer, id:"legacy", taskCounts:undefined },
  { ...peer, id:"off", included:false }, { ...peer, id:"invalid", taskCounts:{ ...peer.taskCounts, waiting:32 } },
  { ...peer, id:"c", name:"Desktop", taskCounts:{ ...peer.taskCounts, waiting:3 } }];
await withDesktopModule("/src/speed/network.ts", ({ remoteTasks, taskText }) => {
  const rows = remoteTasks(devices);
  assert.deepEqual(rows.map(r => r.id), ["c","b"]);
  assert.equal(taskText(rows[1].counts,true),"等待 1 · 出错 2 · 结束 3 · 中断 0");
  assert.deepEqual(remoteTasks([]), []);
});
await withDesktopModule("/src/speed/RoomLife.tsx", ({ RoomMenu }) => {
  const menu = roomId => renderToStaticMarkup(createElement(RoomMenu, {
    rooms:[peer, devices.at(-1)], roomId, decor:{}, zh:true, switchDevice(){}, changeDecor(){}, close(){},
  }));
  assert.match(menu(""), /等待 3/);
  assert.match(menu("b"), /等待 1/);
  assert.doesNotMatch(menu("b"), /等待 3/);
});
console.log("Office task counts, selection, legacy peers and room rendering passed.");
