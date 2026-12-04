// 纯函数：把各种错版双语对白/内心独白规范成固定格式
//   对白:     "Original text (*简体中文翻译*)"
//   内心独白: *Original text* (*简体中文翻译*)

const OQ = '"“「『';          // 开引号
const CQ = '"”」』';          // 关引号
const SP = '[ \\t]*';         // 只匹配空格/Tab，不吃换行
// 翻译必须含至少一个汉字，避免把 "Hello." (smiling) 这种英文括号误判成翻译
const TR = '((?=[^()（）*]*[\\u3400-\\u9fff])[^()（）*]+?)';
const TR_OPEN = `[${OQ}‘]?`;
const TR_CLOSE = `[${CQ}’]?`;
const PAREN_OPEN = `[（(]${SP}\\*{0,2}${SP}${TR_OPEN}${SP}`;
const PAREN_CLOSE = `${SP}${TR_CLOSE}${SP}\\*{0,2}${SP}[）)]`;

const DIALOGUE = new RegExp(
    `[${OQ}]${SP}([^${OQ}${CQ}]+?)${SP}[${CQ}]?${SP}` +
    PAREN_OPEN + TR + PAREN_CLOSE + `(?:${SP}[${CQ}])?`,   // 括号后的引号（连同前面的空格）整体可选，避免吞掉后文空格
    'g',
);

const THOUGHT = new RegExp(
    `\\*([^*\\n"“”]+?)\\*${SP}` + PAREN_OPEN + TR + PAREN_CLOSE,
    'g',
);

const RULES = [
    [THOUGHT, (o, t) => `*${o.trim()}* (*${t.trim()}*)`],
    [DIALOGUE, (o, t) => `"${o.trim()} (*${t.trim()}*)"`],
];

/** 在原文里找出所有需要处理的对白/独白（带位置），跳过 ``` 代码块，去掉互相重叠的 */
function collect(text) {
    const fences = [...text.matchAll(/```[\s\S]*?```/g)].map(m => [m.index, m.index + m[0].length]);
    const touchesFence = (s, e) => fences.some(([a, b]) => s < b && e > a);

    const found = [];
    for (const [re, build] of RULES) {
        for (const m of text.matchAll(re)) {
            const start = m.index;
            const end = start + m[0].length;
            if (touchesFence(start, end)) continue;
            found.push({ start, end, raw: m[0], rep: build(m[1], m[2]) });
        }
    }
    found.sort((a, b) => a.start - b.start || b.end - a.end);

    const result = [];
    let lastEnd = -1;
    for (const f of found) {
        if (f.start >= lastEnd) { result.push(f); lastEnd = f.end; }
    }
    return result;
}

/**
 * 修正整段文本。
 * @param {string} text
 * @param {(m: {start:number, end:number, raw:string}) => boolean} [shouldFix]
 *        可选：只修正返回 true 的匹配（用于"只修选中的"）
 * @returns {{ text: string, count: number }}
 */
export function fixText(text, shouldFix) {
    if (typeof text !== 'string' || !text) return { text, count: 0 };
    let out = '';
    let pos = 0;
    let count = 0;
    for (const f of collect(text)) {
        if (shouldFix && !shouldFix(f)) continue;
        out += text.slice(pos, f.start) + f.rep;
        pos = f.end;
        if (f.rep !== f.raw) count++;   // 已经正确的不算"修正"
    }
    return { text: out + text.slice(pos), count };
}

const STRIP = /[\s*"“”「」『』‘’'()（）]/;

/** 去掉空白、星号、引号、括号，只留"内容本身" */
export function normalizeCore(s) {
    return Array.from(String(s)).filter(ch => !STRIP.test(ch)).join('');
}

/**
 * 只修正"与选中文字有重叠"的对白/独白。
 * 界面上选中的文字没有 * 号，所以先把两边都"去符号"，在原文里找到选中内容的精确位置，
 * 再修所有与这段位置有重叠的对白（选到一半也算）。
 * 找不到精确位置时（例如宏被替换过）退回到"互相包含"的判断。
 *
 * @param {string} rawText 消息原文（含 * 和引号）
 * @param {string} selectedText 界面上选中的文字
 */
export function fixSelectedText(rawText, selectedText) {
    const sel = normalizeCore(selectedText);
    if (sel.length < 2) return { text: rawText, count: 0 };

    // 原文去符号后的字符串，以及每个字符在原文中的位置
    let norm = '';
    const map = [];
    for (let i = 0; i < rawText.length; i++) {
        if (!STRIP.test(rawText[i])) { norm += rawText[i]; map.push(i); }
    }

    const ranges = [];
    for (let from = 0; ;) {
        const idx = norm.indexOf(sel, from);
        if (idx < 0) break;
        ranges.push([map[idx], map[idx + sel.length - 1] + 1]);
        from = idx + sel.length;
    }

    if (ranges.length) {
        return fixText(rawText, f => ranges.some(([a, b]) => f.start < b && f.end > a));
    }
    return fixText(rawText, (f) => {
        const core = normalizeCore(f.raw);
        return core.includes(sel) || sel.includes(core);
    });
}
