import type { Category } from "../data/wishlist";

/** Counts gifts, not options: a gift with options counts once. */
export function countGifts(categories: Category[]): number {
  return categories.reduce((total, category) => total + category.gifts.length, 0);
}
