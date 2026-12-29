// Isolated browser test for task and subscription controls. All IPC is synthetic.
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { I18nProvider } from "../src/i18n";
import { SubscriptionBook } from "../src/dashboard/quota/SubscriptionBook";
import { ProjectWorkload } from "../src/dashboard/sessions/ProjectWorkload";
import { TaskHistory } from "../src/dashboard/sessions/TaskHistory";
import { useSessionsFeed } from "../src/dashboard/sessions/useSessionsData";
import { TaskCenter } from "../src/dashboard/sessions/TaskCenter";
import { SyncDiagnostics, compatibility } from "../src/dashboard/SyncDiagnostics";
import { LiveSpeedSettings } from "../src/dashboard/settings/LiveSpeedSettings";
import { RemoteTaskBoard } from "../src/dashboard/sessions/RemoteTaskBoard";

const find = selector => document.querySelector(selector);
const report = fields => { find("#report").textContent = JSON.stringify(fields); };
const pause = () => new Promise(resolve => setTimeout(resolve, 80));
const check = (ok, label) => { if (!ok) throw Error(label); };
const button = label => [...document.querySelectorAll("button")].find(b => b.innerText.trim() === label);
const menu = name => find('button[aria-haspopup="listbox"][aria-label="' + name + '"]');
async function choose(name, label, { removed = false } = {}) {
  menu(name).click(); await pause();
  const options = [...document.querySelectorAll('[role="option"]')];
  const choice = options.find(o => o.innerText.trim() === label);
  check(!!choice, "menu " + name + " option " + label);
  choice.click(); await pause();
  check(removed ? !menu(name) : menu(name)?.getAttribute("aria-expanded")==="false", "menu closed: "+name);
}
async function setInput(element, value) {
  const select = element.tagName === "SELECT";
  Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value").set.call(element, value);
  element.dispatchEvent(new Event(select ? "change" : "input", { bubbles:true }));
  await pause();
}
const base = { source: "codex", session_id:"main", task_key:"key", project:"/project",
  model_id:"model", title:"Main", started_at:1000, last_at:5000, requests:2, total_tokens:1000,
  state:"idle", cost_usd:1, cost_cny:7, unpriced_requests:0 };
const sessions = [base, { ...base, title:"Worker", task_key:"child", session_id:"child", parent_session_id:"main",
  insights:{ phases:[{ mean_prompt:8000, cache_ratio:.8, samples:3 },{ mean_prompt:20000, cache_ratio:.2, samples:3 }] } },
  { ...base, source:"pi", title:"Other", project:"/other", session_id:"pi", task_key:undefined }];
let reportText;
let saved = [], opened, tier = "Plus", marker = "first", multi = false, desktop = "";
let goHints = [];
const drafts = new Map();
let feedState, calls=0;
function FeedProbe({ paused }) {
  feedState=useSessionsFeed(6,true,false,false,paused);
  return null;
}
let rejectImport = false, rejectDraft = false;
const features = {serverRevision:1,syncProtocol:15,liveProtocol:1,websocket:true,taskCounts:true,taskRows:true};
let diagnostic = {status:"unreported",knownRevision:1,capabilities:null}, probes=0, snapshots=0;
let liveMode="ws", showPeers=true;
let summaries=0, detailReads=0, previewCounts={waiting:1,errors:2,done:3,interrupted:0};
mockWindows("main-window");
mockIPC((cmd, args) => {
  switch (cmd) {
    case "preview_task_counts": summaries++; return previewCounts;
    case "get_office_tasks":
      detailReads++;
      return [{source:"codex", project:"PreviewFolder", status:"waiting", seconds:70, note:"private-message"}];
    case "sync_server_diagnostics": probes++; return diagnostic;
    case "sync_live_diagnostics":
      snapshots++;
      return {status:liveMode,ageMs:1250,sharing:true,details:false,peers:showPeers?[
        {id:"other",protocol:1,included:true,counts:true,details:false},
        {id:"unknown",protocol:null,included:false,counts:false,details:false}
      ]:[]};
    case "get_live_sessions": {
      calls++;
      if(calls===2) throw Error("offline");
      return {window_hours:6,include_tasks:true,generated_at:Date.now(),failed_sources:[],sessions};
    }
    case "get_sync_config": return { enabled:false };
    case "get_speed_hud_snapshot": return { network:{ status:"ws", devices:[] } };
    case "save_report": reportText=args.content;return "sample";
    case "get_project_workload": {
      const day={start:100,end:6000,requests:0,missing:0,usd:0,cny:0};
      return [1,2].map(n=>({minutes:[[1,2],[2,3]].slice(0,n),period:{from:100,to:6000,days:[day],
        daily:sessions.slice(0,n).map(()=>[{...day,usd:1,cny:7,requests:2}]),sessions:sessions.slice(0,n).map(s=>({...s,task_models:[s]}))}}));
    }
    case "get_task_history": return {feed:{sessions},matches:["child"],partial:true};
    case "get_task_signals": return { key:["waiting", 6000] };
    case "task_alert_preferences": return args.update;
    case "get_remote_task_board": return { status:"ws", devices:[
      { id:"one", name:"Desktop A", sessions:2, streams:1, taskCounts:{waiting:0,errors:0,done:2,interrupted:0} },
      { id:"two", name:"Desktop B", sessions:1, streams:0, taskCounts:{waiting:1,errors:0,done:0,interrupted:0} },
    ] };
    case "subscription_login_status": return {codex:"local",cursor:"unverified",claude:"missing"};
    case "subscription_hints": return [
      ...(args.sources.includes("opencodego") ? goHints.map(h=>({
        ...h,draft_id:"slot-"+h.marker,draft:drafts.get("slot-"+h.marker)
      })) : []),
      ...(args.codex ? [{source:"codex",plan:tier,marker,until:new Date(2029,3,12,12).getTime()}] : []),
      ...(desktop ? [{source:"cursor",plan:desktop,marker:"local-cursor",cached_status:desktop==="Free"?"unpaid":"active",until:null}] : []),
      ...(multi && args.claude && args.sources.includes("cursor") ? [
        {source:"claude",plan:"Max 5x",marker:"claude-acct",until:null},
        {source:"cursor",plan:"Pro",marker:"cursor-acct",until:new Date(2029,4,5,12).getTime()}
      ] : [])
    ];
    case "set_subscription_draft":
      if (rejectDraft) throw Error("draft unavailable");
      if (args.draft) drafts.set(args.id,structuredClone(args.draft));
      else drafts.delete(args.id);
      return null;
    case "import_subscriptions":
      if (rejectImport) throw Error("import unavailable");
      saved = [...saved,...args.plans.map((p,i)=>({...p,id:"bulk"+(saved.length+i)}))];
      return saved;
    case "local_subscriptions": return saved;
    case "set_subscription_sync":
      saved = saved.map(p=>p.id === args.id ? {...p, tracking:args.tracking} : p);
      return saved;
    case "subscription_action":
      saved = saved.map(p=>p.id !== args.id ? p : {...p,
        status:({pause:"paused",resume:"active",cancel:"cancelled"})[args.action] || "active",
        history:[...p.history||[],{...p,action:args.action,date:"2028-02-29"}],
        renewal:args.action==="renew"?"2028-03-29":p.renewal});
      return saved;
    case "edit_subscription":
      saved = args.remove ? saved.filter(p => p.id !== args.remove) : [{ ...args.plan, id:"test" }];
      return saved;
    case "subscription_month": return { requests:30, tokens:2000000, active_days:3, usd:20, cny:140, missing:0 };
    default: return null;
  }
}, { shouldMockEvents:true });

async function run() {
  localStorage.setItem("zbar-locale","zh");
  const root = createRoot(find("#root"));
  const view = { current: null };
  let history;
  const render = show => root.render(<I18nProvider>
    <SubscriptionBook now={new Date(2028,0,1).getTime()} sources={["codex","cursor","claude"]} series={[{source:"codex",plan:"Plus"},{source:"codex",plan:"Plus"},{source:"cursor",plan:"Pro"}]} />
    <ProjectWorkload currency="usd" />
    <TaskHistory value={history} onChange={v=>{ history=v;render(true); }} />
    <RemoteTaskBoard direct />
    <main className="db-main" style={{ height:180, overflow:"auto" }}>{show && <TaskCenter archive={history} view={view} sessions={sessions} currency="usd" now={126000} open={session => { opened = session.session_id; }} />}</main>
  </I18nProvider>);
  root.render(<I18nProvider><LiveSpeedSettings disabled={false}
    config={{liveSync:true, liveTasks:true}} onOpenRemoteTasks={() => render(true)}
    update={() => { throw Error("navigation must not change sharing"); }} /></I18nProvider>);
  await pause();
  check(find("#root").innerText.includes("办公室 → 设备"), "office sharing location");
  check(summaries===0 && detailReads===0,"no preview reads on settings load");
  button("本机共享预览").click(); await pause();
  const previewText=()=>find(".db-sharing-preview").innerText;
  check(summaries===1 && detailReads===0 && previewText().includes("等待 1 · 出错 2 · 结束 3 · 中断 0") &&
    previewText().includes("仅开启计数"), "opt-in summary does not read folders");
  button("预览项目明细（含文件夹名）").click(); await pause();
  check(detailReads===1 && previewText().includes("PreviewFolder") && previewText().includes("1:10") &&
    !previewText().includes("private-message"),"preview uses office field allowlist");
  button("隐藏项目明细").click(); await pause();
  check(!previewText().includes("PreviewFolder"),"closing details drops folder names");
  previewCounts=null;
  button("刷新预览").click(); await pause();
  check(summaries===2 && detailReads===1 && previewText().includes("暂无可采样"),"no sample differs from zero");
  button("收起预览").click(); await pause();
  button("在任务中心查看远端任务 →").click();
  await pause();
  await pause();
  check(find("#root").innerText.includes("远端任务 · 近 5 分钟") && find("#root").innerText.includes("Desktop A"), "shared counts from settings");
  check(find("#root").innerText.includes("等待回答 · 2 分钟"), "task timestamps");
  button("只看等待和出错").click();
  await pause();
  check(!find("#root").innerText.includes("Desktop A") && find("#root").innerText.includes("Desktop B"), "remote attention filter");
  const metrics = () => [...document.querySelectorAll(".db-center__metrics .db-metric__value")].map(n => n.innerText.trim());
  find(".db-task-alerts summary").click(); await pause();
  const flags=find(".db-task-alerts").querySelectorAll("input");
  check(!flags[0].checked && flags[3].checked,"desktop alerts opt-in");
  flags[8].click(); await pause();
  await choose("无新请求时长","5 分钟");
  await choose("项目提醒","静默 · /project");
  check(find(".db-task-alerts small").innerText.endsWith("1"),"mute a project without enabling");
  find(".db-task-alerts summary").click();await pause();
  check(metrics()[2] === "6", "all requests");
  find(".db-work summary").click(); await pause();
  check(find(".db-work").innerText.includes("0h 3m") && find(".db-work").innerText.includes("+100.0%"),"dedup minutes + previous period");
  button("近 7 天").click();await pause();button("导出项目周报").click();await pause();
  check(reportText?.includes("2000 tokens") && reportText.includes("model"),"weekly report and model");
  find(".db-work summary").click();
  find(".db-archive:not(.db-work) summary").click();
  await setInput(find(".db-archive input[type=search]"),"text");
  button("查询当天").click();await pause();
  check(metrics()[2]==="4" && find("#root").innerText.includes("部分日志"),"history match keeps parent and partial notice");
  button("返回实时").click();await pause();
  find(".db-center-card .db-archive summary").click();
  await setInput(find('[name=minTokens]'),"1500");
  check(metrics()[2]==="4","history group token range");
  await setInput(find('[name=maxCost]'),"1.5");
  check(metrics()[2]==="0","history group cost range");
  button("清除筛选").click(); await pause();
  find(".db-center-card .db-archive summary").click();
  button("等待回答 · 1").click();
  await pause();
  check(metrics()[2] === "4" && find(".db-center__attention [aria-pressed=true]"), "priority filter");
  button("等待回答 · 1").click();
  await pause();
  check(metrics()[2] === "6", "priority reset");
  await choose("全部项目", "/other");
  menu("全部效率线索").click(); await pause();
  check(metrics()[2] === "2" && metrics()[3].includes("1.00") && find('[role=listbox]').innerText.includes("上下文增长 · 0"), "project facets");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})); await pause();
  check(document.activeElement === menu("全部效率线索"), "Esc restores focus");
  await choose("全部项目", "全部项目");
  await choose("全部效率线索", "上下文增长 · 1");
  check(metrics()[2] === "4" && metrics()[3].includes("2.00"), "filtered requests and group cost");
  await setInput(find(".db-center__filters input"), "no-match");
  check(metrics()[2] === "0", "empty KPIs");
  button("清除筛选").click();
  await pause();
  check(metrics()[2] === "6", "clear filters");
  await choose("全部效率线索", "上下文增长 · 1");
  check(document.querySelectorAll(".db-center__name").length === 1, "efficiency filter");
  find(".db-center__clues button").click();
  check(opened === "child", "click goes to evidence session");
  find(".db-center__stats button").click();
  await pause();
  check(document.querySelectorAll(".db-center__member").length === 2, "agent tree");
  const tree = find(".db-center__tree").innerText;
  check(tree.includes("主任务") && tree.includes("子代理 L1") && tree.includes("50.0%") && tree.includes("$1.00"), "member token and cost shares");
  button("紧凑视图").click();
  await pause();
  find(".db-main").scrollTop = 55;
  find(".db-main").dispatchEvent(new Event("scroll"));
  render(false); await pause();
  render(true); await pause();
  check(button("详细视图") && menu("全部效率线索").innerText.includes("上下文增长") && find(".db-main").scrollTop === 55 &&
    document.querySelectorAll(".db-center__member").length === 2, "restore task selection and scroll");
  find(".db-plans summary").click();
  await pause(); await pause();
  const field = label=>find('.db-detected [aria-label="'+label+'"]');
  button("核对到期日").click(); await pause();
  check(button("确认刷新登录") && !saved.length,"explicit refresh confirmation");
  button("确认刷新登录").parentElement.querySelector(".db-linkbtn").click(); await pause();
  find(".db-subdiag summary").click(); await pause(); await pause();
  check(document.querySelectorAll(".db-subdiag__row").length===3 &&
    find(".db-subdiag").innerText.includes("未检测到登录") && !find(".db-subdiag").innerText.includes("first"),"redacted source diagnostics");
  find(".db-subdiag summary").click(); await pause();
  check(document.querySelectorAll(".db-detected__row").length===2, "deduplicate candidates");
  check(field("Codex Plus 金额").value==="20.00" && field("Codex Plus 日期").value==="2029-04-12" &&
    find(".db-detected").innerText.includes("参考价") && !saved.length, "detected draft only");
  check(!field("Cursor Pro 日期").value, "unknown cycle is never guessed");
  await choose("Cursor Pro 周期","年付");
  check(!field("Cursor Pro 金额").value,"monthly price cleared for annual plans");
  const receipt = new DataTransfer();
  receipt.setData("text/plain","实付金额：￥199.00\n下次续费：2028年11月30日\n年付");
  field("Cursor Pro 金额").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:receipt}));
  await pause();
  check(field("Cursor Pro 金额").value==="199.00" && field("Cursor Pro 日期").value==="2028-11-30" &&
    menu("Cursor Pro 币种").innerText.includes("CNY"),"local receipt extraction");
  button("全选完整项").click(); await pause();
  check(button("确认添加 (2)") && !saved.length,"confirmation required");
  await setInput(field("Cursor Pro 金额"),"199.50");
  check(button("确认添加 (1)"),"edits need reconfirmation");
  button("全选完整项").click(); await pause();
  button("确认添加 (2)").click(); await pause();
  check(saved.length===2 && saved[0].source==="codex" && saved[1].source==="" &&
    saved[1].cents===19950 && saved[1].annual && !saved[1].remind && !find(".db-detected"),"selective import");
  check(saved[0].tracking?.marker==="first" && !saved[1].tracking && button("停止同步"),"bind only identified accounts");
  marker = "other";
  button("立即同步").click(); await pause();
  const statusFor=label=>[...document.querySelectorAll(".db-plans__row")].find(row=>row.querySelector("b").innerText===label)?.querySelector(".db-plans__state").innerText;
  check(statusFor("Codex Plus")?.includes("等待原账号") && statusFor("Cursor Pro")==="手动维护","switched login and manual status");
  marker = "first"; tier = "Pro";
  saved = [{...saved[0],label:"Codex Pro",tracking:{marker,tier,provider:"codex"},review_price:true,review_date:true},saved[1]];
  button("立即同步").click(); await pause();
  check(find(".db-plans").innerText.includes("新到期日待确认") && !find(".db-plans").innerText.includes("2029-04-12"), "old expiry hidden after tier change");
  saved = [{...saved[0],review_date:false,renewal:"2029-05-12"},saved[1]];
  button("立即同步").click(); await pause();
  check(!find(".db-detected") && button("价格待核对") && find(".db-plans").innerText.includes("2029-05-12"),"same account upgrade");
  button("价格待核对").click(); await pause();
  check(find(".db-plans button[type=submit]").disabled,"do not silently confirm prior amount");
  button("参考价 $100").click(); await pause();
  check(find(".db-plan-fields input[inputmode=decimal]").value==="100.00","upgrade price shortcut");
  find(".db-plan-actions .db-linkbtn").click(); await pause();
  button("停止同步").click(); await pause();
  check(!saved[0].tracking && find(".db-plans__link").innerText.includes("已有订阅可关联"),"offer explicit relink");
  check(saved.length===2 && !find(".db-detected"),"no duplicate subscription before linking");
  button("关联当前 Codex · Pro").click(); await pause();
  check(saved[0].tracking?.marker==="first","link existing plan");
  for (let i=0; i<2; i++) {
    button("删除").click(); await pause();
    button("确认删除").click(); await pause();
  }
  multi = true;
  button("立即同步").click(); await pause();
  check(field("Cursor Pro 日期").value==="2029-05-05" && !field("Claude Max 5x 日期").value &&
    field("Claude Max 5x 金额").value==="100.00","Cursor cycle and Claude tier");
  await setInput(field("Claude Max 5x 日期"),"2029-06-08");
  button("全选完整项").click(); await pause();
  button("确认添加 (2)").click(); await pause();
  check(saved.find(p=>p.tracking?.provider==="cursor")?.tracking.marker==="cursor-acct" &&
    saved.find(p=>p.tracking?.provider==="claude")?.tracking.marker==="claude-acct","mixed login import");
  check([...document.querySelectorAll(".db-plans__state")].map(el=>el.innerText).join().includes("仅同步套餐"),"tier-only badge");
  button("停止同步").click(); await pause();
  button("关联当前 Cursor · Pro").click(); await pause();
  check(saved.find(p=>p.label==="Cursor Pro")?.tracking?.marker==="cursor-acct","relink without a request log");
  for (let i=0; i<2; i++) {
    button("删除").click(); await pause();
    button("确认删除").click(); await pause();
  }
  multi = false;
  desktop = "Free";
  button("立即同步").click(); await pause(); await pause();
  check(find(".db-plans").innerText.includes("跟随客户端") && find(".db-plans").innerText.includes("无需续费") &&
    !find(".db-plans").innerText.includes("连接 Cursor") && !find(".db-detected").innerText.includes("Cursor"),"no second login or paid entry for Free");
  desktop = "Premium";
  button("立即同步").click(); await pause(); await pause();
  check(field("Cursor Premium 金额").value==="30.00" && !field("Cursor Premium 日期").value && !saved.length,"desktop upgrade preview without invented renewal");
  desktop = "";
  button("立即同步").click(); await pause();
  button("添加订阅").click();
  await pause();
  const inputs = find(".db-plans form").querySelectorAll("input");
  await setInput(inputs[0], "Test plan");
  await setInput(inputs[1], "70.00");
  await setInput(inputs[2], "2028-02-29");
  await choose("币种", "USD");
  await choose("周期", "年付");
  check(menu("币种").innerText.includes("USD") && menu("周期").innerText.includes("年付"), "billing options");
  await choose("币种", "CNY");
  await choose("周期", "月付");
  await choose("本机用量来源", "Codex");
  find(".db-plans button[type=submit]").click();
  await pause();
  check(saved[0]?.cents === 7000 && !saved[0].remind && saved[0].source === "codex", "opt-in and exact cents");
  button("对照已结束月份").click();
  await pause();
  check(find(".db-plans").innerText.includes("2.00×"), "plan comparison");
  for (const n of [3,6,12]) {
    await choose("趋势范围", "近 " + n + " 个完整月");
    check(!find(".db-plan-compare__row"), "clear stale months");
    button("对照已结束月份").click(); await pause();
    check(document.querySelectorAll(".db-plan-compare__track").length === n, "trend range " + n);
  }
  button("编辑").click();
  await pause();
  find(".db-plans form input[type=checkbox]").click();
  await pause();
  await choose("提前提醒","提前 7 天");
  find(".db-plans button[type=submit]").click();
  await pause();
  check(saved[0].remind && saved[0].remind_days===7, "renewal opt-in and lead time");
  for (const label of ["已续费","暂停","标记取消","恢复"]) {
    button(label).click(); await pause();
    if (label==="已续费") check(find(".db-plans").innerText.includes("2028-03-29"),"renewal preview");
    button("确认记录").click(); await pause();
    check(!!button("对照已结束月份")===["已续费","恢复"].includes(label), "active plans only " + label);
  }
  check(find(".db-plans__history summary").innerText.includes("4"),"local plan history");
  button("删除").click();
  await pause();
  check(saved.length === 1,"remove requires confirmation");
  button("确认删除").click();
  await pause();
  check(saved.length === 0 && !find(".db-plans__row"), "remove confirmed");
  const now=new Date(2028,0,1).getTime();
  root.render(<I18nProvider><SubscriptionBook now={now} sources={["opencodego"]}
    series={[{source:"opencodego",id:"opencodego:one",opencodeOrigin:"official",windows:[
      {key:"monthly",samples:[{ts:now,resetAt:now+86400000}]}]}]} /></I18nProvider>);
  await pause(); await pause();
  if (!find(".db-plans").open) { find(".db-plans summary").click(); await pause(); }
  check(!field("OpenCode Go 金额").value && !field("OpenCode Go 日期").value,"no inferred payment or renewal");
  await choose("OpenCode Go 套餐档位","Go Plus $40");
  check(field("OpenCode Go 金额").value==="40.00","Go Plus monthly list price");
  await choose("OpenCode Go 周期","年付");
  check(field("OpenCode Go 金额").value==="432.00" && menu("OpenCode Go 套餐档位").innerText.includes("Go Plus"),"retain annual Go Plus tier");
  await choose("OpenCode Go 套餐档位","Go $108");
  check(field("OpenCode Go 金额").value==="108.00" && !field("OpenCode Go 日期").value && !saved.length,"Go annual price with no reset used as renewal");
  await choose("OpenCode Go 套餐档位","Go Teams · 待填金额");
  check(!field("OpenCode Go 金额").value,"no invented Teams annual quote");
  await choose("OpenCode Go 周期","月付");
  check(field("OpenCode Go 金额").value==="20.00","Teams per seat monthly quote");
  await choose("OpenCode Go 币种","CNY");
  check(!field("OpenCode Go 金额").value && menu("OpenCode Go 套餐档位").innerText.includes("Go Teams"),"do not convert dollar quote to yuan");
  await choose("OpenCode Go 套餐档位","Go Plus");
  await choose("OpenCode Go 币种","USD");
  check(field("OpenCode Go 金额").value==="40.00","restore USD tier quote");
  const bill = new DataTransfer();
  bill.setData("text/plain","Amount paid USD 390.00\nBilled annually\nRenews on 2029-05-20");
  field("OpenCode Go 金额").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:bill}));
  await pause();
  check(field("OpenCode Go 金额").value==="390.00" && menu("OpenCode Go 套餐档位").innerText.includes("Go Plus"),"discount receipt keeps selected tier");

  // Exercise the same two official accounts with and without fresh monthly data.
  const goSamples = [1,2].map(i=>({ts:now,resetAt:now+i*86400000,plan:"Go"}));
  const goNow = Math.max(...goSamples.map(s=>s.ts));
  const goRows = goSamples.map((s,i)=>({source:"opencodego",id:"opencodego:"+i,
    opencodeOrigin:"official",displayName:i?"Beta":"Alpha",windows:[{key:"monthly",samples:[s]}]}));
  const displayGo = async (at,order=[0,1],aliases={},markers={})=>{
    const series=order.map(i=>aliases[i] ? {...goRows[i],displayName:aliases[i]} : goRows[i]);
    goHints = goSamples.flatMap((s,i)=>order.includes(i) ? [{source:"opencodego",row:order.indexOf(i),
      marker:markers[i] ?? "account-"+i,plan:s.plan,until:null}] : []).reverse();
    root.render(<I18nProvider><SubscriptionBook now={at} sources={["opencodego"]} series={series} /></I18nProvider>);
    await pause(); await pause();
  };
  await displayGo(goNow+16*60000);
  const a="OpenCode Go · Alpha ", b="OpenCode Go · Beta ";
  const pasteBill=async()=>{
    button("导入账单").click(); await pause();
    const receipt=new DataTransfer();
    receipt.setData("text/plain","OpenCode Go Plus\nList price $432\nDiscount -$42\nAmount paid $390.00\nBilled annually\nNext renewal: Mar 31, 2029");
    find(".db-receipt textarea").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:receipt}));
    await pause();
    check(find(".db-receipt").innerText.includes("$390.00") && find(".db-receipt").innerText.includes("$42") &&
      menu("账单归属").innerText.includes("请选择"),"payment preview requires a choice between two accounts");
  };
  await pasteBill();
  check(!drafts.size && !saved.length,"preview writes nothing");
  button("重新识别").click(); await pause();
  const namedReceipt=new DataTransfer();
  namedReceipt.setData("text/plain","OpenCode Go\nAccount: Beta\nAmount paid $10.00");
  find(".db-receipt textarea").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:namedReceipt}));
  await pause();
  check(menu("账单归属").innerText.includes("Beta") && !drafts.size,"explicit unique account alias only preselects");
  button("收起账单识别").click(); await pause();
  await pasteBill();
  await choose("账单归属","草稿 · #1 · OpenCode Go · Alpha");
  button("填入草稿").click();await pause();
  check(field(a+"金额").value==="390.00" && field(a+"日期").value==="2029-03-31" &&
    menu(a+"套餐档位").innerText.includes("Go Plus") && !field(b+"金额").value && !saved.length,"fill chosen account only");
  field(a+"清除草稿").click(); await pause();
  const reopen = async ()=>{
    root.render(null); await pause();
    await displayGo(goNow,[1,0]);
    find(".db-plans summary").click(); await pause(); await pause();
  };
  for (const name of [a,b]) {
    check(menu(name+"币种").innerText.includes("USD") && !!menu(name+"套餐档位"),"identified Go keeps USD and tier controls");
    check(!field(name+"金额").value && !field(name+"日期").value,"old samples never supply price or renewal");
  }
  await choose(a+"套餐档位","Go Plus $40");
  await choose(b+"套餐档位","Go $10");
  await choose(a+"周期","年付");
  const paid = new DataTransfer();
  paid.setData("text/plain","Invoice private-note\nAmount paid USD 382.50\nRenews on 2029-04-30\nBilled annually");
  field(a+"金额").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:paid}));
  await pause();
  await setInput(field(b+"金额"),"8.");
  check(drafts.size===2 && drafts.get("slot-account-0").amount==="382.50" &&
    !/private-note|Alpha|Beta|checked|marker|pasteError/.test(JSON.stringify([...drafts.values()])),
    "only structured draft fields cross IPC");
  button("全选完整项").click(); await pause();
  await reopen();
  check(field(a+"金额").value==="382.50" && field(a+"日期").value==="2029-04-30" &&
    menu(a+"周期").innerText.includes("年付") && menu(a+"套餐档位").innerText.includes("Go Plus") &&
    field(b+"金额").value==="8." && button("确认添加 (0)") && !saved.length &&
    find(".db-detected").innerText.includes("已恢复草稿"),"remount restores payments without confirmation");
  field(a+"清除草稿").click(); await pause();
  check(!field(a+"金额").value && !field(a+"日期").value && drafts.size===1,"clear just one draft");
  await reopen();
  check(!field(a+"金额").value && field(b+"金额").value==="8.","cleared draft stays cleared after remount");
  rejectDraft=true;
  await setInput(field(b+"金额"),"6.00");
  check(field(b+"金额").value==="6.00" && drafts.get("slot-account-1").amount==="8." &&
    find(".db-detected").innerText.includes("草稿未保存"),"failed save retains input with warning");
  rejectDraft=false;
  button("重试保存").click(); await pause();
  check(drafts.get("slot-account-1").amount==="6.00" && !button("重试保存"),"retry saves the failed change");
  field(b+"清除草稿").click(); await pause();
  await choose(a+"套餐档位","Go Plus $40");
  await choose(b+"套餐档位","Go $10");
  await choose(a+"周期","年付");
  await displayGo(goNow,[1,0]);
  if (!find(".db-subdiag").open) {find(".db-subdiag summary").click(); await pause(); await pause();}
  const diagnosticNames=[...document.querySelectorAll(".db-subdiag__row b")].map(el=>el.innerText);
  check(diagnosticNames.join(",")==="OpenCode #2,OpenCode #1","official account numbers survive reversed readings");
  const badges = selector=>[...document.querySelectorAll(selector+" .db-go-account")].map(el=>el.innerText).join(",");
  check(badges(".db-detected__row")==="#2,#1","draft numbers match diagnostics");
  check(!find(".db-subdiag").innerText.match(/Alpha|Beta|account-|opencodego:/),"diagnostics hide account labels and IDs");
  check(field(a+"金额").value==="432.00" && field(b+"金额").value==="10.00","separate tier and cycle per account after refresh");
  check(!field(a+"日期").value && !field(b+"日期").value,"neither reset is a renewal");
  await setInput(field(b+"金额"),"8.75");
  await choose(b+"周期","年付");
  check(field(b+"金额").value==="8.75","manual amount survives cycle switch");
  await choose(b+"周期","月付");
  await setInput(field(a+"日期"),"2029-05-20");
  await setInput(field(b+"日期"),"2029-06-15");
  button("全选完整项").click(); await pause();
  await displayGo(goNow);
  check(button("确认添加 (2)"),"reordering alone preserves both confirmations");
  await displayGo(goNow,[0,1],{0:"Renamed"});
  const renamed="OpenCode Go · Renamed ";
  check(field(renamed+"金额").value==="432.00" && field(renamed+"日期").value==="2029-05-20" &&
    menu(renamed+"套餐档位").innerText.includes("Go Plus") && menu(renamed+"周期").innerText.includes("年付"),
    "same account keeps its draft when renamed");
  check(button("确认添加 (1)") && field(b+"金额").value==="8.75","reconfirm renamed account only");
  await displayGo(goNow,[1]);
  check(field("OpenCode Go 金额").value==="8.75" && field("OpenCode Go 日期").value==="2029-06-15" &&
    button("确认添加 (0)"),"single visible account keeps its payment but requires confirmation");
  button("全选完整项").click(); await pause();
  await displayGo(goNow,[1,0],{},{1:"replacement"});
  check(!field(b+"金额").value && !field(b+"日期").value && button("确认添加 (0)"),"different login never inherits a draft");
  await displayGo(goNow,[1,0]);
  check(field(a+"金额").value==="432.00" && field(b+"金额").value==="8.75" && button("确认添加 (0)"),
    "both drafts survive partial refresh and select-all without restoring stale confirmations");
  button("全选完整项").click(); await pause();
  await displayGo(goNow,[]);
  check(!find(".db-detected") && !saved.length,"empty refresh never writes the book");
  await displayGo(goNow,[1,0]);
  check(button("确认添加 (0)") && field(a+"日期").value==="2029-05-20" && field(b+"日期").value==="2029-06-15",
    "returning accounts recover draft dates without reviving prior confirmations");
  button("全选完整项").click(); await pause();
  rejectImport=true;
  button("确认添加 (2)").click(); await pause(); await pause();
  check(drafts.size===2 && !saved.length && button("确认添加 (2)"),"failed import keeps both drafts");
  rejectImport=false;
  field(b+"金额").closest(".db-detected__row").querySelector('input[type="checkbox"]').click();
  await pause();
  button("确认添加 (1)").click(); await pause(); await pause();
  check(saved.length===1 && drafts.size===1 && drafts.get("slot-account-1").amount==="8.75",
    "only the imported account loses its draft");
  await reopen();
  check(field(b+"日期").value==="2029-06-15" && button("确认添加 (0)"),"unimported account survives another restart");
  button("全选完整项").click(); await pause();
  button("确认添加 (1)").click(); await pause(); await pause();
  check(!drafts.size,"successful import removes confirmed drafts");
  const first=saved.find(p=>p.tracking?.marker==="account-0"), second=saved.find(p=>p.tracking?.marker==="account-1");
  check(first?.label==="OpenCode Go Plus · Alpha" && first.annual && first.cents===43200 &&
    first.tracking.tier==="Go" && first.renewal==="2029-05-20","persist Plus name separately from official product");
  check(second?.label==="OpenCode Go · Beta" && !second.annual && second.cents===875 &&
    second.renewal==="2029-06-15" && !find(".db-detected__row"),"second account retains manual payment without duplicate suggestions");
  check(saved.every(p=>p.currency==="usd" && !p.remind),"USD drafts and reminders remain opt-in");
  check(badges(".db-plans__row")==="#1,#2","number follows the linked account after renewal sorting");
  button("停止同步").click(); await pause();
  check(button("关联当前 #1 · Alpha · Go"),"single account relink includes its current number");
  button("停止同步").click(); await pause();
  await choose("OpenCode Go Plus · Alpha 关联账号","#1 · Alpha · Go",{removed:true});
  check(saved.find(p=>p.label.endsWith("Alpha")).tracking?.marker==="account-0","relink uses the selected account, not list position");
  button("关联当前 #2 · Beta · Go").click(); await pause();
  check(saved.find(p=>p.label.endsWith("Beta")).tracking?.marker==="account-1","second account independently relinked");
  await pasteBill();
  await choose("账单归属","更新 · OpenCode Go Plus · Alpha");
  button("填入编辑表单").click(); await pause();
  check(find(".db-plan-fields input[inputmode=decimal]").value==="390.00" &&
    find(".db-plan-fields input[type=date]").value==="2029-03-31" && saved[0].cents===43200,"existing record awaits confirmation");
  find(".db-plan-actions .db-linkbtn").click(); await pause();
  let navigated=false;
  root.render(<I18nProvider><SubscriptionBook key="summary" onManage={()=>{navigated=true;}} now={goNow} sources={["opencodego"]}/></I18nProvider>);
  await pause(); await pause();
  button("订阅管理 →").click();
  check(navigated && !find(".db-plans"),"cockpit summary opens manager");
  root.render(<I18nProvider><SubscriptionBook key="full" standalone now={goNow} series={[...goRows].reverse()} sources={["opencodego"]}/></I18nProvider>);
  await pause(); await pause();
  check(find(".db-plans").open && find(".db-subscription-stats").innerText.includes("$44.75") &&
    find(".db-subscription-stats").innerText.includes("$537.00") && badges(".db-plans__row")==="#1,#2","manager totals and linked identities");
  const actual=saved;
  button("对照本月全部平台").click(); await pause(); await pause();
  check(document.querySelectorAll(".db-plan-platforms .db-plan-compare__row").length===1 &&
    find(".db-plan-platforms").innerText.includes("Tokens"),"count OpenCode usage only once for the two accounts");
  find(".db-calendar summary").click(); await pause();
  check(find(".db-calendar-grid").children.length>=35,"monthly calendar days");
  button("下月").click();await pause();
  check(find(".db-calendar summary").innerText.includes("-"+String((new Date(goNow).getMonth()+1)%12+1).padStart(2,"0")),"calendar month navigation");
  saved=[{...saved[0],review_price:true,history:[{...saved[0],action:"sync",label:"Old tier",date:"2028-01-01",renewal:"2029-04-20"}]},saved[1]];
  let retries=0;
  root.render(<I18nProvider><SubscriptionBook key="full" standalone now={goNow} series={[...goRows].reverse()}
    sources={["opencodego"]} failures={["OpenCode"]} refreshLive={()=>retries++}/></I18nProvider>);
  await pause();
  button("重试同步").click(); await pause();
  check(retries===1 && find(".db-plans__history").textContent.includes("Old tier → OpenCode Go Plus") &&
    find(".db-plans__history").textContent.includes("2029-04-20 → 2029-05-20") &&
    find(".db-plans__state").innerText.includes("同步失败") && !find('.db-plans__state[data-live="true"]'),"sync history, retry and failed status override cached data");
  saved=actual;
  root.render(<FeedProbe paused={false}/>);await pause();
  check(calls===1 && feedState.feed?.sessions.length===3,"feed opened");
  feedState.reload();feedState.reload();await pause();
  check(calls===2 && feedState.error && feedState.feed?.sessions.length===3,"coalesced failure retains prior feed");
  root.render(<FeedProbe paused/>);await pause();feedState.reload();await pause();
  check(calls===2,"archive pauses live requests");
  root.render(<FeedProbe paused={false}/>);await pause();
  check(calls===3 && !feedState.error && !!feedState.feed,"refresh recovers after archive");
  const renderCheck = paused => root.render(<I18nProvider><SyncDiagnostics
    localId="here" paused={paused} devices={[{device_id:"here",record_count:2},{device_id:"other",device_name:"Studio"}]}/>
  </I18nProvider>);
  renderCheck(true); await pause();
  check(!probes && !snapshots,"paused diagnostics do not run");
  renderCheck(false); await pause();
  const cardText=()=>find(".db-diagnostic").textContent;
  check(cardText().includes("未上报版本") && cardText().includes("已连接") &&
    cardText().includes("未确认") && !cardText().includes("不支持"),"legacy server keeps live evidence");
  check(["Studio","客户端兼容","已收到计数","客户端版本未上报","未纳入范围"].every(x=>cardText().includes(x)),"device scope and protocol");
  check(cardText().includes("已有本机同步记录"),"legacy sync evidence");
  previewCounts={waiting:0,errors:0,done:0,interrupted:0};
  button("本机共享预览").click();await pause();
  check(previewText().includes("等待 0") && detailReads===1 && probes===1,"preview from diagnostics stays local");
  button("收起预览").click();await pause();
  diagnostic={status:"ok",knownRevision:1,capabilities:features};
  liveMode="http"; showPeers=false;
  button("重新检测").click(); await pause();
  check(probes===2 && cardText().includes("协议兼容") && cardText().includes("R1") &&
    cardText().includes("v15") && cardText().includes("本机未开启"),"retry and separate local consent");
  check(cardText().includes("回退到 HTTP") && cardText().includes("暂无其他实时在线设备"),"proxy fallback and no peers");
  for(const delta of [{websocket:false},{liveProtocol:2},{taskRows:null},{taskCounts:false,taskRows:false},{syncProtocol:14}]){
    check(compatibility({...diagnostic,capabilities:{...features,...delta}},false)[0]==="warn","partial upgrade");
  }
  diagnostic={status:"identity",knownRevision:1,capabilities:null};
  button("重新检测").click(); await pause();
  check(cardText().includes("设备身份不一致") && !cardText().includes("协议兼容"),"reject mismatched report");
  report({ ok:true, opened, plans:saved.length, surface:"task-dashboard" });
}
run().catch(e => report({ ok:false, error:String(e), page:find("#root")?.innerText.slice(0,600) }));
