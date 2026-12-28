/**
 * Collects the errors of a build step, so that one failed build lists everything wrong with a map instead of the first
 * thing only.
 */
export class BuildErrors {
  private readonly errors: Error[] = [];

  public try(step: () => void): void {
    try {
      step();
    } catch (error) {
      this.add(error);
    }
  }

  public add(error: unknown): void {
    this.errors.push(error instanceof Error ? error : new Error(String(error)));
  }

  /**
   * Throws what was collected: a single error as it is, more as one error with a line each. Its message shows the first
   * 50; its `errors` property holds the message of every one, for a tool that lists them all.
   */
  public throwIfAny(): void {
    if (!this.errors.length) return;
    if (this.errors.length === 1) throw this.errors[0];
    const shown = this.errors.slice(0, 50).map(error => error.message);
    if (this.errors.length > shown.length) shown.push(`... and ${this.errors.length - shown.length} more`);
    throw Object.assign(new Error(`${this.errors.length} errors:\n  ${shown.join('\n  ')}`, { cause: this.errors[0] }), { errors: this.errors.map(error => error.message) });
  }
}
