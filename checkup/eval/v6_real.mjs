// 第 6 版：在工作台抓的 145 篇真实回答上各判一次（测试用，官方允许测试阶段用爬虫；成品不抓取）。
// 回答：真实回答落在哪一格、写法分布、提醒条数是否还顶满、语气按信号定档和模型自评是否一致。
// 运行：node eval/v6_real.mjs [--v7|--v8]          只统计：node eval/v6_real.mjs --report [--v7|--v8]
//   --v8 只跑 eval/sonnet_gold.json 里的篇目（参照集）；--ids a,b,c 只跑指定几篇；--limit N 最多再跑 N 篇
//   --v8 有费用上限：按 token 估算超过 CAP_YUAN（默认 2.8）就停下（估算价：未命中缓存输入 2 元/百万，命中缓存 0.5，输出 3，偏保守）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const V = process.argv.includes("--v10") ? 10 : process.argv.includes("--v9") ? 9 : process.argv.includes("--v8") ? 8 : process.argv.includes("--v7") ? 7 : 6;
const gold = V >= 8 ? JSON.parse(readFileSync(join(here, "sonnet_gold.json"), "utf8")) : null;
const arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const onlyIds = arg("--ids") ? new Set(arg("--ids").split(",")) : null;
const rows = readFileSync(join(here, "testset_v6.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => (!gold || gold[r.id]) && (!onlyIds || onlyIds.has(r.id)));
const CAP = Number(process.env.CAP_YUAN || 2.8);
const yuan = (u) => (u ? ((u.prompt_cache_miss_tokens ?? u.prompt_tokens ?? 0) * 2 + (u.prompt_cache_hit_tokens || 0) * 0.5 + (u.completion_tokens || 0) * 3) / 1e6 : 0);
const outPath = join(here, "v" + V + (process.env.TAG || "") + "_real_results.json");
const out = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
const CONC = Number(process.env.CONC || 4);

if (!process.argv.includes("--report")) {
  let jobs = rows.filter((r) => !out[r.id]);
  if (arg("--limit")) jobs = jobs.slice(0, Number(arg("--limit")));
  let spent = Object.values(out).reduce((t, o) => t + yuan(o && o.usage), 0);
  console.log("待跑 " + jobs.length + " 篇；已花（估算）" + spent.toFixed(2) + " 元");
  let stop = false, done = 0;
  const worker = async () => {
    while (jobs.length && !stop) {
      if (V >= 8 && spent >= CAP) { stop = true; console.log("估算费用已到 " + spent.toFixed(2) + " 元，停止"); break; }
      const r = jobs.shift();
      const sents = split(r.text);
      if (sents.length < 2) { out[r.id] = { skip: "太短" }; continue; }
      for (let attempt = 0; attempt < 2; attempt++) {
        const t0 = Date.now();
        try {
          const res = await deepseek(buildPrompt(sents, process.env.NOQ ? "" : (r.question || ""), { v: V }), { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" });
          out[r.id] = { result: clean(parseJSON(res.text), sents.length, sents, { v: V }), n: sents.length, ms: Date.now() - t0, usage: res.usage };
          spent += yuan(res.usage);
          writeFileSync(outPath, JSON.stringify(out));
          break;
        } catch (e) {
          if (/402|Insufficient/.test(e.message)) { stop = true; console.log("余额不足，停止"); break; }
          if (attempt === 1) console.log("失败 " + r.id + "：" + e.message.slice(0, 60));
        }
      }
      done++; if (done % 10 === 0) console.log("已完成 " + done);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
}

// ---------- 统计 ----------
const CELL = { "平静": "平静", "中性": "平静", "激动": "激动" };
const pct = (a, b) => (b ? (100 * a / b).toFixed(0) + "%" : "-");
const tally = (xs) => xs.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});
const got = rows.map((r) => ({ r, x: out[r.id] && out[r.id].result, o: out[r.id] })).filter((z) => z.x);
const report = { 篇数: got.length + " / " + rows.length, 分组: {} };
const summarize = (zs) => {
  const xs = zs.map((z) => z.x);
  return {
    篇数: xs.length,
    落格: tally(xs.map((x) => CELL[x.tone] + "+" + x.reasoning)),
    看似理性占比: pct(xs.filter((x) => CELL[x.tone] === "平静" && x.reasoning === "偏颇").length, xs.length),
    论证扎实占比: pct(xs.filter((x) => x.reasoning === "扎实").length, xs.length),
    写法: tally(xs.map((x) => x.genre)),
    结论: tally(xs.map((x) => x.verdict)),
    提醒条数: tally(xs.map((x) => x.flags.length)),
    语气信号定档与模型自评同一行: pct(xs.filter((x) => CELL[x.tone] === CELL[x.tone_model]).length, xs.length),
    原话对不上丢掉的提醒: xs.reduce((s, x) => s + ((x.dropped && x.dropped.flags) || 0), 0),
    语气在两档之间: pct(xs.filter((x) => x.tone_split).length, xs.length),
    分项合成和模型自评论证一致: pct(xs.filter((x) => x.reasoning_model && x.reasoning_model === x.reasoning).length, xs.filter((x) => x.reasoning_model).length),
    用时中位秒: (() => { const m = zs.map((z) => z.o.ms).sort((a, b) => a - b); return m.length ? Math.round(m[m.length >> 1] / 1000) : null; })()
  };
};
report.全部 = summarize(got);
for (const g of [...new Set(rows.map((r) => r.group))]) report.分组[g] = summarize(got.filter((z) => z.r.group === g));
// 工作台人工挑的 5 篇“冷静但站不住”
report.工作台挑的5篇 = ["career-5", "career-1", "edu-12", "health-10", "career-12"].map((id) => {
  const x = out[id] && out[id].result;
  return x ? id + "：" + x.tone + "+" + x.reasoning + "，" + x.genre + "，提醒 " + x.flags.map((f) => f.kind).join("/") : id + "：没跑";
});
writeFileSync(join(here, "v" + V + (process.env.TAG || "") + "_real_report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
