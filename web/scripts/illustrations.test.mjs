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
const {illustrations,stretch,uniformError,oscillator,trialPath,action,normalizedFlux}=require("../lib/whyboard/illustrations.ts");

test("仅为相关课程推荐交互示例，问题中的主题优先并去重",()=>{
  assert.deepEqual(illustrations("推导重心运动定理","用动量定理消去内力"),[]);
  assert.deepEqual(illustrations("高斯消元法","矩阵逆的求法"),[]);
  assert.deepEqual(illustrations("欧拉–拉格朗日方程","路径变分法与简谐振子相空间").map(v=>v.key),["action","phase"]);
  assert.deepEqual(illustrations("电场高斯定律","高斯面与电通量").map(v=>v.key),["flux"]);
  assert.deepEqual(illustrations("特征向量和一致收敛","逐点收敛和一致收敛").map(v=>v.key),["matrix","convergence"]);
});
test("对角伸缩保留两条轴，恒等变换保留任意方向",()=>{
  assert.ok(stretch(90,1.8).parallel && stretch(180,.5).parallel);
  assert.ok(stretch(40,1).parallel && !stretch(40,1.1).parallel);
  for(let angle=0;angle<=180;angle+=5)assert.ok(Math.abs(stretch(angle,2).ty-Math.sin(angle*Math.PI/180))<1e-10);
});
test("幂函数的最坏误差取决于上界，在 1 的左邻域始终可接近 1",()=>{
  assert.equal(uniformError(100,1),1);
  assert.ok(uniformError(100,.99)>0 && uniformError(100,.99)<uniformError(50,.99));
  assert.equal(uniformError(3,.5),.125);
});
test("相点沿能量等值线运动，试探路径两端固定，驻值在零扰动处",()=>{
  for(let i=0;i<=360;i+=5){
    for(const omega of [.4,1,1.4,2])assert.ok(Math.abs(oscillator(i,omega).energy-omega**2/2)<1e-12);
    const shift=(i-180)/360;
    assert.equal(trialPath(0,shift),0);
    assert.ok(Math.abs(trialPath(1,shift)-1)<1e-12);
    assert.equal(action(shift),action(-shift));
    assert.ok(shift===0 ? action(shift)===.5 : action(shift)>action(0));
  }
});
test("高斯面上的点电荷须单独处理",()=>{
  for(const d of [-1,1])assert.equal(normalizedFlux(d),undefined);
  assert.equal(normalizedFlux(.95),1);
  assert.equal(normalizedFlux(-1.05),0);
});
