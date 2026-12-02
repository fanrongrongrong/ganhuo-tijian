// 多次判断取共识：同一篇让模型独立判几次，把几次的结果合成一份。
// 合并规则都是死规则，不再问模型：
//   句子类型：每句取多数。
//   论证质量：取中间值（三次里有两次相同就是它；三次都不同取居中的那一档）。合并后不再按提醒重算（见 merge() 末尾）。
//   语气：取中间值。每一次的语气档位已经由 lib.mjs 按当时那一版的规则定好了，这里不再自己另算，免得和 lib 的规则走岔。
//   情绪信号（展示用）：按“哪一句 + 哪一类”对齐，至少两次都列出的才保留。
//   写法（genre）：取多数。夹带推广（ads）：同一句至少两次指出才保留。
//   结论：取多数；都不同就用第一次的。
//   论证提醒：按句子对齐。至少两次都指出同一句，才算“把握高”；只有一次指出的降为“把握一般”（页面上默认折叠）。
//   其余文字（概括、理由、亮点、待核对说法、行动）：取和共识最一致的那一次的原文，不拼接。
// 合并后再过一遍 lib.mjs 的 clean()，让它的一致性规则（偏颇必须有把握高的提醒等）照常生效。
import { clean } from "../../checkup/lib.mjs";

const TONES = ["平静", "中性", "激动"], LEVELS = ["扎实", "一般", "偏颇"];
const count = (xs) => xs.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});
const top = (xs) => Object.entries(count(xs)).sort((a, b) => b[1] - a[1])[0];
// 有序档位取中间值；只有两次且不同时取较轻的一档（“偏颇”“激动”需要有共识才给）
function median(xs, order) {
  const idx = xs.map((x) => order.indexOf(x)).filter((i) => i >= 0).sort((a, b) => a - b);
  if (!idx.length) return order[1];
  return order[idx[Math.floor((idx.length - 1) / 2)]];
}

export function merge(runs, n, opts = {}) {
  if (runs.length === 1) return { ...runs[0], votes: 1 };
  const reasoning = median(runs.map((r) => r.reasoning), LEVELS);
  let tone = median(runs.map((r) => r.tone), TONES), signals = null;
  if (runs.every((r) => Array.isArray(r.tone_signals))) {
    const seen = new Map();
    runs.forEach((r) => { const mine = new Set(); r.tone_signals.forEach((s) => { const key = s.i + "|" + s.type; if (mine.has(key)) return; mine.add(key); (seen.get(key) || seen.set(key, []).get(key)).push(s); }); });
    signals = [...seen.values()].filter((list) => list.length >= 2).map((list) => ({ ...list[0], agree: list.length })).sort((a, b) => a.i - b.i);
  }
  const v = top(runs.map((r) => r.verdict)), verdict = v[1] >= 2 ? v[0] : runs[0].verdict;
  // 和共识最一致的那一次，作为文字部分的底稿
  const score = (r) => (r.reasoning === reasoning ? 2 : 0) + (r.tone === tone ? 1 : 0) + (r.verdict === verdict ? 1 : 0);
  const base = runs.reduce((best, r) => (score(r) > score(best) ? r : best), runs[0]);

  const labels = Array.from({ length: n }, (_, k) => { const t = top(runs.map((r) => (r.labels[k] || {}).type || "其他")); return t[1] >= 2 ? t[0] : (base.labels[k] || {}).type || "其他"; });

  const bySent = new Map();
  runs.forEach((r) => { const seen = new Set(); r.flags.forEach((f) => { if (seen.has(f.i)) return; seen.add(f.i); (bySent.get(f.i) || bySent.set(f.i, []).get(f.i)).push({ f, own: r === base }); }); });
  const flags = [...bySent.entries()].sort((a, b) => a[0] - b[0]).map(([i, list]) => {
    const pick = (list.find((x) => x.own) || list[0]).f, kind = top(list.map((x) => x.f.kind));
    const chosen = kind[1] >= 2 && kind[0] !== pick.kind ? list.find((x) => x.f.kind === kind[0]).f : pick;
    return { ...chosen, i, confidence: list.length >= 2 ? "高" : "中", agree: list.length };
  });
  // clean() 最多留 12 条：先保证有共识的都留下
  const kept = [...flags.filter((f) => f.agree >= 2), ...flags.filter((f) => f.agree < 2)].slice(0, 12).sort((a, b) => a.i - b.i);

  const g = top(runs.map((r) => r.genre || "")), genre = g[1] >= 2 ? g[0] : base.genre;
  let ads = null;
  if (runs.some((r) => Array.isArray(r.ads))) {
    const seenAd = new Map();
    runs.forEach((r) => { const mine = new Set(); (r.ads || []).forEach((a) => { if (mine.has(a.i)) return; mine.add(a.i); (seenAd.get(a.i) || seenAd.set(a.i, []).get(a.i)).push(a); }); });
    ads = [...seenAd.values()].filter((list) => list.length >= 2).map((list) => list[0]).sort((a, b) => a.i - b.i);
  }
  // 交回 lib 的 clean()：flags 里的 core 要还原成它认的“是 / 否”
  const raw = { ...base, labels: labels.join("|"), flags: kept.map((f) => ("core" in f ? { ...f, core: f.core ? "是" : "否" } : f)), tone, reasoning, verdict, genre, ...(signals ? { tone_signals: signals } : {}), ...(ads ? { ads } : {}) };
  const out = clean(raw, n, undefined, opts);
  // 档位用几次各自档位的中间值，不用 clean() 按合并后的提醒重算的结果（2026-11-21 评测对话）。
  // 原因：合并时“两次指出同一句”就算把握高，而“打在核心上 + 把握高”在 clean() 里直接判偏颇，三次合并后偏颇泛滥
  // （Sonnet 参照 96 篇：偏颇 63 篇，参照只有 33 篇；论证一致 53%）。取中间值后论证一致 78%，见 checkup/eval/v9/NIGHT_LOG.md。
  if (out.reasoning !== "不评") {
    out.reasoning = reasoning;
    // 页面上“偏颇”要有一条把握高的提醒撑着：几次里本来就判了“核心 + 把握高”的那几句，标成把握高
    if (reasoning === "偏颇" && !out.flags.some((f) => f.confidence === "高"))
      out.flags.forEach((f) => { if (runs.some((r) => r.flags.some((g) => g.i === f.i && g.core && g.confidence === "高"))) f.confidence = "高"; });
    // 和 lib 的第 9 版规则一致：结构检查查出问题时不给“扎实”
    if (out.reasoning === "扎实" && out.structure && Object.values(out.structure).includes("否")) out.reasoning = "一般";
    out.caution = out.reasoning === "偏颇" && out.verdict !== "不必收藏";
  }
  const drops = runs.map((r) => r.dropped).filter(Boolean);
  if (drops.length) out.dropped = { flags: drops.reduce((a, d) => a + d.flags, 0), signals: drops.reduce((a, d) => a + d.signals, 0) };
  out.flags.forEach((f, k) => { f.agree = kept[k] ? kept[k].agree : 1; });
  out.votes = runs.length;
  // 几次判断在大方向上有没有分歧，如实带出去给页面显示
  out.split = { tone: Object.keys(count(runs.map((r) => (r.tone === "激动" ? "激动" : "平静")))).length > 1, reasoning: Object.keys(count(runs.map((r) => r.reasoning))).length > 1, tones: runs.map((r) => r.tone), reasonings: runs.map((r) => r.reasoning) };
  return out;
}
