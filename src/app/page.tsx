"use client";

import { useEffect, useState } from "react";
import { wishlist, type Gift } from "@/data/wishlist";
import { API_URL, fetchWishlist, type WishlistData } from "@/lib/api";
import { formatEuro } from "@/lib/money";
import { countGifts } from "@/lib/wishlist";

function Price({ amount }: { amount?: number }) {
  if (amount === undefined) return null;
  const text = formatEuro(amount);
  return text ? <span className="text-sm text-black/60">{text}</span> : null;
}

function GiftCard({ gift, reserved }: { gift: Gift; reserved: boolean }) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-black/10 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-medium">{gift.title}</h3>
        <Price amount={gift.price} />
      </div>
      {gift.hint && <p className="text-sm text-black/60">{gift.hint}</p>}
      {gift.options && (
        <ul className="flex flex-col gap-1 text-sm">
          {gift.options.map((option) => (
            <li key={option.title} className="flex flex-wrap items-baseline gap-x-2">
              <span>{option.title}</span>
              <Price amount={option.price} />
              {option.url && (
                <a className="underline" href={option.url} target="_blank" rel="noreferrer">
                  Find in shops
                </a>
              )}
              <span className="text-xs text-black/50">covered by another option</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-3">
        {gift.url ? (
          <a className="text-sm underline" href={gift.url} target="_blank" rel="noreferrer">
            Where to buy
          </a>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled
          className="rounded-md border border-black/20 px-3 py-1 text-sm opacity-50"
        >
          {reserved ? "Reserved" : "Reserve"}
        </button>
      </div>
    </li>
  );
}

const seed: WishlistData = { categories: wishlist, reserved: {} };

export default function Home() {
  // Without an API URL the seed data renders as-is (offline dev, e2e).
  const [data, setData] = useState<WishlistData>(seed);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!API_URL) return;
    fetchWishlist().then(setData, () => setFailed(true));
  }, []);
  const total = countGifts(data.categories);
  const available = data.categories.reduce(
    (n, c) => n + c.gifts.filter((g) => !(g.id in data.reserved)).length,
    0,
  );
  return (
    <main className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Wishlist</h1>
      <p className="text-lg text-black/70">
        A shared wishlist for gifts. Browse the list, reserve something you want
        to bring, and never buy the same thing twice.
      </p>
      <p className="text-sm font-medium" data-testid="counter">
        {available} of {total} gifts still available
      </p>
      {failed && <p role="alert" className="text-sm">The list could not be loaded.</p>}
      {data.categories.map((category) => (
        <section key={category.id} className="flex flex-col gap-3">
          <h2 className="text-2xl font-semibold">{category.title}</h2>
          <ul className="flex flex-col gap-3">
            {category.gifts.map((gift) => (
              <GiftCard key={gift.id} gift={gift} reserved={gift.id in data.reserved} />
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
