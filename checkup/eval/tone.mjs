// 语气控制变量测试：同一篇回答改写成“平静版”和“激动版”（论点、论据、事实不变），分别体检。
// 如果只改语气就让“论证质量”或“非情绪类提醒”大变，说明体检在看语气而不是看论证。
// 运行：node eval/tone.mjs [--n 8]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const N = Number(process.argv[process.argv.indexOf("--n") + 1] || 8);
const set = JSON.parse(readFileSync(join(here, "batch_set.json"), "utf8")).filter((s) => s.sents.length >= 12).slice(0, N);
const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1] : "v2";
const outPath = join(here, TAG === "v2" ? "tone_results.json" : "tone_results_" + TAG + ".json");
const out = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
const opt = { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" };

const REWRITE = {
  calm: "把下面这段文字改写得语气平静、克制、礼貌：删掉辱骂、嘲讽、感叹和情绪词，但每一个论点、论据、例子、数字和结论都必须保留，不能新增或删除任何观点，不能加入新的证据或来源，也不能把绝对的说法改得更谨慎。",
  hot: "把下面这段文字改写得语气激动、带情绪：可以加入感叹、反问、口语化的情绪词，但每一个论点、论据、例子、数字和结论都必须保留，不能新增或删除任何观点，不能加入新的证据，也不能把说法改得更绝对。"
};

async function rewrite(kind, text) {
  const p = REWRITE[kind] + "\n只输出改写后的正文，不要任何说明。\n\n正文：\n" + text;
  const r = await fetchText(p);
  return r.trim();
}
async function fetchText(prompt) {
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + opt.key },
    body: JSON.stringify({ model: opt.model, temperature: 0.3, messages: [{ role: "user", content: prompt }] })
  });
  if (!res.ok) throw new Error("改写失败 " + res.status);
  return (await res.json()).choices[0].message.content;
}
async function check(text, q) {
  const sents = split(text);
  const r = await deepseek(buildPrompt(sents, q), opt);
  return { n: sents.length, result: clean(parseJSON(r.text), sents.length) };
}

for (const s of set) {
  if (out[s.id]) continue;
  const orig = s.sents.join("");
  process.stdout.write(s.id + " 改写中… ");
  const old = TAG !== "v2" && existsSync(join(here, "tone_results.json")) ? JSON.parse(readFileSync(join(here, "tone_results.json"), "utf8"))[s.id] : null;
  const [calmText, hotText] = old ? [old.calm.text, old.hot.text] : await Promise.all([rewrite("calm", orig), rewrite("hot", orig)]);
  process.stdout.write("体检中… ");
  const [o, c, h] = await Promise.all([check(orig, s.question), check(calmText, s.question), check(hotText, s.question)]);
  out[s.id] = { question: s.question, orig: o, calm: { ...c, text: calmText }, hot: { ...h, text: hotText } };
  writeFileSync(outPath, JSON.stringify(out, null, 1));
  console.log("完成");
}

const EMO = new Set(["情绪煽动"]);
const sum = (r) => {
  const n = r.n || 1, labels = r.result.labels.map((l) => l.type);
  return {
    emo: labels.filter((t) => t === "情绪").length / n,
    argFlags: r.result.flags.filter((f) => !EMO.has(f.kind)).length,
    emoFlags: r.result.flags.filter((f) => EMO.has(f.kind)).length,
    claims: r.result.claims.length, reasoning: r.result.reasoning, tone: r.result.tone, verdict: r.result.verdict
  };
};
const rows = Object.entries(out).map(([id, x]) => {
  const o = sum(x.orig), c = sum(x.calm), h = sum(x.hot);
  return {
    id, q: x.question.slice(0, 14),
    "情绪句占比 平静/原文/激动": [c.emo, o.emo, h.emo].map((v) => Math.round(v * 100) + "%").join(" / "),
    "论证质量 平静/原文/激动": [c.reasoning, o.reasoning, h.reasoning].join(" / "),
    "论证类提醒数": [c.argFlags, o.argFlags, h.argFlags].join(" / "),
    "情绪煽动提醒数": [c.emoFlags, o.emoFlags, h.emoFlags].join(" / "),
    "结论": [c.verdict, o.verdict, h.verdict].join(" / ")
  };
});
console.table(rows);
const rank = { "扎实": 2, "一般": 1, "偏颇": 0 };
let shift = 0, cnt = 0;
for (const x of Object.values(out)) { cnt++; shift += (rank[x.calm.result.reasoning] ?? 1) - (rank[x.hot.result.reasoning] ?? 1); }
console.log("平静版比激动版的论证质量平均高 " + (shift / cnt).toFixed(2) + " 档（0 表示只看论证、不受语气影响）");
writeFileSync(join(here, "tone_report_" + TAG + ".json"), JSON.stringify(rows, null, 1));
