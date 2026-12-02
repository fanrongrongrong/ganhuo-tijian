// 只读的参考资料：15 种谬误的说明（来自开源目录 logic-fallacy-audit，MIT 协议）和评测结果。
// 都从 checkup/ 里读，不修改那边的任何文件。
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CHECKUP } from "./config.mjs";

const readJSON = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch (e) { return null; } };

// 目录是很规整的 TOML：每个 [[fallacy]] 下面是 key = "字符串" / 数字 / ["数组"]，按行解析就够了
function parseCatalog(dir) {
  const out = {};
  let files = []; try { files = readdirSync(dir).filter((f) => f.endsWith(".toml")); } catch (e) { return out; }
  for (const f of files) {
    let cur = null;
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (line.trim() === "[[fallacy]]") { cur = {}; continue; }
      const m = cur && line.match(/^(\w+)\s*=\s*(.+)$/);
      if (!m) continue;
      try { cur[m[1]] = JSON.parse(m[2]); } catch (e) { continue; }
      if (m[1] === "id") out[cur.id] = cur;
    }
  }
  return out;
}

const rules = readJSON(join(CHECKUP, "fallacy_rules.json")) || {};
const catalog = parseCatalog(join(CHECKUP, "eval", "external", "lfa_catalog"));
export const fallacies = Object.fromEntries(Object.entries(rules).map(([kind, r]) => {
  const c = catalog[r.id] || {};
  return [kind, { zh: c.name_zh || "", en: c.name_en || "", definition: r.definition || c.definition || "", pattern: c.pattern || "", example: c.example || "", boundary: r.boundary || c.boundary || "", ask: Array.isArray(c.diagnostic) ? c.diagnostic.slice(0, 3) : [] }];
}));

// 评测结果：页面“它准不准”直接展示这些文件里的数字
export function evalData() {
  const dir = join(CHECKUP, "eval");
  const metrics = readJSON(join(dir, "metrics_v4b.json")) || readJSON(join(dir, "metrics_v4.json"));
  return { fallacy: readJSON(join(dir, "fallacy_report_v4.json")), metrics, tone: readJSON(join(dir, "tone_report_v3.json")), types: typeAccuracy(dir), vote: readJSON(join(CHECKUP, "..", "web", "experiments", "vote_report.json")) };
}

// 测试集给每条都标了“应该查出哪种谬误”。这里算的是：提醒里的谬误名，和标准答案对上了多少。
function typeAccuracy(dir) {
  const res = readJSON(join(dir, "fallacy_results_v4.json"));
  let lines = []; try { lines = readFileSync(join(dir, "external", "lfa_cases.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch (e) { return null; }
  if (!res) return null;
  // 这份结果是第 4 版跑的，当时只有前 15 种谬误；后来加的种类不算进“当时会说的”
  const kind2id = Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, v.id])), ours = new Set(Object.values(kind2id).slice(0, 15));
  const t = { total: 0, exact: 0, near: 0, off: 0, none: 0, inScope: 0, inScopeExact: 0, kinds: ours.size };
  for (const c of lines) {
    const must = c.must_detect || [], r = res[c.id];
    if (!must.length || !r || r.error) continue;
    t.total++;
    const ids = (r.flags || []).map((f) => kind2id[f.kind]), hit = ids.some((i) => must.includes(i));
    const scope = must.some((m) => ours.has(m));
    if (scope) { t.inScope++; if (hit) t.inScopeExact++; }
    if (hit) t.exact++; else if (ids.some((i) => (c.may_detect || []).includes(i))) t.near++; else if (ids.length) t.off++; else t.none++;
  }
  return t;
}
