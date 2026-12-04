// 干货体检网页服务。启动：node server.mjs，然后打开 http://localhost:4590
// 体检的提示词、分句、结果清洗全部来自 ../checkup/lib.mjs（只调用，不修改）。
import { createServer } from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, extname, normalize, sep } from "node:path";
import { split, buildPrompt, clean, parseJSON, buildVerifyPrompt, cleanVerify, buildRetonePrompt } from "../checkup/lib.mjs";
import { cfg, ROOT } from "./src/config.mjs";
import { ApiError, streamChat, partialJSON, llmState, probe, recheck } from "./src/llm.mjs";
import { sha, cacheGet, cacheSet, take, refund, left } from "./src/store.mjs";
import { parseZhihuUrl, fetchAnswer, retrieveEvidence } from "./src/tools.mjs";
import { samples, demoCheck, demoRetone, demoVerify, simulate } from "./src/demo.mjs";
import { fallacies, evalData } from "./src/reference.mjs";
import { facts } from "./src/facts.mjs";
import { merge } from "./src/consensus.mjs";
import { labelRoles } from "./src/roles.mjs";
import { appendFile } from "node:fs/promises";

const PUBLIC = join(ROOT, "public");
const DAY = 24 * 3600 * 1000;
const MAX_CHARS = 6000, MAX_SENTS = 120; // 和 lib.mjs 的 split() 一致：超出的部分不会被体检

// 用哪一版提示词（PROMPT_V=0 时用 lib.mjs 的默认版本）
const OPTS = cfg.PROMPT_V ? { v: cfg.PROMPT_V } : {};
// 计时用单调时钟：系统时间被改动时，用 Date.now() 相减会得到负数
const now = () => Math.round(performance.now());
// 分享链接的签名：证明“这份结果确实是本站算出来的”，防止有人自己编一份结论挂在本站域名下
const SHARE_KEY = cfg.SHARE_SECRET || randomBytes(32).toString("hex");
const signReport = (sents, question, result) => createHmac("sha256", SHARE_KEY).update(JSON.stringify([sents, question, result])).digest("hex").slice(0, 40);
// 分享链接只带“结论摘要”：落格、结论、最多 3 条把握高的提醒（原话 + 问题在哪）、2 条待核对、2 条亮点，不带原文，
// 所以链接长度和原文长短无关（1000 字符以内，实测 600 到 900）。摘要由服务端从签过名的完整结果里生成，再单独签名，别人改不了。
const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
function compactShare(sents, question, r) {
  const hi = (r.flags || []).filter((f) => f.confidence !== "中").slice(0, 3);
  return { v: 2, t: clip(question || sents[0], 40), r: [r.tone || "", r.reasoning || "", r.verdict || "", r.votes || 1, r.cut || 0], y: clip(r.verdict_reason, 40), m: clip(r.summary, 50), n: sents.length,
    f: hi.map((f) => [clip(f.kind, 8), clip(f.quote || sents[f.i - 1], 30), clip(f.note, 40)]), k: (r.claims || []).slice(0, 2).map((c) => clip(c.text, 30)), s: (r.strengths || []).slice(0, 2).map((x) => clip(x.note, 30)) };
}
const signShare = (c) => createHmac("sha256", SHARE_KEY).update("share2\n" + JSON.stringify(c)).digest("base64url").slice(0, 16);
const sameSig = (a, b) => typeof a === "string" && a.length === b.length && b.length > 0 && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const throttle = (fn, ms) => { let last = 0; return (x) => { const now = Date.now(); if (now - last >= ms) { last = now; fn(x); } }; };
const ipOf = (req) => {
  if (cfg.TRUST_PROXY) { const f = String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || "").split(",")[0].trim(); if (f) return f; }
  return req.socket.remoteAddress || "unknown";
};

// ---------- 体检 ----------
const HOLD = ["verdict", "verdict_reason", "tone_signals", "tone", "reasoning", "tone_note"];
// sents：传了就让 lib 的 clean() 核对每条提醒引用的原话，对不上的不显示
function partialResult(text, n, hold, sents) {
  const obj = partialJSON(text);
  if (!obj) return null;
  // 取共识时，流式显示的是第一次判断；结论、语气、论证这几项要等几次都判完才公布，先不往外发
  if (hold) for (const k of HOLD) delete obj[k];
  const keys = Object.keys(obj), last = keys[keys.length - 1];
  if (!keys.length) return null;
  let labelsDone = 0;
  if (typeof obj.labels === "string") { const t = obj.labels.split(/[|｜,，\s]+/).filter(Boolean).length; labelsDone = last === "labels" ? Math.max(0, t - 1) : n; }
  if (Array.isArray(obj[last])) obj[last] = obj[last].slice(0, -1); // 数组的最后一项可能还没写完，等下一项出现再显示
  return { keys, labelsDone, result: clean(obj, n, sents || undefined, OPTS) };
}

const checkId = (prompt) => sha("check\n" + cfg.MODEL + "\n" + (cfg.VOTES > 1 ? "votes=" + cfg.VOTES + "\n" : "") + prompt);

// 让模型独立判 votes 次（同时进行）。第一次的输出流式推给页面，其余几次静默。
// 模型偶尔返回格式坏掉的内容（实测约 4%），每次各自悄悄重试一回。
// 如果已经有两次判完、剩下的 20 秒还没回来，就不等了，用已有的取共识。
async function runVotes(prompt, sents, votes, onText, onThink, onFirstDone) {
  const n = sents.length;
  const one = async (stream) => {
    for (let attempt = 0; ; attempt++) {
      const out = await streamChat(prompt, stream ? { onText, onThink } : {});
      try { return { result: clean(parseJSON(out.text), n, sents, OPTS), usage: out.usage }; }
      catch (e) { if (attempt) throw new ApiError("llm_failed", "模型这次没答完整", "再点一次“开始体检”，通常就好了。", 502); }
    }
  };
  const settled = [];
  await new Promise((resolve) => {
    let left = votes, timer = null, late = false;
    const done = () => { clearTimeout(timer); clearTimeout(cap); resolve(); };
    // 硬截止：到点时已有判完的就先用；一个都没判完就等第一个判完立刻出结果
    const cap = cfg.CHECK_DEADLINE_MS ? setTimeout(() => { if (settled.some((s) => s.ok)) done(); else late = true; }, cfg.CHECK_DEADLINE_MS) : null;
    for (let k = 0; k < votes; k++) {
      one(k === 0).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })).then((x) => {
        settled.push(x); left--;
        if (k === 0 && x.ok) onFirstDone();
        if (!left || (late && x.ok)) { done(); }
        else if (settled.filter((s) => s.ok).length >= 2 && !timer) timer = setTimeout(resolve, cfg.STRAGGLER_MS);
      });
    }
  });
  const ok = settled.filter((s) => s.ok).map((s) => s.v);
  // 一次都没成：优先报“余额不足”这类需要站长处理的错，其次才是“没答完整”
  if (!ok.length) throw (settled.find((s) => s.e && s.e.code === "llm_balance") || settled[0]).e;
  return ok;
}

const inflight = new Map();
async function doCheck({ sents, question, url = "", ip, emit = () => {}, free = false }) {
  const prompt = buildPrompt(sents, question, OPTS);
  const liveId = checkId(prompt);
  let hit = cacheGet(liveId);
  // 到点只判完一部分（result.cut）的结果不复用：下一个人来查同一篇时重新判满
  if (hit && !(hit.result && hit.result.cut)) return { ...hit, cached: true };
  const state = llmState();
  if (state.demo === false && state.reason) throw new ApiError("llm_balance", "体检服务暂时用不了（" + state.reason + "）", "这不是你的问题，是站点的模型额度出了状况，站长处理后就会恢复。示例和你之前体检过的内容仍然可以看。", 503);
  const demo = state.demo;
  const id = demo ? sha("demo-check\n" + prompt) : liveId;
  if (demo && (hit = cacheGet(id))) return { ...hit, cached: true };

  let job = inflight.get(id);
  if (!job) {
    const charge = !demo && !free;
    if (charge) take(ip, "check");
    job = { subs: new Set(), last: null };
    const votes = demo ? 1 : cfg.VOTES;
    const onText = throttle((t) => { const p = partialResult(t, sents.length, votes > 1, demo ? null : sents); if (p) { job.last = p; job.subs.forEach((f) => f("partial", p)); } }, 120);
    job.promise = (async () => {
      const t0 = now();
      let result, source = false, usage = null;
      if (demo) {
        const d = demoCheck(sents, url); source = d.source;
        const text = await simulate(JSON.stringify(d.raw), onText);
        try { result = clean(parseJSON(text), sents.length); } catch (e) { throw new ApiError("llm_failed", "演示数据读不出来", "换一篇示例试试。", 502); }
      } else {
        const onThink = throttle((t) => { const p = { chars: t.length, tail: t.slice(-120).replace(/\s+/g, " ") }; job.think = p; job.subs.forEach((f) => f("think", p)); }, 250);
        const runs = await runVotes(prompt, sents, votes, onText, onThink, () => { if (votes > 1) job.subs.forEach((f) => f("stage", { stage: "consensus", votes })); });
        result = merge(runs.map((x) => x.result), sents.length, OPTS);
        if (runs.length < votes) result.cut = votes; // 时间到了只判完 runs.length 次，原计划 votes 次
        usage = runs.map((x) => x.usage).filter(Boolean);
      }
      return cacheSet(id, { id, sents, question, result, demo: source, demoReason: demo ? state.reason : "", ms: now() - t0, usage });
    })().catch((e) => { if (charge) refund(ip, "check"); throw e; }).finally(() => inflight.delete(id));
    inflight.set(id, job);
  }
  if (job.last) emit("partial", job.last); else if (job.think) emit("think", job.think);
  job.subs.add(emit);
  try { return await job.promise; }
  catch (e) {
    // 真实接口刚刚发现余额不足：自动改用演示数据重来一次
    if (e.code === "llm_balance" && !demo && llmState().demo) return doCheck({ sents, question, url, ip, emit, free });
    if (e.code === "llm_balance") throw new ApiError("llm_balance", "体检服务暂时用不了（" + e.message + "）", "这不是你的问题，是站点的模型额度出了状况，站长处理后就会恢复。示例和你之前体检过的内容仍然可以看。", 503);
    throw e;
  } finally { job.subs.delete(emit); }
}

// ---------- 说法核对 ----------
async function doVerify({ claim, self = "", ip, emit }) {
  const liveId = sha("verify\n" + cfg.MODEL + "\n" + claim + "\n" + self);
  let hit = cacheGet(liveId);
  if (hit) return { ...hit, cached: true };
  const state = llmState();
  if (state.demo === false && state.reason) throw new ApiError("llm_balance", state.reason, "需要站长处理模型接口后才能核对。可以先点“去知乎搜”。", 503);
  const demo = state.demo;
  const id = demo ? sha("demo-verify\n" + claim + "\n" + self) : liveId;
  if (demo && (hit = cacheGet(id))) return { ...hit, cached: true };

  take(ip, "verify");
  try {
    const t0 = now();
    emit("stage", { stage: "search" });
    // 搜到的证据单独缓存 7 天：搜索额度有限，同一句话不重复搜
    const evId = sha("evidence\n" + claim);
    const ev = cacheGet(evId, 7 * DAY) || cacheSet(evId, await retrieveEvidence(claim));
    // 被体检的这篇自己不能当证据，否则就成了“自己证明自己”
    const evidence = (ev.evidence || []).filter((e) => !self || !String(e.url || "").includes(self));
    if (!evidence.length) return cacheSet(id, { verdict: "没找到依据", summary: "知乎和全网都没搜到相关内容。", better: "证据不足，不建议直接引用", items: [], queries: ev.queries || [], demo: false, ms: now() - t0 });
    emit("stage", { stage: "judge", total: evidence.length });
    let parsed;
    if (demo) { await new Promise((ok) => setTimeout(ok, 1500)); parsed = demoVerify(claim, evidence); }
    else {
      const onText = throttle((t) => { const p = partialJSON(t); if (p && Array.isArray(p.items)) emit("stage", { stage: "judge", total: evidence.length, done: Math.min(evidence.length, Math.max(0, p.items.length - 1)) }); }, 300);
      const out = await streamChat(buildVerifyPrompt(claim, evidence), { onText });
      try { parsed = parseJSON(out.text); } catch (e) { throw new ApiError("llm_failed", "模型这次没答完整", "再点一次“自动核对”。", 502); }
    }
    return cacheSet(id, { ...cleanVerify(parsed, evidence), queries: ev.queries || [], total: evidence.length, demo: demo ? "mock" : false, ms: now() - t0 });
  } catch (e) {
    refund(ip, "verify");
    if (e.code === "llm_balance" && !demo && llmState().demo) return doVerify({ claim, self, ip, emit });
    throw e;
  }
}

// ---------- 换语气再测 ----------
// 换语气分两步走（每步各在 60 秒的云函数超时内）：第一步只改写，返回改写稿和签名；第二步页面带着改写稿和签名回来，验签后免费体检
const retoneTok = (kind, text) => createHmac("sha256", SHARE_KEY).update("retone\n" + kind + "\n" + text).digest("hex").slice(0, 32);
async function doRetone({ orig, kind, ip, emit, only }) {
  const text = orig.sents.join("");
  const prompt = buildRetonePrompt(kind, text);
  const state = llmState();
  if (state.demo === false && state.reason) throw new ApiError("llm_balance", state.reason, "需要站长处理模型接口后才能换语气再测。", 503);
  const liveId = sha("retone\n" + cfg.MODEL + "\n" + prompt), demoId = sha("demo-retone\n" + prompt);
  let rw = cacheGet(liveId) || (state.demo ? cacheGet(demoId) : null);
  let charged = false;
  try {
    if (!rw) {
      emit("stage", { stage: "rewrite" });
      const onText = throttle((t) => emit("rewrite", { text: t }), 150);
      if (state.demo) { const d = demoRetone(kind, orig.sents); await simulate(d.text, onText, { seconds: 4 }); rw = cacheSet(demoId, { text: d.text, demo: d.source }); }
      else { take(ip, "retone"); charged = true; const out = await streamChat(prompt, { json: false, think: false, onText }); rw = cacheSet(liveId, { text: out.text.trim(), demo: false }); }
    }
    const sents = split(rw.text);
    if (sents.length < 2) throw new ApiError("llm_failed", "改写出来的内容太短，没法体检", "再点一次试试。", 502);
    emit("rewrite", { text: rw.text, done: true });
    if (only === "rewrite") return { kind, text: rw.text, rewriteDemo: rw.demo, rtok: retoneTok(kind, rw.text) };
    emit("stage", { stage: "check", sents });
    const check = await doCheck({ sents, question: orig.question, ip, emit: (ev, d) => (ev === "partial" || ev === "think" || (ev === "stage" && d.stage === "consensus")) && emit(ev, d), free: true });
    return { kind, text: rw.text, rewriteDemo: rw.demo, check };
  } catch (e) {
    if (charged) refund(ip, "retone");
    if (e.code === "llm_balance" && !state.demo && llmState().demo) return doRetone({ orig, kind, ip, emit, only });
    throw e;
  }
}

// ---------- HTTP ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4", ".ico": "image/x-icon", ".json": "application/json; charset=utf-8" };
// script-src 里的 sha256 是 AI Works 部署助手注入 index.html 的埋点事件桥（内联脚本）的指纹，只放行这一段内联脚本；connect-src 里的 tracking.aiworks.site 是这段脚本上报访问量的地址。
// 知乎 AI Works 要在知乎页面里用 iframe 内嵌本站，所以部署版去掉了 X-Frame-Options 和 frame-ancestors（烦容容 2026-11-23 同意）。
// 截图识别（public/app.js 的 readShots）要从 jsDelivr 加载 PaddleOCR（模型文件在本站 /ocr/），并运行 WebAssembly（OpenCV 的 wasm 以 data: 地址加载）；它里面的 OpenCV 要 eval，所以加了 unsafe-eval（脚本来源仍只限本站和 jsDelivr，内联脚本仍然禁止）
const SECURITY = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'self'; script-src 'self' https://registry.npmmirror.com https://cdn.jsdelivr.net 'wasm-unsafe-eval' 'unsafe-eval' 'sha256-EoPGuFoq/s3r6h+3VAlMJ15toAPmybAFkhWE58QcZqI='; connect-src 'self' https://registry.npmmirror.com https://cdn.jsdelivr.net https://paddle-model-ecology.bj.bcebos.com https://tracking.aiworks.site data:; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'" };

function json(res, status, obj) { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY }); res.end(JSON.stringify(obj)); }
function fail(res, e) {
  if (!(e instanceof ApiError)) { console.error("[error]", e && e.message); e = new ApiError("server", "服务器出了点问题", "再试一次；一直不行的话请告诉站长。", 500); }
  return { error: e.message, hint: e.hint, code: e.code, status: e.status };
}
async function body(req) {
  let b = "";
  for await (const c of req) { b += c; if (b.length > 100000) throw new ApiError("too_long", "内容太长了", "一次最多体检约 6000 字，删掉一些再试。", 413); }
  try { return JSON.parse(b || "{}"); } catch (e) { throw new ApiError("bad_json", "请求格式不对", "刷新页面再试一次。"); }
}
// 流式响应：先校验（出错直接返回普通的错误 JSON），校验通过后才开始推送进度
async function stream(req, res, prepare) {
  let work;
  try { work = await prepare(); } catch (e) { const f = fail(res, e); return json(res, f.status, f); }
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive", ...SECURITY });
  const emit = (event, data) => { if (!res.writableEnded) res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n"); };
  const ping = setInterval(() => { if (!res.writableEnded) res.write(": ping\n\n"); }, 10000);
  try { emit("done", await work(emit)); } catch (e) { emit("error", fail(res, e)); } finally { clearInterval(ping); res.end(); }
}

// 这个链接的正文是不是已经在缓存里（没有抓取能力的服务器上，只有缓存过的示例能点）
const fetched = (url) => { try { return !!cacheGet(sha("fetch\n" + parseZhihuUrl(url).key)); } catch (e) { return false; } };

// 示例如果已经体检过，首页直接显示它实际落在哪一格（而不是预先写死的标签）
function sampleCell(url, demo) {
  try {
    const f = cacheGet(sha("fetch\n" + parseZhihuUrl(url).key));
    if (!f) return null;
    const prompt = buildPrompt(split(f.text), (f.question || f.title || "").replace(/\s+/g, " ").trim().slice(0, 100));
    const hit = cacheGet(checkId(prompt)) || (demo ? cacheGet(sha("demo-check\n" + prompt)) : null);
    return hit && hit.result ? [hit.result.tone, hit.result.reasoning] : null;
  } catch (e) { return null; }
}

const feedbackCount = new Map();
const routes = {
  "GET /api/health": async (req, res) => {
    await recheck();
    const s = llmState();
    json(res, 200, { ok: true, stateless: cfg.STATELESS, prebuilt: existsSync(join(PUBLIC, "samples.json")), votes: s.demo ? 1 : cfg.VOTES, demo: s.demo, demoReason: s.demo ? s.reason : "", modelDown: !s.demo && !!s.reason, downReason: !s.demo ? s.reason : "", canFetch: !!cfg.FETCH_CMD, canVerify: !!(cfg.EVIDENCE_CMD || cfg.ZHIHU_CLI), limits: cfg.LIMITS, left: left(ipOf(req)), samples: samples.filter((x) => cfg.FETCH_CMD || fetched(x.url)).map((x) => ({ ...x, cell: sampleCell(x.url, s.demo) })), maxChars: MAX_CHARS });
  },
  "GET /api/fallacies": async (req, res) => json(res, 200, fallacies),
  // 生成分享链接用的结论摘要：先核对完整结果的签名，再由服务端自己摘要、签名
  "POST /api/share/make": async (req, res) => {
    const b = await body(req);
    const ok = Array.isArray(b.sents) && b.result && sameSig(String(b.sig || ""), signReport(b.sents, String(b.question || ""), b.result));
    if (!ok) throw new ApiError("share_bad", "这份报告核对不上，没法生成分享链接", "重新体检一次再分享，或者直接分享图片。", 400);
    const c = compactShare(b.sents.map(String), String(b.question || ""), b.result);
    json(res, 200, { c, g: signShare(c) });
  },
  // 打开别人分享的报告时，核对它是不是本站算出来的原样结果
  "POST /api/share/check": async (req, res) => {
    const b = await body(req);
    if (b.c && typeof b.c === "object") return json(res, 200, { ok: sameSig(String(b.g || ""), signShare(b.c)) });
    const sig = String(b.sig || ""), want = Array.isArray(b.sents) && b.result ? signReport(b.sents, String(b.question || ""), b.result) : "";
    const ok = sig.length === want.length && want.length > 0 && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
    json(res, 200, { ok, facts: ok ? facts(b.sents.map(String)) : null });
  },
  // 读者觉得某条提醒判错了：只记录，不改结果。攒下来的记录交给评测那边看
  "POST /api/feedback": async (req, res) => {
    const b = await body(req);
    // 无状态部署时服务端不写文件：反馈只留在读者自己的浏览器里，这里直接应一声
    if (cfg.STATELESS) return json(res, 200, { ok: true, stored: "browser" });
    const r = cacheGet(String(b.id || ""));
    const k = Number(b.k);
    if (!r || !r.result || !Number.isInteger(k) || !r.result.flags[k]) throw new ApiError("not_found", "找不到这条提醒", "", 404);
    const ip = ipOf(req), day = new Date().toISOString().slice(0, 10), key = ip + day;
    feedbackCount.set(key, (feedbackCount.get(key) || 0) + 1);
    if (feedbackCount.get(key) > 60) throw new ApiError("rate_limited", "今天反馈得够多了，谢谢", "", 429);
    const f = r.result.flags[k];
    await appendFile(join(cfg.DATA_DIR, "feedback.jsonl"), JSON.stringify({ at: new Date().toISOString(), report: r.id, i: f.i, kind: f.kind, confidence: f.confidence, note: f.note, sentence: r.sents[f.i - 1], vote: b.vote === "right" ? "right" : "wrong" }) + "\n");
    json(res, 200, { ok: true });
  },
  "GET /api/eval": async (req, res) => json(res, 200, evalData()),
  // 书签卡片的“只看理由”：给每句标理由 / 结论 / 情绪 / 其他。同一组句子只标一次
  "POST /api/roles": async (req, res) => {
    const b = await body(req);
    const sents = Array.isArray(b.sents) ? b.sents.map((x) => String(x).replace(/\s+/g, " ").trim().slice(0, 400)).slice(0, MAX_SENTS) : [];
    if (sents.length < 2 || sents.join("").length > MAX_CHARS + 600) throw new ApiError("bad_request", "句子不对", "", 400);
    const id = sha("roles\n" + sents.join("\n"));
    const hit = cacheGet(id);
    if (hit && hit.roles) return json(res, 200, { roles: hit.roles, cached: true });
    const ip = ipOf(req);
    take(ip, "roles");
    try { const r = await labelRoles(sents); cacheSet(id, { roles: r.roles, model: r.model }); json(res, 200, { roles: r.roles }); }
    catch (e) { refund(ip, "roles"); throw e; }
  },
  "POST /api/fetch": async (req, res) => {
    const { url } = await body(req);
    const u = parseZhihuUrl(url);
    const id = sha("fetch\n" + u.key);
    let d = cacheGet(id), cached = !!d; // 同一个链接只抓一次，之后一直用缓存
    if (!d) {
      const ip = ipOf(req);
      take(ip, "fetch");
      try { const r = await fetchAnswer(u.url); d = cacheSet(id, { url: u.url, type: u.type, question: String(r.question_title || ""), title: String(r.title || ""), author: String(r.author_name || ""), voteup: Number(r.voteup_count) || 0, text: String(r.content_text || "") }); }
      catch (e) { refund(ip, "fetch"); throw e; }
    }
    json(res, 200, { url: d.url, type: d.type, question: d.question, title: d.title, author: d.author, voteup: d.voteup, text: d.text, cached, left: left(ipOf(req)) });
  },
  "POST /api/check": (req, res) => stream(req, res, async () => {
    const b = await body(req);
    const raw = String(b.text || "").trim();
    const sents = split(raw);
    if (sents.length < 2) throw new ApiError("too_short", "内容太短，至少要有两句话", "把完整的回答正文粘贴进来，或者换成这篇回答的链接。");
    const question = String(b.question || "").replace(/\s+/g, " ").trim().slice(0, 100);
    const url = typeof b.url === "string" && /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(b.url) ? b.url.slice(0, 200) : "";
    const truncated = raw.replace(/\r/g, "").replace(/[ \t]+/g, " ").length > MAX_CHARS || sents.length >= MAX_SENTS;
    const ip = ipOf(req);
    // 出处只认服务器自己抓到的那份，不采用浏览器传来的作者和标题
    let source = null;
    if (url) { try { const f = cacheGet(sha("fetch\n" + parseZhihuUrl(url).key)); if (f) source = { url: f.url, type: f.type, question: f.question, title: f.title, author: f.author, voteup: f.voteup }; } catch (e) {} }
    return async (emit) => {
      emit("meta", { sents, truncated });
      let out = await doCheck({ sents, question, url, ip, emit });
      if (source && !out.source) out = { ...cacheSet(out.id, { ...cacheGet(out.id), source, truncated }), cached: out.cached };
      return { ...out, usage: undefined, truncated, facts: facts(out.sents), sig: out.demo ? "" : signReport(out.sents, out.question, out.result), left: left(ip) };
    };
  }),
  "POST /api/verify": (req, res) => stream(req, res, async () => {
    const b = await body(req);
    const claim = String(b.claim || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (claim.length < 4) throw new ApiError("too_short", "这句说法太短，没法核对", "");
    const ip = ipOf(req);
    // 找到这条说法出自哪篇，核对时把那一篇从证据里去掉
    let self = "";
    const from = cacheGet(String(b.id || ""));
    const srcUrl = (from && from.source && from.source.url) || (typeof b.self === "string" && /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(b.self) ? b.self : "");
    if (srcUrl) { const m = srcUrl.match(/\/answer\/(\d+)|\/p\/(\d+)/); if (m) self = m[1] ? "/answer/" + m[1] : "/p/" + m[2]; }
    return async (emit) => ({ ...(await doVerify({ claim, self, ip, emit })), left: left(ip) });
  }),
  "POST /api/retone": (req, res) => stream(req, res, async () => {
    const b = await body(req);
    // 优先用服务端存着的原文；无状态部署时服务端不存，由页面把句子带过来
    let orig = cacheGet(String(b.id || ""));
    if ((!orig || !orig.sents) && Array.isArray(b.sents)) {
      const sents = b.sents.map((x) => String(x)).filter(Boolean).slice(0, MAX_SENTS);
      if (sents.length >= 2 && sents.join("").length <= MAX_CHARS + 600) orig = { sents, question: String(b.question || "").replace(/\s+/g, " ").trim().slice(0, 100) };
    }
    if (!orig || !orig.sents) throw new ApiError("not_found", "找不到这篇的体检结果", "先重新体检一次，再点“换语气再测”。", 404);
    const kind = b.kind === "hot" ? "hot" : "calm";
    const ip = ipOf(req);
    // 第二步：体检改写稿。签名对得上才免费体检，防止拿这个接口白嫖体检次数
    if (b.phase === "check") {
      const text = String(b.text || "").slice(0, MAX_CHARS + 2000), tok = String(b.rtok || "");
      const want = retoneTok(kind, text);
      if (tok.length !== want.length || !timingSafeEqual(Buffer.from(tok), Buffer.from(want))) throw new ApiError("bad_request", "改写稿对不上", "再点一次“换语气再测”。", 400);
      const sents = split(text);
      return async (emit) => {
        emit("stage", { stage: "check", sents });
        const check = await doCheck({ sents, question: orig.question, ip, emit: (ev, d) => (ev === "partial" || ev === "think" || (ev === "stage" && d.stage === "consensus")) && emit(ev, d), free: true });
        return { kind, text, check: { ...check, usage: undefined, facts: facts(check.sents), sig: check.demo ? "" : signReport(check.sents, check.question, check.result) }, origFacts: facts(orig.sents), left: left(ip) };
      };
    }
    if (b.phase === "rewrite") return async (emit) => ({ ...(await doRetone({ orig, kind, ip, emit, only: "rewrite" })), left: left(ip) });
    return async (emit) => { const out = await doRetone({ orig, kind, ip, emit }); return { ...out, check: { ...out.check, usage: undefined, facts: facts(out.check.sents), sig: out.check.demo ? "" : signReport(out.check.sents, out.check.question, out.check.result) }, origFacts: facts(orig.sents), left: left(ip) }; };
  })
};

createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  try {
    const route = routes[req.method + " " + path];
    if (route) return await route(req, res);
    // 报告的固定地址：同一篇内容随时能再打开，结果不变
    const m = req.method === "GET" && path.match(/^\/api\/report\/([0-9a-f]{32})$/);
    if (m) { const r = cacheGet(m[1]); if (r && r.sents && r.result) return json(res, 200, { ...r, usage: undefined, cached: true, facts: facts(r.sents) }); throw new ApiError("not_found", "这份报告找不到了", "可能是服务器清过缓存。把原文或链接再贴一次，重新体检就行。", 404); }
    if (path.startsWith("/api/")) throw new ApiError("not_found", "没有这个接口", "", 404);
    if (req.method !== "GET" && req.method !== "HEAD") throw new ApiError("not_found", "没有这个地址", "", 404);
    const file = normalize(join(PUBLIC, path === "/" ? "index.html" : decodeURIComponent(path)));
    if (!file.startsWith(PUBLIC + sep)) throw new ApiError("not_found", "没有这个地址", "", 404);
    let data;
    try { data = await readFile(file); } catch (e) { throw new ApiError("not_found", "没有这个页面", "", 404); }
    // 图片很少改，允许浏览器缓存一天：AI Works 网关对同时到达的请求有并发限制（2026-11-28 首屏两张动图被回 429），少请求一次是一次
    const cache = path.startsWith("/img/") || path.startsWith("/video/") ? "public, max-age=86400" : "no-cache", type = TYPES[extname(file)] || "application/octet-stream";
    // 支持分段请求（Range）：苹果手机的 Safari 播视频必须要有，拖动进度条也靠它
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range && (range[1] !== "" || range[2] !== "")) {
      const size = data.length, a = range[1] === "" ? Math.max(0, size - Number(range[2])) : Number(range[1]), b = range[1] !== "" && range[2] !== "" ? Math.min(size - 1, Number(range[2])) : size - 1;
      if (a >= size || a > b) { res.writeHead(416, { "Content-Range": "bytes */" + size, ...SECURITY }); return res.end(); }
      res.writeHead(206, { "Content-Type": type, "Content-Range": "bytes " + a + "-" + b + "/" + size, "Content-Length": b - a + 1, "Accept-Ranges": "bytes", "Cache-Control": cache, ...SECURITY });
      return res.end(req.method === "HEAD" ? undefined : data.subarray(a, b + 1));
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": data.length, "Accept-Ranges": "bytes", "Cache-Control": cache, ...SECURITY });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch (e) {
    if (res.headersSent) return res.end();
    const f = fail(res, e); json(res, f.status, f);
  }
}).listen(cfg.PORT, cfg.HOST, async () => {
  await probe();
  const s = llmState();
  console.log("干货体检已启动：http://" + (cfg.HOST === "0.0.0.0" ? "localhost" : cfg.HOST) + ":" + cfg.PORT);
  console.log("  模型：" + cfg.MODEL + (s.demo ? "（演示数据：" + s.reason + "）" : cfg.KEY ? "" : "（没有密钥）") + "  链接抓取：" + (cfg.FETCH_CMD ? "开" : "关") + "  自动核对：" + (cfg.ZHIHU_CLI ? "开（官方工具）" : cfg.EVIDENCE_CMD ? "开（脚本）" : "关") + "  每篇判 " + cfg.VOTES + " 次" + (cfg.PROMPT_V ? "  提示词第 " + cfg.PROMPT_V + " 版" : "") + (cfg.STATELESS ? "  无状态（不写文件）" : ""));
});
