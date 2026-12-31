export type GiftOption = {
  title: string;
  /** Price hint in euros. */
  price?: number;
  url?: string;
};

export type Gift = {
  id: string;
  title: string;
  hint?: string;
  /** Price hint in euros. */
  price?: number;
  url?: string;
  /** Alternatives: reserving any one covers the whole gift. */
  options?: GiftOption[];
};

export type Category = {
  id: string;
  title: string;
  gifts: Gift[];
};

export const wishlist: Category[] = [
  {
    id: "kitchen",
    title: "Kitchen",
    gifts: [
      {
        id: "pan",
        title: "Cast iron pan",
        hint: "26 cm is perfect",
        price: 45,
        url: "https://example.com/cast-iron-pan",
      },
      {
        id: "knife",
        title: "Chef's knife",
        hint: "Any one of these",
        options: [
          { title: "Victorinox Fibrox 20 cm", price: 45, url: "https://example.com/victorinox" },
          { title: "Tojiro DP 21 cm", price: 79.9, url: "https://example.com/tojiro" },
        ],
      },
    ],
  },
  {
    id: "home",
    title: "Home",
    gifts: [
      { id: "plant", title: "A houseplant", hint: "Something hard to kill" },
      {
        id: "slippers",
        title: "House slippers",
        hint: "Size EU 42",
        price: 30,
        url: "https://example.com/slippers",
      },
    ],
  },
];
