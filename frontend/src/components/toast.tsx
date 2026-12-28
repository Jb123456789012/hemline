"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errorText } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Toast {
  id: number;
  text: string;
  tone: "good" | "bad";
  action?: ToastAction;
}

interface ToastAction {
  label: string;
  run: () => void;
}

/** How long a message with a button stays. */
export const ACTION_MS = 7000;

interface ToastApi {
  notify: (text: string, action?: ToastAction) => void;
  fail: (error: unknown) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  // An open sheet is in the browser's top layer. Reopening this popover puts new messages above it.
  useEffect(() => {
    const element = box.current;
    if (!element?.showPopover) return;
    if (element.matches(":popover-open")) element.hidePopover();
    if (toasts.length > 0) element.showPopover();
  }, [toasts]);

  const remove = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback((text: string, tone: Toast["tone"], action?: ToastAction) => {
    const id = nextId.current++;
    setToasts((list) => [...list.slice(-2), { id, text, tone, action }]);
    setTimeout(() => remove(id), tone === "bad" || action ? ACTION_MS : 3500);
  }, [remove]);

  const value = useMemo<ToastApi>(
    () => ({ notify: (text, action) => push(text, "good", action), fail: (error) => push(errorText(error), "bad") }),
    [push],
  );

  return (
    <ToastContext value={value}>
      {children}
      <div
        ref={box}
        popover="manual"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 top-[calc(0.75rem+env(safe-area-inset-top))] bottom-auto md:top-auto z-50 m-0 flex w-auto max-w-none overflow-visible bg-transparent p-0 flex-col items-center gap-2 md:bottom-8"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === "bad" ? "alert" : "status"}
            className="toast flex max-w-md items-start gap-2.5 rounded-3xl bg-ink px-5 py-3.5 text-sm text-canvas shadow-lg"
          >
            {toast.tone === "bad" ? (
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            ) : (
              <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span>{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action?.run();
                  remove(toast.id);
                }}
                className="pointer-events-auto -my-3 -mr-4 min-h-11 shrink-0 px-4 font-semibold underline underline-offset-2"
              >
                {toast.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error(t("useToast must be used inside ToastProvider"));
  return value;
}
