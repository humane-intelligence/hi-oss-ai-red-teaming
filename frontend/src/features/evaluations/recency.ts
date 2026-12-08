const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000

export function isRecentlyCreated(createdAt: string, now: number = Date.now()): boolean {
  return now - new Date(createdAt).getTime() < NEW_FOR_MS
}
