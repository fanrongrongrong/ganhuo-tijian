// 干货体检前端。没有任何密钥；所有模型调用、抓取、搜索都在后端。
// 页面上所有来自用户或模型的文字都用 textContent 写入，不拼 HTML。
// 流式更新的原则：已经显示的东西不重画（否则动画会反复重播、版面会抖），只追加新出现的部分。
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) { if (kid == null || kid === false) continue; e.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
    return e;
  }
  // 往一个元素里追加内容，自动跳过 null / false（原生 append 会把它们写成字）
  function put(el, ...kids) { for (const kid of kids.flat()) { if (kid == null || kid === false || kid === "") continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); } return el; }
  const SVG = "http://www.w3.org/2000/svg";
  function icon(name) {
    const s = document.createElementNS(SVG, "svg"), u = document.createElementNS(SVG, "use");
    s.setAttribute("class", "ic"); s.setAttribute("aria-hidden", "true"); u.setAttribute("href", "#i-" + name); s.append(u);
    return s;
  }
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isPhone = () => window.innerWidth <= 690;

  const TYPES = ["事实", "经历", "方法", "观点", "情绪", "其他"];
  const TYPE_COLOR = { 事实: "var(--blue)", 经历: "var(--green)", 方法: "var(--purple)", 观点: "var(--line2)", 情绪: "var(--pink)", 其他: "var(--line)" };
  const TYPE_DESC = { 事实: "公认的，或者给出了来源、能直接核查的信息。", 经历: "作者自己的亲身经历和细节。", 方法: "可以照着做的步骤或做法。", 观点: "作者的判断和看法。", 情绪: "主要在表达情绪、站队或嘲讽。", 其他: "过渡、客套一类的话。" };
  const ROWS = ["平静", "激动"], COLS = ["扎实", "一般", "偏颇"];
  const CELLS = {
    "平静|扎实": ["冷静而有理", "可以放心参考"], "平静|一般": ["冷静，但有缺口", "个别地方说得太满"], "平静|偏颇": ["看似理性", "写得冷静，结论却超出了论据"],
    "激动|扎实": ["话冲，但在理", "别被语气劝退"], "激动|一般": ["情绪多，论证一般", "道理和情绪掺在一起"], "激动|偏颇": ["情绪化站队", "一眼能看出来，反而好防"]
  };
  const VERDICT = { 行动: ["现在就去做", "v-act", "bolt"], 收藏: ["值得收藏", "v-keep", "star"], 不必收藏: ["不必收藏", "v-skip", "skip"] };
  const ALL_KEYS = ["summary", "verdict", "verdict_reason", "labels", "strengths", "flags", "claims", "steps", "experience", "tone", "reasoning", "tone_note"];
  const STEPS = [["fetch", "抓取全文"], ["split", "分句"], ["labels", "逐句归类"], ["points", "找亮点和论证问题"], ["claims", "挑出要核对的说法和能做的事"], ["judge", "判断语气和论证"]];

  const S = { health: { canFetch: true, canVerify: true, samples: [], left: null }, phase: "idle", ctl: null, timer: null, t0: 0, isUrl: false, source: null, sents: [], sentEls: [], report: null, cur: null, backY: null, lists: {}, marks: new Map(), only: "" };

  S.fallacies = {}; S.stripEls = []; S.lastN = 0; S.tour = null;


  // ---------- 浏览器里的存储 ----------
  // 服务端可以不存任何东西（无状态部署）。体检过的报告、历史、判错反馈都留在读者自己的浏览器里。
  const LS = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const HISTORY_MAX = 20;
  async function textKey(text, question) {
    const raw = String(question || "") + "\n" + String(text || "").replace(/\s+/g, " ").trim();
    try { const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)); return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32); }
    catch (e) { let h = 5381; for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0; return "x" + h.toString(16) + raw.length; }
  }
  function saveReport(d, tkey) {
    if (!d || !d.id || d.demo || d.sample) return;
    const rec = { id: d.id, sents: d.sents, question: d.question || "", result: d.result, facts: d.facts || null, sig: d.sig || "", ms: d.ms || 0, truncated: !!d.truncated, source: S.source || null, at: Date.now() };
    let index = (LS.get("ck:index") || []).filter((x) => x.id !== d.id);
    index.unshift({ id: d.id, title: (S.source && S.source.title) || d.question || "粘贴的正文", tone: d.result.tone, reasoning: d.result.reasoning, at: rec.at });
    // 存不下（浏览器配额满了）就从最旧的开始删，直到存得进去
    while (index.length > HISTORY_MAX || !LS.set("ck:r:" + d.id, rec)) { const old = index.pop(); if (!old || old.id === d.id) return; LS.del("ck:r:" + old.id); }
    LS.set("ck:index", index);
    if (tkey) LS.set("ck:t:" + tkey, d.id);
    renderHistory();
  }
  const loadReport = (id) => { const r = LS.get("ck:r:" + id); return r && r.sents && r.result ? r : null; };
  function renderHistory() {
    const index = (LS.get("ck:index") || []).slice(0, 5), box = $("history-list");
    $("history").hidden = !index.length; box.textContent = "";
    // 旧记录的标题是“你粘贴的正文”，分不清；改用正文开头
    const titleOf = (x) => { if (!/^(你)?粘贴的正文$/.test(x.title || "")) return x.title; const r = LS.get("ck:r:" + x.id), t = r && r.sents ? r.sents.join("") : ""; return t ? "“" + t.slice(0, 22) + (t.length > 22 ? "…”" : "”") : x.title; };
    index.forEach((x) => box.append(h("button", { class: "sample", type: "button", title: titleOf(x), onclick: () => { location.hash = "#r=" + x.id; } }, h("span", { class: "tag", text: cellName(x) }), h("span", { class: "qt", text: titleOf(x) }))));
  }

  // ---------- 分享链接 ----------
  // 服务端不存报告，所以把整份结果压缩后放进网址的 # 后面（这部分不会发给服务器）。
  // 链接里带着服务端的签名：打开时核对，确认这是本站算出来的原样结果，不是别人自己编的。
  const b64 = { enc: (u8) => { let s = ""; u8.forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }, dec: (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) };
  async function pipe(u8, stream) { const out = new Response(new Blob([u8]).stream().pipeThrough(stream)); return new Uint8Array(await out.arrayBuffer()); }
  // 链接里只放服务端生成并签名的“结论摘要”（不含原文），长度在 1000 字符以内（实测 600 到 900），和原文长短无关。
  // 以前的链接带着原文全文，长文能到上万字符；旧链接仍然能打开（见 openShared）。
  async function shareLink(d) {
    if (typeof CompressionStream === "undefined" || !d || !d.sig) return null;
    const m = await api("/api/share/make", { sents: d.sents, question: d.question || "", result: d.result, sig: d.sig });
    return location.origin + "/#s=" + b64.enc(await pipe(new TextEncoder().encode(JSON.stringify({ ...m.c, g: m.g })), new CompressionStream("deflate-raw")));
  }
  // 核对签名：网关偶尔限流（429）或网络抖动，失败就等一会儿重试；三次都连不上时返回 offline，和“签名对不上”分开说
  async function shareCheck(body) {
    for (let k = 0; k < 3; k++) {
      try { return await api("/api/share/check", body); }
      catch (e) { await new Promise((ok) => setTimeout(ok, 800 * (k + 1) + Math.random() * 400)); }
    }
    return { ok: false, offline: true };
  }
  async function openSharedCard(p) {
    const { g, ...c } = p;
    const v = await shareCheck({ c, g });
    try { history.replaceState(null, "", location.pathname); } catch (x) {}
    setPhase("idle");
    const url = await makeShareCard(cardFromShare(p));
    const from = $("share-from"); from.hidden = false; from.className = "share-from" + (v.ok ? "" : " warn");
    from.textContent = (v.ok ? "别人分享给你的体检结论，已核对：是本站算出来的原样结果。" : v.offline ? "别人分享给你的体检结论。现在连不上服务器，暂时没法核对它是不是原样结果，稍后刷新可以再核对。" : "别人分享给你的体检结论，但没法确认是不是本站的原样结果（链接可能被改过），仅供参考。") + "链接里只有结论，不含原文；想看逐句标注，把原文贴进来自己体检。";
    $("share-try").hidden = false;
    $("share-out").src = url; $("share-dl").href = url; $("share-modal").hidden = false; $("share-x").focus();
  }
  async function openShared(code) {
    try {
      const p = JSON.parse(new TextDecoder().decode(await pipe(b64.dec(code), new DecompressionStream("deflate-raw"))));
      if (p && p.v === 2 && Array.isArray(p.r)) return await openSharedCard(p);
      if (!Array.isArray(p.s) || !p.r || !Array.isArray(p.r.labels)) throw new Error("bad");
      const v = await shareCheck({ sents: p.s, question: p.q, result: p.r, sig: p.g });
      resetReport();
      S.source = { title: p.t || p.q || "别人分享的体检报告", meta: "别人分享给你的报告", url: /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(p.u || "") ? p.u : "" };
      const note = $("share-note"); note.hidden = false; note.className = "notice plain" + (v.ok ? "" : " warn");
      note.textContent = v.ok ? "这是别人分享给你的报告。已核对：内容是本站算出来的原样结果，没有被改过。" : v.offline ? "这是别人分享给你的报告。现在连不上服务器，暂时没法核对它是不是原样结果，稍后刷新可以再核对。" : "这是别人分享给你的报告，但没法确认它是不是本站算出来的原样结果（链接可能被改过，或者服务重启过）。结论仅供参考，想确认可以把原文贴进来重新体检。";
      showReport({ id: "", sents: p.s.map(String), question: String(p.q || ""), result: p.r, facts: v.facts || null, sig: p.g, shared: true, cached: true });
    } catch (e) { try { history.replaceState(null, "", location.pathname); } catch (x) {} setPhase("idle"); showError({ message: "这个分享链接打不开", hint: "链接可能没复制完整。请对方重新发一次，或者把原文贴进来自己体检。" }); }
  }

  // ---------- 预先体检好的示例：直接回放，不调用模型，也不抓任何网页 ----------
  // 把一份完整结果拆成“逐步出现”的若干状态，交给和真实体检同一个播放器
  function replaySteps(r, n) {
    const cur = emptyResult(n), steps = [], keys = [];
    const snap = (labelsDone) => steps.push({ keys: keys.slice(), labelsDone, result: JSON.parse(JSON.stringify(cur)) });
    keys.push("summary"); cur.summary = r.summary.slice(0, Math.ceil(r.summary.length / 2)); snap(0); cur.summary = r.summary; snap(0);
    keys.push("labels"); cur.labels = r.labels;
    for (let m = 1; m <= 8; m++) snap(Math.round(n * m / 8));
    for (const key of ["strengths", "flags", "claims", "steps"]) { keys.push(key); cur[key] = []; (r[key] || []).forEach((x) => { cur[key].push(x); snap(n); }); if (!(r[key] || []).length) snap(n); }
    keys.push("experience"); snap(n);
    return steps;
  }
  async function playSample(sm) {
    $("input-error").hidden = true; resetReport();
    S.ctl = null; S.isUrl = false; S.sampleNow = sm;
    S.source = { title: sm.question, meta: "示例回答 · " + (sm.note || "我们自己写的模拟内容，不是真实的知乎回答") };
    setPhase("running"); renderSource(); buildMatrix("pending"); buildStepper(); setStep(2, "正在读全文…"); setBar(0.15); startTimer("示例是预先体检好的，直接回放");
    window.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" });
    buildText(sm.sents); window.CTScan && CTScan.begin(sm.sents); paint({ result: emptyResult(sm.sents.length), keys: [], labelsDone: 0 }, false);
    const player = S.player = makePlayer((data) => paint(data, false));
    await new Promise((ok) => setTimeout(ok, reduced() ? 0 : 500));
    replaySteps(sm.result, sm.sents.length).forEach((st) => player.push(st));
    await player.drain();
    if (S.phase !== "running" || S.sampleNow !== sm) return;
    showReport({ id: "", sents: sm.sents, question: sm.question, result: sm.result, facts: sm.facts || null, sig: sm.sig || "", sample: sm, cached: false, ms: sm.ms || 0 });
  }

  // ---------- 请求 ----------
  function makeErr(d, fallback) { return Object.assign(new Error((d && d.error) || fallback || "服务器出了点问题"), { hint: (d && d.hint) || "", code: d && d.code }); }
  const netErr = () => makeErr({ error: "连不上服务器", hint: "检查一下网络，然后再点一次。" });
  async function api(url, payload, signal) {
    let res;
    try { res = await fetch(url, payload ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal } : { signal }); }
    catch (e) { if (e.name === "AbortError") throw e; throw netErr(); }
    const d = await res.json().catch(() => null);
    if (!res.ok || !d) throw makeErr(d || { hint: "刷新页面再试一次。" });
    return d;
  }
  // 流式接口：一边收进度一边回调，最后返回 done 的内容
  async function sse(url, payload, on, signal) {
    let res;
    try { res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal }); }
    catch (e) { if (e.name === "AbortError") throw e; throw netErr(); }
    if (!(res.headers.get("content-type") || "").includes("text/event-stream")) throw makeErr(await res.json().catch(() => null));
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", final = null;
    for (;;) {
      let chunk;
      try { chunk = await reader.read(); } catch (e) { if (e.name === "AbortError") throw e; break; }
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const m = buf.slice(0, i).match(/^event: (\w+)\ndata: ([\s\S]*)$/); buf = buf.slice(i + 2);
        if (!m) continue;
        const data = JSON.parse(m[2]);
        if (m[1] === "error") throw makeErr(data);
        if (m[1] === "done") final = data; else on(m[1], data);
      }
    }
    if (!final) throw makeErr({ error: "连接中途断了", hint: "再点一次试试。刚才这篇如果已经分析完，会直接出结果。" });
    return final;
  }

  // ---------- 方格 ----------
  // 调侃玩笑不评论证档位：这时第二项是“不评”，方格上不点亮任何一格
  const cellOf = (r) => [r.tone === "激动" ? "激动" : "平静", r.reasoning === "不评" ? "不评" : COLS.includes(r.reasoning) ? r.reasoning : "一般"];
  const cellName = (r) => { const c = cellOf(r); return c[1] === "不评" ? "玩笑，不评档" : CELLS[c.join("|")][0]; };
  const cellClass = (row, col) => (row === "平静" && col === "偏颇" ? " warn" : "") + (col === "扎实" ? " c-ok" : "") + (row === "激动" && col === "偏颇" ? " c-hot" : "");
  function buildMatrix(state, r) {
    const box = $("matrix"), on = state === "result" ? cellOf(r) : null;
    const sig = state + "|" + (on ? on.join("|") : "");
    if (sig !== S.matrixSig) {
      S.matrixSig = sig;
      box.textContent = ""; box.className = "matrix " + state;
      box.append(h("span", { class: "ch" }), ...COLS.map((c) => h("span", { class: "ch", role: "columnheader", text: "论证" + c })));
      for (const row of ROWS) {
        box.append(h("span", { class: "rh", role: "rowheader", text: row === "平静" ? "语气平静/中性" : "语气激动" }));
        for (const col of COLS) {
          const key = row + "|" + col, isOn = on && on[0] === row && on[1] === col, can = state === "pending";
          box.append(h("div", { class: "cell" + cellClass(row, col) + (isOn ? " on" : "") + (can ? " guessable" : "") + (S.guess === key ? " guessed" : ""), role: can ? "button" : "cell", tabindex: can ? "0" : null, "aria-label": can ? "猜这篇落在「" + CELLS[key][0] + "」" : null, "aria-current": isOn ? "true" : null, "data-key": key, onclick: can ? () => guess(key) : null, onkeydown: can ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); guess(key); } } : null },
            h("span", { class: "gtag", text: "你猜" }),
            key === "平静|偏颇" && h("span", { class: "badge", text: "最需警惕" }), key === "平静|偏颇" && h("img", { class: "ks-cell", src: "/img/ks-warn.webp", alt: "" }),
            h("span", { class: "t", text: CELLS[key][0] }), h("span", { class: "d", text: CELLS[key][1] }), h("span", { class: "here", text: "这篇在这里" })));
        }
      }
    }
    const note = $("matrix-note"); note.textContent = ""; note.className = "matrix-note";
    if (state === "idle") { $("matrix-sub").textContent = "语气和论证是两回事，要分开看"; note.textContent = "右上角那一格最容易骗过人：写得越冷静，越容易被当成有道理。"; }
    else if (state === "pending") { $("matrix-sub").textContent = "正在判断这篇落在哪一格…"; note.textContent = S.guess ? "你猜的是「" + CELLS[S.guess][0] + "」。要先看完每一句，揭晓时对答案。" : "先猜猜看：你觉得这篇会落在哪一格？点一格，揭晓时对答案。"; }
    else {
      const warn = on[0] === "平静" && on[1] === "偏颇", joke = on[1] === "不评";
      if (S.guess) note.append(guessResult(S.guess, on));
      $("matrix-sub").textContent = "语气" + r.tone + " · " + (joke ? "玩笑，不评档" : "论证" + on[1]);
      if (joke) note.append("这篇是调侃玩笑，不按严肃论证评档。");
      if (warn) { note.className = "matrix-note alert-note"; note.append("语气平静，但论证偏颇：别因为写得冷静就当成理性。"); if (r.tone_note) note.append(h("small", { text: r.tone_note })); }
      else note.append(r.tone_note || "");
      if (r.genre) note.append(h("small", { text: "写法：" + r.genre + (r.genre_note ? "（" + r.genre_note.replace(/[。.]$/, "") + "）" : "") + "。" }));
      if (r.adjusted) note.append(h("small", { text: "说明：" + r.adjusted + "。" }));
      // 语气的依据：模型列出、并核对过原话确实在原文里的情绪信号，再按固定规则定档
      if (Array.isArray(r.tone_signals)) {
        const by = r.tone_signals.reduce((m, s) => (m[s.type] = (m[s.type] || 0) + 1, m), {}), names = Object.keys(by);
        const line = h("small", { class: "tone-why" }, names.length ? "语气的依据（每处都能在原文里找到原话）：" : "语气的依据：原文里没找到感叹、反问、贬损或强烈情绪词。");
        names.forEach((t, k) => line.append(h("button", { class: "linkish", type: "button", onclick: () => { const els = r.tone_signals.filter((s) => s.type === t).map((s) => S.sentEls[s.i - 1]).filter(Boolean); if (els.length) { go(els[0]); els.forEach(flash); } } }, t + " " + by[t] + " 处"), k < names.length - 1 ? "、" : "。"));
        note.append(line);
      }
      // 几次判断在大方向上有分歧时，如实说出来
      const tally = (xs) => Object.entries(xs.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})).map(([k, v]) => k + " " + v + " 次").join("、");
      if (r.split && r.split.tone) note.append(h("small", { text: r.votes + " 次判断的语气不一致（" + tally(r.split.tones) + "），这里取的是居中的结果。" }));
      if (r.split && r.split.reasoning) note.append(h("small", { text: r.votes + " 次判断的论证质量不一致（" + tally(r.split.reasonings) + "），这里取的是居中的结果，档位仅供参考。" }));
      if (r.cut) note.append(h("small", { text: "这次模型回得慢，限定时间内只判完了 " + r.votes + " 次（平时判 " + r.cut + " 次取共识），档位仅供参考。" }));
    }
  }
  // 揭晓：亮点绕方格转一圈再落到结果那一格，让“最后才下判断”有个着落
  // 先猜后看：体检进行中点一格猜答案，揭晓时对一下。猜对几次只记在这个浏览器里
  function guess(key) {
    if (S.phase !== "running") return;
    S.guess = key;
    $("matrix").querySelectorAll(".cell").forEach((c) => c.classList.toggle("guessed", c.dataset.key === key));
    $("matrix-note").textContent = "你猜的是「" + CELLS[key][0] + "」。要先看完每一句，揭晓时对答案。";
  }
  function guessResult(g, on) {
    const [gr, gc] = g.split("|"), right = gr === on[0] && gc === on[1];
    if (!S.guessDone) { S.guessDone = true; const st = LS.get("ck:guess") || { n: 0, ok: 0 }; st.n++; if (right) st.ok++; LS.set("ck:guess", st); }
    const st = LS.get("ck:guess") || { n: 1, ok: right ? 1 : 0 }, tally = st.n > 1 ? "（你一共猜了 " + st.n + " 次，猜对 " + st.ok + " 次）" : "";
    let say;
    if (on[1] === "不评") say = "这篇是玩笑或段子，不评论证档位，这次不算。";
    else if (right) say = "猜对了！" + (gr === "平静" && gc === "偏颇" ? "你没被冷静的语气骗到。" : "");
    else if (gr === "平静" && gc === "扎实" && on[0] === "平静" && on[1] === "偏颇") say = "你猜「冷静而有理」，实际是「看似理性」：写得冷静，确实最容易被当成有道理。";
    else if (gr === on[0]) say = "语气你看对了，论证没有：你猜「" + CELLS[g][0] + "」，实际是「" + CELLS[on.join("|")][0] + "」。看看下面标出来的句子。";
    else if (gc === on[1]) say = "论证你看对了，语气不一样：你猜「" + CELLS[g][0] + "」，实际是「" + CELLS[on.join("|")][0] + "」。";
    else say = "你猜「" + CELLS[g][0] + "」，实际是「" + CELLS[on.join("|")][0] + "」。";
    return h("div", { class: "guess-res" + (right ? " ok" : "") }, say + (on[1] === "不评" ? "" : tally));
  }
  function reveal() {
    const cells = [...$("matrix").querySelectorAll(".cell")];
    if (reduced() || cells.length !== 6 || cellOf(S.cur)[1] === "不评") return buildMatrix("result", S.cur);
    const on = cellOf(S.cur), target = ROWS.indexOf(on[0]) * 3 + COLS.indexOf(on[1]);
    const ring = [0, 1, 2, 5, 4, 3], seq = ring.slice();
    for (let k = 0; ring[k % 6] !== target; k++) seq.push(ring[k % 6]);
    seq.push(target);
    $("matrix").className = "matrix probing"; S.matrixSig = "probing";
    let k = 0;
    S.reveal = setInterval(() => {
      cells.forEach((c, idx) => c.classList.toggle("probe", idx === seq[k]));
      if (++k >= seq.length) { clearInterval(S.reveal); S.reveal = setTimeout(() => { S.reveal = null; if (S.cur && S.phase !== "idle") buildMatrix("result", S.cur); }, 160); }
    }, 75);
  }
  function miniMatrix(r) {
    const on = cellOf(r), box = h("div", { class: "mini", role: "img", "aria-label": "语气" + r.tone + "，论证" + on[1] });
    box.append(h("span", { class: "ch" }), ...COLS.map((c) => h("span", { class: "ch", text: c })));
    for (const row of ROWS) { box.append(h("span", { class: "rh", text: row })); for (const col of COLS) box.append(h("div", { class: "mc" + cellClass(row, col) + (on[0] === row && on[1] === col ? " on" : "") })); }
    return box;
  }

  // ---------- 状态切换 ----------
  // 示例回放、模型故障时的演示数据：不是对真实回答的真实体检
  const isMock = () => !!(S.report && (S.report.sample || S.report.demo || (S.report.result && S.report.result.demo)));
  function setPhase(phase) {
    S.phase = phase;
    const idle = phase === "idle", done = phase === "done";
    $("intro").hidden = !idle; $("input-card").hidden = !idle; $("how").hidden = !idle;
    $("source").hidden = idle; $("verdict-card").hidden = idle;
    $("report").hidden = idle || !S.sents.length;
    $("stepper").hidden = done; $("run-foot").hidden = done;
    $("card-retone").hidden = !done; $("copy-link").hidden = !done || isMock(); $("share-img").hidden = !done; if (!done) $("ct-replay").hidden = true;
    $("text-wrap").classList.toggle("scanning", phase === "running"); $("lks-busy").hidden = phase !== "running"; if (phase !== "running") $("think").hidden = true;
    document.title = idle ? "干货体检 · 语气平静，不等于理性" : ((S.source && S.source.title) || "体检报告") + " · 干货体检";
    if (idle) { window.CTScan && CTScan.stop(true); clearInterval(S.reveal); clearTimeout(S.reveal); S.reveal = null; S.matrixSig = ""; buildMatrix("idle"); clearInterval(S.timer); setBar(null); closePop(); }
    if (done) setBar(1);
  }
  function setBar(p) {
    const bar = $("run-bar");
    if (p == null) { bar.hidden = true; bar.firstElementChild.style.transform = "scaleX(.04)"; return; }
    bar.hidden = false; bar.firstElementChild.style.transform = "scaleX(" + p + ")";
    if (p >= 1) setTimeout(() => { if (S.phase !== "running") bar.hidden = true; }, 700);
  }
  function renderSource() {
    const s = S.source || {};
    $("source-title").textContent = s.title || "体检报告";
    const meta = $("source-meta"); meta.textContent = s.meta || "";
    if (s.url) { if (s.meta) meta.append(" · "); meta.append(h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, "看原文", icon("out"))); }
  }
  const COPY_GUIDE = [
    ["手机上", "在知乎 App 里打开这篇回答，长按正文，拖动选中全文（或点“全选”），点“复制”，再回到这里点输入框右下角的“粘贴”。"],
    ["电脑上", "在知乎网页点开这篇回答的全文，从第一句拖到最后一句选中，按 Ctrl+C（Mac 是 ⌘+C），再回到这里按 Ctrl+V 粘贴。"]
  ];
  function showError(e) {
    const box = $("input-error"); box.textContent = ""; box.hidden = false;
    put(box, h("img", { class: "ks-err", src: e.code === "rate_limited" ? "/img/ks-ball.webp" : "/img/ks-sleep.webp", alt: "" }), h("div", { class: "err-body" }, h("strong", { text: e.message || "出错了" }), e.hint && h("span", { text: e.hint })));
    // 链接抓不到时，告诉读者怎么把正文复制过来
    if (/^fetch_(failed|blocked|login|off)$/.test(e.code || "")) {
      box.append(h("div", { class: "guide" }, COPY_GUIDE.map(([k, v]) => h("div", {}, h("b", { text: k }), h("p", { text: v })))));
      $("src").focus(); $("src").select();
    }
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function toast(text) { const t = $("toast"); t.hidden = true; void t.offsetWidth; t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2400); }
  function updateQuota(left) {
    if (!left) return;
    const day = new Date().toDateString(), seen = LS.get("ck:left");
    if (seen && seen.d === day && seen.check < left.check) left = { ...left, check: seen.check };
    LS.set("ck:left", { d: day, check: left.check });
    S.health.left = left;
    const q = $("quota"); q.hidden = false; q.textContent = (window.innerWidth <= 400 ? "还能体检 " : "今天还能体检 ") + left.check + " 篇";   // 窄屏用短说法，免得撑宽顶栏
  }

  // ---------- 输入 ----------
  function detect() {
    const v = $("src").value.trim(), box = $("detect");
    $("clear").hidden = !v; box.className = "detect";
    if (!v) { box.textContent = ""; $("question").hidden = true; return null; }
    const m = v.match(/https?:\/\/\S+/), rest = m ? v.replace(m[0], "").trim() : v;
    if (m && rest.length < 80) {
      $("question").hidden = true;
      if (!/zhihu\.com/.test(m[0])) { box.textContent = "只认识知乎的链接。其他网站的内容，请把正文复制过来粘贴。"; return { mode: "badurl" }; }
      const known = (S.health.samples || []).some((x) => v.includes(x.url));   // 示例的正文已经存在服务器上，不用抓
      if (!S.health.canFetch && !known) { box.textContent = "这个站点暂时不能按链接抓取。电脑上用上面的“体检这篇”书签，手机上截图上传，或者把正文复制过来粘贴。"; return { mode: "nofetch" }; }
      box.className = "detect ok"; box.textContent = "识别为知乎链接：会先抓取全文，再开始体检。";
      return { mode: "url", url: v };
    }
    $("question").hidden = false;
    const max = S.health.maxChars || 6000;
    box.textContent = "识别为正文，约 " + v.length + " 字" + (v.length > max ? "。超过 " + max + " 字，只体检前 " + max + " 字。" : "。");
    return { mode: "text", text: v };
  }

  // ---------- 进度 ----------
  function buildStepper() {
    const ol = $("stepper"); ol.textContent = ""; S.stepEls = {};
    STEPS.forEach(([key, label]) => {
      if (key === "fetch" && !S.isUrl) return;
      const more = h("span", { class: "more" }), li = h("li", {}, h("span", { class: "dot" }, icon("check")), h("span", {}, label, more));
      S.stepEls[key] = { li, more }; ol.append(li);
    });
  }
  function setStep(active, more) {
    STEPS.forEach(([key], k) => {
      const el = S.stepEls && S.stepEls[key]; if (!el) return;
      const cls = k < active ? "done" : k === active ? "active" : "";
      if (el.li.className !== cls) el.li.className = cls;
      const text = key === "split" && k < active && S.sents.length ? "　共 " + S.sents.length + " 句" : k === active && more ? "　" + more : "";
      if (el.more.textContent !== text) el.more.textContent = text;
    });
  }
  function startTimer(tip) {
    clearInterval(S.timer); S.t0 = Date.now(); S.tip = tip;
    const tick = () => { $("elapsed").textContent = "已用 " + Math.round((Date.now() - S.t0) / 1000) + " 秒 · " + S.tip; };
    tick(); S.timer = setInterval(tick, 1000);
  }

  // ---------- 原文 ----------
  function buildText(sents) {
    S.sents = sents; S.sentEls = []; S.marks = new Map(); S.legendSig = ""; S.only = "";
    const body = $("text-body"); body.textContent = ""; body.removeAttribute("data-only"); body.scrollTop = 0;
    // 键盘也能用：Tab 进原文只停一次，方向键在句子之间移动，回车或空格打开这句的说明
    sents.forEach((s, k) => { const el = h("span", { class: "s", id: "s-" + (k + 1), text: s, role: "button", tabindex: k ? "-1" : "0", "aria-label": "第 " + (k + 1) + " 句：" + s.slice(0, 40), onclick: () => openPop(k + 1) }); S.sentEls.push(el); body.append(el, " "); });
    $("text-sub").textContent = "共 " + sents.length + " 句";
    buildStrip(sents); S.lastN = 0;
    $("report").hidden = false;
  }
  function flash(el) { el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1800); }
  function go(el) {
    if (!el) return;
    const fold = el.closest("details"); if (fold) fold.open = true;
    const r = el.getBoundingClientRect();
    if (window.innerWidth <= 900 && (r.top < 60 || r.bottom > window.innerHeight)) { S.backY = window.scrollY; $("back").hidden = false; }
    el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
    flash(el);
  }
  const jump = (i) => h("button", { class: "jump", type: "button", text: "第 " + i + " 句", title: "在原文里找到这一句", onclick: (ev) => { ev.stopPropagation(); go(S.sentEls[i - 1]); } });
  // 在原句里找到引用的那几个字。服务端核对时会忽略空白和各种引号，这里用同样的规则，再换算回原句里的起止位置
  function findQuote(s, q) {
    const skip = /[\s"“”'‘’「」『』《》]/, map = [];
    let norm = "";
    for (let k = 0; k < s.length; k++) if (!skip.test(s[k])) { norm += s[k]; map.push(k); }
    const nq = String(q || "").replace(/[\s"“”'‘’「」『』《》]/g, "");
    if (nq.length < 2) return null;
    const at = norm.indexOf(nq);
    return at < 0 ? null : [map[at], map[at + nq.length - 1] + 1];
  }
  // 原句；如果这条提醒引用了原话（已由服务端核对过确实在句子里），把那几个字标出来
  const quote = (i, q) => {
    const s = S.sents[i - 1] || "", span = findQuote(s, q);
    if (!span) return h("div", { class: "quote", text: "“" + s + "”" });
    return h("div", { class: "quote full" }, "“" + s.slice(0, span[0]), h("mark", { text: s.slice(span[0], span[1]) }), s.slice(span[1]) + "”");
  };
  // 鼠标移到一条说明上，原文里对应的句子跟着亮
  function link(li, i) {
    li.addEventListener("mouseenter", () => { const el = S.sentEls[i - 1], c = S.stripEls[i - 1]; if (el) el.classList.add("hl"); if (c) c.classList.add("hl"); });
    li.addEventListener("mouseleave", () => { const el = S.sentEls[i - 1], c = S.stripEls[i - 1]; if (el) el.classList.remove("hl"); if (c) c.classList.remove("hl"); });
    return li;
  }

  // ---------- 去知乎搜：搜索词用和“自动核对”同一套规则压到 30 字以内（去掉“据说、我觉得、大概”之类，优先保住数字和关键名词），规则照搬 src/evidence.mjs ----------
  const MAX = 30;
  const FILLER = ["据说", "听说", "有人说", "网上说", "我觉得", "我认为", "个人觉得", "大家都说", "其实", "基本上", "差不多", "大概", "大约", "左右", "可能", "应该", "似乎", "好像", "非常", "特别", "比较", "十分", "真的吗", "是不是", "对不对", "而且", "但是", "不过", "所以", "因为", "由于", "的话", "一直", "已经", "目前", "现在", "如今", "据统计", "数据显示", "报道称", "有报道"];
  const PARTICLES = "的了吗呢吧啊呀哦嘛着过地得";
  const TOKEN = /[0-9]+(?:[.,][0-9]+)*%?|[A-Za-z]+(?:[-'][A-Za-z]+)*|[一-鿿]+/g;
  const vlen = (s) => s.replace(/ /g, "").length;
  const trimSet = (s, chars) => { let a = 0, b = s.length; while (a < b && chars.includes(s[a])) a++; while (b > a && chars.includes(s[b - 1])) b--; return s.slice(a, b); };

  // 把说法压到 30 字以内，优先保住数字和关键名词
  function compressClaim(raw) {
    let text = trimSet(String(raw || "").trim().replace(/\s+/g, " "), "“”\"'《》()（）[]【】 ");
    if (!text) throw new Error("说法为空");
    if (vlen(text) <= MAX) return text;
    let cut = text;
    for (const w of FILLER) cut = cut.split(w).join(" ");
    cut = cut.replace(/\s+/g, " ").trim();
    if (cut && vlen(cut) <= MAX) return cut;
    const clauses = cut.split(/[，,。.；;！!？?、\n\r\t|/]+/).map((c) => trimSet(c.trim(), PARTICLES + " ")).filter(Boolean);
    const order = [...clauses.keys()].filter((i) => /[0-9]/.test(clauses[i])).concat([...clauses.keys()].filter((i) => !/[0-9]/.test(clauses[i])));
    let picked = [], used = 0;
    for (const i of order) { if (used + vlen(clauses[i]) > MAX) continue; picked.push(i); used += vlen(clauses[i]); }
    if (picked.length) return picked.sort((a, b) => a - b).map((i) => clauses[i]).join(" ");
    // 单个分句就超过长度：截取第一个分句（优先带数字的）的前 MAX 个字，比只挑出几个数字更像一句能搜的话
    const first = clauses.length ? clauses[order[0]] : cut;
    if (first && /[一-鿿A-Za-z]/.test(first)) return [...first.replace(/ /g, "")].slice(0, MAX).join("");
    let toks = cut.match(TOKEN) || text.match(TOKEN) || [];
    const idx = [...toks.keys()].filter((i) => /[0-9]/.test(toks[i])).concat([...toks.keys()].filter((i) => !/[0-9]/.test(toks[i])));
    picked = []; used = 0;
    for (const i of idx) { if (used + toks[i].length > MAX) continue; picked.push(i); used += toks[i].length; }
    if (picked.length) return picked.sort((a, b) => a - b).map((i) => toks[i]).join(" ");
    return text.slice(0, MAX);
  }
  const zhihuSearch = (text) => { let q; try { q = compressClaim(text); } catch (e) { q = String(text || "").slice(0, 30); } return "https://www.zhihu.com/search?type=content&q=" + encodeURIComponent(q); };

  // 点原文里的一句：弹出它的类型和相关说明
  function openPop(i) {
    const r = S.cur, el = S.sentEls[i - 1];
    if (!r || !el || !el.dataset.t) return;
    closePop();
    const type = el.dataset.t, rows = [];
    r.flags.forEach((f, k) => { if (f.i === i) rows.push(["e-flag", f.kind + (f.confidence === "中" ? "（把握一般）" : ""), f.note, "flag-" + k]); });
    r.strengths.forEach((g, k) => { if (g.i === i) rows.push(["e-good", "亮点", g.note, "good-" + k]); });
    r.claims.forEach((c, k) => { if (c.i === i) rows.push(["e-claim", "要核对", c.check || c.text, "claim-" + k]); });
    (r.tone_signals || []).forEach((s) => { if (s.i === i) rows.push(["e-tone", s.type, "“" + s.quote + "”", null]); });
    const dot = h("i"); dot.style.background = TYPE_COLOR[type];
    const pop = $("pop"); pop.textContent = "";
    put(pop, h("div", { class: "pop-h" }, h("b", { text: "第 " + i + " 句" }), h("span", { class: "type" }, dot, type), h("button", { class: "x", type: "button", "aria-label": "关闭", onclick: closePop }, icon("close"))),
      h("p", { class: "pop-d", text: TYPE_DESC[type] + (rows.length ? "" : "这一句没有需要特别留意的地方。") }),
      rows.length ? h("div", { class: "pop-list" }, rows.map(([cls, tag, text, id]) => id ? h("button", { class: "pop-row", type: "button", onclick: () => { closePop(); go($(id)); } }, h("em", { class: cls, text: tag }), text) : h("div", { class: "pop-row static" }, h("em", { class: cls, text: tag }), text))) : null);
    // 读者自己起疑的任何一句都能拿去查，不只是模型挑出来的“要核对的说法”
    pop.append(h("div", { class: "pop-acts" },
      h("a", { class: "btn tint small", href: zhihuSearch(S.sents[i - 1]), target: "_blank", rel: "noopener noreferrer" }, icon("search"), "去知乎搜这句"),
      h("button", { class: "btn ghost small", type: "button", onclick: async (e) => { try { await navigator.clipboard.writeText(S.sents[i - 1]); toast("这句已复制"); } catch (x) { toast("没复制成功，可以长按原文自己选"); } } }, "复制这句")));
    el.classList.add("open"); S.popEl = el; S.popAt = Date.now(); placePop(el);
  }
  function closePop() { $("pop").hidden = true; $("pop").classList.remove("wide"); $("pop-mask").hidden = true; if (S.popEl) { S.popEl.classList.remove("open"); S.popEl = null; } }

  // ---------- 报告 ----------
  function setCount(cardId, n) {
    const head = $(cardId).querySelector(".card-h"); let c = head.querySelector(".count");
    if (n == null) { if (c) c.remove(); return; }
    if (!c) { c = h("span", { class: "count" }); head.querySelector("h2").after(c); }
    c.textContent = n + " 条";
  }
  const skeleton = () => h("li", { class: "item" }, h("div", { class: "skel w60" }), h("div", { class: "skel w80" }), h("div", { class: "skel w40" }));
  // 清单只追加新出现的条目；状态变了（等待中 → 有内容 → 定稿）才整体重画
  function renderList(id, items, make, { pending, empty, final }) {
    const ul = $(id), mem = S.lists[id] || (S.lists[id] = { n: 0, key: "" });
    const mode = pending ? "pending" : items.length ? "items" : empty ? "empty" : "blank";
    const key = mode + (final ? "!" : "") + (mode === "empty" ? empty : "");
    if (key !== mem.key || items.length < mem.n) {
      const animate = !final && mode === "items";
      ul.textContent = "";
      if (mode === "pending") ul.append(skeleton());
      else if (mode === "empty") ul.append(h("li", { class: "empty", text: empty }));
      else items.forEach((it) => { const li = make(it); if (animate) li.classList.add("enter"); ul.append(li); });
    } else if (mode === "items" && items.length > mem.n) {
      items.slice(mem.n).forEach((it) => { const li = make(it); li.classList.add("enter"); ul.append(li); });
    }
    mem.n = items.length; mem.key = key;
  }

  function paint(p, final) {
    if (!final && window.CTScan) CTScan.update(p.result, p.labelsDone);
    const r = p.result, keys = p.keys || ALL_KEYS, last = keys[keys.length - 1];
    const has = (k) => final || (keys.includes(k) && k !== last);      // 这一项已经写完
    const started = (k) => final || keys.includes(k);                  // 这一项开始写了
    S.cur = r;
    if (keys.length) $("think").hidden = true;

    // 原文着色
    const n = final ? S.sents.length : Math.min(S.sents.length, p.labelsDone || 0);
    const fresh = [];
    S.sentEls.forEach((el, k) => { const t = k < n ? (r.labels[k] && r.labels[k].type) || "其他" : ""; if (el._t !== t) { el._t = t; fresh.push([el, S.stripEls[k], t, k]); } });
    // 模型常常一口气给出一大串句子类型：按顺序一句句点亮，而不是整篇同时变色
    const gap = final || reduced() ? 0 : Math.min(45, 1500 / Math.max(1, fresh.length));
    fresh.forEach(([el, cell, t, k], idx) => {
      const apply = () => { if (el._t !== t) return; setData(el, "t", t); if (cell) setData(cell, "t", t); if (t) el.title = "第 " + (k + 1) + " 句 · " + t; else el.removeAttribute("title"); };
      if (gap && idx) setTimeout(apply, idx * gap); else apply();
    });
    paintStrip(r);
    // 电脑上原文面板跟着归类进度往下走；定稿后回到开头
    if (window.innerWidth > 900) {
      const body = $("text-body");
      if (!final && n > S.lastN && S.sentEls[n - 1]) body.scrollTop = Math.max(0, S.sentEls[n - 1].offsetTop - body.clientHeight / 2);
      if (final && S.lastN) body.scrollTop = 0;
    }
    S.lastN = final ? 0 : n;

    renderVerdict(r, { has, started, last, final });

    renderList("strengths", r.strengths.map((g, k) => ({ g, k })), ({ g, k }) => link(h("li", { class: "item good", id: "good-" + k },
      h("div", { class: "head" }, h("span", { class: "dot-ok" }, icon("check")), h("span", { class: "main", text: g.note }), jump(g.i)), quote(g.i)), g.i),
      { pending: !started("strengths") || (!has("strengths") && !r.strengths.length), empty: "没找到特别突出的亮点。这不代表写得差，只是没有明显的加分项。", final });
    setCount("card-strengths", has("strengths") && r.strengths.length ? r.strengths.length : null);

    // 论证提醒：把握高的直接显示，把握一般的折叠
    const flagItem = ({ f, k }) => link(h("li", { class: "item flag" + (f.confidence === "中" ? " mid" : ""), id: "flag-" + k },
      h("div", { class: "head" }, h("button", { class: "kind", type: "button", title: "点开看这是哪种谬误", onclick: (ev) => { ev.stopPropagation(); openFallacy(f.kind, ev.currentTarget); } }, f.kind), h("span", { class: "main", text: f.note }), jump(f.i)), quote(f.i, f.quote),
      f.charitable && h("div", { class: "kv" }, h("i", { text: "善意理解" }), h("span", { text: f.charitable })), f.fix && h("div", { class: "kv" }, h("i", { text: "怎么补" }), h("span", { text: f.fix })),
      f.missing && h("div", { class: "kv" }, h("i", { text: "忽略的一面" }), h("span", { text: f.missing })),
      f.agree && r.votes > 1 && h("div", { class: "agree" + (f.agree >= r.votes ? " all" : "") }, r.votes + " 次独立判断里，" + (f.agree >= r.votes ? "每一次都" : "有 " + f.agree + " 次") + "指出了这一句" + (f.core === false ? "；不在这篇的主要论证上" : "")),
      final && S.report && h("button", { class: "fb", type: "button", onclick: (ev) => { ev.stopPropagation(); feedback(k, ev.currentTarget); } }, "这条判错了？告诉我们")), f.i);
    const all = r.flags.map((f, k) => ({ f, k })), hi = all.filter((x) => x.f.confidence !== "中"), mid = all.filter((x) => x.f.confidence === "中");
    renderList("flags", hi, flagItem, { pending: !started("flags") || (!has("flags") && !all.length), empty: has("flags") ? (all.length ? "没有把握高的论证问题。" : "没发现明显的论证问题。没查出问题，不等于说法一定对。") : "", final });
    renderList("flags-mid", mid, flagItem, { pending: false, empty: "", final });
    $("flags-fold").hidden = !mid.length; $("flags-fold").classList.toggle("plain", !hi.length && !has("flags"));
    $("flags-fold-h").textContent = "还有 " + mid.length + " 条次要的提醒（不在主要论证上，或几次判断没形成共识）";
    // 夹带推广：和论证无关，单独一张卡片
    const ads = r.ads || [];
    $("card-ads").hidden = !ads.length;
    renderList("ads", ads, (a) => link(h("li", { class: "item ad" }, h("div", { class: "head" }, h("span", { class: "main", text: a.note || "这一句在推销东西" }), jump(a.i)), quote(a.i, a.quote)), a.i), { pending: false, empty: "", final });
    setCount("card-flags", has("flags") && all.length ? all.length : null);
    renderKinds(all);

    renderList("claims", r.claims.map((c, k) => ({ c, k })), ({ c, k }) => claimItem(c, k, final),
      { pending: !started("claims") || (!has("claims") && !r.claims.length), empty: "没有需要核对的事实性说法。", final });
    $("claims-note").hidden = !(final && r.claims.length);
    setCount("card-claims", has("claims") && r.claims.length ? r.claims.length : null);

    $("card-steps").hidden = has("verdict") && r.verdict === "不必收藏";
    renderList("steps", r.steps, (s) => h("li", { class: "item step" }, h("div", { class: "head" }, h("label", { class: "main" }, h("input", { type: "checkbox" }), h("span", { text: s.step })), s.from.slice(0, 2).map(jump))),
      { pending: !started("steps") || (!has("steps") && !r.steps.length), empty: "这篇没有能直接照做的方法。", final });

    syncMarks(r);
    renderLegend(r, n);

    // 方格放在最后揭晓
    if (has("reasoning")) {
      if (!S.revealed) { S.revealed = true; reveal(); }
      else if (!S.reveal) buildMatrix("result", r);
    } else if (!S.reveal) buildMatrix("pending");

    if (!final) {
      const idx = !last || ["summary", "verdict", "verdict_reason", "labels"].includes(last) ? 2 : ["strengths", "flags"].includes(last) ? 3 : ["claims", "steps"].includes(last) ? 4 : 5;
      if (S.consensus) setStep(5, S.consensus);
      else setStep(idx, idx === 2 ? (last === "labels" ? n + " / " + S.sents.length + " 句" : "正在读全文…") : "");
      setBar(idx === 2 ? 0.2 + 0.3 * (S.sents.length ? n / S.sents.length : 0) : idx === 3 ? 0.62 : idx === 4 ? 0.8 : 0.93);
    }
  }

  // 结论卡：外壳只在“结论出没出、定没定稿”变化时重画，正在打字的两行只改文字
  function renderVerdict(r, { has, started, last, final }) {
    const v = $("verdict"), show = has("verdict");
    const demo = final && S.report && S.report.demo;
    const hasCell = show && r.reasoning && r.tone;
    const sig = [show ? r.verdict : "", show && r.caution ? 1 : 0, final ? 1 : 0, demo || "", hasCell ? r.tone + r.reasoning : ""].join("|");
    if (sig !== S.vSig) {
      S.vSig = sig; v.textContent = ""; S.vRef = {};
      if (show && !S.authorRun) {
        const [label, cls, ic] = VERDICT[r.verdict] || VERDICT["收藏"];
        // 第一眼看的是格子名（和六格一致），收不收藏降成小标签
        const cell = hasCell ? cellOf(r) : null, nm = cell ? (cell[1] === "不评" ? "玩笑，不评档" : CELLS[cell.join("|")][0]) : "";
        v.append(h("div", { class: "k", text: "体检结论" }),
          cell && h("div", { class: "vhead" }, h("span", { class: "vcell c-" + cell[1], text: nm }), h("span", { class: "vaxis", text: "语气" + cell[0] + " · 论证" + cell[1] })),
          h("div", { class: "tagline" }, h("span", { class: "vtag " + cls + (cell ? " small" : "") }, icon(ic), label),
            r.caution && h("span", { class: "pill warn", text: "有可取之处，但论证偏颇，别全信" }),
            demo && h("span", { class: "pill demo", text: demo === "replay" ? "演示：回放保存的真实结果" : "演示：假数据，别当真" })),
          S.vRef.reason = h("p", { class: "reason" }));
      }
      if (S.authorRun) v.append(h("div", { class: "k", text: "答主发表前自查" }));
      S.vRef.sumText = h("span"); S.vRef.sum = h("p", { class: "sum" }, h("i", { text: "这篇在讲：" }), S.vRef.sumText);
      v.append(S.vRef.sum);
      if (final && S.authorRun) put(v, authorList(r), composition(r), factsRow(S.report && S.report.facts, r), metaLine());
      if (final && !S.authorRun) {
        const fr = factsRow(S.report && S.report.facts, r); if (fr) fr.open = true;
        put(v, lookFirst(r), kanshan(r), h("details", { class: "how-judged fold plain" }, h("summary", { text: "怎么判的（句子比例、数得出来的几项）" }), composition(r), fr), metaLine());
      }
    }
    if (S.vRef.reason) { S.vRef.reason.textContent = started("verdict_reason") ? r.verdict_reason : ""; S.vRef.reason.hidden = !S.vRef.reason.textContent; S.vRef.reason.classList.toggle("typing", !final && last === "verdict_reason"); }
    S.vRef.sumText.textContent = r.summary || ""; S.vRef.sum.hidden = !(started("summary") && r.summary); S.vRef.sum.classList.toggle("typing", !final && last === "summary");
  }

  // 刘看山按结果换动作：论证偏颇举放大镜、一般托着下巴想、扎实举对勾。只在最终结果出来后显示。
  function kanshan(r) {
    const [img, say] = r.reasoning === "偏颇" ? ["warn", r.tone === "激动" ? "情绪很满，论据没跟上，标红的句子别直接信。" : "写得冷静，不等于有道理。先看标出来的几句。"]
      : r.reasoning === "扎实" ? ["good", "论据撑得住结论，可以放心参考。"]
      : r.reasoning === "不评" ? ["sway", "这篇是玩笑或段子，不评论证。"]
      : ["meh", "有可取的地方，但个别结论说得太满。"];
    return h("div", { class: "ks-say mini" }, h("img", { src: "/img/ks-" + img + ".webp", alt: "", width: 96, height: 96 }), h("p", {}, h("b", { text: "刘看山：" }), say));
  }

  // 读者的主要行动点：把握高的前 3 条提醒（没有提醒就列写得好的），点一下跳到原文那一句
  function lookFirst(r) {
    const cut = (t, n = 26) => { t = String(t || "").replace(/[。.；;，,\s]+$/, ""); return t.length > n ? t.slice(0, n) + "…" : t; };
    const at = (i) => () => { const el = S.sentEls[i - 1]; if (el) { go(el); flash(el); } };
    const flags = (r.flags || []).slice().sort((a, b) => (a.confidence === "中") - (b.confidence === "中")).slice(0, 3);
    const rows = flags.length ? flags.map((f) => ({ i: f.i, k: f.kind, q: f.quote || S.sents[f.i - 1], c: "flag" }))
      : (r.strengths || []).slice(0, 3).map((s) => ({ i: s.i, k: "写得好", q: S.sents[s.i - 1], c: "good" }));
    if (!rows.length) return null;
    return h("div", { class: "look" }, h("div", { class: "look-h", text: flags.length ? "先看这几句" : "写得好的几句" }),
      rows.map((x) => h("button", { class: "look-i " + x.c, type: "button", onclick: at(x.i) },
        h("span", { class: "look-k", text: x.k }), h("span", { class: "look-q", text: "“" + cut(x.q) + "”" }), h("span", { class: "look-n", text: "第 " + x.i + " 句 ›" }))));
  }

  // 答主发表前自查：判断和读者模式完全一样（同一套规则、判三次取共识），只是把结果整理成“发之前改什么”
  function authorList(r) {
    const at = (i) => () => { const el = S.sentEls[i - 1]; if (el) { go(el); flash(el); } };
    const nth = (i) => h("button", { class: "linkish au-at", type: "button", onclick: at(i), text: "第 " + i + " 句" });
    const cut = (t) => String(t || "").replace(/[。.；;，,\s]+$/, "");
    const [img, say] = r.reasoning === "偏颇" ? ["warn", r.tone === "激动" ? "语气偏冲，论据也没跟上：读者可能先被情绪劝退，再挑出说太满的地方。先改下面这几句。" : "语气很稳，但有几处结论超出了论据，较真的读者会挑出来。先改下面这几句。"]
      : r.reasoning === "扎实" ? ["good", r.tone === "激动" ? "论据撑得住结论，可以发了。语气有点冲，介意的话缓一缓，不影响论证。" : "论据撑得住结论，可以发了。"]
      : r.reasoning === "不评" ? ["sway", "这篇是玩笑或段子，不按严肃论证评。"]
      : ["meh", "整体站得住，个别地方说得太满，改掉就更稳。"];
    const hi = (r.flags || []).filter((f) => f.confidence !== "中"), mid = (r.flags || []).filter((f) => f.confidence === "中");
    const flagLi = (f) => h("li", {}, nth(f.i), "“" + cut(f.quote) + "”：" + cut(f.note) + "。", f.fix && h("span", { class: "au-fix" }, h("i", { text: "怎么补：" }), cut(f.fix) + "。"));
    const box = h("div", { class: "au" }, h("div", { class: "ks-say" }, h("img", { src: "/img/ks-" + img + ".webp", alt: "", width: 96, height: 96 }), h("p", {}, h("b", { text: "刘看山：" }), say)));
    put(box, h("h4", {}, r.reasoning === "扎实" ? "还可以更稳" : "先改这几句", h("small", { text: hi.length ? "三次判断里至少两次都指出" : "" })),
      hi.length ? h("ol", {}, hi.map(flagLi)) : h("p", { class: "au-none", text: "没有把握高的论证问题。" }));
    if (mid.length) put(box, h("h4", {}, "可以再看看", h("small", { text: "只有一次判断指出，把握一般" })), h("ol", {}, mid.map(flagLi)));
    if ((r.claims || []).length) put(box, h("h4", {}, "发之前自己核一下", h("small", { text: "工具不判断事实对不对" })),
      h("ol", {}, r.claims.map((c) => h("li", {}, nth(c.i), "“" + cut(c.text) + "”", c.check && h("span", { class: "au-fix" }, h("i", { text: "查什么：" }), cut(c.check) + "。")))));
    if ((r.strengths || []).length) put(box, h("h4", {}, "这些写得好，保留"), h("ol", {}, r.strengths.map((s) => h("li", {}, nth(s.i), "：" + cut(s.note) + "。"))));
    put(box, h("button", { class: "btn tint au-again", type: "button", onclick: () => { const t = S.authorText || (S.report && Array.isArray(S.report.sents) ? S.report.sents.join("") : ""); reset(); if (t) { $("src").value = t; detect(); } $("src").focus(); } }, icon("redo"), "改完再测一次"));
    return box;
  }

  // 数得出来的指标：不靠模型，同一段文字永远是同样的数。点一下在原文里标出是哪几句。
  function factsRow(f, r) {
    if (!f) return null;
    const show = (key) => { const els = (f.at[key] || []).map((i) => S.sentEls[i - 1]).filter(Boolean); if (!els.length) return toast("这一项是 0，原文里没有"); go(els[0]); els.forEach(flash); };
    const item = (n, label, unit, key) => h("button", { class: "fact", type: "button", title: (f.words[key] || []).length ? "数到的词：" + f.words[key].join("、") : "点一下在原文里标出来", onclick: () => show(key) }, h("b", { text: String(n) }), h("span", { text: unit + label }));
    const loud = f.n ? f.loud / f.n : 0, calm = r.tone !== "激动";
    const note = calm && loud >= 0.4 ? "感叹句和问句占了全文约 " + Math.round(loud * 10) + " 成，模型把语气判成了“" + r.tone + "”。两者不一定矛盾（问句可以很平静），但这个语气判断值得你自己再看一眼。"
      : !calm && f.loud === 0 ? "全文没有一句以感叹号或问号结尾，模型判“激动”靠的是用词，不是标点。" : "";
    return h("details", { class: "facts fold plain" }, h("summary", { class: "facts-h", text: "数得出来的几项（不靠模型判断，点开看）" }),
      h("div", { class: "facts-row" }, item(f.absolute, "绝对化用词", "处", "absolute"), item(f.hedge, "留余地的说法", "处", "hedge"), item(f.loud, "感叹句和问句", "句", "loud"), item(f.source, "提到出处或研究", "处", "source")),
      note && h("p", { class: "facts-note", text: note }));
  }
  async function feedback(k, btn) {
    btn.disabled = true;
    const f = S.report.result.flags[k], list = LS.get("ck:fb") || [];
    list.push({ at: new Date().toISOString(), i: f.i, kind: f.kind, note: f.note, sentence: S.sents[f.i - 1], vote: "wrong" });
    LS.set("ck:fb", list.slice(-200));
    try { if (S.report.id) await api("/api/feedback", { id: S.report.id, k, vote: "wrong" }); } catch (e) {}
    btn.textContent = "已记录，谢谢";
  }

  function composition(r) {
    const counts = {}; r.labels.forEach((l) => { counts[l.type] = (counts[l.type] || 0) + 1; });
    const total = r.labels.length || 1;
    const bar = h("div", { class: "bar", role: "img", "aria-label": "各类句子的大致比例" });
    TYPES.forEach((t) => { if (counts[t]) { const i = h("i", { title: t }); i.style.width = (counts[t] / total * 100) + "%"; i.style.background = TYPE_COLOR[t]; bar.append(i); } });
    const top = TYPES.filter((t) => t !== "其他" && counts[t]).sort((a, b) => counts[b] - counts[a]);
    const emo = (counts["情绪"] || 0) / total;
    // 情绪只说大方向，不给精确比例（两次体检之间不稳定）
    const emoText = emo === 0 ? "几乎没有情绪句" : emo <= 0.1 ? "有少量情绪句" : emo <= 0.3 ? "情绪句不少" : "情绪句很多";
    let line = top.length ? "以" + top[0] + "为主" + (top[1] && top[1] !== "情绪" ? "，其次是" + top[1] : "") + "；" + emoText + "。" : "";
    if (r.experience && r.experience.count > 0) line += "有 " + r.experience.count + " 处亲身经历的细节" + (r.experience.note ? "：" + r.experience.note.replace(/[。.]$/, "") : "") + "。";
    return h("div", { class: "comp" }, bar, h("p", { text: line }));
  }
  function metaLine() {
    const d = S.report;
    const parts = ["体检了 " + S.sents.length + " 句" + (d.truncated ? "（原文太长，只看了前面一部分）" : "")];
    if (d.result.votes > 1) parts.push(d.result.votes + " 次独立判断取共识");
    if (d.sample) parts.push("示例，预先体检好的结果");
    else if (d.shared) parts.push("来自分享链接");
    else if (d.local) parts.push("这篇你之前体检过，这是保存在这个浏览器里的结果");
    else if (d.cached) parts.push("这篇之前体检过，这是当时保存的结果");
    else parts.push("用时 " + Math.max(1, Math.round(d.ms / 1000)) + " 秒", "结果已保存，再看一次不会变");
    return h("p", { class: "meta-line", text: parts.join(" · ") });
  }

  // 原文里的小标记：按“哪一条说明”对号入座，只增删有变化的，已有的不动
  function syncMarks(r) {
    const want = new Map();
    const add = (key, i, cls, body, title) => want.set(key, { i, cls, body, title, sig: i + cls + title });
    r.flags.forEach((f, k) => add("flag-" + k, f.i, "m-flag" + (f.confidence === "中" ? " mid" : ""), "!", f.kind + "：" + f.note));
    r.strengths.forEach((g, k) => add("good-" + k, g.i, "m-good", "check", "亮点：" + g.note));
    r.claims.forEach((c, k) => add("claim-" + k, c.i, "m-claim", "?", "要核对：" + c.check));
    for (const [key, m] of S.marks) { const w = want.get(key); if (!w || w.sig !== m.sig) { m.el.remove(); S.marks.delete(key); } }
    for (const [key, w] of want) {
      if (S.marks.has(key)) continue;
      const anchor = S.sentEls[w.i - 1]; if (!anchor) continue;
      const el = h("button", { class: "mk " + w.cls, type: "button", title: w.title, "aria-label": w.title, onclick: (ev) => { ev.stopPropagation(); go($(key)); } }, w.body === "check" ? icon("check") : w.body);
      anchor.after(el); S.marks.set(key, { el, sig: w.sig });
    }
  }
  // 图例也是筛选器：点一种类型，原文里只突出这一类
  function renderLegend(r, n) {
    const present = TYPES.filter((t) => t !== "其他" && r.labels.slice(0, n).some((l) => l.type === t));
    const sig = present.join("|") + "#" + S.only;
    if (sig === S.legendSig) return;
    S.legendSig = sig;
    const lg = $("legend"); lg.textContent = "";
    present.forEach((t) => {
      const b = h("b"); b.style.background = TYPE_COLOR[t];
      lg.append(h("button", { class: "chip", type: "button", "aria-pressed": S.only === t ? "true" : "false", title: TYPE_DESC[t], onclick: () => { S.only = S.only === t ? "" : t; const body = $("text-body"); if (S.only) body.dataset.only = S.only; else delete body.dataset.only; renderLegend(S.cur, S.sents.length); } }, b, t));
    });
  }

  // ---------- 说法核对 ----------
  const VCLASS = { 有可靠依据: "v-ok", 只有转述: "v-weak", 证据冲突: "v-weak", 有反证: "v-bad", 没找到依据: "v-none" };
  const safeUrl = (u) => (/^https?:\/\//.test(u || "") ? u : null);
  function claimItem(c, k, final) {
    const box = h("div", { class: "verify", hidden: true });
    const btn = S.health.canVerify && h("button", { class: "btn tint small", type: "button", onclick: () => verify(c, btn, box) }, icon("search"), h("span", { text: "自动核对" }));
    return link(h("li", { class: "item claim", id: "claim-" + k },
      h("div", { class: "head" }, h("span", { class: "main", text: c.text }), jump(c.i)),
      c.check && h("div", { class: "kv" }, h("i", { text: "要核对" }), h("span", { text: c.check })),
      final && h("div", { class: "acts" }, btn, h("a", { href: zhihuSearch(c.text), target: "_blank", rel: "noopener noreferrer" }, "去知乎搜", icon("out"))),
      box), c.i);
  }
  async function verify(c, btn, box) {
    const label = btn.lastElementChild;
    btn.disabled = true; label.textContent = "核对中…"; box.hidden = false; box.textContent = "";
    const status = h("span", { text: "正在搜知乎和全网的证据…" }), sec = h("span", { class: "more" });
    box.append(h("div", {}, h("span", { class: "spin" }), status, sec));
    const t0 = Date.now(), tick = setInterval(() => { sec.textContent = "　已用 " + Math.round((Date.now() - t0) / 1000) + " 秒，一般 20 到 60 秒"; }, 1000);
    try {
      const d = await sse("/api/verify", { claim: c.text, id: (S.report && S.report.id) || "", self: (S.source && S.source.url) || "" }, (ev, data) => {
        if (ev !== "stage") return;
        status.textContent = data.stage === "search" ? "正在搜知乎和全网的证据…" : "搜到 " + data.total + " 条相关内容，正在逐条判断" + (data.done ? "（" + data.done + " / " + data.total + "）" : "") + "…";
      });
      renderVerify(box, d); label.textContent = "已核对"; updateQuota(d.left);
    } catch (e) {
      box.textContent = ""; box.append(h("strong", { text: e.message }), e.hint ? "　" + e.hint : "");
      btn.disabled = false; label.textContent = "再试一次";
    } finally { clearInterval(tick); }
  }
  function renderVerify(box, d) {
    box.textContent = "";
    box.append(h("div", { class: "vh" }, h("span", { class: "vv " + (VCLASS[d.verdict] || "v-none"), text: d.verdict }), h("span", { text: d.summary }),
      d.demo && h("span", { class: "pill demo", text: "演示：证据是真搜到的，结论是粗判的" })));
    if (d.better) box.append(h("div", { class: "better" }, h("i", { text: "更准确的说法：" }), d.better));
    const evItem = (x) => h("li", {}, h("span", { class: "st s-" + x.stance, text: x.stance }), h("div", {}, x.note,
      safeUrl(x.url) ? h("a", { href: x.url, target: "_blank", rel: "noopener noreferrer", text: (x.source === "web" ? "全网｜" : "知乎｜") + (x.title || "无标题") }) : null));
    const rel = d.items.filter((x) => x.stance !== "无关"), other = d.items.filter((x) => x.stance === "无关");
    if (rel.length) box.append(h("ul", { class: "ev" }, rel.map(evItem)));
    if (other.length) box.append(h("details", { class: "fold" }, h("summary", { text: "另外搜到 " + other.length + " 条，和这句说法关系不大" }), h("ul", { class: "ev" }, other.map(evItem))));
    if (!d.items.length) box.append(h("div", { class: "better", text: "一条相关内容都没搜到。可以点“去知乎搜”换个说法自己查。" }));
  }

  // ---------- 换语气再测 ----------
  const flagsOf = (r) => r.flags.filter((f) => f.kind !== "情绪煽动").length;
  async function retone(kind) {
    const orig = S.report, name = kind === "hot" ? "激动" : "冷静";
    const btns = [$("retone-calm"), $("retone-hot")]; btns.forEach((b) => { b.disabled = true; });
    let box = $("cmp-" + kind); if (box) box.remove();
    box = h("div", { class: "cmp", id: "cmp-" + kind }); $("retone-out").prepend(box);
    const status = h("span", { text: "正在把原文改成" + name + "语气（只改语气，论点和论据一条不动）…" }), sec = h("span", { class: "more" });
    const preview = h("div", { class: "preview", hidden: true });
    box.append(h("div", { class: "prog" }, h("span", { class: "spin" }), status, sec), preview);
    box.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "nearest" });
    const t0 = Date.now(), tick = setInterval(() => { sec.textContent = "　已用 " + Math.round((Date.now() - t0) / 1000) + " 秒"; }, 1000);
    let total = 0;
    try {
      const pre = orig.sample && orig.sample.retone && orig.sample.retone[kind];
      if (pre) {   // 示例的换语气结果也是预先算好的，直接回放
        preview.hidden = false;
        for (let i = 40; i < pre.text.length; i += 40) { preview.textContent = pre.text.slice(0, i); preview.scrollTop = preview.scrollHeight; await new Promise((ok) => setTimeout(ok, reduced() ? 0 : 25)); }
        status.textContent = "改写好了，正在用同样的标准体检改写版…"; await new Promise((ok) => setTimeout(ok, reduced() ? 0 : 900));
        renderCompare(box, kind, orig, { text: pre.text, check: { result: pre.result, facts: pre.facts, demo: false }, origFacts: orig.sample.facts, rewriteDemo: false });
        return;
      }
      // 分两步：先改写，再拿改写稿体检。每一步都在云函数 60 秒的超时内；断线的那一步自动重试一次
      const onEv = (ev, data) => {
        if (ev === "rewrite") { preview.hidden = false; preview.textContent = data.text; preview.scrollTop = preview.scrollHeight; }
        else if (ev === "stage" && data.stage === "check") { total = data.sents.length; status.textContent = "改写好了，正在用同样的标准体检改写版…"; }
        else if (ev === "think") status.textContent = "正在体检改写版：模型在想，已想了 " + data.chars + " 字…";
        else if (ev === "stage" && data.stage === "consensus") status.textContent = "正在体检改写版：第一次判完了，正在和另外 " + (data.votes - 1) + " 次对表…";
        else if (ev === "partial") { const last = data.keys[data.keys.length - 1]; status.textContent = "正在体检改写版：" + (last === "labels" ? "逐句归类 " + data.labelsDone + " / " + total : ["strengths", "flags"].includes(last) ? "找亮点和论证问题" : ["claims", "steps"].includes(last) ? "挑出要核对的说法" : ["experience", "tone", "reasoning", "tone_note"].includes(last) ? "判断语气和论证" : "读全文") + "…"; }
      };
      const base = { id: orig.id || "", sents: orig.sents, question: orig.question || "", kind };
      const call = async (payload) => { for (let attempt = 0; ; attempt++) { try { return await sse("/api/retone", payload, onEv); } catch (e) { if (attempt || e.message !== "连接中途断了") throw e; status.textContent = "连接断了一下，正在重新连上…"; } } };
      const rw = await call({ ...base, phase: "rewrite" });
      status.textContent = "改写好了，正在用同样的标准体检改写版…";
      const out = { ...(await call({ ...base, phase: "check", text: rw.text, rtok: rw.rtok })), rewriteDemo: rw.rewriteDemo };
      renderCompare(box, kind, orig, out); updateQuota(out.left);
    } catch (e) {
      box.textContent = ""; box.append(h("div", { class: "alert" }, h("strong", { text: e.message }), e.hint && h("span", { text: e.hint })));
    } finally { clearInterval(tick); btns.forEach((b) => { b.disabled = false; }); }
  }
  // 轨迹方格：一张图上标出原文和改写后各落在哪一格
  function trajMatrix(a, b) {
    const ca = cellOf(a), cb = cellOf(b), same = ca.join() === cb.join();
    const box = h("div", { class: "traj", role: "img", "aria-label": "原文在语气" + a.tone + "、论证" + ca[1] + "；改写后在语气" + b.tone + "、论证" + cb[1] });
    box.append(h("span", { class: "ch" }), ...COLS.map((c) => h("span", { class: "ch", text: "论证" + c })));
    for (const row of ROWS) {
      box.append(h("span", { class: "rh", text: row }));
      for (const col of COLS) {
        const isFrom = ca[0] === row && ca[1] === col, isTo = cb[0] === row && cb[1] === col;
        box.append(h("div", { class: "tc" + cellClass(row, col) + (isTo ? " to" : isFrom ? " from" : "") },
          h("span", { class: "tn", text: CELLS[row + "|" + col][0] }),
          isTo ? h("span", { class: "tl", text: same ? "原文和改写后都在这里" : (ca[1] === cb[1] ? (ROWS.indexOf(cb[0]) < ROWS.indexOf(ca[0]) ? "↑ " : "↓ ") : "") + "改写后到这里" }) : isFrom ? h("span", { class: "tl", text: "原文在这里" }) : null));
      }
    }
    return box;
  }
  function renderCompare(box, kind, orig, out) {
    const a = orig.result, b = out.check.result, ca = cellOf(a), cb = cellOf(b), name = kind === "hot" ? "激动" : "冷静";
    const toneMoved = a.tone !== b.tone, reasonMoved = ca[1] !== cb[1];
    let cls, head, small;
    if (reasonMoved) { cls = "moved"; head = "论证判断从「" + ca[1] + "」变成了「" + cb[1] + "」"; small = "只改语气，论证判断本不该变。这是模型判断的波动（同一篇判两次，论证结论大约九成一致），也可能是改写时动到了论点。可以展开下面的改写全文对照。"; }
    else if (ca[0] !== cb[0] && cb.join("|") === "平静|偏颇") { cls = "alarm"; head = "改得冷静之后，它落进了「看似理性」这一格"; small = "论证判断还是「偏颇」，一条论据都没多，变的只有语气。读起来更像在讲道理了，这正是最需要警惕的情况。"; }
    else if (ca[0] !== cb[0] && ca.join("|") === "平静|偏颇") { cls = ""; head = "改得激动之后，论证判断还是「偏颇」"; small = "同样的论证，带上情绪反而更容易被一眼看穿；写得冷静的那一版才更容易骗过人。"; }
    else if (toneMoved) {
      cls = ""; head = "语气从「" + a.tone + "」变成了「" + b.tone + "」，论证判断还是「" + cb[1] + "」";
      small = (kind === "hot" && b.tone === "中性" ? "语气分平静、中性、激动三档：改写后情绪变多了，但还没到「激动」那一档。" : kind === "calm" && b.tone === "中性" ? "语气分平静、中性、激动三档：改写后情绪少了，但还没到「平静」那一档。" : "") + "体检看的是论证，不是语气。";
    }
    else { cls = "same"; head = "语气和论证判断都没变：还是「" + b.tone + "」「" + cb[1] + "」"; small = kind === "calm" ? (a.tone === "激动" ? "改写不能删论点，贬损和绝对的说法还在，所以语气没被压下来；论证判断也没有因为换了说法而改变。" : "原文本来就比较平静，改写后变化不大。") : (a.tone === "激动" ? "原文本来就很激动，改写后变化不大。" : "改写后的语气变化还不够明显；论证判断没有变。"); }
    // 改成激动但没判到“激动”：用数出来的句数把原因讲清楚（判断规则不为了演示去迁就感叹号，见 2026-12-02 离线验证：按感叹句占比定档会让真实回答的语气一致率变差）
    if (kind === "hot" && b.tone !== "激动" && out.check.facts && out.check.facts.loud) small += " 改写稿里有 " + out.check.facts.loud + " 句以感叹号或问号结尾，但体检判「激动」看的是整篇有没有在发火、讥讽或攻击，光加感叹号只算情绪多了一些。";
    const chg = (moved, good) => h("span", { class: "chg" + (moved ? (good ? " yes" : " bad") : ""), text: moved ? "变了" : "没变" });
    const col = (title, r, isNew, f) => h("div", { class: "cmp-col" }, h("h3", { text: title }), h("dl", {},
      h("dt", { text: "语气" }), h("dd", {}, r.tone, isNew && chg(toneMoved, true)),
      h("dt", { text: "论证" }), h("dd", {}, cellOf(r)[1], isNew && chg(reasonMoved, false)),
      h("dt", { text: "论证提醒" }), h("dd", { text: flagsOf(r) + " 条", title: "不算“情绪煽动”这一类" }),
      h("dt", { text: "结论" }), h("dd", { text: (VERDICT[r.verdict] || VERDICT["收藏"])[0] }),
      Array.isArray(r.tone_signals) && h("dt", { text: "带情绪的地方" }), Array.isArray(r.tone_signals) && h("dd", { text: r.tone_signals.length + " 处" }),
      f && h("dt", { class: "counted", text: "感叹句和问句" }), f && h("dd", { class: "counted", text: f.loud + " / " + f.n + " 句" }),
      f && h("dt", { class: "counted", text: "绝对化用词" }), f && h("dd", { class: "counted", text: f.absolute + " 处" })));
    const demo = out.rewriteDemo || out.check.demo;
    box.textContent = "";
    put(box, h("div", { class: "cmp-say " + cls }, head, h("small", { text: small })),
      trajMatrix(a, b),
      h("div", { class: "cmp-grid" }, col("原文", a, false, out.origFacts), col("改成" + name + "语气后", b, true, out.check.facts)),
      out.origFacts && h("p", { class: "note", text: "每栏最后两行是直接数出来的，不靠模型：感叹句和问句的数量反映语气有没有真的改掉，绝对化用词的次数反映论证的说法有没有被动过。" }),
      demo && h("p", { class: "note" }, h("span", { class: "pill demo", text: demo === "replay" ? "演示：回放之前评测时保存的改写和体检结果" : "演示：假改写、假结果，只用来看界面" })),
      h("details", { class: "fold" }, h("summary", { text: "看改成" + name + "语气后的全文" }), h("div", { class: "preview", text: out.text })),
      h("p", { class: "note", text: "“论证提醒”的条数不算“情绪煽动”这一类，因为它本来就跟着语气走。" }));
  }

  // ---------- 全文一览 ----------
  function setData(el, key, val) { if ((el.dataset[key] || "") === val) return; if (val) el.dataset[key] = val; else delete el.dataset[key]; }
  function buildStrip(sents) {
    const box = $("strip"); box.textContent = "";
    box.className = "strip" + (sents.length > 90 ? " packed" : sents.length > 45 ? " dense" : "");
    S.stripEls = sents.map((s, k) => {
      const c = h("button", { class: "sc", type: "button", "aria-label": "第 " + (k + 1) + " 句", onclick: () => go(S.sentEls[k]) }, h("i", { class: "sp" }), h("i", { class: "sb" }));
      c.style.flexGrow = String(Math.max(4, Math.min(s.length, 90)));
      c.addEventListener("mouseenter", () => S.sentEls[k] && S.sentEls[k].classList.add("hl"));
      c.addEventListener("mouseleave", () => S.sentEls[k] && S.sentEls[k].classList.remove("hl"));
      box.append(c); return c;
    });
  }
  function paintStrip(r) {
    const by = {};
    r.flags.forEach((f) => { const m = by[f.i] || (by[f.i] = {}); if (f.confidence !== "中") m.f = 1; else m.m = 1; });
    r.strengths.forEach((g) => { (by[g.i] || (by[g.i] = {})).g = 1; });
    r.claims.forEach((c) => { (by[c.i] || (by[c.i] = {})).c = 1; });
    S.stripEls.forEach((c, k) => {
      const m = by[k + 1] || {}, t = S.sentEls[k]._t || "";
      setData(c, "m", m.f ? "f" : m.m ? "m" : ""); setData(c, "g", m.g ? "1" : ""); setData(c, "c", m.c ? "1" : "");
      c.title = "第 " + (k + 1) + " 句" + (t ? " · " + t : "") + (m.f || m.m ? " · 有论证提醒" : "");
    });
  }

  // ---------- 这是什么谬误 ----------
  function placePop(anchor) {
    const pop = $("pop"); pop.hidden = false;
    if (isPhone()) { $("pop-mask").hidden = false; pop.style.left = ""; pop.style.top = ""; return; }
    const a = anchor.getClientRects()[0] || anchor.getBoundingClientRect(), ph = pop.offsetHeight, pw = pop.offsetWidth;
    let top = a.bottom + 8; if (top + ph > window.innerHeight - 12) top = Math.max(60, a.top - ph - 8);
    pop.style.left = Math.max(12, Math.min(a.left, window.innerWidth - pw - 12)) + "px"; pop.style.top = top + "px";
  }
  function openFallacy(kind, anchor) {
    const f = S.fallacies[kind];
    closePop();
    const pop = $("pop"); pop.textContent = "";
    const row = (k, v) => v && h("div", { class: "pop-kv" }, h("i", { text: k }), h("span", { text: v }));
    put(pop, h("div", { class: "pop-h" }, h("b", { text: kind }), f && f.en && h("span", { class: "type", text: f.en }), h("button", { class: "x", type: "button", "aria-label": "关闭", onclick: closePop }, icon("close"))));
    if (!f) pop.append(h("p", { class: "pop-d", text: "这是一类论证上的提醒。" }));
    else put(pop, h("p", { class: "pop-def", text: f.definition }),
      row("学名", f.zh && f.zh !== kind ? f.zh : ""), row("常见句式", f.pattern), row("例子", f.example), row("什么时候不算", f.boundary),
      f.ask.length ? h("div", { class: "pop-kv" }, h("i", { text: "自己判断时问" }), h("span", {}, f.ask.map((q) => h("span", { class: "ask", text: q })))) : null,
      h("p", { class: "pop-src", text: "定义来自开源目录 logic-fallacy-audit（MIT 协议）。被提醒不等于说错了，先看善意的理解。" }));
    pop.classList.add("wide"); placePop(anchor);
  }
  function renderKinds(all, done) {
    const box = $("flag-kinds"), count = {};
    all.forEach(({ f }) => { count[f.kind] = (count[f.kind] || 0) + 1; });
    const names = Object.keys(count), sig = names.map((k) => k + count[k]).join("|");
    box.hidden = !names.length;
    if (sig === S.kindsSig) return;
    S.kindsSig = sig; box.textContent = "";
    if (!names.length) return;
    box.append(h("span", { class: "kinds-h", text: "识别出的论证问题" }), ...names.map((k) => h("button", { class: "kchip", type: "button", title: "点开看这是什么", onclick: (ev) => { ev.stopPropagation(); openFallacy(k, ev.currentTarget); } }, k, count[k] > 1 && h("em", { text: "×" + count[k] }))));
  }

  // ---------- 匀速播放 ----------
  // 真实模型是“想十来秒，然后两秒内把结果全吐出来”。收到的进度先排队，按固定节奏一条条画，读者才看得清逐句上色的过程。
  // 每条进度都是到那一刻为止的完整状态，所以积压多了可以直接跳过旧的。
  function makePlayer(onItem) {
    const q = []; let timer = null, idle = null;
    const tick = () => {
      if (!q.length) { clearInterval(timer); timer = null; if (idle) { idle(); idle = null; } return; }
      while (q.length > 14) q.shift();
      onItem(q.shift());
    };
    return {
      push(x) { q.push(x); if (!timer) { tick(); timer = setInterval(tick, reduced() ? 10 : 160); } },
      drain() { return new Promise((ok) => { if (!timer && !q.length) ok(); else idle = ok; }); },
      clear() { q.length = 0; clearInterval(timer); timer = null; idle = null; }
    };
  }

  // ---------- 自动演示 ----------
  const tourSample = () => { const pre = (S.prebuilt || []).find((x) => cellOf(x.result).join("|") === "激动|偏颇" && x.retone && x.retone.calm) || (S.prebuilt || [])[0]; if (pre) return pre; const list = S.health.samples || []; return list.find((x) => x.cell && x.cell[0] === "激动" && x.cell[1] === "偏颇") || list[0]; };
  const TOUR = [
    { sel: ".matrix-card", text: "语气和论证是两回事。右上角这一格最危险：写得很冷静，结论却超出了论据。接下来拿一篇示例回答演示。", next: "开始演示", before: () => { if (S.phase !== "idle") reset(); }, after: () => { const s = tourSample(); if (s && s.sents) playSample(s); else if (s) { $("src").value = s.url; detect(); start(); } } },
    { sel: "#verdict-card", text: "正在逐句看：先给每句归类，再找论证上的问题，语气和论证放到最后才下判断。", wait: () => S.phase === "done" || S.phase === "idle" },
    { sel: ".matrix-card", text: () => (S.cur && S.phase === "done" ? "这篇落在「" + cellName(S.cur) + "」：语气" + S.cur.tone + "，论证" + cellOf(S.cur)[1] + "。" : "方格会告诉你这篇落在哪一格。") },
    { sel: "#card-strip", text: "全文一览：每句一格，颜色是句子类型，凸起的是有论证提醒的句子。一眼看出问题集中在哪一段，点一下就跳到原文。" },
    { sel: "#card-flags", text: "每条提醒都写了断在哪里、善意的理解、怎么补。点橙色的名字，可以看这是哪一种逻辑谬误、什么时候不算。是提醒，不是判错。" },
    { sel: "#card-claims", text: "能在公开资料里查证的说法，点「自动核对」，会去知乎和全网找依据，并告诉你能不能直接引用。" },
    { sel: "#card-retone", text: "现在做个实验：把这篇原样改成冷静的语气，论点和论据一条不动，再体检一次。", next: "改成冷静再测", after: () => { if (S.phase === "done" && !$("retone-calm").disabled) retone("calm"); } },
    { sel: () => (document.querySelector("#cmp-calm .cmp-say") ? "#cmp-calm" : "#card-retone"), text: () => { const say = document.querySelector("#cmp-calm .cmp-say"); return say ? (say.classList.contains("alarm") ? "语气变了，论证判断没变。同一篇内容只是换了口气，就从“一眼能看穿”变成了“看似理性”。语气平静，不等于理性。" : "看方格上的轨迹：改写前后各落在哪一格。体检看的是论证，不是语气。") : "正在改写并重新体检，稍等…"; }, wait: () => !!document.querySelector("#cmp-calm .cmp-say, #cmp-calm .alert"), next: "结束" }
  ];
  function tourPlace() {
    const step = TOUR[S.tour], sel = step && (typeof step.sel === "function" ? step.sel() : step.sel), el = sel && document.querySelector(sel), ring = $("tour-ring");
    if (el) { const fold = el.closest("details"); if (fold) fold.open = true; }
    if (!el || el.hidden || !el.offsetParent) { ring.hidden = true; return; }
    // 讲解的对象换了（比如对比结果出来了），把它滚到讲解条上方看得见的位置
    if (sel !== S.tourSel) { S.tourSel = sel; el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); }
    const r = el.getBoundingClientRect();
    ring.hidden = false;
    ring.style.left = (r.left + window.scrollX - 6) + "px"; ring.style.top = (r.top + window.scrollY - 6) + "px";
    ring.style.width = (r.width + 12) + "px"; ring.style.height = (r.height + 12) + "px";
    const next = $("tour-next"), ready = !step.wait || step.wait();
    next.disabled = !ready; next.textContent = ready ? (step.next || "下一步") : "分析中…";
    $("tour-text").textContent = typeof step.text === "function" ? step.text() : step.text;
  }
  function tourShow(k) {
    if (k >= TOUR.length) return tourEnd();
    S.tour = k;
    const step = TOUR[k];
    if (step.before) step.before();
    $("tour-tip").hidden = false;
    const dots = $("tour-dots"); dots.textContent = ""; TOUR.forEach((_, i) => dots.append(h("i", { class: i === k ? "on" : "" })));
    S.tourSel = null; $("tour-end").hidden = k === TOUR.length - 1;
    tourPlace();
    clearInterval(S.tourTimer); S.tourTimer = setInterval(tourPlace, 250);
  }
  function tourEnd() { clearInterval(S.tourTimer); S.tour = null; $("tour-ring").hidden = true; $("tour-tip").hidden = true; }

  // ---------- 主流程 ----------
  function resetReport() {
    S.authorRun = false; S.guess = null; S.guessDone = false;
    S.sents = []; S.sentEls = []; S.report = null; S.cur = null; S.lists = {}; S.marks = new Map(); S.vSig = null; S.vRef = {}; S.revealed = false; S.legendSig = ""; S.only = ""; S.kindsSig = null; S.stripEls = []; S.lastN = 0; S.consensus = ""; S.sampleNow = null;
    if (S.player) S.player.clear();
    ["strengths", "flags", "flags-mid", "ads", "claims", "steps", "retone-out", "verdict", "legend", "text-body", "strip", "flag-kinds"].forEach((id) => { $(id).textContent = ""; });
    ["card-strengths", "card-flags", "card-claims"].forEach((id) => setCount(id, null));
    $("card-map").hidden = true; $("amap").textContent = "";
    $("flags-fold").hidden = true; $("flags-fold").open = false; $("claims-note").hidden = true; $("flag-kinds").hidden = true; $("think").hidden = true; $("card-ads").hidden = true;
  }
  async function start() {
    $("input-error").hidden = true;
    const d = detect();
    if (!d) { showError({ message: "还没有内容", hint: "把知乎回答的链接，或者回答的正文，粘贴到上面的框里。" }); $("src").focus(); return; }
    if (d.mode === "badurl") return showError({ message: "只支持知乎的链接", hint: "其他网站的内容，请把正文复制过来直接粘贴。" });
    if (d.mode === "nofetch") return showError({ message: "这个站点暂时不能按链接抓取", hint: "", code: "fetch_off" });
    resetReport();
    S.authorRun = !!S.author; S.authorText = $("src").value;
    S.ctl = new AbortController(); S.isUrl = d.mode === "url";
    const typedQ = $("question").value.trim();
    const from = S.fromPage; S.fromPage = null;
    const head = $("src").value.replace(/\s+/g, " ").trim(); S.source = { title: S.isUrl ? "正在打开这篇知乎内容…" : typedQ || "“" + head.slice(0, 22) + (head.length > 22 ? "…”" : "”"), meta: S.isUrl ? "" : from ? "来自知乎" + (from.a ? " · " + from.a : "") + " · 开头“" + head.slice(0, 18) + (head.length > 18 ? "…" : "") + "”" : S.fromShots ? "来自你上传的截图（文字在你的设备上识别）" : "直接粘贴的正文", url: !S.isUrl && from ? from.u : "" };
    S.fromShots = false;
    const player = S.player = makePlayer((data) => paint(data, false));
    setPhase("running"); renderSource(); buildMatrix("pending"); buildStepper();
    setStep(S.isUrl ? 0 : 2, S.isUrl ? "" : "正在读全文…"); setBar(S.isUrl ? 0.06 : 0.15);
    startTimer(S.isUrl ? "抓取大约要 10 秒" : "一般半分钟到一分半");
    window.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" });
    try {
      let text = d.text, question = typedQ, url = from ? from.u : "";
      if (S.isUrl) {
        const f = await api("/api/fetch", { url: d.url }, S.ctl.signal);
        text = f.text; question = f.question || f.title; url = f.url;
        S.source = sourceOf(f); renderSource(); updateQuota(f.left); document.title = S.source.title + " · 干货体检";
        S.tip = "一般半分钟到一分半"; setStep(2, "正在读全文…"); setBar(0.15);
      }
      const tkey = await textKey(text, question), known = loadReport(LS.get("ck:t:" + tkey) || "");
      if (known) { player.clear(); showReport({ ...known, cached: true, local: true }); if (from) sendBack(known, from); return; }
      const onEv = (ev, data) => {
        if (ev === "meta") { if (S.sentEls.length) return; buildText(data.sents); window.CTScan && CTScan.begin(data.sents); paint({ result: emptyResult(data.sents.length), keys: [], labelsDone: 0 }, false); }
        else if (ev === "think") { setStep(2, "正在逐句分析，通常半分钟到一分半…"); }
        else if (ev === "stage" && data.stage === "consensus") { S.consensus = "第一次判完了，正在和另外 " + (data.votes - 1) + " 次对表…"; setStep(5, S.consensus); setBar(0.95); }
        else if (ev === "partial") player.push(data);
      };
      // 连接中途断了自动重连一次：服务器上这篇还在算就接着等，已经算完就直接拿结果，不会重复计次
      let final;
      for (let attempt = 0; ; attempt++) {
        try { final = await sse("/api/check", { text, question, url }, onEv, S.ctl.signal); break; }
        catch (e) { if (attempt || e.name === "AbortError" || e.message !== "连接中途断了") throw e; setStep(2, "连接断了一下，正在重新连上…"); }
      }
      await player.drain();
      if (S.phase !== "running") return;
      showReport(final); saveReport(final, tkey); if (from) sendBack(final, from);
    } catch (e) {
      player.clear(); setPhase("idle");
      if (e.name !== "AbortError") showError(e);
    }
  }
  const sourceOf = (f) => ({ title: f.question || f.title || "知乎内容", url: f.url, meta: [f.type === "article" ? "专栏文章" : "回答", f.author && "作者：" + f.author, f.voteup ? f.voteup + " 赞同" : null].filter(Boolean).join(" · ") });
  const emptyResult = (n) => ({ summary: "", verdict: "", verdict_reason: "", labels: Array.from({ length: n }, (_, k) => ({ i: k + 1, type: "其他" })), strengths: [], flags: [], claims: [], steps: [], experience: { count: 0, note: "" }, tone: "", reasoning: "", tone_note: "" });

  function showReport(d) {
    clearInterval(S.timer);
    S.report = d;
    if (!S.sentEls.length) buildText(d.sents);
    if (d.local && d.source) S.source = d.source;          // 浏览器里存的，已经是整理好的标题和说明
    else if (d.source) S.source = sourceOf(d.source);
    else if (!S.source) S.source = { title: d.question || "体检报告", meta: "直接粘贴的正文" };
    setPhase("done"); renderSource(); paint({ result: d.result }, true); updateQuota(d.left); reportTip();
    if (window.CTScan && CTScan.active()) CTScan.finish(d.result);
    const am = argMap(d.result); $("amap").textContent = ""; if (am) $("amap").append(am); $("card-map").hidden = !am;
    if (!d.shared) $("share-note").hidden = true;
    try { if (d.id) history.replaceState(null, "", "#r=" + d.id); else if (!d.shared) history.replaceState(null, "", location.pathname); } catch (e) {}
  }
  // 第一次看到报告时提示哪些地方能点（只出现一次，点“知道了”就不再出现）
  function reportTip() {
    const old = $("rtip"); if (old) old.remove();
    if (S.authorRun || S.tour != null || LS.get("ck:rtip")) return;
    const box = h("div", { class: "rtip", id: "rtip", role: "note" }, h("b", { text: "这几处都能点：" }),
      h("ol", {}, h("li", { text: "「先看这几句」：点一下，跳到原文那一句" }), h("li", { text: "橙色的问题名（比如「绝对化」ⓘ）：点开看它是什么、什么时候不算" }), h("li", { text: "原文的每一句、上面的全文一览条：点一下看说明或跳过去" })),
      h("button", { class: "btn tint small", type: "button", onclick: () => { LS.set("ck:rtip", 1); box.remove(); } }, "知道了"));
    $("verdict-card").prepend(box);
  }
  async function openReport(id) {
    try {
      const local = loadReport(id);   // 先看这个浏览器里有没有，没有再问服务器
      const d = local ? { ...local, cached: true, local: true } : await api("/api/report/" + id);
      resetReport(); S.source = local ? local.source : null; S.authorRun = !!S.author; S.authorText = ""; showReport(d);
    }
    catch (e) { try { history.replaceState(null, "", location.pathname); } catch (x) {} setPhase("idle"); showError(e); }
  }
  function reset() {
    if (S.ctl) S.ctl.abort();
    resetReport(); S.source = null;
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
    setPhase("idle"); $("back").hidden = true; $("input-error").hidden = true; $("share-note").hidden = true;
    window.scrollTo({ top: 0 }); if (!isPhone()) { $("src").focus(); $("src").select(); }
  }

  // ---------- 截图识别 ----------
  // 知乎 App 里很多回答复制不了全文。读者上传自己的截图，在浏览器本地用 PaddleOCR 识别成文字，图片不上传服务器。
  // 官方 2026-11-23 答复：数据由用户提供，不算程序自动抓取，合规。识别库在第一次点“上传截图”时才加载（约 40 MB，之后浏览器会缓存）。
  // 识别库放在本站 /ocr-lib/，它的大依赖从国内 CDN 下（见 ocr-lib/deps.js）：手机上 jsdelivr 常连不上（2026-12-04 实测报错）。
  let OCR = null;
  // 截图里的界面文字（状态栏、按钮、互动数）不是正文，识别后去掉
  const UI_LINE = /^(\d{1,2}[:：]\d{2}(\s|$)|\d{1,3}%$|[\d.,万千]+$|(返回|赞同|反对|评论|收藏|喜欢|分享|关注|举报|写回答|邀请回答|好问题|添加评论|查看全部.*|展开阅读全文|阅读全文|收起|默认|最新|已关注|关注问题|关注者|被浏览|知乎|搜索)$|(赞同|评论|喜欢|收藏)\s*[\d.,万千]+$|[+＋]\s*关注$|(编辑于|发布于).{0,30}$|IP\s*属地.{0,10}$|\d+\s*条评论$|赞同\s*[\d.,万千]+$|[\d.,万千]+\s*人赞同了该回答$|.{0,8}等\s*[\d.,万千]+\s*人赞同.{0,6}$)/;
  const normLine = (t) => t.replace(/[\s·•]/g, "");
  // 一个文字块里可能是几个按钮挤在一起（“写回答 邀请回答”），每段都是界面文字才算；还有状态栏的电量、作者名后面的“关注”
  const isUI = (t) => { t = t.trim(); return UI_LINE.test(t) || /^(\d?G\s*)?\d{1,3}\s*%$/.test(t) || (t.length <= 14 && /[+＋]?\s*关注$/.test(t)) || t.split(/\s+/).every((w) => UI_LINE.test(w)); };
  // 两张截图里同一行可能各认错一个字：字的两两组合重合六成以上、长度相近，就当成同一行
  const sameLine = (a, b) => {
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.3) return false;
    const grams = (t) => { const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
    const A = grams(a), B = grams(b); let hit = 0; A.forEach((x) => { if (B.has(x)) hit++; });
    return hit / (A.size + B.size - hit) >= 0.6;
  };
  // 同一时间只加载一次：点“上传截图识别”时就开始在后台预热，用户在相册里选图的这段时间正好拿来下载模型
  let OCR_P = null;
  function getOcr(say) {
    if (OCR) return Promise.resolve(OCR);
    if (say) say("第一次使用，正在下载识别模型（约 40 MB，之后就快了）…");
    if (!OCR_P) { OCR_P = loadOcr(); OCR_P.catch(() => { OCR_P = null; }); }
    return OCR_P;
  }
  async function loadOcr() {
    const { loadDeps } = await import("/ocr-lib/deps.js");
    await loadDeps();
    const { PaddleOCR } = await import("/ocr-lib/paddleocr.js");
    // 模型先从 PaddleOCR 官方模型库（百度对象存储，国内快，允许跨域）下载；不行再用本站 /ocr/ 的副本（Apache-2.0）。
    // AI Works 线上传大文件很慢（16MB 要两分钟以上），所以部署包里不放模型，只靠官方地址。网址带 ?app= 是为了不和别的网站共用浏览器缓存。
    const make = (base, q) => PaddleOCR.create({
      textDetectionModelName: "PP-OCRv5_mobile_det", textDetectionModelAsset: { url: base + "PP-OCRv5_mobile_det_onnx_infer.tar" + q },
      textRecognitionModelName: "PP-OCRv5_mobile_rec", textRecognitionModelAsset: { url: base + "PP-OCRv5_mobile_rec_onnx_infer.tar" + q },
      ortOptions: { backend: "wasm" }
    });
    try { OCR = await make("https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/", "?app=ganhuo-tijian&from=" + encodeURIComponent(location.host)); }
    catch (e) { OCR = await make("/ocr/", ""); }
    return OCR;
  }
  // 识别模型对“字太大”的图会掉字（实测 750 宽的截图把“手机”认成“机”）。手机截图一般 750 到 1290 宽，
  // 统一缩到 300 宽再识别：一整屏只错 1 个字；450 宽错 10 个左右，640 宽更多（2026-11-23 用模拟回答截图扫过 300 到 640 五档）
  async function shrinkShot(file) {
    const bmp = await createImageBitmap(file), W = 300;
    if (bmp.width <= W) return bmp;
    const c = document.createElement("canvas"); c.width = W; c.height = Math.round(bmp.height * W / bmp.width);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    return c;
  }
  // 滚动长截图（一张图里有好几屏）缩到 300 宽以后还是很高，整张送进识别模型会被再压小、字认不出来。
  // 按一屏左右的高度切块，块与块之间重叠 80 像素（约 4 行字），每块单独识别，再用 joinShots 去掉重叠的行。
  const TILE = 640, OVERLAP = 80;
  async function shotTiles(file) {
    const img = await shrinkShot(file), W = img.width, H = img.height;
    if (H <= TILE * 1.3) return [{ img, h: H, top: true, bottom: true }];
    const out = [];
    for (let y = 0; ; y += TILE - OVERLAP) {
      const h = Math.min(TILE, H - y), c = document.createElement("canvas"); c.width = W; c.height = h;
      c.getContext("2d").drawImage(img, 0, y, W, h, 0, 0, W, h);
      out.push({ img: c, h, top: y === 0, bottom: y + h >= H });
      if (y + h >= H) break;
    }
    return out;
  }
  // 一张图（或长图的一块）的识别结果 → 按从上到下排好的正文行
  function shotLines(res, tile) {
    const top = (it) => Math.min(...it.poly.map((p) => p[1])), left = (it) => Math.min(...it.poly.map((p) => p[0])), bot = (it) => Math.max(...it.poly.map((p) => p[1]));
    // 被切块切开的半行丢掉：有重叠，这一行在相邻那块里是完整的
    const cut = (it) => tile && ((!tile.top && top(it) < 3) || (!tile.bottom && bot(it) > tile.h - 3));
    // 先逐个文字块去掉界面元素（按钮、互动数、状态栏），再按行合并，免得底部操作栏和正文并成一行
    const items = res.items.filter((it) => it.text && it.text.trim() && (it.score == null || it.score > 0.6) && !isUI(it.text) && !cut(it)).sort((a, b) => top(a) - top(b) || left(a) - left(b));
    // 同一行里被拆开的几段合成一行（纵向位置相差不到半个字高）
    const rows = [];
    for (const it of items) {
      const y = top(it), hgt = Math.max(...it.poly.map((p) => p[1])) - y, last = rows[rows.length - 1];
      if (last && Math.abs(last.y - y) < hgt * 0.5) { last.parts.push(it); last.parts.sort((a, b) => left(a) - left(b)); }
      else rows.push({ y, parts: [it] });
    }
    return rows.map((r) => r.parts.map((p) => p.text.trim()).join(" ")).filter((t) => !isUI(t));
  }
  // 多张截图首尾常有重叠：在已有内容的最后 40 行里找新图开头几行，找到就从重叠之后接上
  // 对齐后只跳过上一张里已经有的行：上一张被底部栏挡住、这一张才露出来的行要保留
  function joinShots(acc, next) {
    if (!acc.length) return next.slice();
    const tail = acc.slice(-40).map(normLine);
    for (let j = 0; j < Math.min(6, next.length); j++) {
      const key = normLine(next[j]); if (key.length < 6) continue;
      let i = -1; for (let t = tail.length - 1; t >= 0; t--) if (sameLine(tail[t], key)) { i = t; break; }
      if (i < 0) continue;
      const seen = tail.slice(i + 1), out = acc.slice();
      for (const line of next.slice(j + 1)) { const k = seen.findIndex((x) => sameLine(x, normLine(line))); if (k >= 0) seen.splice(k, 1); else out.push(line); }
      return out;
    }
    return acc.concat(next);
  }
  // 屏幕上的折行不是句子的结尾：句末标点之后才换行，其余接起来
  function linesToText(lines) {
    let out = "";
    lines.forEach((t) => { out += t; out += /[。！？!?…”」』）)：:]$/.test(t) ? "\n" : ""; });
    return out.replace(/\n{2,}/g, "\n").trim();
  }
  async function readShots(files, opt = {}) {
    const ta = opt.ta || $("src"), st = opt.st || $("shot-status"), say = (t) => { st.hidden = false; st.textContent = t; };
    $("input-error").hidden = true;
    try {
      const ocr = await getOcr(say);
      let acc = [];
      for (let k = 0; k < files.length; k++) {
        const tiles = await shotTiles(files[k]);
        for (let t = 0; t < tiles.length; t++) {
          say("正在识别第 " + (k + 1) + " / " + files.length + " 张截图" + (tiles.length > 1 ? "（长截图，第 " + (t + 1) + " / " + tiles.length + " 段）" : "") + "…");
          const [res] = await ocr.predict(tiles[t].img);
          acc = joinShots(acc, shotLines(res, tiles[t]));
        }
      }
      const text = linesToText(acc);
      if (text.replace(/\s/g, "").length < 20) { say("没认出多少文字。请截回答正文那部分，字别太小。"); return; }
      ta.value = text; if (!opt.ta) { S.fromShots = true; detect(); }
      say("识别了 " + files.length + " 张截图，约 " + text.replace(/\s/g, "").length + " 字，已填进上面的框。截图识别偶尔会认错字，扫一眼再点“开始体检”。");
      ta.scrollTop = 0;
    } catch (e) {
      say("识别没成功：" + (e && e.message ? e.message.slice(0, 60) : "未知原因") + "。可以换一张清楚点的截图再试，或者直接粘贴正文。");
    }
  }

  // ---------- 论证地图：结论在上、论据在下，站不住的连线标红；文中缺的列在最下面。只用已有结果，不多调模型 ----------
  const clip = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);
  function argMap(r) {
    const mc = r.reasoning_parts && r.reasoning_parts.main_claim;
    if (!mc || r.reasoning === "不评") return null;
    const n = S.sents.length, mark = {}, type = (i) => (r.labels[i - 1] || {}).type || "其他";
    const set1 = (i, k, v) => { const m = (mark[i] = mark[i] || {}); if (!m[k]) m[k] = v; };
    r.flags.forEach((f) => { if (f.core || f.confidence === "高") set1(f.i, "bad", f.kind); });
    (r.claims || []).forEach((c) => set1(c.i, "check", 1));
    (r.strengths || []).forEach((g) => set1(g.i, "good", 1));
    // 连着几句同一类、又有标记的句子合成一个节点
    let nodes = [];
    for (let i = 1; i <= n; i++) {
      if (!mark[i]) continue;
      const last = nodes[nodes.length - 1];
      if (last && last.to === i - 1 && last.type === type(i)) { last.to = i; last.is.push(i); } else nodes.push({ from: i, to: i, type: type(i), is: [i] });
    }
    nodes.forEach((d) => {
      const ms = d.is.map((i) => mark[i]); d.bad = (ms.find((m) => m.bad) || {}).bad; d.st = d.bad ? "bad" : ms.some((m) => m.check) ? "check" : ms.some((m) => m.good) ? "good" : "plain";
      const f = d.bad && r.flags.find((x) => d.is.includes(x.i) && x.kind === d.bad); d.title = (f && f.quote) || S.sents[d.from - 1] || "";
    });
    const rank = { bad: 0, check: 1, good: 2, plain: 3 };
    if (nodes.length > 5) nodes = nodes.slice().sort((a, b) => rank[a.st] - rank[b.st] || a.from - b.from).slice(0, 5).sort((a, b) => a.from - b.from);
    if (!nodes.length) { // 一处标记都没有：按句子类型列出
      const cnt = {}; for (let i = 1; i <= n; i++) { const t = type(i); if (t !== "其他") (cnt[t] = cnt[t] || []).push(i); }
      nodes = Object.entries(cnt).slice(0, 4).map(([t, is]) => ({ from: is[0], to: is[is.length - 1], type: t, is, st: "plain", title: S.sents[is[0] - 1] || "" }));
    }
    const gaps = [], rp = r.reasoning_parts, sx = r.structure || {};
    if (rp.source === "否") gaps.push("缺：数据或出处"); if (rp.limits === "否") gaps.push("缺：适用条件"); if (rp.detail === "否") gaps.push("缺：具体细节");
    if (sx.example === "否") gaps.push("例子撑不住结论"); if (sx.on_topic === "否") gaps.push("没答到问题点上"); if (sx.consistent === "否") gaps.push("前后说法矛盾"); if (sx.sample === "否") gaps.push("只看了成功的例子");
    r.flags.forEach((f) => { if (f.missing) gaps.push("没提：" + f.missing); });
    const ST = { bad: "站不住", check: "待核对", good: "撑得住" };
    const wrap = h("div", { class: "amap" }), svg = document.createElementNS(SVG, "svg"); svg.setAttribute("class", "amap-lines"); svg.setAttribute("aria-hidden", "true");
    const top = h("div", { class: "amap-claim" }, h("span", { class: "amap-k", text: "这篇的结论" }), h("b", { text: mc }));
    const row = h("div", { class: "amap-row" }, nodes.map((d) => h("button", { class: "amap-node " + d.st, type: "button", title: "在原文里找到这几句", onclick: () => go(S.sentEls[d.from - 1]) },
      h("span", { class: "amap-meta", text: d.type + " · 第 " + (d.from === d.to ? d.from : d.from + "–" + d.to) + " 句" }),
      h("span", { class: "amap-t", text: "“" + clip(d.title, 34) + "”" }),
      d.st !== "plain" && h("span", { class: "amap-st", text: d.bad || ST[d.st] }))));
    put(wrap, svg, top, row, gaps.length ? h("div", { class: "amap-gaps" }, h("span", { class: "amap-k", text: "文中缺的" }), [...new Set(gaps)].slice(0, 5).map((g) => h("span", { class: "amap-gap", text: g }))) : null);
    // 连线：每个论据方框顶部画一条曲线到结论框底部
    const draw = () => {
      if (!wrap.isConnected) return;
      const wr = wrap.getBoundingClientRect(), cr = top.getBoundingClientRect(), els = [...row.children], N = els.length;
      svg.setAttribute("width", wr.width); svg.setAttribute("height", wr.height); svg.textContent = "";
      els.forEach((el, k) => {
        const b = el.getBoundingClientRect(), x1 = b.left + b.width / 2 - wr.left, y1 = b.top - wr.top, x2 = cr.left + cr.width / 2 - wr.left + (k - (N - 1) / 2) * Math.min(26, cr.width / (N + 1)), y2 = cr.bottom - wr.top, my = (y1 + y2) / 2;
        const p = document.createElementNS(SVG, "path"); p.setAttribute("d", "M" + x1 + " " + y1 + " C" + x1 + " " + my + " " + x2 + " " + my + " " + x2 + " " + y2); p.setAttribute("class", "amap-ln " + nodes[k].st); svg.append(p);
      });
    };
    requestAnimationFrame(draw); if (window.ResizeObserver) new ResizeObserver(draw).observe(wrap);
    return wrap;
  }

  // ---------- 多篇回答对比：同一个问题下 2 到 3 篇回答一起体检，落在同一张方格上比 ----------
  const CMP_COL = ["#4d8dff", "#f39c3d", "#2fb37a"], CMP_NAME = ["A", "B", "C"], RANK = { 扎实: 3, 一般: 2, 偏颇: 1, 不评: 0 };
  const CM = { slots: [], ctl: null, res: {} };
  const CMP_MAX = 6000;
  function cmpSlot(k) {
    const ta = h("textarea", { class: "mc-ta", placeholder: "把回答 " + CMP_NAME[k] + " 的正文粘贴进来，或者传截图…", spellcheck: "false", "aria-label": "回答 " + CMP_NAME[k] + " 的正文" });
    const st = h("div", { class: "mc-st", hidden: true }), file = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    const count = h("span", { class: "mc-count", text: "0 / " + CMP_MAX + " 字" });
    const upd = () => { const n = ta.value.replace(/\s/g, "").length; count.textContent = n + " / " + CMP_MAX + " 字" + (n > CMP_MAX ? "，超出的部分不会体检" : ""); count.classList.toggle("over", n > CMP_MAX); };
    ta.addEventListener("input", upd);
    file.addEventListener("change", async () => { const fs = [...file.files]; file.value = ""; if (fs.length) { await readShots(fs, { ta, st }); upd(); } });
    const box = h("div", { class: "mc-slot" },
      h("div", { class: "mc-slot-h" }, h("i", { class: "mc-dot", style: "background:" + CMP_COL[k], text: CMP_NAME[k] }), h("b", { text: "回答 " + CMP_NAME[k] }),
        k >= 2 && h("button", { class: "linkish mc-del", type: "button", onclick: () => { CM.slots.pop(); delete CM.res[k]; cmpSlots(); } }, "删掉这篇")),
      ta, h("div", { class: "mc-tools" }, h("button", { class: "btn tint small", type: "button", onclick: () => { getOcr().catch(() => {}); file.click(); } }, icon("paste"), "传截图"), file, count), st);
    return { box, ta, st, upd };
  }
  function cmpSlots() { const el = $("cmp-slots"); el.textContent = ""; CM.slots.forEach((s) => el.append(s.box)); $("cmp-add").hidden = CM.slots.length >= 3; }
  function cmpOpen() {
    if (S.ctl) S.ctl.abort();
    if (!CM.slots.length) { CM.slots = [cmpSlot(0), cmpSlot(1)]; const cur = $("src").value.trim(); if (cur.length > 30 && !/^https?:/.test(cur)) CM.slots[0].ta.value = cur; if ($("question").value.trim()) $("cmp-q").value = $("question").value.trim(); }
    cmpSlots(); document.body.classList.add("mc-on"); $("compare").hidden = false; $("cmp-error").hidden = true;
    window.scrollTo({ top: 0 });
  }
  function cmpClose() { if (CM.ctl) CM.ctl.abort(); CM.ctl = null; document.body.classList.remove("mc-on"); $("compare").hidden = true; $("cmp-run").disabled = false; }
  // 一篇一篇地体检：成功的结果存在 CM.res 里；失败的那篇下面有“重试这篇”，单独重跑
  async function cmpOne(k, q) {
    const slot = CM.slots[k], st = slot.st, text = slot.ta.value.trim(), t0 = Date.now(); st.hidden = false; st.textContent = "体检中…"; st.classList.remove("bad");
    const tick = setInterval(() => { st.textContent = "体检中… 已用 " + Math.round((Date.now() - t0) / 1000) + " 秒"; }, 1000);
    try {
      const tkey = await textKey(text, q);
      let d = loadReport(LS.get("ck:t:" + tkey) || "");
      if (!d) {
        for (let attempt = 0; ; attempt++) {
          try { d = await sse("/api/check", { text, question: q, url: "" }, () => {}, CM.ctl.signal); break; }
          catch (e) { if (attempt || e.name === "AbortError" || e.message !== "连接中途断了") throw e; }
        }
        const keep = S.source; S.source = { title: q || "多篇对比 · 回答 " + CMP_NAME[k], meta: "多篇对比里的回答 " + CMP_NAME[k] }; saveReport(d, tkey); S.source = keep; updateQuota(d.left);
      }
      CM.res[k] = d; st.textContent = "体检完成";
    } catch (e) {
      if (e.name === "AbortError") throw e;
      delete CM.res[k]; st.classList.add("bad"); st.textContent = "这篇没体检成功：" + (e.message || "出错了") + "。";
      st.append(h("button", { class: "linkish", type: "button", onclick: () => cmpOne(k, q).then(() => cmpFinish(q)).catch(() => {}) }, "重试这篇"));
    } finally { clearInterval(tick); }
  }
  async function cmpRun() {
    const q = $("cmp-q").value.trim(), err = $("cmp-error"); err.hidden = true;
    const bad = (msg, hint) => { err.hidden = false; err.textContent = ""; put(err, h("strong", { text: msg }), h("span", { text: hint })); };
    // 线上不能按链接抓取：贴进来的是链接就提醒换成正文
    const link = CM.slots.findIndex((s) => /^https?:\/\/\S+$/.test(s.ta.value.trim()));
    if (link >= 0) return bad("回答 " + CMP_NAME[link] + " 贴的是链接", "这里要粘贴回答正文；知乎 App 里复制不了的话，点“传截图”。");
    const list = CM.slots.map((s, k) => ({ k, text: s.ta.value.trim() })).filter((x) => x.text.replace(/\s/g, "").length >= 30);
    if (list.length < 2) return bad("至少要两篇才能比", "每篇贴进完整的回答正文（至少两句话），或者点“传截图”。");
    CM.ctl = new AbortController(); CM.res = {}; $("cmp-run").disabled = true; $("cmp-out").hidden = true;
    CM.slots.forEach((s) => { s.st.hidden = true; });
    list.forEach(({ k }) => { const st = CM.slots[k].st; st.hidden = false; st.classList.remove("bad"); st.textContent = "排队中…"; });
    try { for (const { k } of list) await cmpOne(k, q); } catch (e) { return; } finally { $("cmp-run").disabled = false; }
    cmpFinish(q);
  }
  function cmpFinish(q) {
    const ok = Object.keys(CM.res).map(Number).sort().map((k) => ({ k, d: CM.res[k] })), err = $("cmp-error");
    if (ok.length < 2) { err.hidden = false; err.textContent = ""; put(err, h("strong", { text: "成功体检的不到两篇，没法比" }), h("span", { text: "失败的那篇下面有“重试这篇”。" })); return; }
    err.hidden = true; cmpShow(ok, q);
  }
  function cmpShow(list, q) {
    const coreN = (r) => r.flags.filter((f) => f.core || f.confidence === "高").length;
    const score = (r) => (RANK[r.reasoning] || 0) * 10 - coreN(r);
    const rankable = list.filter((x) => x.d.result.reasoning !== "不评");
    const ranked = rankable.slice().sort((a, b) => score(b.d.result) - score(a.d.result)), best = ranked[0], second = ranked[1];
    const nm = (x) => "回答 " + CMP_NAME[x.k], allBad = rankable.length >= 2 && rankable.every((x) => x.d.result.reasoning === "偏颇");
    const isBest = (x) => rankable.length >= 2 && !allBad && x === best && score(best.d.result) > score(second.d.result);
    let head;
    if (rankable.length < 2) head = "能比论证的不到两篇：玩笑或段子不评论证，没法比较";
    else if (allBad) head = "几篇的论证都偏颇，最好都别全信";
    else if (score(best.d.result) === score(second.d.result)) head = nm(best) + " 和 " + nm(second) + " 差不多，论证水平接近";
    else head = "论证最站得住的是 " + nm(best) + "：" + cellName(best.d.result);
    const outEl = $("cmp-out"); outEl.textContent = ""; outEl.hidden = false;
    // 大方格：每篇是一个带字母的光点
    const grid = h("div", { class: "mc-grid" }, h("span"), ...COLS.map((c) => h("span", { class: "mc-ch", text: "论证" + c })));
    ROWS.forEach((row) => {
      grid.append(h("span", { class: "mc-rh", text: row === "平静" ? "平静/中性" : "激动" }));
      COLS.forEach((col) => {
        const here = list.filter((x) => cellOf(x.d.result)[0] === row && cellOf(x.d.result)[1] === col);
        grid.append(h("div", { class: "mc-cell" + (here.length ? " on" : "") + cellClass(row, col) }, h("span", { class: "mc-cn", text: CELLS[row + "|" + col][0] }),
          h("div", { class: "mc-dots" }, here.map((x) => h("i", { class: "mc-dot big", style: "background:" + CMP_COL[x.k], text: CMP_NAME[x.k] })))));
      });
    });
    const jokes = list.filter((x) => x.d.result.reasoning === "不评");
    const cards = h("div", { class: "mc-cards" }, list.map((x) => {
      const r = x.d.result, bad = r.flags.filter((f) => f.core || f.confidence === "高").slice(0, 2), sents = x.d.sents || [], first = sents.find((t) => t.replace(/\s/g, "").length >= 10) || sents[0] || "";
      return h("div", { class: "mc-card" + (isBest(x) ? " best" : "") },
        h("div", { class: "mc-card-h" }, h("i", { class: "mc-dot", style: "background:" + CMP_COL[x.k], text: CMP_NAME[x.k] }), h("b", { text: cellName(r) }), isBest(x) && h("span", { class: "mc-best", text: "最站得住" })),
        h("p", { class: "mc-first", text: "“" + clip(first, 40) + "”" }),
        r.summary && h("p", { class: "mc-sum", text: r.summary }),
        bad.length ? h("ul", { class: "mc-bad" }, bad.map((f) => h("li", {}, h("em", { text: f.kind }), "“" + clip(f.quote || "", 30) + "”"))) : h("p", { class: "mc-ok", text: "没有把握高的论证问题" + ((r.strengths || []).length ? "，" + r.strengths.length + " 处写得好" : "") }),
        h("button", { class: "btn tint small", type: "button", onclick: () => cmpOpenReport(x, q) }, "看完整报告"));
    }));
    put(outEl, h("h2", { class: "mc-verdict", text: head }), h("p", { class: "mc-note", text: "按论证档位比（扎实 > 一般 > 偏颇），同一档再看打在主要论据上的问题多少。语气只是参考，不影响排序。" }),
      grid, jokes.length ? h("p", { class: "mc-note", text: jokes.map((x) => "回答 " + CMP_NAME[x.k]).join("、") + " 是玩笑或段子，不评论证，没放进方格。" }) : null, cards);
    outEl.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
  }
  function cmpOpenReport(x, q) {
    cmpClose(); resetReport();
    S.source = { title: q || "多篇对比 · 回答 " + CMP_NAME[x.k], meta: "多篇对比里的回答 " + CMP_NAME[x.k] + " · 点“再测一篇”回到首页" };
    showReport({ ...x.d, cached: true });
    window.scrollTo({ top: 0 });
  }
  // 答主模式：入口在输入卡片底部；给答主的邀请链接用 /?for=author 直接进来
  const READER = { lab: $("src-lab").innerHTML, ph: $("src").placeholder };
  function setAuthor(on) {
    S.author = on; document.body.classList.toggle("author-mode", on);
    $("lead-author").hidden = !on;
    if (on) $("src-lab").textContent = "粘贴你写好的回答正文"; else $("src-lab").innerHTML = READER.lab;
    $("src").placeholder = on ? "把还没发表的回答整段贴进来…" : READER.ph;
    $("run").textContent = on ? "发表前自查" : "开始体检";
    if (on) { $("input-card").scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" }); if (!isPhone()) $("src").focus(); }
  }
  $("author-open").addEventListener("click", () => setAuthor(true));
  $("author-exit").addEventListener("click", () => setAuthor(false));
  $("cmp-open").addEventListener("click", cmpOpen);
  $("cmp-back").addEventListener("click", cmpClose);
  $("cmp-add").addEventListener("click", () => { if (CM.slots.length < 3) { CM.slots.push(cmpSlot(CM.slots.length)); cmpSlots(); } });
  $("cmp-run").addEventListener("click", cmpRun);

  // ---------- 一键分享图：1080×1440 竖图，结论 + 方格 + 标红原话 + 刘看山 + 网址二维码，发朋友圈、想法用 ----------
  const SHARE_COL = { 偏颇: "#ff7a55", 扎实: "#3ccf8e", 一般: "#f5b544", 不评: "#9aa6bd" };
  const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  function loadQR() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    return new Promise((ok) => { const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; sc.onload = () => ok(window.qrcode || null); sc.onerror = () => ok(null); document.head.append(sc); setTimeout(() => ok(window.qrcode || null), 4000); });
  }
  // 按宽度折行，最多 maxLines 行，超出加省略号；返回画到的最后一行的 y
  function wrapText(c, text, x, y, w, lh, maxLines) {
    const chars = [...String(text || "")]; let line = "", n = 0;
    for (let k = 0; k < chars.length; k++) {
      const next = line + chars[k];
      if (c.measureText(next).width > w && line) {
        n++; if (n === maxLines) { while (line && c.measureText(line + "…").width > w) line = line.slice(0, -1); c.fillText(line + "…", x, y); return y; }
        c.fillText(line, x, y); y += lh; line = chars[k];
      } else line = next;
    }
    if (line) c.fillText(line, x, y);
    return y;
  }
  // 分享图和分享链接用同一份“卡片数据”：自己体检的结果从 S.report 取，别人分享的从链接里的结论摘要取
  function cardData() {
    const d = S.report, r = d && d.result; if (!r) return null;
    const sents = d.sents || [], hi = (r.flags || []).filter((f) => f.confidence !== "中").slice(0, 3);
    return {
      title: (S.source && S.source.title) || d.question || "一篇知乎回答",
      label: d.sample ? "体检的回答（示例：我们自己写的模拟回答）" : (d.demo || r.demo) ? "演示数据：不是真实体检结果" : "体检的回答",
      tone: r.tone, reasoning: r.reasoning, verdict: r.verdict, reason: r.verdict_reason, summary: r.summary, n: sents.length, votes: r.votes || 1, cut: r.cut || 0,
      flags: hi.map((f) => ({ kind: f.kind, quote: f.quote || sents[f.i - 1] || "", note: f.note })),
      claims: (r.claims || []).slice(0, 2).map((c) => c.text), strengths: (r.strengths || []).slice(0, 2).map((s) => s.note),
    };
  }
  const cardFromShare = (p) => ({
    title: p.t || "一篇知乎回答", label: "别人分享给你的体检结论", tone: p.r[0], reasoning: p.r[1], verdict: p.r[2], votes: p.r[3] || 1, cut: p.r[4] || 0,
    reason: p.y, summary: p.m, n: p.n, flags: (p.f || []).map(([kind, quote, note]) => ({ kind, quote, note })), claims: p.k || [], strengths: p.s || [],
  });
  const trimEnd = (s) => String(s || "").replace(/[。.；;，,\s]+$/, "");
  const VERDICT_COL = { 行动: "#3ccf8e", 收藏: "#4d9bff", 不必收藏: "#9aa6bd" };
  async function makeShareCard(cd) {
    if (!cd) return null;
    const W = 1080, H = 1440, cv = document.createElement("canvas"); cv.width = W; cv.height = H; const c = cv.getContext("2d");
    const F = (sz, wt) => (wt || "") + " " + sz + "px -apple-system, 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    const cell = cellOf(cd), col = SHARE_COL[cell[1]] || SHARE_COL.一般, name = cell[1] === "不评" ? "玩笑，不评档" : CELLS[cell.join("|")][0], say = cell[1] === "不评" ? "这篇是玩笑或段子，不评论证" : CELLS[cell.join("|")][1];
    // 底色：深蓝 + 细网格 + 顶部微光
    c.fillStyle = "#0b1020"; c.fillRect(0, 0, W, H);
    c.strokeStyle = "rgba(90,150,255,.06)"; c.lineWidth = 1; for (let x = 40; x < W; x += 40) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); } for (let y = 40; y < H; y += 40) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    const g = c.createRadialGradient(W * 0.75, 120, 20, W * 0.75, 120, 620); g.addColorStop(0, "rgba(23,114,246,.28)"); g.addColorStop(1, "rgba(23,114,246,0)"); c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.textBaseline = "alphabetic";
    c.fillStyle = "#4d9bff"; c.font = F(46, "700"); c.fillText("干货体检", 72, 112);
    c.fillStyle = "#8fb0e8"; c.font = F(28); c.fillText("语气平静，不等于理性", 72, 160);
    const ks = await loadImg("/img/ks-" + (cd.reasoning === "偏颇" ? "warn" : cd.reasoning === "扎实" ? "good" : cd.reasoning === "不评" ? "sway" : "meh") + ".webp");
    if (ks) c.drawImage(ks, W - 290, 30, 220, 220);
    // 被体检的回答 + 这篇在讲什么
    c.fillStyle = "#7f95c0"; c.font = F(26); c.fillText(cd.label, 72, 250);
    c.fillStyle = "#e8f0ff"; c.font = F(40, "700"); let y = wrapText(c, cd.title, 72, 304, W - 400, 54, 2);
    if (cd.summary) { c.fillStyle = "#9fb6dd"; c.font = F(27); y = wrapText(c, "这篇在讲：" + cd.summary, 72, y + 50, W - 144, 40, 2); }
    // 落格（左）+ 小方格（右）
    y = Math.max(y + 76, 420);
    c.fillStyle = "#8fb0e8"; c.font = F(28); c.fillText("整篇落在", 72, y);
    c.fillStyle = col; c.font = F(84, "800"); c.save(); c.shadowColor = col; c.shadowBlur = 28; c.fillText(name, 72, y + 96); c.restore();
    c.fillStyle = "#cfe0ff"; c.font = F(29); wrapText(c, say, 72, y + 146, 480, 40, 1);
    const cw = 104, ch = 50, gp = 8, gx = W - 72 - (3 * cw + 2 * gp), gy = y - 6;
    c.font = F(20); c.fillStyle = "#7f95c0"; COLS.forEach((cc, ci) => { const t = "论证" + cc; c.fillText(t, gx + ci * (cw + gp) + (cw - c.measureText(t).width) / 2, gy); });
    ROWS.forEach((row, ri) => {
      const yy = gy + 14 + ri * (ch + gp);
      c.fillStyle = "#7f95c0"; c.font = F(20); c.fillText(row, gx - 52, yy + ch / 2 + 7);
      COLS.forEach((cc, ci) => {
        const on = cell[0] === row && cell[1] === cc, x = gx + ci * (cw + gp);
        c.beginPath(); c.roundRect(x, yy, cw, ch, 9); c.fillStyle = on ? col : "rgba(90,150,255,.08)"; c.fill(); c.lineWidth = 1.5; c.strokeStyle = on ? col : "rgba(90,150,255,.28)"; c.stroke();
        if (on) { c.fillStyle = "#0b1020"; c.beginPath(); c.arc(x + cw / 2, yy + ch / 2, 7, 0, Math.PI * 2); c.fill(); }
      });
    });
    y += 210;
    // 结论：现在就去做 / 值得收藏 / 不必收藏 + 一句理由
    const vd = VERDICT[cd.verdict];
    if (vd) {
      const vc = VERDICT_COL[cd.verdict] || "#4d9bff"; c.font = F(28, "700"); const tw = c.measureText(vd[0]).width + 40;
      c.beginPath(); c.roundRect(72, y - 36, tw, 52, 26); c.fillStyle = vc + "26"; c.fill(); c.strokeStyle = vc; c.lineWidth = 2; c.stroke();
      c.fillStyle = vc; c.fillText(vd[0], 92, y);
      if (cd.reason) { c.fillStyle = "#cfe0ff"; c.font = F(27); y = wrapText(c, trimEnd(cd.reason), 72 + tw + 20, y, W - 144 - tw - 20, 38, 2); }
      y += 44;
    }
    c.strokeStyle = "rgba(90,150,255,.2)"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(72, y); c.lineTo(W - 72, y); c.stroke();
    // 标出来的问题：原话 + 问题在哪；没有就列写得好的地方
    const LIMIT = H - 290;   // 底部统计、网址、二维码的位置固定留出来，内容放不下就少放
    y += 58; c.fillStyle = "#8fb0e8"; c.font = F(28);
    const items = cd.flags.length ? cd.flags.map((f) => [f.kind, "“" + f.quote + "”", f.note, "#ff7a55", "#ffd2c4"]) : cd.strengths.map((s) => ["亮点", s, "", "#3ccf8e", "#cdf3df"]);
    c.fillText(cd.flags.length ? "刘看山标出来的问题" : items.length ? "没发现把握高的论证问题，写得好的地方：" : "没发现把握高的论证问题", 72, y);
    y += 8;
    for (const [tag, text, note, tc, fc] of items) {
      if (y + (note ? 150 : 90) > LIMIT) break;
      y += 50; c.font = F(23, "700"); const tw = c.measureText(tag).width + 30, tx = 72 + tw + 18, w = W - 72 - tx;
      c.beginPath(); c.roundRect(72, y - 30, tw, 40, 20); c.fillStyle = tc + "26"; c.fill(); c.strokeStyle = tc; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = tc; c.fillText(tag, 87, y - 1);
      c.fillStyle = fc; c.font = F(29); y = wrapText(c, text, tx, y, w, 40, 2);
      if (note) { c.fillStyle = "#9fb6dd"; c.font = F(25); y = wrapText(c, trimEnd(note), tx, y + 38, w, 35, 2); }
      y += 10;
    }
    // 要自己核对的说法
    if (cd.claims.length && y + 110 < LIMIT) {
      y += 56; c.fillStyle = "#8fb0e8"; c.font = F(26); c.fillText("要自己核对的说法", 72, y);
      for (const k of cd.claims) { if (y + 50 > LIMIT) break; y += 44; c.fillStyle = "#cfe0ff"; c.font = F(25); wrapText(c, "· " + trimEnd(k), 72, y, W - 144, 34, 1); }
    }
    // 还有地方，就把写得好的地方也放上（没有问题时它已经在上面了）
    if (cd.flags.length && cd.strengths.length && y + 110 < LIMIT) {
      y += 56; c.fillStyle = "#8fb0e8"; c.font = F(26); c.fillText("写得好的地方", 72, y);
      for (const s of cd.strengths) { if (y + 50 > LIMIT) break; y += 44; c.fillStyle = "#cdf3df"; c.font = F(25); wrapText(c, "· " + trimEnd(s), 72, y, W - 144, 34, 1); }
    }
    // 统计 + 底部：网址、二维码、说明
    c.fillStyle = "#7f95c0"; c.font = F(23);
    c.fillText("逐句体检了 " + cd.n + " 句 · " + (cd.cut ? "限定时间内判完 " + cd.votes + " 次，仅供参考" : cd.votes > 1 ? cd.votes + " 次独立判断取共识" : "判断 1 次"), 72, H - 244);
    c.strokeStyle = "rgba(90,150,255,.25)"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(72, H - 220); c.lineTo(W - 72, H - 220); c.stroke();
    c.fillStyle = "#e8f0ff"; c.font = F(32, "700"); c.fillText("你刷到的回答，也来体检一下", 72, H - 150);
    c.fillStyle = "#8fb0e8"; c.font = F(28); c.fillText(location.host, 72, H - 104);
    c.fillStyle = "#5f7399"; c.font = F(22); c.fillText("知乎黑客松参赛作品 · AI 体检可能出错，请对照原文自己判断", 72, H - 62);
    const qrLib = await loadQR();
    if (qrLib) { try { const q = qrLib(0, "M"); q.addData(location.origin + "/"); q.make(); const n = q.getModuleCount(), size = 150, cell2 = size / n, qx = W - 72 - size, qy = H - 190; c.fillStyle = "#fff"; c.fillRect(qx - 10, qy - 10, size + 20, size + 20); c.fillStyle = "#0b1020"; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (q.isDark(a, b)) c.fillRect(qx + b * cell2, qy + a * cell2, Math.ceil(cell2), Math.ceil(cell2)); } catch (e) {} }
    return cv.toDataURL("image/png");
  }
  async function openShareCard() {
    const btn = $("share-img"); btn.disabled = true;
    try {
      const url = await makeShareCard(cardData()); if (!url) return;
      $("share-from").hidden = true; $("share-try").hidden = true;
      $("share-out").src = url; $("share-dl").href = url; $("share-modal").hidden = false; $("share-x").focus();
    } catch (e) { toast("分享图没生成出来，可以直接截图分享"); }
    finally { btn.disabled = false; }
  }
  $("share-img").addEventListener("click", openShareCard);
  // 清空这个浏览器里保存的体检记录
  $("hist-clear").addEventListener("click", () => {
    if (!window.confirm("清空这个浏览器里保存的体检记录？清空后找不回来。")) return;
    try { Object.keys(localStorage).filter((k) => /^ck:(r|t):|^ck:index$/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
    renderHistory(); toast("已清空");
  });
  if (window.CTScan) {
    CTScan.onStop = () => { if (S.phase === "done" && S.sents.length) $("ct-replay").hidden = false; };
    $("ct-replay").addEventListener("click", () => { const r = S.report && S.report.result; if (!r) return; $("ct-replay").hidden = true; CTScan.replay(S.sents, r); $("ct-card").scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); });
  }
  const closeShare = () => { if ($("share-modal").hidden) return; $("share-modal").hidden = true; if ($("share-try").hidden) $("share-img").focus(); };
  $("share-try").addEventListener("click", () => { closeShare(); reset(); });
  $("share-x").addEventListener("click", closeShare);
  $("share-modal").addEventListener("click", (e) => { if (e.target === $("share-modal")) closeShare(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeShare(); });

  // ---------- 事件 ----------
  // AI Works 网关对同时到达的请求有并发限制，首屏图片偶尔会被回 429：图片加载失败时隔一会儿重试一次
  document.addEventListener("error", (e) => {
    const el = e.target;
    if (el.tagName !== "IMG" || el.dataset.retry || !el.getAttribute("src")) return;
    el.dataset.retry = "1"; setTimeout(() => { el.src = el.getAttribute("src").split("?")[0] + "?r=1"; }, 700 + Math.random() * 900);
  }, true);
  $("run").addEventListener("click", start);
  $("src").addEventListener("input", () => { $("input-error").hidden = true; detect(); });
  $("src").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") start(); });
  $("question").addEventListener("keydown", (e) => { if (e.key === "Enter") start(); });
  $("clear").addEventListener("click", () => { S.fromShots = false; $("shot-status").hidden = true; $("src").value = ""; $("question").value = ""; $("input-error").hidden = true; detect(); $("src").focus(); });
  $("paste").addEventListener("click", async () => {
    try { const t = await navigator.clipboard.readText(); if (!t.trim()) return toast("剪贴板是空的"); $("src").value = t; $("input-error").hidden = true; detect(); }
    catch (e) { toast("浏览器没让读剪贴板，请在输入框里长按或按 Ctrl+V 粘贴"); $("src").focus(); }
  });
  document.querySelector('label[for="shots"]').addEventListener("click", () => { getOcr().catch(() => {}); });
  $("shots").addEventListener("change", (e) => { const files = [...e.target.files]; e.target.value = ""; if (files.length) readShots(files); });
  $("cancel").addEventListener("click", reset);
  $("again").addEventListener("click", reset);
  $("retone-calm").addEventListener("click", () => retone("calm"));
  $("retone-hot").addEventListener("click", () => retone("hot"));
  $("back").addEventListener("click", () => { window.scrollTo({ top: S.backY || 0, behavior: reduced() ? "auto" : "smooth" }); $("back").hidden = true; });
  $("copy-link").addEventListener("click", async () => {
    const full = await shareLink(S.report).catch(() => null);
    const link = full || (S.report.id ? location.origin + "/#r=" + S.report.id : "");
    if (!link) return toast("这篇太长，链接里放不下。可以截图分享");
    const ok = full ? "链接已复制：对方打开能看到落格、结论和标出的问题（不含原文）" : "链接已复制（只能在这台设备上打开）";
    try { await navigator.clipboard.writeText(link); toast(ok); } catch (e) { copyBox(link, ok); }
  });
  // 剪贴板接口用不了（非 HTTPS、权限被拒、App 内置浏览器）：页面底部放一个已全选的输入框，先试旧的复制命令，不行就让用户自己复制
  function copyBox(link, okMsg) {
    let box = $("copy-box"); if (box) box.remove();
    const inp = h("input", { type: "text", readonly: true, value: link, "aria-label": "报告链接" });
    box = h("div", { class: "copy-box", id: "copy-box", role: "dialog", "aria-label": "复制报告链接" }, h("p", { id: "copy-say", text: "链接已选中，按 ⌘C 或 Ctrl+C 复制；手机上长按输入框选择“全选”再复制。" }), inp, h("button", { class: "btn tint small", type: "button", onclick: () => box.remove() }, "关闭"));
    document.body.append(box); inp.focus(); inp.select(); inp.setSelectionRange(0, link.length);
    try { if (document.execCommand && document.execCommand("copy")) { $("copy-say").textContent = okMsg + "。"; } } catch (e) {}
  }
  $("pop-mask").addEventListener("click", closePop);
  $("tour-btn").addEventListener("click", () => tourShow(0));
  $("tour-end").addEventListener("click", tourEnd);
  $("tour-next").addEventListener("click", () => { const step = TOUR[S.tour]; if (step && step.after) step.after(); tourShow(S.tour + 1); });
  window.addEventListener("resize", () => { if (S.tour != null) tourPlace(); });
  // 书签：在知乎页面里运行，直接读页面上已经显示的正文（或你选中的文字），带到这里体检。不经过任何抓取。
  // 体检完，结果页用 postMessage 把结论传回知乎那一页（只接受本站发来的消息），书签在原文上就地标出问题句和写得好的句子，
  // 右上角放一张结论小卡片。整段函数转成字符串装进书签里，所以函数里不能用外面的变量。
  function bookmarklet(O) {
    var d = document, W = window, sel = W.getSelection(), s = String(sel || "").trim();
    var Q = ".RichContent-inner,.Post-RichTextContainer,.Post-RichText";
    var css = function (e, o) { for (var k in o) e.style[k] = o[k]; return e; };
    var mk = function (tag, o, txt) { var e = css(d.createElement(tag), o || {}); if (txt != null) e.textContent = txt; return e; };
    var CARD = { position: "fixed", top: "72px", right: "20px", width: "330px", maxWidth: "calc(100vw - 40px)", maxHeight: "74vh", overflow: "auto", zIndex: "2147483647", background: "#fff", color: "#1a1a1a", borderRadius: "12px", boxShadow: "0 8px 28px rgba(0,0,0,.18)", padding: "14px 16px", font: "14px/1.6 -apple-system,'PingFang SC',sans-serif" };
    var closeBtn = function (f) { var x = mk("button", { border: "0", background: "none", fontSize: "20px", lineHeight: "1", cursor: "pointer", color: "#8590a6", padding: "0 2px" }, "×"); x.title = "关闭"; x.onclick = f; return x; };
    function note(msg) {
      var c = d.getElementById("ganhuo-card"); if (c) c.remove();
      c = mk("div", CARD); c.id = "ganhuo-card";
      var hd = mk("div", { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" });
      hd.append(mk("b", { color: "#1772f6", fontSize: "15px" }, "干货体检"), closeBtn(function () { c.remove(); }));
      c.append(hd, mk("div", { color: "#333" }, msg)); d.body.append(c);
      setTimeout(function () { if (c.isConnected) c.remove(); }, 7000);
    }
    var el = null;
    if (s.length > 40 && sel.rangeCount) { var a0 = sel.getRangeAt(0).commonAncestorContainer; a0 = a0.nodeType === 1 ? a0 : a0.parentNode; el = (a0.closest && a0.closest(Q)) || null; }
    if (!el) {
      var mid = innerHeight / 2, best = 1e9;
      d.querySelectorAll(Q).forEach(function (e) { var r = e.getBoundingClientRect(); if (!r.height || r.bottom < 0 || r.top > innerHeight) return; var dist = r.top > mid ? r.top - mid : r.bottom < mid ? mid - r.bottom : 0; if (dist < best) { best = dist; el = e; } });
    }
    if (!el) el = d.querySelector(Q);
    var rc = el && el.closest(".RichContent");
    if (!s && rc && rc.classList.contains("is-collapsed")) {
      var more = rc.querySelector(".ContentItem-more"); if (more) more.click();
      note("这篇回答刚才是收起的，已经帮你点开全文。再点一次“体检这篇”就能体检整篇。"); return;
    }
    var t = s.length > 40 ? s : (el ? el.innerText.trim() : "");
    if (!t || t.length < 20) { note("没找到正文。先把要体检的回答滚到屏幕中间，或者用鼠标选中要体检的文字，再点一次这个书签。"); return; }
    var item = el && el.closest(".ContentItem,.Post-content,article");
    var au = item && item.querySelector(".AuthorInfo-name,.AuthorInfo meta[itemprop=name]");
    var author = au ? String(au.content || au.innerText || "").trim() : "";
    var al = item && item.querySelector(".ContentItem-time a,a[href*='/answer/']");
    var u = (al && al.href) || location.href;
    var hn = d.querySelector(".QuestionHeader-title") || d.querySelector(".Post-Title"), n = hn ? hn.innerText.trim() : d.title;
    var id = Math.random().toString(36).slice(2, 10), wn = "ganhuo-" + id;
    try { W.name = wn; } catch (e) {}
    var w = W.open(O + "/#bm=" + encodeURIComponent(JSON.stringify({ t: t.slice(0, 6500), q: String(n || "").slice(0, 100), u: String(u).split("#")[0].split("?")[0], a: author.slice(0, 40), id: id, p: String(location.href).split("#")[0].slice(0, 300), wn: wn })));
    W.__ganhuoS = W.__ganhuoS || {}; W.__ganhuoS[id] = { root: el || d.body, w: w };
    var skip = function (c) { return /[\s“”"'「」『』‘’，。！？；：、,.!?;:…—\-－（）()【】\[\]《》〈〉·~～⋯]/.test(c); };
    function clear(root) {
      var c = d.getElementById("ganhuo-card"); if (c) c.remove();
      d.querySelectorAll("sup[data-ganhuo]").forEach(function (m) { m.remove(); });
      unwrap("mark[data-ganhuo-r]"); unwrap("mark[data-ganhuo]");
      d.querySelectorAll("[data-ganhuo-dim]").forEach(function (e) { e.removeAttribute("data-ganhuo-dim"); });
      if (root) root.normalize();
    }
    function unwrap(sel) { d.querySelectorAll(sel).forEach(function (m) { while (m.firstChild) m.parentNode.insertBefore(m.firstChild, m); m.remove(); }); }
    function copyText(t, done) {
      var fb = function () { var ta = mk("textarea", { position: "fixed", left: "-9999px" }), ok = false; ta.value = t; d.body.append(ta); ta.select(); try { ok = d.execCommand("copy"); } catch (e) {} ta.remove(); done(!!ok); };
      try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t).then(function () { done(true); }, fb); return; } } catch (e) {}
      fb();
    }
    var STYLE = "[data-ganhuo-dim],[data-ganhuo-dim] *{color:rgba(133,144,166,.45)!important;background:transparent!important;border-color:transparent!important}[data-ganhuo-dim] img,[data-ganhuo-dim] figure{opacity:.3}[data-ganhuo-dim] sup[data-ganhuo]{display:none!important}[data-ganhuo-dim] mark[data-ganhuo-r],[data-ganhuo-dim] mark[data-ganhuo-r] *{color:#1a1a1a!important}[data-ganhuo-dim] mark[data-ganhuo-r=\"理由\"]{background:rgba(22,184,155,.18)!important;border-bottom:3px solid #16b89b!important}[data-ganhuo-dim] mark[data-ganhuo-r=\"结论\"]{background:rgba(23,114,246,.12)!important;border-bottom:3px solid #1772f6!important}[data-ganhuo-dim] mark[data-ganhuo-lab]::before{content:attr(data-ganhuo-r);font-size:11px;font-weight:700;color:#fff;padding:1px 5px;border-radius:4px;margin-right:4px;vertical-align:2px}[data-ganhuo-dim] mark[data-ganhuo-r=\"理由\"][data-ganhuo-lab]::before{background:#16b89b}[data-ganhuo-dim] mark[data-ganhuo-r=\"结论\"][data-ganhuo-lab]::before{background:#1772f6}";
    function find(root, q, col, no, opt) {
      var map = [], str = "", tw = d.createTreeWalker(root, NodeFilter.SHOW_TEXT), nd;
      while ((nd = tw.nextNode())) { if (nd.parentNode && nd.parentNode.closest && nd.parentNode.closest("#ganhuo-card,sup[data-ganhuo]")) continue; var v = nd.nodeValue; for (var i = 0; i < v.length; i++) { if (skip(v[i])) continue; str += v[i]; map.push([nd, i]); } }
      var nz = function (t) { var o = ""; for (var j = 0; j < t.length; j++) if (!skip(t[j])) o += t[j]; return o; };
      var parts = String(q).split(/…+|\.{3,}|⋯+/).map(nz).filter(function (x) { return x.length >= 4; }).sort(function (a, b) { return b.length - a.length; });
      var whole = nz(q), big = parts[0] || whole, cands = [whole].concat(parts, [big.slice(0, 40), big.slice(0, 24), big.slice(0, 14), big.slice(-24), big.slice(-14), big.slice(0, 10), big.slice(-10), big.slice(0, 8), big.slice(-8)]);
      for (var k = 0; k < cands.length; k++) {
        var p = cands[k]; if (p.length < Math.min(6, whole.length) || p.length < 4) continue;
        var at = str.indexOf(p); if (at < 0) continue;
        var segs = [], cur = null;
        for (var x = at; x < at + p.length; x++) { var m = map[x]; if (cur && cur.n === m[0] && m[1] >= cur.e) cur.e = m[1] + 1; else { cur = { n: m[0], s: m[1], e: m[1] + 1 }; segs.push(cur); } }
        var marks = [];
        for (var y = segs.length - 1; y >= 0; y--) {
          var g = segs[y], r = d.createRange(); r.setStart(g.n, g.s); r.setEnd(g.n, g.e);
          var mm = opt ? css(d.createElement("mark"), { background: "transparent", color: "inherit", padding: "0 1px", borderRadius: "2px" }) : css(d.createElement("mark"), { background: col + "38", borderBottom: "3px solid " + col, color: "inherit", padding: "0 1px", borderRadius: "2px", cursor: "pointer" });
          mm.setAttribute(opt ? "data-ganhuo-r" : "data-ganhuo", opt ? opt.lab : String(no));
          try { r.surroundContents(mm); marks.unshift(mm); } catch (e) {}
        }
        if (!marks.length) return null;
        if (opt) { marks[0].setAttribute("data-ganhuo-lab", "1"); return marks; }
        var sup = css(d.createElement("sup"), { display: "inline-block", minWidth: "16px", height: "16px", lineHeight: "16px", borderRadius: "8px", background: col, color: "#fff", fontSize: "11px", fontWeight: "700", textAlign: "center", margin: "0 2px", verticalAlign: "super", fontStyle: "normal" });
        sup.textContent = String(no); sup.setAttribute("data-ganhuo", String(no)); marks[0].parentNode.insertBefore(sup, marks[0]);
        return marks;
      }
      return null;
    }
    function pulse(m, col) { var n = 0; var tick = function () { m.forEach(function (e) { e.style.outline = n % 2 ? "" : "3px solid " + col; e.style.outlineOffset = "2px"; }); if (++n < 6) setTimeout(tick, 260); }; tick(); }
    function show(x, st, src) {
      var root = st.root; clear(root);
      var card = mk("div", CARD); card.id = "ganhuo-card";
      var head = mk("div", { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" });
      head.append(mk("b", { color: "#1772f6", fontSize: "15px" }, "干货体检"), closeBtn(function () { clear(root); }));
      card.append(head, mk("div", { fontSize: "12px", color: "#8590a6" }, "整篇落在"), mk("div", { fontSize: "22px", fontWeight: "700", color: x.col, lineHeight: "1.3" }, x.name), mk("div", { color: "#444", marginBottom: "4px" }, x.say));
      if (x.why && x.why.length) { var wy = mk("div", { margin: "4px 0 6px", padding: "6px 10px", background: "#fafafa", borderRadius: "8px", fontSize: "13px", color: "#333" }); wy.append(mk("div", { fontSize: "12px", color: "#8590a6" }, "为什么在这一格")); x.why.forEach(function (l) { wy.append(mk("div", {}, l)); }); card.append(wy); }
      if (x.verdict) card.append(mk("div", { margin: "2px 0 6px", color: "#646464", fontSize: "13px" }, "收不收藏：" + x.verdict + (x.reason ? "。" + x.reason : "")));
      var rbox = mk("div", { margin: "4px 0 6px", padding: "8px 10px", border: "1px solid #cfe9e2", background: "#f2fbf8", borderRadius: "8px", fontSize: "13px" });
      var rbtn = mk("button", { border: "0", background: "#9fb3ad", color: "#fff", borderRadius: "6px", padding: "3px 10px", cursor: "default", fontSize: "13px", fontWeight: "600" }, "只看理由");
      var rsay = mk("div", { color: "#333", marginTop: "4px", fontSize: "12.5px" }, "正在逐句区分理由、结论和情绪，几秒到半分钟…");
      var ron = false; rbtn.disabled = true;
      rbtn.onclick = function () {
        if (!st.roles) return;
        ron = !ron;
        if (ron) {
          if (!d.getElementById("ganhuo-style")) { var stl = d.createElement("style"); stl.id = "ganhuo-style"; stl.textContent = STYLE; d.head.append(stl); }
          st.roles.sents.forEach(function (s, i) { find(root, s.t, "", i, { lab: s.r }); });
          root.setAttribute("data-ganhuo-dim", "1"); root.scrollIntoView({ block: "start", behavior: "smooth" });
          rbtn.textContent = "恢复原文"; rbtn.style.background = "#8590a6";
        } else {
          root.removeAttribute("data-ganhuo-dim"); unwrap("mark[data-ganhuo-r]"); root.normalize(); rbtn.textContent = "只看理由"; rbtn.style.background = "#16b89b";
        }
      };
      st.rolesUI = function (m) {
        if (m.err) { rbtn.style.display = "none"; rsay.textContent = "“只看理由”暂时用不了：" + m.err; rsay.style.color = "#8590a6"; return; }
        st.roles = m; rbtn.disabled = false; rbtn.style.background = "#16b89b"; rbtn.style.cursor = "pointer";
        rsay.textContent = "去掉情绪和口号，只留理由和结论：理由 " + (m.n.理由 || 0) + " 句，结论 " + (m.n.结论 || 0) + " 句，情绪和其他 " + ((m.n.情绪 || 0) + (m.n.其他 || 0)) + " 句变淡。句子类型是 AI 标的，可能有错。";
      };
      rbox.append(rbtn, rsay); card.append(rbox);
      if (st.roles) st.rolesUI(st.roles);
      var found = x.items.map(function (it, i) { return find(root, it.q, it.c, i + 1); });
      var hit = found.filter(Boolean).length, curI = -1;
      var bar = mk("div", { display: "flex", alignItems: "center", justifyContent: "space-between", background: "#f3f6fb", borderRadius: "8px", padding: "6px 10px", margin: "6px 0 4px", fontSize: "13px" });
      var nav = mk("span", {});
      var go = function (i) {
        var it = x.items[i]; if (!it) return; curI = i;
        if (!found[i] || !found[i][0].isConnected) found[i] = find(root, it.q, it.c, i + 1);
        if (!found[i]) { if (st.w && !st.w.closed) st.w.focus(); else W.open(x.link); return; }
        found[i][0].scrollIntoView({ block: "center", behavior: "smooth" }); pulse(found[i], it.c);
      };
      var step = function (dir) { var k = curI; for (var z = 0; z < x.items.length; z++) { k = (k + dir + x.items.length) % x.items.length; if (found[k]) return go(k); } };
      [["↑ 上一条", -1], ["下一条 ↓", 1]].forEach(function (b) { var bt = mk("button", { border: "1px solid #c9d8f5", background: "#fff", color: "#1772f6", borderRadius: "6px", padding: "1px 8px", marginLeft: "6px", cursor: "pointer", fontSize: "12.5px" }, b[0]); bt.onclick = function () { step(b[1]); }; nav.append(bt); });
      bar.append(mk("span", { color: "#333", fontWeight: "600" }, hit ? "原文已标出 " + hit + "/" + x.items.length + " 条" : "原文里没定位到"), hit ? nav : mk("span", {}));
      card.append(bar);
      var cnt = {}, NAMES = { flag: "论证问题", tone: "情绪句", claim: "要核对", good: "写得好" };
      x.items.forEach(function (it) { cnt[it.t] = (cnt[it.t] || 0) + 1; });
      card.append(mk("div", { fontSize: "12px", color: "#646464", margin: "0 0 4px 2px" }, ["flag", "tone", "claim", "good"].filter(function (k) { return cnt[k]; }).map(function (k) { return NAMES[k] + " " + cnt[k]; }).join(" · ")));
      x.items.forEach(function (it, i) {
        var row = mk("div", { display: "flex", gap: "8px", padding: "6px 4px", margin: "2px 0", borderRadius: "8px", cursor: "pointer" });
        row.onmouseenter = function () { row.style.background = "#f6f8fb"; }; row.onmouseleave = function () { row.style.background = ""; };
        var num = mk("span", { flex: "none", width: "18px", height: "18px", lineHeight: "18px", borderRadius: "9px", background: it.c, color: "#fff", fontSize: "11px", fontWeight: "700", textAlign: "center", marginTop: "3px" }, String(i + 1));
        var body = mk("div", { flex: "1", minWidth: "0" });
        var top = mk("div", { display: "flex", justifyContent: "space-between", gap: "6px" });
        top.append(mk("span", { fontSize: "12.5px", fontWeight: "600", color: it.c }, it.k), mk("span", { fontSize: "12px", color: found[i] ? "#1772f6" : "#8590a6", whiteSpace: "nowrap" }, found[i] ? "定位 ›" : "原文没定位到，看报告 ›"));
        body.append(top, mk("div", { fontSize: "13px", color: "#333" }, "“" + it.q.slice(0, 34) + (it.q.length > 34 ? "…" : "") + "”"), mk("div", { fontSize: "12.5px", color: "#646464" }, it.tip));
        if (it.ask) {
          var ask = mk("button", { marginTop: "4px", border: "1px solid #c9d8f5", background: "#fff", color: "#1772f6", borderRadius: "6px", padding: "1px 8px", cursor: "pointer", fontSize: "12px" }, "问问答主：复制一句礼貌追问");
          var askSay = mk("div", { fontSize: "12px", color: "#10875f", marginTop: "3px", display: "none" }, "已复制：“" + it.ask + "” 粘到评论区，发不发你决定。");
          ask.onclick = function (ev) { ev.stopPropagation(); copyText(it.ask, function (ok) { ask.textContent = ok ? "已复制 ✓" : "没能自动复制"; askSay.textContent = ok ? "已复制：“" + it.ask + "” 粘到评论区，发不发你决定。" : "浏览器不让自动复制，请手动选中这句：“" + it.ask + "”"; askSay.style.color = ok ? "#10875f" : "#b8650a"; askSay.style.userSelect = "text"; askSay.style.display = "block"; }); };
          body.append(ask, askSay);
        }
        row.append(num, body); row.onclick = function () { go(i); }; card.append(row);
        if (found[i]) found[i].forEach(function (m) { m.title = it.k + "：" + it.tip; m.onclick = function () { go(i); }; });
      });
      var rep = mk("a", { display: "block", marginTop: "8px", color: "#1772f6", cursor: "pointer", fontSize: "13px" }, "看完整报告 ›"); rep.onclick = function () { if (st.w && !st.w.closed) st.w.focus(); else W.open(x.link); };
      card.append(rep, mk("div", { fontSize: "11.5px", color: "#a0a6b1", marginTop: "6px" }, "AI 体检可能出错，标注只在你自己的浏览器里，别人看不到。"));
      d.body.append(card);
      try { if (src) src.postMessage({ type: "ganhuo-hit", id: x.id, hit: hit, total: x.items.length }, O); } catch (e) {}
      var first = found.findIndex(Boolean); if (first >= 0) setTimeout(function () { go(first); }, 300);
    }
    if (W.__ganhuo) W.removeEventListener("message", W.__ganhuo);
    W.__ganhuo = function (e) { if (e.origin !== O || !e.data || (e.data.type !== "ganhuo" && e.data.type !== "ganhuo-roles")) return; var st = W.__ganhuoS[e.data.id]; if (!st || (st.w && e.source && e.source !== st.w)) return; if (e.data.type === "ganhuo-roles") { st.roles = e.data.err ? null : e.data; if (st.rolesUI) st.rolesUI(e.data); return; } st.roles = null; show(e.data, st, e.source); };
    W.addEventListener("message", W.__ganhuo);
  }
  const BM = "(" + bookmarklet.toString().replace(/\n\s*/g, " ") + ")(" + JSON.stringify(location.origin) + ")";
  // 体检完把结论传回打开书签的那一页知乎（只发给知乎的域名）；书签标完会回报标出了几条
  const MARK_COL = { 偏颇: "#e0453a", 扎实: "#10875f", 一般: "#b8650a", 不评: "#8590a6" };
  function sendBack(d, from) {
    try {
      if (!window.opener || !from || !from.u || !d || !d.result) return;
      const r = d.result, cell = cellOf(r), sents = d.sents || [], key = cell.join("|");
      const rank = (f) => (f.confidence === "中" ? 1 : 0);
      // 就地标注不设上限：论证问题、情绪句、要核对的说法、写得好的句子全部标回原文
      // 礼貌追问：把“怎么补”改写成一句客气的请教，复制后由用户自己决定发不发
      const cut = (t, n) => { t = String(t || "").replace(/[。.；;，,！!？?\s]+$/, ""); return t.length > n ? t.slice(0, n) + "…" : t; };
      const askFlag = (f) => "请教一下答主：「" + cut(f.quote || sents[f.i - 1], 26) + "」这句，我有个疑问：" + cut(f.note, 40) + "。" + (f.fix ? "方便的话，可以" + cut(f.fix, 40) + "吗？" : "能再补充一下依据吗？") + "谢谢！";
      const askClaim = (c) => "请教一下答主：「" + cut(c.text || sents[c.i - 1], 26) + "」这个说法有出处吗？想自己核实一下" + (c.check ? "（" + cut(c.check, 30) + "）" : "") + "。谢谢！";
      const flags = (r.flags || []).slice().sort((a, b) => rank(a) - rank(b)).map((f) => ({ t: "flag", q: String(f.quote || sents[f.i - 1] || ""), k: f.kind + (f.confidence === "中" ? "（可再看看）" : ""), tip: f.note + (f.fix ? "。怎么补：" + f.fix : ""), c: "#e8590c", ask: askFlag(f) }));
      const tone = (r.tone_signals || []).map((s) => ({ t: "tone", q: String(s.quote || ""), k: "情绪：" + (s.type || "情绪词"), tip: "这里是语气，不是理由", c: "#c2255c" }));
      const claims = (r.claims || []).map((c) => ({ t: "claim", q: String(c.text || sents[c.i - 1] || ""), k: "要核对", tip: c.check ? "查什么：" + c.check : "工具不判断事实对不对，自己核一下", c: "#1772f6", ask: askClaim(c) }));
      const good = (r.strengths || []).map((s) => ({ t: "good", q: String(sents[s.i - 1] || "").replace(/[。！？!?…]+$/, ""), k: "写得好", tip: s.note, c: "#10875f" }));
      const nFlag = (r.flags || []).length, nHi = (r.flags || []).filter((f) => f.confidence !== "中").length;
      const why = cell[1] === "不评" ? [] : ["语气" + cell[0] + (r.tone_note ? "：" + r.tone_note : ""), "论证" + cell[1] + "：" + (nFlag ? "标出 " + nFlag + " 条论证问题" + (nHi < nFlag ? "（" + nHi + " 条把握高）" : "") : "没发现明显的论证问题")];
      S.bmWait = from.id || ""; S.bmFrom = from;
      const to = new URL(from.u).origin, opener = window.opener;
      opener.postMessage({ type: "ganhuo", id: from.id || "", name: cell[1] === "不评" ? "玩笑，不评档" : CELLS[key][0], say: cell[1] === "不评" ? "这篇是玩笑或段子，不评论证" : CELLS[key][1], col: MARK_COL[cell[1]] || MARK_COL.一般, why, verdict: VERDICT[r.verdict] ? VERDICT[r.verdict][0] : "", reason: r.verdict_reason || "", items: flags.concat(tone, claims, good).filter((x) => x.q.length >= 4), link: location.href }, to);
      // “只看理由”：标完再逐句分出理由 / 结论 / 情绪 / 其他（服务端走 Claude），分好了单独发过去
      const rs = sents.map(String), post = (m) => { try { if (!opener.closed) opener.postMessage({ type: "ganhuo-roles", id: from.id || "", ...m }, to); } catch (e) {} };
      // 平台网关有并发限制，体检刚结束时可能被回 429 / 502 这类没有我们报错信息的响应：这种情况隔一会儿重试，最多 4 次
      const ask = (k) => fetch("/api/roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sents: rs }) })
        .then((res) => res.json().catch(() => ({})).then((j) => {
          if (res.ok && Array.isArray(j.roles)) {
            const n = {}; j.roles.forEach((x) => { n[x] = (n[x] || 0) + 1; });
            return post({ n, sents: rs.map((t, i) => ({ t: t.slice(0, 300), r: j.roles[i] })).filter((x) => x.r === "理由" || x.r === "结论") });
          }
          if (!j.error && k < 4) return setTimeout(() => ask(k + 1), 1500 * k);
          post({ err: j.error || "服务器忙（" + res.status + "），过一会儿重新体检一次" });
        }))
        .catch(() => (k < 4 ? setTimeout(() => ask(k + 1), 1500 * k) : post({ err: "网络出错" })));
      ask(1);
    } catch (e) {}
  }
  window.addEventListener("message", (e) => {
    if (!/^https:\/\/(www|zhuanlan)\.zhihu\.com$/.test(e.origin) || !e.data || e.data.type !== "ganhuo-hit" || e.data.id !== S.bmWait) return;
    bmDone(e.data.hit, e.data.total, S.bmFrom || {});
  });
  // 标回知乎之后弹一个要手动关的提示，带一个直接回到已标好那页的链接：
  // 书签给知乎页起了名字（wn），链接只改 # 后面，知乎页不会刷新，标注都还在
  function bmDone(hit, total, from) {
    const old = $("bm-done"); if (old) old.remove();
    const close = () => box.remove();
    const back = from.p && from.wn
      ? h("a", { class: "btn primary", href: from.p + "#ganhuo", target: from.wn, onclick: () => { try { if (window.opener) window.opener.focus(); } catch (x) {} } }, "回到知乎看标注 ›")
      : h("button", { class: "btn primary", type: "button", onclick: () => { try { if (window.opener) window.opener.focus(); } catch (x) {} $("bm-done-tip").hidden = false; } }, "回到知乎看标注 ›");
    const box = h("div", { class: "bm-done-mask", id: "bm-done" },
      h("div", { class: "bm-done", role: "dialog", "aria-label": "已标回知乎原文" },
        h("button", { class: "bm-done-x", type: "button", "aria-label": "关闭", onclick: close }, "×"),
        h("div", { class: "bm-done-h", text: hit ? "已在知乎原文标好了" : "知乎原文里没定位到" }),
        h("p", { class: "bm-done-n" }, hit ? h("b", { text: hit + " / " + total }) : null, hit ? " 条标在了你打开的那篇回答上" + (hit < total ? "，没定位到的在这份报告里看" : "") : "结果都在这份报告里，原文可能被知乎折叠或改动过"),
        hit ? h("p", { class: "bm-done-s", text: "橙色是论证问题、玫红是情绪句、蓝色要核对、绿色写得好；只在你自己的浏览器里，别人看不到。" }) : null,
        h("div", { class: "bm-done-act" }, hit ? back : null, h("button", { class: "btn tint", type: "button", onclick: close }, hit ? "先留在报告" : "知道了")),
        h("p", { class: "bm-done-s", id: "bm-done-tip", hidden: true, text: "浏览器没让我切过去：手动切回知乎那个标签页就能看到。" })));
    document.body.append(box);
  }
  $("bm").href = "javascript:" + encodeURIComponent(BM.replace("ORIGIN", location.origin));
  $("bm").addEventListener("click", (e) => { e.preventDefault(); toast("别点它：按住，拖到浏览器顶部的收藏栏"); });
  // 拖不上去时的另一条路：下载一个书签文件，用浏览器的“导入书签”装进去
  $("bm-file").addEventListener("click", () => {
    const esc = (t) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const html = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">书签栏</H3>\n    <DL><p>\n        <DT><A HREF="' + esc($("bm").href) + '">体检这篇</A>\n    </DL><p>\n</DL><p>\n';
    const a = h("a", { href: URL.createObjectURL(new Blob([html], { type: "text/html" })), download: "体检书签.html" });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("已下载“体检书签.html”，按下面的步骤导入");
  });
  // ---------- 电脑 / 手机：输入区按设备给不同的主推用法（电脑主推书签，手机主推截图），选过的记住 ----------
  const detectDev = () => (matchMedia("(pointer: coarse)").matches || window.innerWidth <= 690 ? "m" : "pc");
  function setDev(d) { S.dev = d; LS.set("ck:dev", d); $("input-card").dataset.dev = d; document.querySelectorAll(".dev-btn").forEach((b) => b.setAttribute("aria-selected", b.dataset.dev === d ? "true" : "false")); }
  setDev(LS.get("ck:dev") || detectDev());
  document.querySelectorAll(".dev-btn").forEach((b) => b.addEventListener("click", () => setDev(b.dataset.dev)));

  // ---------- 新手指引：第一次打开自动弹出，先选电脑还是手机，再分三步讲，每步配演示动画（guide-demo.js） ----------
  const kbd = (t) => h("kbd", { text: t });
  const bmClone = () => h("a", { class: "bm", href: $("bm").href, draggable: "true", onclick: (e) => { e.preventDefault(); toast("别点它：按住，拖到浏览器顶部的收藏栏"); } }, icon("bolt"), "体检这篇");
  const GUIDE = {
    pc: [
      { t: "第 1 步：让浏览器显示收藏栏", b: () => [h("p", {}, "Mac 同时按 ", kbd("⌘ command"), " ", kbd("⇧ shift"), " ", kbd("B"), "（Safari 和 Chrome 都是），Windows 按 ", kbd("Ctrl"), " ", kbd("Shift"), " ", kbd("B"), "。地址栏下面多出一行，就是收藏栏。已经有了就直接下一步。")] },
      { t: "第 2 步：把「体检这篇」拖进收藏栏", b: () => [h("div", { class: "guide-bm" }, bmClone(), h("span", { text: "← 按住它，拖到收藏栏上松手" })), h("p", { class: "guide-sub" }, "拖不上去？", h("button", { class: "linkish", type: "button", onclick: () => $("bm-file").click() }, "下载书签文件"), "，再用浏览器的“导入书签”装进去。")] },
      { t: "第 3 步：在知乎点一下就体检", b: () => [h("p", { text: "打开任意一篇知乎回答，点收藏栏里的“体检这篇”，会自动打开这里开始体检。先选中一段文字再点，就只体检选中的那段。" })], end: [["打开知乎试试", "zhihu"], ["先看个示例", "sample"]] }
    ],
    m: [
      { t: "第 1 步：在知乎 App 里截屏", b: () => [h("p", { text: "打开要体检的回答截屏。安卓手机截屏后点“长截图”或“滚动截屏”，一张就能截完整篇；苹果手机往下翻着多截几张。只想查某一段，只截那段就行。" })] },
      { t: "第 2 步：回到这里，上传截图", b: () => [h("p", { text: "点“上传截图识别”，在相册里选刚才的截图，可以一次选好几张。文字在你的手机上识别，图片不会上传。" })] },
      { t: "第 3 步：点「开始体检」", b: () => [h("p", { text: "识别完，文字会自动填进输入框。扫一眼有没有认错的字，点“开始体检”，一般半分钟到一分半出结果。" }), h("p", { class: "guide-sub", text: "小提示：在浏览器菜单里选“添加到主屏幕”，下次一点就能打开。" })], end: [["现在就上传截图", "upload"], ["先看个示例", "sample"]] }
    ]
  };
  // 教程视频（带配乐）：选好设备就播放；下面三步跟着视频高亮，点哪一步就跳到视频里那一段。视频加载失败时换成动画演示
  const CHAP = { pc: [0, 4.5, 10.5], m: [0, 7, 12] };
  const G = { demo: null, video: null };
  function guideStopMedia() { if (G.demo) G.demo.stop(); G.demo = null; if (G.video) G.video.pause(); G.video = null; $("guide-video").textContent = ""; }
  function guideOpen() {
    guideStopMedia();
    $("guide").hidden = false; $("guide-pick").hidden = false; $("guide-steps").hidden = true;
    document.querySelectorAll(".guide-dev").forEach((b) => b.classList.toggle("rec", b.dataset.dev === detectDev()));
  }
  function guideClose() { guideStopMedia(); $("guide").hidden = true; LS.set("ck:guided", 1); }
  function guideShow(dev) {
    setDev(dev); guideStopMedia();
    const steps = GUIDE[dev], ch = CHAP[dev], box = $("guide-video"), list = $("guide-list");
    $("guide-pick").hidden = true; $("guide-steps").hidden = false;
    $("guide-other").textContent = dev === "pc" ? "手机" : "电脑"; $("guide-back").onclick = () => guideShow(dev === "pc" ? "m" : "pc");
    $("guide-count").textContent = (dev === "pc" ? "电脑" : "手机") + "版教程 · 22 秒";
    box.className = "guide-video " + dev;
    const v = G.video = h("video", { src: "/video/guide-" + dev + ".mp4", controls: true, playsinline: true, preload: "auto" });
    v.addEventListener("error", () => { if (G.video !== v) return; G.video = null; box.textContent = ""; if (window.GuideDemo) { G.demo = GuideDemo.mount(box, dev, { captions: true, maxH: isPhone() ? 300 : 340 }); if (!reduced()) G.demo.play(); } });
    v.addEventListener("timeupdate", () => { const t = v.currentTime, k = t >= ch[2] ? 2 : t >= ch[1] ? 1 : 0; [...list.children].forEach((li, i) => li.classList.toggle("on", i === k)); });
    box.append(v);
    const p = v.play(); if (p) p.catch(() => { v.muted = true; v.play().catch(() => {}); });
    list.textContent = "";
    steps.forEach((st, k) => list.append(h("li", { class: "guide-li" + (k ? "" : " on"), onclick: (e) => { if (e.target.closest("a, button")) return; if (G.video) { G.video.currentTime = ch[k] + 0.05; G.video.play().catch(() => {}); } } }, h("b", { text: st.t }), st.b())));
    const nav = $("guide-nav"); nav.textContent = "";
    steps[steps.length - 1].end.forEach(([label, act], i) => nav.append(h("button", { class: "btn " + (i ? "ghost" : "primary"), type: "button", onclick: () => guideAct(act) }, label)));
  }
  function guideAct(act) {
    guideClose();
    if (act === "upload") $("shots").click();
    else if (act === "zhihu") window.open("https://www.zhihu.com/", "_blank", "noopener");
    else if (act === "sample") { const list = [...document.querySelectorAll("#samples-list .sample")], b = list.find((x) => x.textContent.includes("看似理性")) || list[0]; if (b) b.click(); }
  }
  document.querySelectorAll(".guide-dev").forEach((b) => b.addEventListener("click", () => guideShow(b.dataset.dev)));
  ["guide-btn", "guide-open"].forEach((id) => $(id).addEventListener("click", guideOpen));
  ["guide-x", "guide-skip"].forEach((id) => $(id).addEventListener("click", guideClose));
  $("guide").addEventListener("click", (e) => { if (e.target === $("guide")) guideClose(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("guide").hidden) guideClose(); });
  document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; const el = !$("pop").hidden && S.popEl; closePop(); if (el && el.tabIndex === 0) el.focus(); });
  document.addEventListener("click", (e) => { if (!$("pop").hidden && !e.target.closest(".pop, .s")) closePop(); });
  // 滚动时关掉弹窗；刚打开的 0.4 秒内不算（键盘切换句子时会顺带滚一下，别把刚打开的弹窗又关了）
  const scrollClose = () => { if (!$("pop").hidden && !isPhone() && Date.now() - (S.popAt || 0) > 400) closePop(); };
  window.addEventListener("scroll", scrollClose, { passive: true });
  $("text-body").addEventListener("scroll", scrollClose, { passive: true });
  $("text-body").addEventListener("keydown", (e) => {
    const el = e.target.closest && e.target.closest(".s"), i = el ? S.sentEls.indexOf(el) : -1; if (i < 0) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPop(i + 1); return; }
    const n = S.sentEls.length, j = e.key === "ArrowDown" || e.key === "ArrowRight" ? Math.min(n - 1, i + 1) : e.key === "ArrowUp" || e.key === "ArrowLeft" ? Math.max(0, i - 1) : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault(); closePop(); el.tabIndex = -1; S.sentEls[j].tabIndex = 0; S.sentEls[j].focus(); S.sentEls[j].scrollIntoView({ block: "nearest" });
  });
  window.addEventListener("hashchange", () => { const m = location.hash.match(/^#r=([0-9a-f]{32})$/), sh = location.hash.match(/^#s=([\w-]+)$/); if (sh) openShared(sh[1]); else if (m && (!S.report || S.report.id !== m[1])) openReport(m[1]); });

  const themeBtn = $("theme");
  const isDark = () => (document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  const paintTheme = () => { themeBtn.textContent = ""; themeBtn.append(icon(isDark() ? "sun" : "moon")); $("theme-color").setAttribute("content", isDark() ? "#191b1f" : "#ffffff"); };
  themeBtn.addEventListener("click", () => { const next = isDark() ? "light" : "dark"; document.documentElement.setAttribute("data-theme", next); try { localStorage.setItem("theme", next); } catch (e) {} paintTheme(); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintTheme);
  paintTheme();

  // ---------- 启动 ----------
  setPhase("idle");
  if (new URLSearchParams(location.search).get("for") === "author") setAuthor(true);
  if (navigator.clipboard && navigator.clipboard.readText) $("paste").hidden = false;
  const m = location.hash.match(/^#r=([0-9a-f]{32})$/);
  // 从书签带过来的正文放在网址的 # 后面（不会发给服务器），读完就从地址栏清掉
  const bm = location.hash.match(/^#bm=(.+)$/);
  if (bm) {
    try {
      const d = JSON.parse(decodeURIComponent(bm[1]));
      S.fromPage = { u: /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(String(d.u || "")) ? String(d.u).slice(0, 200) : "", a: String(d.a || "").slice(0, 40), id: String(d.id || "").replace(/[^a-z0-9]/g, "").slice(0, 12), p: /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(String(d.p || "")) ? String(d.p).slice(0, 300) : "", wn: /^ganhuo-[a-z0-9]{1,12}$/.test(String(d.wn || "")) ? String(d.wn) : "" };
      $("src").value = String(d.t || "").slice(0, 7000); $("question").value = String(d.q || "").replace(/ - 知乎$/, "").slice(0, 100);
    } catch (e) { S.fromPage = null; }
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
  }
  // 平台网关对同时到达的请求有限流，页面初始化的几个请求偶尔会失败：失败了等一会儿自动重试，最多 3 次
  const retry = async (fn, n = 3) => { for (let k = 0; ; k++) { try { return await fn(); } catch (e) { if (k >= n - 1) throw e; await new Promise((ok) => setTimeout(ok, 700 * (k + 1) + Math.random() * 400)); } } };
  const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  const loadFallacies = () => retry(() => api("/api/fallacies")).then((f) => { S.fallacies = f || {}; }).catch(() => {});
  retry(() => api("/api/health")).finally(() => setTimeout(loadFallacies, 300)).then((hl) => {
    S.health = hl; updateQuota(hl.left);
    if (hl.demo) {
      const b = $("demo-banner"); b.hidden = false; b.textContent = "";
      b.append(h("b", { text: "演示模式" }), "：" + (hl.demoReason || "模型暂时用不了") + "，模型这一步先用演示数据。下面几篇示例回放的是之前保存的真实体检结果；其他内容只会得到按关键词生成的假数据，仅用来看界面。链接抓取和证据搜索是真的。");
    }
    if (hl.modelDown) { const b = $("demo-banner"); b.hidden = false; b.textContent = ""; b.append(h("b", { text: "体检暂时用不了" }), "：" + (hl.downReason || "模型接口出了状况") + "。站长处理后会自动恢复；示例和你之前体检过的内容仍然可以看。"); }
    if (!hl.canFetch) READER.ph = "能复制的话，把回答正文整段粘贴进来…"; else READER.lab += "（或知乎链接）";
    if (!S.author) { $("src").placeholder = READER.ph; $("src-lab").innerHTML = READER.lab; }
    if (hl.prebuilt) {
      // 预先体检好的示例（我们自己写的模拟回答）：点了直接回放
      retry(() => getJSON("/samples.json")).then((list) => {
        S.prebuilt = list; $("samples").hidden = !list.length; $("tour-btn").hidden = !list.length;
        $("samples-list").textContent = "";
        // 四篇示例是同一个观点的四种写法；标签是体检判出来的格子
        const VERS = ["情绪激动 · 只靠个人观察", "语气冷静 · 只靠个人观察", "情绪激动 · 引用了研究", "语气冷静 · 引用了研究"];
        list.forEach((sm, k) => $("samples-list").append(h("button", { class: "sample", type: "button", title: sm.question, onclick: () => playSample(sm) }, h("span", { class: "tag", text: cellName(sm.result) }), h("span", { class: "qt", text: list.length === 4 ? "写法 " + (k + 1) + "：" + VERS[k] : sm.question }), icon("play"))));
        $("samples").querySelector(".samples-h").textContent = list.length === 4 && list.every((x) => x.question === list[0].question) ? "还没想好测哪篇？看看同一个观点的四种写法，体检结果有什么不同（「" + list[0].question + "」，我们自己写的模拟回答）" : "还没想好测哪篇？点一篇示例看看（示例是我们自己写的模拟回答）";
      }).catch(() => {});
    } else if (hl.samples && hl.samples.length) {
      $("samples").hidden = false;
      hl.samples.forEach((s) => $("samples-list").append(h("button", { class: "sample", type: "button", title: s.question, onclick: () => { $("src").value = s.url; detect(); start(); } }, h("span", { class: "tag", text: s.cell ? cellName({ tone: s.cell[0], reasoning: s.cell[1] }) : s.tag }), h("span", { class: "qt", text: s.question }), icon("out"))));
    }
    if (hl.samples && hl.samples.length) $("tour-btn").hidden = false;
    detect();
    renderHistory();
    const shared = location.hash.match(/^#s=([\w-]+)$/);
    if (S.fromPage && $("src").value.trim().length > 20) start();
    else if (shared) openShared(shared[1]);
    else if (m) openReport(m[1]);
    else if (matchMedia("(pointer: fine)").matches) $("src").focus({ preventScroll: true });
    // 第一次来、又不是打开别人分享的报告或从书签跳过来的：自动弹出新手指引
    if (!LS.get("ck:guided") && !m && !shared && !S.fromPage) setTimeout(guideOpen, 400);
  }).catch(() => {
    showError({ message: "体检服务暂时没连上", hint: "可能是访问的人多，被临时限流了。等几秒点下面的按钮重新加载。" });
    $("input-error").append(h("button", { class: "btn tint small retry-btn", type: "button", onclick: () => location.reload() }, icon("redo"), "重新加载"));
  });
})();
