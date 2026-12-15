/**
 * One Slack thread is one agent conversation.
 *
 * The map lives in process memory, so a restart forgets every thread's
 * sessionId. The README says so.
 */

/** Thread identity: a channel plus the thread root `ts`. */
export function sessionKey(channel: string, threadTs: string): string {
  return `${channel}:${threadTs}`;
}

export class SessionStore {
  private readonly sessions = new Map<string, string>();

  get(channel: string, threadTs: string): string | undefined {
    return this.sessions.get(sessionKey(channel, threadTs));
  }

  set(channel: string, threadTs: string, sessionId: string): void {
    this.sessions.set(sessionKey(channel, threadTs), sessionId);
  }

  /** Forget a thread whose session the plugin no longer holds. */
  delete(channel: string, threadTs: string): void {
    this.sessions.delete(sessionKey(channel, threadTs));
  }

  /**
   * Evict oldest entries until at most `max` remain. Map iteration is in
   * insertion order, so the first keys are the oldest.
   *
   * @returns how many entries were removed
   */
  prune(max = 500): number {
    let removed = 0;
    while (this.sessions.size > max) {
      const oldest = this.sessions.keys().next();
      if (oldest.done === true) {
        break;
      }
      this.sessions.delete(oldest.value);
      removed += 1;
    }
    return removed;
  }

  get size(): number {
    return this.sessions.size;
  }
}
