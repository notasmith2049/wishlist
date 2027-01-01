import { describe, expect, it, vi } from "vitest";
import { wishlist } from "../data/wishlist";
import { fetchWishlist, groupGifts, parseWishlistResponse, reserveGift } from "./api";

describe("api client", () => {
  it("falls back to seed data without a URL and makes no request", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await fetchWishlist("")).toEqual({ categories: wishlist, reserved: {} });
    expect(await reserveGift("pan", "t", "")).toEqual({ ok: false, error: "no_api" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("groups gifts by category in order", () => {
    const cats = groupGifts([
      { id: "1", title: "A", category: "Kitchen" },
      { id: "2", title: "B", category: "Home" },
      { id: "3", title: "C", category: "Kitchen" },
    ]);
    expect(cats.map((c) => [c.title, c.gifts.map((g) => g.id)])).toEqual([
      ["Kitchen", ["1", "3"]],
      ["Home", ["2"]],
    ]);
  });

  it("drops malformed gifts and reservations", () => {
    const data = parseWishlistResponse({
      gifts: [{ id: "", title: "x", category: "A" }, { id: "1", title: "ok", category: "A" }, null],
      reserved: { "1": "2026-01-01T00:00:00.000Z", "2": 5 },
    });
    expect(data.categories[0].gifts).toHaveLength(1);
    expect(data.reserved).toEqual({ "1": "2026-01-01T00:00:00.000Z" });
  });

  it("reads the API when a URL is given", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ gifts: [{ id: "1", title: "T", category: "C" }], reserved: {} })),
    );
    const data = await fetchWishlist("https://example.com/exec");
    expect(data.categories[0].title).toBe("C");
    spy.mockRestore();
  });
});
