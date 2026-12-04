import { fixText, fixSelectedText } from '../fixer.js';

const cases = [
  ['Arthur smiled, "I trust you are keeping yourself out of trouble?" (我相信你让自己远离麻烦了？)',
   'Arthur smiled, "I trust you are keeping yourself out of trouble? (*我相信你让自己远离麻烦了？*)"'],
  ['He sighed. "Again,"（"再来一次。"）', 'He sighed. "Again, (*再来一次。*)"'],
  ['Maria pointed at the menu,"Have you tried the \'pizza\' here? (*你尝过这里的\'披萨\'吗？*)"', null],
  ['她说："你好，今天天气不错。"', null],
  ['“Hello there.” （你好。）', '"Hello there. (*你好。*)"'],
  ['*Why is he here?*（他为什么在这里？）', '*Why is he here?* (*他为什么在这里？*)'],
  ['*Already fine* (*已经正确*)', null],
  ['Lee 低声说，"Mm goi (*谢谢*)"', null],
  ['"Hello." (你好。)\n"Bye." (再见。)', '"Hello. (*你好。*)"\n"Bye. (*再见。*)"'],
  // 防误伤
  ['"Hello." (smiling)', null],
  ['**Name** (注释)', null],
  ['```\n"Hi" (你好)\n```', null],
  ['"Hi" (你好) and then "Bye"（再见）', '"Hi (*你好*)" and then "Bye (*再见*)"'],
];

let fail = 0;
for (const [input, expected] of cases) {
  const { text } = fixText(input);
  const again = fixText(text).text;
  const want = expected ?? input;
  const ok = text === want && again === text;
  if (!ok) { fail++; console.log('FAIL', JSON.stringify({ input, got: text, want })); }
  else console.log('PASS', JSON.stringify(text));
}

// ---------- 选中修正（selected 是界面上渲染后的文字：无 *，可能带引号）----------
const selCases = [
  // [raw, selected, expected]
  ['"Hi" (你好)\n"Bye" (再见)', 'Bye', '"Hi" (你好)\n"Bye (*再见*)"'],               // 只选第二句，只修第二句
  ['"Hi" (你好)\n"Bye" (再见)', '"Hi" (你好)', '"Hi (*你好*)"\n"Bye" (再见)'],         // 带引号带括号整句选中
  ['"Hi" (你好)\n"Bye" (再见)', 'Hi" (你好)\n"Bye', '"Hi (*你好*)"\n"Bye (*再见*)"'],  // 跨两句，两句都修
  ['*Why is he here?*（他为什么在这里？）', 'Why is he here?', '*Why is he here?* (*他为什么在这里？*)'], // 渲染后无 *
  ['"Hi" (你好)', '再见', '"Hi" (你好)'],                                          // 选了不相关的文字，不改
  ['"Hi" (你好)', 'H', '"Hi" (你好)'],                                             // 选区太短，不改
  ['"Hi" (你好) 旁白 "Bye" (再见)', '旁白', '"Hi" (你好) 旁白 "Bye" (再见)'],         // 只选旁白，不改
];
for (const [raw, selected, expected] of selCases) {
  const { text } = fixSelectedText(raw, selected);
  const ok = text === expected;
  if (!ok) { fail++; console.log('FAIL(select)', JSON.stringify({ raw, selected, got: text, want: expected })); }
  else console.log('PASS(select)', JSON.stringify(text));
}
console.log(fail ? `${fail} FAILED` : 'ALL PASSED (含幂等性)');
process.exit(fail ? 1 : 0);
