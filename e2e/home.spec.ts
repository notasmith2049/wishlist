import { expect, test } from "@playwright/test";

test("home page renders the wishlist", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Wishlist" }),
  ).toBeVisible();
  await expect(page.getByText("4 of 4 gifts still available")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Kitchen" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Home" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Chef's knife" })).toBeVisible();
  await expect(page.getByText("covered by another option").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Where to buy" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Reserve" }).first()).toBeDisabled();
});
