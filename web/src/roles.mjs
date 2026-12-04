// 逐句标角色（理由 / 结论 / 情绪 / 其他），给书签卡片的“只看理由”用。
// 走中转站的 Claude：DeepSeek 标这个不准（2026-12-03 实测一篇心理学回答标成“理由 0 句，结论 72 句”），V1.9.1 因此下线过。
// 按 ROLE_MODELS 的顺序试，前一个不可用就换下一个；密钥只在服务端。
import { cfg } from "./config.mjs";
import { ApiError } from "./llm.mjs";

// 模型偶尔不写四个角色名，而写成更细的词（实测把建议写成“建议”），按意思归回四类
const ALIAS = { 理由: "理由", 经历: "理由", 事实: "理由", 数据: "理由", 研究: "理由", 引用: "理由", 例子: "理由", 举例: "理由", 证据: "理由", 解释: "理由", 结论: "结论", 观点: "结论", 判断: "结论", 主张: "结论", 建议: "结论", 做法: "结论", 总结: "结论", 情绪: "情绪", 感叹: "情绪", 反问: "情绪", 口号: "情绪", 嘲讽: "情绪", 煽动: "情绪", 鸡汤: "情绪", 其他: "其他", 其它: "其他", 过渡: "其他", 寒暄: "其他", 背景: "其他" };
const SYS = [
  "你给知乎回答逐句标角色，帮读者“去掉情绪和口号，只看理由和结论”。",
  "角色四选一：",
  "理由：拿来支撑观点的材料——亲身经历、事实、数据、研究、引用、具体例子、因果解释。",
  "结论：作者想让读者接受的东西——观点、判断、主张、建议、做法、总结。",
  "情绪：不提供信息、只带情绪或号召的句子——感叹、反问、嘲讽、口号、煽动、鸡汤式收尾。",
  "其他：寒暄、过渡、背景交代、免责声明、问读者点赞关注之类。",
  "一句同时有理由和结论时，看它在这篇里主要起什么作用。只看这句话本身在文中的作用，不评价它对不对。",
  "输出格式：每句一行，写“编号 角色”，比如“1 结论”“2 理由”。角色只能写“理由”“结论”“情绪”“其他”这四个词之一（建议、做法也写“结论”）。从 1 写到最后一句，不漏不并，不要输出别的内容。"
].join("\n");

async function once(model, sents, part) {
  const r = await fetch(cfg.ROLES_BASE + "/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.ROLES_KEY },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 8000, messages: [{ role: "system", content: SYS }, { role: "user", content: part + "共 " + sents.length + " 句：\n" + sents.map((s, i) => i + 1 + ". " + s).join("\n") }] }),
    signal: AbortSignal.timeout(cfg.ROLES_TIMEOUT_MS)
  });
  if (!r.ok) throw new Error(model + " http " + r.status);
  const j = await r.json();
  const txt = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "");
  const roles = new Array(sents.length).fill("");
  for (const m of txt.matchAll(/^\s*(\d+)\s*[.、:：)）]?\s*[“"「]?([\u4e00-\u9fa5]{2})/gm)) { const k = Number(m[1]) - 1; if (k >= 0 && k < sents.length && ALIAS[m[2]]) roles[k] = ALIAS[m[2]]; }
  // 漏标的句子算“其他”；漏得太多说明模型没按格式来，换下一个模型
  if (roles.filter(Boolean).length < sents.length * 0.9) throw new Error(model + " 只标了 " + roles.filter(Boolean).length + "/" + sents.length + "（" + ((j.choices && j.choices[0] && j.choices[0].finish_reason) || "") + "）");
  return roles.map((x) => x || "其他");
}

// 中转站上的模型会先“思考”再作答，一次标太多句既慢又容易把 token 用光（实测 120 句一次要 53 秒）。
// 所以长回答切成每段不超过 25 句，几段同时标，再按顺序拼回去
const CHUNK = 25;
async function labelPart(sents, part) {
  for (const model of cfg.ROLE_MODELS) {
    try { const roles = await once(model, sents, part); console.log("[roles] " + model + " " + sents.length + " 句"); return { roles, model }; }
    catch (e) { console.warn("[roles]", String(e.message || e).slice(0, 120)); }
  }
  throw new ApiError("model_down", "句子分类暂时不可用", "过一会儿再点“只看理由”。", 503);
}

export async function labelRoles(sents) {
  if (!cfg.ROLES_KEY) throw new ApiError("model_down", "句子分类没有配置", "", 503);
  const n = Math.ceil(sents.length / CHUNK), size = Math.ceil(sents.length / n), parts = [];
  for (let i = 0; i < sents.length; i += size) parts.push(sents.slice(i, i + size));
  const out = await Promise.all(parts.map((p, k) => labelPart(p, n > 1 ? "这是同一篇回答的第 " + (k + 1) + " 段（共 " + n + " 段），句子编号从 1 重新开始。" : "")));
  return { roles: out.flatMap((o) => o.roles), model: [...new Set(out.map((o) => o.model))].join("+") };
}
