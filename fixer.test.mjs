import { fixText, fixSelectedText, validateRule } from '../fixer.js';

let fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) { fail++; console.log('FAIL', name, JSON.stringify({ got, want })); }
  else console.log('PASS', name);
};

/* ---------- 内置规则：输入 → 期望（null = 保持不变）。同时检查幂等 ---------- */
const cases = [
  ['Arthur smiled, "I trust you are keeping yourself out of trouble?" (我相信你让自己远离麻烦了？)',
   'Arthur smiled, "I trust you are keeping yourself out of trouble? (*我相信你让自己远离麻烦了？*)"'],
  ['He sighed. "Again,"（"再来一次。"）', 'He sighed. "Again, (*再来一次。*)"'],
  ['"Adequate,"（"凑合。"）', '"Adequate, (*凑合。*)"'],
  ['Maria pointed at the menu,"Have you tried the \'pizza\' here? (*你尝过这里的\'披萨\'吗？*)"', null],
  ['她说："你好，今天天气不错。"', null],
  ['“Hello there.” （你好。）', '"Hello there. (*你好。*)"'],
  ['*Why is he here?*（他为什么在这里？）', '*Why is he here?* (*他为什么在这里？*)'],
  ['*Already fine* (*已经正确*)', null],
  ['Lee 低声说，"Mm goi (*谢谢*)"', null],
  ['"Hello." (你好。)\n"Bye." (再见。)', '"Hello. (*你好。*)"\n"Bye. (*再见。*)"'],
  // 新增变体
  ['"Adequate," *(凑合。)*', '"Adequate, (*凑合。*)"'],
  ['"Adequate," **（凑合。）**', '"Adequate, (*凑合。*)"'],
  ['"Adequate," [凑合。]', '"Adequate, (*凑合。*)"'],
  ['"Adequate," 【凑合。】', '"Adequate, (*凑合。*)"'],
  ['＂Adequate,＂（凑合。）', '"Adequate, (*凑合。*)"'],
  ['«Bonjour» (你好)', '"Bonjour (*你好*)"'],
  ['*Adequate. (凑合。)*', '*Adequate.* (*凑合。*)'],
  ['"Hi" (你好)*he smiled*', '"Hi (*你好*)"*he smiled*'],     // 不能吞掉后面的星号
  // 防误伤
  ['"Hello." (smiling)', null],
  ['**Name** (注释)', null],
  ['```\n"Hi" (你好)\n```', null],
  ['"Hi" (你好) and then "Bye"（再见）', '"Hi (*你好*)" and then "Bye (*再见*)"'],
  ['"你好" (开玩笑的)', null],                   // 纯中文对白 + 括号动作：外文保护默认开启
  ['*他笑了*（开玩笑的）', null],
  ['"Adequate,"\n(凑合。)', null],              // 括号在下一行：不乱改（可用自定义规则处理）
  ['"Hi." *waves* (挥手)', '"Hi." *waves* (*挥手*)'],   // 外文斜体+中文翻译，本来就该转；关键是前一句的结尾引号没被误当成开头
];
for (const [input, expected] of cases) {
  const { text } = fixText(input);
  const want = expected ?? input;
  check(JSON.stringify(input).slice(0, 48), text, want);
  check('  idempotent', fixText(text).text, text);
}

/* ---------- 外文保护关闭：粤语等"用汉字写的外语" ---------- */
check('guard off: 粤语',
  fixText('"唔該晒 (谢谢)"', null, { foreignGuard: false }).text, '"唔該晒 (*谢谢*)"');
check('guard off: 上一句的结尾引号不会被当成开头',
  fixText('"Adequate,"\n(凑合。)', null, { foreignGuard: false }).text, '"Adequate,"\n(凑合。)');

/* ---------- 自定义输出模板 ---------- */
const tplOpts = { dialogueTemplate: '"{orig}" (*{tr}*)', thoughtTemplate: '*{orig}* ({tr})' };
check('template dialogue', fixText('"Hi" （你好）', null, tplOpts).text, '"Hi" (*你好*)');
check('template thought', fixText('*Why?* （为什么）', null, tplOpts).text, '*Why?* (为什么)');
check('template idempotent', fixText('"Hi" (*你好*)', null, tplOpts).text, '"Hi" (*你好*)');
check('bad template -> default', fixText('"Hi" (你好)', null, { dialogueTemplate: 'oops' }).text, '"Hi (*你好*)"');

/* ---------- 自定义规则 ---------- */
const custom = [{ enabled: true, find: '/\\[\\[(.+?)\\|(.+?)\\]\\]/', replace: '"$1 (*$2*)"' }];
check('custom basic', fixText('He said [[Hi|你好]] softly.', null, { customRules: custom }).text, 'He said "Hi (*你好*)" softly.');
check('custom no slashes', fixText('X [[Hi|你好]]', null, { customRules: [{ find: '\\[\\[(.+?)\\|(.+?)\\]\\]', replace: '"$1 (*$2*)"' }] }).text, 'X "Hi (*你好*)"');
check('custom disabled', fixText('[[Hi|你好]]', null, { customRules: [{ ...custom[0], enabled: false }] }).text, '[[Hi|你好]]');
check('custom invalid skipped', fixText('"Hi" (你好)', null, { customRules: [{ enabled: true, find: '([', replace: 'x' }] }).text, '"Hi (*你好*)"');
check('validateRule ok', validateRule('/a(b)/g'), null);
check('validateRule bad', typeof validateRule('/a(b/'), 'string');
const nl = [{ enabled: true, find: '"([^"\\n]+)"\\n[ \\t]*\\(([^)\\n]+)\\)', replace: '"$1 (*$2*)"' }];
check('custom: 括号在下一行', fixText('"Adequate,"\n(凑合。)\nnext', null, { customRules: nl }).text, '"Adequate, (*凑合。*)"\nnext');
check('custom wins over builtin',
  fixText('"Hi" (你好)', null, { customRules: [{ enabled: true, find: '"Hi" \\(你好\\)', replace: 'CUSTOM' }] }).text, 'CUSTOM');
check('builtin off', fixText('"Hi" (你好)', null, { builtin: false }).text, '"Hi" (你好)');
check('custom in code fence ignored', fixText('```\n[[Hi|你好]]\n```', null, { customRules: custom }).text, '```\n[[Hi|你好]]\n```');

/* ---------- 选中修正（selected = 界面上渲染后的文字：无 *） ---------- */
const sel = [
  ['"Hi" (你好)\n"Bye" (再见)', 'Bye', '"Hi" (你好)\n"Bye (*再见*)"'],
  ['"Hi" (你好)\n"Bye" (再见)', '"Hi" (你好)', '"Hi (*你好*)"\n"Bye" (再见)'],
  ['"Hi" (你好)\n"Bye" (再见)', 'Hi" (你好)\n"Bye', '"Hi (*你好*)"\n"Bye (*再见*)"'],
  ['*Why is he here?*（他为什么在这里？）', 'Why is he here?', '*Why is he here?* (*他为什么在这里？*)'],
  ['"Hi" (你好)', '再见', '"Hi" (你好)'],
  ['"Hi" (你好)', 'H', '"Hi" (你好)'],
  ['"Hi" (你好) 旁白 "Bye" (再见)', '旁白', '"Hi" (你好) 旁白 "Bye" (再见)'],
  ['"Adequate," *(凑合。)*\n"Bye" (再见)', 'Adequate, (凑合。)', '"Adequate, (*凑合。*)"\n"Bye" (再见)'],
];
for (const [raw, selected, want] of sel) check('select ' + JSON.stringify(selected), fixSelectedText(raw, selected).text, want);
check('select + custom rule',
  fixSelectedText('[[Hi|你好]] and [[Bye|再见]]', 'Bye', { customRules: custom }).text, '[[Hi|你好]] and "Bye (*再见*)"');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exit(fail ? 1 : 0);
