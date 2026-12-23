import { useEffect, useRef, useState } from "react";

const DEFAULT_MAX_AUTO_PAGES = 10;

export interface AutoPageSearchSeed {
  readonly seq: number;
  readonly keyword: string;
}

export interface UseSearchSeedAutoPageLoadOptions {
  /** 仅当当前页匹配顶栏跳转目标时传入，否则传 null/undefined */
  activeSeed: AutoPageSearchSeed | null | undefined;
  /** 当前列表页实际过滤关键词（用户手动修改偏离 seed 时立即停止续页） */
  currentQuery: string;
  /** 当前已命中可见行数（> 0 时立即停止续页） */
  matchedCount: number;
  /** 首屏数据是否已完成首次加载 */
  initialLoaded: boolean;
  /** 是否存在后续游标页 */
  hasNextPage: boolean;
  /** 是否正在拉取下一页 */
  isFetchingNextPage: boolean;
  /** 当前查询是否报错 */
  isError: boolean;
  /** 触发拉取下一页 */
  fetchNextPage: () => unknown;
  /** 单次跳转最多自动续拉页数上限（默认 10 页） */
  maxPages?: number;
}

export interface SearchSeedAutoPageLoadState {
  /** 自动续页中（供表格展示 loading 态） */
  readonly loading: boolean;
  /** 已达自动续页上限但仍未命中且存在后续分页，需明确告知用户可继续手动加载 */
  readonly reachedPageLimit: boolean;
  /** 本次自动续页上限页数 */
  readonly maxPages: number;
}

/**
 * 顶栏快捷搜索跳转落地页后的受控自动续页 Hook：
 * 当通过 QuickSearchBar 携带 `searchSeed` 跳入游标分页列表页、首屏未命中且存在后续分页时，
 * 顺序自动续拉下一页，直至命中至少 1 条记录、到达末页、达到安全页数上限或用户手动改写关键词。
 */
export function useSearchSeedAutoPageLoad({
  activeSeed,
  currentQuery,
  matchedCount,
  initialLoaded,
  hasNextPage,
  isFetchingNextPage,
  isError,
  fetchNextPage,
  maxPages = DEFAULT_MAX_AUTO_PAGES,
}: UseSearchSeedAutoPageLoadOptions): SearchSeedAutoPageLoadState {
  const activeSeq = activeSeed?.seq ?? null;
  const inFlightRef = useRef(false);
  const [inFlight, setInFlight] = useState(false);
  const [progress, setProgress] = useState<{
    seq: number | null;
    loadedPages: number;
  }>({ seq: activeSeq, loadedPages: 0 });

  const loadedPages = progress.seq === activeSeq ? progress.loadedPages : 0;
  const seedKeyword = activeSeed?.keyword.trim() ?? "";
  const queryMatchesSeed =
    activeSeq !== null &&
    Boolean(seedKeyword) &&
    currentQuery.trim() === seedKeyword;

  const shouldContinue =
    queryMatchesSeed &&
    initialLoaded &&
    matchedCount === 0 &&
    hasNextPage &&
    !isError &&
    loadedPages < maxPages;

  useEffect(() => {
    if (
      !shouldContinue ||
      isFetchingNextPage ||
      inFlight ||
      inFlightRef.current
    ) {
      return;
    }
    inFlightRef.current = true;
    setInFlight(true);
    setProgress((prev) => ({
      seq: activeSeq,
      loadedPages: (prev.seq === activeSeq ? prev.loadedPages : 0) + 1,
    }));
    void Promise.resolve(fetchNextPage()).finally(() => {
      inFlightRef.current = false;
      setInFlight(false);
    });
  }, [activeSeq, shouldContinue, isFetchingNextPage, inFlight, fetchNextPage]);

  const loading =
    shouldContinue ||
    (queryMatchesSeed && (isFetchingNextPage || inFlight) && matchedCount === 0);
  const reachedPageLimit =
    queryMatchesSeed &&
    initialLoaded &&
    matchedCount === 0 &&
    hasNextPage &&
    !isError &&
    !loading &&
    loadedPages >= maxPages;

  return { loading, reachedPageLimit, maxPages };
}
