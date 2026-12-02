// 不靠模型、可以直接数出来的指标。同一段文字永远数出同样的结果，用来给模型的判断做对照。
// 词表是人工列的，故意保守：宁可少数，不乱数。改词表只改这一个文件。
const SOFT = /不一定|未必|不完全|并非所有|不是所有|不见得|不绝对|不必然/g;   // 这些词里带“一定”“所有”，但意思是留余地，先单独拿出来
const ABSOLUTE = /所有|全部|一切|任何|永远|从来|从不|绝对|一定|必然|必须|肯定|毫无|根本|唯一|统统|全都|无一|百分之百|100\s*[%％]|没有人|每个人都|人人都|谁都/g;
const HEDGE = /可能|也许|或许|大概|大约|往往|通常|一般来说|多数|大多|部分|有些|有时|我觉得|我认为|我感觉|个人(?:经验|看法|感受|认为|觉得|观点)|在我看来|就我|据我|仅供参考|因人而异|不代表/g;
// “是不是反问”要靠理解，数不出来；这里只数标点：以感叹号或问号结尾的句子
const LOUD = /[!！?？][”"’'）)」』]*\s*$/;
const SOURCE = /《[^》]{2,}》|\[\d+\]|https?:\/\/|据[^，。；]{2,14}(?:统计|报道|数据|调查|研究|显示)|(?:研究|报告|数据|调查|论文)(?:显示|表明|发现|指出)|来源[:：]|出自/g;

const hits = (s, re) => s.match(re) || [];
export function facts(sents) {
  const out = { n: sents.length, absolute: 0, hedge: 0, loud: 0, source: 0, words: { absolute: [], hedge: [], source: [] }, at: { absolute: [], hedge: [], loud: [], source: [] } };
  sents.forEach((raw, k) => {
    const soft = hits(raw, SOFT), s = raw.replace(SOFT, "□");
    const a = hits(s, ABSOLUTE), h = [...soft, ...hits(s, HEDGE)], src = hits(raw, SOURCE);
    if (a.length) { out.absolute += a.length; out.at.absolute.push(k + 1); out.words.absolute.push(...a); }
    if (h.length) { out.hedge += h.length; out.at.hedge.push(k + 1); out.words.hedge.push(...h); }
    if (src.length) { out.source += src.length; out.at.source.push(k + 1); out.words.source.push(...src.map((x) => x.slice(0, 12))); }
    if (LOUD.test(raw)) { out.loud++; out.at.loud.push(k + 1); }
  });
  for (const key of Object.keys(out.words)) out.words[key] = [...new Set(out.words[key])].slice(0, 12);
  return out;
}
