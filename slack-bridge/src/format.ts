/**
 * Markdown conversion and chunking for Slack.
 *
 * The agent writes GitHub-flavoured Markdown. Slack accepts a small subset:
 * `*bold*`, `<url|text>` and no headings. Code fences and inline code pass
 * through unchanged, because Slack renders their contents literally.
 */

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const BOLD_STARS = /\*\*(.+?)\*\*/g;
const BOLD_UNDERSCORES = /__(.+?)__/g;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^\s{0,3}```/;

/** Replacement for a horizontal rule: Slack has no rule syntax. */
const HR_LINE = '—'.repeat(20);

/** Inline code kept verbatim between the parts around it. */
const INLINE_CODE = /(`+[^`]*`+)/;

function inline(text: string): string {
  return text
    .replace(LINK, '<$2|$1>')
    .replace(BOLD_STARS, '*$1*')
    .replace(BOLD_UNDERSCORES, '*$1*');
}

function formatLine(line: string): string {
  if (RULE.test(line)) {
    return HR_LINE;
  }
  const heading = HEADING.exec(line);
  if (heading !== null && heading[1] !== undefined) {
    return `*${inline(heading[1])}*`;
  }
  const parts = line.split(INLINE_CODE);
  return parts.map((part, index) => (index % 2 === 1 ? part : inline(part))).join('');
}

/**
 * Convert agent Markdown to Slack Markdown.
 *
 * Code fences and inline code are copied verbatim; three or more blank lines
 * collapse to one.
 */
export function toSlackMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    out.push(inFence ? line : formatLine(line));
  }
  return out
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Split one answer into Slack messages of at most `limit` characters.
 *
 * Splits fall on line boundaries. A fence that is still open at a split is
 * closed and reopened, so every chunk renders as code. Long single lines are
 * cut, because no line boundary exists. An empty input yields no chunk.
 */
export function splitSlackMessage(text: string, limit = 3900): string[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') {
    return [];
  }
  // Leave room for a reopened fence header on the next chunk.
  const maxPiece = Math.max(32, limit - 8);
  const source: string[] = [];
  for (const line of normalized.split('\n')) {
    if (line.length <= maxPiece) {
      source.push(line);
      continue;
    }
    for (let i = 0; i < line.length; i += maxPiece) {
      source.push(line.slice(i, i + maxPiece));
    }
  }

  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;
  let inFence = false;
  let fenceOpen = '';

  const flush = (): void => {
    if (current.length === 0) {
      return;
    }
    const body = inFence ? `${current.join('\n')}\n\`\`\`` : current.join('\n');
    if (body.trim() !== '') {
      chunks.push(body);
    }
    current = inFence ? [fenceOpen] : [];
    currentLen = inFence ? fenceOpen.length : 0;
  };

  for (const line of source) {
    const sep = current.length === 0 ? 0 : 1;
    // Flushing while the chunk holds only the reopened fence header would
    // produce an empty body, so that case is allowed to exceed the limit.
    const onlyFenceHeader = inFence && current.length === 1;
    if (currentLen + sep + line.length > limit && current.length > 0 && !onlyFenceHeader) {
      flush();
    }
    const sepAfter = current.length === 0 ? 0 : 1;
    current.push(line);
    currentLen += sepAfter + line.length;
    if (line.startsWith('```')) {
      if (inFence) {
        inFence = false;
        fenceOpen = '';
      } else {
        inFence = true;
        fenceOpen = line.trimEnd();
      }
    }
  }
  flush();
  return chunks;
}
