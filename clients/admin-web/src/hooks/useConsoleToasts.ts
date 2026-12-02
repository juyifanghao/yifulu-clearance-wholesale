import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastMessage } from "../types";

export function useConsoleToasts() {
  const [toastMessages, setToastMessages] = useState<ToastMessage[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const active = useRef<ToastMessage[]>([]);
  const nextId = useRef(0);
  const disposed = useRef(false);

  useEffect(() => {
    const pending = timers.current;
    disposed.current = false;
    return () => {
      disposed.current = true;
      pending.forEach((timer) => clearTimeout(timer));
      pending.clear();
      active.current = [];
    };
  }, []);

  const notify = useCallback(
    (text: string, tone: ToastMessage["tone"] = "success") => {
      if (disposed.current) return;
      const id = ++nextId.current;
      const retained = active.current.filter((item) => item.text !== text || item.tone !== tone).slice(-1);
      for (const item of active.current) {
        if (!retained.includes(item)) {
          clearTimeout(timers.current.get(item.id));
          timers.current.delete(item.id);
        }
      }
      active.current = [...retained, { id, text, tone }];
      setToastMessages(active.current);
      const timer = setTimeout(() => {
        timers.current.delete(id);
        active.current = active.current.filter((item) => item.id !== id);
        setToastMessages(active.current);
      }, 2600);
      timers.current.set(id, timer);
    },
    [],
  );

  return { toastMessages, notify };
}
