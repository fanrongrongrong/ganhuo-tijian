// 演示数据：模型不可用（比如 DeepSeek 余额不足）时用它把界面跑通。所有演示结果都会带上 demo 标记，界面上会明说。
// 两种来源：
//   replay —— 回放 checkup/eval/ 里保存的真实体检结果（之前余额充足时由同一套提示词跑出来的），只读不改
//   rule   —— 不在评测样本里的内容，按关键词粗略生成的假数据，只用来看界面，结论不可信
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKUP } from "./config.mjs";
import { split } from "../../checkup/lib.mjs";

const read = (name) => { try { return JSON.parse(readFileSync(join(CHECKUP, "eval", name), "utf8")); } catch (e) { return null; } };
const set = read("batch_set.json") || [];
const results = read("batch_results_v4.json") || {};
// b3 这篇在 v4 里判成“激动”，在 v4b 里两次都判成“平静 + 偏颇”；演示用 v4b 的，好让首页有一篇落在“看似理性”那一格
const v4b = read("batch_results_v4b.json") || {};
if (v4b.b3) results.b3 = v4b.b3;
const tones = read("tone_results_v3.json") || {};

const norm = (sents) => sents.join("").replace(/\s+/g, "");
const byText = new Map(), byUrl = new Map(), toneByText = new Map();
for (const s of set) {
  const run = (results[s.id] || []).find((r) => r && r.result);
  if (run) { byText.set(norm(s.sents), run.result); const m = s.url.match(/answer\/(\d+)|\/p\/(\d+)/); if (m) byUrl.set(m[1] || m[2], { n: s.sents.length, result: run.result }); }
  const t = tones[s.id];
  if (t) {
    toneByText.set(norm(s.sents), { calm: t.calm && t.calm.text, hot: t.hot && t.hot.text });
    for (const k of ["calm", "hot"]) if (t[k] && t[k].text && t[k].result) byText.set(norm(split(t[k].text)), t[k].result);
  }
}

// 首页的示例：评测集里的三篇真实回答，分别落在方格的不同位置
const SAMPLE_IDS = [["b7", "真实回答"], ["b28", "真实回答"], ["b2", "真实回答"], ["b18", "真实回答"]];
export const samples = SAMPLE_IDS.map(([id, tag]) => { const s = set.find((x) => x.id === id); return s && { tag, question: s.question, url: s.url, voteup: s.voteup }; }).filter(Boolean);

// 把保存的结果还原成模型原始输出的样子（键的顺序和提示词要求的一致），这样演示时走的是和真实流式完全相同的解析路径
function toRaw(r) {
  return {
    summary: r.summary, verdict: r.verdict, verdict_reason: r.verdict_reason,
    labels: (r.labels || []).map((l) => l.type).join("|"),
    strengths: r.strengths || [], flags: r.flags || [], claims: r.claims || [], steps: r.steps || [],
    experience: r.experience || { count: 0, note: "" }, tone: r.tone, reasoning: r.reasoning, tone_note: r.tone_note
  };
}

function ruleCheck(sents) {
  const labels = sents.map((s) => {
    if (/太.{0,4}了[！!]|气死|恶心|可笑|呵呵|垃圾|无语|！{2,}|[!！]$/.test(s)) return "情绪";
    if (/我(去年|当时|那年|后来|曾经|之前|自己)|当时我/.test(s)) return "经历";
    if (/第一步|步骤|做法|可以试试|建议你|每天|先.{2,12}再/.test(s)) return "方法";
    if (/研究|数据显示|统计|报告|调查/.test(s) && /\d/.test(s)) return "事实";
    return "观点";
  });
  const flags = [], claims = [], strengths = [], steps = [];
  sents.forEach((s, k) => {
    const i = k + 1;
    if (flags.length < 4 && /所有|永远|从来|必然|绝对|全是|没有人|每个人都|一律/.test(s)) flags.push({ i, kind: "绝对化", charitable: "作者可能只是想强调多数情况", note: "用了全称或绝对的说法，没留例外", fix: "改成“多数情况下”，或给出依据", confidence: flags.length ? "中" : "高" });
    if (claims.length < 4 && /有研究|研究表明|数据显示|据说|统计|\d+(\.\d+)?\s*[%％万亿]/.test(s)) claims.push({ i, text: s.slice(0, 40), check: "没写出处，需要找到原始研究或数据" });
    if (strengths.length < 2 && labels[k] === "经历") strengths.push({ i, note: "给了自己的具体经历" });
    if (steps.length < 2 && labels[k] === "方法") steps.push({ from: [i], step: s.slice(0, 28) });
  });
  const emo = labels.filter((l) => l === "情绪").length;
  return {
    summary: "（演示数据）按关键词粗略判断，不是模型结论", verdict: steps.length ? "行动" : "收藏", verdict_reason: "演示数据，只用来看界面，请不要当真",
    labels: labels.join("|"), strengths, flags, claims, steps,
    experience: { count: labels.filter((l) => l === "经历").length, note: "" },
    tone: emo >= 2 || emo / sents.length > 0.15 ? "激动" : "平静", reasoning: flags.length >= 2 ? "偏颇" : flags.length ? "一般" : "扎实",
    tone_note: "演示数据：只数了关键词，没有真的判断论证。"
  };
}

export function demoCheck(sents, url) {
  let r = byText.get(norm(sents));
  if (!r && url) { const m = url.match(/answer\/(\d+)|\/p\/(\d+)/); const hit = m && byUrl.get(m[1] || m[2]); if (hit && hit.n === sents.length) r = hit.result; }
  return r ? { raw: toRaw(r), source: "replay" } : { raw: ruleCheck(sents), source: "rule" };
}

export function demoRetone(kind, sents) {
  const t = toneByText.get(norm(sents));
  if (t && t[kind]) return { text: t[kind], source: "replay" };
  const text = kind === "hot"
    ? sents.map((s, k) => (k % 3 === 0 ? "说真的，" : "") + s.replace(/[。.]$/, "！")).join("")
    : sents.map((s) => s.replace(/[!！]+/g, "。").replace(/垃圾|恶心|可笑|呵呵|无语|气死/g, "不太好")).join("");
  return { text, source: "rule" };
}

// 假的核对结论：只看证据片段和说法的字面重合，证据本身是真实搜到的
export function demoVerify(claim, evidence) {
  const grams = (s) => { const t = String(s).replace(/[^一-龥a-zA-Z0-9]/g, ""); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const c = grams(claim);
  const items = evidence.map((e, k) => {
    const g = grams((e.title || "") + (e.snippet || "")); let hit = 0; c.forEach((x) => { if (g.has(x)) hit++; });
    const ratio = c.size ? hit / c.size : 0;
    return { k: k + 1, stance: ratio >= 0.6 ? "支持" : ratio >= 0.35 ? "口径不同" : "无关", note: ratio >= 0.6 ? "片段里有和说法接近的表述" : ratio >= 0.35 ? "谈到了相关内容，但说法不完全一样" : "和这句说法关系不大" };
  });
  const sup = items.filter((x) => x.stance === "支持").length;
  return { items, verdict: sup ? "只有转述" : "没找到依据", summary: "（演示数据）只按字面重合粗略判断，不是模型结论。", better: "证据不足，不建议直接引用" };
}

// 模拟流式：把一段文字分小块吐出来
export async function simulate(text, onText, { seconds = 9, gap = 40 } = {}) {
  const chunk = Math.max(3, Math.ceil(text.length / (seconds * 1000 / gap)));
  for (let i = chunk; i < text.length; i += chunk) { onText(text.slice(0, i)); await new Promise((ok) => setTimeout(ok, gap)); }
  onText(text);
  return text;
}
