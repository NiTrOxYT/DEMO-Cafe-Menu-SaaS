import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Category,
  editOrder,
  getCategories,
  getListCategoriesQueryKey,
  getListMenuItemsQueryKey,
  getMenu,
  getOrderDisplayNumber,
  MenuItem,
  Order,
} from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  CheckCircle2,
  Loader2,
  Minus,
  Package,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";

interface EditableOrderItem {
  key: string;
  id?: number;
  menuItemId?: number | null;
  name: string;
  sizeLabel?: string;
  price: number;
  quantity: number;
  variations?: any;
  specialInstructions?: string | null;
  kotId?: number | null;
  kotNumber?: string | null;
}

interface EditOrderDialogProps {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: Order) => void;
}

function formatINR(amount: number) {
  return `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;
}

function getImageSrc(imageUrl?: string | null) {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("/objects/")) return `/api/storage${imageUrl}`;
  return imageUrl;
}

function findMatchingEntry(
  entries: EditableOrderItem[],
  item: MenuItem,
  sizeLabel?: string,
  overridePrice?: number,
): EditableOrderItem | undefined {
  const price = Number(overridePrice ?? item.price ?? 0);
  const displayName = sizeLabel ? `${item.name} (${sizeLabel})` : item.name;
  return entries.find((c) => {
    if (c.menuItemId !== item.id) return false;
    if (sizeLabel) {
      const szLower = sizeLabel.toLowerCase();
      const hasVar = Array.isArray(c.variations)
        ? c.variations.some((v) => String(v).toLowerCase() === szLower)
        : typeof c.variations === "string"
          ? c.variations.toLowerCase() === szLower
          : typeof c.variations?.size === "string"
            ? c.variations.size.toLowerCase() === szLower
            : false;
      return (
        (c.sizeLabel === sizeLabel ||
          hasVar ||
          c.name.toLowerCase() === displayName.toLowerCase()) &&
        Number(c.price) === price
      );
    }
    return c.name.toLowerCase() === displayName.toLowerCase() && Number(c.price) === price;
  });
}

export function EditOrderDialog({
  order,
  open,
  onOpenChange,
  onSaved,
}: EditOrderDialogProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | "all">("all");
  const [failedImgIds, setFailedImgIds] = useState<Set<number>>(new Set());
  const [editableItems, setEditableItems] = useState<EditableOrderItem[]>([]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [mobileTab, setMobileTab] = useState<"items" | "menu">("items");
  const [lastAddedNotice, setLastAddedNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  function triggerAddedNotice(label: string) {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setLastAddedNotice(label);
    noticeTimerRef.current = window.setTimeout(() => {
      setLastAddedNotice(null);
      noticeTimerRef.current = null;
    }, 2200);
  }

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open || !order) return;
    setSearchTerm("");
    setSelectedCategoryId("all");
    setMobileTab("items");
    setLastAddedNotice(null);
    setNotes(order.notes || "");
    setEditableItems(
      (order.order_items ?? []).map((it, idx) => ({
        key: it.id ? `db-${it.id}` : `row-${idx}`,
        id: it.id,
        menuItemId: it.menu_item_id ?? null,
        name: it.item_name,
        price: Number(it.price || 0),
        quantity: Math.max(1, Number(it.quantity || 1)),
        variations: it.variations ?? null,
        specialInstructions: it.special_instructions ?? null,
        kotId: it.kot_id ?? null,
        kotNumber: it.kot_number ?? null,
      })),
    );
  }, [open, order]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadCatalog() {
      setLoadingMenu(true);
      try {
        const [cats, items] = await Promise.all([
          queryClient.ensureQueryData({
            queryKey: getListCategoriesQueryKey(true),
            queryFn: () => getCategories(true),
            staleTime: 60_000,
          }),
          queryClient.ensureQueryData({
            queryKey: getListMenuItemsQueryKey({ includeWalkinOnly: true }),
            queryFn: () => getMenu(undefined, undefined, true),
            staleTime: 60_000,
          }),
        ]);
        if (cancelled) return;
        setCategories(cats);
        setMenuItems((items || []).filter((i) => i.available !== false));
      } catch (err: any) {
        if (!cancelled) {
          toast({
            variant: "destructive",
            title: "Failed to load menu",
            description: err?.message || "Could not load menu items.",
          });
        }
      } finally {
        if (!cancelled) setLoadingMenu(false);
      }
    }
    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [open, queryClient, toast]);

  const filteredMenu = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategoryId !== "all" && item.categoryId !== selectedCategoryId) return false;
      if (q && !item.name.toLowerCase().includes(q) && !(item.categoryName || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [menuItems, selectedCategoryId, searchTerm]);

  function addMenuItemToOrder(item: MenuItem, sizeLabel?: string, overridePrice?: number) {
    const price = Number(overridePrice ?? item.price ?? 0);
    const displayName = sizeLabel ? `${item.name} (${sizeLabel})` : item.name;
    const variations = sizeLabel ? [sizeLabel] : undefined;
    const currentMatch = findMatchingEntry(editableItems, item, sizeLabel, overridePrice);
    const nextQty = currentMatch ? currentMatch.quantity + 1 : 1;

    setEditableItems((prev) => {
      const existing = findMatchingEntry(prev, item, sizeLabel, overridePrice);
      if (existing) {
        return prev.map((c) => (c.key === existing.key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key: `new-${item.id}-${sizeLabel || "base"}-${Date.now()}`,
          menuItemId: item.id,
          name: displayName,
          sizeLabel,
          price,
          quantity: 1,
          variations,
        },
      ];
    });
    triggerAddedNotice(`${displayName} (×${nextQty})`);
  }

  function updateQuantity(key: string, delta: number) {
    setEditableItems((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  }

  function removeItem(key: string) {
    setEditableItems((prev) => prev.filter((c) => c.key !== key));
  }

  const totalCount = useMemo(
    () => editableItems.reduce((sum, item) => sum + item.quantity, 0),
    [editableItems],
  );
  const editedSubtotal = useMemo(
    () => editableItems.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0),
    [editableItems],
  );

  function toggleItemPack(key: string) {
    setEditableItems((prev) =>
      prev.map((it) =>
        it.key === key
          ? { ...it, specialInstructions: it.specialInstructions === "PACK" ? null : "PACK" }
          : it,
      ),
    );
  }

  async function handleSave() {
    if (!order || editableItems.length === 0 || saving) return;
    setSaving(true);
    try {
      const hasAnyPack = editableItems.some((it) => it.specialInstructions === "PACK");
      const updated = await editOrder(order.id, {
        items: editableItems.map((it) => ({
          ...(it.id ? { id: it.id } : {}),
          menuItemId: it.menuItemId ?? null,
          name: it.name,
          quantity: it.quantity,
          price: it.price,
          variations: it.variations,
          specialInstructions:
            hasAnyPack
              ? it.specialInstructions === "PACK"
                ? "PACK"
                : !it.specialInstructions || it.specialInstructions === "DINE-IN"
                  ? "DINE-IN"
                  : it.specialInstructions
              : it.specialInstructions === "DINE-IN"
                ? null
                : it.specialInstructions ?? null,
        })),
        notes: notes.trim() || null,
      });

      onSaved(updated);
      onOpenChange(false);
      toast({
        title: `Order #${getOrderDisplayNumber(updated)} Updated`,
        description: `Updated items & total (${formatINR(updated.total)}).`,
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to update order",
        description: err?.message || "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (!order) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-5xl w-[96vw] h-[90vh] max-h-[820px] p-0 gap-0 flex flex-col overflow-hidden">
        <DialogHeader className="px-4 sm:px-6 pt-4 pb-3 border-b border-border/70 bg-card shrink-0 space-y-2">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div>
              <DialogTitle className="font-serif text-lg sm:text-xl flex items-center gap-2">
                <Pencil className="h-4 w-4 text-[#8E6314]" />
                Edit Order #{getOrderDisplayNumber(order)} —{" "}
                {order.table_number ? `Table ${order.table_number}` : "Walk-in"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Update quantities, remove items, add new dishes, or change remarks without deleting the order.
              </DialogDescription>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted/60 p-1 md:hidden">
            <button
              type="button"
              onClick={() => setMobileTab("items")}
              className={`rounded-md py-1.5 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                mobileTab === "items" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
              }`}
            >
              <span>Order Items</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums transition-colors ${
                  lastAddedNotice
                    ? "bg-emerald-600 text-white"
                    : mobileTab === "items"
                      ? "bg-[#8E6314] text-white"
                      : "bg-muted-foreground/20 text-foreground"
                }`}
              >
                {totalCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("menu")}
              className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                mobileTab === "menu" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
              }`}
            >
              Add From Menu ({filteredMenu.length})
            </button>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* Left: Menu Browser to Add More Items */}
          <div
            className={`md:col-span-7 flex flex-col min-h-0 border-r border-border/70 bg-background ${
              mobileTab === "menu" ? "flex" : "hidden md:flex"
            }`}
          >
            <div className="p-3 sm:p-4 border-b border-border/70 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search menu items to add..."
                  className="h-9 w-full rounded-lg border border-input bg-card pl-8 pr-3 text-sm placeholder:text-muted-foreground"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId("all")}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                    selectedCategoryId === "all"
                      ? "bg-[#8E6314] text-white border-[#8E6314]"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  All
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                      selectedCategoryId === cat.id
                        ? "bg-[#8E6314] text-white border-[#8E6314]"
                        : "bg-card text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
              {loadingMenu ? (
                <div className="py-12 flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : filteredMenu.length === 0 ? (
                <p className="py-12 text-center text-xs text-muted-foreground">
                  No matching available menu items.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredMenu.map((item) => {
                    const outOfStock = item.trackInventory && item.stockStatus === "out_of_stock";
                    const hasSizes = Array.isArray(item.sizes) && item.sizes.length > 0;
                    const imgSrc = failedImgIds.has(item.id) ? null : getImageSrc(item.imageUrl);
                    const singleEntry = !hasSizes ? findMatchingEntry(editableItems, item) : undefined;
                    const itemTotalQty = editableItems
                      .filter((c) => c.menuItemId === item.id)
                      .reduce((sum, c) => sum + c.quantity, 0);
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-2.5 sm:p-3 flex flex-col justify-between gap-2 transition-colors ${
                          itemTotalQty > 0
                            ? "border-[#8E6314] bg-[#FAF3E6]/45"
                            : "border-border bg-card"
                        } ${outOfStock ? "opacity-55" : ""}`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="w-11 h-11 rounded-lg overflow-hidden border border-border/70 bg-[#FAF3E6]/60 shrink-0 flex items-center justify-center">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={item.name}
                                loading="lazy"
                                className="w-full h-full object-cover"
                                onError={() =>
                                  setFailedImgIds((prev) => new Set(prev).add(item.id))
                                }
                              />
                            ) : (
                              <UtensilsCrossed className="h-4 w-4 text-[#8E6314]/60" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-foreground leading-snug line-clamp-2">
                                {item.name}
                              </p>
                              <p className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span>
                                  {item.categoryName || "Menu"}
                                  {outOfStock ? " • Out of Stock" : ""}
                                </span>
                                {itemTotalQty > 0 && (
                                  <span className="inline-flex items-center px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                    In order ×{itemTotalQty}
                                  </span>
                                )}
                              </p>
                            </div>
                            {!hasSizes && (
                              <span className="text-xs font-bold text-[#8E6314] shrink-0">
                                {formatINR(item.price)}
                              </span>
                            )}
                          </div>
                        </div>

                        {hasSizes ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {item.sizes!.map((sz) => {
                              const szEntry = findMatchingEntry(editableItems, item, sz.label, sz.price);
                              if (szEntry && szEntry.quantity > 0) {
                                return (
                                  <div
                                    key={sz.label}
                                    className="inline-flex items-center rounded-md border border-[#8E6314] bg-[#8E6314] text-white text-[11px] font-semibold overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      disabled={Boolean(outOfStock)}
                                      onClick={() => updateQuantity(szEntry.key, -1)}
                                      className="px-2 py-1 hover:bg-black/15 active:bg-black/25 transition-colors"
                                      aria-label={`Decrease ${item.name} ${sz.label}`}
                                    >
                                      <Minus size={11} />
                                    </button>
                                    <span className="px-1.5 py-1 tabular-nums">
                                      {sz.label} • {formatINR(sz.price)} ×{szEntry.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={Boolean(outOfStock)}
                                      onClick={() => addMenuItemToOrder(item, sz.label, sz.price)}
                                      className="px-2 py-1 hover:bg-black/15 active:bg-black/25 transition-colors"
                                      aria-label={`Increase ${item.name} ${sz.label}`}
                                    >
                                      <Plus size={11} />
                                    </button>
                                  </div>
                                );
                              }
                              return (
                                <button
                                  key={sz.label}
                                  type="button"
                                  disabled={Boolean(outOfStock)}
                                  onClick={() => addMenuItemToOrder(item, sz.label, sz.price)}
                                  className="px-2 py-1 rounded-md border text-[11px] font-semibold bg-background border-border hover:border-[#ECD7A9] hover:bg-[#FAF3E6] text-foreground transition-colors"
                                >
                                  + {sz.label} • {formatINR(sz.price)}
                                </button>
                              );
                            })}
                          </div>
                        ) : singleEntry && singleEntry.quantity > 0 ? (
                          <div className="flex items-center justify-between gap-2 rounded-md border border-[#8E6314] bg-[#FAF3E6] px-1.5 py-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => updateQuantity(singleEntry.key, -1)}
                              className="h-6 w-8 p-0 text-[#8E6314] hover:bg-[#ECD7A9]/50"
                              aria-label={`Decrease ${item.name}`}
                            >
                              <Minus size={12} />
                            </Button>
                            <span className="text-xs font-bold text-[#8E6314] tabular-nums">
                              Added ×{singleEntry.quantity}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={Boolean(outOfStock)}
                              onClick={() => addMenuItemToOrder(item)}
                              className="h-6 w-8 p-0 text-[#8E6314] hover:bg-[#ECD7A9]/50"
                              aria-label={`Increase ${item.name}`}
                            >
                              <Plus size={12} />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(outOfStock)}
                            onClick={() => addMenuItemToOrder(item)}
                            className="h-7 w-full text-xs font-semibold border-[#ECD7A9] bg-[#FAF3E6]/70 text-[#8E6314] hover:bg-[#FAF3E6]"
                          >
                            <Plus size={12} className="mr-1" />
                            Add to Order
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Mobile sticky summary bar on Add From Menu tab */}
            <div className="md:hidden shrink-0 border-t border-border bg-card px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                {lastAddedNotice ? (
                  <p className="text-[11px] font-semibold text-emerald-700 truncate flex items-center gap-1">
                    <CheckCircle2 size={12} className="shrink-0" />
                    <span className="truncate">Added {lastAddedNotice}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground truncate">
                    Updated Order #{getOrderDisplayNumber(order)}
                  </p>
                )}
                <p className="text-xs font-bold text-foreground tabular-nums">
                  {totalCount} {totalCount === 1 ? "item" : "items"} • {formatINR(editedSubtotal)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setMobileTab("items")}
                  className="h-8 px-2.5 text-xs font-semibold"
                >
                  Review ({totalCount})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={editableItems.length === 0 || saving}
                  onClick={handleSave}
                  className="h-8 px-3 text-xs font-semibold bg-[#8E6314] hover:bg-[#755110] text-white"
                >
                  {saving ? <Loader2 size={12} className="animate-spin" /> : "Save"}
                </Button>
              </div>
            </div>
          </div>

          {/* Right: Current Order Items & Save */}
          <div
            className={`md:col-span-5 flex flex-col min-h-0 bg-muted/20 ${
              mobileTab === "items" ? "flex" : "hidden md:flex"
            }`}
          >
            <div className="px-4 py-2.5 border-b border-border/70 flex items-center justify-between bg-card shrink-0">
              <div className="flex items-center gap-2">
                <ShoppingBag size={14} className="text-[#8E6314]" />
                <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Order #{getOrderDisplayNumber(order)} Items ({totalCount})
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground capitalize">
                Status: {order.status}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
              {editableItems.length === 0 ? (
                <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center text-muted-foreground space-y-1">
                  <ShoppingBag className="h-7 w-7 opacity-40" />
                  <p className="text-xs font-medium text-rose-700">Order needs at least 1 item</p>
                  <p className="text-[11px] opacity-80">Add items from the menu to save changes.</p>
                </div>
              ) : (
                editableItems.map((entry) => (
                  <div
                    key={entry.key}
                    className="rounded-lg border border-border bg-card p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-foreground truncate">{entry.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatINR(entry.price)} × {entry.quantity} ={" "}
                        <span className="font-semibold text-foreground">
                          {formatINR(entry.price * entry.quantity)}
                        </span>
                        {entry.kotNumber && (
                          <span className="ml-1.5 text-[10px] text-emerald-700 font-medium">
                            • {entry.kotNumber}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleItemPack(entry.key)}
                        className={`h-7 px-2 rounded-md border text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 transition-colors shrink-0 ${
                          entry.specialInstructions === "PACK"
                            ? "bg-amber-100 text-amber-800 border-amber-300"
                            : "bg-background text-muted-foreground border-border hover:bg-muted/60"
                        }`}
                        title={
                          entry.specialInstructions === "PACK"
                            ? "Marked to Pack (click for Dine-in)"
                            : "Mark this item to Pack"
                        }
                      >
                        <Package size={11} />
                        {entry.specialInstructions === "PACK" ? "Pack" : "Dine"}
                      </button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateQuantity(entry.key, -1)}
                        className="h-7 w-7 p-0"
                      >
                        <Minus size={11} />
                      </Button>
                      <span className="text-xs font-bold w-5 text-center tabular-nums">
                        {entry.quantity}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateQuantity(entry.key, 1)}
                        className="h-7 w-7 p-0"
                      >
                        <Plus size={11} />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeItem(entry.key)}
                        className="h-7 w-7 p-0 text-rose-600 hover:bg-rose-50"
                        title="Remove item"
                      >
                        <Trash2 size={12} />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-border bg-card p-3 sm:p-4 space-y-3 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Previous Subtotal</span>
                  <span>{formatINR(order.subtotal)}</span>
                </div>
                <div className="flex items-center justify-between text-sm font-bold text-foreground">
                  <span>Updated Subtotal ({totalCount} items)</span>
                  <span>{formatINR(editedSubtotal)}</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="edit-order-remarks" className="text-[11px] font-semibold text-foreground">
                    Remarks
                  </label>
                  <span className="text-[10px] font-medium text-[#8E6314]">Prints on KOT Ticket</span>
                </div>
                <input
                  id="edit-order-remarks"
                  type="text"
                  maxLength={250}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add or edit kitchen remarks..."
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[#8E6314]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => onOpenChange(false)}
                  className="h-9 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={editableItems.length === 0 || saving}
                  onClick={handleSave}
                  className="h-9 text-xs font-semibold bg-[#8E6314] hover:bg-[#755110] text-white"
                >
                  {saving ? (
                    <>
                      <Loader2 size={13} className="mr-1.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={13} className="mr-1.5" />
                      Save Changes
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
