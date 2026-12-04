// 缓存（同一篇内容看两次结果一样）和按 IP 的每日次数限制。
// AI Works 部署版：只放内存，不写任何文件（平台不支持持久化本地文件；重启后清空）。读者自己的历史和缓存在浏览器 localStorage 里。
import { createHash } from "node:crypto";
import { join } from "node:path";
import { cfg } from "./config.mjs";
import { ApiError } from "./llm.mjs";

const mem = new Map();
const MEM_MAX = 400;   // 无状态时内存里最多留这么多条，超了丢最早的

export const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const safe = (id) => /^[0-9a-f]{32}$/.test(id);

export function cacheGet(id, maxAgeMs = 0) {
  if (!safe(id)) return null;
  const v = mem.get(id);
  if (!v) return null;
  if (maxAgeMs && Date.now() - (v.at || 0) > maxAgeMs) return null;
  return v;
}
export function cacheSet(id, value) {
  const v = { ...value, at: Date.now() };
  mem.set(id, v);
  while (mem.size > MEM_MAX) mem.delete(mem.keys().next().value);
  return v;
}

// 次数按北京时间的自然日计算
const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
let usage = { day: today(), total: 0, fetched: 0, ips: {} };
function roll() { if (usage.day !== today()) usage = { day: today(), total: 0, fetched: 0, ips: {} }; }

const NAMES = { check: "体检", verify: "自动核对", retone: "换语气再测", fetch: "抓取链接", roles: "只看理由" };
// 抓取不花模型的钱、“只看理由”走另一家（Claude 中转站），都不计入全站 DeepSeek 调用上限；其余每次算一次模型调用（换语气算两次）
const COST = { check: cfg.VOTES, verify: 1, retone: 1 + cfg.VOTES, fetch: 0, roles: 0 };

export function take(ip, kind) {
  roll();
  const u = (usage.ips[ip] ??= {});
  const used = u[kind] || 0, limit = cfg.LIMITS[kind];
  if (used >= limit) throw new ApiError("rate_limited", "今天的" + NAMES[kind] + "次数用完了（每天 " + limit + " 次）", "明天再来就恢复了。之前体检过的内容不占次数，可以直接再打开。", 429);
  if (usage.total + COST[kind] > cfg.GLOBAL_LIMIT) throw new ApiError("rate_limited", "今天全站的体检额度用完了", "这是为了控制成本设的上限，明天会恢复。之前体检过的内容仍然可以打开。", 429);
  if (kind === "fetch" && (usage.fetched || 0) >= cfg.GLOBAL_FETCH_LIMIT) throw new ApiError("rate_limited", "今天全站按链接抓取的次数用完了", "把正文复制过来直接粘贴，一样能体检；明天链接抓取会恢复。", 429);
  u[kind] = used + 1; usage.total += COST[kind]; if (kind === "fetch") usage.fetched = (usage.fetched || 0) + 1; 
}
export function refund(ip, kind) {
  const u = usage.ips[ip];
  if (u && u[kind] > 0) { u[kind]--; usage.total = Math.max(0, usage.total - COST[kind]); if (kind === "fetch") usage.fetched = Math.max(0, (usage.fetched || 0) - 1);  }
}
export function left(ip) {
  roll();
  const u = usage.ips[ip] || {};
  return Object.fromEntries(Object.keys(cfg.LIMITS).map((k) => [k, Math.max(0, cfg.LIMITS[k] - (u[k] || 0))]));
}
