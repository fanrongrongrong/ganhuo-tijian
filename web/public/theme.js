// 在页面画出来之前就定好深浅色，避免闪一下。默认跟随系统；点过右上角按钮后记住选择。
(function () {
  try { var t = localStorage.getItem("theme"); if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); } catch (e) {}
})();
