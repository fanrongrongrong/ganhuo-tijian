// 只重做首页示例的第 3 篇（写法 3：情绪激动 · 引用了研究），用 tools/sample3_hot_solid.json 里的改写稿，替换 public/samples.json 的第 3 项。
// 记录格式和 build-samples.mjs 一样。需要本机服务正在运行（node server.mjs）。运行：node tools/rebuild-sample3.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url)), B = process.env.CHECKUP_URL || "http://127.0.0.1:4590";
const it = JSON.parse(readFileSync(join(here, "sample3_hot_solid.json"), "utf8"));
const file = join(here, "..", "public", "samples.json"), list = JSON.parse(readFileSync(file, "utf8"));
const post = (p, b) => fetch(B + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const done = async (res) => { const body = await res.text(); const m = body.match(/event: (done|error)\ndata: (.*)\n/); if (!m) throw new Error(body.slice(0, 200)); const d = JSON.parse(m[2]); if (m[1] === "error") throw new Error(d.error); return d; };

const c = await done(await post("/api/check", { text: it.text, question: it.question }));
if (c.demo) throw new Error("服务在演示模式，结果不是真实体检出来的");
if (c.result.tone !== "激动" || c.result.reasoning !== "扎实") throw new Error("这次判成了 " + c.result.tone + "×" + c.result.reasoning + "，不替换");
const sm = { key: "health-1-C2", intended: ["激动", "扎实"], question: it.question, note: "我们自己写的模拟内容，不是真实的知乎回答", sents: c.sents, result: c.result, facts: c.facts, sig: c.sig, ms: c.ms, retone: {} };
for (const kind of ["calm", "hot"]) {
  const r = await done(await post("/api/retone", { id: c.id, sents: c.sents, question: it.question, kind }));
  sm.retone[kind] = { text: r.text, result: r.check.result, facts: r.check.facts };
}
list[2] = sm;
writeFileSync(file, JSON.stringify(list));
console.log("第 3 篇已替换：" + c.result.tone + "×" + c.result.reasoning + " | 改冷静 " + sm.retone.calm.result.tone + "×" + sm.retone.calm.result.reasoning + " | 改激动 " + sm.retone.hot.result.tone + "×" + sm.retone.hot.result.reasoning);
