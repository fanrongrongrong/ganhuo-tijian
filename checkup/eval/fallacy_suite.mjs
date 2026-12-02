// 谬误测试集：60 条来自 kael-odin/logic-fallacy-audit（MIT 协议，见 external/lfa_LICENSE），
// 外加 12 条我写的“论证扎实”对照段落。测两件事：有谬误时能不能查出来，没谬误时会不会乱挑毛病。
// 运行：node eval/fallacy_suite.mjs [--tag v3]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { split, buildPrompt, clean, parseJSON, deepseek, loadEnv } from "../lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.assign({}, loadEnv(join(here, "..", ".env")), process.env);
const TAG = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1] : "v3";
const outPath = join(here, "fallacy_results_" + TAG + ".json");

const CONTROLS = [
  "根据国家统计局2023年公报，全国居民人均可支配收入为39218元。我拿这个数和我所在城市统计局公布的数做对比，发现我们市略高于全国。这只能说明平均水平，不代表每个家庭的情况。",
  "我在三家公司实习过，其中两家要求周末加班。这是我个人的经历，样本很小，不能说明整个行业都这样。如果你在意作息，面试时可以直接问清加班制度。",
  "这次考试我用了间隔复习，比上次分数高了12分。不过这次题目可能更简单，所以我不确定提高多少来自方法本身。我打算下学期继续对照着试。",
  "跑步前热身可以降低受伤风险，不少运动医学指南都这样建议。我自己的做法是先慢走五分钟，再做动态拉伸。",
  "如果你只有一万元预算，买二手车很可能会遇到维修成本问题。我的建议是先算清楚每年保险和保养的费用，再决定买不买，而不是只看车价。",
  "我不同意“读书无用”的说法。我身边读研的朋友里，有的薪资明显提高，也有的并没有。读书的回报因人而异，取决于专业和个人选择。",
  "这款手机电池在我日常使用下能撑一天半，我主要用来聊天和看视频，不玩游戏。重度游戏用户的续航可能会短很多。",
  "一项研究跟踪了1200名受试者，每天睡眠少于6小时的人感冒比例更高。这是相关性研究，不能直接证明睡眠少导致感冒，但值得注意。",
  "租房时最好拍下入住时屋内所有家具的照片，并发给房东确认。我上次退租时就是靠这些照片避免了押金纠纷。",
  "很多人说考公是铁饭碗，但我觉得要看岗位和地区。我所在县城的基层岗位工资不高，但很稳定。大城市的情况我不了解，没法评价。",
  "我认为这个政策有利有弊：它降低了中小企业的税负，但也让地方财政收入减少。哪一方面影响更大，需要等明年的财政数据出来才能判断。",
  "学编程时，我建议先完成一个小项目，比如做一个记账网页，而不是一直看教程。这是我和几个同学的共同体会，你可以先试两周看看是否适合你。"
];

const cases = readFileSync(join(here, "external", "lfa_cases.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
  .map((c) => ({ id: c.id, text: c.input, group: (c.must_detect || []).length ? "有谬误" : "无谬误", must: c.must_detect || [] }))
  .concat(CONTROLS.map((t, k) => ({ id: "ctrl-" + (k + 1), text: t, group: "无谬误", must: [] })));

const out = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
const jobs = cases.filter((c) => !out[c.id]);
console.log("共 " + cases.length + " 条，待跑 " + jobs.length);
async function worker() {
  while (jobs.length) {
    const c = jobs.shift();
    const sents = split(c.text.length < 8 ? c.text + "。" : c.text);
    try {
      const r = await deepseek(buildPrompt(sents.length ? sents : [c.text]), { key: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || "deepseek-flash" });
      out[c.id] = clean(parseJSON(r.text), sents.length || 1);
    } catch (e) { out[c.id] = { error: e.message.slice(0, 120) }; }
    writeFileSync(outPath, JSON.stringify(out));
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

const pct = (a, b) => b ? Math.round(a / b * 100) + "%" : "-";
const stat = {};
for (const g of ["有谬误", "无谬误"]) {
  const xs = cases.filter((c) => c.group === g && out[c.id] && !out[c.id].error);
  stat[g] = {
    条数: xs.length,
    至少一条提醒: pct(xs.filter((c) => out[c.id].flags.length > 0).length, xs.length),
    平均提醒数: (xs.reduce((n, c) => n + out[c.id].flags.length, 0) / (xs.length || 1)).toFixed(1),
    论证质量: xs.reduce((m, c) => (m[out[c.id].reasoning] = (m[out[c.id].reasoning] || 0) + 1, m), {}),
    强度低于一般: pct(xs.filter((c) => out[c.id].reasoning === "偏颇").length, xs.length)
  };
}
console.log(JSON.stringify(stat, null, 1));
const fp = cases.filter((c) => c.group === "无谬误" && out[c.id]?.flags?.length);
console.log("无谬误却被提醒的例子：");
fp.slice(0, 8).forEach((c) => console.log("  " + c.id + "：" + out[c.id].flags.map((f) => f.kind + "（" + f.note + "）").join("；")));
const miss = cases.filter((c) => c.group === "有谬误" && out[c.id] && !out[c.id].error && !out[c.id].flags.length);
console.log("有谬误却没查出：" + miss.map((c) => c.id + " " + c.must.join("/")).join("，"));
writeFileSync(join(here, "fallacy_report_" + TAG + ".json"), JSON.stringify({ stat, fp: fp.map((c) => c.id), miss: miss.map((c) => c.id) }, null, 1));
