// 统计批量评测结果，并导出人工核对表。运行：node eval/metrics.mjs [--tag v2]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1] : "v2";
const set = JSON.parse(readFileSync(join(here, "batch_set.json"), "utf8"));
const res = JSON.parse(readFileSync(join(here, "batch_results_" + TAG + ".json"), "utf8"));
const ok = set.filter((s) => res[s.id] && res[s.id][0]?.result && res[s.id][1]?.result);
const pct = (a, b) => b ? (a / b * 100).toFixed(0) + "%" : "-";
const count = (arr) => arr.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});

// 1 稳定性
let vSame = 0, rSame = 0, labSame = 0, labN = 0, fOverlap = 0, fUnion = 0, cOverlap = 0, cUnion = 0;
for (const s of ok) {
  const [a, b] = res[s.id].map((x) => x.result);
  if (a.verdict === b.verdict) vSame++;
  if (a.reasoning === b.reasoning) rSame++;
  a.labels.forEach((l, k) => { labN++; if (l.type === b.labels[k].type) labSame++; });
  const fa = new Set(a.flags.map((f) => f.i)), fb = new Set(b.flags.map((f) => f.i));
  fOverlap += [...fa].filter((i) => fb.has(i)).length; fUnion += new Set([...fa, ...fb]).size;
  const ca = new Set(a.claims.map((f) => f.i)), cb = new Set(b.claims.map((f) => f.i));
  cOverlap += [...ca].filter((i) => cb.has(i)).length; cUnion += new Set([...ca, ...cb]).size;
}

// 2 偏向：只看第一次运行
const first = ok.map((s) => ({ s, r: res[s.id][0].result }));
const verdicts = count(first.map((x) => x.r.verdict));
const reasoning = count(first.map((x) => x.r.reasoning));
const flagKinds = count(first.flatMap((x) => x.r.flags.map((f) => f.kind)));
const sentTotal = first.reduce((n, x) => n + x.s.sents.length, 0);
const flagTotal = first.reduce((n, x) => n + x.r.flags.length, 0);
const withFlag = first.filter((x) => x.r.flags.length > 0).length;
// 被提醒的句子是什么类型：如果大量是“经历”，说明在挑个人经历的毛病
const flaggedTypes = count(first.flatMap((x) => x.r.flags.map((f) => x.r.labels[f.i - 1]?.type || "?")));

// 3 是否只是跟着赞同数走
const byVote = { 高赞: [], 中赞: [], 低赞: [] };
const sorted = [...first].sort((a, b) => b.s.voteup - a.s.voteup);
sorted.forEach((x, k) => byVote[k < sorted.length / 3 ? "高赞" : k < sorted.length * 2 / 3 ? "中赞" : "低赞"].push(x));
const voteRows = Object.entries(byVote).map(([k, xs]) => ({ 分组: k, 篇数: xs.length, 赞同中位: xs.map((x) => x.s.voteup).sort((a, b) => a - b)[Math.floor(xs.length / 2)], 偏颇: pct(xs.filter((x) => x.r.reasoning === "偏颇").length, xs.length), 不必收藏: pct(xs.filter((x) => x.r.verdict === "不必收藏").length, xs.length), 每十句提醒: (xs.reduce((n, x) => n + x.r.flags.length, 0) / xs.reduce((n, x) => n + x.s.sents.length, 0) * 10).toFixed(1) }));

// 4 实用：行动步骤
const steps = first.flatMap((x) => x.r.steps.map((t) => t.step));
const vague = steps.filter((t) => /多(思考|学习|阅读|输出)|保持|注意|学会|尝试一下|提高|培养|调整心态|理性看待/.test(t) && !/\d|先|再|打开|写下|设|删|导出|搜索|问自己|列出/.test(t));
const methodHeavy = first.filter((x) => x.r.labels.filter((l) => l.type === "方法").length >= 3);
const methodWithSteps = methodHeavy.filter((x) => x.r.steps.length > 0).length;

// 5 速度和用量
const runs = ok.flatMap((s) => res[s.id]);
const ms = runs.map((x) => x.ms).sort((a, b) => a - b);
const tok = runs.reduce((u, x) => (u.p += x.usage?.prompt_tokens || 0, u.c += x.usage?.completion_tokens || 0, u), { p: 0, c: 0 });

const report = {
  样本: ok.length + " 篇（共 " + sentTotal + " 句），每篇跑两次",
  稳定性: { 结论两次相同: pct(vSame, ok.length), 论证质量两次相同: pct(rSame, ok.length), 逐句类型两次相同: pct(labSame, labN), 提醒位置重合: pct(fOverlap, fUnion), 待核对说法重合: pct(cOverlap, cUnion) },
  偏向: { 结论分布: verdicts, 论证质量分布: reasoning, 至少一条提醒的篇数: pct(withFlag, ok.length), 每十句提醒数: (flagTotal / sentTotal * 10).toFixed(1), 提醒类型: flagKinds, 被提醒句子的类型: flaggedTypes },
  按赞同数分组: voteRows,
  实用: { 行动步骤总数: steps.length, 空泛步骤: vague.length + "（" + pct(vague.length, steps.length) + "）", 方法类回答给出步骤: methodWithSteps + "/" + methodHeavy.length, 空泛示例: vague.slice(0, 5) },
  速度: { 中位秒数: (ms[Math.floor(ms.length / 2)] / 1000).toFixed(0), 最慢秒数: (ms[ms.length - 1] / 1000).toFixed(0), 输入tokens: tok.p, 输出tokens: tok.c }
};
console.log(JSON.stringify(report, null, 1));
writeFileSync(join(here, "metrics_" + TAG + ".json"), JSON.stringify(report, null, 1));

// 人工核对表
const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
const head = ["编号", "问题", "链接", "赞同", "体检结论", "结论理由", "论证质量", "提醒1", "提醒2", "提醒3", "行动步骤", "结论对吗(对/不对/说不清)", "成立的提醒几条", "步骤有用吗(有/没有/无步骤)", "漏掉了什么或不公平的地方"];
const lines = [head.map(esc).join(",")];
for (const { s, r } of first) {
  const fl = r.flags.slice(0, 3).map((f) => f.kind + "：" + f.note + "【原句】" + (s.sents[f.i - 1] || "").slice(0, 60));
  lines.push([s.id, s.question, s.url, s.voteup, r.verdict, r.verdict_reason, r.reasoning, fl[0], fl[1], fl[2], r.steps.map((t) => t.step).join(" / "), "", "", "", ""].map(esc).join(","));
}
writeFileSync(join(here, "..", "人工核对表_" + TAG + ".csv"), "﻿" + lines.join("\n"));
console.log("人工核对表已导出：人工核对表_" + TAG + ".csv");
