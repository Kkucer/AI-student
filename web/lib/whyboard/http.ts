import "server-only";
import { applicationOrigin } from "../account-server";
import { bodyFailure, readBoundedJson } from "../bounded-body";
import { loadTutorCredentialSession } from "../tutor-credential-server";
import { ModelProviderError, requestStructuredModel } from "../tutor-provider-server";
import { askLocal, checkLocal } from "./local";
import { askLocalConcept, gradeLocal } from "./concepts";
import { ModelBoard } from "./model";
import { BoardError, parseBoardRequest } from "./validation";

const cache = globalThis as typeof globalThis & { whyboardTeachingBoardV2?: ModelBoard };
const board = cache.whyboardTeachingBoardV2 ??= new ModelBoard();
// Refresh methods on a development reload while keeping live learning sessions.
if (process.env.NODE_ENV === "development" && !(board instanceof ModelBoard)) Object.setPrototypeOf(board, ModelBoard.prototype);
const services = { loadSession: loadTutorCredentialSession, invoke: requestStructuredModel, board };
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
  try { input = (await readBoundedJson(request, 1_000_000)).value; }
  catch (error) { return bodyFailure(error, "请求不是有效的 JSON。", "学习请求过长，请缩短内容。"); }
  try {
    const turn = parseBoardRequest(input);
    if (turn.source !== "model") {
      if (turn.action === "start") return json({message:"请在设置中连接模型，再开始学习。"}, 409);
      if (turn.action === "check") return json(checkLocal(turn));
      if (turn.action === "conceptAsk") return json(askLocalConcept(turn));
      if (turn.action === "grade") return json(gradeLocal(turn));
      return json(askLocal(turn));
    }
    if (!sameOrigin) return json({ message: "请在当前学习页内使用模型。" }, 403);
    const session = await dependencies.loadSession(request);
    if (!session) return json({ message: "请先在设置中连接模型，再开始学习。" }, 409);
    const { owner, credential } = session;
    const result = await dependencies.board.run(turn, { owner, provider: credential.provider, model: credential.model }, async call => {
      const raw = await dependencies.invoke(credential, call);
      // The key is transport-only. Discard a provider response that ever echoes it.
      const encodedKey = JSON.stringify(credential.apiKey).slice(1, -1);
      if (JSON.stringify(raw)?.includes(encodedKey)) throw new BoardError(502, "模型返回了无法显示的内容，请重新提交。");
      return raw;
    }, request.signal);
    return json(result);
  } catch (error) {
    if (error instanceof BoardError) return json({ message: error.message }, error.status);
    // ModelProviderError exposes the transport's fixed, translated error, never the upstream body.
    if (error instanceof ModelProviderError) {
      const status = error.code === "rate-limit" ? 429 : error.code === "timeout" ? 504 : 502;
      return json({ message: error.message }, status);
    }
    return json({ message: "暂时无法完成模型请求，请检查设置或稍后重试。" }, 503);
  }
}
