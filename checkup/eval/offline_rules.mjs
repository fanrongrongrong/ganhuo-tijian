// 离线调规则（不花钱）：用 DeepSeek 第 7 版已存的 tone_model / tone_signals / reasoning_model / reasoning_parts / flags 重算档位，
// 和 eval/sonnet_gold.json（Sonnet 读后判的参照答案，不是人工标准答案）比。
// 前 62 篇是前一个会话判的（当调参集 dev），后 41 篇是本会话判的、先判后看 DeepSeek 结果（当留出集 test）。
// 运行：node eval/offline_rules.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const gold = load("sonnet_gold.json"), sn = load("sonnet_v6_results.json"), v7 = load("v7_real_results.json");
const all = Object.keys(gold), dev = all.filter((i) => sn[i]), test = all.filter((i) => !sn[i]);
const X = (id) => v7[id].result;
const row = (t) => (t === "激动" ? "激动" : "平静");
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const nh = (x) => x.flags.filter((f) => f.confidence === "高").length;
const nm = (x) => x.flags.filter((f) => f.confidence === "中").length;
const strong = (x) => x.tone_signals.filter((s) => s.type === "贬损嘲讽").length;

// 语气候选（只看语气行：平静/中性 → 平静，激动 → 激动）
const TONE = {
  "T0 第7版现行（信号密度和自评交叉）": (x) => row(x.tone),
  "T1 只用模型自评": (x) => row(x.tone_model),
  "T2 自评激动且至少有 1 处信号": (x) => (x.tone_model === "激动" && x.tone_signals.length >= 1 ? "激动" : "平静"),
  "T3 自评激动，或自评中性且贬损嘲讽 ≥2": (x) => (x.tone_model === "激动" || (x.tone_model === "中性" && strong(x) >= 2) ? "激动" : "平静"),
  "T4 自评激动且（贬损嘲讽 ≥1 或信号 ≥3）": (x) => (x.tone_model === "激动" && (strong(x) >= 1 || x.tone_signals.length >= 3) ? "激动" : "平静"),
  "T5 自评激动，或自评中性且信号 ≥4": (x) => (x.tone_model === "激动" || (x.tone_model === "中性" && x.tone_signals.length >= 4) ? "激动" : "平静"),
  "T6 自评激动且信号 ≥2": (x) => (x.tone_model === "激动" && x.tone_signals.length >= 2 ? "激动" : "平静")
};
// 论证候选
const P = (x) => x.reasoning_parts;
const solid = (x) => nh(x) === 0 && nm(x) <= 2 && P(x).has_reason === "是" && P(x).reason_ok === "是";
export const RULE_A = (x) => (x.reasoning === "偏颇" || nh(x) >= 2 ? "偏颇" : solid(x) ? "扎实" : "一般");
const REAS = {
  "R0 第7版现行（四问合成）": (x) => x.reasoning,
  "R1 只用模型自评档": (x) => x.reasoning_model,
  "R2 现行 + 高置信提醒 ≥2 即偏颇": (x) => (x.reasoning === "偏颇" || nh(x) >= 2 ? "偏颇" : x.reasoning),
  "R3 现行 + 高 ≥1 且 enough≠是 且 limits=否": (x) => (x.reasoning === "偏颇" || (nh(x) >= 1 && P(x).enough !== "是" && P(x).limits === "否") ? "偏颇" : x.reasoning),
  "R5 R2 + 放宽“扎实”（无高、中≤2、有理由且理由可靠）": RULE_A,
  "R6 偏颇=自评偏颇或高≥2；扎实同 R5": (x) => (x.reasoning_model === "偏颇" || nh(x) >= 2 ? "偏颇" : solid(x) ? "扎实" : "一般"),
  "R8 偏颇=（合成偏颇且高≥1）或高≥2；扎实同 R5": (x) => ((x.reasoning === "偏颇" && nh(x) >= 1) || nh(x) >= 2 ? "偏颇" : solid(x) ? "扎实" : "一般")
};

const sets = [["调参集 62 篇", dev], ["留出集 41 篇", test], ["全部 103 篇", all]];
console.log("# 语气行一致率（%，对参照的 tone_row）");
console.log(["候选", ...sets.map((s) => s[0]), "全部篇里算成“激动”的占比（参照 " + pct(all.filter((i) => gold[i].tone_row === "激动").length, all.length) + "%）"].join(" | "));
for (const [k, f] of Object.entries(TONE)) console.log([k, ...sets.map(([, ids]) => pct(ids.filter((i) => f(X(i)) === gold[i].tone_row).length, ids.length)), pct(all.filter((i) => f(X(i)) === "激动").length, all.length)].join(" | "));
console.log("\n# 论证档位一致率（%，不含调侃玩笑篇）和“扎实”命中");
const nj = (ids) => ids.filter((i) => !gold[i].joke);
console.log(["候选", ...sets.map((s) => s[0]), "判扎实篇数/命中/参照扎实篇数（全部）", "判偏颇篇数/命中/参照偏颇篇数（全部）"].join(" | "));
for (const [k, f] of Object.entries(REAS)) {
  const a = nj(all), z = a.filter((i) => f(X(i)) === "扎实"), p = a.filter((i) => f(X(i)) === "偏颇");
  console.log([k, ...sets.map(([, ids]) => pct(nj(ids).filter((i) => f(X(i)) === gold[i].reasoning).length, nj(ids).length)), z.length + "/" + z.filter((i) => gold[i].reasoning === "扎实").length + "/" + a.filter((i) => gold[i].reasoning === "扎实").length, p.length + "/" + p.filter((i) => gold[i].reasoning === "偏颇").length + "/" + a.filter((i) => gold[i].reasoning === "偏颇").length].join(" | "));
}
// 网格：偏颇/扎实阈值（一共 72 个组合），只看调参集最好的几个在留出集上怎么样
const res = [];
const acc = (ids, f) => pct(nj(ids).filter((i) => f(X(i)) === gold[i].reasoning).length, nj(ids).length);
for (const a of [0, 1, 2]) for (const b of [2, 3, 99]) for (const c of [0, 1, 2, 3]) for (const d of ["any", "enough!=否", "enough 非否且 limits 非否"]) for (const um of [0, 1]) {
  const f = (x) => {
    const p = P(x);
    if ((x.reasoning === "偏颇" && nh(x) >= a) || nh(x) >= b || (um && x.reasoning_model === "偏颇" && nh(x) >= 1)) return "偏颇";
    const okd = d === "any" ? true : d === "enough!=否" ? p.enough !== "否" : p.enough !== "否" && p.limits !== "否";
    if (nh(x) === 0 && nm(x) <= c && p.has_reason === "是" && p.reason_ok === "是" && okd) return "扎实";
    return "一般";
  };
  res.push({ a, b, c, d, um, dev: acc(dev, f), test: acc(test, f), all: acc(all, f) });
}
res.sort((x, y) => y.dev - x.dev || y.all - x.all);
console.log("\n# 网格 72 组合：调参集最好的 3 个 → " + res.slice(0, 3).map((r) => "dev " + r.dev + " / test " + r.test).join("；") + "；72 组合在全部 103 篇上的论证一致率范围 " + Math.min(...res.map((r) => r.all)) + "–" + Math.max(...res.map((r) => r.all)) + "（第 7 版现行 " + acc(all, REAS["R0 第7版现行（四问合成）"]) + "）");
