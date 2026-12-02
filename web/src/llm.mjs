// DeepSeek 流式调用 + 半截 JSON 解析。
// 提示词全部来自 checkup/lib.mjs；这里只负责“边生成边拿到文字”，请求参数和 lib.mjs 的 deepseek() 保持一致
// （temperature 0.2、JSON 模式），这样流式结果和评测用的非流式结果是同一种口径。
import { cfg } from "./config.mjs";

export class ApiError extends Error {
  constructor(code, message, hint = "", status = 400) { super(message); this.code = code; this.hint = hint; this.status = status; }
}

// 模型暂时不可用（余额不足、密钥失效）时记下来，10 分钟后再试一次真实接口
let down = null;
export function llmState() {
  if (cfg.DEMO === "on") return { demo: true, reason: "已设置为一直使用演示数据（DEMO=on）" };
  if (!cfg.KEY) return { demo: cfg.DEMO !== "off", reason: "还没有配置 DeepSeek 密钥" };
  if (down && Date.now() < down.until) return { demo: cfg.DEMO !== "off", reason: down.reason };
  return { demo: false, reason: "" };
}
export function markDown(reason) { down = { reason, until: Date.now() + 10 * 60 * 1000 }; }
// 模型不可用的状态不能一直缓存着：每次有人打开页面（查健康状态）时，如果正处于“不可用”，就重新问一次余额，恢复了立刻解除
let lastProbe = 0;
export async function recheck() {
  if (!down || performance.now() - lastProbe < 15000) return;
  lastProbe = performance.now();
  try {
    const r = await fetch(cfg.LLM_BASE + "/user/balance", { headers: { Authorization: "Bearer " + cfg.KEY }, signal: AbortSignal.timeout(6000) });
    if (r.ok) { const d = await r.json(); if (d && d.is_available !== false) down = null; }
  } catch (e) {}
}

let running = 0; const waiters = [];
async function acquire() { if (running >= cfg.MAX_CONCURRENT) await new Promise((ok) => waiters.push(ok)); running++; }
function release() { running--; const next = waiters.shift(); if (next) next(); }

// onThink：deepseek-flash 会先“想”十来秒再开始写正文，想的过程也是流式的，拿来告诉读者模型没卡住
// think: false 时关掉模型的“先想再写”（deepseek-flash 支持 thinking: {type: "disabled"}）：改写语气这类不需要推理的任务，快一倍多
export async function streamChat(prompt, { json = true, think = true, timeoutMs = cfg.LLM_TIMEOUT_MS, onText = () => {}, onThink = () => {} } = {}) {
  if (!cfg.KEY) throw new ApiError("llm_balance", "还没有配置 DeepSeek 密钥", "", 503);
  await acquire();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.LLM_BASE + "/chat/completions", {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.KEY },
      body: JSON.stringify({ model: cfg.MODEL, temperature: 0.2, stream: true, stream_options: { include_usage: true }, ...(json ? { response_format: { type: "json_object" } } : {}), ...(think ? {} : { thinking: { type: "disabled" } }), messages: [{ role: "user", content: prompt }] })
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      if (res.status === 402 || res.status === 401) { markDown(res.status === 402 ? "DeepSeek 余额不足" : "DeepSeek 密钥无效"); throw new ApiError("llm_balance", res.status === 402 ? "DeepSeek 余额不足" : "DeepSeek 密钥无效", "", 503); }
      if (res.status === 429) throw new ApiError("llm_busy", "模型现在太忙了", "等半分钟再点一次。", 503);
      throw new ApiError("llm_failed", "模型接口出错（" + res.status + "）", "再点一次试试；一直不行的话过几分钟再来。", 502);
    }
    let text = "", thought = "", usage = null, model = cfg.MODEL, buf = "";
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let d; try { d = JSON.parse(data); } catch (e) { continue; }
        if (d.usage) usage = d.usage;
        if (d.model) model = d.model;
        const delta = d.choices && d.choices[0] && d.choices[0].delta;
        if (delta && delta.reasoning_content) { thought += delta.reasoning_content; onThink(thought); }
        if (delta && delta.content) { text += delta.content; onText(text); }
      }
    }
    return { text, usage, model };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e.name === "AbortError") throw new ApiError("llm_timeout", "模型太久没回应", "再点一次试试；文章特别长的话可以只贴最关键的几段。", 504);
    // 服务器时间不准时，对方的安全证书会被当成“还没生效”或“已过期”，表现为连不上
    const why = String((e.cause && (e.cause.code || e.cause.message)) || e.message || "");
    if (/CERT_NOT_YET_VALID|CERT_HAS_EXPIRED/.test(why)) throw new ApiError("llm_clock", "服务器的系统时间不对，连不上模型接口", "这不是你的问题：需要站长把服务器的时间校准。示例和你之前体检过的内容仍然可以看。", 503);
    throw new ApiError("llm_failed", "连不上模型接口", "检查服务器的网络，然后再点一次。", 502);
  } finally { clearTimeout(timer); release(); }
}

// 把还没写完的 JSON 补成能解析的样子：写到一半的字符串先合上，写到一半的键或数字先丢掉。
export function partialJSON(raw) {
  const start = raw.indexOf("{");
  if (start < 0) return null;
  const s = raw.slice(start);
  const stack = []; let inStr = false, esc = false, isKey = false;
  let good = 0, goodClose = "";
  const closers = () => stack.map((x) => (x.t === "{" ? "}" : "]")).reverse().join("");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') { inStr = false; if (!isKey) { good = i + 1; goodClose = closers(); } }
      continue;
    }
    const top = stack[stack.length - 1];
    if (c === '"') { inStr = true; isKey = !!(top && top.t === "{" && top.key); if (isKey) top.key = false; }
    else if (c === "{" || c === "[") { stack.push({ t: c, key: c === "{" }); good = i + 1; goodClose = closers(); }
    else if (c === "}" || c === "]") { stack.pop(); good = i + 1; goodClose = closers(); if (!stack.length) break; }
    else if (c === ",") { good = i; goodClose = closers(); if (top && top.t === "{") top.key = true; }
  }
  let fixed;
  if (inStr && !isKey) fixed = (esc ? s.slice(0, -1) : s).replace(/\\u[0-9a-fA-F]{0,3}$/, "") + '"' + closers();
  else fixed = s.slice(0, good) + goodClose;
  try { return JSON.parse(fixed); } catch (e) { return null; }
}

// 启动时问一次余额：余额不足就直接进演示模式，不用等第一位访客撞上 402
export async function probe() {
  if (!cfg.KEY || cfg.DEMO === "on") return;
  try {
    const r = await fetch(cfg.LLM_BASE + "/user/balance", { headers: { Authorization: "Bearer " + cfg.KEY }, signal: AbortSignal.timeout(8000) });
    if (r.status === 401) return markDown("DeepSeek 密钥无效");
    const d = await r.json();
    if (d && d.is_available === false) markDown("DeepSeek 余额不足");
  } catch (e) {}
}
