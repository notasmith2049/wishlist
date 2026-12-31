import { describe, expect, it } from "vitest";
import { wishlist, type Category } from "../data/wishlist";
import { countGifts } from "./wishlist";

describe("countGifts", () => {
  it("counts a gift with options once", () => {
    const categories: Category[] = [
      {
        id: "a",
        title: "A",
        gifts: [
          { id: "1", title: "One", options: [{ title: "x" }, { title: "y" }] },
          { id: "2", title: "Two" },
        ],
      },
      { id: "b", title: "B", gifts: [{ id: "3", title: "Three" }] },
    ];
    expect(countGifts(categories)).toBe(3);
  });

  it("counts the seed data", () => {
    expect(countGifts(wishlist)).toBe(4);
  });
});
