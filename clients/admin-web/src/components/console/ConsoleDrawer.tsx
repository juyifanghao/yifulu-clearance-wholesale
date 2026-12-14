import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Alert, Button, Drawer, type DrawerProps } from "antd";

export interface ConsoleDrawerControls {
  requestClose: () => void;
}

const ConsoleDrawerContext = createContext<ConsoleDrawerControls | null>(null);

/** 获取当前后台业务抽屉的统一关闭控制器（忙态锁死 + 未保存脏表单二次确认）。 */
export function useConsoleDrawerControls(): ConsoleDrawerControls {
  const ctx = useContext(ConsoleDrawerContext);
  if (!ctx) {
    return { requestClose: () => undefined };
  }
  return ctx;
}

export interface ConsoleDrawerProps {
  open?: boolean;
  size?: DrawerProps["size"];
  width?: DrawerProps["width"];
  title: ReactNode;
  extra?: ReactNode;
  destroyOnHidden?: boolean;
  dirty?: boolean;
  busy?: boolean;
  dirtyConfirmTitle?: string;
  dirtyConfirmDescription?: string;
  error?: string;
  onClose: () => void;
  footer?: ReactNode | ((controls: ConsoleDrawerControls) => ReactNode);
  children: ReactNode;
}

/**
 * 全后台统一的业务表单抽屉二维关闭状态机原语：
 * 1. `busy` 维度同步锁死右上角关闭按钮、Esc 快捷键与蒙层点击（DOM Affordance 与行为守卫严格同构）；
 * 2. `dirty` 维度将未保存确认条固定锚定在 sticky footer 正上方，且重复触发 `requestClose` 严格幂等（绝不二次误触静默丢数据）。
 */
export function ConsoleDrawer({
  open = true,
  size = "large",
  width,
  title,
  extra,
  destroyOnHidden,
  dirty = false,
  busy = false,
  dirtyConfirmTitle = "当前表单有未保存的修改，确认放弃并关闭吗？",
  dirtyConfirmDescription = "关闭后尚未提交的编辑内容将被丢弃。",
  error,
  onClose,
  footer,
  children,
}: ConsoleDrawerProps) {
  const [confirmingClose, setConfirmingClose] = useState(false);

  useEffect(() => {
    if ((!dirty || !open) && confirmingClose) {
      setConfirmingClose(false);
    }
  }, [dirty, open, confirmingClose]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) {
      setConfirmingClose(true);
      return;
    }
    setConfirmingClose(false);
    onClose();
  }, [busy, dirty, onClose]);

  const handleConfirmDiscard = useCallback(() => {
    if (busy) return;
    setConfirmingClose(false);
    onClose();
  }, [busy, onClose]);

  const controls: ConsoleDrawerControls = { requestClose };
  const resolvedFooter =
    typeof footer === "function" ? footer(controls) : footer;
  const hasFooterContent = Boolean(error || confirmingClose || resolvedFooter);

  return (
    <ConsoleDrawerContext.Provider value={controls}>
      <Drawer
        open={open}
        size={size}
        {...(width !== undefined ? { width } : {})}
        title={title}
        extra={extra}
        destroyOnHidden={destroyOnHidden}
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: !busy }}
        onClose={requestClose}
        footer={
          hasFooterContent ? (
            <div className="space-y-2.5">
              {error && (
                <Alert
                  type="error"
                  showIcon
                  role="alert"
                  title={error}
                />
              )}
              {confirmingClose && (
                <div
                  role="alertdialog"
                  aria-label="未保存修改关闭确认"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning bg-status-warning-soft px-3 py-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-console font-medium text-ink-primary">
                      {dirtyConfirmTitle}
                    </div>
                    <div className="text-caption text-ink-secondary">
                      {dirtyConfirmDescription}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => setConfirmingClose(false)}
                    >
                      继续编辑
                    </Button>
                    <Button
                      size="small"
                      danger
                      type="primary"
                      disabled={busy}
                      onClick={handleConfirmDiscard}
                    >
                      放弃修改并关闭
                    </Button>
                  </div>
                </div>
              )}
              {resolvedFooter}
            </div>
          ) : undefined
        }
      >
        {children}
      </Drawer>
    </ConsoleDrawerContext.Provider>
  );
}
