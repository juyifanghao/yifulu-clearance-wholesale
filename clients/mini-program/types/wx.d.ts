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
  getStorageSync<T = any>(key: string): T;
  getStorageInfoSync?(): { keys: string[]; currentSize?: number; limitSize?: number };
  setStorageSync(key: string, value: unknown): void;
  removeStorageSync(key: string): void;
  onNeedPrivacyAuthorization?(
    callback: (
      resolve: (result: { event: "agree" | "disagree"; buttonId?: string }) => void,
      eventInfo?: { referrer?: string },
    ) => void,
  ): void;
  openPrivacyContract?(options?: WxCallbacks): void;
  login(options: WxCallbacks<{ code: string; errMsg?: string }>): void;
  request<T = unknown>(options: {
    url: string;
    method?: WxMethod;
    data?: unknown;
    header?: WxHeaders;
    timeout?: number;
  } & WxCallbacks<{ statusCode: number; data: T }>): void;
  requestPayment(options: {
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: string;
    paySign: string;
  } & WxCallbacks): void;
  uploadFile(options: {
    url: string;
    filePath: string;
    name: string;
    header?: WxHeaders;
    formData?: Record<string, string>;
    timeout?: number;
  } & WxCallbacks<{ statusCode: number; data: string }>): void;
  downloadFile(options: { url: string; header?: WxHeaders } & WxCallbacks<WxDownload>): void;
  openDocument(options: { filePath: string; fileType?: string; showMenu?: boolean } & WxCallbacks): void;
  chooseMedia(options: { count?: number; mediaType?: ("image" | "video" | "mix")[];
    sizeType?: ("original" | "compressed")[] }
    & WxCallbacks<{ tempFiles: { tempFilePath: string; size: number }[] }>): void;
  chooseImage(options: { count?: number; sizeType?: ("original" | "compressed")[] }
    & WxCallbacks<{ tempFilePaths: string[] }>): void;
  previewImage(options: { urls: string[]; current?: string } & WxCallbacks): void;
  chooseAddress?(options: WxCallbacks<{
    userName?: string;
    telNumber?: string;
    provinceName?: string;
    cityName?: string;
    countyName?: string;
    detailInfo?: string;
  }>): void;
  chooseInvoiceTitle?(options: WxCallbacks<{
    type?: string | number;
    title?: string;
    taxNumber?: string;
    companyAddress?: string;
    telephone?: string;
    bankName?: string;
    bankAccount?: string;
  }>): void;
  compressImage?(options: {
    src: string;
    quality?: number;
    compressedWidth?: number;
    compressHeight?: number;
  } & WxCallbacks<{ tempFilePath: string }>): void;
  getFileSystemManager(): {
    readFileSync(filePath: string): ArrayBuffer;
    getFileInfo?(options: { filePath: string } & WxCallbacks<{ size: number }>): void;
  };
  arrayBufferToBase64(buffer: ArrayBuffer): string;
  navigateTo(options: WxNavigate): void;
  redirectTo(options: WxNavigate): void;
  switchTab(options: WxNavigate): void;
  navigateBack(options?: { delta?: number } & WxCallbacks): void;
  showToast(options: { title: string; icon?: "none" | "success" | "loading" | "error"; duration?: number } & WxCallbacks): void;
  showModal(options: {
    title?: string;
    content?: string;
    showCancel?: boolean;
    cancelText?: string;
    confirmText?: string;
    confirmColor?: string;
  } & WxCallbacks<{ confirm: boolean; cancel: boolean }>): void;
  setTabBarBadge(options: { index: number; text: string }): void;
  removeTabBarBadge(options: { index: number }): void;
  setClipboardData(options: { data: string } & WxCallbacks): void;
  stopPullDownRefresh(): void;
  setNavigationBarTitle(options: { title: string }): void;
  makePhoneCall(options: { phoneNumber: string } & WxCallbacks): void;
  nextTick?(callback: () => void): void;
  getMenuButtonBoundingClientRect?(): {
    width: number;
    height: number;
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  getWindowInfo?(): {
    windowWidth: number;
    windowHeight: number;
    statusBarHeight: number;
    screenWidth?: number;
    screenHeight?: number;
    pixelRatio?: number;
    safeArea?: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  };
  getSystemInfoSync?(): {
    windowWidth: number;
    windowHeight: number;
    statusBarHeight: number;
    screenWidth?: number;
    screenHeight?: number;
    pixelRatio?: number;
    platform?: string;
    safeArea?: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  };
  createAnimation?(options?: {
    duration?: number;
    timingFunction?: string;
    delay?: number;
    transformOrigin?: string;
  }): any;
  vibrateShort?(options?: { type?: "heavy" | "medium" | "light" } & WxCallbacks): void;
  pageScrollTo?(options: { scrollTop?: number; selector?: string; duration?: number; offsetTop?: number } & WxCallbacks): void;
};

declare function Page<T extends Record<string, any>>(
  definition: T & ThisType<T & { setData(patch: Record<string, any>, callback?: () => void): void }>,
): void;
declare function App<T extends Record<string, any>>(definition: T & ThisType<T>): void;
declare function Component<T extends Record<string, any>>(
  definition: T & ThisType<T & {
    setData(patch: Record<string, any>, callback?: () => void): void;
    properties: Record<string, any>;
    triggerEvent(name: string, detail?: any): void;
  }>,
): void;
declare function getApp<T extends Record<string, any> = Record<string, any>>(): T;
declare function getCurrentPages(): { route: string; options: Record<string, string> }[];
