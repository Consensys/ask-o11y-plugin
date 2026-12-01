/** Header keys can carry a collision marker while two rows temporarily share a name. */
export function normalizeHeaderKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.includes('__collision_')) {
    return trimmed.split('__collision_')[0].trim();
  }
  return trimmed;
}
