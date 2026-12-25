/** How often a held reload looks again at whether it may go. */
const HOLD_POLL_MS = 250;
/** Quiet time after the last press: longer than any debounce that owes the server a write. */
const QUIET_MS = 1000;
/** A write unanswered this long is not coming back (a request the laptop slept through). */
const WRITE_WAIT_MS = 30_000;

export interface DeploymentGateDeps {
  /** The deployment this code was built for; empty where there is none (local dev, tests). */
  currentId: string;
  /** Ask the server which deployment it is. Rejects when it can't say. */
  fetchServerId: () => Promise<string>;
  reload: () => void;
  /** Whether a reload now would destroy text the owner typed. */
  hasDraft: () => boolean;
  /** When the owner last pressed or typed anything (epoch ms). */
  lastActivityAt: () => number;
  /** A reload is due but is waiting on a draft; called once. */
  onDraftHold: () => void;
}

/**
 * Keeps old code from rendering data a newer deployment produced (ALF-297).
 *
 * Returning to the tab makes a check due. Until it settles, server data waits at {@link ready}: the
 * same deployment lets it land, a new one reloads the page and the data never lands.
 *
 * Two things keep that from doing harm:
 * - the reload waits until nothing would be lost — no draft, no write in flight, no press so recent
 *   that its debounced write may not have been sent. New data stays held meanwhile;
 * - a check that fails lets data through, so a broken check costs freshness and never the app. The
 *   check stays due, so the next data to arrive asks again.
 */
export class DeploymentGate {
  private due = false;
  private checking: Promise<void> | undefined;
  private stale = false;
  private readonly writes = new Map<symbol, number>();

  constructor(private readonly deps: DeploymentGateDeps) {}

  /** The tab came back to the front. The events one return fires together share a check. */
  tabReturned(): void {
    if (this.deps.currentId === '' || this.stale) return;
    this.due = true;
    void this.check();
  }

  /** Resolves once server data may land — never, when a reload is on its way instead. */
  async ready(): Promise<void> {
    if (this.due) await this.check();
  }

  /** Apply pushed data: at once when nothing is due, otherwise when {@link ready} allows. */
  land(apply: () => void): void {
    if (this.due) void this.ready().then(apply);
    else apply();
  }

  /** Hold any reload until this write is answered. The caller still gets its outcome. */
  async trackWrite<T>(write: Promise<T>): Promise<T> {
    const key = Symbol('write');
    this.writes.set(key, Date.now());
    try {
      return await write;
    } finally {
      this.writes.delete(key);
    }
  }

  /**
   * The check in flight, or a new one. Settles once data may land; when the deployment has changed
   * it never does, so nothing lands in this page again.
   */
  private check(): Promise<void> {
    this.checking ??= new Promise((settle) => {
      void this.isDeploymentNew().then((isNew) => {
        if (isNew) {
          this.stale = true;
          this.reloadWhenSafe();
          return;
        }
        this.checking = undefined;
        settle();
      });
    });
    return this.checking;
  }

  /** Whether the server has moved on. A server that can't say leaves the check due. */
  private async isDeploymentNew(): Promise<boolean> {
    try {
      if ((await this.deps.fetchServerId()) !== this.deps.currentId) return true;
    } catch {
      return false;
    }
    this.due = false;
    return false;
  }

  private reloadWhenSafe(): void {
    if (this.isSafe()) {
      this.deps.reload();
      return;
    }
    let told = false;
    // Also asked on every poll: a draft can begin while the reload waits on something else.
    const tellOfDraft = () => {
      if (told || !this.deps.hasDraft()) return;
      told = true;
      this.deps.onDraftHold();
    };
    tellOfDraft();
    const poll = setInterval(() => {
      tellOfDraft();
      if (!this.isSafe()) return;
      clearInterval(poll);
      this.deps.reload();
    }, HOLD_POLL_MS);
  }

  private isSafe(): boolean {
    const now = Date.now();
    return (
      !this.deps.hasDraft() &&
      now - this.deps.lastActivityAt() >= QUIET_MS &&
      [...this.writes.values()].every((startedAt) => now - startedAt >= WRITE_WAIT_MS)
    );
  }
}
