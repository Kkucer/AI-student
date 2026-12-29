import type { AtlasCandidate } from "./placement";
import { atlasImportCandidateLimit, atlasImportMinQuote, atlasImportTextLimit, passageBreak } from "./import-protocol";
import { getTopic } from "./topics";

// Remove only verbatim repetitions. Keep the source intact for evidence and mark gaps
// so the model cannot cite the end of one passage and the start of another as a sentence.
function compact(text: string) {
  const seen = new Set<string>();
  const parts: string[] = [];
  let start = 0;
  let closing = "";
  for (const match of text.matchAll(/[^\n]+/g)) {
    const line = match[0].trim();
    if (closing) {
      if (line.includes(closing)) closing = "";
      continue;
    }
    const block = /^(\$\$|\\\[|```|\\begin\{[^}]+\})/.exec(line)?.[1];
    if (block) {
      const end = block === "\\[" ? "\\]" : block.replace("\\begin", "\\end");
      if (!line.slice(block.length).includes(end)) closing = end;
      continue;
    }
    const page = /^## 第 \d+ (?:页|张幻灯片)(?:（OCR）)?$/.test(line);
    if (!page) {
      if (line.length < 6) continue;
      if (!seen.has(line)) {
        seen.add(line);
        continue;
      }
    }
    const before = text.slice(start, match.index).trim();
    if (before) parts.push(before);
    start = match.index + match[0].length;
  }
  if (!start) return text;
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  const result = parts.join(passageBreak);
  return result.length < text.length ? result : text;
}

// Keep the opening and conclusion. Prefer section starts near each interior sample.
function sample(text: string) {
  if (text.length <= atlasImportTextLimit) return text;
  const count = 13;
  const size = Math.floor((atlasImportTextLimit - (count - 1) * passageBreak.length) / count);
  const passages: string[] = [];
  for (let i = 0; i < count; i++) {
    const left = Math.floor(i * text.length / count);
    const right = Math.floor((i + 1) * text.length / count);
    let start = Math.floor((left + right - size) / 2);
    if (i === 0) start = 0;
    else if (i === count - 1) start = right - size;
    else {
      const section = text.slice(left, right);
      let best = Infinity;
      for (const match of section.matchAll(/^(?:#{1,5}[ \t]+|第[一二三四五六七八九十百\d]+[章节篇]|\\(?:sub)*section\{)/gm)) {
        const distance = Math.abs(match.index - section.length / 2);
        if (distance < best) {
          start = Math.min(left + match.index, right - size);
          best = distance;
        }
      }
    }
    let end = start + size;
    if (/[\uDC00-\uDFFF]/.test(text[start])) start++;
    if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    const passage = text.slice(start, end).trim();
    if (passage) passages.push(passage);
  }
  return passages.join(passageBreak) || text.trim().slice(0, atlasImportTextLimit);
}

export function prepareImportText(source: string) {
  const compacted = compact(source);
  return { text: sample(compacted), sampled: compacted.length > atlasImportTextLimit };
}

// Only rule out passages that cannot supply evidence. A short formula can be meaningful.
export function hasImportContent(text: string) {
  return text.split(passageBreak).some(part => part.trim().length >= atlasImportMinQuote && /[\p{L}\p{N}\p{Sm}]/u.test(part));
}

function features(point: AtlasCandidate) {
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
  const title = normalize(point.title);
  const body = title + " " + normalize(point.summary);
  const terms = new Set(body.match(/[a-z0-9]+/g));
  for (const match of body.matchAll(/(?=(\p{Script=Han}{2}))/gu)) terms.add(match[1]);
  return { point, title, body, terms, known: getTopic(point.title)?.id ?? getTopic(point.id)?.id };
}

type Features = ReturnType<typeof features>;

function relevance(topic: Features, candidate: Features) {
  const sameSubject = topic.point.subject === candidate.point.subject;
  if (sameSubject && topic.title === candidate.title) return 100;
  if (topic.known && topic.known === candidate.known) return 90;
  let score = sameSubject ? 1 : 0;
  if (topic.title === candidate.title) score += 12;
  if (candidate.title.length > 1 && topic.body.includes(candidate.title)) score += 8;
  if (topic.title.length > 1 && candidate.body.includes(topic.title)) score += 8;
  let shared = 0;
  for (const term of topic.terms) if (candidate.terms.has(term)) shared++;
  return score + 10 * shared / Math.max(1, topic.terms.size + candidate.terms.size);
}

// Only shortlisting happens locally. The model decides whether similar names are equivalent.
export function importCandidates(topics: AtlasCandidate[], previous: AtlasCandidate[]) {
  const perTopic = 6;
  const pool = previous.map(features);
  const rankings = topics.map(point => {
    const topic = features(point);
    return pool.map(candidate => ({ candidate: candidate.point, score: relevance(topic, candidate) }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score)
      .slice(0, perTopic).filter((item, index) => item.score > 1 || index < 3);
  });
  // Give each new topic a turn before taking a second candidate for any of them.
  const selected = new Map<string, AtlasCandidate>();
  for (let rank = 0; rank < perTopic; rank++) {
    for (const list of rankings) {
      const candidate = list[rank]?.candidate;
      if (candidate) selected.set(candidate.id, candidate);
      if (selected.size === atlasImportCandidateLimit) return [...selected.values()];
    }
  }
  return [...selected.values()];
}
