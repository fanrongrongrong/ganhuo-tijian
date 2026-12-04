// 配置只从环境变量和 .env 读取。密钥只存在于这个进程里，不会出现在任何响应或日志中。
// 优先级：进程环境变量 > web/.env（部署时用）> checkup/.env（本机开发时共用）
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import DEPLOY from "../deploy-config.mjs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHECKUP = join(ROOT, "..", "checkup");

// AI Works 部署版：配置来自打包在一起的 deploy-config.mjs；端口和监听地址按平台约定读 PORT / HOST
const env = { ...DEPLOY };
const num = (k, d) => (Number.isFinite(Number(env[k])) && env[k] !== "" && env[k] != null ? Number(env[k]) : d);

export const cfg = {
  PORT: Number(process.env.PORT) || 9000,
  HOST: process.env.HOST || "0.0.0.0",
  KEY: env.DEEPSEEK_API_KEY || "",
  MODEL: env.DEEPSEEK_MODEL || "deepseek-flash",
  FETCH_CMD: env.FETCH_CMD || "",
  EVIDENCE_CMD: env.EVIDENCE_CMD || "",
  // 知乎开放平台官方命令行工具的完整路径。填了就直接用它搜证据（云服务器上用这个），不填则用 EVIDENCE_CMD 指向的脚本
  ZHIHU_CLI: env.ZHIHU_CLI || "",
  ZHIHU_SECRET: env.ZHIHU_ACCESS_SECRET || "",
  // auto：模型不可用（没密钥、余额不足）时自动改用演示数据；on：一直用演示数据；off：不用演示数据，直接报错
  // 默认 off：模型不可用就明说，绝不拿演示数据充当真实结果。on / auto 只用于本机没有余额时看界面
  DEMO: ["on", "auto"].includes(env.DEMO) ? env.DEMO : "off",
  // 经过内网穿透或反向代理时设为 1，才会读 X-Forwarded-For 里的访客 IP
  TRUST_PROXY: env.TRUST_PROXY === "1",
  // 每个 IP 每天的次数
  LIMITS: { check: num("LIMIT_CHECK", 20), verify: num("LIMIT_VERIFY", 30), retone: num("LIMIT_RETONE", 6), fetch: num("LIMIT_FETCH", 10), roles: num("LIMIT_ROLES", 30) },
  // 全站每天最多调用多少次模型，防止被刷
  GLOBAL_LIMIT: num("GLOBAL_LIMIT", 300),
  // 全站每天最多抓多少篇知乎内容（同一链接只抓一次，命中缓存不算）
  GLOBAL_FETCH_LIMIT: num("GLOBAL_FETCH_LIMIT", 200),
  MAX_CONCURRENT: num("MAX_CONCURRENT", 9),
  // 同一篇让模型独立判几次再取共识。实测 3 次能把“论证质量两次一致”从 84% 提到 97%；设为 1 就是只判一次
  VOTES: Math.max(1, Math.min(5, num("VOTES", 3))),
  DATA_DIR: env.DATA_DIR || join(ROOT, "data"),
  // 无状态部署（比如 AiWorks）：服务端不写任何文件。缓存和限次只放内存，重启就清空；读者自己的缓存、历史、反馈都在浏览器里
  STATELESS: env.STATELESS === "1",
  // 用哪一版提示词。默认第 9 版（2026-11-21：第 8 版 + 整篇结构检查；三次共识在参照上论证一致 78%，见 checkup/eval/v9/）；填 0 表示用 lib.mjs 自己的默认版本
  PROMPT_V: num("PROMPT_V", 9),
  // 模型接口地址。默认是 DeepSeek；测试降级时可以指到本机的假接口（tools/fake-llm.mjs）
  LLM_BASE: (env.LLM_BASE || "https://api.deepseek.com").replace(/\/+$/, ""),
  // 判三次时，已有两次判完后，最多再等剩下那次多少毫秒
  STRAGGLER_MS: num("STRAGGLER_MS", 20000),
  // 判三次的硬截止：到点后只要已经有判完的就先出结果，不再等慢的那次（云函数超时 60 秒，部署版设 50000；0 表示不限）
  CHECK_DEADLINE_MS: num("CHECK_DEADLINE_MS", 0),
  // 单次模型调用的超时
  LLM_TIMEOUT_MS: num("LLM_TIMEOUT_MS", 150000),
  // “只看理由”的逐句分类走中转站的 Claude（OpenAI 兼容接口，2026-12-04 起用 api-top，12-05 换成它的国内直连域名 topapi.io：服务器在国内，连 api-top.com 会失败）。按顺序试，前一个不可用就换下一个
  ROLES_KEY: env.ROLES_API_KEY || "",
  ROLES_BASE: (env.ROLES_API_BASE || "https://topapi.io").replace(/\/+$/, ""),
  ROLE_MODELS: String(env.ROLE_MODELS || "claude-opus-5,claude-opus-5-5,claude-sonnet-5").split(",").map((x) => x.trim()).filter(Boolean),
  ROLES_TIMEOUT_MS: num("ROLES_TIMEOUT_MS", 60000),
  // 给分享链接签名用的密钥。不填则每次启动随机生成（重启后旧的分享链接会显示“无法确认”）
  SHARE_SECRET: env.SHARE_SECRET || ""
};
