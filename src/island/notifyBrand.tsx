/** 消息来源品牌图标：PNG 资源位于 assets/notify。
 *
 * 视觉规范：
 * 白色圆角底 + 1px 半透明描边，图标四边内缩约 9%。
 */
import { BRAND_PATHS } from "../BrandIcon";
import qqIcon from "../assets/notify/qq.png";
import wechatIcon from "../assets/notify/wechat.png";
import mailIcon from "../assets/notify/mail.png";
import feishuIcon from "../assets/notify/feishu.png";
import dingtalkIcon from "../assets/notify/dingtalk.png";
import deepseekIcon from "../assets/notify/deepseek.png";

/** 消息模块显示顺序，与 Rust 的 NOTIFY_KINDS 一致。 */
export const NOTIFY_MODULE_KEYS = ["qq", "wechat", "mail", "feishu", "dingtalk", "dsh", "codex", "claude", "budget", "subscriptions"] as const;

function agentIcon(kind: "codex" | "claude", color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${BRAND_PATHS[kind]}" fill="${color}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** 通知来源 -> 品牌图。 */
export const NOTIFY_BRAND_ICONS: Record<string, string> = {
  subscriptions: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#3786ef" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v5m8-5v5M8 15h6"/></svg>'),
  qq: qqIcon,
  wechat: wechatIcon,
  mail: mailIcon,
  feishu: feishuIcon,
  dingtalk: dingtalkIcon,
  dsh: deepseekIcon,
  codex: agentIcon("codex", "#111827"),
  claude: agentIcon("claude", "#c96442"),
  budget: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#067661" stroke-width="2"><rect x="2" y="5" width="20" height="15" rx="4"/><path d="M22 10h-6a3 3 0 0 0 0 6h6M16 13h1M5 5l12-3v3"/></svg>'),
};

/** 品牌中文名：未读 chip 的 title / aria-label 用。 */
export const NOTIFY_BRAND_LABELS: Record<string, string> = {
  qq: "QQ",
  wechat: "微信",
  mail: "邮件",
  feishu: "飞书",
  dingtalk: "钉钉",
  dsh: "DeepSeek",
  codex: "Codex",
  claude: "Claude",
  budget: "项目预算",
  subscriptions: "订阅提醒",
};

export const KIND_COLORS: Record<string, string> = {
  qq: "#12b7f5",
  wechat: "#07c160",
  mail: "#ff9f0a",
  feishu: "#00c2a8",
  dingtalk: "#1e9bff",
  dsh: "#4d6bfe",
  codex: "#10a37f",
  claude: "#d97757",
  budget: "#17a887",
  subscriptions: "#3786ef",
  stock: "#ff5a52",
  other: "#8e8e93",
};

/** 品牌图标 chip；size 默认 30（模块磁贴），历史行传 18。 */
export function NotifyBrandIcon({ kind, size = 30 }: { kind: string; size?: number }) {
  const src = NOTIFY_BRAND_ICONS[kind];
  if (!src) return null;
  return (
    <span className="msg-brand-chip" style={{ width: size, height: size }} aria-hidden="true">
      <img src={src} alt="" draggable={false} />
    </span>
  );
}
