import assert from "node:assert/strict";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright-core";

const base=new URL(process.env.WHYBOARD_URL || "http://127.0.0.1:3306");
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const shots=process.env.WHYBOARD_SHOTS;
const browser=await chromium.launch({channel:"chrome",chromiumSandbox:true});
const temp=await mkdtemp(join(tmpdir(),"whyboard-test-"));
const root=join(temp,"2026-PHY1");
const hold=Promise.withResolvers();
try{
  const dirs=["assignment-07","assignment-10","assignment-2","assignment-01"];
  for(const folder of dirs)await mkdir(join(root,folder),{recursive:true});
  for(let i=0;i<79;i++)await writeFile(join(root,dirs[i%4],`lecture-${i}.txt`),"力矩描述力对物体的转动作用，与力臂有关。");
  for(let i=0;i<5;i++)await writeFile(join(root,`skip-${i}.unsupported`),"跳过");
  const page=await browser.newPage({baseURL:base.origin,reducedMotion:"reduce",viewport:{width:1440,height:900}});
  const calls=[];
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base.origin)return route.abort();
    if(url.pathname==="/api/tutor/settings")return route.fulfill({json:{configured:true,model:"mock",scope:"local",provider:"openai"}});
    if(url.pathname==="/api/atlas/import"){
      const {name}=route.request().postDataJSON();calls.push(name);
      if(calls.length===2)await hold.promise;
      if(calls.length===5)return route.fulfill({status:502,json:{message:"模拟单份失败"}});
      return route.fulfill({json:{topics:[],links:[]}}).catch(()=>{});
    }
    return url.pathname.startsWith("/api/")?route.abort():route.continue();
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  await page.goto("/map");await button("导入学习资料").click();
  const panel=page.locator("#ka-import-panel");
  await panel.locator("input[webkitdirectory]").setInputFiles(root);
  await panel.getByText(/当前第 2 份：assignment-01\/lecture-7.txt/).waitFor();
  assert.equal(calls[0],"2026-PHY1/assignment-01/lecture-3.txt");
  await panel.getByText("共 84 个文件 · 可处理 79 份").waitFor();
  await panel.getByText("目录进度 · 4 个目录").waitFor();
  const folders=await panel.locator(".ka-folders div summary").allTextContents();
  assert.deepEqual(folders.map(s=>s.split(" ")[0]),[dirs[3],dirs[2],dirs[0],dirs[1]]);
  await panel.getByText("格式不支持，跳过 5 个文件").click();
  await panel.getByText("2026-PHY1/skip-4.unsupported").waitFor();
  if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:join(shots,"folder.png")});}
  await button("停止导入").click();await button("继续导入剩余 78 份").waitFor();hold.resolve();
  await button("继续导入剩余 78 份").click();await button("仅重试失败文件").waitFor();
  assert.equal(calls.length,80);assert.equal(new Set(calls).size,79);assert.equal(calls[1],calls[2]);
  await button("仅重试失败文件").click();await panel.getByText("已处理完毕，图谱未改动。").waitFor();
  assert.equal(calls.length,81);assert.equal(calls.at(-1),calls[4]);
  await panel.getByText(/79 \/ 79 份文件已处理/).waitFor();
  console.log("PASS 4 个子目录、79 份逐一提取、5 个不支持的文件、自然排序、中途停止后继续和仅重试失败项");
}finally{hold.resolve();await browser.close();await rm(temp,{recursive:true,force:true});}
