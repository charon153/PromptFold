'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'engine.js'),'utf8');
const sandbox = vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
vm.runInContext(source,sandbox,{timeout:2500});
const {detect,generate} = sandbox.PromptEngine;
const toolRequest = '开发一个应用，把口语化的文字转换为优质的 Prompt\n无需语音识别，只接受文本输入';
const python = '我想用 Python 做个批量重命名图片的小工具，别覆盖原文件，先给我看看改名效果';
const db = '明天要考数据库了，帮我搞懂 B+ 树和哈希索引的区别，举个例子';
const cases = [
  [toolRequest,'code',/只接受文字输入/,/无需语音/,/Prompt/],
  [python,'code',/Python/,/不要覆盖原文件/,/执行前先预览/,/重名/],
  [db,'study',/B\+ 树/,/哈希索引/,/等值查询/,/范围查询/],
  ['帮我给老师写封请假邮件，别太正式，语气诚恳','writing',/语气诚恳/,/不要太正式/],
  ['嗯就是，我想要一个个人简历，投互联网实习，比较偏向后端，语言java','writing',/互联网实习/,/后端/,/Java/],
  ['我今晚特别累想让我的舍友帮我带饭，怎么说','writing',/舍友/,/带饭/,/措辞/],
  ['买电脑，预算5500，能带动3A，别太重','analysis',/5500/,/3A/,/不要太重/],
  ['帮我查下杭州天气','general',/杭州/,/预报/,/时间/],
  ['请扮演咖啡师的角色，告诉我如何冲手冲咖啡？','general',/咖啡师/,/手冲/,/器具/],
  ['Write me a Chrome extension that copies the current page title.','code',/Chrome extension/,/current page title/],
  ['写个视频脚本，介绍怎么把自己的应用做成软件','writing',/脚本/,/应用/],
  ['给 AI 写个绘图 prompt，主题是未来城市夜景','image',/未来城市夜景/,/图像生成/],
  ['帮我写一段给 AI 生成图片的 prompt，画一只小猫，水墨画风格','image',/水墨画/,/小猫/],
  ['帮我画一张赛博朋克城市夜景，霓虹灯，16:9，不要文字','image',/霓虹灯/,/16:9/,/不要文字/],
  ['写一篇800字，不对，改成500字的作文','writing',/500字/],
  ['请设计一份关于数据库系统的复习计划','study',/复习计划/],
  ['帮我解释一下核函数是什么','study',/核函数/],
  ['我正在复习数据库，帮我写一份复习计划','study',/复习计划/],
  ['给我解释明白 Python 的闭包，最好通俗一点','study',/Python/,/闭包/],
  ['我写代码老是报错怎么办','code',/报错/,/触发条件/],
  ['用 Excel 分析销售数据，看看哪个产品最受欢迎，帮我做个图表','analysis',/Excel/,/图表/],
  ['帮我写小红书文案，推广一款桌游，别太硬广','writing',/桌游/,/不要太硬广/],
  ['我需要完成一篇关于室内定位系统的论文，请给我一份大纲，不要正文','writing',/大纲/,/不要正文/],
  ['先别做程序，给我讲讲设计思路','code',/别做程序/,/思路/],
  ['写一个能自动翻译网页的脚本','code',/网页/,/脚本/],
  ['我想去杭州玩三天，帮我规划一下行程，预算1000','analysis',/杭州/,/预算1000/],
  ['我需要一个3天的旅行计划，针对北京，预算3000元，不想太累','analysis',/3天/,/不想太累/,/3000元/],
  ['排个下周的健身计划，每天半小时，不跑步','general',/健身计划/,/不跑步/],
  ['帮我在 Python 和 Java 里选一个，怎么选','analysis',/Python/,/Java/],
  ['帮我写一个英文自我介绍，面试用，1分钟，语言口语化','writing',/1分钟/],
  ['帮我把下面一段话翻译成英文：我想让你不要改变我的意思，谢谢。','writing',/我想让你不要改变我的意思，谢谢。/],
  ['把这句话“嗯...请帮我，呃 ”翻译为英文。','writing',/“嗯\.\.\.请帮我，呃 ”/],
  ['翻译这句话，Hello, world!','writing',/Hello, world!/],
  ['按要求写一下 SQL，统计每天销售额，按天汇总，结果只要 SQL，不需要解释','code',/按天汇总/,/只要 SQL/,/不需要解释/],
  ['帮我看看这段 Python 有什么问题','code',/Python/,/触发条件/],
  ['写个脚本，给文件名加前缀 “Hello, world!” ，不要覆盖已有文件','code',/“Hello, world!”/,/不要覆盖已有文件/],
  ['帮我把这段文案润色一下，标题要保留《醉翁亭记》，语气不要太夸张','writing',/《醉翁亭记》/,/不要太夸张/],
  ['我想写个程序，支持 C++17，最多 1,024 字节，打印 “OK, no!”','code',/C\+\+17/,/1,024 字节/,/“OK, no!”/],
  ['把会议笔记转成一条 prompt','general',/prompt/],
  ['Translate this: Please use a file named sample.js','writing',/Please use a file named sample\.js/],
  ['Draw a photo of a blue mug on a dark background.','image',/blue mug/],
  ['Explain how SQL joins work','study',/SQL/],
  ['Compare laptops for a $1,200 budget.','analysis',/\$1,200/]
];
let failures=0;
function test(name,run) {
  try { run(); }
  catch(error) { failures++;console.error(name+'\n'+error.message); }
}
for (const [text,scene,...checks] of cases) test(text,()=>{
  assert.equal(detect(text),scene);
  const answers = ['short','standard','detailed'].map(depth=>generate({text,scene:'auto',depth}));
  const [short,standard,detailed]=answers;
  assert.ok(short.length < standard.length && standard.length < detailed.length);
  assert.equal(standard,generate({text}));
  assert.equal(standard,generate({text,scene}));
  for(const expected of checks) assert.match(standard,expected);
  for(const answer of answers) {
    assert.ok(answer.trim());
    assert.doesNotMatch(answer,/undefined|[。\n]。|请请|\uE000|\uE001|^\s*就是。|^嗯/);
  }
});
const verbatim = [
 '\x60\x60\x60python\n# 我想要，不改注释\ndef run(x):\n    print("你好吗，嗯？")\n\x60\x60\x60',
 '一、我需要，帮我看看。\n二、别改 2,500.00，Hello！\n3. XYZ',
 '你好！——请，帮我看看，谢谢。 啊……\n\n“我想做个小工具。”',
 'Z:\\Fixtures\\Sample Data\\a,b.txt',
 '\x60\x60\x60json\n{"prompt": "不要改这个，请帮我", "hello": 1234, "field": false}\n\x60\x60\x60',
 '# 例子\n\n- a\n- b\n- c\n',
 'if (v < 0) return "No";\r\nconsole.log("1234");',
 '## 第一节\n'+'相同内容，标点不要改。'.repeat(3000),
 '</textarea><img src=x onerror=alert(1)>',
 '请帮我格式化，原文中的这句话不应删除，谢谢。'
];
for(const sample of verbatim) test('body '+sample.slice(0,25),()=>{
 const result = generate({text:'请分析以下原文：\n'+sample});
 assert.ok(result.includes(sample.trim()),'verbatim source changed');
});
test('context and depth',()=>{
  const extra='输出只要 JSON，必须保留“变量名_2”\n数值为 123.45';
  for (const depth of ['short','standard','detailed']) {
    const result=generate({text:db,context:extra,depth});
    assert.ok(result.includes(extra));
  }
});
test('literal, no explanation and unit corrections',()=>{
  assert.doesNotMatch(generate({text:'请写一篇800字，不对，改成500字的作文'}),/800/);
  assert.doesNotMatch(generate({text:'写代码，不需要解释，只给代码'}),/启动方法|示例/);
  assert.doesNotMatch(generate({text:'复习 B+ 树和哈希索引，别举例子'}),/同一张表|用一个例子/);
  assert.match(generate({text:'文件保存在 Z:\\Fixtures\\data\\my file.txt，不改路径'}),/Z:\\Fixtures\\data\\my file\.txt/);
  assert.match(generate({text:'保留链接 https://example.org/a-b?foo=123&bar=4，不要改'}),/https:\/\/example\.org\/a-b\?foo=123&bar=4/);
});
test('edge cases',()=>{
  assert.equal(detect(null),'general');
  assert.equal(generate({text:'   '}),'');
  assert.ok(generate({text:'🙂'}).trim().length);
  assert.ok(generate({text:'   ',context:'做个问答程序'}).trim().length);
  const opaque='a'.repeat(80000)+'，123#，不改 4.7';
  assert.ok(generate({text:opaque}).startsWith(opaque));
  for (const s of ['code','study','analysis','general','image','writing']) assert.ok(generate({text:'说个故事',scene:s}).length);
});
if (failures) process.exitCode=1;
console.log(cases.length+' intent cases (three depths), '+verbatim.length+' verbatim bodies, context, numerical corrections and boundary checks. Failures: '+failures);
