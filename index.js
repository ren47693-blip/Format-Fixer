import {
    fixText, fixSelectedText, validateRule,
    DEFAULT_DIALOGUE_TEMPLATE, DEFAULT_THOUGHT_TEMPLATE,
} from './fixer.js';

const MODULE = 'bilingual_fixer';
const DEFAULTS = Object.freeze({
    selectionFix: true,   // 选中文字后显示"修正"按钮（手动）
    autoFix: false,       // 自动修正 AI 回复
    fixUser: false,       // 自动模式下是否也修正我发送的消息
    notify: false,        // 自动修正后是否弹提示
    builtin: true,        // 启用内置规则
    foreignGuard: true,   // 原文必须含外文字母（防止误伤普通中文对白 + 括号动作）
    dialogueTemplate: DEFAULT_DIALOGUE_TEMPLATE,
    thoughtTemplate: DEFAULT_THOUGHT_TEMPLATE,
    customRules: [],      // [{ enabled, name, find, replace }]
});

function getSettings() {
    const { extensionSettings } = SillyTavern.getContext();
    if (!extensionSettings[MODULE]) extensionSettings[MODULE] = {};
    const s = extensionSettings[MODULE];
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (s[k] === undefined) s[k] = Array.isArray(v) ? [] : v;
    }
    return s;
}
function save() { SillyTavern.getContext().saveSettingsDebounced(); }

/** 传给 fixer 的选项 */
function fixOpts() {
    const s = getSettings();
    return {
        builtin: s.builtin,
        foreignGuard: s.foreignGuard,
        dialogueTemplate: s.dialogueTemplate,
        thoughtTemplate: s.thoughtTemplate,
        customRules: s.customRules,
    };
}

/** 写回消息（同步当前 swipe，避免左右滑动后改动丢失） */
function commit(msg, newText) {
    msg.mes = newText;
    if (Array.isArray(msg.swipes) && Number.isInteger(msg.swipe_id)) {
        msg.swipes[msg.swipe_id] = newText;
    }
}

/** 把已渲染的消息刷新到界面 */
function refreshBlock(messageId) {
    const ctx = SillyTavern.getContext();
    if (typeof ctx.updateMessageBlock !== 'function') return;
    if (!$(`#chat .mes[mesid="${messageId}"]`).length) return;
    ctx.updateMessageBlock(messageId, ctx.chat[messageId]);
}

/* ===================== 自动模式（默认关闭） ===================== */

function autoFixMessage(messageId) {
    const ctx = SillyTavern.getContext();
    const msg = ctx.chat?.[messageId];
    if (!msg || typeof msg.mes !== 'string' || msg.is_system) return 0;
    if (msg.is_user && !getSettings().fixUser) return 0;
    const { text, count } = fixText(msg.mes, null, fixOpts());
    if (!count) return 0;
    commit(msg, text);
    return count;
}

function onReceived(messageId) {
    if (!getSettings().autoFix) return;
    try { autoFixMessage(messageId); } catch (e) { console.error('[Bilingual Fixer]', e); }
}

async function onRendered(messageId) {
    if (!getSettings().autoFix) return;
    try {
        const n = autoFixMessage(messageId);
        if (!n) return;
        refreshBlock(messageId);
        await SillyTavern.getContext().saveChat();
        if (getSettings().notify) toastr.info(`已修正 ${n} 处双语格式`, 'Bilingual Fixer');
    } catch (e) { console.error('[Bilingual Fixer]', e); }
}

/** 设置面板里的按钮：修正最后一条 / 整个聊天 */
async function fixRange(from, to) {
    const ctx = SillyTavern.getContext();
    let total = 0;
    for (let i = from; i <= to; i++) {
        const msg = ctx.chat[i];
        if (!msg || typeof msg.mes !== 'string' || msg.is_system) continue;
        const { text, count } = fixText(msg.mes, null, fixOpts());
        if (count) { commit(msg, text); total += count; refreshBlock(i); }
    }
    if (total) await ctx.saveChat();
    toastr[total ? 'success' : 'info'](total ? `已修正 ${total} 处` : '没有需要修正的内容', 'Bilingual Fixer');
}

/* ===================== 手动模式：选中文字 → 点按钮 ===================== */

let pending = null;      // { id, text } 弹出按钮时记下的选区，点击时直接用（点按钮可能让选区消失）
let showTimer = null;
let btnActive = false;   // 正在按按钮时，不要因为选区变化把按钮藏掉

function getSelectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const mesText = el?.closest?.('#chat .mes_text');   // 选区必须在同一条消息正文内
    if (!mesText) return null;
    const id = Number(mesText.closest('.mes')?.getAttribute('mesid'));
    if (!Number.isInteger(id)) return null;
    return { id, text, rect: range.getBoundingClientRect() };
}

function hideButton() { $('#bf_float_btn').hide(); }

function updateButton() {
    if (!getSettings().selectionFix) { hideButton(); return; }
    const info = getSelectionInfo();
    if (!info) { if (!btnActive) hideButton(); return; }

    pending = { id: info.id, text: info.text };
    const btn = $('#bf_float_btn').show();
    const bw = btn.outerWidth() || 120;
    const bh = btn.outerHeight() || 36;
    const r = info.rect;
    let left = r.left + r.width / 2 - bw / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - bw - 8));
    // 默认放在选区下方（手机系统菜单通常在上方）；下方放不下就放上方
    let top = r.bottom + 12;
    if (top + bh > window.innerHeight - 8) top = Math.max(8, r.top - bh - 12);
    btn.css({ left: `${left}px`, top: `${top}px` });
}

function scheduleUpdate() {
    clearTimeout(showTimer);
    showTimer = setTimeout(updateButton, 250);
}

async function runSelectionFix() {
    if (!pending) return;
    const { id, text } = pending;
    pending = null;            // 防止 touchend + click 重复触发
    btnActive = false;
    hideButton();
    window.getSelection()?.removeAllRanges();

    try {
        const ctx = SillyTavern.getContext();
        const msg = ctx.chat?.[id];
        if (!msg || typeof msg.mes !== 'string' || msg.is_system) return;

        const { text: fixed, count } = fixSelectedText(msg.mes, text, fixOpts());
        if (!count) {
            toastr.info('选中的内容里没有找到需要修正的双语格式', 'Bilingual Fixer');
            return;
        }
        commit(msg, fixed);
        refreshBlock(id);
        await ctx.saveChat();
        toastr.success(`已修正 ${count} 处`, 'Bilingual Fixer');
    } catch (e) {
        console.error('[Bilingual Fixer]', e);
        toastr.error('修正失败，详情见控制台', 'Bilingual Fixer');
    }
}

function buildFloatButton() {
    $('body').append(
        '<div id="bf_float_btn" title="修正选中的双语格式"><i class="fa-solid fa-wand-magic-sparkles"></i> 修正对白</div>',
    );
    $('#bf_float_btn')
        .on('mousedown', (e) => { e.preventDefault(); btnActive = true; })   // 阻止点击时选区被清掉
        .on('touchstart', () => { btnActive = true; })
        .on('mouseleave touchcancel', () => { btnActive = false; })
        .on('click', (e) => { e.preventDefault(); runSelectionFix(); })
        .on('touchend', (e) => { e.preventDefault(); runSelectionFix(); });   // 手机：preventDefault 会取消随后的 click，不会重复

    document.addEventListener('selectionchange', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);
    $('#chat').on('scroll', scheduleUpdate);
}

/* ===================== 设置面板 ===================== */

const SAMPLE = [
    '"I trust you are keeping yourself out of trouble?" (我相信你让自己远离麻烦了？)',
    '"Adequate,"（"凑合。"）',
    '"Adequate," *(凑合。)*',
    '"Adequate," [凑合。]',
    '*Why is he here?*（他为什么在这里？）',
    '"唔该晒 (谢谢)"',
    '她说："你好，今天天气不错。"',
].join('\n');

// 供"添加示例规则"使用：译文写在下一行
const EXAMPLE_RULE = {
    enabled: true,
    name: '示例：译文在下一行',
    find: '/"([^"\\n]+)"\\n[ \\t]*\\(([^)\\n]+)\\)/',
    replace: '"$1 (*$2*)"',
};

function runTest() {
    const input = String($('#bf_test_in').val() ?? '');
    const { text, count } = fixText(input, null, fixOpts());
    $('#bf_test_out').text(text);
    $('#bf_test_count').text(input ? `共修正 ${count} 处` : '');
}

function renderRules() {
    const s = getSettings();
    const box = $('#bf_rules').empty();
    if (!s.customRules.length) box.append('<small class="bf-hint">还没有自定义规则。</small>');

    s.customRules.forEach((r, i) => {
        const row = $(`
          <div class="bf-rule">
            <div class="bf-rule-top">
              <input type="checkbox" class="bf-r-en" title="启用">
              <input type="text" class="text_pole bf-r-name" placeholder="规则名称（可选）">
              <div class="menu_button bf-r-del fa-solid fa-trash-can" title="删除这条规则"></div>
            </div>
            <input type="text" class="text_pole bf-r-find" placeholder="查找（正则），例：/\\[\\[(.+?)\\|(.+?)\\]\\]/">
            <input type="text" class="text_pole bf-r-rep" placeholder='替换为，可用 $1 $2，例："$1 (*$2*)"'>
            <small class="bf-r-err"></small>
          </div>`);
        row.find('.bf-r-en').prop('checked', r.enabled !== false);
        row.find('.bf-r-name').val(r.name ?? '');
        row.find('.bf-r-find').val(r.find ?? '');
        row.find('.bf-r-rep').val(r.replace ?? '');

        const showErr = () => {
            const e = r.find ? validateRule(r.find) : null;
            row.find('.bf-r-err').text(e ? `正则有误：${e}` : '');
        };
        showErr();

        row.find('.bf-r-en').on('change', function () { r.enabled = this.checked; save(); runTest(); });
        row.find('.bf-r-name').on('input', function () { r.name = this.value; save(); });
        row.find('.bf-r-find').on('input', function () { r.find = this.value; save(); showErr(); runTest(); });
        row.find('.bf-r-rep').on('input', function () { r.replace = this.value; save(); runTest(); });
        row.find('.bf-r-del').on('click', () => { s.customRules.splice(i, 1); save(); renderRules(); runTest(); });
        box.append(row);
    });
}

function exportRules() {
    const s = getSettings();
    const json = JSON.stringify({
        bilingualFixerRules: 1,
        rules: s.customRules.map(({ enabled, name, find, replace }) => ({ enabled, name, find, replace })),
    }, null, 2);
    $('#bf_io').val(json).show();
    $('#bf_io_apply').hide();
    navigator.clipboard?.writeText(json).then(
        () => toastr.success('规则已复制到剪贴板', 'Bilingual Fixer'),
        () => toastr.info('请手动复制下面文本框里的内容', 'Bilingual Fixer'),
    );
}

function importRules() {
    const s = getSettings();
    try {
        const data = JSON.parse(String($('#bf_io').val()));
        const list = Array.isArray(data) ? data : data.rules;
        if (!Array.isArray(list)) throw new Error('找不到 rules 数组');
        let n = 0;
        for (const r of list) {
            if (r && typeof r.find === 'string') {
                s.customRules.push({
                    enabled: r.enabled !== false,
                    name: String(r.name ?? ''),
                    find: r.find,
                    replace: String(r.replace ?? ''),
                });
                n++;
            }
        }
        save(); renderRules(); runTest();
        $('#bf_io').hide().val(''); $('#bf_io_apply').hide();
        toastr.success(`已导入 ${n} 条规则`, 'Bilingual Fixer');
    } catch (e) {
        toastr.error(`导入失败：${e.message}`, 'Bilingual Fixer');
    }
}

function buildSettingsUI() {
    const s = getSettings();
    const html = `
    <div class="bilingual-fixer-settings">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>双语格式修正 Bilingual Fixer</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <label class="checkbox_label"><input type="checkbox" id="bf_selection"><span>选中文字后显示「修正对白」按钮（手动）</span></label>
          <label class="checkbox_label"><input type="checkbox" id="bf_auto"><span>自动修正 AI 回复</span></label>
          <label class="checkbox_label"><input type="checkbox" id="bf_fix_user"><span>自动模式下也修正我发送的消息</span></label>
          <label class="checkbox_label"><input type="checkbox" id="bf_notify"><span>自动修正后弹出提示</span></label>
          <div class="bf-buttons">
            <div id="bf_fix_last" class="menu_button">修正最后一条</div>
            <div id="bf_fix_all" class="menu_button">修正整个聊天</div>
          </div>
          <small class="bf-hint">用法：在聊天里长按/拖选一句对白，旁边会出现按钮，点击即可只修这一句。</small>

          <hr>
          <b>输出格式</b>
          <small class="bf-hint">用 <code>{orig}</code> 代表原文、<code>{tr}</code> 代表译文，两者都要有。</small>
          <label class="bf-label">对白</label>
          <input type="text" class="text_pole" id="bf_tpl_dialogue">
          <label class="bf-label">内心独白</label>
          <input type="text" class="text_pole" id="bf_tpl_thought">
          <div class="menu_button" id="bf_tpl_reset">恢复默认格式</div>

          <hr>
          <b>识别设置</b>
          <label class="checkbox_label"><input type="checkbox" id="bf_builtin"><span>启用内置规则</span></label>
          <label class="checkbox_label"><input type="checkbox" id="bf_guard"><span>原文必须含外文字母（防误伤中文对白 + 括号动作）</span></label>
          <small class="bf-hint">粤语等「用汉字写的外语」请关闭上一项，否则不会被识别。</small>

          <hr>
          <b>自定义规则</b>
          <small class="bf-hint">遇到内置规则没覆盖的写法，在这里加一条。自定义规则优先于内置规则，作用于整条消息（代码块除外）。</small>
          <div id="bf_rules"></div>
          <div class="bf-buttons">
            <div id="bf_rule_add" class="menu_button">＋ 添加规则</div>
            <div id="bf_rule_example" class="menu_button">＋ 添加示例规则</div>
            <div id="bf_rule_export" class="menu_button">导出</div>
            <div id="bf_rule_import" class="menu_button">导入</div>
          </div>
          <textarea id="bf_io" class="text_pole textarea_compact" rows="6" style="display:none" placeholder="在这里粘贴规则 JSON"></textarea>
          <div id="bf_io_apply" class="menu_button" style="display:none">确认导入</div>

          <hr>
          <b>测试</b>
          <small class="bf-hint">改规则时在这里实时看效果（不会改动聊天）。</small>
          <textarea id="bf_test_in" class="text_pole textarea_compact" rows="6"></textarea>
          <small id="bf_test_count" class="bf-hint"></small>
          <pre id="bf_test_out" class="bf-test-out"></pre>
        </div>
      </div>
    </div>`;
    $('#extensions_settings2').append(html);

    const bind = (sel, key, after) => $(sel).prop('checked', s[key]).on('change', function () {
        s[key] = this.checked; save(); after?.(this.checked);
    });
    bind('#bf_selection', 'selectionFix', (on) => { if (!on) hideButton(); });
    bind('#bf_auto', 'autoFix');
    bind('#bf_fix_user', 'fixUser');
    bind('#bf_notify', 'notify');
    bind('#bf_builtin', 'builtin', runTest);
    bind('#bf_guard', 'foreignGuard', runTest);

    const bindText = (sel, key) => $(sel).val(s[key]).on('input', function () { s[key] = this.value; save(); runTest(); });
    bindText('#bf_tpl_dialogue', 'dialogueTemplate');
    bindText('#bf_tpl_thought', 'thoughtTemplate');
    $('#bf_tpl_reset').on('click', () => {
        s.dialogueTemplate = DEFAULT_DIALOGUE_TEMPLATE;
        s.thoughtTemplate = DEFAULT_THOUGHT_TEMPLATE;
        $('#bf_tpl_dialogue').val(s.dialogueTemplate);
        $('#bf_tpl_thought').val(s.thoughtTemplate);
        save(); runTest();
    });

    $('#bf_rule_add').on('click', () => {
        s.customRules.push({ enabled: true, name: '', find: '', replace: '' });
        save(); renderRules();
    });
    $('#bf_rule_example').on('click', () => {
        s.customRules.push({ ...EXAMPLE_RULE });
        save(); renderRules(); runTest();
    });
    $('#bf_rule_export').on('click', exportRules);
    $('#bf_rule_import').on('click', () => { $('#bf_io').val('').show(); $('#bf_io_apply').show(); });
    $('#bf_io_apply').on('click', importRules);

    $('#bf_test_in').val(SAMPLE).on('input', runTest);

    $('#bf_fix_last').on('click', async () => {
        const len = SillyTavern.getContext().chat.length;
        if (len) await fixRange(len - 1, len - 1);
    });
    $('#bf_fix_all').on('click', async () => {
        const len = SillyTavern.getContext().chat.length;
        if (len) await fixRange(0, len - 1);
    });

    renderRules();
    runTest();
}

jQuery(() => {
    const { eventSource, eventTypes } = SillyTavern.getContext();
    buildSettingsUI();
    buildFloatButton();
    // 自动模式：渲染前先改数据（不会闪烁）；渲染后再兜底一次（swipe / 其他来源）
    eventSource.on(eventTypes.MESSAGE_RECEIVED, onReceived);
    eventSource.on(eventTypes.CHARACTER_MESSAGE_RENDERED, onRendered);
    eventSource.on(eventTypes.USER_MESSAGE_RENDERED, onRendered);
    console.log('[Bilingual Fixer] loaded');
});
