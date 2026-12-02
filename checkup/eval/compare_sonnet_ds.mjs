// 对比 Claude Sonnet（由 Sonnet 会话亲自读原文、按第 6 版提示词判断）和 DeepSeek 在同一批真实回答上的体检结果。
// 只统计两边都有结果的篇目。运行：node eval/compare_sonnet_ds.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const sn = load("sonnet_v6_results.json");
const ds = load("v6_real_results.json");
const rows = readFileSync(join(here, "testset_v6.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

const CELL = { "平静": "平静", "中性": "平静", "激动": "激动" };
const WORKBENCH = ["career-5", "career-1", "edu-12", "health-10", "career-12"];
const pct = (a, b) => (b ? (100 * a / b).toFixed(0) + "%（" + a + "/" + b + "）" : "-");
const tally = (xs) => xs.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
const cell = (x) => CELL[x.tone] + "+" + x.reasoning;

const ids = rows.map((r) => r.id).filter((id) => sn[id] && sn[id].result && ds[id] && ds[id].result);
const pairs = ids.map((id) => ({ id, s: sn[id].result, d: ds[id].result, row: rows.find((r) => r.id === id) }));
const out = { 共同篇数: pairs.length };

// 一致率
out.落格一致率 = pct(pairs.filter((p) => cell(p.s) === cell(p.d)).length, pairs.length);
out.语气行一致率 = pct(pairs.filter((p) => CELL[p.s.tone] === CELL[p.d.tone]).length, pairs.length);
out.论证档位一致率 = pct(pairs.filter((p) => p.s.reasoning === p.d.reasoning).length, pairs.length);
out.写法一致率 = pct(pairs.filter((p) => p.s.genre === p.d.genre).length, pairs.length);
out.结论一致率 = pct(pairs.filter((p) => p.s.verdict === p.d.verdict).length, pairs.length);

// 提醒落在同一句
const sameSent = (a, b) => a.flags.some((f) => b.flags.some((g) => g.i === f.i));
const both = pairs.filter((p) => p.s.flags.length && p.d.flags.length);
out.提醒 = {
  两边都有提醒的篇数: both.length,
  两边至少一条落在同一句: pct(both.filter((p) => sameSent(p.s, p.d)).length, both.length),
  Sonnet的提醒中_DeepSeek在同一句也提醒了: pct(pairs.reduce((n, p) => n + p.s.flags.filter((f) => p.d.flags.some((g) => g.i === f.i)).length, 0), pairs.reduce((n, p) => n + p.s.flags.length, 0)),
  DeepSeek的提醒中_Sonnet在同一句也提醒了: pct(pairs.reduce((n, p) => n + p.d.flags.filter((f) => p.s.flags.some((g) => g.i === f.i)).length, 0), pairs.reduce((n, p) => n + p.d.flags.length, 0)),
  同一句时谬误种类也相同: pct(pairs.reduce((n, p) => n + p.s.flags.filter((f) => p.d.flags.some((g) => g.i === f.i && g.kind === f.kind)).length, 0), pairs.reduce((n, p) => n + p.s.flags.filter((f) => p.d.flags.some((g) => g.i === f.i)).length, 0)),
  只有Sonnet有提醒的篇数: pairs.filter((p) => p.s.flags.length && !p.d.flags.length).length,
  只有DeepSeek有提醒的篇数: pairs.filter((p) => !p.s.flags.length && p.d.flags.length).length,
  都没有提醒的篇数: pairs.filter((p) => !p.s.flags.length && !p.d.flags.length).length
};

// 各自分布
const summarize = (xs) => ({
  落格: sortObj(tally(xs.map(cell))),
  语气行: tally(xs.map((x) => CELL[x.tone])),
  看似理性占比: pct(xs.filter((x) => CELL[x.tone] === "平静" && x.reasoning === "偏颇").length, xs.length),
  偏颇占比: pct(xs.filter((x) => x.reasoning === "偏颇").length, xs.length),
  扎实占比: pct(xs.filter((x) => x.reasoning === "扎实").length, xs.length),
  激动占比: pct(xs.filter((x) => CELL[x.tone] === "激动").length, xs.length),
  写法: sortObj(tally(xs.map((x) => x.genre))),
  结论: tally(xs.map((x) => x.verdict)),
  提醒条数: tally(xs.map((x) => x.flags.length)),
  提醒种类: sortObj(tally(xs.flatMap((x) => x.flags.map((f) => f.kind)))),
  语气_信号定档与模型自评同一行: pct(xs.filter((x) => CELL[x.tone] === CELL[x.tone_model]).length, xs.length),
  原话对不上被丢掉的提醒: xs.reduce((n, x) => n + ((x.dropped && x.dropped.flags) || 0), 0)
});
out.Sonnet = summarize(pairs.map((p) => p.s));
out.DeepSeek = summarize(pairs.map((p) => p.d));

// 工作台人工挑的 5 篇“冷静但站不住”
out.工作台5篇 = Object.fromEntries(WORKBENCH.map((id) => {
  const p = pairs.find((q) => q.id === id);
  if (!p) return [id, "两边没有同时有结果"];
  const f = (x) => cell(x) + "｜" + x.genre + "｜结论" + x.verdict + "｜提醒" + x.flags.length + "条" + (x.flags.length ? "(" + x.flags.map((g) => g.i + "句" + g.kind).join("、") + ")" : "");
  return [id, { Sonnet: f(p.s), DeepSeek: f(p.d) }];
}));

// 分组落格
const groups = {};
for (const p of pairs) (groups[p.row.group] = groups[p.row.group] || []).push(p);
out.分组 = Object.fromEntries(Object.entries(groups).map(([g, ps]) => [g, {
  篇数: ps.length,
  Sonnet落格: sortObj(tally(ps.map((p) => cell(p.s)))),
  DeepSeek落格: sortObj(tally(ps.map((p) => cell(p.d))))
}]));

// 两边判断不同的篇目（供挑例子）
out.论证档位不同的篇目 = pairs.filter((p) => p.s.reasoning !== p.d.reasoning).map((p) => p.id + "：Sonnet " + p.s.reasoning + " / DeepSeek " + p.d.reasoning);

console.log(JSON.stringify(out, null, 1));
