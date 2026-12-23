export type BlockRange = { start: number; end: number };

/** The ranges partition the original string. Separators belong to the preceding
 * block, so switching between source and live view never rewrites the draft. */
export function markdownBlocks(source: string): BlockRange[] {
  const starts = [0];
  let offset = 0;
  let seen = false;
  let separateNext = false;
  let fence: string | null = null;
  let math = false;
  for (const line of source.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const text = line.replace(/\r?\n$/, "");
    const trimmed = text.trim();
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(text)) {
        fence = null;
        separateNext = true;
      }
    } else if (math) {
      if (/^\${2,}\s*$/.test(trimmed)) { math = false; separateNext = true; }
    } else if (!trimmed) {
      separateNext = seen;
    } else {
      const opening = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
      const formula = /^\s*\${2,}/.test(text);
      const heading = /^ {0,3}#{1,6}\s/.test(text);
      if (seen && (separateNext || opening || formula || heading)) starts.push(offset);
      separateNext = heading;
      seen = true;
      if (opening) fence = opening;
      else if (formula) {
        math = !/^\s*(\${2,})(?!\$).+?\1\s*$/.test(text);
        separateNext = !math;
      }
    }
    offset += line.length;
  }
  // An empty final paragraph is a real insertion point after two Enters.
  if (seen && !math && !fence && /\n[\t ]*\r?\n$/.test(source)) starts.push(source.length);
  return starts.map((start, i) => ({ start, end: starts[i + 1] ?? source.length }));
}

export function blockAt(blocks: BlockRange[], offset: number) {
  return Math.max(0, blocks.findLastIndex(block => block.start <= offset));
}

export function replaceBlock(source: string, block: BlockRange, replacement: string, maxLength?: number) {
  const available = maxLength === undefined ? replacement.length : Math.max(0, maxLength - source.length + block.end - block.start);
  const entered = replacement.slice(0, available);
  return { value: source.slice(0, block.start) + entered + source.slice(block.end), entered };
}
