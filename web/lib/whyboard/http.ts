import "server-only";
import { applicationOrigin } from "../account-server";
import { bodyFailure } from "../bounded-body";
import { readStudyJson, requireVision } from "./study-images-server";
import { loadStudySession } from "../tutor-credential-server";
import { sharedRedactions } from "../shared-model-server";
import { requestStructuredModel } from "../tutor-provider-server";
import { supportsModelImages, targetIdentity } from "../tutor-provider";
import { isMaterialRecognitionPng } from "../material-upload-server";
import { askLocal, checkLocal } from "./local";
import { askLocalConcept, gradeLocal } from "./concepts";
import { previewCollector } from "./preview-server";
import { streamType, type OnAgent, type OnPreview, type OnProgress } from "./stream";
import { failure, streamResponse } from "./stream-server";
import { ModelBoard } from "./model";
import { InvalidModelOutput } from "./model-protocol";
import { ModelProviderError } from "../tutor-provider-server";
import { BoardError, parseBoardRequest } from "./validation";

const cache = globalThis as typeof globalThis & { whyboardTeachingBoardV2?: ModelBoard };
const board = cache.whyboardTeachingBoardV2 ??= new ModelBoard();
// Refresh methods on a development reload while keeping live learning sessions.
if (process.env.NODE_ENV === "development" && !(board instanceof ModelBoard)) Object.setPrototypeOf(board, ModelBoard.prototype);
const services = { loadSession: loadStudySession, invoke: requestStructuredModel, board };
function json(value: object, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

/** Local requests exit before loading credentials (including account/auth network reads). */
export async function handleBoardPost(request: Request, dependencies = services) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({ message: "请提交 JSON 格式的学习请求。" }, 415);
  const origin = request.headers.get("origin");
  const sameOrigin = origin === applicationOrigin(request);
  if ((origin !== null && !sameOrigin) || request.headers.get("sec-fetch-site") === "cross-site") return json({ message: "请在当前学习页内操作。" }, 403);
  let input: unknown;
  try { input = await readStudyJson(request, 1_000_000, sameOrigin ? undefined : 0); }
  catch (error) { return bodyFailure(error, "请求不是有效的 JSON。", "学习请求过长，请缩短内容。"); }
  try {
    const turn = parseBoardRequest(input);
    if (turn.source !== "model") {
      if (turn.action === "prepare") return json({message:"请在设置中连接模型，再准备本次学习。"}, 409);
      if (turn.action === "respond") return json({message:"请连接模型后再核对文字回答。"}, 409);
      if (turn.action === "start") return json({message:"请在设置中连接模型，再开始学习。"}, 409);
      if (turn.action === "check") return json(checkLocal(turn));
      if (turn.action === "conceptAsk") return json(askLocalConcept(turn));
      if (turn.action === "grade") return json(gradeLocal(turn));
      return json(askLocal(turn));
    }
    if (!sameOrigin) return json({ message: "请在当前学习页内使用模型。" }, 403);
    const crop=turn.action==="reading" && turn.mode==="annotate" && turn.cropPng;
    if(crop){
      const bytes=Buffer.from(crop,"base64");
      if(bytes.toString("base64")!==crop || !isMaterialRecognitionPng(bytes) || bytes.readUInt32BE(8)!==13 ||
        !bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082","hex")) || !bytes.includes("IDAT")){
        return json({message:"框选图无效，请重新框选。"},400);
      }
    }
    const session = await dependencies.loadSession(request, input);
    if (session instanceof Response) return session;
    if (!session) return json({ code:"connection-required", message: "请先在设置中连接模型，再继续学习。" }, 409);
    const { owner, credential } = session;
    if ("materials" in turn && turn.materials?.some(item=>item.image)) requireVision(credential);
    if(crop && !supportsModelImages(credential.provider,credential.model))return json({message:"当前模型不支持看图。请在设置中切换视觉模型，或取消附图。"},409);
    const parallel=turn.action==="prepare" && turn.stage==="atlas" && turn.planId.startsWith("parallel-");
    const execute=(signal:AbortSignal,preview?:OnPreview,progress?:OnProgress,agent?:OnAgent)=>{
      let started=false;
      let attempts=0;
      const secrets=[credential.apiKey,...sharedRedactions(credential)];
      if(turn.memory && turn.memory.length>=20)secrets.push(turn.memory);
      const lectureOnly=turn.action==="start" && request.headers.get("x-whyboard-lesson")==="split";
      return dependencies.board.run(turn,{owner,provider:targetIdentity(credential),model:credential.model,subscription:!!credential.chatgpt,lectureOnly},async call=>{
        let onText;
        const lesson=turn.action==="start" && call.name==="whyboard_start";
        if(lesson && attempts++>0)progress?.("retry");
        if(preview && ((lesson && !turn.hidePreview) || parallel || call.name==="whyboard_ask" || call.name==="whyboard_concept_ask")){
          // A format retry is a new document. Never concatenate it with the old draft.
          if(started)preview({title:"",body:""});
          onText=previewCollector(lesson,secrets,value=>{
            if(parallel && value.body.length>100)return;
            started=true;preview(value);
          },
            lesson && turn.autoFlow ? {onPractice:()=>progress?.("practice")} : undefined);
        }
        // Practice-first flows still stream upstream, without revealing the answer.
        if(lectureOnly && lesson && turn.hidePreview)onText=()=>{};
        const raw=await dependencies.invoke(credential,onText ? {...call,onText,onDelivery:lesson && !turn.hidePreview ? progress : undefined} : call);
        const encoded=JSON.stringify(raw);
        if(secrets.some(secret=>encoded?.includes(JSON.stringify(secret).slice(1,-1))))throw new BoardError(502,"模型返回了无法显示的内容，请重新提交。");
        // Some gateways return the helper's entire response in one packet.
        if(parallel && preview && !started && encoded)previewCollector(false,secrets,value=>{
          if(value.body.length<=100)preview(value);
        })(encoded);
        return raw;
      },signal,request.headers.get("x-whyboard-agents")==="parallel" ? agent : undefined);
    };
    if((parallel || ["start","ask","conceptAsk"].includes(turn.action)) && request.headers.get("accept")?.includes(streamType)){
      return streamResponse(request,execute);
    }
    return json(await execute(request.signal));
  } catch(error){
    const {message,code,status}=failure(error);
    if ((input as {action?:unknown} | null)?.action==="inspectOcr" && (error instanceof InvalidModelOutput ||
        (error instanceof ModelProviderError && ["invalid-output","truncated"].includes(error.code)))) {
      return json({message,code:"ocr-check-invalid"},status);
    }
    return json({message,code},status);
  }
}
