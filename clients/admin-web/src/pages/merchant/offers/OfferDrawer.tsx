import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Alert, Button, Drawer, type DrawerProps } from "antd";

export interface OfferDrawerControls {
  requestClose: () => void;
}

const OfferDrawerContext = createContext<OfferDrawerControls | null>(null);

/** 获取当前商品/报价抽屉的统一关闭控制器（触发未保存脏表单二次确认）。 */
export function useOfferDrawerControls(): OfferDrawerControls {
  const ctx = useContext(OfferDrawerContext);
  if (!ctx) {
    return { requestClose: () => undefined };
  }
  return ctx;
}

export interface OfferDrawerProps {
  open?: boolean;
  size?: DrawerProps["size"];
  title: ReactNode;
  dirty?: boolean;
  busy?: boolean;
  dirtyConfirmTitle?: string;
  dirtyConfirmDescription?: string;
  error?: string;
  onClose: () => void;
  footer?: ReactNode | ((controls: OfferDrawerControls) => ReactNode);
  children: ReactNode;
}

/**
 * 商家商品与报价抽屉统一封装：
 * 1. 通过 Context 与 render-prop 暴露统一的 `requestClose`，确保右上角关闭、Esc、蒙层点击与底栏“取消/关闭”全部走同一套未保存二次确认；
 * 2. 将错误提示 Alert 固定渲染在底栏按钮正上方，避免长表单顶部修改提交失败时报错沉底滚出视口。
 */
export function OfferDrawer({
  open = true,
  size = "large",
  title,
  dirty = false,
  busy = false,
  dirtyConfirmTitle = "当前表单有未保存的修改，确认放弃并关闭吗？",
  dirtyConfirmDescription = "关闭后尚未提交的编辑内容将被丢弃。",
  error,
  onClose,
  footer,
  children,
}: OfferDrawerProps) {
  const [confirmingClose, setConfirmingClose] = useState(false);

  useEffect(() => {
    if (!dirty && confirmingClose) {
      setConfirmingClose(false);
    }
  }, [dirty, confirmingClose]);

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

  const controls: OfferDrawerControls = { requestClose };
  const resolvedFooter =
    typeof footer === "function" ? footer(controls) : footer;
  const hasFooterContent = Boolean(error || confirmingClose || resolvedFooter);

  return (
    <OfferDrawerContext.Provider value={controls}>
      <Drawer
        open={open}
        size={size}
        title={title}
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
    </OfferDrawerContext.Provider>
  );
}
