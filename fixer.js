// 纯函数：把各种错版双语对白/内心独白规范成固定格式（无酒馆依赖，可单独测试）
//   默认对白:     "Original text (*简体中文翻译*)"
//   默认内心独白: *Original text* (*简体中文翻译*)

export const DEFAULT_DIALOGUE_TEMPLATE = '"{orig} (*{tr}*)"';
export const DEFAULT_THOUGHT_TEMPLATE = '*{orig}* (*{tr}*)';

const OQ = '"“„‟＂「『«';        // 开引号
const CQ = '"”‟＂」』»';         // 关引号
const SP = '[ \\t]*';            // 只匹配空格/Tab，不吃换行
const OPENB = '[（(\\[【]';       // 翻译的左括号：( （ [ 【
const CLOSEB = '[）)\\]】]';      // 翻译的右括号
const TR_CHARS = '[^()（）\\[\\]【】*]';
// 翻译必须含至少一个汉字，避免把 "Hello." (smiling) 这种英文括号误判成翻译
const TR = `((?=${TR_CHARS}*[\\u3400-\\u9fff])${TR_CHARS}+?)`;
const TR_OPEN = `[${OQ}‘]?`;
const TR_CLOSE = `[${CQ}’]?`;
// "外文字母"：拉丁/希腊/西里尔/阿拉伯/泰文/假名/谚文
const LETTER = 'A-Za-z\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF\\u0590-\\u06FF\\u0E00-\\u0E7F\\u3040-\\u30FF\\uAC00-\\uD7AF';
// 不开"外文保护"时，原文至少要有一个"像字"的字符（防止把上一句的结尾引号当成开头引号）
const WORD = '[^\\s*"“”「」『』‘’\'()（）\\[\\]【】.,;:!?…，。！？、；：—-]';

const cache = new Map();

/** 按"是否开启外文保护"生成内置规则（带缓存） */
function builtinRules(foreignGuard) {
    const key = foreignGuard ? 1 : 0;
    if (cache.has(key)) return cache.get(key);

    const need = foreignGuard ? `[${LETTER}]` : WORD;
    const origD = `((?!\\s)(?=[^${OQ}${CQ}]*?${need})[^${OQ}${CQ}]+?)`;   // 开头引号后不能直接是空白：避免把上一句的结尾引号当成开头
    const origT = `((?=[^*\\n]*?${need})[^*\\n"“”]+?)`;
    const origTin = `((?=[^*\\n]*?${need})[^*\\n"“”()（）\\[\\]【】]+?)`;

    const parenOpen = `${OPENB}${SP}\\*{0,2}${SP}${TR_OPEN}${SP}`;
    const parenClose = `${SP}${TR_CLOSE}${SP}\\*{0,2}${SP}${CLOSEB}`;

    const rules = [
        // "原文" (译文) / "原文"（"译文"）/ "原文 (译文)" / "原文" [译文] …
        { kind: 'dialogue', re: new RegExp(
            `[${OQ}]${origD}${SP}[${CQ}]?${SP}` + parenOpen + TR + parenClose + `(?:${SP}[${CQ}])?`, 'g') },
        // "原文" *(译文)*   括号外面套了星号
        { kind: 'dialogue', re: new RegExp(
            `[${OQ}]${origD}${SP}[${CQ}]?${SP}\\*{1,2}${SP}${OPENB}${SP}${TR_OPEN}${SP}` +
            TR + `${SP}${TR_CLOSE}${SP}${CLOSEB}${SP}\\*{1,2}(?:${SP}[${CQ}])?`, 'g') },
        // *原文* (译文)
        { kind: 'thought', re: new RegExp(`\\*${origT}\\*${SP}` + parenOpen + TR + parenClose, 'g') },
        // *原文 (译文)*   译文写在星号里面
        { kind: 'thought', re: new RegExp(
            `\\*${origTin}${SP}${OPENB}${SP}${TR_OPEN}${SP}` + TR + `${SP}${TR_CLOSE}${SP}${CLOSEB}${SP}\\*`, 'g') },
    ];
    cache.set(key, rules);
    return rules;
}

function applyTemplate(tpl, orig, tr) {
    return tpl.replace(/\{orig\}|\{tr\}/g, m => (m === '{orig}' ? orig : tr));
}
const safeTemplate = (t, def) => (typeof t === 'string' && t.includes('{orig}') && t.includes('{tr}') ? t : def);

/* ---------- 自定义规则 ---------- */

/** 支持 /pattern/flags 或直接写 pattern；一律强制加 g */
export function parseFind(find) {
    const m = String(find).match(/^\/([\s\S]+)\/([a-z]*)$/);
    const src = m ? m[1] : String(find);
    let flags = m ? m[2] : '';
    if (!flags.includes('g')) flags += 'g';
    return new RegExp(src, flags);
}

/** 返回错误信息；没问题返回 null */
export function validateRule(find) {
    try { parseFind(find); return null; } catch (e) { return String(e.message || e); }
}

/** 展开替换串：$1 $& $<name> $$ 以及 \n */
function expand(tpl, m) {
    return String(tpl)
        .replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (_, k) => {
            if (k === '$') return '$';
            if (k === '&') return m[0];
            if (k[0] === '<') return m.groups?.[k.slice(1, -1)] ?? '';
            return m[Number(k)] ?? '';
        })
        .replace(/\\n/g, '\n');
}

/* ---------- 主流程 ---------- */

/**
 * 在原文里找出所有需要处理的片段（带位置）。
 * 自定义规则优先于内置规则；片段之间互不重叠；``` 代码块内不处理。
 */
function collect(text, options) {
    const fences = [...text.matchAll(/```[\s\S]*?```/g)].map(m => [m.index, m.index + m[0].length]);
    const touchesFence = (s, e) => fences.some(([a, b]) => s < b && e > a);

    const accepted = [];
    const overlaps = (s, e) => accepted.some(a => s < a.end && e > a.start);
    const accept = (cands) => {
        cands.sort((a, b) => a.start - b.start || b.end - a.end);
        for (const c of cands) if (!overlaps(c.start, c.end)) accepted.push(c);
    };

    // 1) 自定义规则
    const custom = [];
    for (const rule of options.customRules ?? []) {
        if (!rule || rule.enabled === false || !rule.find) continue;
        let re;
        try { re = parseFind(rule.find); } catch { continue; }
        for (const m of text.matchAll(re)) {
            if (!m[0]) continue;
            const start = m.index, end = start + m[0].length;
            if (touchesFence(start, end)) continue;
            custom.push({ start, end, raw: m[0], rep: expand(rule.replace ?? '', m) });
        }
    }
    accept(custom);

    // 2) 内置规则
    if (options.builtin !== false) {
        const dTpl = safeTemplate(options.dialogueTemplate, DEFAULT_DIALOGUE_TEMPLATE);
        const tTpl = safeTemplate(options.thoughtTemplate, DEFAULT_THOUGHT_TEMPLATE);
        const built = [];
        for (const { kind, re } of builtinRules(options.foreignGuard !== false)) {
            for (const m of text.matchAll(re)) {
                const start = m.index, end = start + m[0].length;
                if (touchesFence(start, end)) continue;
                const tpl = kind === 'dialogue' ? dTpl : tTpl;
                built.push({ start, end, raw: m[0], rep: applyTemplate(tpl, m[1].trim(), m[2].trim()) });
            }
        }
        accept(built);
    }

    return accepted.sort((a, b) => a.start - b.start);
}

/**
 * 修正整段文本。
 * @param {string} text
 * @param {(m: {start:number, end:number, raw:string}) => boolean} [shouldFix] 只修返回 true 的片段
 * @param {object} [options]
 *   builtin(默认true) foreignGuard(默认true) dialogueTemplate thoughtTemplate customRules[{enabled,find,replace}]
 * @returns {{ text: string, count: number }}
 */
export function fixText(text, shouldFix, options = {}) {
    if (typeof text !== 'string' || !text) return { text, count: 0 };
    let out = '';
    let pos = 0;
    let count = 0;
    for (const f of collect(text, options)) {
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
 * 只修正"与选中文字有重叠"的片段。
 * 界面上选中的文字没有 * 号，所以先把两边都"去符号"，在原文里找到选中内容的精确位置，
 * 再修所有与这段位置有重叠的片段（选到一半也算）。
 * 找不到精确位置时（例如宏被替换过）退回到"互相包含"的判断。
 */
export function fixSelectedText(rawText, selectedText, options = {}) {
    const sel = normalizeCore(selectedText);
    if (sel.length < 2) return { text: rawText, count: 0 };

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
        return fixText(rawText, f => ranges.some(([a, b]) => f.start < b && f.end > a), options);
    }
    return fixText(rawText, (f) => {
        const core = normalizeCore(f.raw);
        return core.includes(sel) || sel.includes(core);
    }, options);
}
