/** Replace refreshed rows in place and append newly fetched IDs in page order. */
export function mergeById<T extends { id: string }>(previous: T[], incoming: T[]): T[] {
  const rows = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) rows.set(item.id, item);
  return Array.from(rows.values());
}
