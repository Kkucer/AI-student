import "server-only";

import { createClient } from "@supabase/supabase-js";
import { arenaChunks, arenaModel, arenaQuery, gradeArena } from "./arena-judge";
import { isArenaLesson } from "./arena";

export function arenaService() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

type Service = NonNullable<ReturnType<typeof arenaService>>;

export async function runArenaTurn(service: Service, duel: string, owner: string) {
  const { data: task, error } = await service.rpc("claim_study_duel_turn", { p_duel: duel, p_actor: owner });
  if (error) throw new Error("arena claim failed");
  if (!task) return;
  const args = { p_duel: duel, p_actor: owner, p_lease: task.lease };
  try {
    if (!isArenaLesson(task.lesson) || (task.mode !== "local" && task.mode !== "model") || (task.variant !== 0 && task.variant !== 1)) {
      throw new Error("invalid duel");
    }
    const chunks = arenaChunks(task.snapshot, task.lesson);
    const { data: sources, error: searchError } = await service.rpc("rank_study_duel_evidence", {
      ...args, p_query: arenaQuery(task.lesson, task.variant), p_chunks: chunks,
    });
    if (searchError || !Array.isArray(sources)) throw new Error("arena retrieval failed");
    const result = await gradeArena(task, sources, arenaModel());
    const { error: finishError } = await service.rpc("finish_study_duel_turn", { ...args, p_result: result });
    if (finishError) throw new Error("arena write failed");
  } catch {
    const { error: releaseError } = await service.rpc("finish_study_duel_turn", { ...args, p_result: null });
    if (releaseError) throw new Error("arena retry lease held");
  }
}
