import React, { lazy, memo, Suspense, useEffect, useMemo, useState, useRef } from "react";
import { useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { getOrderDisplayNumber, isCashierRole, isLiveSessionOrder } from "@/lib/api";
import {
  calculateDaySellTotal,
  isCancelledOrder,
} from "@/lib/analytics/revenue";
import { formatDateKey, getIndiaDateParts, makeIndiaDate } from "@/lib/analytics/date-utils";
import {
  joinAdminRoom,
  onOrderCreated,
  onOrderUpdated,
  onOrderStatusChanged,
  onOrderDeleted,
  onSessionFinished,
  onSocketConnect,
} from "@/lib/socket";
import { initOrderNotificationSound, playOrderNotificationSound } from "@/lib/orderSound";
import { showHiddenAdminOrderNotification } from "@/lib/adminPush";
import { AdminNotificationBridge } from "@/components/AdminNotificationBridge";
import * as z from "zod";
import { animateStaggerIn, useGSAP } from "@/lib/gsap";
import {
  useGetMe,
  useLogout,
  useGetMenuSummary,
  useListMenuItems,
  useListCategories,
  useCreateMenuItem,
  useUpdateMenuItem,
  useDeleteMenuItem,
  useCreateCategory,
  useUpdateCategory,
  useDeleteCategory,
  useListOrders,
  useGetSettings,
  applyOrderStatusPatchInCache,
  upsertOrderInCache,
  removeOrderFromCache,
} from "@/lib/api";
import { useUpload } from "@/lib/storage";
import {
  Loader2,
  LogOut,
  Plus,
  Edit2,
  Trash2,
  Image as ImageIcon,
  CheckCircle,
  XCircle,
  Upload,
  X,
  LayoutDashboard,
  UtensilsCrossed,
  ClipboardList,
  QrCode,
  Settings,
  BarChart3,
  Activity,
  ArrowUpRight,
  BadgeIndianRupee,
  Clock3,
  Layers,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Bell,
  Percent,
  Boxes,
  AlertTriangle,
  MapPin,
  Printer,
  Archive,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMeQueryKey,
  getListMenuItemsQueryKey,
  getGetMenuSummaryQueryKey,
  getListCategoriesQueryKey,
  hasUserPermission,
} from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
const TAB_LOADERS: Partial<Record<NavTab, () => Promise<unknown>>> = {
  orders: () => import("./orders"),
  offers: () => import("./offers"),
  raw_materials: () => import("./raw-materials"),
  analytics: () => import("./analytics"),
  expenses: () => import("./expenses"),
  qr: () => import("./qr"),
  printers: () => import("@/components/PrinterManagementPanel"),
  backups: () => import("./backups"),
  users: () => import("./users"),
  settings: () => import("./settings"),
};

const OrdersPage = memo(lazy(() => import("./orders")));
const OffersPage = memo(lazy(() => import("./offers")));
const QRPage = memo(lazy(() => import("./qr")));
const AnalyticsPage = memo(lazy(() => import("./analytics")));
const ExpensesPage = memo(lazy(() => import("./expenses")));
const SettingsPage = memo(lazy(() => import("./settings")));
const BackupsPage = memo(lazy(() => import("./backups")));
const UsersAndRolesPage = memo(lazy(() => import("./users")));
const RawMaterialsDashboard = memo(lazy(() => import("./raw-materials")));
const PrinterManagementPanel = memo(
  lazy(() =>
    import("@/components/PrinterManagementPanel").then((m) => ({
      default: m.PrinterManagementPanel,
    })),
  ),
);
import { CsvImportDialog } from "@/components/CsvImportDialog";

function TabLoadingFallback() {
  return (
    <div className="flex items-center justify-center h-64">
      <Loader2 className="h-7 w-7 animate-spin text-primary" />
    </div>
  );
}

const menuItemSchema = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().optional(),
  price: z.coerce.number().min(0, "Price must be positive"),
  imageUrl: z.string().optional().or(z.literal("")),
  categoryId: z.coerce.number().min(1, "Category is required"),
  available: z.boolean().default(true),
  sortOrder: z.coerce.number().default(0),
  isVeg: z.boolean().default(true),
  isBestseller: z.boolean().default(false),
  isSpicy: z.boolean().default(false),
  trackInventory: z.boolean().default(false),
  inventoryQuantity: z.coerce.number().default(0),
  inventoryUnit: z.string().default("portions"),
  lowStockThreshold: z.coerce.number().default(5),
  walkinOnly: z.boolean().default(false),
});

const categorySchema = z.object({
  name: z.string().min(1, "Name is required"),
  sortOrder: z.coerce.number().default(0),
  walkinOnly: z.boolean().default(false),
});

type MenuItemFormValues = z.infer<typeof menuItemSchema>;
type CategoryFormValues = z.infer<typeof categorySchema>;

function getImageSrc(imageUrl?: string | null) {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("/objects/")) return `/api/storage${imageUrl}`;
  return imageUrl;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

const OVERVIEW_STATUS_COLORS: Record<string, string> = {
  pending: "#d97706",
  accepted: "#8b5cf6",
  preparing: "#2563eb",
  ready: "#059669",
  served: "#b58428",
  completed: "#18181b",
  cancelled: "#dc2626",
};

function ImageUploadField({
  value,
  onChange,
}: {
  value: string;
  onChange: (url: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(getImageSrc(value));
  React.useEffect(() => {
    setPreview(getImageSrc(value));
  }, [value]);
  const { uploadFile, isUploading, progress } = useUpload({
    onSuccess: (res) => {
      onChange(res.objectPath);
      setPreview(res.objectPath.startsWith("/uploads/") ? res.objectPath : `/api/storage${res.objectPath}`);
    },
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    await uploadFile(file);
  };

  const handleClear = () => {
    onChange("");
    setPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  return (
    <div className="space-y-2">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
        disabled={isUploading}
      />
      {preview ? (
        <div className="relative w-full h-36 rounded-lg overflow-hidden border border-border bg-muted">
          <img
            src={preview}
            alt="Preview"
            className="w-full h-full object-cover"
          />
          {isUploading && (
            <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-white" />
              <span className="text-white text-xs">{progress}%</span>
            </div>
          )}
          {!isUploading && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute top-2 right-2 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isUploading}
          className="w-full h-36 rounded-lg border-2 border-dashed border-border hover:border-primary/50 bg-muted/30 hover:bg-muted/60 transition-colors flex flex-col items-center justify-center gap-2 text-muted-foreground hover:text-foreground"
        >
          <Upload className="h-7 w-7" />
          <span className="text-sm font-medium">Click to upload image</span>
          <span className="text-xs">JPG, PNG, WebP</span>
        </button>
      )}
      {preview && !isUploading && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="h-4 w-4 mr-2" /> Change image
        </Button>
      )}
    </div>
  );
}

type NavTab = "overview" | "menu" | "orders" | "offers" | "raw_materials" | "analytics" | "expenses" | "qr" | "printers" | "backups" | "users" | "settings";

export default function AdminDashboard() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: settings } = useGetSettings();
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [visitedTabs, setVisitedTabs] = useState<Set<NavTab>>(() => new Set());
  const activeTabRef = useRef<NavTab>("overview");
  activeTabRef.current = activeTab;

  const switchTab = (tab: NavTab) => {
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
    setActiveTab(tab);
  };
  const [menuImportOpen, setMenuImportOpen] = useState(false);
  const [menuLimit, setMenuLimit] = useState<20 | 50 | 100>(20);
  const [menuPage, setMenuPage] = useState(1);
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [itemSizes, setItemSizes] = useState<{ label: string; price: string }[]>([]);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<{ id: number; name: string; sort_order: number; walkinOnly?: boolean } | null>(null);
  const [newOrderPopup, setNewOrderPopup] = useState(false);
  const [latestOrder, setLatestOrder] = useState<any>(null);
  // const [audioEnabled, setAudioEnabled] = useState(false);
  const [notificationTitle, setNotificationTitle] = useState("");
  const adminMainRef = useRef<HTMLElement>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = (opts: any) => opts;
  const {
    data: meResponse,
    isLoading: meLoading,
    isFetching: meFetching,
    isError: meError,
  } = useGetMe({ query: q({ retry: false }) });
  const me = meResponse?.user;
  const hideTodaySell = isCashierRole(me);
  const canViewSummary = hasUserPermission(me, "overview", "menu");
  const canViewOrders = hasUserPermission(me, "overview", "orders");
  const { data: orders = [], refetch: refetchOrders } = useListOrders({
    query: q({
      enabled: Boolean(me && canViewOrders),
      refetchInterval: activeTab === "overview" ? 45000 : false,
    }),
  });
  const fetchOrders = () => {
    void refetchOrders({ cancelRefetch: true });
  };
  const { data: summary, isLoading: summaryLoading } = useGetMenuSummary({
    query: q({ enabled: Boolean(me && canViewSummary) }),
  });
  const { data: items, isLoading: itemsLoading } = useListMenuItems(
    { includeWalkinOnly: true },
    {
      query: q({ enabled: Boolean(me && canViewSummary) }),
    },
  );
  const { data: categories } = useListCategories({
    includeWalkinOnly: true,
    query: q({ enabled: Boolean(me && canViewSummary) }),
  });

  const sortedMenuItems = useMemo(
    () =>
      [...(items ?? [])].sort(
        (a, b) => a.categoryId - b.categoryId || a.sortOrder - b.sortOrder,
      ),
    [items],
  );
  const totalMenuPages = Math.max(1, Math.ceil(sortedMenuItems.length / menuLimit));
  const safeMenuPage = Math.min(menuPage, totalMenuPages);
  const paginatedMenuItems = useMemo(() => {
    const start = (safeMenuPage - 1) * menuLimit;
    return sortedMenuItems.slice(start, start + menuLimit);
  }, [sortedMenuItems, safeMenuPage, menuLimit]);
  const overviewStats = useMemo(() => {
    const now = new Date();
    const { year: istYear, month: istMonth, day: istDay } = getIndiaDateParts(now);
    const yesterday = makeIndiaDate(istYear, istMonth, istDay - 1, false);
    const todayKey = formatDateKey(now);
    const yesterdayKey = formatDateKey(yesterday);

    let pendingOrders = 0;
    let activeOrders = 0;
    const todayOrders: any[] = [];
    const validOrders: any[] = [];

    for (const o of orders as any[]) {
      if (isLiveSessionOrder(o)) {
        if (o.status === "pending") pendingOrders++;
        if (!["completed", "cancelled"].includes(o.status || "")) activeOrders++;
      }
      if (!isCancelledOrder(o)) {
        validOrders.push(o);
        if (formatDateKey(new Date(o.created_at)) === todayKey) {
          todayOrders.push(o);
        }
      }
    }

    const todaySell = calculateDaySellTotal(
      validOrders,
      (o) => formatDateKey(new Date(o.created_at || "")) === todayKey,
    );
    const yesterdaySell = calculateDaySellTotal(
      validOrders,
      (o) => formatDateKey(new Date(o.created_at || "")) === yesterdayKey,
    );
    const revenueDelta =
      yesterdaySell > 0
        ? ((todaySell - yesterdaySell) / yesterdaySell) * 100
        : todaySell > 0
          ? 100
          : 0;
    const avgOrderToday = todayOrders.length ? todaySell / todayOrders.length : 0;

    return {
      pendingOrders,
      activeOrders,
      todayOrders,
      todaySell,
      yesterdaySell,
      revenueDelta,
      avgOrderToday,
    };
  }, [orders]);

  // const [orders, setOrders] = useState<any[]>([]);

  const logoutMutation = useLogout();
  const deleteItemMutation = useDeleteMenuItem();
  const createItemMutation = useCreateMenuItem();
  const updateItemMutation = useUpdateMenuItem();
  const createCategoryMutation = useCreateCategory();
  const updateCategoryMutation = useUpdateCategory();
  const deleteCategoryMutation = useDeleteCategory();

  const itemForm = useForm<MenuItemFormValues>({
    resolver: zodResolver(menuItemSchema),
    defaultValues: {
      name: "",
      description: "",
      price: 0,
      imageUrl: "",
      categoryId: 0,
      available: true,
      sortOrder: 0,
      isVeg: true,
      isBestseller: false,
      isSpicy: false,
      walkinOnly: false,
    },
  });

  const categoryForm = useForm<CategoryFormValues>({
    resolver: zodResolver(categorySchema),
    defaultValues: { name: "", sortOrder: 0, walkinOnly: false },
  });

  React.useEffect(() => {
    if (!meLoading && !meFetching && !me) setLocation("/admin/login");
  }, [meLoading, meFetching, me, setLocation]);

  useGSAP(
    () => {
      if (meLoading || !me || !adminMainRef.current) return;
      const targets = Array.from(adminMainRef.current.children);
      if (targets.length === 0) return;
      animateStaggerIn(targets, {
        y: 8,
        duration: 0.24,
        stagger: 0.03,
      });
    },
    { scope: adminMainRef, dependencies: [meLoading, Boolean(me)] },
  );

  const NAV_TAB_ORDER: NavTab[] = [
    "overview",
    "menu",
    "orders",
    "offers",
    "raw_materials",
    "analytics",
    "expenses",
    "qr",
    "printers",
    "backups",
    "users",
    "settings",
  ];
  const resolvedTab: NavTab | null = (() => {
    if (!me) return activeTab;
    if (hasUserPermission(me, activeTab)) return activeTab;
    return NAV_TAB_ORDER.find((tab) => hasUserPermission(me, tab)) ?? null;
  })();

  React.useEffect(() => {
    if (!me || !resolvedTab) return;
    setVisitedTabs((prev) => {
      if (prev.has(resolvedTab)) return prev;
      const next = new Set(prev);
      next.add(resolvedTab);
      return next;
    });
  }, [me, resolvedTab]);

  React.useEffect(() => {
    if (!me) return;
    const allowedTabs = NAV_TAB_ORDER.filter((tab) => hasUserPermission(me, tab) && TAB_LOADERS[tab]);
    const timer = window.setTimeout(() => {
      for (const tab of allowedTabs) {
        void TAB_LOADERS[tab]?.().catch(() => {});
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [me]);

  React.useEffect(() => {
    initOrderNotificationSound();
  }, []);

  React.useEffect(() => {
    if (!canViewOrders) return;
    joinAdminRoom();

    const unsubCreated = onOrderCreated((newOrder) => {
      setLatestOrder(newOrder);
      if (newOrder?.id) upsertOrderInCache(queryClient, newOrder);
      const isPendingGuestOrder = newOrder?.status === "pending";
      if (isPendingGuestOrder) {
        setNewOrderPopup(true);
        toast({
          title: "🔔 New Table Order!",
          description: `Order #${getOrderDisplayNumber(newOrder)}`,
        });

        playOrderNotificationSound();
        void showHiddenAdminOrderNotification(newOrder);

        setTimeout(() => {
          setNewOrderPopup(false);
        }, 8000);
      }
    });

    const unsubUpdated = onOrderUpdated((updatedOrder) => {
      setLatestOrder(updatedOrder);
      if (updatedOrder?.id) upsertOrderInCache(queryClient, updatedOrder);
      setNewOrderPopup(true);
      toast({
        title: "➕ Order Updated",
        description: `Items added to Order #${getOrderDisplayNumber(updatedOrder)}`,
      });

      playOrderNotificationSound();
      void showHiddenAdminOrderNotification(updatedOrder);

      setTimeout(() => {
        setNewOrderPopup(false);
      }, 8000);
    });

    const unsubStatus = onOrderStatusChanged((data) => {
      if (data?.id) applyOrderStatusPatchInCache(queryClient, data);
    });

    const unsubDeleted = onOrderDeleted((data) => {
      if (data?.id) removeOrderFromCache(queryClient, data.id);
    });

    const unsubSessionFinished = onSessionFinished(() => {
      if (activeTabRef.current === "overview") {
        fetchOrders();
      }
    });

    const unsubReconnect = onSocketConnect(() => {
      joinAdminRoom();
      fetchOrders();
    });

    return () => {
      unsubCreated();
      unsubUpdated();
      unsubStatus();
      unsubDeleted();
      unsubSessionFinished();
      unsubReconnect();
    };
  }, [canViewOrders]);

  if (
    meLoading ||
    (activeTab === "overview" && canViewSummary && (itemsLoading || summaryLoading))
  ) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (!me) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const handleLogout = () => {
    logoutMutation.mutate(undefined, {
      onSuccess: () => {
        queryClient.setQueryData(getGetMeQueryKey(), null);
        setLocation("/admin/login");
      },
    });
  };

  const handleDeleteItem = (id: number) => {
    if (!window.confirm("Delete this item?")) return;
    deleteItemMutation.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListMenuItemsQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getGetMenuSummaryQueryKey(),
          });
          toast({ description: "Item deleted" });
        },
      },
    );
  };

  const handleDeleteCategory = (id: number) => {
    if (!window.confirm("Delete this category?")) return;
    deleteCategoryMutation.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListCategoriesQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getListMenuItemsQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getGetMenuSummaryQueryKey(),
          });
          toast({ description: "Category deleted" });
        },
      },
    );
  };

  const openEditItemDialog = (item: any) => {
    setEditingItem(item);
    itemForm.reset({
      name: item.name,
      description: item.description || "",
      price: item.price,
      imageUrl: item.imageUrl || "",
      categoryId: item.categoryId,
      available: item.available,
      sortOrder: item.sortOrder,
      isVeg: item.isVeg ?? true,
      isBestseller: item.isBestseller ?? false,
      isSpicy: item.isSpicy ?? false,
      trackInventory: item.trackInventory ?? false,
      inventoryQuantity: item.inventoryQuantity ?? 0,
      inventoryUnit: item.inventoryUnit || "portions",
      lowStockThreshold: item.lowStockThreshold ?? 5,
      walkinOnly: item.walkinOnly ?? false,
    });
    setItemSizes(
      Array.isArray(item.sizes)
        ? item.sizes.map((s: any) => ({
            label: String(s.label || ""),
            price: String(s.price ?? ""),
          }))
        : [],
    );
    setItemDialogOpen(true);
  };

  const openNewItemDialog = () => {
    setEditingItem(null);
    itemForm.reset({
      name: "",
      description: "",
      price: 0,
      imageUrl: "",
      categoryId: categories?.[0]?.id || 0,
      available: true,
      sortOrder: 0,
      isVeg: true,
      isBestseller: false,
      isSpicy: false,
      trackInventory: false,
      inventoryQuantity: 0,
      inventoryUnit: "portions",
      lowStockThreshold: 5,
      walkinOnly: false,
    });
    setItemSizes([]);
    setItemDialogOpen(true);
  };

  const onItemSubmit = (data: MenuItemFormValues) => {
    const cleanedSizes = itemSizes
      .map((s) => ({ label: s.label.trim(), price: Number(s.price) }))
      .filter((s) => s.label.length > 0 && Number.isFinite(s.price) && s.price >= 0);
    const payload = {
      ...data,
      imageUrl: data.imageUrl || undefined,
      description: data.description || undefined,
      sizes: cleanedSizes,
    };
    if (editingItem) {
      updateItemMutation.mutate(
        { id: editingItem.id, data: payload },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({
              queryKey: getListMenuItemsQueryKey(),
            });
            queryClient.invalidateQueries({
              queryKey: getGetMenuSummaryQueryKey(),
            });
            setItemDialogOpen(false);
            toast({ description: "Item updated" });
          },
        },
      );
    } else {
      createItemMutation.mutate(
        { data: payload },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({
              queryKey: getListMenuItemsQueryKey(),
            });
            queryClient.invalidateQueries({
              queryKey: getGetMenuSummaryQueryKey(),
            });
            setItemDialogOpen(false);
            toast({ description: "Item created" });
          },
        },
      );
    }
  };

  const openNewCategoryDialog = () => {
    setEditingCategory(null);
    categoryForm.reset({ name: "", sortOrder: 0, walkinOnly: false });
    setCategoryDialogOpen(true);
  };

  const openEditCategoryDialog = (category: { id: number; name: string; sort_order: number; walkinOnly?: boolean }) => {
    setEditingCategory(category);
    categoryForm.reset({
      name: category.name,
      sortOrder: category.sort_order ?? 0,
      walkinOnly: Boolean(category.walkinOnly),
    });
    setCategoryDialogOpen(true);
  };

  const onCategorySubmit = (data: CategoryFormValues) => {
    const trimmedName = data.name.trim();
    if (editingCategory) {
      updateCategoryMutation.mutate(
        { id: editingCategory.id, data: { name: trimmedName, sort_order: data.sortOrder, walkinOnly: data.walkinOnly } },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
            queryClient.invalidateQueries({ queryKey: getListMenuItemsQueryKey() });
            queryClient.invalidateQueries({ queryKey: getGetMenuSummaryQueryKey() });
            setCategoryDialogOpen(false);
            setEditingCategory(null);
            categoryForm.reset();
            toast({ description: "Category updated" });
          },
          onError: (err: any) => {
            toast({ variant: "destructive", title: "Failed to update category", description: err?.message });
          },
        },
      );
      return;
    }

    createCategoryMutation.mutate(
      { data: { name: trimmedName, sortOrder: data.sortOrder, walkinOnly: data.walkinOnly } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListCategoriesQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getGetMenuSummaryQueryKey(),
          });
          setCategoryDialogOpen(false);
          categoryForm.reset();
          toast({ description: "Category created" });
        },
      },
    );
  };

  const {
    pendingOrders,
    activeOrders,
    todayOrders,
    todaySell,
    yesterdaySell,
    revenueDelta,
    avgOrderToday,
  } = overviewStats;

  const ALL_NAV_ITEMS: { tab: NavTab; label: string; icon: React.ReactNode }[] = [
    { tab: "overview", label: "Overview", icon: <LayoutDashboard size={16} /> },
    { tab: "menu", label: "Menu", icon: <UtensilsCrossed size={16} /> },
    { tab: "orders", label: "Orders", icon: <ClipboardList size={16} /> },
    { tab: "offers", label: "Offers & Combos", icon: <Percent size={16} /> },
    { tab: "raw_materials", label: "Raw Materials", icon: <Boxes size={16} /> },
    {
      tab: "analytics",
      label: "Analytics",
      icon: <BarChart3 size={16} />,
    },
    { tab: "expenses", label: "Expense Management", icon: <Wallet size={16} /> },
    { tab: "qr", label: "QR Codes", icon: <QrCode size={16} /> },
    { tab: "printers", label: "Printers", icon: <Printer size={16} /> },
    { tab: "backups", label: "Backups & Restore", icon: <Archive size={16} /> },
    { tab: "users", label: "Users & Roles", icon: <ShieldCheck size={16} /> },
    { tab: "settings", label: "Settings", icon: <Settings size={16} /> },
  ];
  const NAV_ITEMS = ALL_NAV_ITEMS.filter(({ tab }) => hasUserPermission(me, tab));

  return (
    <div className="min-h-[100dvh] bg-background flex flex-col">
      {/* Header */}
      <header className="border-b border-border/80 bg-card/98 sticky top-0 z-20 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex shrink-0 items-center gap-2">
              <img
                src="/kusum-kunja-cafe-logo.webp"
                alt="Kusum Kunja Café logo"
                className="w-9 h-9 rounded-full object-cover border border-[#ECD7A9] shadow-2xs"
              />
              <h1 className="whitespace-nowrap text-base sm:text-lg xl:text-xl font-serif font-bold text-foreground tracking-tight">
                Kusum Kunja Café
              </h1>
            </div>
            <nav className="hidden 2xl:flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto scrollbar-none">
              {NAV_ITEMS.map(({ tab, label, icon }) => (
                <button
                  key={tab}
                  onClick={() => switchTab(tab)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1.5 rounded-lg text-[11px] font-semibold tracking-wide transition-colors ${
                    resolvedTab === tab
                      ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9] shadow-2xs"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-transparent"
                  }`}
                >
                  {icon} {label}
                  {tab === "orders" && pendingOrders > 0 && (
                    <span className="ml-1 bg-rose-600 text-white text-[10px] font-bold rounded-full px-1.5 py-0.2 animate-pulse">
                      {pendingOrders}
                    </span>
                  )}
                </button>
              ))}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canViewOrders && (
              <button
                type="button"
                onClick={() => switchTab("orders")}
                title={
                  pendingOrders > 0
                    ? `${pendingOrders} pending guest order(s) waiting for acceptance`
                    : "View orders"
                }
                aria-label={
                  pendingOrders > 0
                    ? `${pendingOrders} pending orders waiting for acceptance`
                    : "View orders"
                }
                className={`relative inline-flex items-center justify-center h-8 w-8 rounded-md border transition-all cursor-pointer ${
                  pendingOrders > 0
                    ? "bg-rose-600 text-white border-rose-700 hover:bg-rose-700 shadow-md shadow-rose-500/40 ring-2 ring-rose-400/70 animate-pulse"
                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60"
                }`}
              >
                <Bell size={15} className={pendingOrders > 0 ? "animate-bounce" : ""} />
                {pendingOrders > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-white text-rose-700 border border-rose-300 text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                    {pendingOrders > 99 ? "99+" : pendingOrders}
                  </span>
                )}
              </button>
            )}
            {me.roleName && (
              <Badge variant="outline" className="hidden xl:inline-flex border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] text-[10px]">
                {me.roleName}
              </Badge>
            )}
            <span
              title={me.email}
              className="hidden 2xl:block max-w-[165px] truncate text-xs font-medium text-muted-foreground px-2.5 py-1 rounded-md bg-muted/50 border border-border/60"
            >
              {me.email}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              disabled={logoutMutation.isPending}
              className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {/* Mobile nav */}
        <div className="2xl:hidden flex overflow-x-auto gap-1 px-4 pb-2 scrollbar-none">
          {NAV_ITEMS.map(({ tab, label, icon }) => (
            <button
              key={tab}
              onClick={() => switchTab(tab)}
              className={`flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                resolvedTab === tab
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground"
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>
        <AdminNotificationBridge />
      </header>

      <main ref={adminMainRef} className="flex-1 max-w-7xl mx-auto w-full px-4 py-6">

        {/* OVERVIEW */}
        {(resolvedTab === "overview" || visitedTabs.has("overview")) && (
          <div className={resolvedTab === "overview" ? "space-y-6" : "hidden"}>
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary">
                  Command center
                </p>
                <h2 className="mt-1 text-3xl font-serif font-bold text-foreground">
                  Overview
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Live snapshot of orders, revenue, and restaurant operations.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!hideTodaySell && (
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                      revenueDelta >= 0
                        ? "bg-emerald-500/15 text-emerald-700"
                        : "bg-red-500/15 text-red-700"
                    }`}
                  >
                    {revenueDelta >= 0 ? "+" : ""}
                    {Math.round(revenueDelta)}% vs yesterday
                  </span>
                )}
                <Button variant="outline" size="sm" onClick={fetchOrders}>
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Refresh
                </Button>
              </div>
            </div>

            <section
              className={`grid gap-4 md:grid-cols-2 ${
                hideTodaySell ? "xl:grid-cols-3" : "xl:grid-cols-4"
              }`}
            >
              {!hideTodaySell && (
                <OverviewMetricTile
                  icon={<BadgeIndianRupee className="h-5 w-5" />}
                  label="Today's Sell"
                  value={formatCurrency(todaySell)}
                  detail={`${todayOrders.length} orders today`}
                />
              )}
              <OverviewMetricTile
                icon={<Clock3 className="h-5 w-5" />}
                label="Pending orders"
                value={pendingOrders.toString()}
                detail={`${activeOrders} active in pipeline`}
              />
              <OverviewMetricTile
                icon={<UtensilsCrossed className="h-5 w-5" />}
                label="Menu items"
                value={(summary?.totalItems ?? 0).toString()}
                detail={`${summary?.totalCategories ?? 0} categories live`}
              />
              <OverviewMetricTile
                icon={<ArrowUpRight className="h-5 w-5" />}
                label="Average ticket"
                value={formatCurrency(avgOrderToday)}
                detail="Per order today"
              />
            </section>

            <section className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
              <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h3 className="font-serif text-xl font-semibold">
                      Recent orders
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Latest tickets flowing through the kitchen.
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                    onClick={() => switchTab("orders")}
                  >
                    View all
                    <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                </div>
                {(orders as any[]).length === 0 ? (
                  <div className="border border-dashed border-border bg-card/70 rounded-lg px-6 py-10 text-center">
                    <Sparkles className="mx-auto h-7 w-7 text-secondary" />
                    <h4 className="mt-3 font-serif font-semibold">
                      No orders yet
                    </h4>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Orders will appear here as customers start scanning.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                          <th className="py-3 font-semibold">Order</th>
                          <th className="py-3 font-semibold">Table</th>
                          <th className="py-3 font-semibold">Time</th>
                          <th className="py-3 font-semibold">Status</th>
                          <th className="py-3 text-right font-semibold">
                            Value
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(orders as any[]).slice(0, 6).map((o: any) => (
                          <tr
                            key={o.id}
                            className="border-b border-border/60"
                          >
                            <td className="py-3 font-bold">#{o.id}</td>
                            <td className="py-3 text-muted-foreground">
                              {o.table_id || o.tableNumber
                                ? `Table ${o.table_id ?? o.tableNumber}`
                                : "Walk-in"}
                            </td>
                            <td className="py-3 text-muted-foreground">
                              {new Date(o.created_at).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </td>
                            <td className="py-3">
                              <span
                                className="inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1 text-xs font-bold capitalize"
                                style={{
                                  color:
                                    OVERVIEW_STATUS_COLORS[o.status] ||
                                    "#78716c",
                                }}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{
                                    backgroundColor:
                                      OVERVIEW_STATUS_COLORS[o.status] ||
                                      "#78716c",
                                  }}
                                />
                                {o.status || "unknown"}
                              </span>
                            </td>
                            <td className="py-3 text-right font-bold">
                              {formatCurrency(Number(o.total ?? 0))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
                <OverviewInsightTile
                  icon={<ShoppingBag className="h-5 w-5" />}
                  label="Active pipeline"
                  value={`${activeOrders} orders`}
                  detail={
                    pendingOrders > 0
                      ? `${pendingOrders} waiting for kitchen confirmation`
                      : "No pending tickets right now"
                  }
                />
                <OverviewInsightTile
                  icon={<Activity className="h-5 w-5" />}
                  label="Menu coverage"
                  value={`${summary?.totalItems ?? 0} dishes`}
                  detail={`Organized across ${summary?.totalCategories ?? 0} categories`}
                />
                <OverviewInsightTile
                  icon={<Layers className="h-5 w-5" />}
                  label="Operations"
                  value="Quick actions"
                  detail="Jump straight into the tools you use most."
                />
              </div>
            </section>

            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <OverviewActionCard
                icon={<UtensilsCrossed className="h-4 w-4" />}
                title="Manage menu"
                description="Add items, update pricing, and control availability."
                onClick={() => switchTab("menu")}
              />
              <OverviewActionCard
                icon={<ClipboardList className="h-4 w-4" />}
                title="View orders"
                description={
                  pendingOrders > 0
                    ? `${pendingOrders} pending tickets need attention.`
                    : "Monitor live order flow and status updates."
                }
                badge={
                  pendingOrders > 0 ? `${pendingOrders} pending` : undefined
                }
                onClick={() => switchTab("orders")}
              />
              <OverviewActionCard
                icon={<BarChart3 className="h-4 w-4" />}
                title="Open analytics"
                description="Dive into revenue trends, peak hours, and top sellers."
                onClick={() => switchTab("analytics")}
              />
              <OverviewActionCard
                icon={<QrCode className="h-4 w-4" />}
                title="QR codes"
                description="Generate table QR codes for contactless ordering."
                onClick={() => switchTab("qr")}
              />
            </section>
          </div>
        )}

        {/* MENU TAB */}
        {(resolvedTab === "menu" || visitedTabs.has("menu")) && (
          <div className={resolvedTab === "menu" ? "flex flex-col md:flex-row gap-6 items-start" : "hidden"}>
            <div className="w-full md:w-3/4 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-2xl font-serif font-bold text-foreground">
                  Menu Items
                </h2>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setMenuImportOpen(true)}>
                    <Upload className="h-4 w-4 mr-2" />
                    Import CSV
                  </Button>
                  <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}>
                    <DialogTrigger asChild>
                      <Button onClick={openNewItemDialog}>
                        <Plus className="h-4 w-4 mr-2" />
                        Add Item
                      </Button>
                    </DialogTrigger>
                  <DialogContent className="sm:max-w-[540px] max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>
                        {editingItem ? "Edit Item" : "Add Menu Item"}
                      </DialogTitle>
                    </DialogHeader>
                    <Form {...itemForm}>
                      <form
                        onSubmit={itemForm.handleSubmit(onItemSubmit)}
                        className="space-y-4"
                      >
                        <FormField
                          control={itemForm.control}
                          name="name"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Name</FormLabel>
                              <FormControl>
                                <Input {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <div className="grid grid-cols-2 gap-4">
                          <FormField
                            control={itemForm.control}
                            name="price"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>Price (₹)</FormLabel>
                                <FormControl>
                                  <Input type="number" step="0.01" {...field} />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                          <FormField
                            control={itemForm.control}
                            name="categoryId"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>Category</FormLabel>
                                <Select
                                  onValueChange={(v) =>
                                    field.onChange(Number(v))
                                  }
                                  value={
                                    field.value
                                      ? String(field.value)
                                      : undefined
                                  }
                                >
                                  <FormControl>
                                    <SelectTrigger>
                                      <SelectValue placeholder="Select" />
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {categories?.map((c) => (
                                      <SelectItem
                                        key={c.id}
                                        value={String(c.id)}
                                      >
                                        {c.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>
                        <FormField
                          control={itemForm.control}
                          name="description"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Description</FormLabel>
                              <FormControl>
                                <Textarea rows={2} {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={itemForm.control}
                          name="imageUrl"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Item Image</FormLabel>
                              <FormControl>
                                <div className="space-y-2">
                                  <ImageUploadField
                                    value={field.value ?? ""}
                                    onChange={field.onChange}
                                  />
                                  <Input
                                    placeholder="Or paste image URL (https://...)"
                                    {...field}
                                    value={field.value ?? ""}
                                  />
                                </div>
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <div className="space-y-2 rounded-lg border p-3">
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="text-sm font-medium">Size Options (Optional)</span>
                              <p className="text-xs text-muted-foreground">
                                Add sizes like Regular / Large or Half / Full with their own prices.
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setItemSizes((prev) => [...prev, { label: "", price: "" }])
                              }
                            >
                              <Plus className="h-3.5 w-3.5 mr-1" /> Add Size
                            </Button>
                          </div>
                          {itemSizes.length > 0 && (
                            <div className="space-y-2 pt-1">
                              {itemSizes.map((sz, idx) => (
                                <div key={idx} className="flex items-center gap-2">
                                  <Input
                                    placeholder="Size (e.g. Regular)"
                                    value={sz.label}
                                    onChange={(e) =>
                                      setItemSizes((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, label: e.target.value } : row,
                                        ),
                                      )
                                    }
                                  />
                                  <Input
                                    type="number"
                                    min="0"
                                    step="1"
                                    placeholder="Price (₹)"
                                    className="w-28"
                                    value={sz.price}
                                    onChange={(e) =>
                                      setItemSizes((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, price: e.target.value } : row,
                                        ),
                                      )
                                    }
                                  />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={() =>
                                      setItemSizes((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                  >
                                    <X className="h-4 w-4 text-muted-foreground" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                          <FormField
                            control={itemForm.control}
                            name="isVeg"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                                <FormLabel className="text-sm">Veg</FormLabel>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                          <FormField
                            control={itemForm.control}
                            name="isBestseller"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                                <FormLabel className="text-sm">Best</FormLabel>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                          <FormField
                            control={itemForm.control}
                            name="isSpicy"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                                <FormLabel className="text-sm">Spicy</FormLabel>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <FormField
                            control={itemForm.control}
                            name="sortOrder"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>Sort Order</FormLabel>
                                <FormControl>
                                  <Input type="number" {...field} />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                          <FormField
                            control={itemForm.control}
                            name="available"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 mt-[24px] gap-2">
                                <div className="space-y-0.5">
                                  <FormLabel className="text-sm font-semibold">
                                    In Stock (Available)
                                  </FormLabel>
                                  <p className="text-[11px] text-muted-foreground leading-tight">
                                    Turn off only when out of stock (hides from QR &amp; Walk-in).
                                  </p>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                        </div>

                        {/* Walk-in / Admin Only Visibility */}
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                          <FormField
                            control={itemForm.control}
                            name="walkinOnly"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between gap-3">
                                <div className="space-y-0.5">
                                  <FormLabel className="text-sm font-semibold">Walk-in / Admin Only</FormLabel>
                                  <p className="text-[11px] text-muted-foreground">
                                    Hide from customer QR menu. Only visible when Admin creates Walk-in / Add Items orders.
                                  </p>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                        </div>

                        {/* Inventory Tracking Section */}
                        <div className="rounded-xl border border-border p-3 space-y-3 bg-muted/20">
                          <FormField
                            control={itemForm.control}
                            name="trackInventory"
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between">
                                <div className="space-y-0.5">
                                  <FormLabel className="text-sm font-semibold">Track Stock Inventory</FormLabel>
                                  <p className="text-[11px] text-muted-foreground">
                                    Track stock quantity and automatically deduct when ordered.
                                  </p>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />

                          {itemForm.watch("trackInventory") && (
                            <div className="grid grid-cols-3 gap-3 pt-1">
                              <FormField
                                control={itemForm.control}
                                name="inventoryQuantity"
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className="text-xs">Opening Stock</FormLabel>
                                    <FormControl>
                                      <Input type="number" step="any" min="0" {...field} className="h-8 text-xs" />
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              <FormField
                                control={itemForm.control}
                                name="inventoryUnit"
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className="text-xs">Unit</FormLabel>
                                    <FormControl>
                                      <Input placeholder="portions, cups" {...field} className="h-8 text-xs" />
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              <FormField
                                control={itemForm.control}
                                name="lowStockThreshold"
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel className="text-xs">Low Stock Alert</FormLabel>
                                    <FormControl>
                                      <Input type="number" min="0" {...field} className="h-8 text-xs" />
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                            </div>
                          )}
                        </div>
                        <Button
                          type="submit"
                          className="w-full"
                          disabled={
                            createItemMutation.isPending ||
                            updateItemMutation.isPending
                          }
                        >
                          {createItemMutation.isPending ||
                          updateItemMutation.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                          ) : null}
                          {editingItem ? "Save Changes" : "Create Item"}
                        </Button>
                      </form>
                    </Form>
                  </DialogContent>
                </Dialog>
                </div>
              </div>
              <CsvImportDialog
                open={menuImportOpen}
                onOpenChange={setMenuImportOpen}
                defaultKind="menu"
                onImported={() => {
                  queryClient.invalidateQueries({ queryKey: getListMenuItemsQueryKey() });
                  queryClient.invalidateQueries({ queryKey: getListCategoriesQueryKey() });
                  queryClient.invalidateQueries({ queryKey: getGetMenuSummaryQueryKey() });
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <p className="tabular-nums" aria-live="polite">
                  {sortedMenuItems.length === 0
                    ? "0 menu items"
                    : `Showing ${(safeMenuPage - 1) * menuLimit + 1}–${Math.min(
                        safeMenuPage * menuLimit,
                        sortedMenuItems.length,
                      )} of ${sortedMenuItems.length} items`}
                </p>
                <div
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-0.5"
                  role="group"
                  aria-label="Menu items per page"
                >
                  <span className="px-2 text-[11px] font-medium text-muted-foreground">Show</span>
                  {([20, 50, 100] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setMenuLimit(opt);
                        setMenuPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        menuLimit === opt
                          ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-card rounded-xl border border-border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12"></TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead className="hidden md:table-cell">
                        Category
                      </TableHead>
                      <TableHead>Price</TableHead>
                      <TableHead className="hidden sm:table-cell">
                        Tags
                      </TableHead>
                      <TableHead className="hidden sm:table-cell">
                        Status
                      </TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedMenuItems.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={7}
                          className="h-28 text-center text-muted-foreground"
                        >
                          No items. Add your first item.
                        </TableCell>
                      </TableRow>
                    ) : (
                      paginatedMenuItems.map((item) => {
                          const imgSrc = getImageSrc(item.imageUrl);
                          return (
                            <TableRow key={item.id}>
                              <TableCell>
                                {imgSrc ? (
                                  <div className="w-9 h-9 rounded overflow-hidden bg-muted">
                                    <img
                                      src={imgSrc}
                                      alt={item.name}
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover"
                                    />
                                  </div>
                                ) : (
                                  <div className="w-9 h-9 rounded bg-muted flex items-center justify-center text-muted-foreground">
                                    <ImageIcon className="h-4 w-4" />
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="font-medium text-sm">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span>{item.name}</span>
                                  {(item.walkinOnly || item.categoryWalkinOnly) && (
                                    <Badge
                                      variant="outline"
                                      className="bg-amber-500/10 text-amber-800 border-amber-500/30 text-[10px] font-semibold px-1.5 py-0"
                                    >
                                      Walk-in Only
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                                {item.categoryName}
                              </TableCell>
                              <TableCell className="text-sm font-semibold">
                                ₹{Number(item.price).toFixed(0)}
                                {Array.isArray((item as any).sizes) && (item as any).sizes.length > 0 && (
                                  <div className="text-[11px] font-normal text-muted-foreground mt-0.5">
                                    {(item as any).sizes
                                      .map((s: any) => `${s.label} ₹${Number(s.price).toFixed(0)}`)
                                      .join(" · ")}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="hidden sm:table-cell">
                                <div className="flex gap-1">
                                  <span
                                    className={`w-3 h-3 rounded-sm border-2 flex items-center justify-center ${(item as any).isVeg ? "border-green-500" : "border-red-500"}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${(item as any).isVeg ? "bg-green-500" : "bg-red-500"}`}
                                    />
                                  </span>
                                  {(item as any).isBestseller && (
                                    <span className="text-[10px] px-1 bg-amber-500/15 text-amber-400 rounded font-semibold">
                                      ⭐
                                    </span>
                                  )}
                                  {(item as any).isSpicy && (
                                    <span className="text-[10px] px-1 bg-red-500/15 text-red-400 rounded font-semibold">
                                      🌶
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="hidden sm:table-cell">
                                {item.available ? (
                                  <Badge
                                    variant="outline"
                                    className="bg-green-500/10 text-green-500 border-green-500/20 text-xs"
                                  >
                                    <CheckCircle className="w-3 h-3 mr-1" />
                                    On
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="bg-destructive/10 text-destructive border-destructive/20 text-xs"
                                  >
                                    <XCircle className="w-3 h-3 mr-1" />
                                    Off
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={() => openEditItemDialog(item)}
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                                    onClick={() => handleDeleteItem(item.id)}
                                    disabled={
                                      deleteItemMutation.isPending &&
                                      (deleteItemMutation.variables as any)
                                        ?.id === item.id
                                    }
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })
                    )}
                  </TableBody>
                </Table>
              </div>
              {totalMenuPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <span className="text-muted-foreground tabular-nums">
                    Page {safeMenuPage} of {totalMenuPages}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={safeMenuPage <= 1}
                      onClick={() => setMenuPage((p) => Math.max(1, p - 1))}
                      className="h-8 px-3 text-xs"
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={safeMenuPage >= totalMenuPages}
                      onClick={() => setMenuPage((p) => Math.min(totalMenuPages, p + 1))}
                      className="h-8 px-3 text-xs"
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="w-full md:w-1/4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-serif font-bold text-foreground">
                  Categories
                </h2>
                <Dialog
                  open={categoryDialogOpen}
                  onOpenChange={(open) => {
                    setCategoryDialogOpen(open);
                    if (!open) setEditingCategory(null);
                  }}
                >
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm" onClick={openNewCategoryDialog}>
                      <Plus className="h-4 w-4 mr-1" />
                      New
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-[380px]">
                    <DialogHeader>
                      <DialogTitle>{editingCategory ? "Edit Category" : "Add Category"}</DialogTitle>
                    </DialogHeader>
                    <Form {...categoryForm}>
                      <form
                        onSubmit={categoryForm.handleSubmit(onCategorySubmit)}
                        className="space-y-4"
                      >
                        <FormField
                          control={categoryForm.control}
                          name="name"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Name</FormLabel>
                              <FormControl>
                                <Input {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={categoryForm.control}
                          name="sortOrder"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Sort Order</FormLabel>
                              <FormControl>
                                <Input type="number" {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={categoryForm.control}
                          name="walkinOnly"
                          render={({ field }) => (
                            <FormItem className="flex flex-row items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 gap-3">
                              <div className="space-y-0.5">
                                <FormLabel className="text-sm font-semibold">Walk-in / Admin Only</FormLabel>
                                <p className="text-[11px] text-muted-foreground">
                                  Hide this entire category &amp; its items from the customer QR menu.
                                </p>
                              </div>
                              <FormControl>
                                <Switch
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        <Button
                          type="submit"
                          className="w-full"
                          disabled={createCategoryMutation.isPending || updateCategoryMutation.isPending}
                        >
                          {(createCategoryMutation.isPending || updateCategoryMutation.isPending) ? (
                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                          ) : null}
                          {editingCategory ? "Save Changes" : "Create"}
                        </Button>
                      </form>
                    </Form>
                  </DialogContent>
                </Dialog>
              </div>

              <div className="bg-card rounded-xl border border-border overflow-hidden">
                <Table>
                  <TableBody>
                    {[...(categories ?? [])]
                      .sort((a, b) => a.sort_order - b.sort_order)
                      .map((c) => (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium text-sm">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{c.name}</span>
                              {c.walkinOnly && (
                                <Badge
                                  variant="outline"
                                  className="bg-amber-500/10 text-amber-800 border-amber-500/30 text-[10px] font-semibold px-1.5 py-0"
                                >
                                  Walk-in Only
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => openEditCategoryDialog(c)}
                                title="Edit category"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                                onClick={() => handleDeleteCategory(c.id)}
                                disabled={
                                  deleteCategoryMutation.isPending &&
                                  (deleteCategoryMutation.variables as any)
                                    ?.id === c.id
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    {categories?.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={2}
                          className="text-center text-muted-foreground py-4 text-sm"
                        >
                          No categories
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {(resolvedTab === "orders" || visitedTabs.has("orders")) && (
          <div className={resolvedTab === "orders" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <OrdersPage isActive={resolvedTab === "orders"} currentUser={me} />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "offers" || visitedTabs.has("offers")) && (
          <div className={resolvedTab === "offers" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <OffersPage />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "raw_materials" || visitedTabs.has("raw_materials")) && (
          <div className={resolvedTab === "raw_materials" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <RawMaterialsDashboard />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "analytics" || visitedTabs.has("analytics")) && (
          <div className={resolvedTab === "analytics" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <AnalyticsPage isActive={resolvedTab === "analytics"} />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "expenses" || visitedTabs.has("expenses")) && (
          <div className={resolvedTab === "expenses" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <ExpensesPage isActive={resolvedTab === "expenses"} />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "qr" || visitedTabs.has("qr")) && (
          <div className={resolvedTab === "qr" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <QRPage />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "printers" || visitedTabs.has("printers")) && (
          <div className={resolvedTab === "printers" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <PrinterManagementPanel />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "backups" || visitedTabs.has("backups")) && (
          <div className={resolvedTab === "backups" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <BackupsPage />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "users" || visitedTabs.has("users")) && (
          <div className={resolvedTab === "users" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <UsersAndRolesPage currentUser={me} />
            </Suspense>
          </div>
        )}
        {(resolvedTab === "settings" || visitedTabs.has("settings")) && (
          <div className={resolvedTab === "settings" ? "block" : "hidden"}>
            <Suspense fallback={<TabLoadingFallback />}>
              <SettingsPage />
            </Suspense>
          </div>
        )}
        {resolvedTab === null && (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            Your role ({me.roleName || "Staff"}) has no admin panels enabled. Contact an Owner to
            grant panel access.
          </div>
        )}
      </main>
      {newOrderPopup && (
        <div className="fixed top-5 right-5 z-[9999]">
          {/* <div className="bg-card border border-primary/20 rounded-2xl p-5 shadow-2xl w-80"> */}
          {/* <div className="text-lg font-bold mb-2">{notificationTitle}</div> */}

          {/* <div className="text-sm text-muted-foreground mb-1">
              Order #{latestOrder ? getOrderDisplayNumber(latestOrder) : "-"}
            </div>

            <div className="text-sm text-muted-foreground mb-4">
              ₹{latestOrder?.total ?? 0}
            </div> */}

          {/* <Button className="w-full" onClick={() => setNewOrderPopup(false)}>
              View Order
            </Button> */}
          {/* </div> */}
        </div>
      )}
    </div>
  );
}

function OverviewMetricTile({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs hover:border-[#ECD7A9] transition-all relative overflow-hidden group">
      <div className="absolute top-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-[#B58428]/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
      <div className="flex items-start justify-between gap-3">
        <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] p-2.5 text-[#8E6314] shadow-2xs">
          {icon}
        </div>
        <Activity className="h-4 w-4 text-muted-foreground/40" />
      </div>
      <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-2xl font-bold font-serif text-foreground tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground font-medium">{detail}</p>
    </div>
  );
}

function OverviewInsightTile({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-primary text-primary-foreground p-2.5 shadow-2xs">
          {icon}
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
            {label}
          </p>
          <p className="mt-0.5 text-lg font-serif font-bold text-foreground">{value}</p>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted-foreground leading-relaxed">{detail}</p>
    </div>
  );
}

function OverviewActionCard({
  icon,
  title,
  description,
  badge,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group rounded-xl border border-border/80 bg-card p-5 text-left shadow-xs transition-all hover:border-[#ECD7A9] hover:bg-[#FAF8F5] relative overflow-hidden"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] p-2.5 text-[#8E6314] transition-all group-hover:bg-[#B58428] group-hover:text-white shadow-2xs">
          {icon}
        </div>
        <ArrowUpRight className="h-4 w-4 text-muted-foreground/40 transition-colors group-hover:text-[#8E6314]" />
      </div>
      <div className="mt-4 flex items-center gap-2">
        <p className="font-serif text-base font-bold text-foreground">{title}</p>
        {badge && (
          <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-800">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{description}</p>
    </button>
  );
}
