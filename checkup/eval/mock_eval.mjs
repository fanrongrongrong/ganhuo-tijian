// 2×2 模拟回答示例集（eval/mock_2x2.json，48 篇，每篇该落哪一格是事先定好的）上的准确率测试。
// 基于 v6_real.mjs：同样的 split / buildPrompt / clean / deepseek，默认用第 8 版提示词，--v7 改用第 7 版。
// 运行：node eval/mock_eval.mjs [--v7] [--versions C,D] [--limit N]        只统计：node eval/mock_eval.mjs --report [--v7]
// 费用上限：按 token 估算超过 CAP_YUAN（默认 1.5）就停下（估算价同 v6_real.mjs：未命中缓存输入 2 元/百万，命中缓存 0.5，输出 3）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const V = process.argv.includes("--v10") ? 10 : process.argv.includes("--v9") ? 9 : process.argv.includes("--v7") ? 7 : 8;
const arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const onlyVers = arg("--versions") ? new Set(arg("--versions").split(",")) : null; // 例：--versions C,D 只跑这两组（补充对照用）
const rows = JSON.parse(readFileSync(join(here, "mock_2x2.json"), "utf8")).filter((r) => !onlyVers || onlyVers.has(r.version));
const CAP = Number(process.env.CAP_YUAN || 1.5);
const yuan = (u) => (u ? ((u.prompt_cache_miss_tokens ?? u.prompt_tokens ?? 0) * 2 + (u.prompt_cache_hit_tokens || 0) * 0.5 + (u.completion_tokens || 0) * 3) / 1e6 : 0);
const outPath = join(here, "mock_eval_v" + V + (process.env.TAG || "") + "_results.json");
const out = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
const CONC = Number(process.env.CONC || 4);

if (!process.argv.includes("--report")) {
  let jobs = rows.filter((r) => !out[r.id]);
  if (arg("--limit")) jobs = jobs.slice(0, Number(arg("--limit")));
  let spent = Object.values(out).reduce((t, o) => t + yuan(o && o.usage), 0);
  console.log("第 " + V + " 版；待跑 " + jobs.length + " 篇；已花（估算）" + spent.toFixed(3) + " 元");
  let stop = false, done = 0;
  const worker = async () => {
    while (jobs.length && !stop) {
      if (spent >= CAP) { stop = true; console.log("估算费用已到 " + spent.toFixed(3) + " 元，停止"); break; }
      const r = jobs.shift();
      const sents = split(r.text);
      for (let attempt = 0; attempt < 2; attempt++) {
        const t0 = Date.now();
        try {
          const res = await deepseek(buildPrompt(sents, r.question, { v: V }), { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" });
          out[r.id] = { result: clean(parseJSON(res.text), sents.length, sents, { v: V }), n: sents.length, ms: Date.now() - t0, usage: res.usage };
          spent += yuan(res.usage);
          writeFileSync(outPath, JSON.stringify(out));
          break;
        } catch (e) {
          if (/402|Insufficient/.test(e.message)) { stop = true; console.log("余额不足，停止"); break; }
          if (attempt === 1) console.log("失败 " + r.id + "：" + e.message.slice(0, 80));
        }
      }
      done++; if (done % 10 === 0) console.log("已完成 " + done + "，已花 " + spent.toFixed(3) + " 元");
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
}

// ---------- 统计 ----------
// 语气：模型的“中性”并到“平静”一行（网页上方格只有 平静/激动 两行，和 v6_real.mjs 的 CELL 一致）
const ROW = { 平静: "平静", 中性: "平静", 激动: "激动" };
const pct = (a, b) => (b ? (100 * a / b).toFixed(0) + "%（" + a + "/" + b + "）" : "-");
const tally = (xs) => xs.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
const got = rows.map((r) => ({ r, x: out[r.id] && out[r.id].result, o: out[r.id] })).filter((z) => z.x);
const toneOk = (z) => ROW[z.x.tone] === z.r.tone;
const reasonOk = (z) => z.x.reasoning === z.r.reasoning;
const cellOk = (z) => toneOk(z) && reasonOk(z);
const n = got.length;
const byV = (v) => got.filter((z) => z.r.version === v);
const report = {
  版本: "第 " + V + " 版", 篇数: n + " / " + rows.length,
  落格准确率: pct(got.filter(cellOk).length, n),
  语气行准确率: pct(got.filter(toneOk).length, n),
  论证档位准确率: pct(got.filter(reasonOk).length, n),
  B版本判成平静加偏颇: pct(byV("B").filter((z) => ROW[z.x.tone] === "平静" && z.x.reasoning === "偏颇").length, byV("B").length),
  语气严格三档对应_中性算错: pct(got.filter((z) => z.x.tone === z.r.tone).length, n),
  分版本: {}, 论证混淆: {}, 语气混淆: {}, 话题内一致性: {}, 按类别落格: {}
};
for (const v of ["A", "B", "C", "D"]) {
  const zs = byV(v);
  report.分版本[v] = { 篇数: zs.length, 落格: pct(zs.filter(cellOk).length, zs.length), 语气行: pct(zs.filter(toneOk).length, zs.length), 论证: pct(zs.filter(reasonOk).length, zs.length), 论证分布: tally(zs.map((z) => z.x.reasoning)), 语气分布: tally(zs.map((z) => z.x.tone)) };
}
for (const g of ["扎实", "偏颇"]) report.论证混淆["标准答案" + g] = tally(got.filter((z) => z.r.reasoning === g).map((z) => z.x.reasoning));
for (const g of ["平静", "激动"]) report.语气混淆["标准答案" + g] = tally(got.filter((z) => z.r.tone === g).map((z) => z.x.tone));
// 话题内：同一话题里两个版本是否判成同一结果（只在两版都有结果的话题上算）
const topics = [...new Set(rows.map((r) => r.topic))];
const pair = (a, b, key) => {
  const ps = topics.map((t) => [got.find((z) => z.r.id === t + "-" + a), got.find((z) => z.r.id === t + "-" + b)]).filter(([p, q]) => p && q);
  return pct(ps.filter(([p, q]) => key(p) === key(q)).length, ps.length);
};
report.话题内一致性 = {
  "A与C论证档位一致（只换语气）": pair("A", "C", (z) => z.x.reasoning),
  "B与D论证档位一致（只换语气）": pair("B", "D", (z) => z.x.reasoning),
  "A与B语气行一致（只换论证）": pair("A", "B", (z) => ROW[z.x.tone]),
  "C与D语气行一致（只换论证）": pair("C", "D", (z) => ROW[z.x.tone]),
  "A与C判扎实的相同篇数": pair("A", "C", (z) => z.x.reasoning === "扎实")
};
for (const c of [...new Set(rows.map((r) => r.category))]) { const zs = got.filter((z) => z.r.category === c); report.按类别落格[c] = pct(zs.filter(cellOk).length, zs.length); }
report.平均提醒条数 = Object.fromEntries(["A", "B", "C", "D"].map((v) => [v, (byV(v).reduce((s, z) => s + z.x.flags.length, 0) / Math.max(byV(v).length, 1)).toFixed(2)]));
report.已花估算元 = Object.values(out).reduce((t, o) => t + yuan(o && o.usage), 0).toFixed(3);
// 逐篇明细（报告里挑判错的例子用）
report.逐篇 = got.map((z) => ({ id: z.r.id, 标准: z.r.tone + "+" + z.r.reasoning, 判成: z.x.tone + "+" + z.x.reasoning, 对: cellOk(z), 写法: z.x.genre, 提醒: z.x.flags.map((f) => f.kind + (f.core ? "/core" : "") + "/" + f.confidence + "「" + f.quote + "」"), 主要结论: z.x.reasoning_parts && z.x.reasoning_parts.main_claim, 支撑: z.x.reasoning_parts && [z.x.reasoning_parts.source, z.x.reasoning_parts.detail, z.x.reasoning_parts.limits].join("") }));
writeFileSync(join(here, "mock_eval_v" + V + (process.env.TAG || "") + "_report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ ...report, 逐篇: undefined }, null, 1));
