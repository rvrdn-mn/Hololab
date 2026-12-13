// Command history for undo / redo.
export interface Command {
  label: string;
  undo(): void;
  redo(): void;
}

export class History {
  private done: Command[] = [];
  private undone: Command[] = [];

  /** Record a command that has already been applied. */
  push(cmd: Command): void {
    this.done.push(cmd);
    if (this.done.length > 200) this.done.shift();
    this.undone.length = 0;
  }

  undo(): string | null {
    const cmd = this.done.pop();
    if (!cmd) return null;
    cmd.undo();
    this.undone.push(cmd);
    return cmd.label;
  }

  redo(): string | null {
    const cmd = this.undone.pop();
    if (!cmd) return null;
    cmd.redo();
    this.done.push(cmd);
    return cmd.label;
  }

  clear(): void {
    this.done.length = 0;
    this.undone.length = 0;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }
}
