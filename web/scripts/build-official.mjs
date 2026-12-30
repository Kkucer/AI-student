import {execFileSync} from "node:child_process";
import {copyFile,cp,mkdir,rm,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {join} from "node:path";

// Isolate the hosted relay from the desktop app, local settings and development builds.
const root=fileURLToPath(new URL("../",import.meta.url));
const stage=join(root,".official-service");
await rm(stage,{recursive:true,force:true});
await mkdir(stage);
for(const route of ["whyboard","exam-paper","exam-work","atlas/import","learning-review","tutor/settings/official"]){
  const path=join("app/api",route);
  await mkdir(join(stage,path),{recursive:true});
  await copyFile(join(root,path,"route.ts"),join(stage,path,"route.ts"));
}
await cp(join(root,"lib"),join(stage,"lib"),{recursive:true,filter:path=>!path.split("/").at(-1).startsWith(".")});
for(const file of ["package.json","whyboard.config.ts"])await copyFile(join(root,file),join(stage,file));
await writeFile(join(stage,"tsconfig.json"),JSON.stringify({
  extends:"../tsconfig.json",compilerOptions:{paths:{"@/*":["./*"]}},
  include:["app/**/*.ts","next-env.d.ts",".next/types/**/*.ts"],exclude:["node_modules"],
}));
await writeFile(join(stage,"next.config.mjs"),`import {fileURLToPath} from "node:url";
export default {
  outputFileTracingRoot:fileURLToPath(new URL("../",import.meta.url)),
  poweredByHeader:false,compress:false,images:{unoptimized:true},
};\n`);
// No provider credentials or personal environment files are needed to compile routes.
execFileSync(process.execPath,[join(root,"node_modules/next/dist/bin/next"),"build","--webpack"],{
  cwd:stage,stdio:"inherit",env:{PATH:process.env.PATH,HOME:stage,NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"},
});
