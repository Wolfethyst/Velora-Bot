export class CooldownStore {
  private readonly store = new Map<string, number>();

  isActive(key: string, now = Date.now()): boolean {
    const expiresAt = this.store.get(key);
    return typeof expiresAt === "number" && expiresAt > now;
  }

  set(key: string, seconds: number, now = Date.now()): void {
    this.store.set(key, now + seconds * 1000);
  }

  size(): number {
    const now = Date.now();
    let count = 0;
    for (const [, expiresAt] of this.store) {
      if (expiresAt > now) count++;
    }
    return count;
  }
}
