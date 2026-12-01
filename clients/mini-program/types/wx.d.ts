declare function setTimeout<T extends unknown[]>(callback: (...args: T) => void, delay?: number, ...args: T): number;
declare function clearTimeout(id: number): void;
declare const console: {
  log(...data: unknown[]): void;
  warn(...data: unknown[]): void;
  error(...data: unknown[]): void;
};

interface WxCallbacks<T = void> {
  success?(result: T): void;
  fail?(error: { errMsg: string }): void;
}

interface WxDownload {
  statusCode: number;
  tempFilePath: string;
}
type WxMethod = "OPTIONS" | "GET" | "HEAD" | "POST" | "PUT" | "DELETE" | "TRACE" | "CONNECT";
type WxHeaders = Record<string, string>;
type WxNavigate = { url: string } & WxCallbacks;

declare const wx: {
  getStorageSync(key: string): unknown;
  getStorageInfoSync?(): { keys: string[]; currentSize?: number; limitSize?: number };
  setStorageSync(key: string, value: unknown): void;
  removeStorageSync(key: string): void;
  request<T = unknown>(options: {
    url: string;
    method?: WxMethod;
    data?: unknown;
    header?: WxHeaders;
    timeout?: number;
  } & WxCallbacks<{ statusCode: number; data: T }>): void;
  uploadFile(options: { url: string; filePath: string; name: string; header?: WxHeaders }
    & WxCallbacks<{ statusCode: number; data: string }>): void;
  downloadFile(options: { url: string; header?: WxHeaders } & WxCallbacks<WxDownload>): void;
  openDocument(options: { filePath: string; fileType?: string; showMenu?: boolean } & WxCallbacks): void;
  chooseMedia(options: { count?: number; mediaType?: ("image" | "video" | "mix")[];
    sizeType?: ("original" | "compressed")[] }
    & WxCallbacks<{ tempFiles: { tempFilePath: string; size: number }[] }>): void;
  chooseImage(options: { count?: number; sizeType?: ("original" | "compressed")[] }
    & WxCallbacks<{ tempFilePaths: string[] }>): void;
  getFileSystemManager(): { readFileSync(filePath: string): ArrayBuffer };
  arrayBufferToBase64(buffer: ArrayBuffer): string;
  navigateTo(options: WxNavigate): void;
  redirectTo(options: WxNavigate): void;
  switchTab(options: WxNavigate): void;
  navigateBack(options?: { delta?: number } & WxCallbacks): void;
  showToast(options: { title: string; icon?: "none" | "success" | "loading" | "error" }): void;
  showModal(options: { title?: string; content?: string } & WxCallbacks<{ confirm: boolean; cancel: boolean }>): void;
  setTabBarBadge(options: { index: number; text: string }): void;
  removeTabBarBadge(options: { index: number }): void;
  setClipboardData(options: { data: string } & WxCallbacks): void;
  stopPullDownRefresh(): void;
  setNavigationBarTitle(options: { title: string }): void;
  makePhoneCall(options: { phoneNumber: string } & WxCallbacks): void;
};

declare function Page<T extends object>(definition: T): void;
declare function App<T extends object>(definition: T): void;
declare function Component<T extends object>(definition: T): void;
declare function getApp<T extends object = Record<string, unknown>>(): T;
declare function getCurrentPages(): { route: string; options: Record<string, string> }[];
