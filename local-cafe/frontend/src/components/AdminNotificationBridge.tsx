import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BellRing, X } from "lucide-react";
import {
  type AdminPushPermissionState,
  bindAdminPushMessageListener,
  getAdminNotificationPermission,
  requestAndSubscribeAdminPush,
} from "@/lib/adminPush";
import { getListOrdersQueryKey } from "@/lib/api";
import { initOrderNotificationSound, playOrderNotificationSound } from "@/lib/orderSound";

/**
 * Prompts authenticated /admin users for browser Notification + background Web Push access
 * so order alerts arrive even when mobile/PC screens are locked or turned off.
 */
export function AdminNotificationBridge({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const [permission, setPermission] = useState<AdminPushPermissionState>(() =>
    getAdminNotificationPermission(),
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    initOrderNotificationSound();

    let cancelled = false;
    void requestAndSubscribeAdminPush(false).then((next) => {
      if (!cancelled) setPermission(next);
    });

    const onFirstGesture = () => {
      if (getAdminNotificationPermission() !== "default") {
        window.removeEventListener("pointerdown", onFirstGesture);
        return;
      }
      void requestAndSubscribeAdminPush(true).then((next) => {
        if (!cancelled) setPermission(next);
        if (next !== "default") {
          window.removeEventListener("pointerdown", onFirstGesture);
        }
      });
    };

    if (getAdminNotificationPermission() === "default") {
      window.addEventListener("pointerdown", onFirstGesture, { passive: true });
    }

    const unsubSw = bindAdminPushMessageListener(() => {
      playOrderNotificationSound();
      void queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() });
    });

    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", onFirstGesture);
      unsubSw();
    };
  }, [queryClient]);

  if (permission !== "default" || dismissed) return null;

  return (
    <div
      className={
        compact
          ? "bg-amber-50/95 border border-amber-300/80 text-amber-950 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs shadow-2xs"
          : "bg-amber-50/95 border-b border-amber-300/80 text-amber-950 px-4 py-2 flex items-center justify-between gap-3 text-xs"
      }
    >
      <div className="flex items-center gap-2 min-w-0">
        <BellRing size={14} className="text-amber-700 shrink-0" />
        <span className="truncate font-medium">
          Allow notifications to receive table order alerts even when your screen is off.
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            void requestAndSubscribeAdminPush(true).then((next) => setPermission(next));
          }}
          className="px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer"
        >
          Allow
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss notification prompt"
          className="p-1 rounded-md text-amber-800/70 hover:text-amber-950 hover:bg-amber-200/50 cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
