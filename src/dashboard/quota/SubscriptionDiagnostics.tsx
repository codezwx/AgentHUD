import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { sourceLabelOf } from "./model";
import { goAccounts, goOptions, hasGoTiers, freshReading, latestSample, listPrice, localDate, type LocalHint, type Reading } from "./planDetection";
import type { Plan } from "./SubscriptionBook";
import "./subscriptionDiagnostics.css";

type Source = Reading["source"];
type Probe = "local" | "configured" | "missing" | "expired" | "unverified" | "unsupported" | "unknown";
type Props = {
  sources:Source[]; series:Reading[]; hints:LocalHint[]; plans:Plan[]; now:number;
  failures?:string[] | null; failed:boolean; refreshing?:boolean; reload:number;
};
type Probes = Partial<Record<Source,Probe>>;

function timestamp(ms:number) {
  if (!ms || !Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  return localDate(ms)+" "+[d.getHours(),d.getMinutes()].map(n=>String(n).padStart(2,"0")).join(":");
}

export function diagnosticRows({sources,series,hints,plans,failures,failed,now}:Props, probes:Probes, zh:boolean) {
  const tr = (cn:string,en:string)=>zh ? cn : en;
  const accounts=goAccounts(series);
  return sources.flatMap(source=>{
    const title=sourceLabelOf(source);
    // The same login may be present more than once during a dashboard refresh.
    const rows=[...new Map(series.filter(r=>r.source===source).map(r=>[r.id ?? source,r])).values()];
    const matches=hints.filter(h=>h.source===source);
    // Never expose a raw account identifier or revive another Z.ai login here.
    const visible=source==="zai" ? rows.filter(r=>matches.some(h=>h.marker && h.id===r.id)) : rows;
    const items:Array<Reading|undefined>=visible.length ? visible : [undefined];
    return items.map((r,index)=>{
      const h=matches.find(v=>!v.id || v.id===r?.id);
      const probe=probes[source];
      const live=!!h?.marker;
      const desktop=live && !!h?.cached_status;
      const cached=!live && !!h?.cached_status;
      const skipped=probe==="missing" && !h && !failures?.includes(title) &&
        (source==="zai" || source==="claude" || source==="kimi");
      const fresh=!skipped && !!r && freshReading(r,now);
      const balance=source==="deepseek" && !!r?.platformBalance;
      const monthly=r?.windows?.find(w=>w.key==="monthly")?.samples;
      const sample=monthly?.[monthly.length-1];
      const go=source==="opencodego" && r?.opencodeOrigin==="official" && fresh && !!sample &&
        sample.ts>=now-900000 && sample.ts<=now+60000;
      const tier=h?.plan || (fresh ? r?.plan : "") || (go ? "Go" : "");
      const price=tier && !cached ? listPrice(source,tier).monthly : [];
      const quote=(go || live) && hasGoTiers(source,tier)
        ? tr("参考价 $","From $")+goOptions[0].month+tr("/月起","/mo")
        : price.length===1 ? tr("参考价 $","List $")+price[0]+tr("/月","/mo") : "";
      const linked=live && plans.some(p=>p.tracking?.marker===h?.marker);
      const lastRefreshFailed=failures?.includes(title);
      const status=failed || lastRefreshFailed ? tr("同步失败","Sync failed")
        : probe==="expired" && !live ? tr("登录过期","Expired")
        : linked ? tr("已关联","Linked")
        : desktop ? tr("跟随客户端","Following desktop")
        : live ? tr("账号已识别","Identified")
        : cached ? tr("仅本机缓存","Cached only")
        : balance ? tr("仅余额","Balance only")
        : probe==="unsupported" || probe==="unverified" ? tr("登录未验证","Unverified")
        : fresh ? tr("近期额度","Recent usage")
        : probe==="missing" ? tr("未检测到登录","No login found")
        : probe==="local" || probe==="configured" || h ? tr("待验证","Unverified")
        : rows.length ? tr("仅历史记录","History only") : tr("暂无数据","No data");
      let reason="";
      if (skipped) reason=tr("未登录时跳过同步","Sync skipped while signed out");
      else if (source==="cursor" && live && /^(free|hobby)$/i.test(tier)) reason=tr("免费套餐，无需续费","Free plan, no renewal");
      else if (desktop) reason=tr("客户端仅提供套餐，未提供账期","Desktop tier only. No billing date.");
      else if (probe==="unsupported") reason=tr("当前登录格式无法在线验证","Login format unsupported");
      else if (probe==="expired") reason=tr("请在客户端重新登录","Sign in again in the app");
      else if (cached) reason=tr("未验证在线登录，不参与同步","Online login unverified. Sync off.");
      else if (balance) reason=tr("仅返回账户余额","Only the account balance is available");
      else if (h?.until && h.until>now) reason=(source==="cursor" || source==="grok"
        ? tr("账期结束 ","Cycle ends ") : source==="kilo" ? tr("下次扣款 ","Next charge ") : tr("套餐到期 ","Expires "))+localDate(h.until);
      else if (h?.previous_until && h.previous_until>now) reason=tr("历史到期日 ","Previous expiry ")+localDate(h.previous_until)+tr(" · 待核对"," · verify");
      else if (go && sample?.resetAt && sample.resetAt>now) reason=tr("月额度重置 ","Monthly quota resets ")+localDate(sample.resetAt)+tr(" · 续费日未提供"," · Renewal unknown");
      else if (tier) reason=tr("未返回有效账期","No confirmed billing date");
      else if (rows.length && !fresh) reason=tr("已排除历史套餐","Historical plans excluded");
      else if (probe==="missing") reason=tr("未发现可用本机登录","Local login unavailable");
      else if (probe==="unverified") reason=tr("无法读取当前登录","Unable to verify local login");
      else reason=tr("未获取到当前套餐","No current tier returned");
      if (failed) reason=tr("读取订阅信息失败，请重试","Unable to read plan data. Retry.");
      else if (lastRefreshFailed) reason+=tr(" · 上次刷新失败"," · Last refresh failed");
      const at=desktop ? h?.observed ?? 0 : cached ? 0 : Math.max(h?.observed ?? 0,r ? latestSample(r) : 0,r?.platformBalance?.sampledAt ?? 0);
      const number=source==="opencodego" && r?.id ? accounts.get(r.id)?.number : undefined;
      const suffix=source!=="opencodego" ? (items.length>1 ? " #"+(index+1) : "")
        : number ? " #"+number
        : r?.opencodeOrigin==="local" ? tr(" · 本机估算"," · Local estimate")
        : items.length>1 && r?.opencodeOrigin!=="official" ? tr(" · 历史 "," · History ")+(index+1) : "";
      return {
        name:title+suffix, status, reason, at:timestamp(at),
        tier: [tier,cached && h?.cached_status].filter(Boolean).join(" · ") || "—", quote,
        ok:!failed && !lastRefreshFailed && live,
      };
    });
  });
}

export function SubscriptionDiagnostics(props:Props) {
  const zh=useI18n().locale==="zh";
  const [open,setOpen]=useState(false);
  const [probes,setProbes]=useState<Probes>({});
  const [unavailable,setUnavailable]=useState(false);
  const {sources,reload,refreshing}=props;
  useEffect(()=>{
    if (!open || refreshing) return;
    let active=true;
    invoke<Probes>("subscription_login_status",{sources}).then(result=>{
      if (active) {setProbes(result ?? {}); setUnavailable(!result);}
    }).catch(()=>{if (active) {setProbes({}); setUnavailable(true);}});
    return ()=>{active=false;};
  },[open,sources,reload,refreshing]);
  const rows=open ? diagnosticRows(props,probes,zh) : [];
  return <details className="db-subdiag db-analysis-fold" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{zh ? "识别诊断" : "Subscription diagnostics"} <span>{sources.length} {zh ? "个平台" : "platforms"}</span></summary>
    {open && <>
      <p>{zh ? "最近数据为套餐或额度的采集时间。参考价不代表实付，月额度重置不作为续费日。"
        : "Last data shows the latest plan or quota observation. Verify actual payments and renewal dates separately."}</p>
      {unavailable && <p role="alert">{zh ? "本机登录状态读取失败" : "Local login check failed"}</p>}
      {refreshing ? <p role="status">{zh ? "正在更新…" : "Refreshing…"}</p> :
        <div className="db-subdiag__grid">
          <div className="db-subdiag__head">{(zh ? ["平台与登录","套餐与参考价","账期与诊断","最近数据"] : ["Platform / login","Plan / list price","Billing / status","Last data"]).map(item=><span key={item}>{item}</span>)}</div>
          {rows.map(row=><div className="db-subdiag__row" key={row.name}>
            <div><b>{row.name}</b><small data-ok={row.ok}>{row.status}</small></div>
            <div>{row.tier}{row.quote && <small>{row.quote}</small>}</div>
            <span>{row.reason}</span><span className="num">{row.at}</span>
          </div>)}
        </div>}
    </>}
  </details>;
}
