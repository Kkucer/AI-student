import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const dir = fileURLToPath(new URL(".", import.meta.url));
// Only bring across the five domain handlers. No Next, personal vault, OS,
// ChatGPT auth, arbitrary URL gateway, or application environment files.
const result = await build({
  absWorkingDir:dir, entryPoints:["worker.mjs"], outfile:"dist/worker.mjs",
  platform:"neutral", target:"es2022", format:"esm", bundle:true, minify:true,
  external:["node:crypto","node:buffer","cloudflare:workers"],
  define:{"process.env.NODE_ENV":'"production"'},
  banner:{js:'import { Buffer } from "node:buffer";'},
  metafile:true,
  plugins:[{name:"study-runtime",setup(b) {
    b.onResolve({filter:/^(server-only|.*\/(account|tutor-credential|custom-model|chatgpt|shared-model)-server)$/}, args => ({
      path:resolve(dir,"runtime.mjs"), sideEffects:args.path!=="server-only",
    }));
  }}],
});
for (const path of Object.keys(result.metafile.inputs)) {
  if (path.includes("/") && !path.startsWith("../../web/lib/") && !path.endsWith("/node_modules/katex/dist/katex.mjs"))
    throw Error("Unexpected dependency: "+path);
}
console.log("Worker gzip bytes:",gzipSync(readFileSync(resolve(dir,"dist/worker.mjs"))).length);
