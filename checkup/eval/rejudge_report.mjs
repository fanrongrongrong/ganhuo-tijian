// 参照有没有“漂”：一位全新的 Sonnet 评委盲判 40 篇（20 篇来自原来的 96 篇、20 篇来自 12-03 的新留出集，打乱后匿名），
// 分别和原参照（sonnet_gold / holdout_v1_gold）、工具（第 9 版判三次取中间档）比一致率。
// 运行：node eval/rejudge_report.mjs
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
const J = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const key = J("rejudge_key.json"), fresh = J("rejudge_gold.json");
const oldGold = J("sonnet_gold.json"), newGold = J("holdout_v1_gold.json");
// 工具在旧题上的结果：第 9 版三轮（和方法页 78% 同一口径的“三次取中间档”结果）；新题：holdout_v1_results.json
// 方法页的 78% 是第 9 版三轮（v9、v9r2、v9r3）各判一次后取中间档，这里用同一口径
const ORDER = ["扎实", "一般", "偏颇"], rounds = ["v9_real_results.json", "v9r2_real_results.json", "v9r3_real_results.json"].map(J), oldTool = {};
for (const id of Object.keys(rounds[0])) { const xs = rounds.map((r) => r[id] && r[id].result && r[id].result.reasoning).filter((x) => ORDER.includes(x)); if (xs.length === 3) oldTool[id] = { reasoning: xs.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[1] }; }
const newTool = J("holdout_v1_results.json");
const lvl = (x) => (x && (x.reasoning || (x.result && x.result.reasoning))) || null;
const pct = (a, n) => (n ? a + "/" + n + "（" + Math.round((a / n) * 100) + "%）" : "-");
for (const set of ["old", "new"]) {
  const rows = key.filter((k) => k.set === set && fresh[k.blind] && fresh[k.blind].reasoning !== "不评");
  const gold = set === "old" ? oldGold : newGold, tool = set === "old" ? oldTool : newTool;
  let fg = 0, ft = 0, gt = 0, nt = 0, n = 0; const dist = { 新评委: {}, 原参照: {}, 工具: {} };
  for (const k of rows) {
    const f = fresh[k.blind].reasoning, g = lvl(gold[k.id]), t = lvl(tool[k.id]);
    if (!g) continue; n++;
    dist.新评委[f] = (dist.新评委[f] || 0) + 1; dist.原参照[g] = (dist.原参照[g] || 0) + 1;
    fg += f === g;
    if (t) { nt++; ft += f === t; gt += g === t; dist.工具[t] = (dist.工具[t] || 0) + 1; }
  }
  console.log("\n== " + (set === "old" ? "原来那 96 篇里抽的 20 篇" : "新留出集里抽的 20 篇") + "：" + n + " 篇 ==");
  console.log("新评委 vs 原参照", pct(fg, n), "| 新评委 vs 工具", pct(ft, nt), "| 原参照 vs 工具", pct(gt, nt));
  console.log("分布", JSON.stringify(dist));
}
