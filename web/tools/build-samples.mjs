// 把示例回答预先体检好，存成 public/samples.json。首页示例和自动演示直接回放这份结果，不调用模型，也不抓任何网页。
// 输入：默认用 checkup/eval/mock_2x2.json（评测那边写的模拟回答）；没有就用 tools/mock_interim.json（临时示例）。
//       格式是数组，每项 { key, question, text }。也可以自己指定：node tools/build-samples.mjs 文件路径
// 需要本机服务正在运行（node server.mjs），因为体检和换语气都通过它来做。
// 运行：node tools/build-samples.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const B = process.env.CHECKUP_URL || "http://127.0.0.1:4590";
const official = join(here, "..", "..", "checkup", "eval", "mock_2x2.json");
const input = process.argv[2] || (existsSync(official) && readFileSync(official, "utf8").trim() ? official : join(here, "mock_interim.json"));
const interim = input.endsWith("mock_interim.json");
// 模拟回答有 48 篇（12 个问题 × 语气和论证各两种）。首页只放一个问题的 4 篇，默认是 health-1 这一组；
// 想换一组：node tools/build-samples.mjs "" edu-1 。每篇要调用模型约 11 次，别一次全跑。
const group = process.argv[3] || "health-1";
const all = JSON.parse(readFileSync(input, "utf8"));
const order = { D: 0, B: 1, C: 2, A: 3 };   // 先放“激动 + 偏颇”，演示从它讲起
const list = interim ? all : all.filter((x) => String(x.id || "").startsWith(group + "-")).sort((a, b) => (order[a.version] ?? 9) - (order[b.version] ?? 9));
if (!list.length) throw new Error("没找到 " + group + " 这一组");
const post = (p, b) => fetch(B + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const done = async (res) => { const body = await res.text(); const m = body.match(/event: (done|error)\ndata: (.*)\n/); if (!m) throw new Error(body.slice(0, 200)); const d = JSON.parse(m[2]); if (m[1] === "error") throw new Error(d.error + " " + (d.hint || "")); return d; };

const out = [];
for (const it of list) {
  const text = it.text || (it.sents || []).join(""), question = it.question || "";
  process.stdout.write((it.key || it.id || question) + (it.tone ? "（写的时候设定为 " + it.tone + "×" + it.reasoning + "）" : "") + " … ");
  const c = await done(await post("/api/check", { text, question }));
  if (c.demo) throw new Error("服务在演示模式，结果不是真实体检出来的，先处理模型接口");
  const sm = { key: it.key || it.id || c.id, intended: it.tone ? [it.tone, it.reasoning] : null, question, note: interim ? "临时示例，我们自己写的模拟内容" : "我们自己写的模拟内容，不是真实的知乎回答", sents: c.sents, result: c.result, facts: c.facts, sig: c.sig, ms: c.ms, retone: {} };
  for (const kind of ["calm", "hot"]) {
    const r = await done(await post("/api/retone", { id: c.id, sents: c.sents, question, kind }));
    sm.retone[kind] = { text: r.text, result: r.check.result, facts: r.check.facts };
  }
  out.push(sm);
  console.log(c.result.tone + "×" + c.result.reasoning + " | 改冷静 " + sm.retone.calm.result.tone + "×" + sm.retone.calm.result.reasoning + " | 改激动 " + sm.retone.hot.result.tone + "×" + sm.retone.hot.result.reasoning + " | 写法 " + (c.result.genre || "-"));
}
writeFileSync(join(here, "..", "public", "samples.json"), JSON.stringify(out));
console.log("已写入 public/samples.json，共 " + out.length + " 篇" + (interim ? "（临时示例）" : ""));
