// CT 扫描动画：体检时把原文聚成发光点阵，扫描光带来回扫；模型每吐出一条论证提醒，那一句就变红并弹出标签；
// 最终结果到了，光点流进“语气 × 论证”方格，重新拼成结论大字。只是动画，不影响判断；系统设置了“减少动态效果”时不播放。
// 接口：CTScan.begin(句子数组) → CTScan.update(部分结果, 已归类句数) → CTScan.finish(最终结果)；CTScan.stop() 收起。
window.CTScan = (() => {
  const FONT = "'PingFang SC','Noto Sans SC','Microsoft YaHei',sans-serif";
  const CELLS = { "平静|扎实": "冷静而有理", "平静|一般": "冷静，但有缺口", "平静|偏颇": "看似理性", "激动|扎实": "话冲，但在理", "激动|一般": "情绪多，论证一般", "激动|偏颇": "情绪化站队" };
  const SAY = { "平静|扎实": "可以放心参考", "平静|一般": "个别地方说得太满", "平静|偏颇": "写得冷静，结论却超出了论据", "激动|扎实": "别被语气劝退", "激动|一般": "道理和情绪掺在一起", "激动|偏颇": "一眼能看出来，反而好防" };
  const COLS = ["扎实", "一般", "偏颇"], ROWS = ["平静", "激动"], MAX_DOTS = 13000;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const now = () => performance.now() / 1000;
  const $ = (id) => document.getElementById(id);
  let st = null, raf = 0, hideT = 0;

  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  const badKind = (r, i) => { const f = (r.flags || []).find((f) => f.i === i && (f.core || f.confidence === "高")); return f ? f.kind : ""; };

  function layout(sents) {
    const card = $("ct-card"), C = $("ct-canvas");
    const W = Math.max(280, card.clientWidth), wide = W > 640, DPR = Math.min(2, window.devicePixelRatio || 1);
    const fs = wide ? 16 : 13, lh = Math.round(fs * 1.75), padL = wide ? 26 : 14, labelW = wide ? 150 : 0, maxX = W - labelW - (wide ? 26 : 14);
    const m = document.createElement("canvas").getContext("2d"); m.font = fs + "px " + FONT;
    const chars = []; let x = padL, y = fs;
    sents.forEach((s, k) => { for (const ch of s) { const w = m.measureText(ch).width; if (x + w > maxX) { x = padL; y += lh; } chars.push({ ch, x, y, i: k + 1 }); x += w; } });
    const filmH = y + lh * 0.6, viewTop = 34, VH = Math.min(filmH, wide ? 300 : 230);
    // 方格
    const rh = wide ? 70 : 40, gap = wide ? 8 : 6, mTop = viewTop + VH + (wide ? 40 : 30), cw = (W - 2 * padL - rh - 2 * gap) / 3, chh = wide ? 76 : 58;
    const cells = {};
    ROWS.forEach((r, ri) => COLS.forEach((c, ci) => { cells[r + "|" + c] = { x: padL + rh + ci * (cw + gap), y: mTop + 24 + ri * (chh + gap), w: cw, h: chh }; }));
    const H = mTop + 24 + 2 * chh + gap + 14;
    C.width = W * DPR; C.height = H * DPR; C.style.height = H + "px";
    const L = st && st.L || document.createElement("canvas"); L.width = C.width; L.height = C.height;
    // 每句单独画到离屏画布上取点；字多时点取得稀一些，总数控制在 MAX_DOTS 左右
    const oc = document.createElement("canvas"); oc.width = Math.ceil(W); oc.height = Math.ceil(filmH + fs); const ox = oc.getContext("2d", { willReadFrequently: true });
    ox.font = fs + "px " + FONT; ox.textBaseline = "middle"; ox.fillStyle = "#fff";
    const step = Math.max(wide ? 2 : 1.7, Math.sqrt(chars.length * fs * fs * 0.3 / MAX_DOTS));
    const P = [], box = {};
    for (let k = 1; k <= sents.length; k++) {
      const cs = chars.filter((c) => c.i === k); if (!cs.length) continue;
      const y0 = Math.max(0, Math.floor(cs[0].y - fs)), y1 = Math.min(oc.height, Math.ceil(cs[cs.length - 1].y + fs));
      ox.clearRect(0, y0, oc.width, y1 - y0); cs.forEach((c) => ox.fillText(c.ch, c.x, c.y));
      const img = ox.getImageData(0, y0, oc.width, y1 - y0).data;
      for (let yy = 0; yy < y1 - y0; yy += step) for (let xx = 0; xx < oc.width; xx += step) {
        if (img[(Math.floor(yy) * oc.width + Math.floor(xx)) * 4 + 3] < 120) continue;
        const ang = Math.random() * 6.283, rad = 80 + Math.random() * W * 0.45;
        P.push({ hx: xx, hy: y0 + yy, i: k, ox: Math.cos(ang) * rad, oy: Math.sin(ang) * rad * 0.5, d0: Math.random() * 0.4, ph: Math.random() * 6.283, tx: 0, ty: 0, dl: 0, cx: 0 });
      }
      ox.clearRect(0, y0, oc.width, y1 - y0);
      box[k] = { top: cs[0].y - fs / 2, endX: cs[cs.length - 1].x + fs, endY: cs[cs.length - 1].y };
    }
    return { C, ctx: C.getContext("2d"), L, lx: L.getContext("2d"), W, H, DPR, wide, fs, lh, padL, labelW, chars, filmH, viewTop, VH, rh, mTop, cells, P, box };
  }

  function begin(sents) {
    stop(true);
    if (!sents || !sents.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const card = $("ct-card"); clearTimeout(hideT); card.hidden = false; card.classList.remove("ct-out", "ct-end");
    $("ct-ks").classList.remove("show"); $("ct-cap").classList.remove("show"); $("ct-skip").textContent = "跳过动画";
    st = { sents, t0: now(), scanned: 0, bad: {}, badAt: {}, cam: 0, fin: 0, key: "", col: "" };
    Object.assign(st, layout(sents));
    raf = requestAnimationFrame(draw);
  }
  function update(r, labelsDone) {
    if (!st || st.fin || !r) return;
    st.scanned = Math.max(st.scanned, labelsDone || 0);
    for (let i = 1; i <= st.sents.length; i++) { const k = badKind(r, i); if (k && !st.bad[i]) { st.bad[i] = k; st.badAt[i] = now(); } }
  }
  function finish(r) {
    if (!st || st.fin || !r) return;
    const t = now(); st.scanned = st.sents.length;
    // 以最终（三次共识）的结果为准：中途标红、最后没保留的句子变回蓝色
    const bad = {}; for (let i = 1; i <= st.sents.length; i++) { const k = badKind(r, i); if (k) bad[i] = k; }
    Object.keys(st.bad).forEach((i) => { if (!bad[i]) delete st.badAt[i]; });
    Object.keys(bad).forEach((i) => { if (!st.bad[i]) st.badAt[i] = t; });
    st.bad = bad; st.nBad = Object.keys(bad).length;
    if (r.reasoning === "不评") { st.fin = t; st.joke = true; setTimeout(() => stop(), 1200); return; }
    st.key = (r.tone === "激动" ? "激动" : "平静") + "|" + (COLS.includes(r.reasoning) ? r.reasoning : "一般"); st.col = st.key.split("|")[1]; st.reasoning = r.reasoning;
    // 落点：格子名的点阵大字
    const tc = st.cells[st.key], vt = CELLS[st.key], vfs = Math.min(st.wide ? 34 : 24, (tc.w - (st.wide ? 20 : 8)) / vt.length * 1.08), vstep = st.wide ? 2 : 1.2;
    st.vfs = vfs;
    const vc = document.createElement("canvas"); vc.width = Math.ceil(tc.w); vc.height = Math.ceil(tc.h); const vx = vc.getContext("2d", { willReadFrequently: true });
    vx.font = "700 " + vfs + "px " + FONT; vx.textAlign = "center"; vx.textBaseline = "middle"; vx.fillStyle = "#fff"; vx.fillText(vt, tc.w / 2, tc.h / 2 + 2);
    const vd = vx.getImageData(0, 0, vc.width, vc.height).data, pts = [];
    for (let yy = 0; yy < vc.height; yy += vstep) for (let xx = 0; xx < vc.width; xx += vstep) if (vd[(Math.floor(yy) * vc.width + Math.floor(xx)) * 4 + 3] > 110) pts.push([xx, yy]);
    for (let k = pts.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [pts[k], pts[j]] = [pts[j], pts[k]]; }
    st.P.forEach((p, k) => {
      const q = pts[k % pts.length] || [tc.w / 2, tc.h / 2];
      p.tx = tc.x + q[0] + (Math.random() - 0.5) * 0.8; p.ty = tc.y + q[1] + (Math.random() - 0.5) * 0.8;
      p.dl = 0.9 + clamp((p.hy - st.cam) / st.VH, -0.2, 1.2) * 0.8 + Math.random() * 0.3; p.cx = (p.hx + p.tx) / 2 + (Math.random() - 0.5) * st.W * 0.35;
    });
    // 至少扫满 5.5 秒再落格：示例回放只要两秒，太快看不清；真实体检要半分钟以上，不受影响
    st.fin = Math.max(t, st.t0 + 5.5);
  }
  function stop(silent) {
    cancelAnimationFrame(raf); raf = 0; clearTimeout(hideT);
    const card = $("ct-card"); if (!card) return;
    if (silent || !st) { card.hidden = true; st = null; return; }
    card.classList.add("ct-out"); st = null; if (api.onStop) api.onStop();
    hideT = setTimeout(() => { card.hidden = true; card.classList.remove("ct-out"); }, 450);
  }

  function draw() {
    if (!st) return;
    const s = st, t = now() - s.t0, T = now(), { ctx, lx, W, H, DPR, viewTop, VH, filmH } = s;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    lx.setTransform(DPR, 0, 0, DPR, 0, 0); lx.clearRect(0, 0, W, H);
    // 扫描光带来回扫，镜头跟着光带（像 CT 的床在移动）
    const period = clamp(filmH / 55, 5, 14), fly = s.fin ? T - s.fin : -1;
    const beam = (t % period) / period * (filmH + 20) - 10;
    const camT = clamp(beam - VH * 0.5, 0, Math.max(0, filmH - VH)); s.cam += (camT - s.cam) * (fly >= 0 ? 0.02 : 0.08);
    const vy = (y) => viewTop + y - s.cam, filmA = fly < 0 ? 1 : 1 - 0.65 * clamp((fly - 1.2) / 0.8);
    // 片子底板和淡淡的原字
    ctx.save(); rr(ctx, 6, viewTop - 26, W - 12, VH + 36, 10); ctx.fillStyle = "rgba(23,114,246,.07)"; ctx.fill(); ctx.strokeStyle = "rgba(90,150,255,.25)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.rect(6, viewTop - 2, W - 12, VH + 10); ctx.clip();
    // 原文用清晰的字：光点聚拢后（约 1 秒）浮现。没扫到的淡蓝、扫过的亮蓝、有问题的红色带一点光晕，扫描线经过时发白
    const textA = clamp((t - 0.8) / 0.6) * (fly < 0 ? 1 : 1 - 0.55 * clamp((fly - 0.2) / 0.6)), pulse2 = 0.78 + 0.22 * Math.sin(T * 6);
    if (textA > 0) {
      ctx.font = s.fs + "px " + FONT; ctx.textBaseline = "middle";
      for (const c of s.chars) {
        const y = vy(c.y); if (y < viewTop - 20 || y > viewTop + VH + 20) continue;
        const lit = fly < 0 ? clamp(1 - Math.abs(c.y - beam) / 12) : 0, bad = s.bad[c.i];
        ctx.globalAlpha = textA * (bad && fly < 0 ? pulse2 : 1);
        if (lit > 0.3) { ctx.fillStyle = "#ffffff"; ctx.shadowColor = "rgba(150,200,255,.9)"; ctx.shadowBlur = 8; }
        else if (bad) { ctx.fillStyle = "#ff8a6b"; ctx.shadowColor = "rgba(255,90,60,.65)"; ctx.shadowBlur = 5; }
        else { ctx.fillStyle = c.i <= s.scanned ? "#a9cbff" : "rgba(120,160,230,.62)"; ctx.shadowBlur = 0; }
        ctx.fillText(c.ch, c.x, y);
      }
      ctx.shadowBlur = 0;
    }
    ctx.restore(); ctx.globalAlpha = 1;
    // 光点
    // 光点只在两段出现：开头聚拢成字（随后淡出，换成清晰的字），结尾从字的位置起飞、落进方格
    const asmA = 1 - clamp((t - 1.0) / 0.6), landA = fly >= 0 ? 1 - 0.7 * clamp((fly - 2.9) / 0.6) : 1;
    const dim = [], blue = [], red = [], flyB = [], flyR = [], land = [], dot = s.wide ? 1.6 : 1.3;
    for (const p of s.P) {
      const u = fly >= 0 ? clamp((fly - p.dl) / 1.3) : 0;
      let x, y = vy(p.hy);
      if (u > 0) {
        const y0 = clamp(y, viewTop - 6, viewTop + VH + 6), k = ease(u), b = 1 - k;
        x = b * b * p.hx + 2 * b * k * p.cx + k * k * p.tx; y = b * b * y0 + 2 * b * k * (Math.min(y0, p.ty) - 30) + k * k * p.ty;
        if (u >= 1) { land.push(p.tx + Math.sin(T * 2.1 + p.ph) * 0.6, p.ty + Math.cos(T * 1.8 + p.ph) * 0.6); continue; }
        (s.bad[p.i] ? flyR : flyB).push(x, y); continue;
      }
      if (asmA <= 0 || y < viewTop - 10 || y > viewTop + VH + 10) continue;
      const a = ease(clamp((t - p.d0) / 1.0));
      x = p.hx + p.ox * (1 - a); y = y + p.oy * (1 - a);
      (s.bad[p.i] ? red : p.i <= s.scanned ? blue : dim).push(x, y);
    }
    const rgb = s.col === "偏颇" ? "255,120,85" : s.col === "扎实" ? "90,220,150" : "255,190,80";
    const fill = (arr, style, alpha) => { if (!arr.length || alpha <= 0) return; lx.globalAlpha = alpha; lx.fillStyle = style; for (let k = 0; k < arr.length; k += 2) lx.fillRect(arr[k], arr[k + 1], dot, dot); };
    fill(dim, "rgb(70,130,235)", 0.5 * asmA); fill(blue, "rgb(110,175,255)", asmA); fill(red, "rgb(255,105,70)", asmA);
    fill(flyB, "rgb(130,185,255)", 1); fill(flyR, "rgb(255,120,85)", 1); fill(land, "rgb(" + rgb + ")", 0.92 * landA); lx.globalAlpha = 1;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "lighter"; ctx.filter = "blur(" + 3 * DPR + "px)"; ctx.globalAlpha = 0.6; ctx.drawImage(s.L, 0, 0); ctx.filter = "none"; ctx.globalAlpha = 1; ctx.drawImage(s.L, 0, 0); ctx.restore();
    // 扫描光带
    if (fly < 0) {
      const by = vy(beam);
      if (by > viewTop - 8 && by < viewTop + VH + 8) {
        const gr = ctx.createLinearGradient(0, by - 60, 0, by); gr.addColorStop(0, "rgba(23,114,246,0)"); gr.addColorStop(1, "rgba(60,150,255,.26)");
        ctx.fillStyle = gr; ctx.fillRect(8, Math.max(viewTop - 8, by - 60), W - 16, by - Math.max(viewTop - 8, by - 60));
        ctx.save(); ctx.shadowColor = "rgba(120,190,255,1)"; ctx.shadowBlur = 14; ctx.fillStyle = "rgba(190,225,255,.95)"; ctx.fillRect(8, by - 1, W - 16, 2); ctx.restore();
      }
    }
    // 标题栏和提醒标签
    ctx.font = "12px " + FONT; ctx.textBaseline = "middle"; ctx.fillStyle = "rgba(140,175,235,.9)";
    const nb = Object.keys(s.bad).length;
    const done = Math.min(s.scanned, s.sents.length) + " / " + s.sents.length + " 句";
    ctx.fillText(fly >= 0 ? "体检完成 · " + (s.nBad || 0) + " 处论证问题" : t < 1.1 ? "正在读取原文…" : s.wide ? "逐句扫描中 · 已归类 " + done + (nb ? " · 发现 " + nb + " 处问题" : "") : "扫描中 " + done + (nb ? " · " + nb + " 处问题" : ""), 18, viewTop - 14);
    ctx.save(); ctx.beginPath(); ctx.rect(6, viewTop - 2, W - 12, VH + 10); ctx.clip();
    const lf = s.wide ? 12 : 10.5, lhh = s.wide ? 22 : 18; ctx.font = "600 " + lf + "px " + FONT; let lastY = -99;
    Object.keys(s.bad).map(Number).sort((a, b) => a - b).forEach((i) => {
      const b = s.box[i]; if (!b) return;
      let y = vy(b.endY); if (y - lastY < lhh + 2) y = lastY + lhh + 2; lastY = y;
      if (y < viewTop - 12 || y > viewTop + VH + 12) return;
      const age = T - (s.badAt[i] || T), a = clamp(age / 0.3) * Math.max(filmA, 0.7), text = s.bad[i], r0 = lhh / 2, w = ctx.measureText(text).width + lhh + 10;
      const x = s.wide ? W - s.labelW - 4 : W - w - 10;
      ctx.globalAlpha = a; rr(ctx, x, y - r0, w, lhh, r0); ctx.fillStyle = s.wide ? "rgba(255,90,60,.18)" : "rgba(40,14,12,.92)"; ctx.fill(); ctx.strokeStyle = "rgba(255,120,90,.85)"; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(x + r0, y, r0 - 5, 0, 6.29); ctx.fillStyle = "#ff6a46"; ctx.fill(); ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText("!", x + r0, y + 0.5);
      ctx.textAlign = "left"; ctx.fillStyle = "#ffb3a0"; ctx.fillText(text, x + lhh + 2, y);
      if (age < 0.6) { ctx.globalAlpha = (1 - age / 0.6) * 0.8; ctx.beginPath(); ctx.arc(x + r0, y, r0 - 5 + age * 40, 0, 6.29); ctx.strokeStyle = "#ff6a46"; ctx.lineWidth = 2; ctx.stroke(); }
      ctx.globalAlpha = 1;
    });
    ctx.restore();
    // 方格：体检中一直显示，结果到了才点亮
    ctx.font = "12px " + FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "rgba(140,175,235,.85)";
    COLS.forEach((c) => { const cc = s.cells["平静|" + c]; ctx.fillText("论证" + c, cc.x + cc.w / 2, s.mTop + 10); });
    ROWS.forEach((r) => { const cc = s.cells[r + "|扎实"]; ctx.fillText(r === "平静" ? (s.wide ? "平静/中性" : "平静") : "激动", s.padL + s.rh / 2 - 4, cc.y + cc.h / 2); });
    const landed = fly >= 0 ? clamp((fly - 2.4) / 0.6) : 0;
    Object.entries(s.cells).forEach(([k, c]) => {
      const on = k === s.key, breathe = fly < 0 ? 0.04 + 0.03 * Math.sin(T * 2 + c.x / 90) : 0.05;
      rr(ctx, c.x, c.y, c.w, c.h, 7);
      ctx.fillStyle = on ? "rgba(" + rgb + "," + (0.04 + 0.1 * landed) + ")" : "rgba(90,150,255," + breathe + ")"; ctx.fill();
      ctx.lineWidth = on ? 1 + landed : 1; ctx.strokeStyle = on ? "rgba(" + rgb + "," + (0.3 + 0.6 * landed) + ")" : "rgba(90,150,255,.22)"; ctx.stroke();
      ctx.font = (s.wide ? 14 : 11) + "px " + FONT; ctx.fillStyle = on ? "rgba(255,220,205," + 0.7 * (1 - landed) + ")" : "rgba(150,180,235,.55)";
      ctx.fillText(CELLS[k], c.x + c.w / 2, c.y + c.h / 2);
    });
    const vA = fly >= 0 && s.key ? clamp((fly - 2.6) / 0.5) : 0;
    if (vA > 0) {
      const c = s.cells[s.key]; ctx.save(); ctx.globalAlpha = vA; ctx.font = "700 " + s.vfs + "px " + FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(" + rgb + ",.95)"; ctx.shadowBlur = 16; ctx.fillStyle = "rgb(" + rgb + ")"; ctx.fillText(CELLS[s.key], c.x + c.w / 2, c.y + c.h / 2 + 2);
      ctx.shadowBlur = 0; ctx.globalAlpha = vA * 0.55; ctx.fillStyle = "#fff"; ctx.fillText(CELLS[s.key], c.x + c.w / 2, c.y + c.h / 2 + 2); ctx.restore();
    }
    ctx.textAlign = "left";
    if (fly >= 3.2 && !s.shown) reveal();
    raf = requestAnimationFrame(draw);
  }

  function reveal() {
    const s = st; s.shown = true;
    const c = s.cells[s.key], ks = $("ct-ks"), size = s.wide ? 96 : 64;
    ks.src = "/img/ks-" + (s.reasoning === "偏颇" ? "warn" : s.reasoning === "扎实" ? "good" : "meh") + ".webp";
    ks.style.width = ks.style.height = size + "px"; ks.style.left = Math.min(s.W - size, c.x + c.w - size * 0.5) + "px"; ks.style.top = (c.y - size * 0.72) + "px";
    requestAnimationFrame(() => ks.classList.add("show"));
    const cap = $("ct-cap"); cap.textContent = "";
    const em = document.createElement("em"); em.textContent = CELLS[s.key]; em.style.color = s.col === "偏颇" ? "#ff8a6b" : s.col === "扎实" ? "#5adc96" : "#ffbe50";
    cap.append("整篇落在「", em, "」：" + SAY[s.key]); cap.classList.add("show");
    $("ct-card").classList.add("ct-end"); $("ct-skip").textContent = "收起";
    // 结论出来 7 秒后自动收起，别一直占着报告顶部；收起后报告上方有“重播动画”
    setTimeout(() => { if (st === s) stop(); }, 7000);
  }
  // 往下滚、卡片已经离开屏幕时也收起
  window.addEventListener("scroll", () => { if (st && st.shown) { const r = $("ct-card").getBoundingClientRect(); if (r.bottom < 60) stop(); } }, { passive: true });
  // 重播：用已经出来的结果，从头再放一遍
  function replay(sents, r) { begin(sents); if (!st) return; update(r, sents.length); finish(r); }

  document.addEventListener("click", (e) => { if (e.target.closest("#ct-skip")) stop(); });
  const api = { begin, update, finish, stop, replay, active: () => !!st, onStop: null };
  return api;
})();
