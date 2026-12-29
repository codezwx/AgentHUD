import type { Currency } from "../../types";
import { LOG_SOURCES } from "../logs/model";
import { sourceLabelOf, type CockpitSeries } from "./model";
import type { Plan } from "./SubscriptionBook";
import type { Draft } from "./subscriptionDrafts";

export type Reading = Pick<CockpitSeries, "source" | "plan"> &
  Partial<Pick<CockpitSeries, "id" | "windows" | "accountName" | "displayName" | "opencodeOrigin" | "platformBalance">>;
export type LocalHint = {
  source:Reading["source"]; plan:string; until:number | null; previous_until?:number; cached_status?:string;
  observed?:number; marker?:string; row?:number; id?:string;
  draft_id?:string; draft?:Draft; draft_error?:boolean;
};

export function matchesSource(p:Plan, provider:Reading["source"]) {
  const source = provider==="minimax" ? "minimaxcode" : provider==="opencodego" ? "opencode" : provider;
  return p.source ? p.source===source : p.label.toLowerCase().startsWith(sourceLabelOf(provider).toLowerCase()+" ");
}

// A source alone is not a match. Keep ambiguous accounts and custom names manual.
export function suggestedLinks(plans:Plan[], hints:LocalHint[]) {
  const norm = (s:string)=>s.trim().replace(/\s+/g," ").toLowerCase();
  return hints.flatMap(h=>{
    if (!trackingOf(h) || hints.filter(other=>other.source===h.source).length!==1 ||
      plans.some(p=>p.tracking?.marker===h.marker)) return [];
    const brand = sourceLabelOf(h.source);
    const target = norm(h.plan).startsWith(norm(brand)+" ") ? norm(h.plan) : norm(brand+" "+h.plan);
    const exact = plans.filter(p=>!p.tracking && (!p.status || p.status==="active") &&
      matchesSource(p,h.source) && norm(p.label)===target);
    return exact.length===1 ? [{plan:exact[0],hint:h}] : [];
  });
}

export function freeCursor(h:LocalHint) {
  return h.source==="cursor" && /^(free|hobby)$/i.test(h.plan);
}

export function trackingOf(h?:LocalHint) {
  return h?.marker && !freeCursor(h) ? {marker:h.marker,tier:h.plan,provider:h.source} : undefined;
}
export type Detected = Pick<Plan, "label" | "source" | "tracking"> & {
  provider:Reading['source']; draftId?:string; draft?:Draft; draftError?:boolean;
  key:string; account?:string; accountNumber?:number; origin:"login" | "quota"; renewal:string;
  dateKind:"billing" | "cycle" | "expiry" | null;
  monthly:number[]; yearly?:number; previousExpiry?:string; monthlyReset?:string; goOptions?:typeof goOptions;
};

// https://opencode.ai/docs/console/go — the usage endpoint does not identify
// the purchased tier or term. Never preselect one from a quota reset.
export const goOptions = [
  {name:"Go",month:10,year:108},
  {name:"Go Plus",month:40,year:432},
  {name:"Go Teams",month:20,year:null},
] as const;
export type GoTier = typeof goOptions[number]["name"];

export function goLabel(tier:GoTier, account?:string) {
  return "OpenCode " + tier + (account ? " · " + account : "");
}

// Number the full set before filtering out linked plans. The ordinal is only
// for display. Never use it to bind a subscription or expose the login ID.
export function goAccounts(series:Reading[]) {
  const names = new Map<string,string>();
  for (const r of series) {
    if (r.source!=="opencodego" || r.opencodeOrigin!=="official" || !r.id) continue;
    const name = r.displayName?.trim() || r.accountName?.trim() || "OpenCode";
    names.set(r.id,Array.from(name).slice(-17).join("").trim());
  }
  const result = new Map<string,{number:number; account:string}>();
  if (names.size<2) return result;
  const used = new Set<string>();
  for (const [id,name] of [...names].sort(([a],[b])=>a.localeCompare(b))) {
    // Two long aliases can have identical endings, including literal "(2)".
    let account=name;
    for (let i=2; used.has(account.toLowerCase()); i++) account=name+" ("+i+")";
    used.add(account.toLowerCase());
    result.set(id,{number:result.size+1,account});
  }
  return result;
}

// The linked provider confirms Go, not the purchased tier. Only use a
// current monthly sample for the reset date, never to gate the tier menu.
export function hasGoTiers(source:Reading["source"], plan:string) {
  return source==="opencodego" && /^(opencode )?go$/i.test(plan.trim());
}

// USD list prices only. A quoted amount must be confirmed before writing to the book.
// https://help.openai.com/en/articles/6950777 and https://help.openai.com/en/articles/9793128
// https://claude.com/pricing and https://prod.cursor.com/help/account-and-billing/pricing
export function listPrice(source:Reading["source"], raw:string): Pick<Detected,"monthly"|"yearly"> {
  const name = raw.toLowerCase().replace(/^(?:codex|chatgpt|claude|cursor)\s+/,"").replace(/[\s_-]+/g,"");
  if (source === "codex") {
    if (name === "plus") return { monthly:[20] };
    // Lowercase "pro" is a specific Codex API tier. A display label "Pro" alone is ambiguous.
    if (name === "prolite" || name === "prostandard") return { monthly:[100] };
    if (raw.trim() === "pro" || ["pro(more)","promore","proextra"].includes(name)) return { monthly:[200] };
    if (name === "promax" || name === "pro(max)") return { monthly:[500] };
    if (name === "pro") return { monthly:[100,200,500] };
    const tier = /^pro(100|200|500)$/.exec(name);
    if (tier) return { monthly:[Number(tier[1])] };
  }
  if (source === "claude") {
    if (name === "pro") return { monthly:[20], yearly:200 };
    if (/^max(5x?)?$/.test(name)) return { monthly:[100] };
    if (/^(ultra|max20x?)$/.test(name)) return { monthly:[200] };
  }
  if (source === "cursor") {
    if (name === "plus") return { monthly:[8] };
    if (name === "premium") return { monthly:[30] };
    if (name === "super") return { monthly:[100] };
    if (name === "pro") return { monthly:[20] };
    if (name === "pro+" || name === "proplus") return { monthly:[60] };
    if (name === "ultra") return { monthly:[200] };
  }
  return { monthly:[] };
}

export function localDate(ms:number) {
  const d = new Date(ms);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}

function readDate(r:Reading, hint:LocalHint | undefined, now:number): Pick<Detected,"renewal"|"dateKind"> {
  const missing = { renewal:"", dateKind:null };
  if (hint?.until && hint.until > now && hint.until < 7289654400000)
    return {renewal:localDate(hint.until), dateKind:r.source==="kilo" ? "billing" :
      r.source==="cursor" || r.source==="grok" ? "cycle" : "expiry"};
  // Do not borrow another plan's previous billing cycle during a live tier change.
  if (hint?.marker) return missing;
  // Only these windows are backed by the provider's billing fields. Weekly,
  // rolling, token expiry and service balance resets must never supply a date.
  const keys = r.source === "cursor" ? ["cursor_total","cursor_auto","cursor_api"]
    : r.source === "kilo" ? ["kilo_pass"] : [];
  if (!keys.length) return missing;
  const last = (r.windows ?? []).map(w => ({key:w.key, sample:w.samples[w.samples.length-1]}));
  const latest = Math.max(0,...last.map(v=>v.sample?.ts ?? 0));
  const dates = new Set(last.flatMap(({key,sample}) =>
    keys.includes(key) && sample?.ts === latest && sample.resetAt && sample.resetAt > now &&
    sample.resetAt < 7289654400000 ? [localDate(sample.resetAt)] : []));
  if (dates.size !== 1) return missing;
  return {renewal:[...dates][0], dateKind:r.source === "kilo" ? "billing" : "cycle"};
}

export function latestSample(r:Reading) {
  return Math.max(0,...(r.windows ?? []).map(w=>w.samples[w.samples.length-1]?.ts ?? 0));
}

export function freshReading(r:Reading,now:number) {
  const ts=latestSample(r);
  return ts>0 && ts>=now-15*60_000 && ts<=now+60_000;
}

function goWindow(r:Reading, now:number) {
  if (r.source !== "opencodego" || r.opencodeOrigin !== "official" || !r.id) return;
  const samples = r.windows?.find(w=>w.key==="monthly")?.samples;
  const monthly = samples?.[samples.length-1];
  if (monthly && monthly.ts >= now-15*60_000 && monthly.ts <= now+60_000) return monthly;
}

export function detectPlans(readings:Reading[], plans:Plan[], hints:LocalHint[], now:number) {
  const rows = [...readings];
  const accounts = goAccounts(readings);
  for (const h of hints) if (!h.id && !rows.some(r=>r.source === h.source)) rows.push(h);
  const known = new Set(plans.map(p=>p.label.trim().toLowerCase()));
  const result:Detected[] = [];
  for (const r of rows) {
    const h = hints.find(h=>h.source === r.source && (!h.id || h.id===r.id));
    if (h?.cached_status && !h.marker) continue;
    if (r.source==="zai" && (!h?.marker || !r.id || h.id!==r.id)) continue;
    if (!h && r.windows && !freshReading(r,now)) continue;
    if (plans.some(p=>p.tracking && (h?.marker ? p.tracking.marker === h.marker : p.tracking.provider === r.source))) continue;
    const go = goWindow(r,now);
    if (r.source==="opencodego" && (r.opencodeOrigin==="local" || (!go && !h?.marker))) continue;
    const name = (h?.plan ?? r.plan ?? (go ? "Go" : null))?.trim().replace(/\s+/g," ");
    if (!name || /^(unknown|n\/a|none|未知|—|-|free|free tier|免费版?|hobby)$/i.test(name)) continue;
    const brand = sourceLabelOf(r.source);
    const plan = name.replace(/^(plus|pro|max|ultra)\b/i, tier=>tier[0].toUpperCase()+tier.slice(1).toLowerCase());
    const raw = plan.toLowerCase().startsWith(brand.toLowerCase()) ? plan : brand + " " + plan;
    const chooseGo = hasGoTiers(r.source,name);
    const goAccount = r.source==="opencodego" && r.id ? accounts.get(r.id) : undefined;
    const account = chooseGo ? goAccount?.account
      : r.accountName && rows.some(other=>other !== r && other.source === r.source)
        ? (r.displayName ?? r.accountName).slice(-17) : undefined;
    const suffix = account ? " · " + account : "";
    const label = chooseGo ? goLabel("Go",account) : Array.from(raw).slice(0,48-suffix.length).join("") + suffix;
    if (known.has(label.toLowerCase())) continue;
    if (chooseGo && goOptions.some(t=>known.has(goLabel(t.name,account).toLowerCase()))) continue;
    known.add(label.toLowerCase());
    const source = LOG_SOURCES.find(id=>id === r.source || (r.source === "minimax" && id === "minimaxcode") ||
      (r.source === "opencodego" && id === "opencode")) ?? "";
    const date = readDate(r,h,now);
    // An official Go series ID identifies the login period. Its display name
    // can change or disappear when only one of several accounts is visible.
    const draftLabel = chooseGo && r.id && r.opencodeOrigin==="official" ? goLabel("Go") : label;
    result.push({
      key: JSON.stringify([r.id ?? r.source,draftLabel,date.renewal,h?.marker]), label, source, account,
      accountNumber:goAccount?.number,
      provider:r.source,draftId:h?.draft_id, draft:h?.draft, draftError:h?.draft_error,
      tracking:trackingOf(h),
      goOptions:chooseGo ? goOptions : undefined,
      monthlyReset:go?.resetAt && go.resetAt>now && go.resetAt<7289654400000 ? localDate(go.resetAt) : undefined,
      previousExpiry:!date.renewal && h?.previous_until && h.previous_until>now ? localDate(h.previous_until) : undefined,
      origin:h ? "login" : "quota", ...date, ...listPrice(r.source,name),
    });
  }
  return result;
}

export function validDay(day:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "2000-01-01" || day > "2200-12-31") return false;
  const d = new Date(day + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === day;
}

export function parseCents(text: string) {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text.trim())) return null;
  const [whole, fraction = ""] = text.trim().split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

// Keep payment, discount and renewal independent. Never use invoice dates,
// payment deadlines, inferred exchange rates or quota resets as renewals.
export function receiptFields(text:string) {
  const fields:{amount?:string; currency?:Currency; renewal?:string; annual?:boolean} = {};
  if (text.length > 16000) return fields;
  text = normalizeBill(text);
  const paid = receiptMoney(text,"实付(?:金额)?|实际支付|已支付|实收金额|amount paid|total paid|payment received|you paid");
  if (paid) Object.assign(fields,paid);
  const dates = [...text.matchAll(/(?:下次续费(?:日期|时间)?|续费日期|到期时间|到期日|下次扣款(?:日期)?|next billing date|next renewal(?: date)?|next payment(?: date)?|renews on|expires on)\s*[:：]?\s*(?:(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})(?!\d)|([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b)/gi)];
  if (dates.length===1) {
    const [,y,m,d,month,day,year] = dates[0];
    const names = "january february march april may june july august september october november december".split(" ");
    const index = month && names.findIndex(n=>n===month.toLowerCase() || n.slice(0,3)===month.toLowerCase())+1;
    const value = [y??year,(m??String(index)).padStart(2,"0"),(d??day).padStart(2,"0")].join("-");
    if (validDay(value)) fields.renewal = value;
  }
  const annual = /年付|按年支付|包年|\b(?:annual(?:ly)?|yearly)\b|\/year\b/i.test(text);
  const monthly = /月付|按月支付|包月|\bmonthly\b|\/month\b/i.test(text);
  if (annual !== monthly) fields.annual = annual;
  return fields;
}

export function normalizeBill(text:string) {
  return text.normalize("NFKC").replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu,"")
    .replace(/\bUS\$/gi,"USD").replace(/\b(USD|RMB|CNY)\s*[$¥]/gi,"$1 ");
}

export function receiptMoney(text:string,labels:string) {
  const pattern=new RegExp("(?:^|[^a-z])(?:"+labels+")\\s*[:：]?\\s*(?:(USD|CNY|RMB|\\$|¥)\\s*([\\d,.]+)|([\\d,.]+)\\s*(USD|CNY|RMB|元))","gi");
  const hits=[...text.matchAll(pattern)];
  if (hits.length!==1) return;
  const [,before,left,right,after]=hits[0];
  const raw=left??right;
  if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(raw)) return;
  const currency:Currency=/^(usd|\$)$/i.test(before??after) ? "usd":"cny";
  return {amount:raw.replace(/,/g,""),currency};
}
