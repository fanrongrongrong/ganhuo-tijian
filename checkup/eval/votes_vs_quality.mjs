// “高赞 ≠ 扎实”：用知乎开放平台官方搜索（合规）取十几个决策类话题下的回答片段和赞同数，
// 按线上同一套规则（第 9 版、判三次取中间档）体检，看赞同数和论证档位有没有关系。
// 片段约前 1000 字，不是全文，结论要写明“基于搜索片段”。原文只存在本机，不进仓库、不对外。
// 运行：node eval/votes_vs_quality.mjs collect   → 搜索并存 votes_vs_quality_set.json
//       node eval/votes_vs_quality.mjs check     → 体检（有费用上限 CAP_YUAN，默认 6 元），结果存 votes_vs_quality_results.json
//       node eval/votes_vs_quality.mjs report    → 统计
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";
import { merge } from "../../web/src/consensus.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const SET = join(here, "votes_vs_quality_set.json"), RES = join(here, "votes_vs_quality_results.json");
const OPTS = { v: 9 }, VOTES = 3, CONC = Number(process.env.CONC || 3), CAP = Number(process.env.CAP_YUAN || 6);
const yuan = (u) => (u ? ((u.prompt_cache_miss_tokens ?? u.prompt_tokens ?? 0) * 2 + (u.prompt_cache_hit_tokens || 0) * 0.5 + (u.completion_tokens || 0) * 3) / 1e6 : 0);
const QUERIES = ["睡前刷手机会影响睡眠吗", "普通人怎么开始理财", "考研还是直接工作", "留在一线城市还是回二线城市", "跑步伤膝盖吗", "年轻人现在该不该买房", "减肥最有效的方法是什么", "要不要辞职考公", "孩子要不要上课外补习班", "每天喝咖啡对身体好吗", "基金定投真的能赚钱吗", "大学生有必要考证吗", "怎么提高英语口语", "AI 会取代程序员吗", "间歇性断食有用吗"];
const MORE = ["大学生有必要考证吗", "怎么提高英语口语", "AI 会取代程序员吗", "存钱有什么好方法", "该不该读研究生", "如何选择专业", "喝牛奶好还是不喝好", "怎么戒掉拖延症", "裸辞是什么体验", "健身新手怎么开始", "保险该怎么买", "中年失业怎么办"];
const YEARS = ["2018", "2020"];
const mode = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === "collect") {
  // 用他本人的知乎 Access Secret（钥匙串）调官方命令行工具；只放进子进程的环境变量，不打印
  // ZH_KEY=workbench：用看山工作台默认的凭据（额度大）；否则用他本人的 Access Secret（每天只有 10 次搜索）
  const secret = process.env.ZH_KEY === "workbench" ? "" : execFileSync("security", ["find-generic-password", "-s", "zhihu-own-access-secret", "-w"], { encoding: "utf8" }).trim();
  const cliEnv = { ...process.env }; delete cliEnv.ZHIHU_ACCESS_SECRET; if (secret) cliEnv.ZHIHU_ACCESS_SECRET = secret;
  const cli = join(homedir(), ".box-agent-kanshan/cli/zhihu/current/zhihu-cli");
  // 已经搜过的结果保留；搜索接口限频（约每分钟 10 次），每次间隔 7 秒，失败等 40 秒再试一次
  const rows = existsSync(SET) ? JSON.parse(readFileSync(SET, "utf8")) : [], seen = new Set(rows.map((r) => r.text.slice(0, 80)));
  const list = process.argv[3] === "more" ? [...MORE, ...[...QUERIES, ...MORE].flatMap((q) => YEARS.map((y) => q + " " + y))] : QUERIES;
  for (const q of list) {
    let d = null;
    for (let a = 0; a < 2 && !d; a++) {
      try { d = JSON.parse(execFileSync(cli, ["search", "zhihu", "--query", q, "--count", "10"], { encoding: "utf8", env: cliEnv, timeout: 60000 })); }
      catch (e) { console.log("搜索失败，等一会儿再试", q); await sleep(40000); }
    }
    await sleep(Number(process.env.GAP_MS || 7000));
    if (!d) continue;
    for (const it of (d.Data && d.Data.Items) || []) {
      const text = String(it.ContentText || "").trim(), key = text.slice(0, 80);
      if (it.ContentType !== "Answer" || text.length < 400 || seen.has(key)) continue;
      seen.add(key);
      rows.push({ id: "q" + rows.length, query: q, question: String(it.Title || "").replace(/\s*-\s*知乎\s*$/, ""), votes: Number(it.VoteUpCount) || 0, text });
    }
    console.log(q, "累计", rows.length);
  }
  writeFileSync(SET, JSON.stringify(rows, null, 1));
  console.log("共", rows.length, "篇；赞同数中位", rows.map((r) => r.votes).sort((a, b) => a - b)[rows.length >> 1]);
}

if (mode === "check") {
  const rows = JSON.parse(readFileSync(SET, "utf8")), out = existsSync(RES) ? JSON.parse(readFileSync(RES, "utf8")) : {};
  const jobs = rows.filter((r) => !out[r.id]);
  let spent = Object.values(out).reduce((t, o) => t + (o.cost || 0), 0), done = 0;
  console.log("待体检", jobs.length, "篇；已花约", spent.toFixed(2), "元");
  const one = async (sents, question) => {
    for (let a = 0; a < 2; a++) {
      try { const res = await deepseek(buildPrompt(sents, question, OPTS), { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" }); return { r: clean(parseJSON(res.text), sents.length, sents, OPTS), cost: yuan(res.usage) }; }
      catch (e) { if (a) return null; }
    }
  };
  const worker = async () => {
    while (jobs.length) {
      if (spent >= CAP) { console.log("估算费用到", spent.toFixed(2), "元，停"); return; }
      const row = jobs.shift(), sents = split(row.text);
      if (sents.length < 3) { out[row.id] = { skip: "太短" }; continue; }
      const runs = (await Promise.all(Array.from({ length: VOTES }, () => one(sents, row.question)))).filter(Boolean);
      const cost = runs.reduce((t, x) => t + x.cost, 0); spent += cost;
      if (!runs.length) { out[row.id] = { fail: true, cost }; continue; }
      const m = merge(runs.map((x) => x.r), sents.length, OPTS);
      out[row.id] = { tone: m.tone, reasoning: m.reasoning, votes: runs.length, split: !!(m.split && m.split.reasoning), flags: (m.flags || []).filter((f) => f.confidence !== "中").map((f) => f.kind), cost };
      writeFileSync(RES, JSON.stringify(out, null, 1));
      console.log(++done, row.id, row.votes + "赞", m.tone + "×" + m.reasoning, "累计约", spent.toFixed(2), "元");
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log("完成；共花约", spent.toFixed(2), "元");
}

if (mode === "report") {
  const rows = JSON.parse(readFileSync(SET, "utf8")), out = JSON.parse(readFileSync(RES, "utf8"));
  const ok = rows.filter((r) => out[r.id] && out[r.id].reasoning).map((r) => ({ ...r, ...out[r.id], votesUp: r.votes }));
  const bucket = (v) => (v >= 1000 ? "1000 赞以上" : v >= 100 ? "100–999 赞" : "100 赞以下");
  const groups = {};
  for (const r of ok) { const b = groups[bucket(r.votesUp)] || (groups[bucket(r.votesUp)] = []); b.push(r); }
  const pct = (a, n) => (n ? Math.round((a / n) * 100) + "%" : "-");
  const rep = { n: ok.length, groups: {} };
  for (const [k, list] of Object.entries(groups)) {
    const c = (f) => list.filter(f).length, n = list.length;
    rep.groups[k] = { n, 扎实: c((r) => r.reasoning === "扎实"), 一般: c((r) => r.reasoning === "一般"), 偏颇: c((r) => r.reasoning === "偏颇"), 不评: c((r) => r.reasoning === "不评"), 看似理性: c((r) => r.reasoning === "偏颇" && r.tone !== "激动") };
    const g = rep.groups[k]; console.log(k, "共", n, "篇 | 扎实", pct(g.扎实, n), "一般", pct(g.一般, n), "偏颇", pct(g.偏颇, n), "| 看似理性", pct(g.看似理性, n));
  }
  // 赞同数和档位的秩相关（扎实=0 一般=1 偏颇=2，不评去掉）
  const L = { 扎实: 0, 一般: 1, 偏颇: 2 }, xs = ok.filter((r) => r.reasoning in L);
  const rank = (arr) => { const s = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(arr.length); for (let i = 0; i < s.length;) { let j = i; while (j + 1 < s.length && s[j + 1][0] === s[i][0]) j++; for (let k = i; k <= j; k++) r[s[k][1]] = (i + j) / 2 + 1; i = j + 1; } return r; };
  const a = rank(xs.map((r) => r.votesUp)), b = rank(xs.map((r) => L[r.reasoning])), mean = (v) => v.reduce((t, x) => t + x, 0) / v.length;
  const ma = mean(a), mb = mean(b), cov = a.reduce((t, x, i) => t + (x - ma) * (b[i] - mb), 0), rho = cov / Math.sqrt(a.reduce((t, x) => t + (x - ma) ** 2, 0) * b.reduce((t, x) => t + (x - mb) ** 2, 0));
  rep.spearman = Math.round(rho * 100) / 100; rep.total = { 看似理性: xs.filter((r) => r.reasoning === "偏颇" && r.tone !== "激动").length, 偏颇: xs.filter((r) => r.reasoning === "偏颇").length, 扎实: xs.filter((r) => r.reasoning === "扎实").length };
  rep.points = ok.map((r) => ({ v: r.votesUp, reasoning: r.reasoning, tone: r.tone }));
  writeFileSync(join(here, "votes_vs_quality_report.json"), JSON.stringify(rep, null, 1));
  console.log("赞同数与论证档位的秩相关 ρ =", rep.spearman, "（正数表示赞越多越偏颇）；总计", JSON.stringify(rep.total), "共", ok.length, "篇");
}
