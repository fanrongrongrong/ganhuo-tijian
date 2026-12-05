// 配置模板。用法：复制成 web/deploy-config.mjs，再用环境变量填密钥（或直接写在复制出来的文件里，那个文件不要提交）。
//   cp web/deploy-config.example.mjs web/deploy-config.mjs
//   DEEPSEEK_API_KEY=你的密钥 npm start
// 线上（知乎 AI Works）不能设环境变量，所以部署时把密钥写进 deploy-config.mjs 再打包；部署包是私有的，不公开。
const defaults = {
  DEEPSEEK_API_KEY: "",          // DeepSeek 密钥（必填）
  DEEPSEEK_MODEL: "deepseek-flash",
  STATELESS: "1",                // 1：只用内存缓存，不写文件（AI Works 不能写本地文件）
  PROMPT_V: "9",                 // 判断规则版本
  VOTES: "3",                    // 每篇独立判几次，取中间档
  TRUST_PROXY: "1",              // 在反向代理后面时读 X-Forwarded-For
  DEMO: "off",                   // off：模型不可用就明说；on / auto：用演示数据看界面
  FETCH_CMD: "",                 // 线上不按链接抓取，保持为空
  EVIDENCE_CMD: "",
  ZHIHU_CLI: "",                 // 知乎开放平台官方命令行工具路径（自动核对说法用，线上关闭）
  ZHIHU_ACCESS_SECRET: "",
  LIMIT_CHECK: "15",             // 每个 IP 每天体检篇数
  LIMIT_VERIFY: "0",
  LIMIT_RETONE: "4",
  LIMIT_FETCH: "0",
  GLOBAL_LIMIT: "1350",          // 全站每天最多调用模型的次数
  CHECK_DEADLINE_MS: "240000",   // 平台单次请求上限 300 秒：到 240 秒还没判满就先用已判完的结果（极少发生）
  GLOBAL_FETCH_LIMIT: "0",
  APLINK_API_KEY: "",            // 书签卡片“只看理由”逐句分类用的 Claude（aplink 中转，OpenAI 兼容接口）；留空则这个按钮提示暂时用不了
  APLINK_BASE: "https://aplink.top",
  ROLE_MODELS: "claude-opus-5-5,claude-opus-5,claude-sonnet-5", // 按顺序试，前一个不可用就换下一个
  LIMIT_ROLES: "30",             // 每个 IP 每天“只看理由”分类次数（同一篇只分一次，命中缓存不算）
  SHARE_SECRET: "",              // 分享链接和换语气签名用的随机串，留空则每次启动随机生成
};
// 同名环境变量优先
export default Object.fromEntries(Object.keys(defaults).map((k) => [k, process.env[k] ?? defaults[k]]));
