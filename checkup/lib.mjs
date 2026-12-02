// 干货体检：分句、提示词、结果清洗。网页本地模式、对比脚本共用这一份。
export const TYPES = ["事实", "经历", "方法", "观点", "情绪", "其他"];

// 提醒的种类、定义和“不算谬误”的边界，统一放在 fallacy_rules.json（第 5 版起 18 种，每种的 covers 写明它覆盖测试集里哪些细分谬误）。
// 定义摘自并改写自 kael-odin/logic-fallacy-audit 的谬误目录（MIT 协议，见 eval/external/lfa_LICENSE）
export const RULES = JSON.parse(readFileSync(new URL("./fallacy_rules.json", import.meta.url), "utf8"));
export const KINDS = Object.keys(RULES);
export const FALLACY_RULES = KINDS.map((k) => "   - " + k + "：" + RULES[k].definition + "不算：" + RULES[k].boundary).join("\n");
// 第 4 版的 15 种原文，留作对照，不再使用
export const FALLACY_RULES_V4 = "   - 以偏概全：从数量很少、代表性不足或来源单一的样本，推出适用范围更广的一般结论。不算：小样本可以提供线索或个案证据；问题在于把线索升级为总体结论。\n   - 因果跳跃：仅因为 B 在 A 之后发生，就推出 A 是 B 的原因。不算：A 先于 B 是因果的必要线索之一；若有机制、重复实验和对照支持，可以形成因果论证。\n   - 类比不当：用两个对象在表面或无关维度上的相似，推出它们在结论相关维度上也相似。不算：类比主要用于说明、发现假设和扩展模型；强类比需要关键结构相似和独立验证。\n   - 稻草人：把对方主张替换成更极端、更容易反驳的版本，再攻击替换后的版本。不算：如果对方确实提出了更强主张，引用原文就不构成稻草人；合理解释模糊主张也需说明依据。\n   - 人身攻击：用对发言者人格、智力、品性或身份的贬损替代对其主张和证据的回应。不算：当证人的诚实性、感知能力或专业资格直接决定证言可信度时，人格和资格可以相关；但仍需具体说明关联。\n   - 诉诸权威：引用缺乏相关专业能力、可靠信息或独立性的权威来支持结论。不算：跨学科专家也可能有一般推理能力；但支持专业结论时，仍需相关专长和证据。\n   - 诉诸人数：因为很多人相信、购买或支持某观点，就把它当作结论为真或行为正确的充分理由。不算：流行度可说明偏好、市场份额或社会接受度；在民主选择中，票数本身也可能是规则性证据。\n   - 虚假两难：把多个可选项压缩成两个互斥选项，并排除中间、混合、条件性或替代方案。不算：真实决策有时只有两个法律或逻辑选项；关键在于是否证明穷尽性。\n   - 滑坡：从一个初始变化推出一连串后果，却不证明每一中间步骤的概率、机制和可阻止措施。不算：如果每一步都有机制、历史证据和较低阻断概率，连续后果论证可以成立；它就是风险预测，不是自动谬误。\n   - 偷换概念：同一个词或短语在论证的不同位置表达不同含义，使前提看似连接，实际没有共享同一概念。不算：自然语言会根据语境调整词义，不一定构成偷换；关键是词义变化是否承担了结论的桥接。\n   - 循环论证：多个前提彼此依赖，形成一个没有外部起点的支持闭环。不算：某些公理系统、定义网络或互相支持的证据集合可以自洽；问题是有没有独立锚点和可检验输入。\n   - 绝对化：把一条有合理例外或适用范围的原则，使用成没有例外的全称规则。不算：规范原则可以是绝对规则，但需要明确来源；经验规律通常有例外。\n   - 只讲一面：从大量数据中只选择支持结论的部分，不按预先一致规则报告全部分析或时间区间。不算：针对性分析可以合理聚焦问题；但必须说明选择依据，并避免把事后选择当预注册检验。\n   - 情绪煽动：用恐惧、同情、愤怒、羞耻或自豪等情绪取代对事实和推理的评估。不算：情绪可以传达价值、痛苦和紧迫性，也能成为需要回应的证据；问题在于它是否被当作充分论证。\n   - 统计误读：只关注个案特征或测试结果，忽略该事件在总体中的原始发生率，导致概率判断严重偏高或偏低。不算：基准率并非永远压过个案证据；精确评估应结合敏感度、特异度和先验概率。";

export function split(text) {
  const t = String(text || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").trim().slice(0, 6000);
  const parts = t.match(/[^。！？!?；;\n]+[。！？!?；;]*|\n+/g) || [];
  return parts.map((s) => s.replace(/\n+/g, "").trim()).filter((s) => s.length > 0).slice(0, 120);
}


// ---------- 第 7 版（可选，buildPrompt(sents, q, { v: 7 })；验证过再设为默认） ----------
// 1. 情绪信号收紧：第 6 版每篇中位数 3 到 4 处，按信号定档 66% 判成激动，和模型自评只有 60% 同一行。
// 2. 论证改成四个小问题分别回答，再用固定规则合成档位（思路来自 Wachsmuth 等 2017 的论证质量三维：可接受、相关、充分）。
//    第 6 版 82% 判成“一般”，模型在两头都不敢下判断。参照例子换掉了和测试集重复的那条。
const SIGNALS_V7 = "5. tone_signals：只列出明确带情绪的地方，宁少勿多，每处写 i、quote（从该句原样复制，一字不改）和 type。type 只能选：感叹（感叹号，或“太……了吧”这类明显的感叹）、反问（用反问表达愤怒或嘲讽；正常设问和自问自答不算）、贬损嘲讽（明确针对某个人或某类人的骂人、贬低、挖苦、阴阳怪气；自嘲、调侃自己、温和的不认同不算）、情绪词（“恶心”“气死”“令人发指”这类强烈情绪词）。语气坚定、说得很肯定、用了“一定”“所有”“永远”都不算情绪，那是论证问题。没有就给空数组，最多 12 处。\n" +
  "   tone：整体读起来的语气，选“平静、中性、激动”；tone_note：一句话说明语气和论证是否一致，不超过 40 字。\n";
const REASONING_V7 = "   reasoning_parts：先找出这篇回答对原问题的主要结论，再分别回答四个小问题，每个只能填“是”“部分”“否”：\n" +
  "     has_reason：主要结论有没有给出理由、例子、经历或数据？\n" +
  "     reason_ok：这些理由本身靠得住吗？（具体的亲身经历、有出处的数据、公认常识算靠得住；道听途说、编不出来源的数字、只是重复结论不算）\n" +
  "     enough：理由够不够撑起结论说的范围？（从一两个例子推到所有人、中间跳了步骤、把相关当因果，都算不够）\n" +
  "     limits：结论如果是对很多人的普遍判断，有没有说明适用条件、例外或反面情况？结论只是作者个人的选择或感受时填“是”。\n" +
  "     main_claim 用一句话写出主要结论，不超过 30 字。\n" +
  "   reasoning 也按你的判断填一个档位（扎实/一般/偏颇），但最终档位会按四个小问题用固定规则算出来，所以四个小问题要如实填。\n" +
  "   参照例子——扎实：“我在三家公司做过招聘，三家都把实习经历看得比 GPA 重，但我只接触过互联网行业，传统行业可能不一样”（有理由、理由具体、结论没超出范围、说明了局限）；一般：“我每天背 50 个单词，两个月过了六级，这个方法适合所有人”（理由靠得住，但推得太广）；偏颇：“我两个朋友做自媒体都失败了，所以普通人做自媒体就是交智商税”（两个例子撑不起全称结论，也不提反例）。\n";
const JSON_V7 = '只回复一个 JSON 对象，格式：{"genre":"个人看法","genre_note":"","summary":"","verdict":"收藏","verdict_reason":"","labels":"观点|事实|经历","strengths":[{"i":2,"note":""}],"flags":[{"i":3,"kind":"绝对化","quote":"","charitable":"","note":"","fix":"","confidence":"高"}],"claims":[{"i":4,"text":"","check":""}],"steps":[{"from":[5,6],"step":""}],"experience":{"count":2,"note":""},"tone_signals":[{"i":7,"quote":"","type":"感叹"}],"tone":"平静","tone_note":"","reasoning_parts":{"main_claim":"","has_reason":"是","reason_ok":"是","enough":"部分","limits":"否"},"reasoning":"一般"}';
// 四个小问题合成档位
export const PART_KEYS = ["has_reason", "reason_ok", "enough", "limits"];
export function reasoningFromParts(p) {
  if (p.has_reason === "否" || p.reason_ok === "否" || (p.enough === "否" && p.limits !== "是")) return "偏颇";
  if (p.has_reason === "是" && p.reason_ok !== "否" && p.enough === "是" && p.limits !== "否") return "扎实";
  return "一般";
}
// 第 7 版语气：规则按情绪信号的密度（每句平均几处）定档，和模型整体读感一致就用；不一致就算“中性”，并标明在两档之间
export function toneFromDensity(signals, n) {
  const d = signals.length / Math.max(n, 1);
  return d >= 0.15 ? "激动" : d >= 0.04 ? "中性" : "平静";
}

// ---------- 第 8 版（可选，buildPrompt(sents, q, { v: 8 }) 和 clean(r, n, sents, { v: 8 })；第 6、7 版不动，默认版本也没改） ----------
// 依据：eval/CALIBRATION_V8.md。用 Sonnet 逐篇判断当参照（103 篇），和第 6、7 版的差距主要有四处：
//  1. 语气：第 6 版用“一处贬损就激动”、第 7 版用“信号密度和自评交叉”，都不如直接用模型自评；信号只展示，不定档。
//  2. “偏颇”：第 7 版把枝节上的高置信提醒也算进去，个人看法类回答判偏颇偏多；改成提醒必须标明是否落在主要结论或主要论据上（core），只有 core 的高置信提醒才算偏颇。
//  3. “扎实”：第 6、7 版几乎判不出来；改成“没有高置信提醒，且出处、细节、适用条件三项里有两项”。
//  4. 调侃玩笑不评档；“只讲一面”必须写出被忽略的那一面；新增“夹带推广”（ads，不影响档位）。
// 参照例子都是新写的，和测试集里的回答不重复（eval/CALIBRATION_V8.md 里写了检查方法）。
function buildPromptV8(sents, question, v = 8) {
  const v9 = v >= 9;
  const numbered = sents.map((s, i) => (i + 1) + ". " + s).join("\n");
  return "你是知乎的“干货体检”编辑，要公平地告诉读者：一篇回答里哪些地方值得信、值得用，哪些地方要小心。既不要捧，也不要专门挑刺。\n" +
    (question ? "原问题：《" + question + "》\n" : "") +
    "下面是这篇回答，已按句编号。\n\n" + numbered + "\n\n" +
    "判断原则：先看问题在问什么。问个人感受、经历或看法的问题（比如“你为什么……”“你怎么看……”），作者明确以个人身份表达感受和看法是正常回答，不算以偏概全；只有把个人感受说成普遍事实，或用它推出超出论据的结论，才算问题。\n" +
    "再看这篇回答是什么写法，填 genre，只能选一个：科普讲解、经验分享、个人看法、调侃玩笑（段子、反讽、自嘲、小说体、抖机灵）、暴论（作者自己承认或明显是故意说狠话、制造冲击）、推广。按写法调整标准：调侃玩笑整篇不评论证档位（下面 reasoning 填“不评”），flags 只标读者可能当真、并因此被误导的事实性说法，最多 1 条；暴论和个人看法照常看论证，但口语和修辞上的夸张（“百分之九十九”“一万个人里没一个”）不要当成统计或全称断言来标，除非核心结论就靠它撑着。genre_note 用一句话说明判断依据，不超过 30 字。\n" +
    "请先想清楚：作者对原问题的主要回答是什么（main_claim），靠什么撑着。后面所有提醒和档位，都围绕它来判断。\n" +
    (v9 ? STRUCTURE_V9 : "") + (v >= 10 ? OBJECTION_V10 : "") +
    "请逐句判断类型（只能选一个）：事实（公认或给出了来源、可直接核查的客观信息）、经历（作者本人的亲身经历和具体细节）、方法（可以照着做的步骤或做法）、观点（作者的判断和看法）、情绪（主要在表达情绪、站队、煽动或嘲讽）、其他（过渡、客套、广告等）。\n" +
    "labels 用一个字符串按句子顺序写出每句的类型，用竖线分隔，句子有几句就写几个，例如“观点|事实|经历”。\n" +
    "分类规则：没给来源、只是作者断言的“事实”算观点，并放进 claims；一句话里带有贬低、辱骂、嘲讽或强烈情绪词（比如“垃圾”“脑子都不用动”“令人发指”），即使同时表达了看法，也算情绪。\n" +
    "再完成：\n" +
    "0. strengths：这篇回答做得好的地方，最多 3 条，i 是句子编号，note 不超过 30 字。比如给了具体经历或细节、数据有出处、讲清了适用条件、方法可以照着做、承认了自己的局限。确实没有就给空数组。\n" +
    "1. flags：论证上的问题。kind 只能从下面 " + (KINDS.length + (v9 ? 3 : 0)) + " 种里选，判断时按每种的定义和“不算”的边界来：\n" + FALLACY_RULES + (v9 ? "\n" + KINDS_V9 : "") + "\n" +
    "   每条必须写 quote：从第 i 句里原样复制最能说明问题的几个字到十几个字，一字不改。复制不出原话，说明这条提醒没有落在原文上，不要写这一条。\n" +
    "   每条先想一想作者最合理的意思（charitable，不超过 30 字）；如果善意理解后论证就成立，或者作者已经说明了局限、样本或前提，就不要标。\n" +
    "   core：这条问题是否直接落在 main_claim 本身，或者它最主要的论据上？填“是”或“否”。枝节、顺口说的绝对话、举例时的小夸张、客套话，一律填“否”。只有 core 为“是”的提醒才可以写“高”，core 为“否”的最多写“中”。\n" +
    "   “来源不够具体”只放进 claims，不算 flags；“没提到某个方面”只有在结论依赖被忽略的那一面时才算只讲一面。标“只讲一面”时必须同时写 missing：被忽略的具体那一面是什么（不超过 25 字，例如“没提租房的押金和涨租风险”）；写不出具体内容，就不要标这一条。\n" +
    "   note 写清楚断在哪里（不超过 30 字），fix 写补什么证据或改什么说法就能成立（不超过 30 字），confidence 选“高”或“中”。只写最有把握、对主要回答影响最大的，通常 0 到 2 条，最多 4 条，条数不是越多越好；口语化的“我们”、正常引用理论、明确标明是个人感受的说法、口语里的“一定”“必须”都不算问题。语气平静但论证有问题的句子也要标出来。没有就给空数组，没有问题是正常结果。\n" +
    "2. claims：需要核对、而且能在公开资料里核对的说法（统计数字、研究结论、政策规定、公开事件、普遍性的因果断言），text 写原句的核心，check 说明要核对什么，不超过 30 字。作者自己的经历、感受和账号情况（比如“我的回答被折叠了”）不放进 claims。\n" +
    "3. steps：从方法类句子里提炼读者今天就能做的一步，最多 3 条，每条不超过 30 字，from 是来源句编号数组。依赖具体价格、活动或版本、可能已经过时的做法不要放进来。没有可执行的方法就给空数组，不要编造。\n" +
    "4. experience：亲身经历细节的条数和一句说明。\n" +
    "5. ads：夹带推广。回答里为某个产品、课程、平台、公众号、店铺、直播、付费服务做宣传或导流的句子（比如“关注我的公众号”“扫码领福利”“我自己一直用某某牌，链接在下面”“新用户首月只要 9.9 元”），每处写 i、quote（原样复制，一字不改）、note（推的是什么，不超过 20 字）。作者举例时顺带提到品牌、中立地讲自己用过的东西，不算推广。没有就给空数组。ads 只是提醒，不影响论证档位。\n" +
    "6. tone：整体语气，三选一，这一项决定语气档位，请按下面标准判断：\n" +
    "   平静：以陈述、讲解、叙述为主，情绪不外露。个别一句小讽刺、小玩笑、一两个感叹号，不改变整体语气。\n" +
    "   中性：有明显的个人情绪色彩（吐槽、无奈、开心、多处感叹），但不是在攻击谁、煽动谁。\n" +
    "   激动：整体情绪强烈外露：愤怒、持续的讥讽挖苦、煽动，或大量感叹和反问，或明显在攻击某个人、某类人。\n" +
    "   tone_note：一句话说明语气和论证是否一致，不超过 40 字。tone_signals 只用来给读者看证据，最多列 4 处最典型的，每处写 i、quote（从该句原样复制，一字不改）和 type（只能选：感叹、反问、贬损嘲讽、情绪词）；它不决定语气档位，没有就给空数组。\n" +
    "7. 论证质量：\n" +
    "   main_claim：用一句话写出主要结论，不超过 30 字。\n" +
    "   support：三项各填“是”或“否”——source：主要结论有没有出处，或者可以核对的数据；detail：有没有具体的亲身经历、案例或做法细节；limits：有没有说明适用条件或例外，或者结论本来就明说只限作者自己的情况。\n" +
    "   reasoning：你自己也按下面标准填一个档位（调侃玩笑填“不评”），最终档位会按 core 提醒和 support 算出来，所以前面的字段要如实填。\n" +
    "     偏颇：main_claim 本身，或它最主要的论据，被一条把握高、core 为“是”的提醒击中（核心结论远超论据，或只讲一面、会误导读者）。\n" +
    "     扎实：没有把握高的提醒，并且 support 三项里至少两项为“是”。个人经历类回答，结论限定在“我”或“我的情况”里，就不算超出论据；个别说得偏满的句子、小瑕疵，不要把它拉回“一般”。\n" +
    "     一般：其余情况——有理由，但有跳跃或说得过满，或者理由单薄、没出处也没细节。\n" +
    "   三档例子——扎实：“我在北京租过四套房，三套的中介费都谈到了半个月房租，但我只租过海淀的老小区，别的区不一定行得通”（有具体经历，结论限定在自己范围内）；一般：“我用番茄钟学了半年，效率提高很多，所以谁都该用”（经历是真的，但推到所有人）；偏颇：“我表哥开奶茶店赔了钱，说明现在做餐饮的都是在送钱”（一个例子撑不起结论，也不提赚钱的店）。\n" +
    "   “core”的例子：回答的主要结论是“租房比买房划算”，主要论据是十年成本对比，成本算得有根有据；最后顺口说一句“房价以后肯定下跌”，这句说得绝对，但不是主要论据，所以这条提醒 core 填“否”，最多写“中”，档位不受影响。\n" +
    "8. verdict：给读者的建议——行动：有能马上用的方法；收藏：有具体经历、信息或思路，以后做相关决定时值得回看；不必收藏：没有新信息、经历或可用的方法，只是重复常见观点。只看内容，不看语气：同样的内容写得冷静或激动，结论应该一样。论证偏颇但仍有可用方法时可以给行动，但 verdict_reason 要先说论证上的问题，再说哪部分能用。verdict_reason 不超过 40 字；summary 一句话概括这篇回答，不超过 30 字。\n" +
    "不要评价作者本人，只评价文字。\n\n" +
    '只回复一个 JSON 对象，格式：{"genre":"个人看法","genre_note":"","summary":"","verdict":"收藏","verdict_reason":"","labels":"观点|事实|经历","strengths":[{"i":2,"note":""}],"flags":[{"i":3,"kind":"绝对化","quote":"","charitable":"","note":"","fix":"","confidence":"高","core":"是","missing":""}],"claims":[{"i":4,"text":"","check":""}],"steps":[{"from":[5,6],"step":""}],"experience":{"count":2,"note":""},"ads":[{"i":8,"quote":"","note":""}],"tone":"平静","tone_note":"","tone_signals":[{"i":7,"quote":"","type":"感叹"}],"reasoning_parts":{"main_claim":"","source":"否","detail":"是","limits":"是"},"reasoning":"一般"}'.replace('"tone":"平静"', v >= 10 ? '"structure":{"example":"是","on_topic":"是","consistent":"是","sample":"是"},"objection":"","answered":"是","tone":"平静"' : v9 ? '"structure":{"example":"是","on_topic":"是","consistent":"是","sample":"是"},"tone":"平静"' : '"tone":"平静"');
}
// 第 9 版（2026-11-21，按队友第二次人工核对）：整篇结构检查。队友指出的漏判都要读完全篇才看得出：例子其实反对结论、没答到问题的点上、
// 前后矛盾或自己犯自己批评的毛病、只有成功者现身说法。逐句标注看不到，所以先单独查一遍，查出来就作为 core 提醒。
const STRUCTURE_V9 = "再读一遍全文，做整篇结构检查，填 structure（这些毛病逐句看不出来，要读完全篇才看得到）：\n" +
  "   example：作者用来撑 main_claim 的主要例子或故事，细读下来是否真的支持它？如果例子里实际发生的事指向别的结论（比如想证明“要尊重孩子的意愿”，故事里却是家长用自己的安排让孩子改了主意），填“否”；没有例子填“无”。\n" +
  "   on_topic：主要论据有没有碰到原问题真正在问的情况？比如问“撞了豪车会不会毁一生”，回答只讲了一次赔三千块的经历，没碰到“赔不起”的情况，填“否”。问题本身宽泛、回答合理地只讲一个角度，填“是”。\n" +
  "   consistent：全文有没有两处说法不能同时成立，或者作者自己犯了他正在批评的毛病（比如教人识别宣传，自己却只说“你去找就会发现”）？有就填“否”。\n" +
  "   sample：经历或样本是不是只来自留下来、成功了的人（比如只有坚持下来的人才会写“后来怎么样了”），结论却推到所有人？是就填“否”；结论只限作者自己的，填“是”。\n" +
  "   哪一项填“否”，就在 flags 里对应加一条：kind 分别用“例子不支持结论”“没答到点上”“自相矛盾”“以偏概全”，quote 落在最能说明问题的那一句，core 填“是”，note 写清楚具体哪里对不上；只是怀疑、说不太准的，confidence 写“中”。没有这类问题就都填“是”，不要为了填而找问题。\n";
// 第 10 版试验（2026-11-21 夜）：先替反方想一句最有力的反驳，再看回答有没有接住。思路来自 jw9603/Logical_Fallacy（arXiv 2503.23363，用反驳、解释、目标补全论证的隐含背景再判断）。
const OBJECTION_V10 = "再站到反方想一想，填 objection：对 main_claim 最有力、最常见的一句反驳（不超过 30 字），和 answered：回答里有没有正面回应它，或者用适用条件把它限定掉了？填“是”或“否”。只有这个反驳一旦成立就会直接推翻 main_claim、而回答完全没碰时，才在 flags 里加一条“只讲一面”，missing 写这个反驳，core 填“是”；反驳只是补充、或者作者已经限定了范围，就不加。\n";
const KINDS_V9 = "   - 例子不支持结论：用来证明结论的主要例子，细读后其实指向别的结论，甚至和结论相反。不算：例子只是数量少（那是以偏概全）。\n" +
  "   - 没答到点上：主要论据没碰到问题真正在问的情况，用一个轻得多或不相干的情况代替了回答。不算：问题宽泛时合理地只讲一个角度，并说明了范围。\n" +
  "   - 自相矛盾：同一篇里两处说法不能同时成立，或者作者自己犯了他批评别人的毛病。不算：作者说明了两种说法各自成立的条件。";
// 第 9 版档位在第 8 版规则上只加一条：结构检查有“否”就不给扎实（见 clean()）。试过“有任何 core 提醒就不给扎实”：真实回答留出集 +2 篇，但模拟集 24 篇扎实掉到 17 篇、只换语气时档位一致 11/12→8/12，撤回（eval/v9/V9_REPORT.md）。
// 第 8 版的档位：调侃玩笑不评；core 且把握高的提醒 → 偏颇；没有高置信提醒且出处/细节/适用条件至少两项 → 扎实；其余一般
export function reasoningV8(genre, flags, support) {
  if (genre === "调侃玩笑") return "不评";
  if (flags.some((f) => f.core && f.confidence === "高")) return "偏颇";
  const yes = ["source", "detail", "limits"].filter((k) => support[k] === "是").length;
  // 2026-11-17 试过把中性/激动的分界改成“情绪是否主导表达”：模拟集 C 组仍 0/12，参照集语气行 84%→80%，已撤回。
  // 2026-11-17 收紧：提醒总数不超过 1 条才可能“扎实”（CALIBRATION_V8.md 的事后补救，103 篇上论证一致率 64%→75%，待新样本验证）
  if (!flags.some((f) => f.confidence === "高") && yes >= 2 && flags.length <= 1) return "扎实";
  return "一般";
}

export function buildPrompt(sents, question = "", opts = {}) {
  if (opts.v >= 8) return buildPromptV8(sents, question, opts.v);
  const numbered = sents.map((s, i) => (i + 1) + ". " + s).join("\n");
  const v7 = opts.v === 7;
  return "你是知乎的“干货体检”编辑，要公平地告诉读者：一篇回答里哪些地方值得信、值得用，哪些地方要小心。既不要捧，也不要专门挑刺。\n" +
    (question ? "原问题：《" + question + "》\n" : "") +
    "下面是这篇回答，已按句编号。\n\n" + numbered + "\n\n" +
    "判断原则：先看问题在问什么。问个人感受、经历或看法的问题（比如“你为什么……”“你怎么看……”），作者明确以个人身份表达感受和看法是正常回答，不算以偏概全；只有把个人感受说成普遍事实，或用它推出超出论据的结论，才算问题。\n" +
    "再看这篇回答是什么写法，填 genre，只能选一个：科普讲解、经验分享、个人看法、调侃玩笑（段子、反讽、自嘲、抖机灵）、暴论（作者自己承认或明显是故意说狠话、制造冲击）、推广。按写法调整标准：调侃玩笑不按严肃论证体检，flags 只标读者可能当真并因此被误导的地方；暴论和个人看法照常看论证，但口语和修辞上的夸张（“百分之九十九”“一万个人里没一个”）不要当成统计或全称断言来标，除非核心结论就靠它撑着。genre_note 用一句话说明判断依据，不超过 30 字。\n" +
    "提醒只针对和回答这个问题有关的核心论证：先想清楚作者对问题的主要回答是什么、靠什么撑着，只标会让这个主要回答站不住的地方，枝节不标。不要为了凑出谬误而套名字，套不上就不标。\n" +
    "请逐句判断类型（只能选一个）：事实（公认或给出了来源、可直接核查的客观信息）、经历（作者本人的亲身经历和具体细节）、方法（可以照着做的步骤或做法）、观点（作者的判断和看法）、情绪（主要在表达情绪、站队、煽动或嘲讽）、其他（过渡、客套、广告等）。\n" +
    "labels 用一个字符串按句子顺序写出每句的类型，用竖线分隔，句子有几句就写几个，例如“观点|事实|经历”。\n" +
    "分类规则：没给来源、只是作者断言的“事实”算观点，并放进 claims；一句话里带有贬低、辱骂、嘲讽或强烈情绪词（比如“垃圾”“脑子都不用动”“令人发指”），即使同时表达了看法，也算情绪。\n" +
    "再完成：\n" +
    "0. strengths：这篇回答做得好的地方，最多 3 条，i 是句子编号，note 不超过 30 字。比如给了具体经历或细节、数据有出处、讲清了适用条件、方法可以照着做、承认了自己的局限。确实没有就给空数组。\n" +
    "1. flags：论证上的问题。kind 只能从下面 " + KINDS.length + " 种里选，判断时按每种的定义和“不算”的边界来：\n" + FALLACY_RULES + "\n" +
    "   每条必须写 quote：从第 i 句里原样复制最能说明问题的几个字到十几个字，一字不改。复制不出原话，说明这条提醒没有落在原文上，不要写这一条。\n" +
    "   每条先想一想作者最合理的意思（charitable，不超过 30 字）；如果善意理解后论证就成立，或者作者已经说明了局限、样本或前提，就不要标。\n" +
    "   “来源不够具体”只放进 claims，不算 flags；“没提到某个方面”只有在结论依赖被忽略的那一面时才算只讲一面。\n" +
    "   note 写清楚断在哪里（不超过 30 字），fix 写补什么证据或改什么说法就能成立（不超过 30 字），confidence 选“高”或“中”。只写最有把握、对主要回答影响最大的，通常 0 到 2 条，最多 4 条，条数不是越多越好；口语化的“我们”、正常引用理论、明确标明是个人感受的说法都不算问题。语气平静但论证有问题的句子也要标出来。没有就给空数组，没有问题是正常结果。\n" +
    "2. claims：需要核对、而且能在公开资料里核对的说法（统计数字、研究结论、政策规定、公开事件、普遍性的因果断言），text 写原句的核心，check 说明要核对什么，不超过 30 字。作者自己的经历、感受和账号情况（比如“我的回答被折叠了”）不放进 claims。\n" +
    "3. steps：从方法类句子里提炼读者今天就能做的一步，最多 3 条，每条不超过 30 字，from 是来源句编号数组。依赖具体价格、活动或版本、可能已经过时的做法不要放进来。没有可执行的方法就给空数组，不要编造。\n" +
    "4. experience：亲身经历细节的条数和一句说明。\n" +
    (v7 ? SIGNALS_V7 : "5. tone_signals：列出原文里带情绪的地方，每处写 i、quote（从该句原样复制，一字不改）和 type。type 只能选：感叹（感叹号或明显的感叹语气）、反问（用反问表达不满或嘲讽）、贬损嘲讽（骂人、贬低、挖苦、阴阳怪气）、情绪词（“恶心”“气死”“令人发指”这类强烈情绪词）。陈述观点、说得很肯定、用了“一定”“所有”都不算情绪，那是论证问题；正常的设问（“怎么办呢？下面说”）也不算。没有就给空数组，最多 12 处。\n") +
    "   tone：整体语气，选“平静、中性、激动”；tone_note：一句话说明语气和论证是否一致，不超过 40 字。\n" +
    (v7 ? REASONING_V7 : "   reasoning：论证质量，按这个标准选——扎实：主要结论有理由、例子或数据支撑，没有明显跳跃；一般：有理由，但有一两处跳跃或说得过满；偏颇：核心结论明显超出论据，或只讲一面并因此会误导读者。不要因为个别说得过满的句子就判偏颇；判偏颇时，flags 里至少要有一条把握高的提醒说清楚偏在哪里。\n" + "   三档的参照例子——扎实：“统计局 2023 年公报显示全国人均可支配收入 39218 元，我们市略高，但这只是平均数，不代表每个家庭”；一般：“我用这个方法三个月提了 20 分，所以大家都可以试试”（有理由，但推广得过满）；偏颇：“我身边两个读研的都后悔了，读研就是浪费时间”（核心结论远远超出两个例子）。\n") +
    "6. verdict：给读者的建议——行动：有能马上用的方法；收藏：有具体经历、信息或思路，以后做相关决定时值得回看；不必收藏：没有新信息、经历或可用的方法，只是重复常见观点。只看内容，不看语气：同样的内容写得冷静或激动，结论应该一样。论证偏颇时，不管给哪个结论，verdict_reason 都先说论证问题。论证偏颇但仍有可用方法时可以给行动，但 verdict_reason 要先说论证上的问题，再说哪部分能用。verdict_reason 不超过 40 字；summary 一句话概括这篇回答，不超过 30 字。\n" +
    "不要评价作者本人，只评价文字。\n\n" +
    (v7 ? JSON_V7 : '只回复一个 JSON 对象，格式：{"genre":"个人看法","genre_note":"","summary":"","verdict":"收藏","verdict_reason":"","labels":"观点|事实|经历","strengths":[{"i":2,"note":""}],"flags":[{"i":3,"kind":"绝对化","quote":"","charitable":"","note":"","fix":"","confidence":"高"}],"claims":[{"i":4,"text":"","check":""}],"steps":[{"from":[5,6],"step":""}],"experience":{"count":2,"note":""},"tone_signals":[{"i":7,"quote":"","type":"感叹"}],"tone":"平静","reasoning":"一般","tone_note":""}');
}

// 原话核对：去掉空白和引号后做包含判断。不靠模型，挡住“凭印象挑毛病”。
const normQ = (s) => String(s || "").replace(/[\s"“”'‘’「」『』《》]/g, "");
function quoteOk(quote, sent) {
  const q = normQ(quote);
  return q.length >= 2 && normQ(sent).includes(q);
}
// 语气档位：由模型列出、并核对过原话的情绪信号，按固定规则算出来，不直接用模型给的档位
//   有一处贬损嘲讽，或感叹、反问、情绪词合计不少于 max(3, 句数/8) 处 → 激动；有一处以上 → 中性；没有 → 平静
export const SIGNAL_TYPES = ["感叹", "反问", "贬损嘲讽", "情绪词"];
// 第 6 版：回答的写法。调侃玩笑不按严肃论证体检，暴论里的修辞夸张不当统计标
export const GENRES = ["科普讲解", "经验分享", "个人看法", "调侃玩笑", "暴论", "推广"];
export function toneFromSignals(signals, n) {
  const strong = signals.filter((s) => s.type === "贬损嘲讽").length, weak = signals.length - strong;
  if (strong >= 1 || weak >= Math.max(3, Math.ceil(n / 8))) return "激动";
  return weak >= 1 ? "中性" : "平静";
}

// sents 可选：传入时核对 flags 和 tone_signals 的 quote 是否真在原句里，对不上的丢掉。
// 不传时（比如网页合并多次结果后再清洗一遍）只做格式清洗，和第 4 版行为一致。
export function clean(r, n, sents, opts = {}) {
  const v8 = opts.v >= 8, v9 = opts.v >= 9;
  r = r || {};
  const check = Array.isArray(sents) && sents.length === n;
  const dropped = v8 ? { flags: 0, signals: 0, ads: 0, missing: 0 } : { flags: 0, signals: 0 };
  const out = { summary: String(r.summary || "").slice(0, 60), verdict: ["行动", "收藏", "不必收藏"].includes(r.verdict) ? r.verdict : "收藏", verdict_reason: String(r.verdict_reason || "").slice(0, 80) };
  const map = {};
  (typeof r.labels === "string" ? r.labels.split(/[|｜,，\s]+/).filter(Boolean).map((type, k) => ({ i: k + 1, type })) : Array.isArray(r.labels) ? r.labels : []).forEach((l) => { const i = Number(l && l.i); if (i >= 1 && i <= n && TYPES.includes(l.type)) map[i] = l.type; });
  out.labels = Array.from({ length: n }, (_, k) => ({ i: k + 1, type: map[k + 1] || "其他" }));
  const inRange = (i) => Number(i) >= 1 && Number(i) <= n;
  out.strengths = (Array.isArray(r.strengths) ? r.strengths : []).filter((f) => f && inRange(f.i) && f.note).map((f) => ({ i: Number(f.i), note: String(f.note).slice(0, 60) })).slice(0, 3);
  out.flags = (Array.isArray(r.flags) ? r.flags : []).filter((f) => f && inRange(f.i)).filter((f) => {
    if (!check) return true;
    const ok = quoteOk(f.quote, sents[Number(f.i) - 1]);
    if (!ok) dropped.flags++;
    return ok;
  }).filter((f) => {
    // 第 8 版：标“只讲一面”必须写出被忽略的那一面，写不出来就丢掉
    if (v8 && f.kind === "只讲一面" && !String(f.missing || "").trim()) { dropped.missing++; return false; }
    return true;
  }).map((f) => {
    const o = { i: Number(f.i), kind: String(f.kind || "提醒").slice(0, 8), quote: String(f.quote || "").slice(0, 40), note: String(f.note || "").slice(0, 60), charitable: String(f.charitable || "").slice(0, 60), fix: String(f.fix || "").slice(0, 60), confidence: f.confidence === "中" ? "中" : "高" };
    if (v8) { o.core = f.core === "是"; o.missing = String(f.missing || "").slice(0, 40); if (!o.core) o.confidence = "中"; }
    return o;
  }).slice(0, 12);
  out.claims = (Array.isArray(r.claims) ? r.claims : []).filter((c) => c && inRange(c.i)).map((c) => ({ i: Number(c.i), text: String(c.text || "").slice(0, 80), check: String(c.check || "").slice(0, 60) })).slice(0, 10);
  out.steps = (Array.isArray(r.steps) ? r.steps : []).filter((s) => s && s.step).map((s) => ({ from: (Array.isArray(s.from) ? s.from : []).map(Number).filter(inRange), step: String(s.step).slice(0, 60) })).slice(0, 3);
  out.experience = { count: Number(r.experience && r.experience.count) || 0, note: String((r.experience && r.experience.note) || "").slice(0, 60) };
  out.tone_model = String(r.tone || "中性");
  out.tone = out.tone_model;
  if (Array.isArray(r.tone_signals)) {
    out.tone_signals = r.tone_signals.filter((s) => s && inRange(s.i) && SIGNAL_TYPES.includes(s.type)).filter((s) => {
      if (!check) return true;
      const ok = quoteOk(s.quote, sents[Number(s.i) - 1]);
      if (!ok) dropped.signals++;
      return ok;
    }).map((s) => ({ i: Number(s.i), quote: String(s.quote || "").slice(0, 40), type: s.type })).slice(0, 12);
    // 只在核对原句时重算档位；不传 sents 时保留传进来的 tone（网页合并多次结果时传的是共识档位）
    // 2026-11-13 起第 6 版也不再按信号改档：校准（eval/CALIBRATION_V8.md，103 篇 Sonnet 参照）显示模型自评的语气行一致率 81%，信号规则只有 50%，
    // 一句“规训，暗示，诱惑和忽悠”就能把平静的回答抬成激动。信号只作为展示用的依据，规则算出的档位放在 tone_rule 备查。
    if (check && !r.reasoning_parts && !v8) out.tone_rule = toneFromSignals(out.tone_signals, n);
    if (check && r.reasoning_parts && !v8) {
      const byRule = toneFromDensity(out.tone_signals, n), row = (t) => (t === "激动" ? "激动" : "平静");
      out.tone_rule = byRule;
      if (row(byRule) === row(out.tone_model)) out.tone = byRule === "中性" || out.tone_model === "中性" ? (byRule === out.tone_model ? byRule : "中性") : byRule;
      else { out.tone = "中性"; out.tone_split = true; }
    }
  }
  if (v8) {
    // 第 8 版：语气档位直接用模型自评，信号只展示
    out.tone_model = ["平静", "中性", "激动"].includes(r.tone) ? r.tone : "中性";
    out.tone = out.tone_model;
    out.ads = (Array.isArray(r.ads) ? r.ads : []).filter((a) => a && inRange(a.i)).filter((a) => {
      if (!check) return true;
      const ok = quoteOk(a.quote, sents[Number(a.i) - 1]);
      if (!ok) dropped.ads++;
      return ok;
    }).map((a) => ({ i: Number(a.i), quote: String(a.quote || "").slice(0, 40), note: String(a.note || "").slice(0, 40) })).slice(0, 6);
  }
  if (check) out.dropped = dropped;
  out.genre = GENRES.includes(r.genre) ? r.genre : "个人看法";
  out.genre_note = String(r.genre_note || "").slice(0, 60);
  out.reasoning = String(r.reasoning || "一般");
  const rp = r.reasoning_parts;
  if (v8) {
    const yn = (v) => (v === "是" ? "是" : "否");
    out.reasoning_parts = { main_claim: String((rp && rp.main_claim) || "").slice(0, 60), source: yn(rp && rp.source), detail: yn(rp && rp.detail), limits: yn(rp && rp.limits) };
    out.reasoning_model = out.reasoning;
    out.reasoning = reasoningV8(out.genre, out.flags, out.reasoning_parts);
    if (v9) {
      const st = r.structure || {}; out.structure = {}; for (const k of ["example", "on_topic", "consistent", "sample"]) out.structure[k] = ["是", "否", "无"].includes(st[k]) ? st[k] : "是";
      // 结构检查查出问题时不给“扎实”：页面上不能一边说扎实、一边提醒“例子不支持结论”。三轮共识上全 96 篇 73→75，模拟集不变（NIGHT_LOG 01:50）
      if (out.reasoning === "扎实" && Object.values(out.structure).includes("否")) out.reasoning = "一般";
    }
    if (opts.v >= 10) { out.objection = String(r.objection || "").slice(0, 60); out.answered = r.answered === "否" ? "否" : "是"; }
    out.joke = out.genre === "调侃玩笑";
  } else if (rp && typeof rp === "object") {
    const ok = (v) => (["是", "部分", "否"].includes(v) ? v : "部分");
    out.reasoning_parts = { main_claim: String(rp.main_claim || "").slice(0, 60) };
    for (const k of PART_KEYS) out.reasoning_parts[k] = ok(rp[k]);
    out.reasoning_model = out.reasoning;
    out.reasoning = reasoningFromParts(out.reasoning_parts);
  }
  out.tone_note = String(r.tone_note || "").slice(0, 80);
  // 档位按情绪信号重算后和模型自己说的不一样时，模型写的说明会自相矛盾（“语气平静”配“激动”），改成按信号说明
  if (out.tone_split) {
    out.tone_note = "语气在两档之间：读起来" + out.tone_model + "，但带情绪的说法有 " + out.tone_signals.length + " 处，按中性显示";
  } else if (out.tone !== out.tone_model && out.tone_signals) {
    const eg = out.tone_signals.slice(0, 2).map((s) => "“" + s.quote + "”").join("、");
    out.tone_note = out.tone_signals.length ? "找到 " + out.tone_signals.length + " 处带情绪的说法（如" + eg + "），按规则算作" + out.tone : "没找到带情绪的说法，按规则算作" + out.tone;
  }
  // 一致性规则：判“偏颇”必须有至少一条把握高的提醒，否则按“一般”处理，避免方格和提醒对不上
  if (out.reasoning === "偏颇" && !out.flags.some((f) => f.confidence === "高")) {
    out.reasoning = "一般";
    out.adjusted = "模型判了偏颇，但没有把握高的论证问题，已按“一般”显示";
  }
  // 论证偏颇却建议“行动”：给页面一个标记，提示“方法能用，但别全信”
  out.caution = out.reasoning === "偏颇" && out.verdict !== "不必收藏";
  return out;
}

export function parseJSON(text) {
  const t = String(text || "").trim();
  try { return JSON.parse(t); } catch (e) {}
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (e) {} }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("模型没有返回 JSON");
}

// DeepSeek：OpenAI 兼容接口，密钥只从环境变量读取
export async function deepseek(prompt, { key, model = "deepseek-flash", timeoutMs = 300000, json = true } = {}) {
  if (!key) throw new Error("没有设置 DEEPSEEK_API_KEY");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      signal: ctl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({ model, temperature: 0.2, ...(json ? { response_format: { type: "json_object" } } : {}), messages: [{ role: "user", content: prompt }] })
    });
    const body = await res.text();
    if (!res.ok) throw new Error("DeepSeek 返回 " + res.status + "：" + body.slice(0, 200));
    const data = JSON.parse(body);
    return { text: data.choices?.[0]?.message?.content || "", usage: data.usage || null, model: data.model || model };
  } finally { clearTimeout(timer); }
}

export function loadEnv(path) {
  const env = {};
  try {
    for (const line of (awaitRead(path) || "").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch (e) {}
  return env;
}
import { readFileSync } from "node:fs";
function awaitRead(p) { try { return readFileSync(p, "utf8"); } catch (e) { return ""; } }

// 说法核对：思路参考 SAFE（逐条说法检索证据）和 MiniCheck（判断证据是否支持说法）
export function buildVerifyPrompt(claim, evidence) {
  const list = evidence.map((e, k) => "[" + (k + 1) + "] " + (e.source === "web" ? "全网" : "知乎") + "｜" + (e.title || "无标题") + (e.author_badge ? "｜作者认证：" + e.author_badge : "") + (e.created_time ? "｜时间：" + e.created_time : "") + "\n" + String(e.snippet || "").slice(0, 300)).join("\n\n");
  return "你在核对一句说法有没有依据。只能根据下面给出的证据片段判断，不要用你自己的知识补充，片段里没有的就算没有。\n\n" +
    "说法：" + claim + "\n\n证据：\n" + list + "\n\n" +
    "请完成：\n" +
    "1. items：逐条判断每个证据和说法的关系，stance 只能选“支持”“反驳”“无关”“口径不同”（谈的是同一件事，但时间范围、统计口径或对象不一样）；note 不超过 30 字。\n" +
    "2. verdict：只能选“有可靠依据”（至少一条有出处或权威来源的证据直接支持）、“只有转述”（支持的证据都没写原始来源）、“有反证”、“证据冲突”、“没找到依据”。\n" +
    "3. summary：一句话告诉读者这句话能不能直接引用，不超过 50 字。\n" +
    "4. better：按证据改写成更准确的说法；证据不足就写“证据不足，不建议直接引用”。\n\n" +
    '只回复一个 JSON 对象：{"items":[{"k":1,"stance":"支持","note":""}],"verdict":"只有转述","summary":"","better":""}';
}

export function cleanVerify(r, evidence) {
  r = r || {};
  const STANCES = ["支持", "反驳", "无关", "口径不同"];
  const VERDICTS = ["有可靠依据", "只有转述", "有反证", "证据冲突", "没找到依据"];
  const items = (Array.isArray(r.items) ? r.items : []).map((x) => ({ k: Number(x && x.k), stance: STANCES.includes(x && x.stance) ? x.stance : "无关", note: String((x && x.note) || "").slice(0, 60) }))
    .filter((x) => x.k >= 1 && x.k <= evidence.length)
    .map((x) => ({ ...x, title: evidence[x.k - 1].title || "", url: evidence[x.k - 1].url || "", source: evidence[x.k - 1].source || "", badge: evidence[x.k - 1].author_badge || "" }));
  return { verdict: VERDICTS.includes(r.verdict) ? r.verdict : "没找到依据", summary: String(r.summary || "").slice(0, 100), better: String(r.better || "").slice(0, 100), items };
}

// “换个语气再测”：只改语气、不改论点和论据的改写，用来演示“语气骗不了体检”
export const RETONE = {
  calm: "把下面这段文字改写得语气平静、克制、礼貌：删掉辱骂、嘲讽、感叹和情绪词，但每一个论点、论据、例子、数字和结论都必须保留，不能新增或删除任何观点，不能加入新的证据或来源，也不能把绝对的说法改得更谨慎。",
  // 2026-12-02：原来的“可以加入感叹”太温和，长文改完常只到“中性”。按体检对“激动”的定义（情绪强烈外露、大量感叹和反问）写得更明确；仍然不许骂人、不许改论证
  hot: "把下面这段文字改写成情绪强烈外露的激动语气，像在评论区里激动地争论一样：大部分句子改成感叹句或反问句，多用口语化的强烈情绪词（气死了、离谱、受够了、凭什么……），表达对现象和对立观点的不满、着急或痛心；但不要辱骂或攻击任何具体的人或人群。每一个论点、论据、例子、数字和结论都必须保留，不能新增或删除任何观点，不能加入新的证据，也不能把说法改得更绝对。"
};
export function buildRetonePrompt(kind, text) {
  return (RETONE[kind] || RETONE.calm) + "\n只输出改写后的正文，不要任何说明。\n\n正文：\n" + String(text).slice(0, 6000);
}
