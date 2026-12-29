import { ReceiptImport } from "./ReceiptImport";
import { readBill, type Bill } from "./receipt";
import { useState } from "react";
import { AnalysisSelect } from "../AnalysisSelect";
import { useI18n } from "../../i18n";
import type { Currency } from "../../types";
import { goLabel, parseCents, validDay, type Detected } from "./planDetection";
import type { Plan } from "./SubscriptionBook";
import { writeDraft, type Draft } from "./subscriptionDrafts";

type Change = { value:Draft | null; saving?:boolean; failed?:"save" | "clear" };

function initial(row:Detected, zh:boolean):Draft {
  return {
    amount: row.monthly.length === 1 ? row.monthly[0].toFixed(2) : "",
    currency:row.monthly.length || row.goOptions || !zh ? "usd" : "cny", annual:false, renewal:row.renewal,
    price:row.monthly.length === 1 ? "list" : "manual", date:"detected",
  };
}

function labelFor(row:Detected, draft:Draft) {
  return row.goOptions && draft.goTier ? goLabel(draft.goTier,row.account) : row.label;
}

// Only replace an automatic quote. A separate tier is needed for discounts,
// non-USD payments and terms with no published price.
function quoteFor(row:Detected, draft:Draft):Partial<Draft> {
  if (draft.price!=="list" && draft.amount) return {};
  const tier=row.goOptions?.find(t=>t.name===draft.goTier);
  const quote = row.goOptions ? (draft.annual ? tier?.year : tier?.month)
    : draft.annual ? row.yearly : row.monthly.length===1 ? row.monthly[0] : undefined;
  return quote && draft.currency==="usd"
    ? {amount:quote.toFixed(2),price:"list"} : {amount:"",price:"manual"};
}

function asPlan(row:Detected, draft:Draft):Plan | null {
  const cents = parseCents(draft.amount);
  if (cents == null || !validDay(draft.renewal)) return null;
  // The local label reflects the user's selection. The server still verifies
  // the original account marker and the product name returned by OpenCode.
  return { id:"", label:labelFor(row,draft), source:row.source, currency:draft.currency, cents, annual:draft.annual,
    renewal:draft.renewal, remind:false, tracking:row.tracking };
}

export function DetectedPlans({ rows, busy, limit, onSave, plans, onBill }: {
  plans:Plan[];onBill:(plan:Plan|undefined,bill:Bill)=>void;
  rows:Detected[]; busy:boolean; limit:number; onSave:(plans:Plan[])=>Promise<boolean>;
}) {
  const zh = useI18n().locale === "zh";
  const [changes, setChanges] = useState<Record<string,Change>>({});
  const [pasteError, setPasteError] = useState<string>();
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const items = rows.map(row=>{
    const key = row.draftId ?? row.key;
    const change = changes[key];
    const saved = change ? change.value : row.draft;
    // Automatic dates follow the latest verified reading, including loss of expiry.
    const draft = saved ? {...saved,renewal:saved.date==="detected" ? row.renewal : saved.renewal} : initial(row,zh);
    // Confirmation is for the visible name and number, not just the login.
    const checkKey = JSON.stringify([row.key,row.label,row.accountNumber]);
    const uncheck = () => setChecked(old=>old.filter(key=>key!==checkKey));
    const update = (value:Draft | null) => {
      uncheck();
      setPasteError(undefined);
      const next = {value,saving:!!row.draftId};
      setChanges(old=>({...old,[key]:next}));
      if (!row.draftId) return;
      const finish = (failed?:Change["failed"]) => setChanges(old=>old[key]!==next ? old : {
        ...old,[key]:{value:failed==="clear" ? draft : value,failed},
      });
      void writeDraft(row.draftId,value).then(()=>finish(),()=>finish(value ? "save" : "clear"));
    };
    return { row, key, draft, saved, change, checkKey, plan:asPlan(row,draft),uncheck,update };
  });
  const complete = items.flatMap(({row,checkKey,plan})=>plan ? [{row,checkKey,plan}] : []);
  const selected = complete.filter(i=>checked.includes(i.checkKey));
  // Forget confirmations as soon as a row disappears, even if it returns later.
  if (selected.length !== checked.length) setChecked(selected.map(i=>i.checkKey));
  const all = complete.length > 0 && complete.length === selected.length;
  const warning = cleanupFailed && <p role="alert" className="db-set-note">{zh
    ? "订阅已添加，但本机草稿清理失败。" : "Plans added, but local drafts could not be removed."}</p>;
  const fill = (row:Detected,bill:Bill) => {
    const item=items.find(i=>i.row===row);
    if(!item) return;
    const {draft:d,update}=item, {fields}=bill;
    const next:Draft={...d,...fields,goTier:row.goOptions ? bill.goTier??d.goTier : undefined,
      price:fields.amount?"receipt":d.price,date:fields.renewal?"receipt":d.date};
    if (!fields.amount && d.price==="list" && (next.goTier!==d.goTier || next.annual!==d.annual))
      Object.assign(next,quoteFor(row,next));
    update(next);
  };
  const importer=<ReceiptImport rows={rows} plans={plans} busy={busy} fill={fill} edit={onBill}/>;
  if (!rows.length) return <>{importer}{warning}</>;
  return <>{importer}<section className="db-detected">
    {warning}
    <div className="db-detected__head">
      <strong>{zh ? "自动识别" : "Detected plans"} · {rows.length}</strong>
      <button type="button" className="db-linkbtn" disabled={busy || !complete.length}
        onClick={()=>setChecked(all ? [] : complete.map(i=>i.checkKey))}>{all ? (zh ? "取消全选" : "Clear selection")
          : (zh ? "全选完整项" : "Select complete")}</button>
    </div>
    <p className="db-set-note">{zh
      ? "参考价可能与实付不同。核对金额、周期和续费日后勾选。可在金额栏粘贴账单文字，本机提取实付和日期。"
      : "Check prices, billing cycles and dates before selecting. Paste receipt text into the amount field to extract payment and renewal locally."}</p>
    {rows.some(row=>row.goOptions) && <p className="db-set-note">{zh
      ? "OpenCode 只返回额度。请按账单选择档位和周期，团队价为单人价。多月预付期间额度也会每月重置。"
      : "OpenCode reports quota only. Check your tier and term. Teams prices are per seat. Quota resets monthly even on prepaid terms."}</p>}
    {items.map(({row,key,draft:d,saved,change,plan,checkKey,uncheck,update})=>{
      const patch = (fields:Partial<Draft>) => update({...d,...fields});
      const amounts = d.annual ? (row.yearly ? [row.yearly] : []) : row.monthly;
      const go = (row.goOptions ?? []).map(t=>{
        const price=d.annual ? t.year : t.month;
        const unit=t.name==="Go Teams" ? (zh ? "/人" : "/seat") : "";
        const quote=price ? " $"+price+unit : (zh ? " · 待填金额" : " · Enter payment");
        return {value:t.name,label:t.name+(d.currency==="usd" ? quote : "")};
      });
      const cycle = d.annual ? "year" : "month";
      const dateLabel = !d.renewal ? (zh ? "待补日期" : "Date needed")
        : d.date === "manual" ? (zh ? "续费日" : "Renewal")
        : d.date === "receipt" ? (zh ? "账单日期" : "From receipt")
        : row.dateKind === "cycle" ? (zh ? "账期结束 · 待确认" : "Cycle end · verify")
        : row.dateKind === "expiry" ? (zh ? "套餐到期 · 待确认" : "Expires · verify")
        : (zh ? "下次扣款" : "Next charge");
      const isChecked = checked.includes(checkKey);
      return <div className="db-detected__row" key={row.key} data-checked={isChecked}>
        <div className="db-detected__identity">
          <label className="db-detected__label">
            <input type="checkbox" checked={isChecked} disabled={!plan || busy}
              onChange={e=>e.target.checked ? setChecked(old=>[...old,checkKey]) : uncheck()} />
            <span><b>{row.accountNumber && <span className="db-go-account">#{row.accountNumber}</span>}{labelFor(row,d)}</b><small>{row.goOptions && row.tracking ? (zh ? "已识别账号 · 档位按账单选择" : "Account found · Choose your billed tier")
              : row.tracking ? (row.renewal ? (zh ? "同步套餐和日期" : "Sync tier & date") : (zh ? "仅同步套餐" : "Sync tier only"))
              : row.origin === "login" ? (zh ? "本机登录 · 未关联" : "Local login · Unlinked")
              : (zh ? "额度记录 · 未关联" : "Quota history · Unlinked")}</small></span>
          </label>
          <div className="db-detected__draft">
            <small role="status" data-warn={!!change?.failed || (!change && row.draftError)}>
              {change?.failed==="clear" ? (zh ? "清除失败，请重试" : "Clear failed. Try again")
                : change?.failed ? (zh ? "草稿未保存" : "Draft not saved")
                : !change && row.draftError ? (zh ? "本机草稿读取失败" : "Cannot read local drafts")
                : change?.saving ? (zh ? "保存中…" : "Saving…")
                : !row.draftId ? (zh ? "仅本次有效" : "This session only")
                : !saved ? (zh ? "自动保存到本机" : "Autosaves locally")
                : change ? (zh ? "已保存到本机" : "Saved locally") : (zh ? "已恢复草稿" : "Draft restored")}
            </small>
            {change?.failed==="save" && <button type="button" className="db-linkbtn" disabled={busy}
              onClick={()=>update(d)}>{zh ? "重试保存" : "Retry save"}</button>}
            {saved && <button type="button" className="db-linkbtn" disabled={busy}
              aria-label={row.label+(zh ? " 清除草稿" : " Clear draft")}
              onClick={()=>update(null)}>{zh ? "清除草稿" : "Clear draft"}</button>}
          </div>
        </div>
        <div className="db-detected__amount">
          <small data-warn={!d.amount || d.price === "list" || pasteError===key}>
            {pasteError===key ? (zh ? "未识别实付或日期" : "No receipt fields found")
              : !d.amount && d.currency==="usd" && (amounts.length || (go.length && !d.goTier)) ? (zh ? "选择参考价" : "Choose list price")
              : !d.amount ? (zh ? "待补金额" : "Amount needed")
              : d.price === "list" ? (zh ? "参考价 · 待核对" : "List price · verify")
              : d.price === "receipt" ? (zh ? "账单实付" : "Receipt payment") : (zh ? "每期实付" : "Amount paid")}
          </small>
          <div>
            <AnalysisSelect name={row.label+(zh ? " 币种" : " currency")} disabled={busy} value={d.currency}
              options={[{value:"cny",label:"CNY"},{value:"usd",label:"USD"}]}
              onChange={v=>{
                if (v===d.currency) return;
                const reset={currency:v as Currency,price:"manual" as const,amount:""};
                patch(row.goOptions ? {...reset,...quoteFor(row,{...d,...reset})} : reset);
              }} />
            <input className="db-search" aria-label={row.label+(zh ? " 金额" : " amount")} inputMode="decimal" disabled={busy}
              value={d.amount} placeholder="0.00" aria-invalid={!!d.amount && parseCents(d.amount)==null}
              onChange={e=>patch({amount:e.target.value,price:"manual"})}
              onPaste={e=>{
                const text = e.clipboardData.getData("text/plain");
                if (parseCents(text) != null) return;
                e.preventDefault();
                const bill=readBill(text);
                if (!bill || bill.provider && bill.provider!==row.provider) { uncheck(); setPasteError(key); return; }
                fill(row,bill);
              }} />
          </div>
          {!!go.length && <div className="db-detected__go">
            <AnalysisSelect name={row.label+(zh ? " 套餐档位" : " Plan tier")}
              value={d.goTier ?? ""} disabled={busy}
              options={[{value:"",label:zh ? "选择套餐档位" : "Choose tier"},...go]}
              onChange={v=>{
                const goTier=row.goOptions?.find(t=>t.name===v)?.name;
                patch({goTier,...quoteFor(row,{...d,goTier})});
              }} />
          </div>}
          {!d.amount && d.currency==="usd" && amounts.length>0 && <div>{amounts.map(n=>
            <button key={n} disabled={busy} type="button" className="db-linkbtn"
              onClick={()=>patch({amount:n.toFixed(2),price:"list"})}>${n}</button>)}</div>}
        </div>
        <div><small>{zh ? "付费周期" : "Cycle"}</small>
          <AnalysisSelect name={row.label+(zh ? " 周期" : " cycle")} disabled={busy} value={cycle}
            options={[{value:"month",label:zh ? "月付" : "Monthly"},{value:"year",label:zh ? "年付" : "Yearly"}]}
            onChange={v=>{
              if (v===cycle) return;
              const annual=v==="year";
              patch({annual,...quoteFor(row,{...d,annual})});
            }} />
        </div>
        <label><small data-warn={!d.renewal}>{dateLabel}</small>
          {row.monthlyReset && <small>{zh ? "月额度重置 " : "Monthly quota reset "}{row.monthlyReset}</small>}
          {row.previousExpiry && !d.renewal && <small>{zh ? "上次到期日 · 待核对 " : "Last known expiry · verify "}{row.previousExpiry}</small>}
          <input type="date" min="2000-01-01" max="2200-12-31" className="db-search" disabled={busy}
            aria-label={row.label+(zh ? " 日期" : " date")} value={d.renewal}
            onChange={e=>patch({renewal:e.target.value,date:"manual"})} />
        </label>
      </div>;
    })}
    <div className="db-detected__foot">
      <span>{selected.length > limit ? (zh ? "已超出订阅数量上限" : "Plan limit exceeded")
        : zh ? "确认后才加入订阅，默认不开提醒" : "Only confirmed plans are added. Reminders start off."}</span>
      <button type="button" className="db-btn" disabled={!selected.length || selected.length > limit || busy}
        onClick={async()=>{
          if (await onSave(selected.map(i=>i.plan))) {
            setChecked([]);
            setChanges(old=>{
              const remaining = {...old};
              for (const {row} of selected) remaining[row.draftId ?? row.key] = {value:null};
              return remaining;
            });
            const removed = await Promise.allSettled(selected.flatMap(({row})=>
              row.draftId ? [writeDraft(row.draftId,null)] : []));
            setCleanupFailed(removed.some(r=>r.status==="rejected"));
          }
        }}>{zh ? "确认添加" : "Add selected"} ({selected.length})</button>
    </div>
  </section></>;
}
