import { fixText, fixSelectedText } from './fixer.js';

const MODULE = 'bilingual_fixer';
const DEFAULTS = Object.freeze({
    selectionFix: true,   // 选中文字后显示"修正"按钮（手动）
    autoFix: false,       // 自动修正 AI 回复
    fixUser: false,       // 自动模式下是否也修正我发送的消息
    notify: false,        // 自动修正后是否弹提示
});

function getSettings() {
    const { extensionSettings } = SillyTavern.getContext();
    if (!extensionSettings[MODULE]) extensionSettings[MODULE] = {};
    const s = extensionSettings[MODULE];
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (s[k] === undefined) s[k] = v;
    }
    return s;
}
function save() { SillyTavern.getContext().saveSettingsDebounced(); }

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
    const { text, count } = fixText(msg.mes);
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

/** 设置面板里的按钮：修正整条/整个聊天 */
async function fixRange(from, to) {
    const ctx = SillyTavern.getContext();
    let total = 0;
    for (let i = from; i <= to; i++) {
        const msg = ctx.chat[i];
        if (!msg || typeof msg.mes !== 'string' || msg.is_system) continue;
        const { text, count } = fixText(msg.mes);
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

        const { text: fixed, count } = fixSelectedText(msg.mes, text);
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
          <small class="bf-hint">用法：在聊天里长按/拖选一句对白，旁边会出现按钮，点击即可只修这一句。<br>目标格式：<code>"Original (*译文*)"</code> 与 <code>*Original* (*译文*)</code></small>
        </div>
      </div>
    </div>`;
    $('#extensions_settings2').append(html);

    const bind = (sel, key) => $(sel).prop('checked', s[key]).on('change', function () {
        s[key] = this.checked;
        save();
        if (key === 'selectionFix' && !this.checked) hideButton();
    });
    bind('#bf_selection', 'selectionFix');
    bind('#bf_auto', 'autoFix');
    bind('#bf_fix_user', 'fixUser');
    bind('#bf_notify', 'notify');

    $('#bf_fix_last').on('click', async () => {
        const len = SillyTavern.getContext().chat.length;
        if (len) await fixRange(len - 1, len - 1);
    });
    $('#bf_fix_all').on('click', async () => {
        const len = SillyTavern.getContext().chat.length;
        if (len) await fixRange(0, len - 1);
    });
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
