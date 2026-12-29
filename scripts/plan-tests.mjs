import assert from "node:assert/strict";
import { withDesktopModule } from "./desktop-ssr-loader.mjs";
await withDesktopModule("/src/dashboard/quota/PlanComparison.tsx",({unitCosts})=>{
  assert.deepEqual(unitCosts(29,{tokens:2000000,active_days:2},"2028-02"),{day:1,active:14.5,million:14.5});
  assert.deepEqual(unitCosts(30,{tokens:0,active_days:0},"2028-04"),{day:1,active:null,million:null});
});
await withDesktopModule("/src/dashboard/quota/RenewalCalendar.tsx",({calendarEntries})=>{
  const p={label:"Go",renewal:"2028-02-29",currency:"usd",cents:4000};
  const entries=calendarEntries([p,{...p,expiry_only:true},{...p,review_date:true},{...p,status:"paused"},
    {...p,status:"cancelled",history:[{...p,action:"renew",date:"2028-01-31"}]}]);
  assert.deepEqual(entries.map(e=>[e.kind,e.amount]),[["paid",4000],["next",4000],["expiry",null]]);
});

await withDesktopModule("/src/dashboard/quota/receipt.ts",({readBill})=>{
  const go=readBill("OpenCode Go Plus\nList price: $432\nDiscount: -$42\nAmount paid: USD 390.00\nBilled annually\nInvoice date 2028-02-01\nNext billing date: February 28, 2029");
  assert.deepEqual(go.fields,{amount:"390.00",currency:"usd",annual:true,renewal:"2029-02-28"});
  assert.deepEqual([go.provider,go.goTier,go.original.amount,go.discount.amount],["opencodego","Go Plus","432","42"]);
  const cn=readBill("OpenCode Go Teams\n实 付 金 额：1,299.99元\n下次续费日期：2029年3月2日\n月付");
  assert.deepEqual(cn.fields,{amount:"1299.99",currency:"cny",annual:false,renewal:"2029-03-02"});
  assert.equal(cn.goTier,"Go Teams");
  assert.equal(readBill("Amount due $50\nInvoice date 2028-03-02\n月额度重置 2029-01-01"),undefined);
  assert.equal(readBill("Cursor Pro\nClaude Max\nAmount paid $10"),undefined);
  assert.equal(readBill("实付 ¥1.20\n实付 ¥2.50"),undefined);
  assert.equal(readBill("实付 -¥3.50"),undefined);
  assert.equal(readBill("Claude Pro\nAmount paid USD 28.01\nRenews on 2028-02-30").fields.renewal,undefined);
});

await withDesktopModule("/src/dashboard/quota/SubscriptionBook.tsx", ({ parseCents, renewalDays, planTotals, renewalSummary, nextDate, activePlan }) => {
  assert.equal(nextDate({renewal:"2028-01-31"}),"2028-02-29");
  assert.equal(nextDate({renewal:"2028-02-29",anchor:31}),"2028-03-31");
  assert.equal(nextDate({renewal:"2028-02-29",annual:true}),"2029-02-28");
  assert.deepEqual([{}, {status:"paused"}, {status:"cancelled"}, {status:"active"}].map(activePlan), [true,false,false,true]);
  const dates = ["2025-12-31","2026-01-01","2026-01-04","2026-01-30","2026-01-31"];
  const renewals = dates.map((renewal,i)=>({renewal, currency:i===2?"usd":"cny", cents:199, annual:i===3}));
  assert.deepEqual(renewalSummary(renewals, new Date(2026,0,1).getTime()),
    {overdue:1,due:2,upcoming:[["cny",398],["usd",199]]});
  const pending = [{...renewals[1], review_price:true}];
  assert.deepEqual(planTotals(pending),[]);
  assert.deepEqual(renewalSummary([{...renewals[1],review_date:true}], new Date(2026,0,1).getTime()),
    {overdue:0,due:0,upcoming:[]});
  assert.deepEqual(renewalSummary(pending, new Date(2026,0,1).getTime()),{overdue:0,due:1,upcoming:[]});
  assert.equal(parseCents("1.01"), 101);
  assert.equal(parseCents("0.1"), 10);
  assert.equal(parseCents("19.99"), 1999);
  assert.equal(parseCents("0"), 0);
  for (const s of ["", "-1", "1e3", "0.001", "1000000000", "a"]) assert.equal(parseCents(s), null);
  assert.equal(renewalDays("2028-03-01", new Date(2028,1,28,23,59).getTime()), 2);
  assert.equal(renewalDays("2026-03-08", new Date(2026,2,9,0,1).getTime()), -1);
  assert.deepEqual(planTotals([{ currency: "cny", annual: true, cents: 12000 },
    { currency: "usd", annual: false, cents: 2000 }, { currency: "cny", annual: false, cents: 101 }]),
    [{ currency: "cny", monthly: 11.01, yearly: 132.12 }, { currency: "usd", monthly: 20, yearly: 240 }]);
});
await withDesktopModule("/src/dashboard/quota/PlanComparison.tsx", ({ closedMonths, comparePlans }) => {
  const months = closedMonths(new Date(2026,0,1).getTime());
  assert.equal(months[0], "2025-12");
  assert.equal(months.at(-1), "2025-01");
  const plan = { currency: "usd", cents: 2000, source: "codex" };
  const plans = [plan, { ...plan, annual: true, cents: 12000 }, { ...plan, source: "claude" }];
  const usage = { requests: 12, active_days: 4, missing: 0, usd: 60, cny: 430 };
  assert.deepEqual(comparePlans(plans, "codex", usage), { currency: "usd", estimated: 60, monthly: 30, ratio: 2 });
  assert.equal(comparePlans(plans, "codex", { ...usage, missing: 1 }), "partial");
  assert.equal(comparePlans(plans, "codex", { ...usage, requests: 0 }), "none");
  assert.equal(comparePlans([{ ...plan, cents: 0 }], "codex", usage).ratio, null);
  assert.equal(comparePlans([...plans, { ...plan, currency: "cny" }], "codex", usage), "mixed");
});
await withDesktopModule("/src/dashboard/quota/QuotaPace.tsx", ({ quotaPace }) => {
  const h = 3600000;
  const samples = [60,70,80].map((usedPct, i) => ({ ts: (i+1)*h/2, usedPct, resetAt: 4*h }));
  const now = 1.5*h;
  assert.deepEqual(quotaPace(samples, now), { rate: 20, minutes: 60, count: 3, runOut: 2.5*h, reset: 4*h, reachesReset: true });
  assert.equal(quotaPace(samples.map(s => ({ ...s, resetAt: 2*h })), now).runOut, null);
  assert.equal(quotaPace(samples, now + h/4), null);
  assert.equal(quotaPace(samples, now - 1), null);
  assert.equal(quotaPace(samples.slice(1), now), null);
  for (const change of [{ resetAt: 3*h }, { resetAt: null }, { usedPct: 55 }, { ts: h/2 }, { usedPct: 80 }, { usedPct: NaN }]) {
    assert.equal(quotaPace([samples[0], { ...samples[1], ...change }, samples[2]], now), null);
  }
  const slow = samples.map((s,i) => ({ ...s, resetAt: h*100, usedPct: i }));
  assert.equal(quotaPace(slow, now).reachesReset, false);
  assert.equal(quotaPace(slow, now).runOut, null);
});
await withDesktopModule("/src/dashboard/quota/planDetection.ts", ({ detectPlans, suggestedLinks, trackingOf, receiptFields, validDay }) => {
  const now = new Date(2027,1,1).getTime();
  const next = new Date(2027,2,5,12).getTime();
  const read = (source, plan, key, resetAt=next) => ({source, plan, windows:[{key,samples:[{ts:now,resetAt}]}]});
  const series = [read("codex","plus","weekly"),read("claude","Max 20x","hour5"),
    read("cursor","Pro","cursor_api"),read("kilo","Starter","kilo_pass"),
    read("synthetic","Core","subscription"),read("codex","free","weekly")];
  const rows = detectPlans(series,[],[],now);
  assert.deepEqual(rows.map(r=>r.renewal),["","","2027-03-05","2027-03-05",""]);
  assert.deepEqual(rows.map(r=>r.dateKind),[null,null,"cycle","billing",null]);
  assert.deepEqual(rows.map(r=>r.monthly),[[20],[200],[20],[],[]]);
  assert.equal(detectPlans([read("cursor","Pro","weekly")],[],[],now)[0].renewal,"");
  assert.equal(detectPlans([read("cursor","Pro","cursor_auto",now-10)],[],[],now)[0].renewal,"");
  assert.equal(detectPlans([read("codex","plus","weekly")],[{label:"Codex PLUS"}],[],now).length,0);
  const hint = [{source:"codex",plan:"Pro",until:next}];
  assert.equal(detectPlans([],[],hint,now)[0].renewal,"2027-03-05");
  assert.deepEqual(detectPlans([series[0]],[],hint,now)[0].monthly,[100,200,500]);
  for (const [plan,price] of [["prolite",100],["pro_lite",100],["pro",200],["Pro (More)",200],["promax",500],["Pro (Max)",500]]) {
    const [detected]=detectPlans([],[],[{source:"codex",plan,until:null,marker:"local"}],now);
    assert.deepEqual(detected.monthly,[price]);
    assert.equal(detected.tracking.tier,plan);
  }
  assert.deepEqual(detectPlans([],[],[{source:"codex",plan:"self_serve_business_prolite"}],now)[0].monthly,[]);
  const [old]=detectPlans([],[],[{source:"codex",plan:"prolite",marker:"local",until:null,previous_until:next}],now);
  assert.equal(old.previousExpiry,"2027-03-05");
  assert.equal(old.renewal,"");
  const current = [{...hint[0], marker:"local"}];
  const existing = {source:"codex",label:"Codex prolite",id:"one"};
  const lite = {...current[0],plan:"prolite"};
  assert.equal(suggestedLinks([existing],[lite])[0].plan.id,"one");
  for (const changed of [{status:"paused"},{label:"Custom"},{tracking:{marker:"local"}},{source:"claude"}]) {
    assert.deepEqual(suggestedLinks([{...existing,...changed}],[lite]),[]);
  }
  assert.deepEqual(suggestedLinks([existing],[lite,{...lite,marker:"other"}]),[]);
  assert.deepEqual(suggestedLinks([existing],[{...lite,marker:undefined}]),[]);
  const saved = [{label:"Personal",source:"codex",tracking:{marker:"local",tier:"Plus",provider:"codex"}}];
  assert.deepEqual(detectPlans([],[],current,now)[0].tracking,{marker:"local",tier:"Pro",provider:"codex"});
  assert.deepEqual(detectPlans([series[0]],saved,current,now),[]);
  assert.deepEqual(detectPlans([series[0]],saved,[],now),[]);
  assert.equal(detectPlans([],saved,[{...current[0],marker:"switched"}],now).length,1);
  const accounts = ["left","right"].map((name,i)=>({...series[3],id:"kilo:"+name,accountName:name,displayName:name}));
  const scoped = accounts.map(({id},i)=>({source:"kilo",id,marker:"session"+i,plan:"Starter",until:next+i*86400000}));
  const multi=detectPlans(accounts,[],[...scoped].reverse(),now);
  assert.deepEqual(multi.map(r=>[r.tracking.marker,r.renewal]),[["session0","2027-03-05"],["session1","2027-03-06"]]);
  assert.equal(detectPlans(accounts,[{label:"personal",tracking:multi[1].tracking}],scoped,now)[0].tracking.marker,"session0");
  assert.deepEqual(detectPlans([series[2]],[],[{source:"cursor",plan:"Pro",cached_status:"active",until:null}],now),[]);
  const zai = {...read("zai","Max","weekly"),id:"zai:old"};
  const logged = {...zai, id:"zai:current"};
  assert.deepEqual(detectPlans([zai,logged],[],[],now),[]);
  const loggedHint = {source:"zai",id:logged.id,marker:"current",plan:"Pro",until:null};
  assert.deepEqual(detectPlans([zai],[],[loggedHint],now),[]);
  assert.equal(detectPlans([zai,logged],[],[loggedHint],now).length,1);
  assert.deepEqual(detectPlans(series,[],[],now+16*60000),[]);
  assert.equal(detectPlans([series[0]],[],current,now+16*60000)[0].tracking.marker,"local");
  const official = accounts.map((r,i)=>({...r,...read("opencodego",null,"monthly",next+i*86400000),
    id:"opencodego:"+i,opencodeOrigin:"official"}));
  const go=detectPlans(official,[],[],now);
  assert.deepEqual(go.map(r=>r.accountNumber),[1,2]);
  const conflict=official.map((r,i)=>({...r,displayName:(i?"east":"west")+"-shared-suffix-12345678"}));
  const repeated=detectPlans([conflict[1],conflict[0],conflict[1]],[],[],now);
  assert.deepEqual(repeated.map(r=>r.accountNumber),[2,1]);
  assert.equal(new Set(repeated.map(r=>r.label)).size,2);
  assert.deepEqual(repeated.map(r=>r.label).reverse(),detectPlans(conflict,[],[],now).map(r=>r.label));
  assert.ok(repeated.every(r=>!r.label.includes("opencodego:") && r.label.length<=48));
  const localEstimate={...official[0],opencodeOrigin:"local",id:"opencodego:local"};
  assert.deepEqual(detectPlans([localEstimate,...official],[],[],now).map(r=>r.accountNumber),[1,2]);
  assert.equal(detectPlans([localEstimate,official[1]],[],[],now)[0].accountNumber,undefined);
  assert.deepEqual(go.map(r=>[r.monthlyReset,r.renewal,r.source]),[["2027-03-05","","opencode"],["2027-03-06","","opencode"]]);
  assert.deepEqual(go[0].goOptions.map(t=>[t.name,t.month,t.year]),[["Go",10,108],["Go Plus",40,432],["Go Teams",20,null]]);
  assert.ok(go.every(r=>r.label.startsWith("OpenCode Go") && !r.monthly.length));
  assert.deepEqual(detectPlans([{...official[0],opencodeOrigin:"local"}],[],[],now),[]);
  assert.deepEqual(detectPlans(official,[],[],now+3600000),[]);
  const liveGo=official.map((r,i)=>({source:"opencodego",id:r.id,marker:"owner"+i,plan:"Go",until:null}));
  const drafts=detectPlans(official,[],liveGo,now);
  const renamed=detectPlans([{...official[0],displayName:"renamed"},official[1]],[],liveGo,now);
  assert.notEqual(renamed[0].label,drafts[0].label);
  assert.equal(renamed[0].key,drafts[0].key);
  assert.equal(detectPlans([official[1]],[],liveGo,now)[0].key,drafts[1].key);
  assert.notEqual(drafts[0].key,drafts[1].key);
  assert.notEqual(detectPlans([official[1]],[],[{...liveGo[1],marker:"replacement"}],now)[0].key,drafts[1].key);
  assert.notEqual(detectPlans([official[1]],[],[],now)[0].key,drafts[1].key);
  const older=detectPlans(official,[],[...liveGo].reverse(),now+3600000);
  const afterLink=detectPlans(official,[{label:"My plan",tracking:{provider:"opencodego",marker:"owner0"}}],liveGo,now);
  assert.deepEqual(afterLink.map(r=>r.accountNumber),[2]);
  assert.equal(older.length,2);
  assert.deepEqual(older.map(r=>r.tracking.marker),["owner0","owner1"]);
  assert.ok(older.every(r=>r.goOptions?.length===3 && !r.monthlyReset && !r.renewal));
  assert.deepEqual(detectPlans([{...official[0],opencodeOrigin:"local"}],[],liveGo,now),[]);
  assert.deepEqual(detectPlans(official,[{label:"OpenCode Go Plus · left"}],[],now).map(r=>r.account),["right"]);
  const noQuota=detectPlans([],[],[{source:"opencodego",plan:"Go",marker:"current",until:null}],now);
  assert.equal(noQuota[0].goOptions[1].year,432);
  const cursor=detectPlans([series[2]],[],[{source:"cursor",marker:"u",plan:"Ultra",until:null}],now)[0];
  assert.equal(cursor.renewal,"");
  assert.equal(cursor.tracking.provider,"cursor");
  assert.equal(cursor.source,"");
  const desktop={source:"cursor",marker:"desktop",plan:"Free",cached_status:"unpaid",until:null};
  assert.equal(trackingOf(desktop),undefined);
  assert.deepEqual(detectPlans([series[2]],[],[desktop],now),[]);
  const upgrade={...desktop,plan:"Premium",cached_status:"active"};
  const candidate=detectPlans([],[],[upgrade],now)[0];
  assert.equal(candidate.tracking.marker,"desktop");
  assert.equal(candidate.renewal,"");
  assert.deepEqual(candidate.monthly,[30]);
  assert.equal(suggestedLinks([{label:"Cursor Premium",source:""}],[upgrade]).length,1);
  assert.equal(validDay("2027-02-29"),false);
  assert.deepEqual(receiptFields("Amount paid USD 17.99\nRenews on 2028-02-29\nBilled annually"),
    {amount:"17.99",currency:"usd",renewal:"2028-02-29",annual:true});
  assert.deepEqual(receiptFields("Invoice date 2028-01-02 余额 ￥15.00\n额度重置 2028-05-05"),{});
  assert.deepEqual(receiptFields("实付 ￥3.50 实付 ￥1.00 到期时间 2027-02-30"),{});
});
await withDesktopModule("/src/dashboard/quota/SubscriptionDiagnostics.tsx", ({diagnosticRows})=>{
  const now=new Date(2027,1,1).getTime(), next=now+86400000;
  const props={now,sources:["codex","cursor","zai","claude","opencodego","deepseek"],plans:[],
    series:[{source:"zai",plan:"Max",id:"zai:private"},{source:"deepseek",platformBalance:{sampledAt:now}},
      ...[1,2].map(i=>({source:"opencodego",opencodeOrigin:"official",id:"private"+i,displayName:"private",
        windows:[{key:"monthly",samples:[{ts:now,resetAt:next}]}]}))],
    hints:[{source:"codex",marker:"private",plan:"prolite",observed:now,previous_until:next},
      {source:"cursor",plan:"free",cached_status:"unpaid"}],failures:["Cursor"]};
  const rows=diagnosticRows(props,{claude:"missing",cursor:"unsupported",zai:"missing"},true);
  assert.equal(rows.length,7);
  assert.equal(rows[0].quote,"参考价 $100/月");
  assert.ok(rows[0].reason.includes("历史到期日") && rows[0].at!=="—");
  assert.ok(rows[1].reason.includes("登录格式") && rows[1].reason.includes("刷新失败"));
  const client=diagnosticRows({...props,hints:[{source:"cursor",plan:"Free",marker:"desktop",cached_status:"unpaid",observed:now}],failures:[]},{cursor:"unsupported"},true)[1];
  assert.equal(client.status,"跟随客户端");
  assert.equal(client.tier,"Free");
  assert.ok(client.ok && client.reason.includes("无需续费") && client.at!=="—" && !client.quote);
  assert.equal(rows[2].tier,"—");
  assert.equal(rows[3].status,"未检测到登录");
  assert.ok([rows[2],rows[3]].every(row=>row.reason.includes("跳过同步") && !row.ok));
  const errorRows=diagnosticRows({...props,failures:["Claude"]},{claude:"unverified"},true);
  assert.ok(errorRows[3].reason.includes("刷新失败") && !errorRows[3].reason.includes("跳过"));
  assert.ok(diagnosticRows(props,{claude:"missing"},false)[3].reason.includes("skipped"));
  assert.equal(rows[4].tier,"Go");
  assert.equal(rows[4].quote,"参考价 $10/月起");
  const staleGo=diagnosticRows({...props,now:now+3600000,hints:[
    {source:"opencodego",id:"private1",marker:"current",plan:"Go",until:null}
  ]},{},true);
  assert.equal(staleGo[4].quote,"参考价 $10/月起");
  assert.ok(!staleGo[4].reason.includes("月额度重置") && !staleGo[5].quote);
  assert.ok(rows[4].reason.includes("续费日未提供"));
  assert.ok(rows[4].reason.includes("月额度重置") && rows[4].name!==rows[5].name);
  const reversed=diagnosticRows({...props,sources:["opencodego"],series:[
    {...props.series[2],id:"privateLocal",opencodeOrigin:"local"},props.series[3],props.series[2]
  ]},{},true);
  assert.deepEqual(reversed.map(r=>r.name),["OpenCode · 本机估算","OpenCode #2","OpenCode #1"]);
  assert.ok(!JSON.stringify(reversed).includes("private"));
  assert.equal(rows[6].status,"仅余额");
  assert.ok(!JSON.stringify(rows).includes("private"));
  assert.ok(diagnosticRows({...props,failed:true},{},false).every(r=>!r.ok && r.reason.includes("Retry")));
});
console.log("Local subscriptions, month comparisons, prices, quota pace and calendar tests passed.");
