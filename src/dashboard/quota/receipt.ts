import { normalizeBill, receiptFields, receiptMoney, type GoTier, type Reading } from "./planDetection";

const providers: [Reading["source"],RegExp][] = [
  ["opencodego",/\bopen\s*code\s+go\b/i],["cursor",/\bcursor\b/i],
  ["claude",/\bclaude\b|anthropic/i],["codex",/\b(?:chatgpt|codex)\b/i],
  ["gemini",/\bgemini\b/i],["kimi",/\bkimi\b/i],["minimax",/\bminimax\b/i],
  ["grok",/\bgrok\b/i],["zai",/\bz\.ai\b|智谱/i],
];

export function readBill(raw:string) {
  if (!raw.trim() || raw.length>16000) return;
  const text=normalizeBill(raw);
  const matches=providers.filter(([,rx])=>rx.test(text));
  const fields=receiptFields(text);
  if (matches.length>1 || !fields.amount && !fields.renewal) return;
  const provider=matches[0]?.[0];
  const tiers=new Set([...text.matchAll(/\bopen\s*code\s+go(?:\s+(plus|teams))?\b/gi)].map(m=>
    m[1]?.toLowerCase()==="plus" ? "Go Plus" : m[1] ? "Go Teams" : "Go"));
  const goTier:GoTier | undefined=tiers.size===1 ? [...tiers][0] : undefined;
  const subscription=text.match(/\b(ChatGPT|Claude|Cursor|Codex|Gemini)\s+(Pro\+?|Plus|Max(?:\s+(?:5|20)x)?|Ultra|Teams?|Business|Hobby)(?!\w)/i);
  const original=receiptMoney(text,"原价|标准价|list price|original price|subtotal");
  const discount=receiptMoney(text.replace(/(折扣|优惠金额|优惠|discount)\s*:?\s*[-−]/gi,"$1 "), "折扣|优惠金额|优惠|discount");
  return {fields,provider,goTier,tier:goTier??subscription?.[2],original,discount};
}
export type Bill=NonNullable<ReturnType<typeof readBill>>;
