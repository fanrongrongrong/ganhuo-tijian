// 新手指引里的演示动画（电脑版 / 手机版）。画面只由时间 t 决定：指引里循环播放某一章，导出视频时逐帧截图。
// GuideDemo.mount(容器, "pc" | "m", { chapter: 0|1|2 或 null 表示整段, captions: true/false }) → { seek(t), play(), stop(), duration }
window.GuideDemo = (() => {
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ez = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const lerp = (a, b, k) => a + (b - a) * k;
  // 关键帧插值：[[时间, x, y], …]
  const along = (t, kf) => { if (t <= kf[0][0]) return kf[0].slice(1); for (let k = 1; k < kf.length; k++) if (t <= kf[k][0]) { const a = kf[k - 1], b = kf[k], e = ez(seg(t, a[0], b[0])); return [lerp(a[1], b[1], e), lerp(a[2], b[2], e)]; } return kf[kf.length - 1].slice(1); };
  function add(parent, cls, text, css) { const e = document.createElement("div"); if (cls) e.className = cls; if (text != null) e.textContent = text; if (css) Object.assign(e.style, css); parent.append(e); return e; }
  const show = (e, a) => { e.style.opacity = a; e.style.visibility = a > 0.01 ? "visible" : "hidden"; };

  // 模拟回答正文：灰色文字条，宽度不一
  function lines(parent, n, top, gap, left, width, seed) { const out = []; for (let k = 0; k < n; k++) { const w = width * (0.55 + 0.45 * Math.abs(Math.sin(seed + k * 1.7))); out.push(add(parent, "gd-line", null, { top: top + k * gap + "px", left: left + "px", width: (k % 4 === 3 ? w * 0.6 : w) + "px" })); } return out; }

  // CT 扫描小样：几行点阵文字、扫描光带、两行变红，最后方格里“看似理性”一格亮起，刘看山出现
  function buildCT(parent, W, H, small) {
    const box = add(parent, "gd-ct", null, { width: W + "px", height: H + "px" });
    const n = small ? 6 : 6, lh = small ? 16 : 18, top = small ? 30 : 34, left = 16, lw = W - 32;
    add(box, "gd-ct-hud", "逐句扫描中…");
    const ls = []; for (let k = 0; k < n; k++) ls.push(add(box, "gd-ct-line", null, { top: top + k * lh + "px", left: left + "px", width: lw * (0.6 + 0.4 * Math.abs(Math.sin(k * 2.3 + 1))) + "px" }));
    const beam = add(box, "gd-ct-beam", null, { left: "8px", width: W - 16 + "px" });
    const mt = top + n * lh + (small ? 14 : 18), cw = (W - 32 - 8) / 3, chh = small ? 34 : 40, cells = [];
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) cells.push(add(box, "gd-ct-cell" + (r === 0 && c === 2 ? " hot" : ""), r === 0 && c === 2 ? "看似理性" : "", { left: 16 + c * (cw + 4) + "px", top: mt + r * (chh + 4) + "px", width: cw + "px", height: chh + "px" }));
    const ks = document.createElement("img"); ks.className = "gd-ct-ks"; ks.src = "/img/ks-warn.webp"; ks.alt = ""; Object.assign(ks.style, { left: 16 + 2 * (cw + 4) + cw - (small ? 30 : 38) + "px", top: mt - (small ? 34 : 42) + "px", width: (small ? 40 : 50) + "px" }); box.append(ks);
    const bad = [1, 3];
    return (t) => { // t：从扫描开始算的秒数
      const sweep = seg(t, 0, 2.6), by = top - 6 + sweep * (n * lh + 6);
      beam.style.top = by + "px"; show(beam, t > 0 && t < 2.7 ? 1 : 0);
      ls.forEach((l, k) => { const hit = by > top + k * lh + 6; l.classList.toggle("bad", hit && bad.includes(k)); l.classList.toggle("lit", hit); });
      box.firstChild.textContent = t < 2.7 ? "逐句扫描中…" : "体检完成 · 2 处论证问题";
      const land = seg(t, 2.9, 3.6); cells.forEach((c, k) => c.classList.toggle("on", k === 2 && land > 0.5)); cells[2].style.transform = "scale(" + (1 + 0.08 * Math.sin(land * Math.PI)) + ")";
      ks.style.opacity = seg(t, 3.7, 4.0); ks.style.transform = "translateY(" + (1 - seg(t, 3.7, 4.0)) * 10 + "px)";
    };
  }

  function cursorEl(stage) { const c = add(stage, "gd-cursor"); c.innerHTML = '<svg viewBox="0 0 20 24" width="20" height="24"><path d="M2 2 L2 19 L6.5 15 L9.5 22 L12.5 20.7 L9.6 14 L16 14 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>'; return c; }

  // ---------- 电脑版：收藏栏 → 拖书签 → 在知乎点书签 ----------
  const PC_CH = [[0, 4.5], [4.5, 10.5], [10.5, 21]];
  const PC_CAP = ["第 1 步：同时按 ⌘ command + ⇧ shift + B（Windows 按 Ctrl Shift B），让浏览器的收藏栏出现", "第 2 步：按住「体检这篇」，拖到收藏栏上松手", "第 3 步：在知乎打开任意回答，点收藏栏里的「体检这篇」"];
  function buildPC(stage) {
    stage.style.width = "640px"; stage.style.height = "400px";
    const win = add(stage, "gd-win");
    const bar = add(win, "gd-titlebar"); ["#ff5f57", "#febc2e", "#28c840"].forEach((c, k) => add(bar, "gd-dot", null, { background: c, left: 12 + k * 16 + "px" }));
    const tab = add(bar, "gd-tab", "干货体检");
    const addr = add(win, "gd-addr"); const url = add(addr, "gd-url", "4divi5ottp05.aiworks.site");
    const bmbar = add(win, "gd-bmbar"); ["常用网站", "学习资料"].forEach((t, k) => add(bmbar, "gd-bmi", t, { left: 10 + k * 84 + "px" }));
    const bmPill = add(bmbar, "gd-bmi gd-bmpill", "⚡ 体检这篇", { left: "178px" });
    const page = add(win, "gd-page");
    // 我们的网站
    const site = add(page, "gd-site");
    add(site, "gd-site-head", "干货体检");
    add(site, "gd-site-h1", "这篇回答是真有道理，还是只是写得冷静？");
    const field = add(site, "gd-field"); lines(field, 3, 14, 14, 12, 240, 3);
    const sitePill = add(site, "gd-sitepill", "⚡ 体检这篇");
    add(site, "gd-site-tip", "在知乎页面上一键体检");
    // 知乎回答页（示意）
    const zh = add(page, "gd-zh");
    add(zh, "gd-zh-head");
    add(zh, "gd-zh-q", "睡前刷手机真的会影响睡眠吗？");
    const au = add(zh, "gd-zh-au"); add(au, "gd-zh-av"); add(au, "gd-zh-name", "某答主 · 1.2 万赞同");
    lines(zh, 9, 108, 20, 40, 420, 7);
    // 体检结果
    const res = add(page, "gd-res");
    const ct = buildCT(res, 380, 236, false); res.firstChild.style.left = "130px"; res.firstChild.style.top = "8px";
    const keys = add(stage, "gd-keys"); const kk = ["⌘", "⇧", "B"].map((k) => add(keys, "gd-key", k));
    const ghost = add(stage, "gd-ghost", "⚡ 体检这篇");
    const cur = cursorEl(stage), ripple = add(stage, "gd-ripple");
    const cap = add(stage, "gd-cap");
    const pillXY = [356, 254], slotXY = [212, 71], bmXY = [212, 71];
    return (t, caps) => {
      const ch = t < 4.5 ? 0 : t < 10.5 ? 1 : 2;
      // 收藏栏出现
      const bmH = 26 * ez(seg(t, 1.6, 2.2)); bmbar.style.height = bmH + "px"; page.style.top = 58 + bmH + "px";
      show(keys, seg(t, 0.4, 0.8) * (1 - seg(t, 3.2, 3.6)));
      kk.forEach((k, i) => { k.classList.toggle("down", t > 1.1 + i * 0.12 && t < 1.7); });
      // 页面切换
      const toZh = seg(t, 10.6, 11.2), toRes = seg(t, 13.3, 13.7);
      show(site, 1 - toZh); show(zh, toZh * (1 - toRes)); show(res, toRes);
      url.textContent = toRes > 0.5 ? "4divi5ottp05.aiworks.site/#体检中" : toZh > 0.5 ? "zhihu.com/question/…/answer/…" : "4divi5ottp05.aiworks.site";
      tab.textContent = toRes > 0.5 ? "体检中 · 干货体检" : toZh > 0.5 ? "睡前刷手机真的会影响…" : "干货体检";
      // 书签
      const dropped = t > 8.05;
      show(bmPill, dropped ? 1 : 0); bmPill.style.transform = "scale(" + (dropped ? 1 + 0.25 * (1 - seg(t, 8.05, 8.4)) : 1) + ")";
      sitePill.style.opacity = t > 6.2 && t < 8.05 ? 0.35 : 1;
      // 光标
      const kf = [[0, 700, 430], [4.6, 560, 340], [6.0, pillXY[0] + 10, pillXY[1] + 8], [6.3, pillXY[0] + 10, pillXY[1] + 8], [8.0, slotXY[0] + 6, slotXY[1] + 6], [10.6, slotXY[0] + 6, slotXY[1] + 6], [11.5, 470, 230], [12.8, bmXY[0] + 6, bmXY[1] + 6], [13.2, bmXY[0] + 6, bmXY[1] + 6], [14.2, 600, 380]];
      const [cx, cy] = along(t, kf); cur.style.transform = "translate(" + cx + "px," + cy + "px)"; show(cur, t > 4.5 && t < 14.4 ? 1 : 0);
      const dragging = t > 6.3 && t < 8.05; show(ghost, dragging ? 0.92 : 0); ghost.style.transform = "translate(" + (cx - 40) + "px," + (cy - 14) + "px) rotate(-3deg)";
      const click = seg(t, 12.9, 13.3); show(ripple, click > 0 && click < 1 ? 1 - click : 0); ripple.style.transform = "translate(" + (bmXY[0] - 8) + "px," + (bmXY[1] - 8) + "px) scale(" + (0.4 + click * 1.4) + ")";
      ct(t - 13.9);
      cap.textContent = PC_CAP[ch]; show(cap, caps ? 1 : 0);
      return ch;
    };
  }

  // ---------- 手机版：截屏（长截图）→ 上传截图 → 识别并体检 ----------
  const M_CH = [[0, 7], [7, 12], [12, 21]];
  const M_CAP = ["第 1 步：在知乎 App 截屏。安卓点「长截图」一张截完，苹果多截几张", "第 2 步：打开干货体检，点「上传截图识别」，选刚才的截图", "第 3 步：文字自动填好，点「开始体检」，半分钟到一分半出结果"];
  function buildM(stage) {
    stage.style.width = "300px"; stage.style.height = "620px";
    const phone = add(stage, "gd-phone"), scr = add(phone, "gd-screen");
    add(scr, "gd-status", "9:41");
    // 知乎回答页（示意）
    const zh = add(scr, "gd-mzh"); const zin = add(zh, "gd-mzh-in");
    add(zin, "gd-zh-q m", "睡前刷手机真的会影响睡眠吗？");
    const au = add(zin, "gd-zh-au m"); add(au, "gd-zh-av"); add(au, "gd-zh-name", "某答主");
    lines(zin, 30, 96, 19, 16, 236, 5);
    const flash = add(scr, "gd-flash");
    const thumb = add(scr, "gd-thumb"); const tin = add(thumb, "gd-thumb-in"); lines(tin, 30, 40, 9, 8, 60, 5);
    const longBtn = add(scr, "gd-longbtn", "长截图");
    const toast = add(scr, "gd-toast", "已保存到相册");
    // 我们的网站（手机）
    const site = add(scr, "gd-msite");
    add(site, "gd-site-head m", "干货体检");
    const upBtn = add(site, "gd-upbtn", "📷 上传截图识别");
    add(site, "gd-mtip", "知乎 App 复制不了全文？截屏上传就行");
    const ta = add(site, "gd-mta"); const taLines = lines(ta, 7, 12, 15, 10, 200, 2);
    const stat = add(site, "gd-mstat");
    const runBtn = add(site, "gd-runbtn", "开始体检");
    const res = add(site, "gd-mres"); const ct = buildCT(res, 252, 250, true);
    // 选照片
    const sheet = add(scr, "gd-sheet"); add(sheet, "gd-sheet-h", "选择照片");
    const picks = []; for (let k = 0; k < 6; k++) { const p = add(sheet, "gd-pick", null, { left: 14 + (k % 3) * 84 + "px", top: 44 + Math.floor(k / 3) * 112 + "px" }); lines(p, 6, 10, 14, 8, 56, k); picks.push(add(p, "gd-check", "✓")); }
    const addBtn = add(sheet, "gd-addbtn", "添加");
    const finger = add(stage, "gd-finger"), ripple = add(stage, "gd-ripple m");
    const cap = add(stage, "gd-cap m");
    const P = { long: [218, 471], up: [150, 112], pick1: [61, 404], pick2: [145, 404], add: [248, 333], run: [150, 352] };
    return (t, caps) => {
      const ch = t < 7 ? 0 : t < 12 ? 1 : 2;
      // 第 1 步：截屏、长截图、往下滚
      show(flash, t > 0.8 && t < 1.2 ? 1 - seg(t, 0.8, 1.2) : 0);
      const shrink = ez(seg(t, 1.0, 1.6)), grow = ez(seg(t, 3.1, 5.4));
      const tw = lerp(280, 74, shrink), th = lerp(600, 150, shrink) + grow * 120;
      thumb.style.width = tw + "px"; thumb.style.height = th + "px"; thumb.style.left = lerp(0, 14, shrink) + "px"; thumb.style.top = lerp(0, 600 - 14 - th, shrink) + "px";
      show(thumb, t > 0.9 && t < 6.4 ? 1 : 0); tin.style.transform = "translateY(" + (-grow * 60) + "px)";
      show(longBtn, t > 1.6 && t < 3.0 ? 1 : 0); longBtn.classList.toggle("down", t > 2.85 && t < 3.0);
      zh.firstChild.style.transform = "translateY(" + (-grow * 260) + "px)";
      show(toast, t > 5.5 && t < 6.6 ? 1 : 0);
      // 切到我们的网站
      const toSite = ez(seg(t, 7.0, 7.5)); site.style.transform = "translateX(" + (1 - toSite) * 280 + "px)"; show(site, t > 6.95 ? 1 : 0);
      // 第 2 步：选照片
      const sh = ez(seg(t, 8.5, 9.0)) * (1 - ez(seg(t, 10.7, 11.1))); sheet.style.transform = "translateY(" + (1 - sh) * 100 + "%)"; show(sheet, sh > 0.01 ? 1 : 0);
      picks[0].style.opacity = t > 9.35 ? 1 : 0; picks[1].style.opacity = t > 9.85 ? 1 : 0;
      // 第 3 步：识别、体检
      taLines.forEach((l, k) => { l.style.opacity = t > 12.4 + k * 0.17 ? 1 : 0; });
      const recog = t > 12 && t < 13.6; stat.textContent = recog ? "正在识别第 " + (t < 12.8 ? 1 : 2) + " / 2 张截图…" : t >= 13.6 ? "识别了 2 张截图，约 640 字，已填好" : ""; show(stat, t > 12 ? 1 : 0);
      const toRes = seg(t, 14.5, 14.9); show(res, toRes); [upBtn, ta, stat, runBtn].forEach((e) => { e.style.opacity = 1 - toRes; });
      ct(t - 15.0);
      // 手指
      const kf = [[0, 330, 700], [1.9, 330, 600], [2.7, P.long[0], P.long[1]], [3.1, P.long[0], P.long[1]], [3.8, 330, 640], [7.6, 330, 300], [8.0, P.up[0], P.up[1]], [8.5, P.up[0], P.up[1]], [9.3, P.pick1[0], P.pick1[1]], [9.8, P.pick2[0], P.pick2[1]], [10.4, P.add[0], P.add[1]], [10.7, P.add[0], P.add[1]], [13.6, 300, 500], [14.0, P.run[0], P.run[1]], [14.4, P.run[0], P.run[1]], [15.0, 330, 680]];
      const [fx, fy] = along(t, kf); finger.style.transform = "translate(" + (fx - 18) + "px," + (fy - 18) + "px)";
      const taps = [2.85, 8.2, 9.3, 9.8, 10.4, 14.1]; let tp = -1; taps.forEach((x) => { if (t >= x && t < x + 0.35) tp = (t - x) / 0.35; });
      show(ripple, tp >= 0 ? 1 - tp : 0); ripple.style.transform = "translate(" + (fx - 20) + "px," + (fy - 20) + "px) scale(" + (0.5 + Math.max(tp, 0) * 1.2) + ")";
      finger.classList.toggle("down", tp >= 0 && tp < 0.5); show(finger, (t > 1.7 && t < 4) || (t > 7.4 && t < 11) || (t > 13.4 && t < 15) ? 1 : 0);
      cap.textContent = M_CAP[ch]; show(cap, caps ? 1 : 0);
      return ch;
    };
  }

  function mount(container, dev, opt = {}) {
    container.textContent = "";
    const wrap = add(container, "gd-wrap " + (dev === "m" ? "gd-m" : "gd-pc")), stage = add(wrap, "gd-stage");
    const render = dev === "m" ? buildM(stage) : buildPC(stage), chs = dev === "m" ? M_CH : PC_CH, total = chs[chs.length - 1][1];
    const range = opt.chapter == null ? [0, total] : chs[opt.chapter];
    const fit = () => { const w = wrap.clientWidth, sw = parseFloat(stage.style.width), sh = parseFloat(stage.style.height), k = Math.min(w / sw, (opt.maxH || 9999) / sh); stage.style.transform = "scale(" + k + ")"; stage.style.left = Math.max(0, (w - sw * k) / 2) + "px"; wrap.style.height = sh * k + "px"; };
    fit(); const ro = new ResizeObserver(fit); ro.observe(wrap);
    let raf = 0, t0 = 0;
    const seek = (t) => render(t, !!opt.captions);
    const loop = () => { const span = range[1] - range[0] + 1.2, t = range[0] + ((performance.now() / 1000 - t0) % span); seek(Math.min(t, range[1])); raf = requestAnimationFrame(loop); };
    seek(range[0]);
    return { seek, duration: total, play() { cancelAnimationFrame(raf); t0 = performance.now() / 1000; loop(); }, stop() { cancelAnimationFrame(raf); ro.disconnect(); } };
  }
  return { mount, chapters: { pc: PC_CH, m: M_CH }, captions: { pc: PC_CAP, m: M_CAP } };
})();
