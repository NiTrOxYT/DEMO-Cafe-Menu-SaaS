import { useEffect } from "react";
import { useLocation } from "wouter";
import { Loader2, ShieldAlert } from "lucide-react";
import { AdminPermissionKey, hasUserPermission, useGetMe } from "@/lib/api";
import { AdminNotificationBridge } from "@/components/AdminNotificationBridge";
import { Button } from "@/components/ui/button";

export function AdminRouteGuard({
  permission,
  children,
}: {
  permission: AdminPermissionKey;
  children: React.ReactNode;
}) {
  const [, setLocation] = useLocation();
  const { data: meRes, isLoading, isFetching } = useGetMe({ query: { retry: false } });
  const user = meRes?.user;

  useEffect(() => {
    if (!isLoading && !isFetching && !user) {
      setLocation("/admin/login");
    }
  }, [isLoading, isFetching, user, setLocation]);

  if (isLoading || (isFetching && !user) || !user) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!hasUserPermission(user, permission)) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full rounded-xl border border-border bg-card p-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="font-serif text-xl font-bold text-foreground">Access Restricted</h1>
            <p className="text-sm text-muted-foreground">
              Your role (<strong>{user.roleName || "Staff"}</strong>) does not have permission to
              open this admin panel.
            </p>
          </div>
          <Button onClick={() => setLocation("/admin")} className="w-full">
            Go to Allowed Admin Panels
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <AdminNotificationBridge />
      {children}
    </>
  );
}
