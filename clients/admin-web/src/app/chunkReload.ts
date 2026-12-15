const CHUNK_RELOAD_KEY = "yifulu.chunk.reloaded.v1";

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? "");
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    msg,
  );
}

/** Top 10：发版静态资源分包哈希失效兜底，每个会话最多自动刷新一次，避免白屏。 */
export async function withChunkReload<M>(
  factory: () => Promise<M>,
): Promise<M> {
  try {
    const mod = await factory();
    try {
      sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    } catch {
      // ignore storage restrictions
    }
    return mod;
  } catch (err) {
    if (typeof window !== "undefined" && isChunkLoadError(err)) {
      try {
        const alreadyReloaded = sessionStorage.getItem(CHUNK_RELOAD_KEY);
        if (!alreadyReloaded) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise<M>(() => undefined);
        }
      } catch {
        // ignore storage restrictions
      }
    }
    throw err;
  }
}
