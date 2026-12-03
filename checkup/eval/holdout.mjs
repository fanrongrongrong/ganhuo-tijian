// 留出集（holdout_v1.jsonl，12-03 测试阶段抓的 100 篇新回答，调规则时完全没见过）：
// 按线上同一套规则（第 9 版、判三次、档位取中间值）体检，再和参照判断比；顺带比同一问题里高赞和低赞的论证档位。
// 运行：node eval/holdout.mjs check   （费用上限 CAP_YUAN，默认 8 元；结果存 holdout_v1_results.json，可断点续跑）
//       node eval/holdout.mjs report  （需要 holdout_v1_gold.json：参照判断，格式同 sonnet_gold.json）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";
import { merge } from "../../web/src/consensus.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const rows = readFileSync(join(here, "holdout_v1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const RES = join(here, "holdout_v1_results.json"), GOLD = join(here, "holdout_v1_gold.json");
const OPTS = { v: 9 }, VOTES = 3, CONC = Number(process.env.CONC || 3), CAP = Number(process.env.CAP_YUAN || 8);
const yuan = (u) => (u ? ((u.prompt_cache_miss_tokens ?? u.prompt_tokens ?? 0) * 2 + (u.prompt_cache_hit_tokens || 0) * 0.5 + (u.completion_tokens || 0) * 3) / 1e6 : 0);
const mode = process.argv[2];

if (mode === "check") {
  const out = existsSync(RES) ? JSON.parse(readFileSync(RES, "utf8")) : {};
  const jobs = rows.filter((r) => !out[r.id] || out[r.id].fail);
  let spent = Object.values(out).reduce((t, o) => t + (o.cost || 0), 0), done = 0;
  console.log("待体检", jobs.length, "篇；已花约", spent.toFixed(2), "元");
  const one = async (sents, q) => {
    for (let a = 0; a < 2; a++) {
      try { const res = await deepseek(buildPrompt(sents, q, OPTS), { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" }); return { r: clean(parseJSON(res.text), sents.length, sents, OPTS), cost: yuan(res.usage) }; }
      catch (e) { if (a) return null; }
    }
  };
  const worker = async () => {
    while (jobs.length) {
      if (spent >= CAP) { console.log("估算费用到", spent.toFixed(2), "元，停"); return; }
      const row = jobs.shift(), sents = split(row.text);
      const runs = (await Promise.all(Array.from({ length: VOTES }, () => one(sents, row.question)))).filter(Boolean);
      const cost = runs.reduce((t, x) => t + x.cost, 0); spent += cost;
      if (!runs.length) { out[row.id] = { fail: true, cost }; continue; }
      const m = merge(runs.map((x) => x.r), sents.length, OPTS);
      out[row.id] = { tone: m.tone, reasoning: m.reasoning, votes: runs.length, runs: runs.map((x) => x.r.reasoning), joke: !!m.joke, flags: (m.flags || []).filter((f) => f.confidence !== "中").map((f) => f.kind), n: sents.length, cost };
      writeFileSync(RES, JSON.stringify(out, null, 1));
      console.log(++done, row.id, row.group, row.votes + "赞", m.tone + "×" + m.reasoning, "累计约", spent.toFixed(2), "元");
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log("完成；共花约", spent.toFixed(2), "元");
}

if (mode === "report") {
  const out = JSON.parse(readFileSync(RES, "utf8")), gold = existsSync(GOLD) ? JSON.parse(readFileSync(GOLD, "utf8")) : {};
  const ok = rows.filter((r) => out[r.id] && out[r.id].reasoning);
  const row = (t) => (t === "激动" ? "激动" : "平静");
  const pct = (a, n) => (n ? Math.round((a / n) * 100) + "%" : "-");
  // 1. 和参照比（参照判为调侃玩笑的不算论证档位）
  const g = ok.filter((r) => gold[r.id]), gr = g.filter((r) => !gold[r.id].joke && gold[r.id].reasoning !== "不评");
  const same = gr.filter((r) => out[r.id].reasoning === gold[r.id].reasoning).length;
  const cell = gr.filter((r) => out[r.id].reasoning === gold[r.id].reasoning && row(out[r.id].tone) === gold[r.id].tone_row).length;
  const unan = gr.filter((r) => new Set(out[r.id].runs).size === 1 && out[r.id].runs.length === 3), split3 = gr.filter((r) => !unan.includes(r));
  const tone = g.filter((r) => row(out[r.id].tone) === gold[r.id].tone_row).length;
  if (g.length) {
    console.log("参照篇数", g.length, "（论证档位按", gr.length, "篇算）");
    console.log("论证档位一致", same, "/", gr.length, pct(same, gr.length), "| 落在同一格", cell, "/", gr.length, pct(cell, gr.length), "| 语气行一致", tone, "/", g.length, pct(tone, g.length));
    console.log("三次一致时", unan.filter((r) => out[r.id].reasoning === gold[r.id].reasoning).length, "/", unan.length, "| 有分歧时", split3.filter((r) => out[r.id].reasoning === gold[r.id].reasoning).length, "/", split3.length);
    const conf = {}; for (const r of gr) { const k = gold[r.id].reasoning + "→" + out[r.id].reasoning; conf[k] = (conf[k] || 0) + 1; } console.log("参照→工具", JSON.stringify(conf));
  }
  // 2. 同一问题里高赞和低赞
  const L = { 扎实: 0, 一般: 1, 偏颇: 2 };
  for (const grp of ["high", "low"]) {
    const xs = ok.filter((r) => r.group === grp && out[r.id].reasoning in L), c = (lv) => xs.filter((r) => out[r.id].reasoning === lv).length;
    console.log(grp === "high" ? "每题高赞 2 篇" : "每题低赞 2 篇", xs.length, "篇 | 扎实", pct(c("扎实"), xs.length), "一般", pct(c("一般"), xs.length), "偏颇", pct(c("偏颇"), xs.length), "| 看似理性", pct(xs.filter((r) => out[r.id].reasoning === "偏颇" && out[r.id].tone !== "激动").length, xs.length));
  }
  const big = ok.filter((r) => r.votes >= 1000 && out[r.id].reasoning in L);
  console.log("1000 赞以上", big.length, "篇：", JSON.stringify(big.reduce((m, r) => (m[out[r.id].reasoning] = (m[out[r.id].reasoning] || 0) + 1, m), {})));
  // 同题内比较：高赞那两篇的平均档位 − 低赞两篇的平均档位（正数 = 高赞更偏颇）
  const byQ = {}; for (const r of ok) if (out[r.id].reasoning in L) (byQ[r.qid] = byQ[r.qid] || { high: [], low: [] })[r.group].push(L[out[r.id].reasoning]);
  const diffs = Object.values(byQ).filter((q) => q.high.length && q.low.length).map((q) => q.high.reduce((a, b) => a + b, 0) / q.high.length - q.low.reduce((a, b) => a + b, 0) / q.low.length);
  console.log("同题对比", diffs.length, "题：高赞更扎实", diffs.filter((d) => d < 0).length, "题，持平", diffs.filter((d) => d === 0).length, "题，高赞更偏颇", diffs.filter((d) => d > 0).length, "题");
  console.log("费用合计约", Object.values(out).reduce((t, o) => t + (o.cost || 0), 0).toFixed(2), "元");
}
