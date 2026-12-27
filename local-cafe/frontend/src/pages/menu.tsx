import React, { useState, useEffect, useRef, useCallback, useMemo, memo, lazy, Suspense } from "react";
import {
  createOrder,
  getOrder,
  getOrderDisplayNumber,
  getTableSession,
  createTableSession,
  joinTableSession,
  mutateSessionCart,
  getSessionOrders,
  cancelOrder,
  getOffers,
  validateOffer,
  TableSession,
  Order,
  Offer,
  verifyCustomerLocation,
  requestScanLink,
  redeemScanLink,
  getMenuItemReviews,
  submitMenuItemReview,
  type MenuItemReview,
} from "@/lib/api";
import {
  useListMenuItems,
  useListCategories,
  useGetSettings,
  useCreateOrder,
} from "@/lib/api";
import { LocationGate } from "@/components/LocationGate";
import { OrderPlacedOverlay, PlacedOrderSummary } from "@/components/OrderPlacedOverlay";
import { QrOpeningLoader } from "@/components/QrOpeningLoader";
import GooeyNav from "@/components/GooeyNav";
import { SeasonalPendulumCard } from "@/components/ui/seasonal-pendulum-card";
import { LiquidDrag, type LiquidDragItem } from "@/components/ui/liquid-drag";
import { TextLoop } from "@/components/ui/text-loop";
import GlareHover from "@/components/ui/glare-hover";
import ClickSpark from "@/components/ClickSpark";
import ShinyText from "@/components/ShinyText";
import Counter from "@/components/Counter";
import FadeContent from "@/components/FadeContent";
import SlideCommit from "@/components/SlideCommit";

const Grainient = lazy(() => import("@/components/ui/grainient"));
const PromotionCardView = lazy(() => import("@/components/PromotionCardView"));
const OffersGiftOverlay = lazy(() => import("@/components/OffersGiftOverlay"));
const TablePairingScreen = lazy(() => import("@/components/TablePairingScreen"));
import {
  joinOrderRoom,
  joinSessionRoom,
  leaveSessionRoom,
  onOrderStatusChanged,
  onOrderUpdated,
  onOrderCreated,
  onSessionFinished,
  onSessionPartnerScan,
  onSessionCartUpdated,
  onSessionUpdated,
  onSocketConnect,
} from "@/lib/socket";
import {
  gsap,
  prefersReducedMotion,
  scrollToTarget,
  triggerCartDropAnimation,
  useGSAP,
} from "@/lib/gsap";
import {
  Search,
  X,
  Plus,
  Minus,
  Flame,
  Leaf,
  Star,
  ShoppingBag,
  Package,
  Heart,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  Coffee,
  UtensilsCrossed,
  Cake,
  CupSoda,
  Menu as MenuIcon,
  Home as HomeIcon,
  Percent,
  MapPin,
  User,
  Crown,
  MessageCircle,
  Clock,
  Check,
  CheckCircle,
  Croissant,
  Soup,
  Utensils,
  Cookie,
  Sandwich,
  ChefHat,
  Pizza,
  Salad,
  EggFried,
  Popcorn,
  Cigarette,
  Receipt,
  Printer,
  Download,
  CreditCard,
  Tag,
  AlertCircle,
  RefreshCw,
  Users,
  QrCode,
  Phone,
  Copy,
} from "lucide-react";

// --- Color System Tokens ---
const BG_WARM = "#F8F5EF";
const BG_SECONDARY = "#EFE7DA";
const BG_CARD = "#FFFDF9";
const TEXT_PRIMARY = "#29231F";
const TEXT_SECONDARY = "#766B61";
const COFFEE_BROWN = "#7B4E35";
const WARM_ACCENT = "#A86E4D";
const MUTED_OLIVE = "#737D63";
const BORDER_COLOR = "#E5DDD1";

// High quality photography matching the boutique cafe editorial reference
const DEFAULT_HERO_LATTE =
  "https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?auto=format&fit=crop&w=1200&q=85";
const DEFAULT_SEASONAL_DISH =
  "https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=700&q=85";

const FALLBACK_CATEGORY_IMAGES: Record<string, string> = {
  cappuccino:
    "https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=800&q=80",
  avocado:
    "https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=800&q=80",
  truffle:
    "https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=800&q=80",
  coffee:
    "https://images.unsplash.com/photo-1509042239860-f550ce710b93?auto=format&fit=crop&w=800&q=80",
  breakfast:
    "https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=800&q=80",
  starters:
    "https://images.unsplash.com/photo-1541544741938-0af808871cc0?auto=format&fit=crop&w=800&q=80",
  "main course":
    "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80",
  desserts:
    "https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=800&q=80",
  beverages:
    "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=800&q=80",
};

const LIQUID_SARCASTIC_FOODS: LiquidDragItem[] = [
  {
    title: "CRISPY BITES™",
    image: "/liquid-drag/chicken-bites.webp",
    background: "#F4E1CC",
    color: "#2D1810",
    imageScale: 1.12,
    alt: "Crispy golden fried chicken bites with dipping sauce",
    tagline: "Definitely not sharing the last piece. Don't ask.",
  },
  {
    title: "EMOTIONAL MOMOS™",
    image: "/liquid-drag/momo.webp",
    background: "#F2DFC9",
    color: "#2D1B12",
    imageScale: 1.16,
    alt: "Plate of six steamed dumplings",
    tagline: "Six steamed pillows pretending to be dinner.",
  },
  {
    title: "NOODLE DRAMA™",
    image: "/liquid-drag/noodles.webp",
    background: "#DCE5D4",
    color: "#1C2A19",
    imageScale: 1.14,
    alt: "Bowl of spicy masala noodles with chopsticks",
    tagline: "Too spicy to rush. Too good to share.",
  },
  {
    title: "WINGING IT™",
    image: "/liquid-drag/chicken-wings.webp",
    background: "#EED7D2",
    color: "#2E1513",
    imageScale: 1.14,
    alt: "Spicy glazed chicken wings on a stoneware plate",
    tagline: "Zero life plan. Maximum barbecue glaze.",
  },
];

function formatINR(amount: number) {
  return `₹${Math.round(amount)}`;
}

// Only accepted-through-served/completed orders count toward billable table totals (excludes pending & cancelled)
const BILLABLE_ORDER_STATUSES = new Set(["accepted", "preparing", "ready", "served", "completed"]);

function isBillableOrderStatus(status?: string | null): boolean {
  return BILLABLE_ORDER_STATUSES.has(String(status || "").toLowerCase());
}

function getBillableOrdersTotal(ordersList: any[]): number {
  return ordersList.reduce(
    (sum, o) => sum + (isBillableOrderStatus(o?.status) ? Number(o?.total || 0) : 0),
    0,
  );
}

function getImageSrc(imageUrl: string | undefined | null, name?: string): string {
  let url = imageUrl;
  if (!url && name) {
    const key = name.toLowerCase();
    for (const [k, v] of Object.entries(FALLBACK_CATEGORY_IMAGES)) {
      if (key.includes(k)) {
        url = v;
        break;
      }
    }
  }
  if (!url) {
    url = "https://images.unsplash.com/photo-1509042239860-f550ce710b93";
  }
  if (url.startsWith("/objects/")) return `/api/storage${url}`;
  if (url.includes("images.unsplash.com")) {
    const base = url.split("?")[0];
    return `${base}?auto=format&fit=crop&w=420&q=75`;
  }
  return url;
}

// --- Botanical Leaf SVG Decoration ---
function BotanicalLeaf({ className = "w-6 h-6", color = "#29231F" }: { className?: string; color?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={color}
      className={className}
    >
      <path d="M17.5 2C15 2 10.5 4.5 9 8.5C7.8 11.7 8.3 15.2 7 18C6.3 19.5 5 21 3 22C6.5 22 10 20 12.5 17C15.5 13.5 18 8 18.5 4.5C18.8 3.2 18.5 2.4 17.5 2ZM11.5 14C11.5 14 13.5 10 16 7" />
    </svg>
  );
}

// --- Category Icons (distinct Lucide-weight 24x24 strokes) ---
function StrokeIcon({ size, children }: { size: number; children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function RiceBowlIcon({ size }: { size: number }) {
  return (
    <StrokeIcon size={size}>
      <path d="M3 13h18a9 9 0 0 1-18 0Z" />
      <path d="M5 13c.8-3.8 3.6-6 7-6s6.2 2.2 7 6" />
      <path d="M9.5 10h.01" />
      <path d="M14.5 10h.01" />
      <path d="M12 8.5h.01" />
    </StrokeIcon>
  );
}

function WokIcon({ size }: { size: number }) {
  return (
    <StrokeIcon size={size}>
      <path d="M3 13h12a6 6 0 0 1-12 0Z" />
      <path d="M15 13l6-2" />
      <path d="M6.5 9c0-1 .8-1.5.8-2.5" />
      <path d="M10.5 9c0-1 .8-1.5.8-2.5" />
    </StrokeIcon>
  );
}

function CategoryMaskIcon({ src, size }: { src: string; size: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0"
      style={{
        width: size,
        height: size,
        backgroundColor: "currentColor",
        WebkitMaskImage: `url(${src})`,
        maskImage: `url(${src})`,
        WebkitMaskSize: "contain",
        maskSize: "contain",
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
      }}
    />
  );
}

function getCategoryIcon(name: string, size = 18) {
  const n = name.toLowerCase().trim();
  if (n === "all") return <UtensilsCrossed size={size} />;
  if (n.includes("cigarette") || n.includes("smoke") || n.includes("cigar") || n.includes("tobacco")) return <Cigarette size={size} />;
  if (n.includes("tea") || n.includes("chai") || n.includes("coffee") || n.includes("brew") || n.includes("espresso")) return <Coffee size={size} />;
  if (n.includes("beverage") || n.includes("drink") || n.includes("cooler") || n.includes("shake") || n.includes("juice") || n.includes("mocktail") || n.includes("soda")) return <CupSoda size={size} />;
  if (n.includes("momo") || n.includes("dumpling") || n.includes("dimsum")) return <CategoryMaskIcon src="/category-icons/momo.png" size={size} />;
  if (n.includes("nood") || n.includes("maggi") || n.includes("chowmein") || n.includes("hakka") || n.includes("pasta") || n.includes("ramen")) return <CategoryMaskIcon src="/category-icons/noodles.png" size={size} />;
  if (n.includes("soup")) return <Soup size={size} />;
  if (n.includes("rice") || n.includes("biryani") || n.includes("pulao") || n.includes("khichdi")) return <RiceBowlIcon size={size} />;
  if (n.includes("chinese") || n.includes("manchurian") || n.includes("chilli") || n.includes("schezwan")) return <WokIcon size={size} />;
  if (n.includes("roti") || n.includes("paratha") || n.includes("naan") || n.includes("kulcha") || n.includes("chapati") || n.includes("laccha")) return <CategoryMaskIcon src="/category-icons/roti.png" size={size} />;
  if (n.includes("roll") || n.includes("wrap") || n.includes("kathi") || n.includes("frankie")) return <CategoryMaskIcon src="/category-icons/roll.png" size={size} />;
  if (n.includes("sandwich") || n.includes("burger")) return <Sandwich size={size} />;
  if (n.includes("snack") || n.includes("fries") || n.includes("starter") || n.includes("crisp") || n.includes("munch")) return <Popcorn size={size} />;
  if (n.includes("cookie") || n.includes("biscuit")) return <Cookie size={size} />;
  if (n.includes("breakfast") || n.includes("bakery") || n.includes("croissant") || n.includes("toast") || n.includes("patty")) return <Croissant size={size} />;
  if (n.includes("pizza")) return <Pizza size={size} />;
  if (n.includes("salad") || n.includes("healthy")) return <Salad size={size} />;
  if (n.includes("dessert") || n.includes("cake") || n.includes("sweet") || n.includes("pastry")) return <Cake size={size} />;
  if (n.includes("egg") || n.includes("omelet")) return <EggFried size={size} />;
  if (n.includes("special") || n.includes("chef")) return <ChefHat size={size} />;
  return <Utensils size={size} />;
}

function isDietaryCategory(categoryName?: string | null): boolean {
  const n = (categoryName || "").toLowerCase().trim();
  if (!n) return true;
  return !(
    n.includes("tea") ||
    n.includes("chai") ||
    n.includes("coffee") ||
    n.includes("beverage") ||
    n.includes("breverage") ||
    n.includes("drink") ||
    n.includes("cooler") ||
    n.includes("shake") ||
    n.includes("juice") ||
    n.includes("mocktail") ||
    n.includes("cigarette") ||
    n.includes("smoke")
  );
}

type CartItem = {
  id: number;
  name: string;
  price: number;
  quantity: number;
  imageUrl?: string | null;
  sizeLabel?: string;
};

type MenuItem = {
  id: number;
  name: string;
  description?: string | null;
  price: number;
  imageUrl?: string | null;
  categoryId: number;
  categoryName?: string | null;
  available: boolean;
  walkinOnly?: boolean;
  categoryWalkinOnly?: boolean;
  sortOrder: number;
  isVeg: boolean;
  isBestseller: boolean;
  isSpicy: boolean;
  reviewCount?: number;
  averageRating?: number;
  badge?: "BESTSELLER" | "CHEF'S PICK" | "NEW" | null;
  sizes?: { label: string; price: number }[];
};

type MenuSort = "recommended" | "most-loved" | "top-rated" | "price-low" | "price-high";

let fallbackReviewerKey: string | null = null;

function getCustomerReviewKey(): string {
  const storageKey = "kusum_kunja_menu_review_identity";
  try {
    const savedKey = window.localStorage.getItem(storageKey);
    if (savedKey && /^[0-9a-f-]{36}$/i.test(savedKey)) return savedKey;
  } catch {
    if (fallbackReviewerKey) return fallbackReviewerKey;
  }

  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const reviewerKey = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

  try {
    window.localStorage.setItem(storageKey, reviewerKey);
  } catch {
    fallbackReviewerKey = reviewerKey;
  }
  return reviewerKey;
}

// --- Custom Cart Hook (local + live shared table-session sync) ---
function useCart() {
  const [items, setItems] = useState<CartItem[]>([]);
  const syncTargetRef = useRef<{ sessionId: number | null; guestToken: string }>({
    sessionId: null,
    guestToken: "",
  });
  const pendingMutationsRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const setSyncTarget = useCallback((sessionId: number | null, guestToken: string = "") => {
    syncTargetRef.current = { sessionId, guestToken };
  }, []);

  const replaceItems = useCallback((nextItems: CartItem[], force = false) => {
    if (!force && pendingMutationsRef.current > 0) return;
    setItems(Array.isArray(nextItems) ? nextItems : []);
  }, []);

  const enqueueMutation = useCallback(
    (
      payload:
        | { action: "add"; item: { id: number; name: string; price: number; imageUrl?: string; sizeLabel?: string } }
        | { action: "remove"; id: number; sizeLabel?: string }
        | { action: "clear" },
    ) => {
      const target = syncTargetRef.current;
      if (!target.sessionId) return;
      const sid = target.sessionId;
      const token = target.guestToken;
      pendingMutationsRef.current += 1;
      queueRef.current = queueRef.current
        .then(async () => {
          const res = await mutateSessionCart(sid, payload, token);
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
          if (pendingMutationsRef.current === 0 && Array.isArray(res?.items) && syncTargetRef.current.sessionId === sid) {
            setItems(res.items);
          }
        })
        .catch(() => {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        });
    },
    [],
  );

  const add = useCallback(
    (item: MenuItem, sizeOption?: { label: string; price: number }) => {
      const sizeLabel = sizeOption?.label;
      const itemPrice = sizeOption ? sizeOption.price : item.price;
      setItems((prev) => {
        const existing = prev.find((i) => i.id === item.id && (i.sizeLabel || "") === (sizeLabel || ""));
        if (existing)
          return prev.map((i) =>
            i.id === item.id && (i.sizeLabel || "") === (sizeLabel || "")
              ? { ...i, quantity: i.quantity + 1 }
              : i,
          );
        return [
          ...prev,
          {
            id: item.id,
            name: item.name,
            price: itemPrice,
            quantity: 1,
            imageUrl: item.imageUrl,
            sizeLabel,
          },
        ];
      });
      enqueueMutation({
        action: "add",
        item: {
          id: item.id,
          name: item.name,
          price: itemPrice,
          imageUrl: item.imageUrl,
          sizeLabel,
        },
      });
    },
    [enqueueMutation],
  );

  const remove = useCallback(
    (id: number, sizeLabel?: string) => {
      setItems((prev) => {
        const targetIdx =
          sizeLabel !== undefined
            ? prev.findIndex((i) => i.id === id && (i.sizeLabel || "") === (sizeLabel || ""))
            : prev.map((i) => i.id).lastIndexOf(id);
        if (targetIdx === -1) return prev;
        const existing = prev[targetIdx];
        if (existing.quantity === 1) return prev.filter((_, idx) => idx !== targetIdx);
        return prev.map((i, idx) => (idx === targetIdx ? { ...i, quantity: i.quantity - 1 } : i));
      });
      enqueueMutation({ action: "remove", id, sizeLabel });
    },
    [enqueueMutation],
  );

  const clear = useCallback(
    (localOnly = false) => {
      setItems([]);
      if (!localOnly) {
        enqueueMutation({ action: "clear" });
      }
    },
    [enqueueMutation],
  );

  const total = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const count = items.reduce((s, i) => s + i.quantity, 0);

  return { items, add, remove, clear, replaceItems, setSyncTarget, total, count };
}

// ==========================================
// CHEF'S PICK SHOWCASE CARD (Photo-Forward & Zero-Lag)
// ==========================================
const ChefPickCard = memo(function ChefPickCard({
  item,
  cartQty,
  onAdd,
  onRemove,
  onClick,
  isFavorite,
  onToggleFavorite,
}: {
  item: MenuItem;
  cartQty: number;
  onAdd: (sourceEl?: HTMLElement | null) => void;
  onRemove: () => void;
  onClick: () => void;
  isFavorite: boolean;
  onToggleFavorite: (e: React.MouseEvent) => void;
}) {
  const imgSrc = getImageSrc(item.imageUrl, item.name);
  const badgeLabel =
    item.badge ||
    (item.name.toLowerCase().includes("cappuccino") || item.isBestseller ? "BESTSELLER" : "CHEF'S PICK");
  const hasSizes = Boolean(item.sizes && item.sizes.length > 0);
  const displayPrice = hasSizes
    ? `From ${formatINR(Math.min(...item.sizes!.map((s) => s.price)))}`
    : formatINR(item.price);
  const showDietary = isDietaryCategory(item.categoryName);

  return (
    <article
      onClick={onClick}
      className={`group relative flex flex-col overflow-hidden rounded-[24px] sm:rounded-[26px] border cursor-pointer card-smooth-press transition-[transform,box-shadow,border-color] duration-200 ease-out md:hover:-translate-y-0.5 ${
        cartQty > 0
          ? "bg-gradient-to-b from-[#FFFDF9] to-[#F8ECDA] border-[#7B4E35]/65 ring-1 ring-[#7B4E35]/20 shadow-[0_14px_30px_-14px_rgba(123,78,53,0.35)]"
          : "bg-[#FFFDF9] border-[#E4DACB] shadow-[0_8px_22px_-12px_rgba(41,35,31,0.14)] hover:border-[#C9B393]"
      }`}
    >
      {/* Hero Food Frame */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#EFE7DA]">
        <img
          src={imgSrc}
          alt={item.name}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#191410]/65 via-[#191410]/10 to-black/15" />

        {/* Top Row: Ribbon Badge + Heart */}
        <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#231C18]/85 px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-wider text-[#F4D9A6] ring-1 ring-white/15 backdrop-blur-xs">
            {badgeLabel === "BESTSELLER" ? "★ Bestseller" : badgeLabel === "NEW" ? "✦ New" : "♛ Chef's Pick"}
          </span>
          <button
            type="button"
            onClick={onToggleFavorite}
            className="w-7 h-7 rounded-full bg-[#231C18]/55 backdrop-blur-xs flex items-center justify-center text-white hover:text-[#FF6B6B] transition-colors btn-smooth-press-sm"
            aria-label={`Favorite ${item.name}`}
          >
            <Heart size={13} fill={isFavorite ? "#FF5A5F" : "none"} strokeWidth={2} />
          </button>
        </div>

        {/* Bottom Row on Image: Frosted Rating + Dietary Dot */}
        <div className="absolute bottom-2.5 inset-x-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#231C18]/78 px-2 py-0.5 text-[10.5px] font-bold text-[#FFFDF9] backdrop-blur-xs">
            <Star size={10} fill="#F4C15D" className="text-[#F4C15D]" />
            <span>{(item.reviewCount ?? 0) > 0 ? Number(item.averageRating ?? 0).toFixed(1) : "New"}</span>
            {(item.reviewCount ?? 0) > 0 && (
              <span className="font-normal text-white/75">({item.reviewCount})</span>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            {item.isSpicy && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-600/90 px-2 py-0.5 text-[9.5px] font-bold text-white">
                <Flame size={10} />
                Spicy
              </span>
            )}
            {showDietary && (
              <span
                title={item.isVeg ? "Vegetarian" : "Non-Vegetarian"}
                aria-label={item.isVeg ? "Vegetarian" : "Non-Vegetarian"}
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border bg-white shadow-2xs ${
                  item.isVeg ? "border-[#24963F]" : "border-[#E23744]"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${item.isVeg ? "bg-[#24963F]" : "bg-[#E23744]"}`} />
              </span>
            )}
          </div>
        </div>

        {!item.available && (
          <div className="absolute inset-0 bg-[#F8F5EF]/85 flex items-center justify-center z-10">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#766B61] bg-white px-3 py-1 rounded-full border border-[#E5DDD1]">
              Sold Out
            </span>
          </div>
        )}
      </div>

      {/* Warm Editorial Details + Tactile Footer (Outer 24/26px - Pad 12/14px = Inner 12px) */}
      <div className="flex-1 flex flex-col justify-between gap-3 p-3 sm:p-3.5">
        <div className="space-y-1">
          <h3 className="font-serif font-bold text-[16px] sm:text-[17px] text-[#1D1612] leading-snug line-clamp-1">
            {item.name}
          </h3>
          {item.description ? (
            <p className="text-[11.5px] text-[#6B5E52] line-clamp-2 leading-[1.45] font-sans">
              {item.description}
            </p>
          ) : (
            <p className="text-[11px] italic text-[#8D7F71]">Handcrafted fresh to order</p>
          )}
        </div>

        <div
          className="pt-2.5 border-t border-[#EAE0D0]/85 flex items-center justify-between gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="min-w-0">
            <span className="block font-sans font-extrabold text-[15px] sm:text-[16px] text-[#1D1612] tabular-nums leading-tight">
              {displayPrice}
            </span>
            {hasSizes && (
              <span className="text-[9.5px] font-medium text-[#8A7C6E] tracking-tight">
                Customisable
              </span>
            )}
          </div>

          {item.available &&
            (cartQty === 0 ? (
              <button
                type="button"
                onClick={(e) => onAdd(e.currentTarget)}
                className="h-8 px-3.5 rounded-[12px] bg-[#231C18] text-[#FFFDF9] font-bold text-[11px] uppercase tracking-wider shadow-[0_4px_12px_-4px_rgba(35,28,24,0.45)] hover:bg-[#7B4E35] flex items-center gap-1 transition-colors btn-smooth-press shrink-0"
                aria-label={`Add ${item.name}`}
              >
                <span>Add</span>
                <Plus size={12} strokeWidth={2.5} />
              </button>
            ) : (
              <div className="cafe-stepper-in h-8 min-w-[84px] flex items-center justify-between gap-1.5 bg-[#7B4E35] text-white rounded-[12px] px-1.5 shadow-[0_6px_14px_-4px_rgba(123,78,53,0.45)] shrink-0">
                <button
                  type="button"
                  onClick={onRemove}
                  className="w-5 h-5 rounded-[8px] flex items-center justify-center hover:bg-white/15 btn-smooth-press-sm"
                  aria-label={`Remove ${item.name}`}
                >
                  <Minus size={12} strokeWidth={2.5} />
                </button>
                <Counter
                  value={cartQty}
                  fontSize={12}
                  fontWeight={700}
                  textColor="#FFFFFF"
                  motionBlur={false}
                  intro={false}
                  duration={0.32}
                  bounce={0.18}
                  fade={0.16}
                />
                <button
                  type="button"
                  onClick={(e) => onAdd(e.currentTarget)}
                  className="w-5 h-5 rounded-[8px] flex items-center justify-center hover:bg-white/15 btn-smooth-press-sm"
                  aria-label={`Add one more ${item.name}`}
                >
                  <Plus size={12} strokeWidth={2.5} />
                </button>
              </div>
            ))}
        </div>
      </div>
    </article>
  );
});

// ==========================================
// FOOD CARD (Editorial Cafe Print Card)
// ==========================================
const FoodCard = memo(function FoodCard({
  item,
  cartQty,
  onAdd,
  onRemove,
  onClick,
  isFavorite,
  onToggleFavorite,
}: {
  item: MenuItem;
  cartQty: number;
  onAdd: (sourceEl?: HTMLElement | null) => void;
  onRemove: () => void;
  onClick: () => void;
  isFavorite: boolean;
  onToggleFavorite: (e: React.MouseEvent) => void;
}) {
  const imgSrc = getImageSrc(item.imageUrl, item.name);

  let badgeLabel = item.badge;
  if (!badgeLabel) {
    if (item.name.toLowerCase().includes("cappuccino") || item.isBestseller) {
      badgeLabel = "BESTSELLER";
    } else if (item.name.toLowerCase().includes("avocado") || item.name.toLowerCase().includes("toast")) {
      badgeLabel = "CHEF'S PICK";
    } else if (item.name.toLowerCase().includes("truffle") || item.name.toLowerCase().includes("cake")) {
      badgeLabel = "NEW";
    }
  }

  const hasSizes = Boolean(item.sizes && item.sizes.length > 0);
  const displayPrice = hasSizes
    ? `From ${formatINR(Math.min(...item.sizes!.map((s) => s.price)))}`
    : formatINR(item.price);

  return (
    <div
      onClick={onClick}
      className={`menu-food-card group relative flex items-stretch justify-between gap-3.5 sm:gap-4 rounded-[28px] border p-3 cursor-pointer min-w-0 card-smooth-press transition-[transform,box-shadow,border-color,background-color] duration-200 ease-out md:hover:-translate-y-0.5 ${
        cartQty > 0
          ? "bg-gradient-to-br from-[#FFFDF9] via-[#FDF5E8] to-[#F7E8D0] border-[#7B4E35]/60 ring-1 ring-[#7B4E35]/15 shadow-[0_12px_28px_-12px_rgba(123,78,53,0.3)] before:content-[''] before:absolute before:left-0 before:top-6 before:bottom-6 before:w-1 before:rounded-r-full before:bg-[#7B4E35]"
          : "bg-[#FFFDF9] border-[#E4DACB] shadow-[0_2px_12px_-5px_rgba(41,35,31,0.08),inset_0_1px_0_rgba(255,255,255,0.9)] hover:border-[#C6B193] hover:shadow-[0_14px_28px_-14px_rgba(123,78,53,0.22)]"
      }`}
    >
      {/* Left Column: Dietary Icon, Editorial Tags, Title, Tasting Note, Grounded Price */}
      <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
        <div>
          {(isDietaryCategory(item.categoryName) || badgeLabel || item.isSpicy) && (
            <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
              {isDietaryCategory(item.categoryName) &&
                (item.isVeg ? (
                  <span
                    title="Vegetarian"
                    aria-label="Vegetarian"
                    className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-[#24963F] bg-white"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#24963F]" />
                  </span>
                ) : (
                  <span
                    title="Non-Vegetarian"
                    aria-label="Non-Vegetarian"
                    className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-[#E23744] bg-white"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#E23744]" />
                  </span>
                ))}

              {badgeLabel === "BESTSELLER" && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF2E2] border border-[#E8CF9B] text-[9.5px] font-bold uppercase tracking-wider text-[#885D12]">
                  ★ Bestseller
                </span>
              )}
              {badgeLabel === "CHEF'S PICK" && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF2E2] border border-[#E8CF9B] text-[9.5px] font-bold uppercase tracking-wider text-[#885D12]">
                  ♛ Chef&apos;s Pick
                </span>
              )}
              {badgeLabel === "NEW" && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[9.5px] font-bold uppercase tracking-wider text-emerald-800">
                  New
                </span>
              )}
              {item.isSpicy && (
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-[9.5px] font-semibold text-orange-800">
                  <Flame size={10} aria-hidden="true" />
                  Spicy
                </span>
              )}
            </div>
          )}

          <h3 className="font-serif font-bold text-[16px] sm:text-[17.5px] text-[#1D1612] leading-[1.22] tracking-[-0.012em] line-clamp-2">
            {item.name}
          </h3>

          {item.description && (
            <p className="mt-1.5 text-[12px] text-[#6B5E52] line-clamp-2 leading-[1.45] font-sans">
              {item.description}
            </p>
          )}
        </div>

        {/* Baseline Price + Size Cue */}
        <div className="mt-2.5 pt-2 border-t border-[#EFE7DA]/85 flex flex-wrap items-baseline gap-2">
          <span className="font-sans font-extrabold text-[15.5px] sm:text-[16.5px] text-[#1D1612] tabular-nums tracking-tight">
            {displayPrice}
          </span>
          {hasSizes && (
            <span className="text-[10px] font-semibold text-[#8A5A3B] bg-[#FAF3E6] px-1.5 py-0.5 rounded-md border border-[#ECD7A9]/70">
              Sizes
            </span>
          )}
          {cartQty > 0 && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#7B4E35]">
              · In Order
            </span>
          )}
        </div>
      </div>

      {/* Right Column: Concentric Photo Frame (Outer 28px - Pad 12px = Frame 16px - Pad 4px = Image 12px) */}
      <div className="shrink-0 w-[clamp(96px,26vw,118px)] sm:w-32 flex flex-col items-center justify-between gap-2">
        <div className="w-full p-1 rounded-[16px] bg-[#F2E9DA] border border-[#E5D7C3] shadow-2xs">
          <div className="relative aspect-square w-full rounded-[12px] overflow-hidden bg-[#EFE7DA]">
            <img
              src={imgSrc}
              alt={item.name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300 ease-out"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#191410]/65 via-[#191410]/20 to-transparent" />

            {/* Frosted Rating Pill Inside Bottom-Left of Photo */}
            <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-[8px] bg-[#231C18]/78 px-1.5 py-0.5 text-[9.5px] font-bold leading-none text-[#FFFDF9] backdrop-blur-xs">
              <Star size={9} fill="#F4C15D" className="text-[#F4C15D]" />
              <span>{(item.reviewCount ?? 0) > 0 ? Number(item.averageRating ?? 0).toFixed(1) : "New"}</span>
            </span>

            {/* Favorite Heart */}
            <button
              type="button"
              onClick={onToggleFavorite}
              className="absolute top-1.5 right-1.5 w-6 h-6 rounded-[8px] bg-[#231C18]/55 flex items-center justify-center text-white hover:text-[#FF6B6B] transition-colors z-10 btn-smooth-press-sm"
              aria-label="Favorite"
            >
              <Heart size={11.5} fill={isFavorite ? "#FF5A5F" : "none"} strokeWidth={2} />
            </button>

            {!item.available && (
              <div className="absolute inset-0 bg-[#F8F5EF]/90 flex items-center justify-center z-10 pointer-events-none">
                <span className="text-[10px] uppercase font-semibold text-[#766B61] bg-white px-2 py-0.5 rounded-full border border-[#E5DDD1]">
                  Sold Out
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Cleanly Docked Action Pill Underneath Frame (Outer 28px - Pad 12px = 16px) */}
        {item.available && (
          <div onClick={(e) => e.stopPropagation()} className="w-full">
            {cartQty === 0 ? (
              <button
                type="button"
                onClick={(e) => onAdd(e.currentTarget)}
                className="h-8 w-full px-3 rounded-[16px] bg-[#FAF2E4] border border-[#7B4E35]/40 text-[#6F432B] font-bold text-[11.5px] tracking-wider uppercase shadow-2xs hover:bg-[#231C18] hover:text-white hover:border-[#231C18] flex items-center justify-center gap-1 transition-colors btn-smooth-press"
                aria-label={`Add ${item.name}`}
              >
                <span>Add</span>
                <Plus size={12} strokeWidth={2.5} />
              </button>
            ) : (
              <div className="cafe-stepper-in h-8 w-full flex items-center justify-between gap-1 bg-[#231C18] text-white rounded-[16px] p-1 shadow-[0_6px_14px_-5px_rgba(35,28,24,0.45)]">
                <button
                  type="button"
                  onClick={onRemove}
                  className="w-6 h-6 rounded-[12px] flex items-center justify-center hover:bg-white/15 btn-smooth-press-sm"
                  aria-label={`Remove ${item.name}`}
                >
                  <Minus size={12} strokeWidth={2.5} />
                </button>
                <Counter
                  value={cartQty}
                  fontSize={12}
                  fontWeight={700}
                  textColor="#FFFFFF"
                  motionBlur={false}
                  intro={false}
                  duration={0.32}
                  bounce={0.18}
                  fade={0.16}
                />
                <button
                  type="button"
                  onClick={(e) => onAdd(e.currentTarget)}
                  className="w-6 h-6 rounded-[12px] flex items-center justify-center hover:bg-white/15 btn-smooth-press-sm"
                  aria-label={`Add one more ${item.name}`}
                >
                  <Plus size={12} strokeWidth={2.5} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

// ==========================================
// MAIN CUSTOMER-FACING QR MENU COMPONENT
// ==========================================
interface PendingCheckout {
  key: string;
  signature: string;
  createdAt: number;
}

function getCartItemPackKey(item: { id: number | string; sizeLabel?: string | null }): string {
  return `${item.id}-${item.sizeLabel || "base"}`;
}

function computeCheckoutSignature(
  tableNumber: string | number | undefined,
  items: any[],
  notes: string,
  offerId?: number | null,
  promoCode?: string | null,
  pickup?: { name: string; phone: string; time: string },
  packSelections?: Record<string, boolean>,
): string {
  const sortedItems = [...items]
    .map((i) => ({
      id: i.id,
      size: i.sizeLabel || "",
      qty: i.quantity,
      price: Number(i.price),
      pack: packSelections ? Boolean(packSelections[getCartItemPackKey(i)]) : false,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.size.localeCompare(b.size)));
  return JSON.stringify({
    table: String(tableNumber || "1"),
    items: sortedItems,
    notes: notes.trim(),
    offerId: offerId || null,
    promoCode: promoCode || null,
    ...(pickup ? { pickup } : {}),
  });
}

export default function MenuPage() {
  const {
    data: menuItems = [],
    isLoading: isMenuLoading,
    isError: isMenuError,
    refetch: refetchMenuItems,
  } = useListMenuItems(undefined);
  const {
    data: categories = [],
    isLoading: isCategoriesLoading,
    isError: isCategoriesError,
    refetch: refetchCategories,
  } = useListCategories();
  const { data: settings } = useGetSettings();

  type GateStatus =
    | "checking"
    | "granted"
    | "error";

  const [gateStatus, setGateStatus] = useState<GateStatus>("checking");
  const [gateErrorMessage, setGateErrorMessage] = useState<string | null>(null);
  const [showOpeningLoader, setShowOpeningLoader] = useState(true);
  const [menuReadyFallback, setMenuReadyFallback] = useState(false);
  const handleLoaderComplete = useCallback(() => setShowOpeningLoader(false), []);

  useEffect(() => {
    const t = window.setTimeout(() => setMenuReadyFallback(true), 1800);
    return () => window.clearTimeout(t);
  }, []);

  const isPickupMode = useMemo(() => {
    if (typeof window === "undefined") return false;
    const p = window.location.pathname.replace(/\/+$/, "");
    const mode = new URLSearchParams(window.location.search).get("mode")?.toLowerCase();
    return p === "/pickup" || p === "/order-pickup" || mode === "pickup";
  }, []);

  const [currentTableNumber, setCurrentTableNumber] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    const p = window.location.pathname.replace(/\/+$/, "");
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode")?.toLowerCase();
    if (p === "/pickup" || p === "/order-pickup" || mode === "pickup") return "";
    const t = params.get("table");
    return t && t.trim() ? t.trim() : "";
  });

  const hasTable = !isPickupMode && Boolean(currentTableNumber);
  const tableNumber = isPickupMode ? "" : currentTableNumber;

  const verifyLocationAndAccess = useCallback(async (isSilent = false) => {
    if (!isSilent) {
      setGateStatus("checking");
      setGateErrorMessage(null);
    }

    try {
      const params = new URLSearchParams(window.location.search);
      const tableInUrl = params.get("table")?.trim();
      const scanInUrl = params.get("scan")?.trim();

      if (scanInUrl) {
        // Redeem dynamic single-use scan token without requiring GPS location
        const redeemRes = await redeemScanLink({ token: scanInUrl });
        if (redeemRes.success && redeemRes.tableNumber) {
          setCurrentTableNumber(redeemRes.tableNumber);
          const cleanUrl = `${window.location.pathname}?table=${encodeURIComponent(redeemRes.tableNumber)}`;
          window.history.replaceState({}, document.title, cleanUrl);
        }
      } else if (tableInUrl) {
        // Every printed table QR visit receives a fresh dynamic token
        const reqRes = await requestScanLink({ tableNumber: tableInUrl });
        if (reqRes.success && reqRes.scanToken) {
          const redeemRes = await redeemScanLink({ token: reqRes.scanToken });
          if (redeemRes.success && redeemRes.tableNumber) {
            setCurrentTableNumber(redeemRes.tableNumber);
            const cleanUrl = `${window.location.pathname}?table=${encodeURIComponent(redeemRes.tableNumber)}`;
            window.history.replaceState({}, document.title, cleanUrl);
          }
        }
      } else {
        // Direct menu / pickup / single universal QR visit issues a fresh dynamic browsing token
        await verifyCustomerLocation({});
        const path = window.location.pathname.replace(/\/+$/, "");
        const mode = params.get("mode")?.toLowerCase();
        const isPickupRoute = path === "/pickup" || path === "/order-pickup" || mode === "pickup";
        if (!isPickupRoute) {
          setShowNoTableModal(true);
        }
      }

      setGateStatus("granted");
      return true;
    } catch (err: any) {
      setGateStatus("error");
      setGateErrorMessage(err?.message || "Failed to establish table session.");
      return false;
    }
  }, []);

  // Issue dynamic table/session token on load
  useEffect(() => {
    verifyLocationAndAccess(false);
  }, [verifyLocationAndAccess]);

  // Refetch menu items and categories once dynamic session token is active
  useEffect(() => {
    if (gateStatus === "granted") {
      refetchCategories();
      refetchMenuItems();
    }
  }, [gateStatus, refetchCategories, refetchMenuItems]);

  const cachedRestaurantName = useMemo(() => {
    try {
      return localStorage.getItem("local_cafe_restaurant_name") || "";
    } catch {
      return "";
    }
  }, []);

  useEffect(() => {
    if (settings?.restaurantName) {
      try {
        localStorage.setItem("local_cafe_restaurant_name", settings.restaurantName);
      } catch { }
    }
  }, [settings?.restaurantName]);

  const cachedLogoUrl = useMemo(() => {
    try {
      const saved = localStorage.getItem("local_cafe_logo_url") || "";
      return saved === "/kusum-kunja-cafe-logo.png" ? "/kusum-kunja-cafe-logo.webp" : saved;
    } catch {
      return "";
    }
  }, []);

  useEffect(() => {
    try {
      if (settings?.logoUrl?.trim()) {
        localStorage.setItem("local_cafe_logo_url", settings.logoUrl.trim());
      } else if (settings) {
        localStorage.removeItem("local_cafe_logo_url");
      }
    } catch { }
  }, [settings]);

  const cafeLogoUrl =
    settings?.logoUrl?.trim() || cachedLogoUrl || "/kusum-kunja-cafe-logo.webp";

  const restaurantName =
    settings?.restaurantName ?? (cachedRestaurantName || "Kusum Kunja");
  const tagline = settings?.tagline ?? "Fresh ingredients. Thoughtful recipes. A better you, every day.";
  const whatsappNumber = settings?.whatsappNumber ?? null;

  const printReceipt = () => {
    const receipt = document.getElementById("receipt-print-root");
    if (!receipt) return;

    const printWindow = window.open("", "_blank", "width=480,height=800");
    if (!printWindow) {
      window.alert("Allow pop-ups for this site to print or save the receipt.");
      return;
    }

    printWindow.document.open();
    printWindow.document.write("<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Café Receipt</title></head><body></body></html>");
    printWindow.document.close();

    const printDocument = printWindow.document;
    document.head.querySelectorAll('link[rel="stylesheet"], style').forEach((styleNode) => {
      printDocument.head.appendChild(styleNode.cloneNode(true));
    });

    const printStyles = printDocument.createElement("style");
    printStyles.textContent = `
      @page { margin: 8mm; }
      html, body { margin: 0; padding: 0; background: #fff; }
      body { display: flex; justify-content: center; }
      #receipt-print-root {
        display: block !important;
        position: static !important;
        width: 100% !important;
        max-width: 78mm !important;
        max-height: none !important;
        height: auto !important;
        margin: 0 auto !important;
        overflow: visible !important;
        padding: 0 !important;
        border: 0 !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        background: #fff !important;
        transform: none !important;
      }
      .receipt-print-actions { display: none !important; }
    `;
    printDocument.head.appendChild(printStyles);

    const printableReceipt = receipt.cloneNode(true) as HTMLElement;
    printableReceipt.querySelector(".receipt-print-actions")?.remove();
    printDocument.body.appendChild(printableReceipt);

    printWindow.onafterprint = () => printWindow.close();
    const printStylesheets = Array.from(
      printDocument.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    );
    Promise.all(
      printStylesheets.map(
        (link) =>
          new Promise<void>((resolve) => {
            if (link.sheet) {
              resolve();
              return;
            }
            link.addEventListener("load", () => resolve(), { once: true });
            link.addEventListener("error", () => resolve(), { once: true });
          }),
      ),
    ).then(async () => {
      await printDocument.fonts?.ready;
      window.setTimeout(() => {
        printWindow.focus();
        printWindow.print();
      }, 100);
    });
  };

  const cart = useCart();
  const {
    replaceItems: replaceCartItems,
    clear: clearCart,
    setSyncTarget: setCartSyncTarget,
  } = cart;

  // State
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  // Debounce search by 300ms so fast typing causes zero extra work/re-renders
  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedSearchQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Close search overlay cleanly on Escape
  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchOpen]);
  const [vegFilter, setVegFilter] = useState<"all" | "veg" | "nonveg">("all");
  const [showAllChefPicks, setShowAllChefPicks] = useState(false);
  const [liquidFoodIndex, setLiquidFoodIndex] = useState(0);
  const [slideOrderError, setSlideOrderError] = useState("Order failed");
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [itemReviews, setItemReviews] = useState<MenuItemReview[]>([]);
  const [myItemReview, setMyItemReview] = useState<MenuItemReview | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [isLoadingReviews, setIsLoadingReviews] = useState(false);
  const [isSavingReview, setIsSavingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [menuSort, setMenuSort] = useState<MenuSort>("recommended");
  const [cartOpen, setCartOpen] = useState(false);
  const [placedOrderSummary, setPlacedOrderSummary] = useState<PlacedOrderSummary | null>(null);
  const closeOrderPlaced = useCallback(() => setPlacedOrderSummary(null), []);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [activeNav, setActiveNav] = useState<"home" | "menu" | "offers" | "promotion">("home");

  // Sub-Modals
  const [showOffers, setShowOffers] = useState(false);
  const [showPromotion, setShowPromotion] = useState(false);
  const [promotionPrewarmed, setPromotionPrewarmed] = useState(false);
  const [showLocations, setShowLocations] = useState(false);
  const [showActiveOrderModal, setShowActiveOrderModal] = useState(false);
  const [showBillModal, setShowBillModal] = useState(false);
  const [showNoTableModal, setShowNoTableModal] = useState(false);
  const [pickupName, setPickupName] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try { return localStorage.getItem("pickup_customer_name") || ""; } catch { return ""; }
  });
  const [pickupPhone, setPickupPhone] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try { return localStorage.getItem("pickup_customer_phone") || ""; } catch { return ""; }
  });
  const [pickupTime, setPickupTime] = useState<string>("");
  const [pickupCustomClock, setPickupCustomClock] = useState<string>("");
  const [pickupError, setPickupError] = useState<string | null>(null);
  const pickupSectionRef = useRef<HTMLDivElement | null>(null);
  const [manualTableInput, setManualTableInput] = useState("");
  const [isSelectingTable, setIsSelectingTable] = useState(false);
  const tableModalRef = useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (!showNoTableModal || prefersReducedMotion() || !tableModalRef.current) return;
      gsap.fromTo(
        tableModalRef.current,
        { opacity: 0, y: 14, scale: 0.97 },
        { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: "power3.out", clearProps: "transform" },
      );
    },
    { scope: tableModalRef, dependencies: [showNoTableModal] },
  );

  const handleSelectTableNumber = useCallback(async (rawTable: string) => {
    const t = rawTable.trim();
    if (!t || isSelectingTable) return;
    setIsSelectingTable(true);
    try {
      const reqRes = await requestScanLink({ tableNumber: t });
      if (reqRes.success && reqRes.scanToken) {
        await redeemScanLink({ token: reqRes.scanToken });
      } else {
        await verifyCustomerLocation({ tableNumber: t });
      }
      setCurrentTableNumber(t);
      setJoinCodeInput("");
      setJoinCodeError(null);
      cart.clear(true);
      cart.setSyncTarget(null, "");
      const cleanUrl = `${window.location.pathname}?table=${encodeURIComponent(t)}`;
      window.history.replaceState({}, document.title, cleanUrl);
      setShowNoTableModal(false);
      setManualTableInput("");
    } catch {
      window.location.href = `${window.location.pathname}?table=${encodeURIComponent(t)}`;
    } finally {
      setIsSelectingTable(false);
    }
  }, [isSelectingTable]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activeOrderData, setActiveOrderData] = useState<any>(null);

  useEffect(() => {
    if (!selectedItem) {
      setItemReviews([]);
      setMyItemReview(null);
      return;
    }

    let cancelled = false;
    setIsLoadingReviews(true);
    setReviewError(null);
    setReviewMessage(null);
    getMenuItemReviews(selectedItem.id, getCustomerReviewKey())
      .then((result) => {
        if (cancelled) return;
        setItemReviews(result.reviews);
        setMyItemReview(result.myReview);
        setReviewRating(result.myReview?.rating ?? 5);
        setReviewText(result.myReview?.reviewText ?? "");
      })
      .catch((error: Error) => {
        if (!cancelled) setReviewError(error.message || "Could not load reviews.");
      })
      .finally(() => {
        if (!cancelled) setIsLoadingReviews(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedItem?.id]);

  const handleSubmitItemReview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedItem || isSavingReview) return;

    setIsSavingReview(true);
    setReviewError(null);
    setReviewMessage(null);
    try {
      const result = await submitMenuItemReview(selectedItem.id, {
        rating: reviewRating,
        reviewText,
        reviewerKey: getCustomerReviewKey(),
      });
      setMyItemReview(result.review);
      setSelectedItem((current) => current?.id === selectedItem.id
        ? { ...current, reviewCount: result.reviewCount, averageRating: result.averageRating }
        : current);
      setReviewMessage("Thanks! Your review has been saved.");
      try {
        const refreshed = await getMenuItemReviews(selectedItem.id, getCustomerReviewKey());
        setItemReviews(refreshed.reviews);
        setMyItemReview(refreshed.myReview);
      } catch {
        // The saved review remains successful even if refreshing the list fails.
      }
      void refetchMenuItems();
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "Could not save your review.");
    } finally {
      setIsSavingReview(false);
    }
  };

  // Table Session State
  // ponytail: capture ?join=CODE on first render before verifyLocationAndAccess strips query params
  const pendingPairCodeRef = useRef<string>(
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("join") || "").replace(/\D/g, "").slice(0, 4)
      : ""
  );
  const sessionGuestTokenRef = useRef<string>("");
  const [sessionStatus, setSessionStatus] = useState<"loading" | "needs_join_code" | "active" | "full" | "finished" | "none">(
    hasTable ? "loading" : "none"
  );
  const [joinCodeInput, setJoinCodeInput] = useState<string>("");
  const [joinCodeError, setJoinCodeError] = useState<string | null>(null);
  const [sessionData, setSessionData] = useState<TableSession | null>(null);
  const [sessionMember, setSessionMember] = useState<{ id: number; isFirstGuest: boolean; guestName?: string } | null>(null);
  const [sessionMembersCount, setSessionMembersCount] = useState<number>(1);
  const [partnerScanPending, setPartnerScanPending] = useState<boolean>(false);
  const [showPairPartnerModal, setShowPairPartnerModal] = useState<boolean>(false);
  const [pairQrDataUrl, setPairQrDataUrl] = useState<string>("");
  const [pairCodeCopied, setPairCodeCopied] = useState<boolean>(false);
  const [sessionOrders, setSessionOrders] = useState<Order[]>([]);
  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);
  const [isJoiningSession, setIsJoiningSession] = useState<boolean>(false);
  const [orderNotes, setOrderNotes] = useState<string>("");
  const [packOrderRequested, setPackOrderRequested] = useState<boolean>(false);
  const [showPackConfirmModal, setShowPackConfirmModal] = useState<boolean>(false);
  const [packSelectedKeys, setPackSelectedKeys] = useState<Record<string, boolean>>({});
  const [isPlacingOrder, setIsPlacingOrder] = useState<boolean>(false);
  const isSubmittingOrderRef = useRef<boolean>(false);
  const pendingCheckoutRef = useRef<PendingCheckout | null>(null);

  // Restore any unresolved pending checkout from sessionStorage on mount / tableNumber change
  useEffect(() => {
    if (typeof window !== "undefined" && tableNumber) {
      try {
        const stored = sessionStorage.getItem(`pending_checkout_${tableNumber}`);
        if (stored) {
          pendingCheckoutRef.current = JSON.parse(stored);
        }
      } catch (e) {
        console.error("Failed to parse pending checkout from sessionStorage", e);
      }
    }
  }, [tableNumber]);

  const categoryBarRef = useRef<HTMLDivElement>(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 768
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 768px)");
    setIsDesktopViewport(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const path = window.location.pathname.toLowerCase();
      if (path.includes("offers")) {
        setShowOffers(true);
        setActiveNav("offers");
      } else if (path.includes("promotion") || path.includes("promo")) {
        setShowPromotion(true);
        setActiveNav("promotion");
      } else if (path.includes("locations")) {
        setShowLocations(true);
      }
    }
  }, []);

  // Offers & Combos State (Manual Guest Application + Coupon Code)
  const [offersList, setOffersList] = useState<Offer[]>([]);
  const [offersLoading, setOffersLoading] = useState(false);
  const [appliedOffer, setAppliedOffer] = useState<{
    id?: number;
    title: string;
    code?: string | null;
    couponOnly?: boolean;
    discountAmount: number;
    offerType?: string;
  } | null>(null);
  const [evaluatingOffers, setEvaluatingOffers] = useState(false);
  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(null);
  const [applyingOfferId, setApplyingOfferId] = useState<number | null>(null);
  const [offerActionError, setOfferActionError] = useState<{ offerId?: number; message: string } | null>(null);
  const [couponInput, setCouponInput] = useState("");
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  const fetchOffers = useCallback(async () => {
    try {
      setOffersLoading(true);
      const data = await getOffers(false);
      setOffersList(data);
    } catch (e) {
      console.error("Failed to load offers", e);
    } finally {
      setOffersLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOffers();
  }, [fetchOffers]);

  // Idle-prewarm Promotion & Offers JS chunks and offscreen artwork only after loader reveal completes
  useEffect(() => {
    if (promotionPrewarmed || gateStatus !== "granted" || showOpeningLoader) return;
    let cancelled = false;
    const warm = () => {
      import("@/components/OffersGiftOverlay").catch(() => {});
      import("@/components/PromotionCardView")
        .then((mod) =>
          mod.warmPromotionAssets({
            restaurantName,
            tagline,
            logoUrl: cafeLogoUrl,
            facebookUrl: settings?.facebookUrl,
            instagramUrl: settings?.instagramUrl,
            googleReviewUrl: settings?.googleReviewUrl,
            socialLinks: settings?.socialLinks,
          }),
        )
        .then(() => {
          if (!cancelled) setPromotionPrewarmed(true);
        })
        .catch(() => {});
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const idleId = w.requestIdleCallback(warm, { timeout: 1400 });
      return () => {
        cancelled = true;
        w.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(warm, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    promotionPrewarmed,
    gateStatus,
    showOpeningLoader,
    restaurantName,
    tagline,
    cafeLogoUrl,
    settings?.facebookUrl,
    settings?.instagramUrl,
    settings?.googleReviewUrl,
    settings?.socialLinks,
  ]);

  // Re-validate only a manually applied offer or coupon code when cart items or subtotal change (never auto-apply)
  useEffect(() => {
    if (cart.items.length === 0 || cart.total <= 0) {
      setAppliedOffer(null);
      setCouponError(null);
      return;
    }

    if (!appliedPromoCode && !selectedOfferId) {
      setAppliedOffer(null);
      return;
    }

    let isMounted = true;
    setEvaluatingOffers(true);

    const cartItemsPayload = cart.items.map((i) => ({
      menuItemId: i.id,
      name: i.name,
      quantity: i.quantity,
      price: i.price,
    }));

    const target = appliedPromoCode ? { code: appliedPromoCode } : { offerId: selectedOfferId! };

    validateOffer(target, cart.total, cartItemsPayload)
      .then((res) => {
        if (!isMounted) return;
        if (res?.valid && res.offer) {
          setAppliedOffer({
            id: res.offer.id,
            title: res.offer.title,
            code: res.offer.code || appliedPromoCode || null,
            couponOnly: Boolean(res.offer.couponOnly),
            discountAmount: res.discountAmount,
            offerType: res.offer.offerType,
          });
          setCouponError(null);
          setOfferActionError(null);
        } else {
          setAppliedOffer(null);
        }
      })
      .catch((err: any) => {
        if (!isMounted) return;
        setAppliedOffer(null);
        setCouponError(err?.message || "Offer requirements not met");
      })
      .finally(() => {
        if (isMounted) setEvaluatingOffers(false);
      });

    return () => {
      isMounted = false;
    };
  }, [cart.items, cart.total, appliedPromoCode, selectedOfferId]);

  const handleApplyOfferById = async (offer: Offer) => {
    if (cart.items.length === 0 || cart.total <= 0) {
      const msg = "Add items to your cart first to apply this offer";
      setOfferActionError({ offerId: offer.id, message: msg });
      setCouponError(msg);
      return;
    }
    setApplyingOfferId(offer.id);
    setOfferActionError(null);
    setCouponError(null);
    try {
      const cartItemsPayload = cart.items.map((i) => ({
        menuItemId: i.id,
        name: i.name,
        quantity: i.quantity,
        price: i.price,
      }));
      const res = await validateOffer({ offerId: offer.id }, cart.total, cartItemsPayload);
      if (res?.valid && res.offer) {
        setAppliedPromoCode(null);
        setCouponInput("");
        setSelectedOfferId(res.offer.id);
        setAppliedOffer({
          id: res.offer.id,
          title: res.offer.title,
          code: res.offer.code || null,
          couponOnly: Boolean(res.offer.couponOnly),
          discountAmount: res.discountAmount,
          offerType: res.offer.offerType,
        });
      }
    } catch (err: any) {
      const msg = err?.message || "Offer cannot be applied yet";
      setOfferActionError({ offerId: offer.id, message: msg });
      setCouponError(msg);
    } finally {
      setApplyingOfferId(null);
    }
  };

  const handleApplyCoupon = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = couponInput.trim().toUpperCase();
    if (!trimmed) {
      setCouponError("Enter a coupon code");
      return;
    }
    if (cart.items.length === 0 || cart.total <= 0) {
      setCouponError("Add items to cart before applying a coupon");
      return;
    }
    setApplyingCoupon(true);
    setCouponError(null);
    setOfferActionError(null);
    try {
      const cartItemsPayload = cart.items.map((i) => ({
        menuItemId: i.id,
        name: i.name,
        quantity: i.quantity,
        price: i.price,
      }));
      const res = await validateOffer({ code: trimmed }, cart.total, cartItemsPayload);
      if (res?.valid && res.offer) {
        setSelectedOfferId(null);
        setAppliedPromoCode(res.offer.code || trimmed);
        setCouponInput(res.offer.code || trimmed);
        setAppliedOffer({
          id: res.offer.id,
          title: res.offer.title,
          code: res.offer.code || trimmed,
          couponOnly: Boolean(res.offer.couponOnly),
          discountAmount: res.discountAmount,
          offerType: res.offer.offerType,
        });
      }
    } catch (err: any) {
      setCouponError(err?.message || "Invalid coupon code");
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleRemoveOffer = () => {
    setSelectedOfferId(null);
    setAppliedPromoCode(null);
    setAppliedOffer(null);
    setCouponInput("");
    setCouponError(null);
    setOfferActionError(null);
  };

  const handleAddComboToCart = (offer: Offer) => {
    if (Array.isArray(offer.comboItems) && offer.comboItems.length > 0) {
      for (const ci of offer.comboItems) {
        const menuItem = menuItems.find((m) => m.id === ci.menuItemId) || {
          id: ci.menuItemId || 999000 + Math.floor(Math.random() * 1000),
          name: ci.name,
          price: offer.comboPrice ? Math.round(Number(offer.comboPrice) / offer.comboItems.length) : 100,
        };
        for (let q = 0; q < (ci.quantity || 1); q++) {
          cart.add(menuItem as any);
        }
      }
      setAppliedPromoCode(null);
      setCouponInput("");
      setSelectedOfferId(offer.id);
      setShowOffers(false);
      setCartOpen(true);
    }
  };

  const toggleFavorite = useCallback((id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  }, []);

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of cart.items) {
      map.set(item.id, (map.get(item.id) || 0) + item.quantity);
    }
    return map;
  }, [cart.items]);

  const [selectedSize, setSelectedSize] = useState<{ label: string; price: number } | null>(null);

  useEffect(() => {
    setSelectedSize(selectedItem?.sizes?.[0] ?? null);
  }, [selectedItem]);

  const fetchSessionOrders = useCallback(async (sessionId: number, _token?: string) => {
    try {
      const orders = await getSessionOrders(sessionId, "");
      setSessionOrders(orders);
      const active = orders.filter((o) => o.status !== "cancelled" && o.status !== "completed");
      if (active.length > 0) {
        setActiveOrderId(active[active.length - 1].id.toString());
        setActiveOrderData(active[active.length - 1]);
      } else if (orders.length > 0) {
        setActiveOrderId(orders[orders.length - 1].id.toString());
        setActiveOrderData(orders[orders.length - 1]);
      } else {
        setActiveOrderId(null);
        setActiveOrderData(null);
      }
    } catch (err) {
      console.error("Failed to load session orders", err);
    }
  }, [tableNumber]);

  const initSession = useCallback(async () => {
    if (!hasTable || !tableNumber) {
      setSessionStatus("none");
      return;
    }
    setSessionStatus("loading");

    try {
      const pendingJoinCode = pendingPairCodeRef.current;
      const res = await getTableSession(tableNumber, sessionGuestTokenRef.current, Boolean(pendingJoinCode));

      // Case 1: No active session exists -> first guest starts session immediately (no party-size gate)
      if (!res.active) {
        localStorage.removeItem(`table_guest_token_${tableNumber}`);
        pendingPairCodeRef.current = "";
        setPartnerScanPending(false);
        setShowPairPartnerModal(false);
        try {
          const createRes = await createTableSession(tableNumber, 1);
          sessionGuestTokenRef.current = createRes.guestToken || "";
          cart.setSyncTarget(createRes.session.id, sessionGuestTokenRef.current);
          cart.replaceItems(createRes.cartItems || [], true);
          setSessionData(createRes.session);
          setSessionMember(createRes.member);
          setSessionMembersCount(createRes.membersCount || 1);
          setSessionStatus("active");
          joinSessionRoom(createRes.session.id, sessionGuestTokenRef.current);
          fetchSessionOrders(createRes.session.id);
        } catch (createErr: any) {
          if (createErr?.code === "SESSION_TOKEN_REQUIRED" || /session token/i.test(createErr?.message || "")) {
            await verifyLocationAndAccess(false);
            return;
          }
          // Concurrent session creation race: check once silently without infinite recursion
          const retry = await getTableSession(tableNumber, sessionGuestTokenRef.current, true);
          if (retry.active && retry.session) {
            setSessionData(retry.session);
            setSessionMembersCount(retry.membersCount || 1);
            if (retry.isMember) {
              cart.setSyncTarget(retry.session.id, sessionGuestTokenRef.current);
              cart.replaceItems(retry.cartItems || [], true);
              setSessionMember(retry.member || null);
              setPartnerScanPending(Boolean(retry.partnerScanPending));
              setSessionStatus("active");
              joinSessionRoom(retry.session.id, sessionGuestTokenRef.current);
              fetchSessionOrders(retry.session.id);
            } else {
              cart.setSyncTarget(null, "");
              setSessionStatus(retry.isFull ? "full" : "needs_join_code");
            }
          } else {
            setSessionStatus("active");
          }
        }
        return;
      }

      // Case 2: Active session exists and guest is already a member
      if (res.isMember && res.session) {
        pendingPairCodeRef.current = "";
        cart.setSyncTarget(res.session.id, sessionGuestTokenRef.current);
        cart.replaceItems(res.cartItems || [], true);
        setSessionData(res.session);
        setSessionMember(res.member || null);
        setSessionMembersCount(res.membersCount || 1);
        setPartnerScanPending(Boolean(res.partnerScanPending));
        setSessionStatus("active");
        joinSessionRoom(res.session.id, sessionGuestTokenRef.current);
        fetchSessionOrders(res.session.id);
        return;
      }

      // Case 3: Active session exists, but current device doesn't have a valid member token yet
      if (res.session) {
        if (res.isFull) {
          pendingPairCodeRef.current = "";
          cart.setSyncTarget(null, "");
          setSessionData(res.session);
          setSessionMembersCount(res.membersCount || res.session.partySize);
          setSessionStatus("full");
          return;
        }

        // If arriving via first guest's Pair QR (?table=X&join=CODE), pair immediately
        if (pendingJoinCode.length === 4) {
          pendingPairCodeRef.current = "";
          try {
            const joinRes = await joinTableSession(tableNumber, "", undefined, pendingJoinCode);
            sessionGuestTokenRef.current = joinRes.guestToken || "";
            cart.setSyncTarget(joinRes.session.id, sessionGuestTokenRef.current);
            cart.replaceItems(joinRes.cartItems || [], true);
            setSessionData(joinRes.session);
            setSessionMember(joinRes.member);
            setSessionMembersCount(joinRes.membersCount);
            setJoinCodeInput("");
            setJoinCodeError(null);
            setSessionStatus("active");
            joinSessionRoom(joinRes.session.id, sessionGuestTokenRef.current);
            fetchSessionOrders(joinRes.session.id);
            return;
          } catch (autoErr: any) {
            if (autoErr?.message?.includes("full") || autoErr?.code === "SESSION_FULL") {
              setSessionData(res.session);
              setSessionMembersCount(res.membersCount || res.session.partySize);
              setSessionStatus("full");
              return;
            }
            setJoinCodeError(autoErr?.message || "Pairing QR expired or invalid. Enter the 4-digit code shown on your companion's phone.");
          }
        } else {
          setJoinCodeError(null);
        }

        // Partner scanned printed table QR after first guest -> show full-page pairing instructions + 4-digit code input
        setSessionData(res.session);
        setSessionMembersCount(res.membersCount || 1);
        setJoinCodeInput("");
        setSessionStatus("needs_join_code");
      }
    } catch (err: any) {
      console.error("Failed to check table session", err);
      setSessionStatus("active");
    }
  }, [hasTable, tableNumber, fetchSessionOrders]);

  const handleJoinWithCode = async (overrideCode?: string) => {
    const code = (overrideCode ?? joinCodeInput).trim();
    if (!code || isJoiningSession) return;

    setIsJoiningSession(true);
    setJoinCodeError(null);
    try {
      const joinRes = await joinTableSession(tableNumber, "", undefined, code);
      sessionGuestTokenRef.current = joinRes.guestToken || "";
      cart.setSyncTarget(joinRes.session.id, sessionGuestTokenRef.current);
      cart.replaceItems(joinRes.cartItems || [], true);
      setSessionData(joinRes.session);
      setSessionMember(joinRes.member);
      setSessionMembersCount(joinRes.membersCount);
      setSessionStatus("active");
      setJoinCodeInput("");
      joinSessionRoom(joinRes.session.id, sessionGuestTokenRef.current);
      fetchSessionOrders(joinRes.session.id);
    } catch (joinErr: any) {
      if (joinErr?.message?.includes("full") || joinErr?.code === "SESSION_FULL") {
        setSessionStatus("full");
      } else {
        setJoinCodeError(joinErr?.message || "Incorrect pairing code. Please check the 4-digit code.");
      }
    } finally {
      setIsJoiningSession(false);
    }
  };

  useEffect(() => {
    if (!showPairPartnerModal || !sessionData?.joinCode || !tableNumber) return;
    let cancelled = false;
    const pairUrl = `${window.location.origin}/?table=${encodeURIComponent(tableNumber)}&join=${encodeURIComponent(sessionData.joinCode)}`;
    import("qrcode")
      .then((QRCode) =>
        QRCode.toDataURL(pairUrl, {
          width: 240,
          margin: 1,
          color: { dark: "#29231F", light: "#FFFDF9" },
        })
      )
      .then((url) => {
        if (!cancelled) setPairQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPairQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [showPairPartnerModal, sessionData?.joinCode, tableNumber]);

  const handleCancelOrder = async (orderId: number) => {
    if (!window.confirm("Are you sure you want to cancel your order?")) return;
    try {
      setCancellingOrderId(orderId);
      await cancelOrder(orderId, "");
      setActiveOrderData((prev: any) =>
        prev && prev.id === orderId ? { ...prev, status: "cancelled" } : prev,
      );
      setSessionOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: "cancelled" } : o)),
      );
      if (sessionData?.id) {
        fetchSessionOrders(sessionData.id);
      }
    } catch (err: any) {
      alert(err.message || "Failed to cancel order");
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handlePlaceOrder = async (options?: {
    skipPackPrompt?: boolean;
    packMap?: Record<string, boolean>;
    throwOnError?: boolean;
  }) => {
    if (!isPickupMode && (!hasTable || !tableNumber)) {
      setShowNoTableModal(true);
      if (options?.throwOnError) throw new Error("Scan a table QR code first");
      return;
    }

    const trimmedPickupName = pickupName.trim();
    const trimmedPickupPhone = pickupPhone.trim();
    const trimmedPickupTime = pickupTime.trim();

    if (isPickupMode) {
      if (!trimmedPickupName) {
        setPickupError("Please enter your name for pickup.");
        pickupSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (options?.throwOnError) throw new Error("Enter your pickup name");
        return;
      }
      if (trimmedPickupPhone.replace(/\D/g, "").length < 10) {
        setPickupError("Please enter a valid phone number (at least 10 digits).");
        pickupSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (options?.throwOnError) throw new Error("Enter valid phone number");
        return;
      }
      if (!trimmedPickupTime) {
        setPickupError("Please select a pickup timing.");
        pickupSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (options?.throwOnError) throw new Error("Select pickup timing");
        return;
      }
      setPickupError(null);
      try {
        localStorage.setItem("pickup_customer_name", trimmedPickupName);
        localStorage.setItem("pickup_customer_phone", trimmedPickupPhone);
      } catch { }
    }

    if (cart.items.length === 0 || isSubmittingOrderRef.current) {
      if (options?.throwOnError) throw new Error("Please wait or check your cart");
      return;
    }

    // When "Pack the order" is checked, prompt guest to confirm which items to pack vs dine-in
    if (!options?.skipPackPrompt && !isPickupMode && packOrderRequested) {
      const initialSelections: Record<string, boolean> = {};
      for (const item of cart.items) {
        initialSelections[getCartItemPackKey(item)] = true;
      }
      setPackSelectedKeys(initialSelections);
      setCartOpen(false);
      setShowPackConfirmModal(true);
      return;
    }

    // Synchronous submit lock blocks accidental double-taps immediately
    isSubmittingOrderRef.current = true;
    setIsPlacingOrder(true);

    const checkoutKey = isPickupMode ? "pickup" : tableNumber;
    const activePackMap = !isPickupMode && packOrderRequested ? (options?.packMap ?? packSelectedKeys) : undefined;
    const packedCount = activePackMap
      ? cart.items.filter((item) => Boolean(activePackMap[getCartItemPackKey(item)])).length
      : 0;
    const hasPackedItems = packedCount > 0;

    let finalOrderNotes = orderNotes.trim();
    if (hasPackedItems && activePackMap) {
      const packSummary =
        packedCount === cart.items.length
          ? "Pack: Whole order"
          : (() => {
              const packedLabels = cart.items
                .filter((item) => Boolean(activePackMap[getCartItemPackKey(item)]))
                .map((item) => `${item.sizeLabel ? `${item.name} (${item.sizeLabel})` : item.name} x${item.quantity}`);
              const dineInLabels = cart.items
                .filter((item) => !activePackMap[getCartItemPackKey(item)])
                .map((item) => `${item.sizeLabel ? `${item.name} (${item.sizeLabel})` : item.name} x${item.quantity}`);
              return `Pack: ${packedLabels.join(", ")} | Dine-in: ${dineInLabels.join(", ")}`;
            })();
      finalOrderNotes = finalOrderNotes ? `${finalOrderNotes} • ${packSummary}` : packSummary;
    }

    try {
      const guestToken = "";
      const activePromoCode =
        appliedPromoCode && appliedOffer?.code === appliedPromoCode
          ? appliedPromoCode
          : undefined;
      const currentSignature = computeCheckoutSignature(
        isPickupMode ? "Pickup" : tableNumber,
        cart.items,
        finalOrderNotes,
        appliedOffer?.id,
        activePromoCode,
        isPickupMode
          ? { name: trimmedPickupName, phone: trimmedPickupPhone, time: trimmedPickupTime }
          : undefined,
        hasPackedItems ? activePackMap : undefined,
      );

      // Check if there is an unresolved pending checkout for the exact same payload
      let idempotencyKey: string;
      const pending = pendingCheckoutRef.current;

      if (pending && pending.signature === currentSignature) {
        // Retry of unresolved checkout attempt: reuse the exact same submission key
        idempotencyKey = pending.key;
      } else {
        // New checkout submission or cart modified: generate fresh key
        idempotencyKey = `idemp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const newPending: PendingCheckout = {
          key: idempotencyKey,
          signature: currentSignature,
          createdAt: Date.now(),
        };
        pendingCheckoutRef.current = newPending;
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem(`pending_checkout_${checkoutKey}`, JSON.stringify(newPending));
          } catch (e) { }
        }
      }

      const calculatedFinalTotal = Math.max(0, Math.round((cart.total - (appliedOffer?.discountAmount || 0)) * 100) / 100);

      // Every separate Place Order submission creates a new, independent order
      const order = await createOrder({
        tableNumber: isPickupMode ? "Pickup" : (tableNumber || 1),
        ...(isPickupMode ? {
          orderType: "pickup" as const,
          customerName: trimmedPickupName,
          customerPhone: trimmedPickupPhone,
          pickupTime: trimmedPickupTime,
        } : {
          orderType: "dine_in" as const,
          tableId: Number(tableNumber || 1),
        }),
        items: cart.items.map((item) => {
          const isPacked = hasPackedItems && activePackMap ? Boolean(activePackMap[getCartItemPackKey(item)]) : false;
          return {
            menuItemId: item.id,
            name: item.sizeLabel ? `${item.name} (${item.sizeLabel})` : item.name,
            quantity: item.quantity,
            price: item.price,
            ...(hasPackedItems ? { specialInstructions: isPacked ? "PACK" : "DINE-IN" } : {}),
          };
        }),
        notes: finalOrderNotes || undefined,
        subtotal: cart.total,
        discount: appliedOffer?.discountAmount || 0,
        promoCode: activePromoCode,
        offerId: appliedOffer?.id || undefined,
        tax: 0,
        total: calculatedFinalTotal,
      }, guestToken, idempotencyKey);

      // Confirmed success: clear pending attempt so subsequent orders receive a new key
      pendingCheckoutRef.current = null;
      if (typeof window !== "undefined") {
        try {
          sessionStorage.removeItem(`pending_checkout_${checkoutKey}`);
        } catch (e) { }
      }

      if (order?.id) {
        joinOrderRoom(order.id, "");
      }
      localStorage.setItem(`activeOrderId_${checkoutKey}`, order.id.toString());
      localStorage.setItem("lastKnownOrderId", order.id.toString());
      setActiveOrderId(order.id.toString());
      setActiveOrderData(order);

      if (sessionData?.id) {
        fetchSessionOrders(sessionData.id);
      }

      const placedItemCount = cart.count;
      cart.clear(!isPickupMode && Boolean(sessionData?.id));
      setAppliedOffer(null);
      setSelectedOfferId(null);
      setAppliedPromoCode(null);
      setCouponInput("");
      setCouponError(null);
      setOfferActionError(null);
      setCartOpen(false);
      setOrderNotes("");
      setPackOrderRequested(false);
      setShowPackConfirmModal(false);
      setPackSelectedKeys({});
      if (isPickupMode) {
        setPickupTime("");
        setPickupCustomClock("");
      }
      setPlacedOrderSummary({
        orderId: getOrderDisplayNumber(order),
        tableNumber: isPickupMode ? "Pickup" : (tableNumber || 1),
        orderType: isPickupMode ? "pickup" : "dine_in",
        pickupTime: isPickupMode ? trimmedPickupTime : undefined,
        itemCount: placedItemCount,
        total: calculatedFinalTotal,
      });
    } catch (err: any) {
      console.error(err);
      if (err?.code === "SESSION_TOKEN_REQUIRED" || /session token/i.test(err?.message || "")) {
        await verifyLocationAndAccess(false);
        if (options?.throwOnError) throw new Error("Session refreshed, slide again");
        return;
      }
      // Retain pendingCheckoutRef and sessionStorage intact on error/lost response for retry
      if (options?.throwOnError) {
        throw err instanceof Error ? err : new Error("Failed to place order");
      }
      alert(err.message || "Failed to place order. Please try again.");
    } finally {
      // Synchronous submit lock resets in finally to allow retrying or new submissions
      isSubmittingOrderRef.current = false;
      setIsPlacingOrder(false);
    }
  };

  // Pickup mode: restore & live-track active pickup order without a table session
  useEffect(() => {
    if (gateStatus !== "granted" || !isPickupMode) return;
    setSessionStatus("none");

    let cancelled = false;
    const savedPickupId = localStorage.getItem("activeOrderId_pickup");
    if (savedPickupId && !activeOrderId) {
      getOrder(Number(savedPickupId), "")
        .then((ord) => {
          if (cancelled || !ord) return;
          if (ord.status === "cancelled" || ord.status === "completed") {
            localStorage.removeItem("activeOrderId_pickup");
            return;
          }
          setActiveOrderId(ord.id.toString());
          setActiveOrderData(ord);
          joinOrderRoom(ord.id, "");
        })
        .catch(() => {
          localStorage.removeItem("activeOrderId_pickup");
        });
    }

    const numericActiveId = activeOrderId ? Number(activeOrderId) : null;
    if (numericActiveId) {
      joinOrderRoom(numericActiveId, "");
    }

    const unsubStatus = onOrderStatusChanged((payload) => {
      if (numericActiveId && payload.id === numericActiveId) {
        setActiveOrderData((prev: any) =>
          prev
            ? { ...prev, status: payload.status as any, is_active: payload.is_active, is_paid: payload.is_paid }
            : prev
        );
      }
    });

    const interval = numericActiveId
      ? setInterval(() => {
          getOrder(numericActiveId, "")
            .then((ord) => {
              if (!cancelled && ord) {
                setActiveOrderData(ord);
                if (ord.status === "completed" || ord.status === "cancelled") {
                  localStorage.removeItem("activeOrderId_pickup");
                }
              }
            })
            .catch(() => {});
        }, 15000)
      : null;

    return () => {
      cancelled = true;
      unsubStatus();
      if (interval) clearInterval(interval);
    };
  }, [gateStatus, isPickupMode, activeOrderId]);

  useEffect(() => {
    if (gateStatus !== "granted") return;
    if (isPickupMode || !hasTable || !tableNumber) {
      setSessionStatus("none");
      return;
    }

    initSession();

    // Listen for session finished by admin
    const unsubSessionFinished = onSessionFinished(({ sessionId, tableNumber: finishedTable }) => {
      if ((sessionData && sessionData.id === sessionId) || tableNumber === finishedTable) {
        setSessionStatus("finished");
        setCartSyncTarget(null, "");
        clearCart(true);
        localStorage.removeItem(`table_guest_token_${tableNumber}`);
        localStorage.removeItem(`activeOrderId_${tableNumber}`);
        setActiveOrderId(null);
        setActiveOrderData(null);
        setSessionOrders([]);
      }
    });

    // Listen for member count updates & cleared partner-scan prompts
    const unsubSessionUpdated = onSessionUpdated((updatedSession) => {
      if (sessionData && sessionData.id === updatedSession.id) {
        setSessionMembersCount((prev) => {
          if (updatedSession.membersCount > prev) {
            setShowPairPartnerModal(false);
          }
          return updatedSession.membersCount;
        });
        if (typeof updatedSession.partnerScanPending === "boolean") {
          setPartnerScanPending(updatedSession.partnerScanPending);
        }
      }
    });

    // Listen for partner scans at the same table so the first guest's header reveals the Pair QR button
    const unsubPartnerScan = onSessionPartnerScan((payload) => {
      if (sessionData && sessionData.id === payload.sessionId) {
        setPartnerScanPending(true);
      }
    });

    // Listen for live shared cart updates from other devices paired to this table session
    const unsubCartUpdated = onSessionCartUpdated((payload) => {
      if (sessionData && sessionData.id === payload.sessionId && Array.isArray(payload.items)) {
        replaceCartItems(payload.items);
      }
    });

    // Realtime order creation
    const unsubOrderCreated = onOrderCreated((order) => {
      if (sessionData?.id && (order.session_id === sessionData.id || order.table_number === tableNumber)) {
        fetchSessionOrders(sessionData.id);
      }
    });

    // Realtime order update
    const unsubOrderUpdated = onOrderUpdated((order) => {
      if (sessionData?.id && (order.session_id === sessionData.id || order.table_number === tableNumber)) {
        fetchSessionOrders(sessionData.id);
      }
    });

    // Realtime order status change
    const unsubStatus = onOrderStatusChanged((payload) => {
      setSessionOrders((prev) =>
        prev.map((o) =>
          o.id === payload.id
            ? {
              ...o,
              status: payload.status as any,
              is_active: payload.is_active,
              is_paid: payload.is_paid,
            }
            : o
        )
      );
      if (sessionData?.id && (payload.session_id === sessionData.id || sessionOrders.some(o => o.id === payload.id))) {
        fetchSessionOrders(sessionData.id);
      }
    });

    const syncSessionState = () => {
      if (!sessionData?.id || !tableNumber) return;
      getTableSession(tableNumber, sessionGuestTokenRef.current, true)
        .then((res) => {
          if (!res.active) return;
          if (res.isMember) {
            if (sessionMember?.isFirstGuest && typeof res.partnerScanPending === "boolean") {
              setPartnerScanPending(res.partnerScanPending);
            }
            if (Array.isArray(res.cartItems)) {
              replaceCartItems(res.cartItems);
            }
          }
          if (typeof res.membersCount === "number") {
            setSessionMembersCount(res.membersCount);
          }
        })
        .catch(() => {});
    };

    const unsubConnect = onSocketConnect(() => {
      if (sessionData?.id) {
        joinSessionRoom(sessionData.id, sessionGuestTokenRef.current);
        fetchSessionOrders(sessionData.id);
        syncSessionState();
      }
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") syncSessionState();
    };
    document.addEventListener("visibilitychange", onVisible);

    const interval = setInterval(() => {
      if (sessionData?.id) {
        fetchSessionOrders(sessionData.id);
        syncSessionState();
      }
    }, 8000);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      unsubSessionFinished();
      unsubSessionUpdated();
      unsubPartnerScan();
      unsubCartUpdated();
      unsubOrderCreated();
      unsubOrderUpdated();
      unsubStatus();
      unsubConnect();
    };
  }, [
    gateStatus,
    isPickupMode,
    hasTable,
    tableNumber,
    sessionData?.id,
    sessionMember?.isFirstGuest,
    initSession,
    fetchSessionOrders,
    replaceCartItems,
    clearCart,
    setCartSyncTarget,
  ]);

  const rawCategories = useMemo(() => {
    return Array.isArray(categories) ? categories : [];
  }, [categories]);

  const sortedCategories = useMemo(() => {
    return [...rawCategories].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }, [rawCategories]);

  const validCategoryIds = useMemo(() => {
    return new Set(rawCategories.map((c) => c.id));
  }, [rawCategories]);

  const categoryNameById = useMemo(() => {
    return new Map(rawCategories.map((c) => [c.id, c.name]));
  }, [rawCategories]);

  const rawItems = useMemo(() => {
    if (!Array.isArray(menuItems)) return [];
    // Only items mapped to an active/valid non-walkin category and visible on QR menu
    return (menuItems as MenuItem[])
      .filter((item) => validCategoryIds.has(item.categoryId) && !item.walkinOnly && !item.categoryWalkinOnly)
      .map((item) => ({
        ...item,
        categoryName: item.categoryName ?? categoryNameById.get(item.categoryId) ?? null,
      }));
  }, [menuItems, validCategoryIds, categoryNameById]);

  const selectedCategoryObj = useMemo(() => {
    if (selectedCategory === null) return null;
    return rawCategories.find((c) => c.id === selectedCategory) || null;
  }, [selectedCategory, rawCategories]);

  const showDietaryFilter = !selectedCategoryObj || isDietaryCategory(selectedCategoryObj.name);

  // Filtered menu items (main page stays independent of search overlay typing)
  const filtered = useMemo(() => {
    return rawItems.filter((item) => {
      if (!item.available) return false;
      if (selectedCategory !== null && item.categoryId !== selectedCategory)
        return false;
      if (showDietaryFilter) {
        if (vegFilter === "veg" && isDietaryCategory(item.categoryName) && !item.isVeg) return false;
        if (vegFilter === "nonveg" && (!isDietaryCategory(item.categoryName) || item.isVeg)) return false;
      }
      return true;
    });
  }, [rawItems, selectedCategory, vegFilter, showDietaryFilter]);

  // Client-side ranked search results computed only from cached rawItems after 300ms pause
  const searchResults = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const scored: { item: MenuItem; rank: number }[] = [];
    for (const item of rawItems) {
      if (!item.available) continue;
      const name = item.name.toLowerCase();
      const cat = (item.categoryName ?? "").toLowerCase();
      const desc = (item.description ?? "").toLowerCase();
      if (name.startsWith(q)) scored.push({ item, rank: 0 });
      else if (name.includes(q)) scored.push({ item, rank: 1 });
      else if (cat.includes(q)) scored.push({ item, rank: 2 });
      else if (desc.includes(q)) scored.push({ item, rank: 3 });
    }
    scored.sort((a, b) => a.rank - b.rank || (b.item.reviewCount ?? 0) - (a.item.reviewCount ?? 0));
    return scored.map((entry) => entry.item);
  }, [rawItems, debouncedSearchQuery]);

  const sortedFiltered = useMemo(() => {
    const items = [...filtered];
    const reviewCount = (item: MenuItem) => item.reviewCount ?? 0;
    const rating = (item: MenuItem) => item.averageRating ?? 0;

    if (menuSort === "most-loved") {
      return items.sort((a, b) => reviewCount(b) - reviewCount(a) || rating(b) - rating(a));
    }
    if (menuSort === "top-rated") {
      return items.sort((a, b) => rating(b) - rating(a) || reviewCount(b) - reviewCount(a));
    }
    if (menuSort === "price-low") return items.sort((a, b) => a.price - b.price);
    if (menuSort === "price-high") return items.sort((a, b) => b.price - a.price);
    return items;
  }, [filtered, menuSort]);

  const chefPicks = useMemo(
    () =>
      sortedFiltered.filter(
        (item) =>
          item.isBestseller ||
          item.badge === "BESTSELLER" ||
          item.badge === "CHEF'S PICK",
      ),
    [sortedFiltered],
  );

  // Group items by category for instant O(1) section rendering
  const categoryItemsMap = useMemo(() => {
    const map = new Map<number, MenuItem[]>();
    for (const item of sortedFiltered) {
      const list = map.get(item.categoryId) || [];
      list.push(item);
      map.set(item.categoryId, list);
    }
    return map;
  }, [sortedFiltered]);

  const categoriesWithItems = useMemo(() => {
    const visibleCatIds = new Set(
      rawItems.filter((item) => item.available).map((item) => item.categoryId),
    );
    return sortedCategories.filter((c) => visibleCatIds.has(c.id));
  }, [sortedCategories, rawItems]);

  // Category pill list including static mock fallback matching reference image
  const displayCategories = useMemo(() => [
    { id: null, name: "All", icon: "all" },
    ...categoriesWithItems.map((c) => ({ id: c.id, name: c.name, icon: c.name.toLowerCase() })),
  ], [categoriesWithItems]);

  const menuScopeRef = useRef<HTMLDivElement>(null);
  const searchBarRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const cartDrawerRef = useRef<HTMLDivElement>(null);
  const floatingCartBarRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (!searchOpen || !searchBarRef.current) return;
      if (prefersReducedMotion()) {
        gsap.fromTo(searchBarRef.current, { opacity: 0 }, { opacity: 1, duration: 0.14 });
        return;
      }
      gsap.fromTo(
        searchBarRef.current,
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.2, ease: "power3.out", clearProps: "transform" },
      );
    },
    { scope: menuScopeRef, dependencies: [searchOpen] },
  );

  useGSAP(
    () => {
      if (!cartOpen || !cartDrawerRef.current) return;
      if (prefersReducedMotion()) {
        gsap.fromTo(cartDrawerRef.current, { opacity: 0 }, { opacity: 1, duration: 0.16 });
        return;
      }
      gsap.fromTo(
        cartDrawerRef.current,
        { x: 28, opacity: 0.6 },
        { x: 0, opacity: 1, duration: 0.28, ease: "power3.out", clearProps: "transform" },
      );
    },
    { scope: menuScopeRef, dependencies: [cartOpen] },
  );

  const showFloatingCartBar = cart.count > 0 && !cartOpen;
  useGSAP(
    () => {
      if (!showFloatingCartBar || !floatingCartBarRef.current) return;
      if (prefersReducedMotion()) {
        gsap.fromTo(floatingCartBarRef.current, { opacity: 0 }, { opacity: 1, duration: 0.14 });
        return;
      }
      gsap.fromTo(
        floatingCartBarRef.current,
        { y: 14, scale: 0.96, opacity: 0 },
        { y: 0, scale: 1, opacity: 1, duration: 0.26, ease: "power3.out", clearProps: "transform" },
      );
    },
    { scope: menuScopeRef, dependencies: [showFloatingCartBar] },
  );

  const handleQuickAdd = useCallback(
    (item: MenuItem, sourceEl?: HTMLElement | null, sizeOption?: { label: string; price: number }) => {
      if (!sizeOption && item.sizes && item.sizes.length > 0) {
        setSelectedItem(item);
        return;
      }
      triggerCartDropAnimation(sourceEl, getImageSrc(item.imageUrl, item.name));
      cart.add(item, sizeOption);
    },
    [cart, triggerCartDropAnimation],
  );

  // Freeze background page scroll & loops whenever loader or any modal/drawer is active
  const hasAnyOverlayOpen = Boolean(
    showOpeningLoader ||
    searchOpen ||
    selectedItem ||
    cartOpen ||
    showPackConfirmModal ||
    placedOrderSummary ||
    showOffers ||
    showPromotion ||
    showLocations ||
    showActiveOrderModal ||
    showBillModal ||
    showNoTableModal ||
    showPairPartnerModal ||
    (hasTable && ["needs_join_code", "full", "finished"].includes(sessionStatus)),
  );

  // Prevent background page scroll cleanly without position:fixed full-page layout thrash
  useEffect(() => {
    if (!hasAnyOverlayOpen) return;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
    };
  }, [hasAnyOverlayOpen]);

  if (gateStatus === "error") {
    return (
      <LocationGate
        status={gateStatus}
        restaurantName={restaurantName}
        errorMessage={gateErrorMessage}
        onRetry={() => verifyLocationAndAccess(false)}
      />
    );
  }

  return (
    <>
      {showOpeningLoader && (
        <QrOpeningLoader
          isGateReady={gateStatus === "granted" && (!isMenuLoading || menuReadyFallback)}
          tableNumber={tableNumber}
          restaurantName={restaurantName}
          logoUrl={cafeLogoUrl}
          tagline={isPickupMode ? "Order & Pickup" : tagline}
          revealTargetRef={menuScopeRef}
          onComplete={handleLoaderComplete}
        />
      )}
      {gateStatus === "granted" && (
        <div
          ref={menuScopeRef}
          className={`min-h-[100dvh] bg-[#F8F5EF] text-[#29231F] font-sans antialiased selection:bg-[#EFE7DA] selection:text-[#7B4E35] ${showFloatingCartBar
              ? "pb-[max(11rem,calc(10rem+env(safe-area-inset-bottom)))]"
              : "pb-[max(6.5rem,calc(5.5rem+env(safe-area-inset-bottom)))]"
            }`}
        >
          {/* ==================================================== */}
          {/* 1. TOP HEADER (Exact Match to Reference Mockup)       */}
          {/* ==================================================== */}
          <header className="sticky top-0 z-40 bg-[#F8F5EF]/98 px-[clamp(10px,3vw,16px)] sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 border-b border-[#E5DDD1]">
            {/* Left Café Logo */}
            <div className="flex items-center gap-[clamp(6px,2vw,10px)] min-w-0 flex-1">
              <img
                src={cafeLogoUrl}
                alt={`${restaurantName} logo`}
                className="w-[clamp(28px,7.5vw,34px)] h-[clamp(28px,7.5vw,34px)] rounded-full object-cover border border-[#ECD7A9] shrink-0"
              />
              <div className="min-w-0">
                <h1 className="font-serif text-[clamp(14px,3.9vw,17px)] sm:text-[19px] font-bold text-[#29231F] leading-tight tracking-tight truncate">
                  {restaurantName}
                </h1>
                <div className="flex items-center gap-1 mt-0.5 flex-nowrap">
                  <span
                    className={`text-[8px] uppercase tracking-[0.2em] text-[#766B61] font-semibold whitespace-nowrap ${hasTable && tableNumber ? "hidden sm:inline" : ""
                      }`}
                  >
                    CAFÉ & KITCHEN
                  </span>
                  {isPickupMode ? (
                    <span className="text-[clamp(9px,2.5vw,10.5px)] font-bold text-[#1E4B2C] bg-[#EFF5EE] border border-[#C6DFC2] px-[clamp(6px,1.8vw,8px)] py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <ShoppingBag size={10} className="shrink-0" />
                      <span>Order & Pickup</span>
                    </span>
                  ) : hasTable && tableNumber ? (
                    <button
                      type="button"
                      onClick={() => {
                        setManualTableInput(tableNumber);
                        setShowNoTableModal(true);
                      }}
                      title="Change table number"
                      className="text-[clamp(9px,2.5vw,10.5px)] font-bold text-[#7B4E35] bg-[#FAF3E6] border border-[#ECD7A9] hover:bg-[#EFE7DA] px-[clamp(6px,1.8vw,8px)] py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Users size={10} className="shrink-0" />
                      <span>T{tableNumber}</span>
                      {sessionData && (
                        <span>
                          · {sessionMembersCount}
                          <span className="hidden sm:inline"> {sessionMembersCount === 1 ? "Guest" : "Guests"}</span>
                        </span>
                      )}
                      {sessionData?.joinCode && (
                        <span className="font-mono text-[#1E4B2C] font-bold">
                          · PIN {sessionData.joinCode}
                        </span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowNoTableModal(true)}
                      className="text-[clamp(9px,2.5vw,10.5px)] font-bold text-[#7B4E35] bg-[#FAF3E6] border border-[#ECD7A9] hover:bg-[#EFE7DA] px-[clamp(6px,1.8vw,8px)] py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Select Table</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Header Controls */}
            <div className="flex items-center gap-[clamp(4px,1.4vw,8px)] sm:gap-2.5 shrink-0">
              {/* Pair Partner QR Button (appears beside Search on first guest's phone when a partner scans table QR) */}
              {hasTable && sessionStatus === "active" && sessionMember?.isFirstGuest && partnerScanPending && sessionData?.joinCode && (
                <button
                  type="button"
                  onClick={() => setShowPairPartnerModal(true)}
                  className="relative w-[clamp(32px,8.6vw,38px)] h-[clamp(32px,8.6vw,38px)] sm:w-10 sm:h-10 rounded-full bg-[#7B4E35] border border-[#633E2B] flex items-center justify-center text-[#FFFDF9] shadow-sm hover:bg-[#633E2B] btn-smooth-press cursor-pointer"
                  aria-label="Show pairing QR and code for partner"
                  title="Pair partner's phone"
                >
                  <QrCode size={15} />
                  <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5" aria-hidden="true">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#D97706] opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#ECD7A9] border border-[#7B4E35]" />
                  </span>
                </button>
              )}

              {/* Single Search Trigger */}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="w-[clamp(32px,8.6vw,38px)] h-[clamp(32px,8.6vw,38px)] sm:w-10 sm:h-10 rounded-full bg-[#FFFDF9] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] shadow-2xs hover:bg-[#EFE7DA] btn-smooth-press cursor-pointer"
                aria-label="Search food and drinks"
              >
                <Search size={15} />
              </button>

              {/* Cart Button with Count Badge */}
              <button
                data-cafe-cart-fallback-target="true"
                onClick={() => setCartOpen(true)}
                className="relative w-[clamp(32px,8.6vw,38px)] h-[clamp(32px,8.6vw,38px)] sm:w-10 sm:h-10 rounded-xl bg-[#FFFDF9] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] shadow-2xs hover:bg-[#EFE7DA] btn-smooth-press"
                aria-label="Shopping Cart"
              >
                <ShoppingBag size={16} />
                {cart.count > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7B4E35] text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                    <Counter
                      value={cart.count}
                      fontSize={10}
                      fontWeight={700}
                      textColor="#FFFFFF"
                      motionBlur={false}
                      intro={false}
                      duration={0.32}
                      bounce={0.2}
                      fade={0.18}
                    />
                  </span>
                )}
              </button>

              {/* Current Order Button */}
              <button
                onClick={() => {
                  if (activeOrderId || (cart.items.length === 0 && !activeOrderId)) {
                    setShowActiveOrderModal(true);
                  } else {
                    setCartOpen(true);
                  }
                }}
                className="relative px-[clamp(7px,2vw,11px)] sm:px-3 h-[clamp(32px,8.6vw,38px)] sm:h-10 rounded-xl bg-[#FFFDF9] border border-[#E5DDD1] flex items-center gap-1 text-[#29231F] shadow-2xs hover:bg-[#EFE7DA] text-xs font-semibold btn-smooth-press whitespace-nowrap"
                aria-label="Current Order"
              >
                <Clock size={14} className="text-[#7B4E35] shrink-0" />
                <span className="text-[clamp(10px,2.8vw,11.5px)] font-semibold text-[#29231F]">Order</span>
                {activeOrderId && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                )}
              </button>
            </div>
          </header>

          {/* Zomato-Style Full Search Overlay (Client-side cached menu, 300ms debounce) */}
          {searchOpen && (
            <div
              ref={searchBarRef}
              role="dialog"
              aria-modal="true"
              aria-label="Search menu"
              className="fixed inset-0 z-[48] bg-[#FAF8F5] flex flex-col"
            >
              {/* Sticky Top Search Bar */}
              <div className="bg-[#FFFDF9] border-b border-[#E5DDD1] px-3.5 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 shadow-2xs shrink-0">
                <div className="max-w-2xl mx-auto flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSearchOpen(false)}
                    aria-label="Back to menu"
                    className="w-10 h-10 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] shrink-0 cursor-pointer"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <form
                    action="."
                    onSubmit={(e) => {
                      e.preventDefault();
                      setDebouncedSearchQuery(searchQuery.trim());
                      searchInputRef.current?.blur();
                    }}
                    className="relative flex-1"
                  >
                    <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B4E35]" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      inputMode="search"
                      enterKeyHint="search"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search dishes, coffee, momo, desserts..."
                      className="w-full h-11 pl-10 pr-10 rounded-2xl bg-[#F8F5EF] border border-[#DED4C7] text-sm text-[#29231F] placeholder:text-[#766B61]/75 outline-none focus:border-[#7B4E35] focus:bg-white transition-colors"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery("");
                          setDebouncedSearchQuery("");
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear search"
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#E5DDD1]/70 text-[#29231F] hover:bg-[#DED4C7] flex items-center justify-center cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </form>
                </div>
              </div>

              {/* Scrollable Search Body */}
              <div
                onTouchMove={() => {
                  if (document.activeElement === searchInputRef.current) {
                    searchInputRef.current?.blur();
                  }
                }}
                className={`flex-1 overflow-y-auto overscroll-contain px-3.5 sm:px-6 py-4 ${cart.count > 0 ? "pb-24" : "pb-8"}`}
              >
                <div className="max-w-2xl mx-auto space-y-5">
                  {(() => {
                    const isSearching = debouncedSearchQuery.trim() !== "";
                    const list = isSearching
                      ? searchResults
                      : (chefPicks.length > 0 ? chefPicks : rawItems.filter((i) => i.available)).slice(0, 6);

                    return (
                      <>
                        {!isSearching && categoriesWithItems.length > 0 && (
                          <div className="space-y-2.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#766B61]">
                              Popular Searches
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {categoriesWithItems.slice(0, 8).map((cat) => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => {
                                    setSearchQuery(cat.name);
                                    setDebouncedSearchQuery(cat.name);
                                    searchInputRef.current?.blur();
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FFFDF9] border border-[#E5DDD1] text-xs font-semibold text-[#29231F] hover:border-[#7B4E35] hover:bg-[#FAF3E6] transition-colors cursor-pointer"
                                >
                                  <Search size={11} className="text-[#7B4E35]" />
                                  <span>{cat.name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {isSearching ? (
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-[#766B61]">
                              {list.length} {list.length === 1 ? "dish" : "dishes"} matching "{debouncedSearchQuery}"
                            </p>
                            {searchQuery.trim() !== debouncedSearchQuery.trim() && (
                              <span className="text-[11px] font-medium text-[#7B4E35]">Updating…</span>
                            )}
                          </div>
                        ) : list.length > 0 ? (
                          <p className="text-[11px] font-bold uppercase tracking-wider text-[#766B61]">
                            Recommended Dishes
                          </p>
                        ) : null}

                        {isSearching && list.length === 0 ? (
                          <div className="py-14 text-center bg-[#FFFDF9] rounded-2xl border border-[#E5DDD1] p-6 space-y-2.5">
                            <p className="font-serif text-lg font-bold text-[#29231F]">
                              No dishes found for "{debouncedSearchQuery}"
                            </p>
                            <p className="text-xs text-[#766B61]">
                              Try searching for cappuccino, momo, toast, or dessert.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setSearchQuery("");
                                setDebouncedSearchQuery("");
                              }}
                              className="mt-1 px-4 py-2 rounded-full bg-[#7B4E35] text-white text-xs font-semibold hover:bg-[#633D28] cursor-pointer"
                            >
                              Clear Search
                            </button>
                          </div>
                        ) : list.length > 0 ? (
                          <div className="space-y-3">
                            {list.map((item) => {
                              const qty = cartQtyMap.get(item.id) ?? 0;
                              const hasSizes = Boolean(item.sizes && item.sizes.length > 0);
                              const displayPrice = hasSizes
                                ? `From ${formatINR(Math.min(...item.sizes!.map((s) => s.price)))}`
                                : formatINR(item.price);
                              const showVegDot = isDietaryCategory(item.categoryName);
                              return (
                                <div
                                  key={item.id}
                                  onClick={() => setSelectedItem(item)}
                                  className="flex items-center justify-between gap-3.5 p-2.5 rounded-[22px] bg-[#FFFDF9] border border-[#E5DDD1] hover:border-[#D4C3AE] transition-colors cursor-pointer"
                                >
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {showVegDot && (
                                        <span
                                          aria-label={item.isVeg ? "Vegetarian" : "Non-vegetarian"}
                                          className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 ${
                                            item.isVeg ? "border-emerald-700" : "border-rose-700"
                                          }`}
                                        >
                                          <span
                                            className={`w-1.5 h-1.5 rounded-full ${
                                              item.isVeg ? "bg-emerald-700" : "bg-rose-700"
                                            }`}
                                          />
                                        </span>
                                      )}
                                      {(item.isBestseller || item.badge) && (
                                        <span className="text-[9.5px] font-bold uppercase tracking-wide text-[#8E6314] bg-[#FAF3E6] border border-[#ECD7A9] px-1.5 py-0.5 rounded-full">
                                          {item.badge || "Bestseller"}
                                        </span>
                                      )}
                                      {item.categoryName && (
                                        <span className="text-[10px] font-medium text-[#766B61]">
                                          {isSearching ? `in ${item.categoryName}` : item.categoryName}
                                        </span>
                                      )}
                                    </div>
                                    <h3 className="font-serif font-bold text-[15px] text-[#29231F] leading-snug truncate">
                                      {item.name}
                                    </h3>
                                    <div className="flex items-center gap-2 text-xs">
                                      <span className="font-bold text-[#29231F]">{displayPrice}</span>
                                      {(item.reviewCount ?? 0) > 0 && (
                                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#8E6314] bg-[#FAF3E6] px-1.5 py-0.5 rounded-md">
                                          <Star size={10} className="fill-current" />
                                          {(item.averageRating ?? 0).toFixed(1)} ({item.reviewCount})
                                        </span>
                                      )}
                                    </div>
                                    {item.description && (
                                      <p className="text-[11px] text-[#766B61] line-clamp-1">
                                        {item.description}
                                      </p>
                                    )}
                                  </div>

                                  <div className="relative shrink-0 pb-2">
                                    <img
                                      src={getImageSrc(item.imageUrl, item.name)}
                                      alt={item.name}
                                      loading="lazy"
                                      className="w-[84px] h-[84px] rounded-[12px] object-cover bg-[#EFE7DA] border border-[#E5DDD1]"
                                    />
                                    <div
                                      className="absolute -bottom-1 left-1/2 -translate-x-1/2"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {qty > 0 && !hasSizes ? (
                                        <div className="inline-flex items-center gap-2 px-2 py-1 rounded-[10px] bg-[#7B4E35] text-white text-xs font-bold shadow-sm">
                                          <button
                                            type="button"
                                            onClick={() => cart.remove(item.id)}
                                            aria-label={`Remove one ${item.name}`}
                                            className="w-4 h-4 flex items-center justify-center cursor-pointer"
                                          >
                                            <Minus size={11} />
                                          </button>
                                          <span>{qty}</span>
                                          <button
                                            type="button"
                                            onClick={(e) => handleQuickAdd(item, e.currentTarget.closest("div.relative") as HTMLElement)}
                                            aria-label={`Add one ${item.name}`}
                                            className="w-4 h-4 flex items-center justify-center cursor-pointer"
                                          >
                                            <Plus size={11} />
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => handleQuickAdd(item, e.currentTarget.closest("div.relative") as HTMLElement)}
                                          className="px-4 py-1 rounded-xl bg-[#FFFDF9] border border-[#7B4E35] text-[#7B4E35] text-xs font-extrabold tracking-wide shadow-sm hover:bg-[#FAF3E6] cursor-pointer whitespace-nowrap"
                                        >
                                          {qty > 0 ? `ADD (${qty})` : "ADD +"}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Sticky Mini Cart Bar inside Search Overlay */}
              {cart.count > 0 && (
                <div className="fixed bottom-3 left-3 right-3 sm:left-6 sm:right-6 max-w-2xl mx-auto pb-[env(safe-area-inset-bottom)]">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      setCartOpen(true);
                    }}
                    className="w-full py-3 px-4 rounded-2xl bg-[#7B4E35] text-white shadow-lg flex items-center justify-between text-xs sm:text-sm font-semibold hover:bg-[#633D28] transition-colors cursor-pointer"
                  >
                    <span>
                      {cart.count} {cart.count === 1 ? "item" : "items"} • {formatINR(cart.total)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      View Cart <ArrowRight size={14} />
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          <ClickSpark
            sparkColor={["#B58428", "#7B4E35", "#D9A86C"]}
            sparkSize={9}
            sparkRadius={16}
            sparkCount={6}
            duration={320}
            easing="ease-out"
            className="h-auto"
          >
          <div className="max-w-md md:max-w-2xl lg:max-w-4xl mx-auto px-[clamp(10px,3vw,16px)] sm:px-6 pt-2.5 sm:pt-3 space-y-3.5 sm:space-y-5">
            {/* ==================================================== */}
            {/* 2. HERO BANNER SECTION                               */}
            {/* ==================================================== */}
            <section
              className="relative overflow-hidden rounded-[22px] md:rounded-[28px] border border-[#DED4C7] bg-[#F7F3EB] shadow-[0_12px_32px_-12px_rgba(41,35,31,0.16)] min-h-[clamp(292px,82vw,356px)] sm:min-h-[370px] md:min-h-[415px] flex flex-col justify-between"
              style={{
                background:
                  "linear-gradient(128deg, #F8F4EB 0%, #EFE1CA 40%, #E1C198 76%, #C8955E 100%)",
              }}
            >
              {/* Animated React Bits Grainient Background (mounted strictly on desktop viewports) */}
              <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
                {isDesktopViewport && (
                  <Suspense fallback={null}>
                    <Grainient
                      colors={["#F8F4EB", "#EFE1CA", "#E1C198", "#C8955E", "#8A5A3C"]}
                      type="linear"
                      angle={128}
                      bands={1.4}
                      speed={0.38}
                      flow={0.75}
                      scale={1.05}
                      softness={0.95}
                      silk={0.45}
                      grainAmount={0.04}
                      grainSize={1.25}
                      grainAnimated={false}
                      contrast={0.95}
                      saturation={0.95}
                      interactive={false}
                      clickSwirl={false}
                      dpr={1}
                      paused={hasAnyOverlayOpen}
                      className="w-full h-full"
                    />
                  </Suspense>
                )}
                {/* Soft editorial gradient scrim on left for sharp typography contrast */}
                <div className="absolute inset-0 bg-gradient-to-r from-[#F8F5EF]/88 via-[#F8F5EF]/48 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#191410]/16 via-transparent to-transparent" />
              </div>

              {/* Foreground Hero Stage */}
              <div className="relative z-10 px-[clamp(14px,4.5vw,22px)] sm:px-8 pt-[clamp(14px,4.5vw,22px)] sm:pt-7 pb-3 sm:pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6">
                {/* Left Column: Sarcastic Editorial Copy */}
                <div className="flex-1 min-w-0 max-w-[465px] space-y-2.5 sm:space-y-3.5">
                  {/* Top Row: Eyebrow + Compact Mobile Logo Seal */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="space-y-2 sm:space-y-2.5 flex-1 min-w-0">
                      <div className="menu-hero-stagger inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFFDF9]/85 border border-[#E5DDD1] shadow-2xs max-w-full">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#7B4E35] shrink-0" />
                        <ShinyText
                          text="GOOD VIBES ARE OUT OF STOCK"
                          color="#6E452C"
                          shineColor="#D99B52"
                          speed={2.8}
                          delay={2.2}
                          disabled={hasAnyOverlayOpen}
                          className="font-mono text-[clamp(8.5px,2.3vw,10px)] sm:text-[10.5px] uppercase tracking-[0.12em] sm:tracking-[0.18em] font-bold whitespace-nowrap"
                        />
                      </div>

                      {/* Main Heading */}
                      <h2 className="menu-hero-stagger font-serif text-[clamp(25px,7.5vw,34px)] sm:text-[42px] md:text-[48px] font-bold text-[#191410] leading-[0.98] tracking-[-0.025em]">
                        Drink Coffee. <br />
                        <span className="italic font-normal text-[#7B4E35]">Tolerate Humans.</span>
                      </h2>
                    </div>

                    {/* Mobile Animated Café Seal */}
                    <div className="menu-hero-stagger sm:hidden relative w-[clamp(52px,15vw,66px)] h-[clamp(52px,15vw,66px)] shrink-0">
                      <div
                        className="pointer-events-none absolute -inset-1.5 rounded-full border border-dashed border-[#8E6314]/40"
                        aria-hidden="true"
                      />
                      <GlareHover
                        width="100%"
                        height="100%"
                        background="#FAF4E6"
                        borderRadius="9999px"
                        borderColor="rgba(200, 149, 61, 0.6)"
                        glareColor="#FFF6DF"
                        glareOpacity={0.55}
                        glareSize={42}
                        variant="sheen"
                        mode="loop"
                        interval={3.8}
                        rimGlint
                        className="shadow-[0_10px_22px_-8px_rgba(41,35,31,0.35)]"
                      >
                        <img
                          src={cafeLogoUrl}
                          alt={`${restaurantName} seal`}
                          className="w-full h-full rounded-full object-cover scale-[1.03]"
                        />
                      </GlareHover>
                    </div>
                  </div>

                  {/* Sarcastic Subtitle */}
                  <p className="menu-hero-stagger text-[clamp(11.5px,3.2vw,13px)] sm:text-[13.5px] text-[#3A2F26] font-medium leading-[1.45] sm:leading-relaxed font-sans max-w-[330px] sm:max-w-[360px]">
                    Strong espresso for questionable mornings, shameless amounts of butter, and zero pressure to be a morning person.
                  </p>

                  {/* Primary Action */}
                  <div className="menu-hero-stagger pt-0.5">
                    <button
                      onClick={() => scrollToTarget("#category-scroller", 72)}
                      className="px-[clamp(16px,4.8vw,22px)] py-[clamp(9px,2.5vw,12px)] sm:px-6 sm:py-3 rounded-full bg-[#29231F] text-[#FFFDF9] font-semibold text-[clamp(11.5px,3.2vw,13px)] sm:text-sm inline-flex items-center gap-2 hover:bg-[#492C1B] shadow-[0_6px_16px_-6px_rgba(25,20,16,0.45)] transition-colors btn-smooth-press cursor-pointer"
                    >
                      <span>Show Me The Carbs</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>

                  {/* Editorial Fine-Print */}
                  <div className="menu-hero-stagger pt-0.5 flex items-center gap-2 text-[#5D4B3E]">
                    <span className="w-4 sm:w-5 h-[1.5px] bg-[#A86E4D] shrink-0" />
                    <p className="font-mono text-[clamp(9.5px,2.6vw,10.8px)] sm:text-[11px] tracking-[0.02em] font-medium whitespace-nowrap">
                      Calories don&apos;t count before noon. (Or after.)
                    </p>
                  </div>
                </div>

                {/* Desktop / Tablet Animated GlareHover Café Seal */}
                <div className="menu-hero-stagger hidden sm:flex flex-col items-center gap-2.5 shrink-0 pr-2 md:pr-4">
                  <div className="relative w-32 h-32 md:w-40 md:h-40">
                    <div
                      className="pointer-events-none absolute -inset-2.5 rounded-full border border-dashed border-[#8E6314]/45 md:motion-safe:animate-[spin_32s_linear_infinite]"
                      aria-hidden="true"
                    />
                    <div
                      className="pointer-events-none absolute -inset-1 rounded-full border border-[#C8953D]/35"
                      aria-hidden="true"
                    />
                    <GlareHover
                      width="100%"
                      height="100%"
                      background="#FAF4E6"
                      borderRadius="9999px"
                      borderColor="rgba(200, 149, 61, 0.72)"
                      glareColor="#FFF6DF"
                      glareOpacity={0.58}
                      glareSize={40}
                      variant="sheen"
                      mode="loop"
                      interval={3.8}
                      rimGlint
                      className="shadow-[0_18px_38px_-12px_rgba(41,35,31,0.42)]"
                    >
                      <img
                        src={cafeLogoUrl}
                        alt={`${restaurantName} seal`}
                        className="w-full h-full rounded-full object-cover scale-[1.03]"
                      />
                    </GlareHover>
                  </div>
                  <span className="font-mono text-[9.5px] uppercase tracking-[0.2em] font-bold text-[#29231F]/80 bg-[#FFFDF9]/80 border border-[#E5DDD1] px-2.5 py-0.5 rounded-full shadow-2xs">
                    EST. WHENEVER • 100% BEANS
                  </span>
                </div>
              </div>

              {/* Sarcastic TextLoop Wave Ticker */}
              <div className="relative z-10 w-full h-[clamp(42px,11.5vw,56px)] sm:h-[62px] md:h-[78px] overflow-hidden -mt-1 sm:-mt-2">
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[138%] sm:w-full">
                  <TextLoop
                    text="CAFFEINE BEFORE PERSONALITY ✦ YOUR DIET STARTS TOMORROW ✦ PRETENDING TO ANSWER EMAILS"
                    shape="wave"
                    speed={78}
                    direction="forward"
                    separator="✦"
                    curviness={15}
                    tilt={0}
                    fontSize={32}
                    fontWeight={700}
                    letterSpacing={2.5}
                    uppercase
                    ribbon
                    ribbonColor="#29231F"
                    ribbonWidth={72}
                    color="#F4E2BE"
                    edgeFade={0}
                    draggable
                    pauseOnHover
                    paused={hasAnyOverlayOpen}
                    className="font-sans"
                  />
                </div>
              </div>
            </section>

            {/* ==================================================== */}
            {/* 2b. SEASONAL & CRAVINGS SHOWCASE CARDS               */}
            {/* ==================================================== */}
            <SeasonalPendulumCard
              charmImage={DEFAULT_SEASONAL_DISH}
              ctaLabel={settings?.discoverButtonLabel?.trim() || "Fine, Show Me"}
              paused={hasAnyOverlayOpen}
              onAction={() => {
                const targetCategory =
                  (settings?.discoverCategoryId
                    ? sortedCategories.find((c) => c.id === Number(settings.discoverCategoryId))
                    : undefined) ??
                  sortedCategories.find((c) => c.name.toLowerCase().includes("snack")) ??
                  sortedCategories[0];
                if (targetCategory) {
                  setSelectedCategory(targetCategory.id);
                  scrollToTarget("#category-scroller", 72);
                }
              }}
            />

            {(() => {
              const activeLiquidFood =
                LIQUID_SARCASTIC_FOODS[liquidFoodIndex] ?? LIQUID_SARCASTIC_FOODS[0];
              return (
                <section
                  aria-label="Mood & Cravings Showcase"
                  className="rounded-[24px] sm:rounded-[28px] border border-[#E5DDD1] overflow-hidden shadow-2xs bg-[#FFFDF9]"
                >
                  <div className="w-full aspect-[4/3] sm:aspect-[16/10] md:aspect-[19/10] min-h-[248px] max-h-[400px]">
                    {!showOpeningLoader && (
                      <LiquidDrag
                        items={LIQUID_SARCASTIC_FOODS}
                        initialIndex={0}
                        duration={0.85}
                        dragSensitivity={1}
                        distortion={1}
                        dispersion={1}
                        shine={1}
                        titleSize={0.92}
                        imageSize={0.88}
                        rotateImages={false}
                        fontFamily="'Plus Jakarta Sans', 'Playfair Display', sans-serif"
                        fontWeight={800}
                        maxDpr={1.5}
                        autoPlayMs={4200}
                        paused={hasAnyOverlayOpen}
                        draggable
                        keyboard
                        showArrows
                        loop
                        onIndexChange={setLiquidFoodIndex}
                        ariaLabel="Sarcastic cafe cravings carousel"
                      />
                    )}
                  </div>

                  <div className="px-4 sm:px-6 py-3 border-t border-[#E5DDD1] flex items-center justify-between gap-3 bg-[#FFFDF9]">
                    <p className="text-[12px] sm:text-[13px] font-medium text-[#29231F] leading-snug">
                      {activeLiquidFood.tagline}
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#766B61] hidden xs:inline sm:inline">
                        Swipe
                      </span>
                      <div className="flex items-center gap-1.5">
                        {LIQUID_SARCASTIC_FOODS.map((food, idx) => (
                          <span
                            key={food.title}
                            className={`h-1.5 rounded-full transition-all duration-300 ${
                              idx === liquidFoodIndex
                                ? "w-5 bg-[#7B4E35]"
                                : "w-1.5 bg-[#29231F]/20"
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </section>
              );
            })()}

            {/* ==================================================== */}
            {/* 3. CATEGORY NAVIGATION DOCK & DIETARY CONTROLS       */}
            {/* ==================================================== */}
            {categoriesWithItems.length > 0 && (
              <section
                id="category-scroller"
                className="rounded-[26px] sm:rounded-[28px] bg-[#FFFDF9]/95 border border-[#E4DACB] p-2.5 sm:p-3 shadow-[0_8px_24px_-12px_rgba(41,35,31,0.12)] space-y-2.5"
              >
                <div
                  ref={categoryBarRef}
                  className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar"
                >
                  {displayCategories.map((cat, idx) => {
                    const isSelected = selectedCategory === cat.id;
                    const catCount =
                      cat.id === null
                        ? rawItems.filter((item) => item.available).length
                        : rawItems.filter((item) => item.available && item.categoryId === cat.id).length;
                    return (
                      <button
                        key={cat.name + idx}
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`menu-cat-pill group inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-[16px] flex-shrink-0 btn-smooth-press transition-all duration-200 ${
                          isSelected
                            ? "bg-[#231C18] text-[#FFFDF9] shadow-[0_8px_18px_-8px_rgba(35,28,24,0.65)] ring-1 ring-[#D4A84D]/35"
                            : "bg-[#F7F0E4] text-[#29231F] border border-[#E6D9C5] hover:border-[#C9B393] hover:bg-[#F1E6D4]"
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? "bg-[#7B4E35] text-[#FFFDF9]"
                              : "bg-[#FFFDF9] text-[#7B4E35] border border-[#E6D9C5]"
                          }`}
                        >
                          {getCategoryIcon(cat.name, 14)}
                        </span>
                        <span className="text-[12px] sm:text-[12.5px] font-semibold tracking-tight whitespace-nowrap">
                          {cat.name}
                        </span>
                        {catCount > 0 && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[8px] leading-none tabular-nums ${
                              isSelected
                                ? "bg-white/15 text-[#F4D9A6]"
                                : "bg-[#EAE0CE] text-[#6B5E52]"
                            }`}
                          >
                            {catCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Segmented Dietary Controls & Sort */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#EFE7DA]">
                  {showDietaryFilter ? (
                    <div
                      role="group"
                      aria-label="Dietary preference"
                      className="inline-flex items-center p-1 rounded-full bg-[#EFE7DA] border border-[#E2D5C1]"
                    >
                      {[
                        { id: "all", label: "All" },
                        { id: "veg", label: "Veg", icon: Leaf },
                        { id: "nonveg", label: "Non-Veg", icon: Flame },
                      ].map((f) => {
                        const isSelected = vegFilter === f.id;
                        const Icon = f.icon;
                        return (
                          <button
                            key={f.id}
                            onClick={() => setVegFilter(f.id as "all" | "veg" | "nonveg")}
                            className={`px-[clamp(10px,2.8vw,14px)] py-1 rounded-full text-[clamp(11px,2.8vw,12px)] font-semibold flex items-center gap-1 whitespace-nowrap transition-all btn-smooth-press-sm ${
                              isSelected
                                ? "bg-[#231C18] text-[#FFFDF9] shadow-xs"
                                : "text-[#6B5E52] hover:text-[#29231F]"
                            }`}
                          >
                            {Icon && (
                              <Icon
                                size={11}
                                className={
                                  f.id === "veg"
                                    ? isSelected
                                      ? "text-emerald-400"
                                      : "text-emerald-600"
                                    : isSelected
                                      ? "text-rose-400"
                                      : "text-rose-500"
                                }
                              />
                            )}
                            <span>{f.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div />
                  )}
                  <label className="flex items-center gap-1.5 text-[clamp(11px,2.8vw,12px)] font-medium text-[#766B61]">
                    <span className="hidden sm:inline">Sort</span>
                    <select
                      value={menuSort}
                      onChange={(event) => setMenuSort(event.target.value as MenuSort)}
                      className="rounded-full border border-[#E2D5C1] bg-[#FAF4EA] px-3 py-1.5 text-[clamp(11px,2.8vw,12px)] font-semibold text-[#29231F] focus:outline-none focus:border-[#7B4E35]"
                      aria-label="Sort menu items"
                    >
                      <option value="recommended">Recommended</option>
                      <option value="most-loved">Everyone’s favorite</option>
                      <option value="top-rated">Top rated</option>
                      <option value="price-low">Price: low to high</option>
                      <option value="price-high">Price: high to low</option>
                    </select>
                  </label>
                </div>
              </section>
            )}

            {/* ==================================================== */}
            {/* 4. CHEF'S PICKS & FULL MENU CATEGORY SECTIONS        */}
            {/* ==================================================== */}

            {/* API ERROR STATE */}
            {(isMenuError || isCategoriesError) && (
              <div className="py-12 px-6 text-center bg-[#FFFDF9] rounded-2xl border border-rose-200 shadow-sm max-w-md mx-auto my-6 space-y-3">
                <div className="w-12 h-12 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-500">
                  <AlertCircle size={22} />
                </div>
                <h3 className="font-serif text-lg font-bold text-[#29231F]">Unable to Load Menu</h3>
                <p className="text-xs text-[#766B61] leading-relaxed">
                  We couldn't connect to the café server. Please verify your connection and tap retry.
                </p>
                <button
                  onClick={() => {
                    refetchMenuItems();
                    refetchCategories();
                  }}
                  className="px-5 py-2.5 rounded-full bg-[#7B4E35] text-white text-xs font-semibold hover:bg-[#633E2B] transition-colors shadow-sm inline-flex items-center gap-1.5 btn-smooth-press"
                >
                  <RefreshCw size={14} />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {/* LOADING STATE */}
            {(isMenuLoading || isCategoriesLoading) && !(isMenuError || isCategoriesError) && (
              <div className="py-16 text-center text-[#766B61] space-y-3">
                <div className="w-10 h-10 rounded-full border-2 border-[#7B4E35] border-t-transparent animate-spin mx-auto" />
                <p className="text-xs font-medium uppercase tracking-wider text-[#766B61]">Loading Menu...</p>
              </div>
            )}

            {/* EMPTY MENU STATE */}
            {!isMenuLoading && !isCategoriesLoading && !isMenuError && !isCategoriesError && rawItems.length === 0 && (
              <div className="py-16 px-6 text-center bg-[#FFFDF9] rounded-2xl border border-[#E5DDD1] shadow-2xs max-w-md mx-auto my-6 space-y-3">
                <div className="w-12 h-12 rounded-full bg-[#FAF4E8] border border-[#E8E2D8] flex items-center justify-center mx-auto text-[#B58428]">
                  <Coffee size={24} />
                </div>
                <h3 className="font-serif text-lg font-bold text-[#29231F]">No Menu Items Available Yet</h3>
                <p className="text-xs text-[#766B61] leading-relaxed">
                  Our kitchen has not published any menu items yet. Please check back shortly or speak with our staff!
                </p>
              </div>
            )}

            {!isMenuLoading && !isCategoriesLoading && !isMenuError && !isCategoriesError && rawItems.length > 0 && (
              <>
                {/* SINGLE CATEGORY VIEW (When a specific category pill is clicked) */}
                {selectedCategory !== null && (
                  <FadeContent
                    key={`cat-${selectedCategory}-${vegFilter}-${menuSort}`}
                    trigger="mount"
                    effect="fade"
                    blur={false}
                    duration={0.26}
                    initialOpacity={0.72}
                  >
                    <section className="space-y-3 pt-1">
                      <div className="flex items-center justify-between border-b border-[#E5DDD1] pb-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#FAF2E3] to-[#EFE0C7] border border-[#E3CFAF] flex items-center justify-center text-[#7B4E35] shadow-2xs">
                            {getCategoryIcon(
                              sortedCategories.find((c) => c.id === selectedCategory)?.name ?? "",
                              17,
                            )}
                          </div>
                          <div>
                            <h2 className="font-serif text-[22px] sm:text-[26px] font-bold text-[#1D1612] leading-tight">
                              {sortedCategories.find((c) => c.id === selectedCategory)?.name ??
                                displayCategories.find((c) => c.id === selectedCategory)?.name ??
                                "Menu Items"}
                            </h2>
                            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#766B61]">
                              {filtered.length} {filtered.length === 1 ? "selection" : "selections"}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedCategory(null)}
                          className="rounded-full bg-[#FAF4EA] border border-[#E2D5C1] px-3 py-1 text-xs font-semibold text-[#7B4E35] hover:bg-[#EFE7DA] transition-colors cursor-pointer"
                        >
                          All Categories
                        </button>
                      </div>
                      {filtered.length === 0 ? (
                        <div className="py-10 text-center text-[#766B61] bg-[#FFFDF9] rounded-2xl border border-[#E5DDD1] p-6">
                          <p className="text-sm font-medium">No items available under this category with current filters</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                          {sortedFiltered.map((item) => (
                            <FoodCard
                              key={item.id}
                              item={item}
                              cartQty={cartQtyMap.get(item.id) ?? 0}
                              onAdd={(sourceEl) => handleQuickAdd(item, sourceEl)}
                              onRemove={() => cart.remove(item.id)}
                              onClick={() => setSelectedItem(item)}
                              isFavorite={favoritesSet.has(item.id)}
                              onToggleFavorite={(e) => toggleFavorite(item.id, e)}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  </FadeContent>
                )}

                {/* ALL MENU VIEW (Default view showing Chef's Picks Showcase + Seasonal Banner + ALL Categories) */}
                {selectedCategory === null && (
                  <>
                    {/* 1. Chef's Picks Editorial Photo-Forward Showcase */}
                    {chefPicks.length > 0 && (
                      <section className="space-y-3.5 pt-1">
                        <div className="flex items-end justify-between border-b border-[#E5DDD1]/90 pb-2.5">
                          <div className="space-y-0.5">
                            <ShinyText
                              text="House Favorites"
                              color="#8E6314"
                              shineColor="#E8BC68"
                              speed={2.6}
                              delay={2.5}
                              disabled={hasAnyOverlayOpen}
                              className="font-mono text-[10px] uppercase tracking-[0.18em] font-bold"
                            />
                            <h2 className="font-serif text-[23px] sm:text-[27px] font-bold text-[#1D1612] leading-tight">
                              Chef&apos;s Picks
                            </h2>
                          </div>
                          {chefPicks.length > 3 && (
                            <button
                              onClick={() => setShowAllChefPicks((showAll) => !showAll)}
                              className="inline-flex items-center gap-1 rounded-full bg-[#FAF3E6] border border-[#ECD7A9]/80 px-3 py-1 text-xs font-semibold text-[#7B4E35] hover:bg-[#EFE7DA] transition-colors cursor-pointer"
                            >
                              <span>{showAllChefPicks ? "Show Rail" : `View All (${chefPicks.length})`}</span>
                              <ArrowRight size={13} />
                            </button>
                          )}
                        </div>

                        <div
                          className={
                            showAllChefPicks
                              ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4"
                              : "flex gap-3 overflow-x-auto snap-x snap-mandatory -mx-[clamp(10px,3vw,16px)] px-[clamp(10px,3vw,16px)] pb-1.5 no-scrollbar md:mx-0 md:px-0 md:grid md:grid-cols-3 md:gap-4 md:overflow-visible"
                          }
                        >
                          {(showAllChefPicks ? chefPicks : chefPicks.slice(0, 6)).map((item) => (
                            <div
                              key={item.id}
                              className={
                                showAllChefPicks
                                  ? "min-w-0"
                                  : "w-[74vw] max-w-[276px] sm:w-[260px] md:w-auto shrink-0 snap-start"
                              }
                            >
                              <ChefPickCard
                                item={item}
                                cartQty={cartQtyMap.get(item.id) ?? 0}
                                onAdd={(sourceEl) => handleQuickAdd(item, sourceEl)}
                                onRemove={() => cart.remove(item.id)}
                                onClick={() => setSelectedItem(item)}
                                isFavorite={favoritesSet.has(item.id)}
                                onToggleFavorite={(e) => toggleFavorite(item.id, e)}
                              />
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {/* 3. Render Each Category Section With All Its Items */}
                    {sortedCategories.length > 0 ? (
                      sortedCategories.map((cat) => {
                        const catItems = categoryItemsMap.get(cat.id) || [];
                        if (catItems.length === 0) return null;
                        return (
                          <section key={cat.id} className="space-y-3.5 pt-2 content-auto">
                            <div className="flex items-center justify-between border-b border-[#E5DDD1]/90 pb-2.5">
                              <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#FAF2E3] to-[#EFE0C7] border border-[#E3CFAF] flex items-center justify-center text-[#7B4E35] shadow-2xs">
                                  {getCategoryIcon(cat.name, 17)}
                                </div>
                                <div>
                                  <h2 className="font-serif text-[21px] sm:text-[25px] font-bold text-[#1D1612] leading-tight">
                                    {cat.name}
                                  </h2>
                                  <p className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#766B61]">
                                    {catItems.length} {catItems.length === 1 ? "dish" : "curated dishes"}
                                  </p>
                                </div>
                              </div>
                              <button
                                onClick={() => setSelectedCategory(cat.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-[#FAF4EA] border border-[#E2D5C1] px-3 py-1 text-xs font-semibold text-[#7B4E35] hover:bg-[#EFE7DA] transition-colors cursor-pointer"
                              >
                                <span>Explore</span>
                                <ArrowRight size={12} />
                              </button>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                              {catItems.map((item) => (
                                <FoodCard
                                  key={item.id}
                                  item={item}
                                  cartQty={cartQtyMap.get(item.id) ?? 0}
                                  onAdd={(sourceEl) => handleQuickAdd(item, sourceEl)}
                                  onRemove={() => cart.remove(item.id)}
                                  onClick={() => setSelectedItem(item)}
                                  isFavorite={favoritesSet.has(item.id)}
                                  onToggleFavorite={(e) => toggleFavorite(item.id, e)}
                                />
                              ))}
                            </div>
                          </section>
                        );
                      })
                    ) : (
                      /* If no categories grouped yet, show full list of all items */
                      <section className="space-y-3 pt-2 content-auto">
                        <div className="flex items-center justify-between border-b border-[#E5DDD1] pb-2">
                          <h2 className="font-serif text-[20px] sm:text-[24px] font-bold text-[#29231F]">
                            All Menu Items ({filtered.length})
                          </h2>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                          {sortedFiltered.map((item) => (
                            <FoodCard
                              key={item.id}
                              item={item}
                              cartQty={cartQtyMap.get(item.id) ?? 0}
                              onAdd={(sourceEl) => handleQuickAdd(item, sourceEl)}
                              onRemove={() => cart.remove(item.id)}
                              onClick={() => setSelectedItem(item)}
                              isFavorite={favoritesSet.has(item.id)}
                              onToggleFavorite={(e) => toggleFavorite(item.id, e)}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          </ClickSpark>

          {/* ==================================================== */}
          {/* 6. FIXED BOTTOM GOOEY NAVIGATION BAR                 */}
          {/* ==================================================== */}
          <div className="pointer-events-none fixed bottom-0 left-0 right-0 z-40 flex justify-center px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="pointer-events-auto max-w-full">
              <GooeyNav
                items={[
                  { label: "Home", icon: <HomeIcon /> },
                  { label: "Menu", icon: <Utensils /> },
                  { label: "Offers", icon: <Percent /> },
                  { label: "Promotion", icon: <Sparkles /> },
                ]}
                activeIndex={["home", "menu", "offers", "promotion"].indexOf(activeNav)}
                onChange={(index) => {
                  const ids = ["home", "menu", "offers", "promotion"] as const;
                  const next = ids[index] ?? "home";
                  setActiveNav(next);
                  if (next === "home") {
                    setShowOffers(false);
                    setShowPromotion(false);
                    scrollToTarget(0, 0);
                  } else if (next === "menu") {
                    setShowOffers(false);
                    setShowPromotion(false);
                    scrollToTarget("#category-scroller", 72);
                  } else if (next === "offers") {
                    setShowPromotion(false);
                    setShowOffers(true);
                  } else {
                    setShowOffers(false);
                    setShowPromotion(true);
                    setPromotionPrewarmed(true);
                  }
                }}
                theme="light"
                color="#7B4E35"
                activeTextColor="#FFFDF9"
                colors={["#7B4E35", "#A86E4D", "#D4A84D"]}
                size="md"
                frame
                particleCount={15}
                spread={52}
                animationTime={600}
                timeVariance={280}
                gooeyness={0.5}
                wobble={0.5}
                hoverEffect
                className="gooey-nav--customer"
                style={
                  {
                    "--gn-frame": "rgba(255, 253, 249, 0.92)",
                    "--gn-frame-edge": "rgba(123, 78, 53, 0.14)",
                    "--gn-frame-highlight": "rgba(255, 255, 255, 0.95)",
                    "--gn-frame-shadow":
                      "0 18px 38px -18px rgba(41, 35, 31, 0.34), 0 6px 14px -8px rgba(41, 35, 31, 0.16)",
                    "--gn-ink": "#29231F",
                    "--gn-muted": "#766B61",
                  } as React.CSSProperties
                }
              />
            </div>
          </div>

          {/* Floating Active Order Quick Bar */}
          {cart.count > 0 && !cartOpen && !showPromotion && (
            <div
              ref={floatingCartBarRef}
              data-cafe-cart-dock="true"
              className="fixed bottom-[max(5.35rem,calc(4.95rem+env(safe-area-inset-bottom)))] left-3 right-3 sm:left-4 sm:right-4 z-[45] max-w-md mx-auto"
            >
              <div data-cafe-cart-bar="true" className="w-full">
                <button
                  type="button"
                  onClick={() => setCartOpen(true)}
                  className="w-full flex items-center justify-between p-2.5 pr-3.5 rounded-[24px] bg-[#1E1713]/95 backdrop-blur-md text-white border border-[#D4A84D]/25 shadow-[0_16px_36px_-10px_rgba(25,20,16,0.55)] cursor-pointer hover:bg-[#19120E] btn-smooth-press text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      data-cafe-cart-drop-target="true"
                      className="min-w-7 h-7 px-1.5 rounded-[14px] bg-[#7B4E35] border border-[#D4A84D]/40 flex items-center justify-center text-white text-xs font-bold flex-shrink-0"
                    >
                      <Counter
                        value={cart.count}
                        fontSize={12}
                        fontWeight={700}
                        textColor="#FFFFFF"
                        motionBlur={false}
                        intro={false}
                        duration={0.35}
                        bounce={0.2}
                        fade={0.18}
                      />
                    </div>
                    <div>
                      <p className="text-xs font-bold leading-tight">View Current Order</p>
                      <p className="text-[10px] text-stone-300">Tap to review &amp; checkout</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-serif font-bold text-sm text-[#FFFDF9]">
                      <Counter
                        value={Math.round(cart.total * 100) / 100}
                        locale="en-IN"
                        prefix="₹"
                        decimals={Number.isInteger(Math.round(cart.total * 100) / 100) ? 0 : 2}
                        fontSize={14}
                        fontWeight={700}
                        textColor="#FFFDF9"
                        motionBlur={false}
                        intro={false}
                        duration={0.42}
                        bounce={0.14}
                        fade={0.18}
                      />
                    </span>
                    <ArrowRight size={14} className="text-[#D4A84D]" />
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Cart Drawer */}
          {cartOpen && (
            <div
              className="fixed inset-0 z-[120] flex justify-end bg-black/50 overscroll-contain"
              onClick={() => setCartOpen(false)}
            >
              <div
                ref={cartDrawerRef}
                className="w-full max-w-md bg-[#FFFDF9] h-[100dvh] max-h-[100dvh] flex flex-col shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-[#E5DDD1] bg-[#FFFDF9] flex-shrink-0">
                  <div>
                    <h2 className="font-serif text-2xl font-bold text-[#29231F]">Your Order</h2>
                    {isPickupMode ? (
                      <p className="text-xs text-[#1E4B2C] font-medium flex items-center gap-1.5 mt-0.5">
                        <ShoppingBag size={12} />
                        <span>Order & Pickup • Collect at café counter</span>
                      </p>
                    ) : hasTable && tableNumber ? (
                      <p className="text-xs text-[#766B61] flex items-center gap-1.5 mt-0.5">
                        <span>Table {tableNumber}</span>
                        {sessionData && (
                          <span>• {sessionMembersCount} {sessionMembersCount === 1 ? "Guest" : "Guests"}</span>
                        )}
                        {sessionData?.joinCode && (
                          <span className="font-semibold text-[#1E4B2C] bg-[#EFF5EE] px-2 py-0.5 rounded-full">
                            Code: {sessionData.joinCode}
                          </span>
                        )}
                      </p>
                    ) : (
                      <p className="text-xs text-[#766B61] flex items-center gap-1.5 mt-0.5">
                        <span>Digital Menu • Scan QR to order at table</span>
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCartOpen(false)}
                    className="w-9 h-9 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] transition-colors btn-smooth-press"
                    aria-label="Close Cart"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Scrollable Item List & Notes */}
                <div className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4">
                  {cart.items.length === 0 ? (
                    <div className="text-center py-20 text-[#766B61]">
                      <ShoppingBag size={36} className="mx-auto mb-2 opacity-30" />
                      <p className="text-sm font-medium">Your order is empty</p>
                      <p className="text-xs text-[#766B61]/80 mt-1">Add items from the menu to get started</p>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2.5">
                        {cart.items.map((i) => (
                          <div key={`${i.id}-${i.sizeLabel || "base"}`} className="flex justify-between items-center p-2.5 rounded-[22px] bg-[#F8F5EF] border border-[#E5DDD1]">
                            <div className="flex-1 pr-3 pl-1">
                              <p className="font-serif font-bold text-sm text-[#29231F] leading-snug">
                                {i.name}
                                {i.sizeLabel && (
                                  <span className="ml-1.5 text-[11px] font-sans font-semibold px-2 py-0.5 rounded-full bg-[#EADFD3] text-[#5C3D28]">
                                    {i.sizeLabel}
                                  </span>
                                )}
                              </p>
                              <p className="text-xs font-semibold text-[#7B4E35] mt-0.5">{formatINR(i.price)}</p>
                            </div>
                            <div className="flex items-center gap-2 bg-white rounded-[12px] px-2 py-1 border border-[#E5DDD1] shadow-2xs">
                              <button
                                type="button"
                                onClick={() => cart.remove(i.id, i.sizeLabel)}
                                className="text-[#7B4E35] w-5 h-5 flex items-center justify-center cursor-pointer"
                                aria-label="Decrease quantity"
                              >
                                <Minus size={12} />
                              </button>
                              <span className="text-xs font-bold w-4 text-center">{i.quantity}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  cart.add(
                                    { id: i.id, name: i.name, price: i.price, imageUrl: i.imageUrl } as any,
                                    i.sizeLabel ? { label: i.sizeLabel, price: i.price } : undefined,
                                  )
                                }
                                className="text-[#7B4E35] w-5 h-5 flex items-center justify-center cursor-pointer"
                                aria-label="Increase quantity"
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Required Pickup Details (Name, Phone, Pickup Timing) */}
                      {isPickupMode && (
                        <div
                          ref={pickupSectionRef}
                          className="p-3.5 rounded-2xl bg-[#FAF3E6]/75 border border-[#ECD7A9] space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-[#7B4E35] uppercase tracking-wider flex items-center gap-1.5">
                              <Clock size={12} />
                              Pickup Details
                            </span>
                            <span className="text-[10px] font-semibold text-[#8E6314] bg-[#FFFDF9] px-2 py-0.5 rounded-full border border-[#ECD7A9]">
                              Required
                            </span>
                          </div>

                          <div className="space-y-1">
                            <label htmlFor="pickup-name" className="text-[11px] font-semibold text-[#29231F] block">
                              Full Name <span className="text-rose-600">*</span>
                            </label>
                            <div className="relative">
                              <User size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#766B61]" />
                              <input
                                id="pickup-name"
                                type="text"
                                autoComplete="name"
                                value={pickupName}
                                onChange={(e) => {
                                  setPickupName(e.target.value);
                                  if (pickupError) setPickupError(null);
                                }}
                                placeholder="Enter your name"
                                className="w-full pl-8 pr-3 py-2.5 rounded-xl bg-white border border-[#E5DDD1] text-xs text-[#29231F] placeholder:text-[#766B61]/70 outline-none focus:border-[#7B4E35] transition-colors"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label htmlFor="pickup-phone" className="text-[11px] font-semibold text-[#29231F] block">
                              Phone Number <span className="text-rose-600">*</span>
                            </label>
                            <div className="relative">
                              <Phone size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#766B61]" />
                              <input
                                id="pickup-phone"
                                type="tel"
                                inputMode="tel"
                                autoComplete="tel"
                                value={pickupPhone}
                                onChange={(e) => {
                                  setPickupPhone(e.target.value);
                                  if (pickupError) setPickupError(null);
                                }}
                                placeholder="10-digit mobile number"
                                className="w-full pl-8 pr-3 py-2.5 rounded-xl bg-white border border-[#E5DDD1] text-xs text-[#29231F] placeholder:text-[#766B61]/70 outline-none focus:border-[#7B4E35] transition-colors"
                              />
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-[11px] font-semibold text-[#29231F] block">
                              Pickup Timing <span className="text-rose-600">*</span>
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              {["ASAP (~15 mins)", "In 30 mins", "In 45 mins", "In 1 hour"].map((slot) => {
                                const selected = pickupTime === slot && !pickupCustomClock;
                                return (
                                  <button
                                    key={slot}
                                    type="button"
                                    onClick={() => {
                                      setPickupTime(slot);
                                      setPickupCustomClock("");
                                      if (pickupError) setPickupError(null);
                                    }}
                                    className={`px-2.5 py-2 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer ${
                                      selected
                                        ? "bg-[#7B4E35] text-white border-[#7B4E35]"
                                        : "bg-white text-[#29231F] border-[#E5DDD1] hover:border-[#7B4E35]"
                                    }`}
                                  >
                                    {slot}
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-2 pt-0.5">
                              <span className="text-[10.5px] font-medium text-[#766B61] shrink-0">
                                Or custom time:
                              </span>
                              <input
                                aria-label="Custom pickup time"
                                type="time"
                                value={pickupCustomClock}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setPickupCustomClock(raw);
                                  if (raw) {
                                    const [hStr, mStr] = raw.split(":");
                                    const h = Number(hStr);
                                    const suffix = h >= 12 ? "PM" : "AM";
                                    const h12 = h % 12 || 12;
                                    setPickupTime(`Today, ${h12}:${mStr} ${suffix}`);
                                  } else {
                                    setPickupTime("");
                                  }
                                  if (pickupError) setPickupError(null);
                                }}
                                className="flex-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E5DDD1] text-xs text-[#29231F] outline-none focus:border-[#7B4E35]"
                              />
                            </div>
                          </div>

                          {pickupError && (
                            <p role="alert" className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                              {pickupError}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Kitchen Special Instructions / Notes */}
                      <div className="pt-2 space-y-1.5">
                        <label className="text-[11px] font-bold text-[#766B61] uppercase tracking-wider block">
                          Kitchen Notes / Special Requests
                        </label>
                        <input
                          type="text"
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder="e.g. Less spicy, extra hot coffee, oat milk..."
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#F8F5EF] border border-[#E5DDD1] text-xs text-[#29231F] outline-none focus:border-[#7B4E35] transition-colors"
                        />
                      </div>

                      {/* Offers & Discounts */}
                      <div className="pt-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-[#766B61] uppercase tracking-wider block">
                            Offers & Discounts
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setShowOffers(true);
                              setCartOpen(false);
                            }}
                            className="text-[11px] text-[#7B4E35] font-semibold hover:underline flex items-center gap-1"
                          >
                            <Percent size={12} />
                            View Available Offers
                          </button>
                        </div>

                        {appliedOffer ? (
                          <div className="flex items-center justify-between p-3 rounded-xl bg-[#FAF3E6] border border-[#ECD7A9]">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-7 h-7 rounded-lg bg-[#ECD7A9] text-[#8E6314] flex items-center justify-center shrink-0">
                                <Percent size={13} />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-xs text-[#8E6314] truncate">
                                    {appliedOffer.title}
                                  </span>
                                  {appliedOffer.code ? (
                                    <span className="text-[9px] font-bold uppercase tracking-wider bg-emerald-700 text-white px-1.5 py-0.5 rounded font-mono">
                                      {appliedOffer.code}
                                    </span>
                                  ) : (
                                    <span className="text-[9px] font-bold uppercase tracking-wider bg-emerald-700 text-white px-1.5 py-0.5 rounded">
                                      Applied
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#766B61] mt-0.5">
                                  Discount: -{formatINR(appliedOffer.discountAmount)}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-serif font-bold text-xs text-[#8E6314]">
                                -{formatINR(appliedOffer.discountAmount)}
                              </span>
                              <button
                                type="button"
                                onClick={handleRemoveOffer}
                                className="text-[11px] font-semibold text-rose-600 hover:underline"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ) : offersList.length > 0 ? (
                          <div className="space-y-1.5">
                            {offersList.map((offer) => {
                              const minUnmet = offer.minOrderAmount > 0 && cart.total < offer.minOrderAmount;
                              const valueLabel =
                                offer.offerType === "combo"
                                  ? `Combo ₹${offer.comboPrice}`
                                  : offer.discountType === "percentage"
                                    ? `${offer.discountValue}% OFF`
                                    : `₹${offer.discountValue} OFF`;
                              return (
                                <div
                                  key={offer.id}
                                  className="p-2.5 rounded-xl bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-semibold text-[#29231F] truncate">
                                        {offer.title}
                                      </span>
                                      <span className="text-[10px] font-bold text-[#7B4E35] bg-[#EFE7DA] px-1.5 py-0.5 rounded">
                                        {valueLabel}
                                      </span>
                                    </div>
                                    {offer.minOrderAmount > 0 && (
                                      <div className="text-[10px] text-[#766B61] mt-0.5">
                                        {minUnmet
                                          ? `Add ₹${Math.round(offer.minOrderAmount - cart.total)} more (Min ₹${offer.minOrderAmount})`
                                          : `Eligible • Min ₹${offer.minOrderAmount}`}
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={applyingOfferId === offer.id}
                                    onClick={() => handleApplyOfferById(offer)}
                                    className="px-3 py-1.5 rounded-lg bg-[#EFE7DA] hover:bg-[#7B4E35] hover:text-white text-[#7B4E35] text-[11px] font-bold transition-colors shrink-0 disabled:opacity-50"
                                  >
                                    {applyingOfferId === offer.id ? "..." : "Apply"}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="p-3 rounded-xl bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 rounded-lg bg-[#EFE7DA] text-[#766B61] flex items-center justify-center">
                                <Percent size={13} />
                              </div>
                              <span className="text-xs text-[#766B61]">
                                Apply an offer or enter a coupon code below
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowOffers(true)}
                              className="text-xs font-semibold text-[#7B4E35] hover:underline"
                            >
                              Browse
                            </button>
                          </div>
                        )}

                        <form onSubmit={handleApplyCoupon} className="mt-2.5 flex items-center gap-2">
                          <input
                            type="text"
                            value={couponInput}
                            onChange={(e) => {
                              setCouponInput(e.target.value.toUpperCase());
                              if (couponError) setCouponError(null);
                            }}
                            placeholder="Have a coupon code?"
                            className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#F8F5EF] border border-[#E5DDD1] text-xs font-mono uppercase text-[#29231F] placeholder:font-sans placeholder:normal-case placeholder:text-[#766B61]/70 focus:outline-none focus:border-[#7B4E35]"
                          />
                          <button
                            type="submit"
                            disabled={applyingCoupon || !couponInput.trim()}
                            className="h-9 px-3.5 rounded-xl bg-[#7B4E35] text-white text-xs font-semibold hover:bg-[#663F2A] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
                          >
                            {applyingCoupon ? "Checking..." : "Apply"}
                          </button>
                        </form>
                        {couponError && (
                          <p className="mt-1.5 text-[11px] font-medium text-rose-600 px-1">
                            {couponError}
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Sticky Drawer Footer with Place Order Button */}
                {cart.items.length > 0 && (
                  <div className="flex-shrink-0 bg-[#FFFDF9] border-t border-[#E5DDD1] px-5 sm:px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-[0_-4px_16px_rgba(0,0,0,0.04)]">
                    {!isPickupMode && (
                      <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-[#F8F5EF] border border-[#E5DDD1] cursor-pointer select-none hover:border-[#7B4E35]/50 transition-colors">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={packOrderRequested}
                            onChange={(e) => setPackOrderRequested(e.target.checked)}
                            className="w-4 h-4 rounded accent-[#7B4E35] cursor-pointer shrink-0"
                          />
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Package size={15} className="text-[#7B4E35] shrink-0" />
                            <span className="text-xs font-bold text-[#29231F]">Pack the order</span>
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-[#766B61] shrink-0">
                          {packOrderRequested ? "Select items next" : "Takeaway / Partial"}
                        </span>
                      </label>
                    )}

                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between items-center text-[#766B61]">
                        <span>Subtotal</span>
                        <span className="font-semibold text-[#29231F]">{formatINR(cart.total)}</span>
                      </div>
                      {appliedOffer && (
                        <div className="flex justify-between items-center text-emerald-700 font-semibold">
                          <span>Discount ({appliedOffer.title})</span>
                          <span>-{formatINR(appliedOffer.discountAmount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between items-center font-bold text-lg text-[#29231F] pt-1.5 border-t border-[#E5DDD1]">
                        <span>Total</span>
                        <span className="font-serif text-xl text-[#7B4E35]">
                          {formatINR(Math.max(0, Math.round((cart.total - (appliedOffer?.discountAmount || 0)) * 100) / 100))}
                        </span>
                      </div>
                    </div>

                    {!isPickupMode && !hasTable ? (
                      <button
                        type="button"
                        disabled={isPlacingOrder || cart.items.length === 0}
                        onClick={() => handlePlaceOrder()}
                        className="w-full min-h-[48px] py-3.5 rounded-full bg-[#7B4E35] text-white font-bold text-sm hover:bg-[#633D28] active:scale-[0.98] transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>
                          Scan Table QR to Order • {formatINR(Math.max(0, Math.round((cart.total - (appliedOffer?.discountAmount || 0)) * 100) / 100))}
                        </span>
                      </button>
                    ) : (
                      <SlideCommit
                        key={`slide-${isPickupMode ? "pickup" : tableNumber ?? "t"}-${packOrderRequested ? "pack" : "dine"}`}
                        fullWidth
                        height={54}
                        radius={27}
                        trackColor="#231C18"
                        handleColor="#FAF2E4"
                        successColor="#2E6F40"
                        dangerColor="#D64545"
                        speed={55}
                        returnBounce={0.35}
                        holdMs={1200}
                        disabled={isPlacingOrder || cart.items.length === 0}
                        label={`Slide to order • ${formatINR(Math.max(0, Math.round((cart.total - (appliedOffer?.discountAmount || 0)) * 100) / 100))}`}
                        doneLabel={packOrderRequested && !isPickupMode ? "Choose items" : "Ordered"}
                        errorLabel={slideOrderError}
                        onConfirm={() => handlePlaceOrder({ throwOnError: true })}
                        onError={(reason) => {
                          const msg = reason instanceof Error ? reason.message : "Order failed";
                          setSlideOrderError(msg.length > 28 ? "Order failed, try again" : msg);
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Confirm Items to Pack Modal */}
          {showPackConfirmModal && cart.items.length > 0 && (
            <div
              className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#191410]/60 overscroll-contain touch-none"
              onClick={() => {
                if (!isPlacingOrder) {
                  setShowPackConfirmModal(false);
                  setCartOpen(true);
                }
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="pack-confirm-title"
                className="cafe-modal-enter w-full sm:max-w-md max-h-[85dvh] flex flex-col bg-[#FFFDF9] rounded-t-[28px] sm:rounded-[28px] border border-[#E5DDD1] shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 py-4 border-b border-[#E5DDD1] flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Package size={17} className="text-[#7B4E35]" />
                      <h3 id="pack-confirm-title" className="font-serif text-lg font-bold text-[#29231F]">
                        Please confirm the items you want to pack
                      </h3>
                    </div>
                    <p className="text-xs text-[#766B61] mt-1">
                      Selected items will be packed. Unselected items will be served as dine-in.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isPlacingOrder}
                    onClick={() => {
                      setShowPackConfirmModal(false);
                      setCartOpen(true);
                    }}
                    className="w-8 h-8 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] shrink-0"
                    aria-label="Close pack confirmation"
                  >
                    <X size={16} />
                  </button>
                </div>

                {(() => {
                  const packedItemCount = cart.items.filter((it) => Boolean(packSelectedKeys[getCartItemPackKey(it)])).length;
                  const dineInItemCount = cart.items.length - packedItemCount;
                  return (
                    <div className="px-5 py-2 bg-[#F8F5EF] border-b border-[#E5DDD1] flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#766B61]">
                        {packedItemCount} Pack • {dineInItemCount} Dine-in
                      </span>
                      {cart.items.length > 1 && (
                        <div className="flex items-center gap-3 font-semibold text-[#7B4E35]">
                          <button
                            type="button"
                            onClick={() => {
                              const next: Record<string, boolean> = {};
                              for (const it of cart.items) next[getCartItemPackKey(it)] = true;
                              setPackSelectedKeys(next);
                            }}
                            className="hover:underline cursor-pointer"
                          >
                            Pack all
                          </button>
                          <button
                            type="button"
                            onClick={() => setPackSelectedKeys({})}
                            className="text-[#766B61] hover:underline cursor-pointer"
                          >
                            All dine-in
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-3 space-y-2">
                  {cart.items.map((item) => {
                    const key = getCartItemPackKey(item);
                    const isPacked = Boolean(packSelectedKeys[key]);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() =>
                          setPackSelectedKeys((prev) => ({
                            ...prev,
                            [key]: !prev[key],
                          }))
                        }
                        className={`w-full flex items-center gap-3 p-2 rounded-[16px] border text-left transition-colors cursor-pointer ${
                          isPacked
                            ? "bg-[#FDF6EE] border-[#7B4E35]/50"
                            : "bg-[#F8F5EF] border-[#E5DDD1]"
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 transition-colors ${
                            isPacked
                              ? "bg-[#7B4E35] border-[#7B4E35] text-white"
                              : "bg-white border-[#C8BEB0] text-transparent"
                          }`}
                        >
                          <Check size={13} strokeWidth={3} />
                        </span>
                        <img
                          src={getImageSrc(item.imageUrl, item.name)}
                          alt={item.name}
                          className="w-10 h-10 rounded-[8px] object-cover bg-[#EFE7DA] shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-serif font-bold text-xs sm:text-sm text-[#29231F] truncate">
                            {item.name}
                            {item.sizeLabel ? ` (${item.sizeLabel})` : ""}
                          </p>
                          <p className="text-[11px] font-semibold text-[#766B61]">
                            Qty: {item.quantity}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                            isPacked
                              ? "bg-[#7B4E35]/15 text-[#7B4E35]"
                              : "bg-[#EFF5EE] text-[#1E4B2C]"
                          }`}
                        >
                          {isPacked ? "Pack" : "Dine-in"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="p-4 sm:p-5 border-t border-[#E5DDD1] bg-[#FFFDF9] flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isPlacingOrder}
                    onClick={() => {
                      setShowPackConfirmModal(false);
                      setCartOpen(true);
                    }}
                    className="px-4 py-3 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] text-xs font-bold text-[#29231F] hover:bg-[#EFE7DA] disabled:opacity-50 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={isPlacingOrder}
                    onClick={() => handlePlaceOrder({ skipPackPrompt: true, packMap: packSelectedKeys })}
                    className="flex-1 py-3 px-4 rounded-full bg-[#7B4E35] text-white font-bold text-xs sm:text-sm hover:bg-[#633D28] active:scale-[0.98] transition-all shadow-md disabled:opacity-50 cursor-pointer"
                  >
                    {isPlacingOrder
                      ? "Sending to Kitchen..."
                      : `Confirm & Place Order • ${formatINR(Math.max(0, Math.round((cart.total - (appliedOffer?.discountAmount || 0)) * 100) / 100))}`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Item Detail Modal */}
          {selectedItem && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#191410]/55 overscroll-contain touch-none"
              onClick={() => setSelectedItem(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                className="cafe-modal-enter w-full max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain touch-pan-y bg-[#FFFDF9] rounded-[28px] border border-[#E5DDD1] shadow-2xl p-3.5 sm:p-4 space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="relative aspect-[4/3] rounded-[14px] sm:rounded-[12px] overflow-hidden bg-[#EFE7DA]">
                  <img src={getImageSrc(selectedItem.imageUrl, selectedItem.name)} alt={selectedItem.name} className="w-full h-full object-cover" />
                  <button
                    onClick={() => setSelectedItem(null)}
                    className="absolute top-2 right-2 w-7 h-7 rounded-[8px] bg-black/30 text-white flex items-center justify-center"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div>
                  <h3 className="font-serif text-2xl font-bold text-[#29231F]">{selectedItem.name}</h3>
                  <p className="text-xs text-[#766B61] mt-1">{selectedItem.description}</p>
                  {(isDietaryCategory(selectedItem.categoryName) || selectedItem.isSpicy) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Food attributes">
                      {isDietaryCategory(selectedItem.categoryName) &&
                        (selectedItem.isVeg ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">
                            <Leaf size={12} aria-hidden="true" />
                            Vegetarian
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-800">
                            <span className="h-2.5 w-2.5 rounded-full border border-rose-700 p-[1px]" aria-hidden="true">
                              <span className="block h-full w-full rounded-full bg-rose-700" />
                            </span>
                            Non-vegetarian
                          </span>
                        ))}
                      {selectedItem.isSpicy && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2 py-1 text-[10px] font-semibold text-orange-800">
                          <Flame size={12} aria-hidden="true" />
                          Spicy
                        </span>
                      )}
                    </div>
                  )}
                  <div className="mt-2 flex items-center gap-1.5 text-sm text-[#8A5A3B]">
                    <Star size={15} fill="currentColor" />
                    <span className="font-bold">{(selectedItem.reviewCount ?? 0) > 0 ? Number(selectedItem.averageRating ?? 0).toFixed(1) : "New"}</span>
                    <span className="text-xs text-[#766B61]">
                      {(selectedItem.reviewCount ?? 0) > 0
                        ? `· ${selectedItem.reviewCount} ${selectedItem.reviewCount === 1 ? "review" : "reviews"}`
                        : "· Be the first to review"}
                    </span>
                  </div>
                </div>

                {selectedItem.sizes && selectedItem.sizes.length > 0 && (
                  <div className="space-y-2 border-t border-[#E5DDD1] pt-3">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#766B61]">
                      Select Size
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {selectedItem.sizes.map((sz) => {
                        const active = selectedSize?.label === sz.label;
                        return (
                          <button
                            key={sz.label}
                            type="button"
                            onClick={() => setSelectedSize(sz)}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${active
                                ? "bg-[#7B4E35] text-white border-[#7B4E35]"
                                : "bg-[#F8F5EF] text-[#29231F] border-[#E5DDD1] hover:border-[#7B4E35]/50"
                              }`}
                          >
                            {sz.label} · {formatINR(sz.price)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-between items-center pt-3 border-t border-[#E5DDD1]">
                  <span className="font-extrabold text-xl">
                    {formatINR(selectedSize ? selectedSize.price : selectedItem.price)}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      handleQuickAdd(selectedItem, e.currentTarget, selectedSize || undefined);
                      setSelectedItem(null);
                    }}
                    className="px-5 py-2.5 rounded-full bg-[#7B4E35] hover:bg-[#633D28] text-white text-xs font-semibold btn-smooth-press cursor-pointer"
                  >
                    Add to Order
                  </button>
                </div>

                <form onSubmit={handleSubmitItemReview} className="space-y-2.5 border-t border-[#E5DDD1] pt-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-[#29231F]">Your review</p>
                    {myItemReview && <span className="text-[10px] text-[#766B61]">You can update your review</span>}
                  </div>
                  <div className="flex items-center gap-1" role="group" aria-label="Choose a star rating">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setReviewRating(star)}
                        aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
                        aria-pressed={reviewRating === star}
                        className="rounded p-1 text-[#D3C7B5] hover:text-[#D4A84D] focus:outline-none focus:ring-2 focus:ring-[#D4A84D]"
                      >
                        <Star size={21} fill={star <= reviewRating ? "currentColor" : "none"} className={star <= reviewRating ? "text-[#D4A84D]" : ""} />
                      </button>
                    ))}
                    <span className="ml-1 text-xs text-[#766B61]">{reviewRating}/5</span>
                  </div>
                  <textarea
                    value={reviewText}
                    onChange={(event) => setReviewText(event.target.value)}
                    maxLength={500}
                    rows={2}
                    placeholder="Share what you thought (optional)"
                    className="w-full resize-y rounded-xl border border-[#E5DDD1] bg-white px-3 py-2 text-sm text-[#29231F] placeholder:text-[#9A8E81] focus:outline-none focus:border-[#7B4E35]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#766B61]">{reviewText.length}/500 characters</span>
                    <button
                      type="submit"
                      disabled={isSavingReview}
                      className="rounded-full bg-[#7B4E35] px-4 py-2 text-xs font-semibold text-white hover:bg-[#633D28] disabled:opacity-60"
                    >
                      {isSavingReview ? "Saving…" : myItemReview ? "Update review" : "Submit review"}
                    </button>
                  </div>
                  {reviewMessage && <p className="text-xs text-emerald-700" role="status">{reviewMessage}</p>}
                  {reviewError && <p className="text-xs text-rose-700" role="alert">{reviewError}</p>}
                </form>

                <section className="space-y-2 border-t border-[#E5DDD1] pt-3">
                  <h4 className="text-sm font-semibold text-[#29231F]">Customer reviews</h4>
                  {isLoadingReviews ? (
                    <p className="text-xs text-[#766B61]">Loading reviews…</p>
                  ) : itemReviews.length === 0 ? (
                    <p className="text-xs text-[#766B61]">No reviews yet. Be the first to share your experience.</p>
                  ) : (
                    <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
                      {itemReviews.map((review, index) => (
                        <article key={`${review.createdAt}-${index}`} className="rounded-xl bg-[#F8F5EF] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#766B61]">Café guest</span>
                            <time className="text-[10px] text-[#8C8075]">
                              {new Date(review.createdAt).toLocaleDateString("en-IN", {
                                day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
                              })}
                            </time>
                          </div>
                          <div className="mt-1 flex items-center gap-0.5 text-[#D4A84D]" aria-label={`${review.rating} out of 5 stars`}>
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star key={star} size={12} fill={star <= review.rating ? "currentColor" : "none"} />
                            ))}
                          </div>
                          {review.reviewText && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#51483F]">{review.reviewText}</p>}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* OFFERS & DEALS MODAL (Slide-up 3D GiftBox Reveal)    */}
          {/* ==================================================== */}
          {showOffers && (
            <Suspense
              fallback={
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#191410]/72">
                  <div className="inline-flex items-center gap-2 rounded-full bg-[#FFFDF9] border border-[#E5DDD1] px-4 py-2 text-xs font-semibold text-[#29231F] shadow-lg">
                    <Sparkles size={15} className="text-[#8E6314] animate-pulse" />
                    Opening offers…
                  </div>
                </div>
              }
            >
              <OffersGiftOverlay
                open={showOffers}
                onClose={() => {
                  setShowOffers(false);
                  setActiveNav("home");
                }}
              >
                {/* Header */}
                <div className="flex items-center justify-between pb-3 border-b border-[#E5DDD1]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-[#EFE7DA] flex items-center justify-center text-[#7B4E35]">
                      <Percent size={18} />
                    </div>
                    <div>
                      <h3 className="font-serif text-xl font-bold text-[#29231F]">Offers & Combos</h3>
                      <p className="text-[11px] text-[#766B61]">Exclusive discounts at {restaurantName}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setShowOffers(false);
                      setActiveNav("home");
                    }}
                    className="w-8 h-8 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] btn-smooth-press"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Offer Cards List */}
                <div className="space-y-3.5 pt-1">
                  {offersLoading ? (
                    <div className="py-12 text-center text-[#766B61] space-y-2">
                      <Sparkles size={24} className="mx-auto text-[#D4A84D] animate-spin" />
                      <p className="text-xs">Loading active offers & combos...</p>
                    </div>
                  ) : offersList.length === 0 ? (
                    <div className="text-center py-12 px-4 space-y-3 bg-[#F8F5EF] rounded-2xl border border-[#E5DDD1]">
                      <div className="w-12 h-12 rounded-full bg-[#FAF3E6] border border-[#ECD7A9] flex items-center justify-center mx-auto text-[#8E6314]">
                        <Percent size={22} />
                      </div>
                      <h4 className="font-serif font-bold text-base text-[#29231F]">No Active Offers Right Now</h4>
                      <p className="text-xs text-[#766B61] max-w-xs mx-auto">
                        Check back soon! Our team regularly adds breakfast combos, seasonal brew discounts, and festive specials.
                      </p>
                    </div>
                  ) : (
                    offersList.map((offer) => {
                      const hasImage = Boolean(offer.imageUrl);
                      const isCombo = offer.offerType === "combo";

                      return (
                        <div
                          key={offer.id}
                          className="rounded-2xl bg-[#F8F5EF] border border-[#E5DDD1] overflow-hidden space-y-3 shadow-2xs"
                        >
                          {/* Optional Image */}
                          {hasImage && (
                            <div className="relative h-32 w-full overflow-hidden bg-[#EFE7DA]">
                              <img
                                src={offer.imageUrl!}
                                alt={offer.title}
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/20" />
                              {offer.badge && (
                                <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-[#E8BA60] text-[#29231F] shadow-xs">
                                  {offer.badge}
                                </span>
                              )}
                              <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-white text-xs">
                                <span className="font-serif font-bold text-sm">
                                  {isCombo
                                    ? `Combo • ₹${offer.comboPrice}`
                                    : offer.discountType === "percentage"
                                      ? `${offer.discountValue}% OFF`
                                      : `Flat ₹${offer.discountValue} OFF`}
                                </span>
                                {offer.minOrderAmount > 0 && (
                                  <span className="text-[10px] bg-black/50 px-2 py-0.5 rounded backdrop-blur-xs">
                                    Min: ₹{offer.minOrderAmount}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="p-4 pt-3 space-y-2.5">
                            {!hasImage && (
                              <div className="flex items-start justify-between">
                                <div className="flex items-center gap-2">
                                  <span className="w-7 h-7 rounded-lg bg-[#EFE7DA] text-[#7B4E35] flex items-center justify-center">
                                    {isCombo ? <Coffee size={14} /> : <Percent size={14} />}
                                  </span>
                                  {offer.badge && (
                                    <span className="inline-block px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-[#E8BA60] text-[#29231F]">
                                      {offer.badge}
                                    </span>
                                  )}
                                </div>
                                <span className="font-serif font-bold text-xs text-[#7B4E35]">
                                  {isCombo
                                    ? `₹${offer.comboPrice}`
                                    : offer.discountType === "percentage"
                                      ? `${offer.discountValue}% OFF`
                                      : `₹${offer.discountValue} OFF`}
                                </span>
                              </div>
                            )}

                            <div>
                              <h4 className="font-serif font-bold text-[15px] text-[#29231F]">
                                {offer.title}
                              </h4>
                              {offer.description && (
                                <p className="text-xs text-[#766B61] leading-relaxed font-sans mt-0.5">
                                  {offer.description}
                                </p>
                              )}
                            </div>

                            {/* Combo Included Items */}
                            {isCombo && Array.isArray(offer.comboItems) && offer.comboItems.length > 0 && (
                              <div className="p-2.5 rounded-xl bg-white/80 border border-[#E5DDD1] space-y-1">
                                <span className="text-[10px] font-bold text-[#29231F] uppercase tracking-wider block">
                                  Included in Combo:
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {offer.comboItems.map((ci, idx) => (
                                    <span
                                      key={idx}
                                      className="bg-[#FAF3E6] text-[#8E6314] px-2 py-0.5 rounded-md text-[11px] font-medium border border-[#ECD7A9]/60"
                                    >
                                      {ci.name} ×{ci.quantity}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Rules / Min Order */}
                            {!hasImage && offer.minOrderAmount > 0 && (
                              <div className="text-[11px] text-[#766B61] flex items-center gap-1">
                                <ShoppingBag size={12} />
                                <span>Valid on orders above ₹{offer.minOrderAmount}</span>
                              </div>
                            )}

                            {/* Bottom Action Footer */}
                            <div className="flex items-center justify-between pt-2 border-t border-[#E5DDD1]/70 gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {appliedOffer?.id === offer.id ? (
                                  <>
                                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 rounded-full">
                                      <Check size={12} />
                                      Applied (-₹{appliedOffer.discountAmount})
                                    </span>
                                    <button
                                      type="button"
                                      onClick={handleRemoveOffer}
                                      className="text-[11px] font-semibold text-rose-600 hover:underline px-1"
                                    >
                                      Remove
                                    </button>
                                  </>
                                ) : offer.minOrderAmount > 0 && cart.total < offer.minOrderAmount ? (
                                  <span className="text-[11px] text-[#766B61]">
                                    Min. order ₹{offer.minOrderAmount}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#766B61]">
                                    Tap to apply to cart
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                {isCombo ? (
                                  <button
                                    type="button"
                                    onClick={() => handleAddComboToCart(offer)}
                                    className="px-3.5 py-1.5 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633D28] transition-colors btn-smooth-press"
                                  >
                                    {appliedOffer?.id === offer.id ? "Add Combo Again" : "Add & Apply Combo"}
                                  </button>
                                ) : appliedOffer?.id !== offer.id ? (
                                  <button
                                    type="button"
                                    disabled={applyingOfferId === offer.id}
                                    onClick={() => handleApplyOfferById(offer)}
                                    className="px-3.5 py-1.5 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633D28] transition-colors btn-smooth-press disabled:opacity-50"
                                  >
                                    {applyingOfferId === offer.id ? "Applying..." : "Apply Offer"}
                                  </button>
                                ) : null}
                              </div>
                            </div>
                            {offerActionError?.offerId === offer.id && (
                              <p className="text-[11px] font-medium text-rose-600 pt-1">
                                {offerActionError.message}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-2 text-center">
                  <button
                    onClick={() => {
                      setShowOffers(false);
                      setActiveNav("home");
                    }}
                    className="w-full py-3 rounded-full bg-[#29231F] text-white font-medium text-xs hover:bg-black transition-colors btn-smooth-press cursor-pointer"
                  >
                    Close Offers
                  </button>
                </div>
              </OffersGiftOverlay>
            </Suspense>
          )}

          {/* ==================================================== */}
          {/* KUSUM KUNJA PROMOTION CARD FULL PAGE                 */}
          {/* ==================================================== */}
          {showPromotion && (
            <Suspense
              fallback={
                <div
                  className="fixed inset-0 z-30 flex flex-col items-center justify-center gap-2.5 pb-[calc(76px+env(safe-area-inset-bottom))] text-[#766B61]"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 42%, #FFFDF9 0%, #F8F5EF 58%, #EFE7DA 100%)",
                  }}
                >
                  <Sparkles size={26} className="text-[#8E6314] animate-pulse" />
                  <p className="text-xs font-medium text-[#29231F]">Loading Promotion…</p>
                </div>
              }
            >
              <PromotionCardView
                open={showPromotion}
                onClose={() => {
                  setShowPromotion(false);
                  setActiveNav("home");
                }}
                restaurantName={restaurantName}
                tagline={tagline}
                logoUrl={cafeLogoUrl}
                facebookUrl={settings?.facebookUrl}
                instagramUrl={settings?.instagramUrl}
                googleReviewUrl={settings?.googleReviewUrl}
                socialLinks={settings?.socialLinks}
              />
            </Suspense>
          )}

          {/* ==================================================== */}
          {/* CAFE LOCATIONS & HOURS MODAL                         */}
          {/* ==================================================== */}
          {showLocations && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#191410]/60 transition-opacity duration-200"
              onClick={() => setShowLocations(false)}
            >
              <div
                className="w-full max-w-md max-h-[85vh] overflow-y-auto bg-[#FFFDF9] rounded-3xl border border-[#E5DDD1] shadow-2xl p-5 sm:p-6 space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="flex items-center justify-between pb-3 border-b border-[#E5DDD1]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-[#EFE7DA] flex items-center justify-center text-[#7B4E35]">
                      <MapPin size={18} />
                    </div>
                    <div>
                      <h3 className="font-serif text-xl font-bold text-[#29231F]">Our Locations</h3>
                      <p className="text-[11px] text-[#766B61]">Find a {restaurantName} near you</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowLocations(false)}
                    className="w-8 h-8 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] btn-smooth-press"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Locations List */}
                <div className="space-y-3 pt-1">
                  {[
                    {
                      title: "Flagship Roastery & Café",
                      area: "Downtown / Park Avenue",
                      address: "142 Park Avenue, Central District, City",
                      hours: "Mon – Sun • 7:30 AM – 11:00 PM",
                      phone: "+91 98765 43210",
                      amenities: "Free High-Speed Wi-Fi • Outdoor Patio • Pet Friendly",
                    },
                    {
                      title: "Artisan Kitchen & Bakery",
                      area: "West End Boulevard",
                      address: "88 West End Boulevard, Near Metro Station",
                      hours: "Mon – Sun • 8:00 AM – 10:30 PM",
                      phone: "+91 98765 43211",
                      amenities: "Quiet Work Zone • Bakery Counter • Valet Parking",
                    },
                  ].map((loc, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-2xl bg-[#F8F5EF] border border-[#E5DDD1] space-y-2.5"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <h4 className="font-serif font-bold text-[15px] text-[#29231F]">{loc.title}</h4>
                          <p className="text-[11px] font-semibold text-[#7B4E35]">{loc.area}</p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide bg-[#A7B89B] text-[#1E2819]">
                          Open Now
                        </span>
                      </div>

                      <p className="text-xs text-[#766B61] leading-relaxed font-sans">{loc.address}</p>

                      <div className="flex items-center gap-2 text-xs text-[#29231F] font-medium pt-0.5">
                        <Clock size={13} className="text-[#7B4E35]" />
                        <span>{loc.hours}</span>
                      </div>

                      <div className="text-[10px] text-[#766B61] bg-white px-2.5 py-1.5 rounded-lg border border-[#E5DDD1]">
                        {loc.amenities}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <a
                          href={`tel:${loc.phone.replace(/\s+/g, "")}`}
                          className="flex-1 py-2 rounded-xl bg-white border border-[#E5DDD1] text-center text-xs font-semibold text-[#29231F] hover:bg-[#EFE7DA] transition-colors btn-smooth-press"
                        >
                          Call Café
                        </a>
                        <button
                          onClick={() => alert(`Opening navigation for ${loc.title}`)}
                          className="flex-1 py-2 rounded-xl bg-[#7B4E35] text-white text-center text-xs font-semibold hover:bg-[#633D28] transition-colors btn-smooth-press"
                        >
                          Get Directions
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 text-center">
                  <button
                    onClick={() => setShowLocations(false)}
                    className="w-full py-3 rounded-full bg-[#29231F] text-white font-medium text-xs hover:bg-black transition-colors btn-smooth-press"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* CURRENT ACTIVE ORDER MODAL                           */}
          {/* ==================================================== */}
          {showActiveOrderModal && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#191410]/60 transition-opacity duration-200"
              onClick={() => setShowActiveOrderModal(false)}
            >
              <div
                className="w-full max-w-md max-h-[85vh] overflow-y-auto bg-[#FFFDF9] rounded-3xl border border-[#E5DDD1] shadow-2xl p-5 sm:p-6 space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="flex items-center justify-between pb-3 border-b border-[#E5DDD1]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-[#EFE7DA] flex items-center justify-center text-[#7B4E35]">
                      <Clock size={18} />
                    </div>
                    <div>
                      <h3 className="font-serif text-xl font-bold text-[#29231F]">
                        {isPickupMode ? "Pickup Order" : "Table Orders"}
                      </h3>
                      <p className="text-[11px] text-[#766B61]">
                        {isPickupMode
                          ? `${restaurantName} • Self-Pickup${activeOrderData?.pickup_time ? ` (${activeOrderData.pickup_time})` : ""}`
                          : `Table ${tableNumber || 1} • ${sessionData ? `${sessionMembersCount} ${sessionMembersCount === 1 ? "Guest" : "Guests"} Joined` : restaurantName}`}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowActiveOrderModal(false)}
                    className="w-8 h-8 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#29231F] hover:bg-[#EFE7DA] btn-smooth-press"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* If there are orders in this table session */}
                {sessionOrders.length > 0 || activeOrderId ? (
                  <div className="space-y-4 pt-1">
                    <div className="space-y-3">
                      {(sessionOrders.length > 0 ? sessionOrders : [activeOrderData].filter(Boolean)).map((ord: any) => {
                        const isPending = ord.status === "pending";
                        const isCancelled = ord.status === "cancelled";
                        const isCompleted = ord.status === "completed";

                        return (
                          <div
                            key={ord.id}
                            className={`p-4 rounded-2xl border space-y-3 ${isCancelled
                                ? "bg-rose-50/50 border-rose-200 opacity-60"
                                : isCompleted
                                  ? "bg-stone-50 border-stone-200"
                                  : "bg-[#F8F5EF] border-[#E5DDD1]"
                              }`}
                          >
                            <div className="flex items-center justify-between">
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <p className="text-[10px] uppercase font-bold text-[#766B61] tracking-wider">
                                    Order #{getOrderDisplayNumber(ord)}
                                  </p>
                                  {isPickupMode || ord.is_mine ? (
                                    <span className="text-[9px] font-bold text-[#7B4E35] bg-[#FAF3E6] border border-[#ECD7A9] px-1.5 py-0.2 rounded-full">
                                      Your Order
                                    </span>
                                  ) : (
                                    <span className="text-[9px] font-bold text-stone-600 bg-stone-100 border border-stone-200 px-1.5 py-0.2 rounded-full">
                                      Guest at Table
                                    </span>
                                  )}
                                  {ord.pickup_time && (
                                    <span className="text-[9px] font-bold text-[#1E4B2C] bg-[#EFF5EE] border border-[#C6DFC2] px-1.5 py-0.2 rounded-full">
                                      {ord.pickup_time}
                                    </span>
                                  )}
                                </div>
                                <h4 className="font-serif text-base font-bold text-[#29231F]">
                                  {ord.status === "accepted"
                                    ? "👍 Accepted by Staff"
                                    : ord.status === "preparing"
                                      ? "👨‍🍳 Kitchen is Preparing"
                                      : ord.status === "ready"
                                        ? (isPickupMode ? "✨ Ready for Pickup!" : "✨ Ready to Serve!")
                                        : ord.status === "served"
                                          ? (isPickupMode ? "🛍️ Picked Up" : "🍽️ Order Served")
                                          : ord.status === "completed"
                                            ? "✓ Completed"
                                            : ord.status === "cancelled"
                                              ? "✕ Cancelled"
                                              : "⏳ Order Received"}
                                </h4>
                              </div>

                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${ord.status === "accepted"
                                    ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                                    : ord.status === "preparing"
                                      ? "bg-blue-50 text-blue-800 border-blue-200"
                                      : ord.status === "ready"
                                        ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                        : ord.status === "served"
                                          ? "bg-teal-50 text-teal-800 border-teal-200"
                                          : ord.status === "completed"
                                            ? "bg-stone-100 text-stone-700 border-stone-200"
                                            : ord.status === "cancelled"
                                              ? "bg-rose-50 text-rose-700 border-rose-200"
                                              : "bg-amber-100 text-amber-900 border-amber-200"
                                  }`}
                              >
                                {!["served", "completed", "cancelled"].includes(ord.status) && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />
                                )}
                                {ord.status || "In Kitchen"}
                              </span>
                            </div>

                            {/* Order Items */}
                            <div className="space-y-1.5 pt-1">
                              {ord.order_items && ord.order_items.length > 0 ? (
                                ord.order_items.map((it: any, idx: number) => (
                                  <div
                                    key={idx}
                                    className="flex justify-between items-center p-2 rounded-xl bg-white/80 border border-[#E5DDD1]/60 text-xs"
                                  >
                                    <span className="font-medium text-[#29231F]">
                                      {it.quantity}x {it.item_name}
                                    </span>
                                    <span className="font-bold text-[#7B4E35]">
                                      {formatINR(it.price * it.quantity)}
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <div className="p-2 rounded-xl bg-white/60 text-xs text-[#766B61]">
                                  Items in kitchen
                                </div>
                              )}
                            </div>

                            {/* Order Subtotal & Cancel Action */}
                            <div className="flex justify-between items-center pt-2 border-t border-[#E5DDD1]/60 text-xs">
                              <span className="text-[#766B61]">Order Subtotal:</span>
                              <span className="font-bold text-[#29231F]">{formatINR(ord.total || 0)}</span>
                            </div>

                            {/* Guest cancel button: permitted only for their own order while pending */}
                            {(isPickupMode || ord.is_mine) && isPending && (
                              <div className="pt-1 flex justify-end">
                                <button
                                  onClick={() => handleCancelOrder(ord.id)}
                                  disabled={cancellingOrderId === ord.id}
                                  className="px-3 py-1 rounded-full bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 text-[11px] font-semibold transition-colors flex items-center gap-1 active:scale-95"
                                >
                                  <X size={12} />
                                  <span>{cancellingOrderId === ord.id ? "Cancelling..." : "Cancel My Order"}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Combined Table Total (Accepted & Served only) */}
                    <div className="flex justify-between items-center pt-3 border-t border-[#E5DDD1] font-bold text-base text-[#29231F]">
                      <span>{isPickupMode ? "Total Pickup Amount" : "Total Table Amount"}</span>
                      <span>
                        {formatINR(
                          getBillableOrdersTotal(
                            sessionOrders.length > 0 ? sessionOrders : [activeOrderData].filter(Boolean),
                          ),
                        )}
                      </span>
                    </div>

                    {/* Actions */}
                    <div className="space-y-2 pt-2">
                      <button
                        onClick={() => {
                          setShowActiveOrderModal(false);
                          scrollToTarget("#category-scroller", 72);
                        }}
                        className="w-full py-3 rounded-full bg-[#7B4E35] text-white font-medium text-xs hover:bg-[#633D28] transition-colors shadow-xs btn-smooth-press"
                      >
                        {isPickupMode ? "+ Place Another Pickup Order" : "+ Place Another Order for Table"}
                      </button>

                      <div className="grid grid-cols-1 gap-2">
                        <button
                          onClick={() => setShowBillModal(true)}
                          className="w-full py-2.5 rounded-full bg-white border border-[#E5DDD1] text-[#29231F] font-bold text-xs hover:bg-[#EFE7DA] transition-colors flex items-center justify-center gap-1.5 shadow-2xs btn-smooth-press"
                        >
                          <Receipt size={14} className="text-[#7B4E35]" />
                          <span>View Bill</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* No active order currently placed */
                  <div className="py-8 text-center space-y-3">
                    <div className="w-14 h-14 rounded-full bg-[#EFE7DA] flex items-center justify-center mx-auto text-[#7B4E35]">
                      <ShoppingBag size={24} />
                    </div>
                    <div>
                      <h4 className="font-serif text-lg font-bold text-[#29231F]">
                        {isPickupMode ? "No Pickup Order Yet" : "No Table Orders Yet"}
                      </h4>
                      <p className="text-xs text-[#766B61] mt-1 max-w-xs mx-auto">
                        {isPickupMode
                          ? "Browse the menu, add items to your cart, and choose your pickup time."
                          : `No orders have been placed for Table ${tableNumber || 1} in this session yet.`}
                      </p>
                    </div>
                    <div className="pt-2">
                      {cart.count > 0 ? (
                        <button
                          onClick={() => {
                            setShowActiveOrderModal(false);
                            setCartOpen(true);
                          }}
                          className="px-6 py-2.5 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633D28] btn-smooth-press"
                        >
                          View Cart ({cart.count} items)
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            setShowActiveOrderModal(false);
                            scrollToTarget("#category-scroller", 72);
                          }}
                          className="px-6 py-2.5 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633D28] btn-smooth-press"
                        >
                          Explore Menu & Order
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* TABLE NUMBER SELECTION MODAL (SINGLE QR FLOW)        */}
          {/* ==================================================== */}
          {showNoTableModal && (
            <div
              className="fixed inset-0 z-[170] overflow-y-auto overscroll-contain bg-[#191410]/60 p-4 flex items-center justify-center min-h-[100dvh]"
              onClick={() => setShowNoTableModal(false)}
            >
              <div
                ref={tableModalRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="table-modal-title"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[360px] my-auto bg-[#FFFDF9] rounded-2xl shadow-[0_18px_40px_rgba(41,35,31,0.22)] p-6 space-y-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src="/kusum-kunja-cafe-logo.webp"
                      alt={restaurantName}
                      className="w-10 h-10 rounded-full object-cover shrink-0 bg-[#EFE7DA]"
                    />
                    <div className="min-w-0">
                      <h2 id="table-modal-title" className="font-serif text-[21px] font-bold text-[#29231F] leading-tight text-balance">
                        Select Your Table
                      </h2>
                      <p className="text-xs text-[#554A40] mt-0.5 leading-snug">
                        Choose your table number to begin ordering.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNoTableModal(false)}
                    aria-label="Browse menu without selecting a table"
                    className="w-8 h-8 -mt-1 -mr-1 rounded-full text-[#5C5147] hover:text-[#29231F] hover:bg-[#EFE7DA] flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7B4E35] cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSelectTableNumber(manualTableInput);
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Choose your table">
                    {["1", "2", "3", "4"].map((t) => {
                      const isSelected = manualTableInput.trim() === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => setManualTableInput(t)}
                          className={`h-14 rounded-xl border font-semibold transition-colors flex flex-col items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7B4E35] cursor-pointer ${isSelected
                              ? "bg-[#7B4E35] text-white border-[#7B4E35]"
                              : "bg-[#F8F5EF] text-[#29231F] border-[#D8CBB8] hover:border-[#7B4E35] hover:bg-[#EFE7DA]"
                            }`}
                        >
                          <span className="font-serif text-lg font-bold leading-none">{t}</span>
                          <span className={`text-[11px] mt-1 ${isSelected ? "text-[#F8EFE4]" : "text-[#5C5147]"}`}>
                            Table {t}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="submit"
                    disabled={!manualTableInput.trim() || isSelectingTable}
                    className="w-full h-11 rounded-xl bg-[#7B4E35] hover:bg-[#633D28] text-white text-sm font-semibold transition-colors disabled:bg-[#E7DED1] disabled:text-[#73675B] disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7B4E35] focus-visible:ring-offset-2 cursor-pointer"
                  >
                    {isSelectingTable ? "Starting session…" : "Start Dining Session"}
                  </button>
                </form>

                <div className="text-center pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowNoTableModal(false)}
                    className="text-xs font-medium text-[#5C4E42] hover:text-[#29231F] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7B4E35] rounded cursor-pointer"
                  >
                    Browse menu first
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* 1. PAIR PARTNER QR + 4-DIGIT CODE MODAL (FIRST GUEST)*/}
          {/* ==================================================== */}
          {showPairPartnerModal && sessionData?.joinCode && (
            <div
              className="fixed inset-0 z-[150] overflow-y-auto overscroll-contain bg-[#191410]/65 p-4 flex items-center justify-center min-h-[100dvh]"
              onClick={() => setShowPairPartnerModal(false)}
            >
              {/* Concentric radii: outer rounded-[28px] + p-4 (16px) -> inner rounded-[12px] */}
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="pair-partner-title"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[360px] my-auto bg-[#FFFDF9] rounded-[28px] border border-[#E5DDD1] shadow-[0_22px_50px_rgba(25,20,16,0.28)] p-4 space-y-3 text-center animate-in fade-in zoom-in-95 duration-200"
              >
                <div className="flex items-start justify-between gap-2 px-1 pt-1">
                  <div className="text-left min-w-0">
                    <span className="text-[10px] uppercase font-bold tracking-[0.18em] text-[#7B4E35] bg-[#FAF3E6] border border-[#ECD7A9] px-2.5 py-0.5 rounded-full inline-block">
                      Table {tableNumber}
                    </span>
                    <h2 id="pair-partner-title" className="font-serif text-[21px] font-bold text-[#29231F] mt-1.5 leading-tight">
                      Pair Your Partner&apos;s Phone
                    </h2>
                    <p className="text-xs text-[#6B5F54] mt-0.5 leading-snug">
                      Let them scan this QR to join directly, or share the 4-digit code below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPairPartnerModal(false)}
                    className="w-8 h-8 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] flex items-center justify-center text-[#5C4E42] hover:text-[#29231F] shrink-0 cursor-pointer"
                    aria-label="Close pairing dialog"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Inner QR container: rounded-[12px] + p-3 (12px) */}
                <div className="bg-[#F8F5EF] border border-[#E5DDD1] rounded-[12px] p-3 flex flex-col items-center justify-center">
                  <div className="w-[196px] h-[196px] bg-[#FFFDF9] rounded-[8px] border border-[#E5DDD1] p-2 flex items-center justify-center">
                    {pairQrDataUrl ? (
                      <img
                        src={pairQrDataUrl}
                        alt={`QR code to pair with Table ${tableNumber}`}
                        className="w-full h-full object-contain rounded-[4px]"
                      />
                    ) : (
                      <div className="text-xs text-[#766B61]">Preparing QR…</div>
                    )}
                  </div>
                  <p className="text-[11px] font-medium text-[#6B5F54] mt-2">
                    Partner scans this QR with their camera
                  </p>
                </div>

                {/* 4-digit PIN fallback card: rounded-[12px] + p-3 (12px) */}
                <div className="bg-[#FAF3E6] border border-[#ECD7A9] rounded-[12px] p-3 flex items-center justify-between gap-3">
                  <div className="text-left">
                    <span className="text-[10px] uppercase font-bold tracking-[0.16em] text-[#7B4E35] block">
                      Or Use 4-Digit Code
                    </span>
                    <span className="font-mono text-2xl font-bold tracking-[0.28em] text-[#29231F] block mt-0.5">
                      {sessionData.joinCode}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(sessionData.joinCode || "");
                      setPairCodeCopied(true);
                      setTimeout(() => setPairCodeCopied(false), 1800);
                    }}
                    className="h-9 px-3 rounded-[8px] bg-[#FFFDF9] border border-[#E5DDD1] text-xs font-semibold text-[#29231F] hover:bg-[#EFE7DA] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {pairCodeCopied ? <Check size={13} className="text-[#1E4B2C]" /> : <Copy size={13} />}
                    <span>{pairCodeCopied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* 1b. PARTNER FULL-PAGE GUIDED PAIRING + CAMERA SCAN   */}
          {/* ==================================================== */}
          {!showOpeningLoader && !showNoTableModal && hasTable && sessionStatus === "needs_join_code" && (
            <Suspense fallback={null}>
              <TablePairingScreen
                tableNumber={tableNumber}
                restaurantName={restaurantName}
                membersCount={sessionMembersCount}
                joinCode={joinCodeInput}
                onJoinCodeChange={setJoinCodeInput}
                joinCodeError={joinCodeError}
                onClearError={() => setJoinCodeError(null)}
                isJoining={isJoiningSession}
                onSubmitCode={handleJoinWithCode}
                onSwitchTable={() => {
                  setManualTableInput("");
                  setShowNoTableModal(true);
                }}
              />
            </Suspense>
          )}

          {/* ==================================================== */}
          {/* 2. TABLE SESSION FULL REJECTION OVERLAY              */}
          {/* ==================================================== */}
          {!showOpeningLoader && !showNoTableModal && hasTable && sessionStatus === "full" && (
            <div className="fixed inset-0 z-[150] overflow-y-auto overscroll-contain bg-[#191410]/65 p-4 flex items-center justify-center min-h-[100dvh]">
              <div className="w-full max-w-sm my-auto bg-[#FFFDF9] rounded-3xl border border-rose-200 shadow-2xl p-6 sm:p-7 text-center space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-in fade-in duration-200">
                <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-500 shadow-xs">
                  <Users size={28} />
                </div>

                <div className="space-y-2">
                  <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-rose-600 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200 inline-block">
                    Table {tableNumber}
                  </span>
                  <h2 className="font-serif text-2xl font-bold text-[#29231F]">
                    This table session is full
                  </h2>
                  <p className="text-xs text-[#766B61] leading-relaxed">
                    This table has reached its maximum party size ({sessionData?.partySize || 4} guests). Additional guests cannot join this table session.
                  </p>
                </div>

                <div className="p-3.5 bg-[#F8F5EF] rounded-xl border border-[#E5DDD1] text-xs text-[#766B61] text-left space-y-1">
                  <p className="font-semibold text-[#29231F]">Need a larger table or assistance?</p>
                  <p className="text-[11px]">Please ask our café staff to seat your party at an available table or adjust your table seating.</p>
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => initSession()}
                    className="w-full min-h-[48px] py-3 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633E2B] transition-colors shadow-xs cursor-pointer"
                  >
                    Check Table Status Again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualTableInput("");
                      setShowNoTableModal(true);
                    }}
                    className="w-full py-2.5 rounded-full border border-[#E5DDD1] bg-[#F8F5EF] text-[#29231F] text-xs font-semibold hover:bg-[#EFE7DA] transition-colors cursor-pointer"
                  >
                    Switch Table
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* 3. TABLE SESSION FINISHED OVERLAY                    */}
          {/* ==================================================== */}
          {!showOpeningLoader && !showNoTableModal && hasTable && sessionStatus === "finished" && (
            <div className="fixed inset-0 z-[150] overflow-y-auto overscroll-contain bg-[#191410]/65 p-4 flex items-center justify-center min-h-[100dvh]">
              <div className="w-full max-w-sm my-auto bg-[#FFFDF9] rounded-3xl border border-[#E5DDD1] shadow-2xl p-6 sm:p-7 text-center space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] animate-in fade-in duration-200">
                <div className="w-14 h-14 rounded-2xl bg-[#FAF3E6] border border-[#ECD7A9] flex items-center justify-center mx-auto text-[#8E6314] shadow-xs">
                  <CheckCircle size={28} />
                </div>

                <div className="space-y-2">
                  <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-[#7B4E35] bg-[#FAF3E6] border border-[#ECD7A9] px-2.5 py-0.5 rounded-full inline-block">
                    Table {tableNumber}
                  </span>
                  <h2 className="font-serif text-2xl font-bold text-[#29231F]">
                    Table Session Finished
                  </h2>
                  <p className="text-xs text-[#766B61] leading-relaxed">
                    This table session has been closed by staff. Thank you for visiting {restaurantName}!
                  </p>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    localStorage.removeItem(`table_guest_token_${tableNumber}`);
                    localStorage.removeItem(`activeOrderId_${tableNumber}`);
                    await verifyLocationAndAccess(false);
                    initSession();
                  }}
                  className="w-full min-h-[48px] py-3 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633E2B] transition-colors shadow-xs cursor-pointer"
                >
                  Start New Session
                </button>
              </div>
            </div>
          )}

          {/* ==================================================== */}
          {/* DETAILED BILL & TAX INVOICE MODAL                    */}
          {/* ==================================================== */}
          {showBillModal && (
            <div
              id="receipt-print-overlay"
              className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#191410]/60 transition-opacity duration-200"
              onClick={() => setShowBillModal(false)}
            >
              <div
                id="receipt-print-root"
                className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#FFFDF9] rounded-3xl border border-[#E5DDD1] shadow-2xl p-6 space-y-4 font-mono text-xs"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Receipt Top Header */}
                <div className="text-center space-y-1 pb-3 border-b-2 border-dashed border-[#DED4C7]">
                  <div className="flex items-center justify-center gap-2 mb-1">
                    <BotanicalLeaf className="w-5 h-5 text-[#29231F]" />
                    <h3 className="font-serif text-lg font-bold text-[#29231F] font-sans tracking-tight">
                      {restaurantName}
                    </h3>
                  </div>
                  <p className="text-[10px] text-[#766B61] uppercase tracking-widest font-sans">
                    CAFÉ & ARTISAN KITCHEN
                  </p>
                  {settings?.address && <p className="text-[10px] text-[#766B61]">{settings.address}</p>}
                </div>

                {/* Bill Info Meta */}
                <div className="grid grid-cols-2 gap-1 py-2 text-[11px] text-[#29231F] border-b border-dashed border-[#DED4C7]">
                  <div>
                    <span className="text-[#766B61]">{isPickupMode ? "Type: " : "Table: "}</span>
                    <span className="font-bold">
                      {isPickupMode
                        ? `Pickup${activeOrderData?.pickup_time ? ` (${activeOrderData.pickup_time})` : ""}`
                        : `Table ${tableNumber || 1}`}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[#766B61]">Order: </span>
                    <span className="font-bold">#{activeOrderId || "102"}</span>
                  </div>
                  <div>
                    <span className="text-[#766B61]">Date: </span>
                    <span>{new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[#766B61]">Time: </span>
                    <span>{new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                </div>

                {/* Itemized Table (Accepted & Served only) */}
                {(() => {
                  const tableOrdersList = sessionOrders.length > 0 ? sessionOrders : [activeOrderData].filter(Boolean);
                  const effectiveOrders = tableOrdersList.filter((o: any) => isBillableOrderStatus(o?.status));
                  const allItems: any[] = [];
                  effectiveOrders.forEach((ord: any) => {
                    if (ord.order_items && Array.isArray(ord.order_items)) {
                      ord.order_items.forEach((it: any) => allItems.push(it));
                    }
                  });
                  const billTotal = getBillableOrdersTotal(effectiveOrders);
                  const isPaid = effectiveOrders.length > 0 && effectiveOrders.every((ord: any) => ord.is_paid);

                  return (
                    <>
                      <div className="space-y-2 py-2">
                        <div className="flex justify-between font-bold text-[11px] text-[#766B61] border-b border-[#E5DDD1] pb-1 uppercase">
                          <span>Item</span>
                          <div className="flex gap-4">
                            <span className="w-8 text-center">Qty</span>
                            <span className="w-14 text-right">Amount</span>
                          </div>
                        </div>

                        {allItems.length > 0 ? (
                          allItems.map((it: any, idx: number) => (
                            <div key={idx} className="flex justify-between items-center text-[12px] text-[#29231F]">
                              <span className="font-medium truncate max-w-[180px]">{it.item_name}</span>
                              <div className="flex gap-4 items-center">
                                <span className="w-8 text-center text-[#766B61]">x{it.quantity}</span>
                                <span className="w-14 text-right font-bold">{formatINR(it.price * it.quantity)}</span>
                              </div>
                            </div>
                          ))
                        ) : billTotal > 0 ? (
                          <div className="flex justify-between items-center text-[12px] text-[#29231F]">
                            <span className="font-medium">Specialty Food &amp; Drinks</span>
                            <div className="flex gap-4 items-center">
                              <span className="w-8 text-center text-[#766B61]">x1</span>
                              <span className="w-14 text-right font-bold">{formatINR(billTotal)}</span>
                            </div>
                          </div>
                        ) : (
                          <p className="text-center py-3 text-xs text-[#766B61]">
                            No accepted or served orders to bill yet.
                          </p>
                        )}
                      </div>

                      {/* Financial Summary */}
                      <div className="pt-2 border-t-2 border-dashed border-[#DED4C7] text-[11px]">
                        <div className="flex justify-between items-center font-bold text-sm text-[#29231F]">
                          <span className="font-serif font-bold text-base">Grand Total</span>
                          <span className="text-base text-[#7B4E35]">{formatINR(billTotal)}</span>
                        </div>
                      </div>

                      {/* Payment Tag */}
                      <div className="p-3 rounded-xl bg-[#F8F5EF] border border-[#E5DDD1] text-center space-y-0.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#7B4E35]">
                          {isPaid ? "✓ PAID VIA DIGITAL ORDER" : "PAY AT COUNTER / UPI / CASH"}
                        </p>
                        <p className="text-[10px] text-[#766B61]">Thank you for dining at {restaurantName}!</p>
                      </div>
                    </>
                  );
                })()}

                {/* Receipt Modal Actions */}
                <div className="receipt-print-actions pt-2 space-y-2 font-sans">
                  <button
                    onClick={printReceipt}
                    className="w-full py-2.5 rounded-full bg-[#7B4E35] text-white font-semibold text-xs hover:bg-[#633D28] transition-colors flex items-center justify-center gap-2 btn-smooth-press"
                  >
                    <Printer size={14} />
                    <span>Print / Save Receipt</span>
                  </button>
                  <button
                    onClick={() => setShowBillModal(false)}
                    className="w-full py-2.5 rounded-full bg-[#F8F5EF] border border-[#E5DDD1] text-[#29231F] font-semibold text-xs hover:bg-[#EFE7DA] transition-colors btn-smooth-press"
                  >
                    Back to Current Order
                  </button>
                </div>
              </div>
            </div>
          )}
          <OrderPlacedOverlay
            summary={placedOrderSummary}
            cafeName={restaurantName}
            onTrackOrder={() => {
              setPlacedOrderSummary(null);
              setShowActiveOrderModal(true);
            }}
            onClose={closeOrderPlaced}
          />
        </div>
      )}
    </>
  );
}
