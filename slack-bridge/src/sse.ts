/**
 * Incremental Server-Sent Events parser for the agent run stream.
 *
 * The bridge reads raw text off a socket: one frame can arrive split across
 * chunks, or several frames can arrive in one chunk. This parser holds the
 * partial line, ignores `:` keepalive comments and unknown fields, and hands
 * the caller one decoded frame at a time.
 */

/** One decoded frame of the agent run stream. */
export type SSEFrame = {
  type: string;
  data: Record<string, unknown>;
  sequence?: number;
};

export type SSEParser = {
  feed(chunk: string): void;
  end(): void;
};

/** JSON shape the run stream sends inside every `data:` line. */
type RawFrame = {
  type?: unknown;
  data?: unknown;
  sequence?: unknown;
};

function decodeData(payload: string): SSEFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const raw = parsed as RawFrame;
  if (typeof raw.type !== 'string' || raw.type === '') {
    return null;
  }
  const data =
    typeof raw.data === 'object' && raw.data !== null
      ? (raw.data as Record<string, unknown>)
      : {};
  const frame: SSEFrame = { type: raw.type, data };
  if (typeof raw.sequence === 'number') {
    frame.sequence = raw.sequence;
  }
  return frame;
}

/**
 * Take the next complete line off `buffer`.
 *
 * Returns null when the line is incomplete. A trailing `\r` is held back
 * because the matching `\n` may still be in the next chunk.
 */
function takeLine(buffer: string): { line: string; rest: string } | null {
  for (let i = 0; i < buffer.length; i += 1) {
    const ch = buffer.charAt(i);
    if (ch === '\n') {
      return { line: buffer.slice(0, i), rest: buffer.slice(i + 1) };
    }
    if (ch === '\r') {
      if (i === buffer.length - 1) {
        return null;
      }
      const next = buffer.charAt(i + 1);
      return { line: buffer.slice(0, i), rest: buffer.slice(next === '\n' ? i + 2 : i + 1) };
    }
  }
  return null;
}

/**
 * Create a parser that calls `onFrame` once per complete frame.
 *
 * `feed` accepts any chunking. Call `end` when the stream closes so a final
 * frame without its trailing blank line is still delivered.
 */
export function createSSEParser(onFrame: (frame: SSEFrame) => void): SSEParser {
  let buffer = '';
  let dataLines: string[] = [];

  const flush = (): void => {
    if (dataLines.length === 0) {
      return;
    }
    const payload = dataLines.join('\n');
    dataLines = [];
    const frame = decodeData(payload);
    if (frame !== null) {
      onFrame(frame);
    }
  };

  const consume = (line: string): void => {
    if (line === '') {
      flush();
      return;
    }
    if (line.startsWith(':')) {
      return; // keepalive comment
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    if (field !== 'data') {
      return; // event, id and retry are not used by the run stream
    }
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    dataLines.push(value);
  };

  return {
    feed(chunk: string): void {
      buffer += chunk;
      for (;;) {
        const next = takeLine(buffer);
        if (next === null) {
          return;
        }
        buffer = next.rest;
        consume(next.line);
      }
    },
    end(): void {
      if (buffer.endsWith('\r')) {
        buffer = buffer.slice(0, -1);
      }
      if (buffer !== '') {
        consume(buffer);
        buffer = '';
      }
      flush();
    },
  };
};
