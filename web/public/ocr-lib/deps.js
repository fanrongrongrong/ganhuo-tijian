// 截图识别的两个大依赖：OpenCV（约 10 MB）和 onnxruntime-web（约 12 MB）。
// 2026-12-04：手机上 jsdelivr 连不上，识别报“Failed to fetch dynamically imported module”，所以先从 npmmirror（国内 CDN）下，不行再用 jsdelivr。
const CV = ["https://registry.npmmirror.com/@techstark/opencv-js/4.10.0-release.1/files/dist/opencv.js", "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js"];
const ORT = ["https://registry.npmmirror.com/onnxruntime-web/1.24.3/files/dist/", "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/"];

const script = (src) => new Promise((ok, no) => {
  const s = document.createElement("script");
  s.src = src;
  s.onload = ok;
  s.onerror = () => { s.remove(); no(new Error("识别库下载失败")); };
  document.head.appendChild(s);
});
async function first(list, get) {
  let err;
  for (const x of list) { try { return await get(x); } catch (e) { err = e; } }
  throw err;
}
// OpenCV 的模块对象自带 then 方法，直接从 async 函数 return 会被当成 Promise 反复展开、卡死页面，所以包一层 { cv }
async function loadCv() {
  if (!globalThis.cv) await first(CV, script);
  let cv = globalThis.cv;
  if (cv instanceof Promise) cv = await cv;
  if (!cv.Mat) await new Promise((ok) => { cv.onRuntimeInitialized = ok; });
  return { cv };
}
const loadOrt = () => first(ORT, async (base) => {
  const ort = await import(base + "ort.wasm.min.mjs");
  ort.env.wasm.wasmPaths = base;
  return ort;
});

// 两个都下好才去加载 paddleocr.js（它在加载时就要拿到这两个），这样下载失败时可以重试，不会卡在浏览器的模块缓存里
export async function loadDeps() {
  if (globalThis.__ganhuoCv && globalThis.__ganhuoOrt) return;
  const [{ cv }, ort] = await Promise.all([loadCv(), loadOrt()]);
  globalThis.__ganhuoCv = cv;
  globalThis.__ganhuoOrt = ort;
}
