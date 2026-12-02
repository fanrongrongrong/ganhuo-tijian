// 调用两个外部脚本：按链接抓知乎正文、给一句说法找证据。
// 都用 execFile 传参（不经过 shell），并且排队逐个执行，避免同时请求知乎触发风控。
import { execFile } from "node:child_process";
import { cfg } from "./config.mjs";
import { ApiError } from "./llm.mjs";
import { parseJSON } from "../../checkup/lib.mjs";
import { retrieveViaCli } from "./evidence.mjs";

const PASTE_HINT = "可以先在知乎打开这篇内容，把正文复制下来，直接粘贴到输入框里，一样能体检。";

// 从用户粘贴的内容里认出知乎链接，只保留问题号和回答号，重新拼成干净的链接
export function parseZhihuUrl(input) {
  const s = String(input || "");
  let m = s.match(/https?:\/\/(?:www\.)?zhihu\.com\/question\/(\d{1,25})\/answer\/(\d{1,25})/);
  if (m) return { url: "https://www.zhihu.com/question/" + m[1] + "/answer/" + m[2], type: "answer", key: "a" + m[2] };
  m = s.match(/https?:\/\/zhuanlan\.zhihu\.com\/p\/(\d{1,25})/);
  if (m) return { url: "https://zhuanlan.zhihu.com/p/" + m[1], type: "article", key: "p" + m[1] };
  if (/zhihu\.com\/question\/\d+/.test(s)) throw new ApiError("question_url", "这是整个问题的链接，不是某一篇回答的链接", "在知乎点开你想体检的那篇回答，点“分享”复制它的链接（地址里带 /answer/），再粘贴进来。");
  throw new ApiError("bad_url", "只支持知乎回答或专栏文章的链接", "回答链接长这样：zhihu.com/question/…/answer/…，文章链接长这样：zhuanlan.zhihu.com/p/…。其他内容请直接粘贴正文。");
}

function queue() {
  let tail = Promise.resolve();
  return (fn) => { const p = tail.then(fn, fn); tail = p.catch(() => {}); return p; };
}
const fetchQueue = queue(), evidenceQueue = queue();

function run(cmd, arg, timeout) {
  return new Promise((ok) => {
    execFile(cmd, [arg], { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      let d = null; try { d = parseJSON(stdout); } catch (e) {}
      ok({ err, d });
    });
  });
}

export function fetchAnswer(url) {
  if (!cfg.FETCH_CMD) return Promise.reject(new ApiError("fetch_off", "这个站点还没开通按链接抓取", PASTE_HINT, 503));
  return fetchQueue(async () => {
    const { err, d } = await run(cfg.FETCH_CMD, url, 90000);
    if (d && !d.error && d.content_text) return d;
    const why = String((d && d.error) || (err && (err.killed ? "抓取超时" : "抓取脚本出错")) || "没有抓到正文");
    if (/登录|扫码|cookie/i.test(why)) throw new ApiError("fetch_login", "抓取用的知乎登录过期了", PASTE_HINT + "（站长需要重新扫码登录。）", 502);
    if (/风控|验证码|403|captcha/i.test(why)) throw new ApiError("fetch_blocked", "知乎暂时拦住了抓取", PASTE_HINT + "过一会儿再用链接试。", 502);
    if (/不存在|删除|404/.test(why)) throw new ApiError("fetch_gone", "这篇内容打不开，可能已被删除或设为仅自己可见", "换一篇，或者直接粘贴正文。", 404);
    throw new ApiError("fetch_failed", "没抓到这篇内容", PASTE_HINT, 502);
  });
}

export function retrieveEvidence(claim) {
  if (!cfg.EVIDENCE_CMD && !cfg.ZHIHU_CLI) return Promise.reject(new ApiError("verify_off", "这个站点还没开通自动核对", "可以点“去知乎搜”自己查一下。", 503));
  return evidenceQueue(async () => {
    let why = "";
    if (cfg.ZHIHU_CLI) {
      try { const d = await retrieveViaCli(cfg.ZHIHU_CLI, cfg.ZHIHU_SECRET, claim); return { queries: d.queries, evidence: d.evidence.slice(0, 10) }; }
      catch (e) { why = String(e.message || ""); }
    } else {
      const { err, d } = await run(cfg.EVIDENCE_CMD, claim, 120000);
      if (d && !d.error) return { queries: d.queries || [], evidence: (d.evidence || []).slice(0, 10) };
      why = String((d && d.error) || (err && err.message) || "");
    }
    if (/Authorization|授权/i.test(why)) throw new ApiError("verify_auth", "搜索接口拒绝了请求", "多半是服务器的系统时间不准，或者知乎开放平台的凭据过期了，需要站长处理。你可以先点“去知乎搜”自己查。", 502);
    if (/rate|限流|30001|quota|额度/i.test(why)) throw new ApiError("verify_quota", "今天的搜索额度用完了，或者请求太频繁", "过一会儿再点，或者先点“去知乎搜”自己查。", 429);
    throw new ApiError("verify_failed", "这条没核对成", "再点一次试试，或者点“去知乎搜”自己查。", 502);
  });
}
