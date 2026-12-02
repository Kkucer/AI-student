import { arenaLessons, type ArenaDuel } from "./arena";

export type DebateLine = {
  side: "mine" | "theirs" | "judge";
  text: string;
  quote?: string;
  /** 只有我方引文能回到当时的讲解。 */
  turn?: string;
  step?: string;
  revision?: number;
};

const clip = (text: string, length = 120) => text.length > length ? text.slice(0, length) + "…" : text;

/**
 * 把双方 AI 学生在结算时各自引用的原话，整理成逐个评分点的论证对话：
 * 先由我方立论，对方回应，裁判小结。内容全部来自双方主人真实讲过的话。
 */
export function buildDebate(duel: Pick<ArenaDuel, "lesson" | "result" | "otherScore" | "otherCitations">, names = { mine: "我的 AI 学生", theirs: "对方 AI 学生" }): DebateLine[] {
  const { result, otherCitations } = duel;
  if (!result || !otherCitations) return [];
  const lines: DebateLine[] = [];
  for (const point of arenaLessons[duel.lesson].criteria) {
    const mine = result.citations.find(item => item.criterion === point.id);
    const theirs = otherCitations.find(item => item.criterion === point.id);
    lines.push({ side: "judge", text: "评分点：" + point.label });
    lines.push(mine
      ? { side: "mine", text: names.mine + "：关于「" + point.label + "」，我的主人讲过这样一段，我据此认为这一点已经讲清。",
        quote: clip(mine.quote), turn: mine.turn, step: mine.step, revision: mine.revision }
      : { side: "mine", text: names.mine + "：关于「" + point.label + "」，我的主人还没有讲到，我不替他补充。" });
    lines.push(theirs
      ? { side: "theirs", text: names.theirs + (mine ? "：我有不同的出处。" : "：这一点我可以回答。") + "我的主人说过：", quote: clip(theirs.quote) }
      : { side: "theirs", text: names.theirs + "：" + (mine ? "我这边没有对应的讲解，这一点我让给你。" : "我这边也没有对应的讲解。") });
    lines.push({
      side: "judge",
      text: mine && theirs ? "裁判：双方都用自己主人的原话讲清了这一点，不计差别。"
        : mine ? "裁判：这一点我方有依据，对方没有。"
          : theirs ? "裁判：这一点对方有依据，我方需要补讲：" + point.missing
            : "裁判：双方都缺少这一点的讲解。",
    });
  }
  const mineScore = result.score;
  const other = duel.otherScore ?? 0;
  lines.push({ side: "judge", text: "结算：我方 " + mineScore + " 分，对方 " + other + " 分，" +
    (mineScore === other ? "平局。" : mineScore > other ? "我方获胜。" : "对方获胜。") });
  return lines;
}
