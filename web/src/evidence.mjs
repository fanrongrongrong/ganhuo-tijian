// 给一句说法找证据：直接调用知乎开放平台的官方命令行工具 zhihu-cli（官方有 macOS 和 Linux 版）。
// 逻辑照搬原来的 retrieve_evidence.py：检索词用规则生成（不调用模型）、知乎搜两次、全网搜一次、
// 去重、按字面重合度排序、每个来源最多 5 条、调用间隔至少 1 秒、遇到限流等 20 秒重试一次。
// Access Secret 只从环境变量 ZHIHU_ACCESS_SECRET 传给工具；本机没设这个变量时，工具会用系统钥匙串里的。
import { execFile } from "node:child_process";

const MAX = 30, PER_SOURCE = 5, SNIPPET = 300, MIN_GAP = 1000, RATE_WAIT = 20000;
const FILLER = ["据说", "听说", "有人说", "网上说", "我觉得", "我认为", "个人觉得", "大家都说", "其实", "基本上", "差不多", "大概", "大约", "左右", "可能", "应该", "似乎", "好像", "非常", "特别", "比较", "十分", "真的吗", "是不是", "对不对", "而且", "但是", "不过", "所以", "因为", "由于", "的话", "一直", "已经", "目前", "现在", "如今", "据统计", "数据显示", "报道称", "有报道"];
const PARTICLES = "的了吗呢吧啊呀哦嘛着过地得";
const TOKEN = /[0-9]+(?:[.,][0-9]+)*%?|[A-Za-z]+(?:[-'][A-Za-z]+)*|[一-鿿]+/g;
const vlen = (s) => s.replace(/ /g, "").length;
const trimSet = (s, chars) => { let a = 0, b = s.length; while (a < b && chars.includes(s[a])) a++; while (b > a && chars.includes(s[b - 1])) b--; return s.slice(a, b); };

// 把说法压到 30 字以内，优先保住数字和关键名词
export function compressClaim(raw) {
  let text = trimSet(String(raw || "").trim().replace(/\s+/g, " "), "“”\"'《》()（）[]【】 ");
  if (!text) throw new Error("说法为空");
  if (vlen(text) <= MAX) return text;
  let cut = text;
  for (const w of FILLER) cut = cut.split(w).join(" ");
  cut = cut.replace(/\s+/g, " ").trim();
  if (cut && vlen(cut) <= MAX) return cut;
  const clauses = cut.split(/[，,。.；;！!？?、\n\r\t|/]+/).map((c) => trimSet(c.trim(), PARTICLES + " ")).filter(Boolean);
  const order = [...clauses.keys()].filter((i) => /[0-9]/.test(clauses[i])).concat([...clauses.keys()].filter((i) => !/[0-9]/.test(clauses[i])));
  let picked = [], used = 0;
  for (const i of order) { if (used + vlen(clauses[i]) > MAX) continue; picked.push(i); used += vlen(clauses[i]); }
  if (picked.length) return picked.sort((a, b) => a - b).map((i) => clauses[i]).join(" ");
  let toks = cut.match(TOKEN) || text.match(TOKEN) || [];
  const idx = [...toks.keys()].filter((i) => /[0-9]/.test(toks[i])).concat([...toks.keys()].filter((i) => !/[0-9]/.test(toks[i])));
  picked = []; used = 0;
  for (const i of idx) { if (used + toks[i].length > MAX) continue; picked.push(i); used += toks[i].length; }
  if (picked.length) return picked.sort((a, b) => a - b).map((i) => toks[i]).join(" ");
  return text.slice(0, MAX);
}
export function buildQueries(claim) { const base = compressClaim(claim); return { base, queries: [base, base + " 数据 来源", base + " 是真的吗"] }; }

const clean = (s, limit) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return limit ? t.slice(0, limit) : t; };
function charSet(s) {
  const out = new Set();
  for (const tok of String(s || "").toLowerCase().match(TOKEN) || []) {
    if (/^[一-鿿]+$/.test(tok)) { for (const ch of tok) out.add(ch); for (let i = 0; i < tok.length - 1; i++) out.add(tok.slice(i, i + 2)); } else out.add(tok);
  }
  return out;
}
const normUrl = (u) => clean(u).split("#")[0].replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "").toLowerCase();

// 去重（同链接留一条）→ 按字面重合度排序 → 每个来源最多 5 条
export function collect(groups, base) {
  const want = charSet(base), seen = new Set(), buckets = { zhihu: [], web: [] };
  for (const [source, items] of groups) for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const rec = { source, title: clean(it.Title), url: clean(it.Url), snippet: clean(it.ContentText, SNIPPET), author: clean(it.AuthorName), author_badge: clean(it.AuthorBadgeText) || clean(it.AuthorBadge), authority_level: it.AuthorityLevel == null || it.AuthorityLevel === "" ? "" : String(it.AuthorityLevel), voteup_count: parseInt(it.VoteUpCount, 10) || 0, created_time: parseInt(it.CreateTime, 10) || 0 };
    if (!rec.url && !rec.title) continue;
    const key = normUrl(rec.url) || "t:" + rec.title;
    if (seen.has(key)) continue;
    seen.add(key);
    const have = charSet(rec.title + " " + rec.snippet); let hit = 0; want.forEach((x) => { if (have.has(x)) hit++; });
    rec._score = want.size ? hit / want.size : 0;
    buckets[source].push(rec);
  }
  const out = [];
  for (const source of ["zhihu", "web"]) buckets[source].sort((a, b) => b._score - a._score || b.voteup_count - a.voteup_count).slice(0, PER_SOURCE).forEach((r) => { delete r._score; out.push(r); });
  return out;
}

let lastCall = 0;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
function runCli(cli, args, secret) {
  return new Promise((ok) => {
    const env = { PATH: "/usr/local/bin:/usr/bin:/bin" }; if (secret) env.ZHIHU_ACCESS_SECRET = secret;  // 部署版不继承进程环境变量
    execFile(cli, args, { timeout: 120000, maxBuffer: 8 * 1024 * 1024, env }, (err, stdout, stderr) => {
      let resp = null; try { resp = JSON.parse(stdout); } catch (e) {}
      ok({ err, resp, raw: String(stdout || stderr || (err && err.message) || "").slice(0, 300) });
    });
  });
}
async function search(cli, secret, args, label) {
  for (let attempt = 1; ; attempt++) {
    const wait = MIN_GAP - (Date.now() - lastCall); if (wait > 0) await sleep(wait);
    const { err, resp, raw } = await runCli(cli, args, secret);
    lastCall = Date.now();
    if (resp && resp.Code === 0) { const items = resp.Data && resp.Data.Items; return Array.isArray(items) ? items : []; }
    if (err && err.code === "ENOENT") throw new Error("未找到知乎官方 CLI");
    const msg = resp && resp.Code != null ? "code=" + resp.Code + " msg=" + (resp.Message || "") : raw;
    if (attempt === 1 && /30001|rate_limit_exceeded/i.test(msg + " " + raw)) { await sleep(RATE_WAIT); continue; }
    throw new Error(label + " 失败 " + msg);
  }
}

export async function retrieveViaCli(cli, secret, claim) {
  const { base, queries } = buildQueries(claim);
  const groups = [
    ["zhihu", await search(cli, secret, ["search", "zhihu", "--query", queries[0], "--count", "10"], "知乎搜索")],
    ["zhihu", await search(cli, secret, ["search", "zhihu", "--query", queries[2], "--count", "10"], "知乎搜索")],
    ["web", await search(cli, secret, ["search", "global", "--query", queries[1], "--count", "20"], "全网搜索")]
  ];
  return { queries, evidence: collect(groups, base) };
}
