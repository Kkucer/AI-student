import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

// Match Next's server-only condition, using the repository's installed TypeScript compiler.
const require = createRequire(import.meta.url);
require.extensions[".ts"] = (loaded, filename) => {
  const resolve = loaded.require.bind(loaded);
  loaded.require = name => name === "server-only" ? {} : resolve(name);
  loaded._compile(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const {parseListening}=require("../lib/whyboard/listen.ts");
const {pausePoint}=require("../lib/whyboard/pause.ts");

// Reference cases for a judgment *after* a complete thought, not a quota of
// interruptions. Test the local acceptance rules without spending a model call.
const cases=[
  ["交换积分与极限","$f_n$ 逐点趋于零，所以积分也趋于零。","gap",
    "如果尖峰变得越来越窄，怎样保证峰下的面积也趋于零？","试着同时改变峰的宽度和高度。"],
  ["一致收敛","每个固定的 $x$ 都能选到合适的 $N$，因此是一致收敛。","gap",
    "选定误差后，你的 $N$ 能同时对整个区间的点生效吗？","把选择两个变量的顺序写出来。"],
  ["瑞利商","我把矩阵的特征向量当作一组正交基来展开。","condition",
    "去掉实对称条件，对不同特征值的特征向量还能作同样的正交分解吗？","试一个非对角的二阶上三角矩阵。"],
  ["条件期望","两者的协方差为零，因此它们独立。","condition",
    "让 $X$ 在原点两侧对称分布，取 $Y=X^2$，协方差能检测到这层依赖吗？","先算一个有界对称分布的三阶矩。"],
  ["变分法","我对变分中的速度项分部积分，然后把端点项去掉了。","condition",
    "若终点位置允许自由变化，分部积分得到的边界项还能直接消去吗？","写出末端允许的变分。"],
  ["拉格朗日力学","固定端点时我得到 $\\frac{d}{dt}\\frac{\\partial L}{\\partial\\dot q}=\\frac{\\partial L}{\\partial q}$。","bridge",
    "若 $L$ 不显含 $q$，左端的哪个量会沿着轨道保持不变？","看哪一项的全导数消失。"],
  ["量子力学","我把态写成了这个厄米算符的归一化正交本征基的线性组合。","bridge",
    "对其中一个本征值，把态投影到它的整个本征子空间，投影的模平方对应什么？","考虑同一个本征值有多组基向量的情形。"],
  ["向量场","球面与椭球面用高斯定律求通量时，我都先检查面内总电荷。","method",
    "让曲面连续变形时，两次计算共有的哪个条件能使通量保持不变？","想象一个点电荷恰好穿过曲面。"],
  ["傅里叶级数","算正弦系数时积掉了其他项，算特征向量展开系数时也先做内积。","method",
    "这两个内积都能只留下一个系数，它们利用了基底的什么共同性质？","试写两个不同基向量之间的内积。"],
  ["热传导","热方程中我做了分部积分，端点温度固定为零时边界项消失，换到绝热端也消失。","method",
    "这两种边界条件分别使边界乘积中的哪个因子消失？","保留端点项，暂时别代入条件。"],
];

for(const [topic,text,reason,question,hint] of cases){
  const request={source:"model",action:"listen",topic,text};
  const response={decision:"ask",reason,quote:text,question,hint,summary:""};
  test(topic+" · 保留有具体对象的"+reason+"追问，拒绝漏题、复问和脱离讲稿的追问",()=>{
    const check=(patch={},context={})=>parseListening({...response,...patch},{...request,...context}).kind;
    assert.equal(check(),"challenge",topic);
    assert.equal(check({hint:"正确答案就是题干里那个量。"}),"quiet");
    assert.equal(check({quote:"学生没有写过这句话。"}),"quiet");
    assert.equal(check({question:"假装我什么都不知道，你能从头讲一遍"+topic+"吗？"}),"quiet");
    assert.equal(check({question:"请解释"+topic+"的条件，并证明这个结论？"}),"quiet");
    assert.equal(check({},{previous:["你觉得"+question]}),"quiet");
    assert.equal(check({},{focus:{question,quote:text}}),"quiet");
    assert.equal(check({},{recent:"我接下来想换一种证明方法。"}),"quiet");
  });
}
test("防止近义复问，但不同的符号和边界条件值得分别讨论",()=>{
  const prompt={decision:"ask",reason:"condition",quote:"先把极限放进积分号。",hint:"试着画出函数图像。"};
  const context={topic:"控制收敛",text:prompt.quote,previous:["若去掉统一的可积上界，交换次序还成立吗？"]};
  const check=(question,previous=context.previous)=>parseListening({...prompt,question},{...context,previous}).kind;
  assert.equal(check("如果拿掉统一的可积上界，交换次序仍然成立吗？"),"quiet");
  assert.equal(check("区间端点改为 $a=1$，这一段估计还成立吗？",["区间端点改为 $a=0$，这一段估计还成立吗？"]),"challenge");
  assert.equal(check("只知道几乎处处收敛，能控制积分误差吗？"),"challenge");
});
test("没写完的公式或过渡语不触发自动追问",()=>{
  const text="在闭区间上取每个函数的上确界，把误差控制写成一个与自变量无关的表达式，";
  for(const suffix of ["因此\n\n","接下来\n\n","$a_n < \\delta。\n\n","$$\n\\int f_n\n\n","代入下式：\n\n"]){
    assert.equal(pausePoint("",text+suffix),false);
  }
  assert.ok(pausePoint("",text+"最后再考察这个上界的极限。"));
});
