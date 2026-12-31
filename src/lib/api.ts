import { wishlist, type Category, type Gift } from "../data/wishlist";

/** The one place that knows the backend URL and request shapes. */
export const API_URL = process.env.NEXT_PUBLIC_WISHLIST_API_URL ?? "";

export type WishlistData = {
  categories: Category[];
  /** gift id -> ISO date of the active reservation. */
  reserved: Record<string, string>;
};

export type ApiGift = Gift & { category: string };

export type ReserveResult = { ok: true } | { ok: false; error: string };

/** Groups flat API gifts into categories, in order of first appearance. */
export function groupGifts(gifts: ApiGift[]): Category[] {
  const byTitle = new Map<string, Category>();
  for (const { category, ...gift } of gifts) {
    let entry = byTitle.get(category);
    if (!entry) {
      entry = { id: category.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title: category, gifts: [] };
      byTitle.set(category, entry);
    }
    entry.gifts.push(gift);
  }
  return [...byTitle.values()];
}

/** Validates an untrusted `doGet` payload; drops malformed gifts. */
export function parseWishlistResponse(data: unknown): WishlistData {
  const raw = (data ?? {}) as { gifts?: unknown; reserved?: unknown };
  const gifts = Array.isArray(raw.gifts)
    ? raw.gifts.filter(
        (g): g is ApiGift =>
          !!g &&
          typeof g.id === "string" &&
          g.id !== "" &&
          typeof g.title === "string" &&
          g.title !== "" &&
          typeof g.category === "string",
      )
    : [];
  const reserved: Record<string, string> = {};
  if (raw.reserved && typeof raw.reserved === "object") {
    for (const [id, date] of Object.entries(raw.reserved)) {
      if (typeof date === "string") reserved[id] = date;
    }
  }
  return { categories: groupGifts(gifts), reserved };
}

export async function fetchWishlist(url: string = API_URL): Promise<WishlistData> {
  if (!url) return { categories: wishlist, reserved: {} };
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Wishlist API responded ${response.status}`);
  return parseWishlistResponse(await response.json());
}

async function post(
  action: "reserve" | "cancel",
  giftId: string,
  token: string,
  url: string,
): Promise<ReserveResult> {
  if (!url) return { ok: false, error: "no_api" };
  // text/plain keeps this a simple request: Apps Script answers no CORS preflight.
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, giftId, token }),
  });
  if (!response.ok) return { ok: false, error: `http_${response.status}` };
  return (await response.json()) as ReserveResult;
}

export const reserveGift = (giftId: string, token: string, url: string = API_URL) =>
  post("reserve", giftId, token, url);

export const cancelReservation = (giftId: string, token: string, url: string = API_URL) =>
  post("cancel", giftId, token, url);
