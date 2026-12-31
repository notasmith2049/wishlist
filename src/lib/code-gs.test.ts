/* eslint-disable @typescript-eslint/no-explicit-any -- Apps Script helpers are untyped */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// Code.gs is plain JS; load its pure helpers without Apps Script globals.
type Gs = Record<string, (...args: unknown[]) => any>;
const sandbox = {} as Gs;
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(__dirname, "../../apps-script/Code.gs"), "utf8"), sandbox);
const gs = sandbox;

describe("parseGifts_", () => {
  it("skips rows without id or title and hidden rows", () => {
    const gifts = gs.parseGifts_([
      { id: "", title: "no id" },
      { id: "a", title: "" },
      { id: "b", title: "hidden", hidden: true },
      { id: "c", title: "hidden text", hidden: "TRUE" },
      { id: "d", title: "ok", category: "Home", price: 12.5, hint: "h", url: "u" },
    ]);
    expect(gifts).toEqual([
      { id: "d", category: "Home", title: "ok", hint: "h", price: 12.5, url: "u" },
    ]);
  });

  it("parses options and orders by position", () => {
    const gifts = gs.parseGifts_([
      { id: "a", title: "A", position: 2, options: "X | http://x\nY\n\n" },
      { id: "b", title: "B", position: 1 },
    ]);
    expect(gifts.map((g: { id: string }) => g.id)).toEqual(["b", "a"]);
    expect(gifts[1].options).toEqual([{ title: "X", url: "http://x" }, { title: "Y" }]);
  });
});

describe("reservations", () => {
  const rows = [
    { gift_id: "a", token_hash: "h1", name: "Secret", created_at: "2026-01-01T00:00:00.000Z", cancelled_at: "" },
    { gift_id: "b", token_hash: "h2", created_at: "2026-01-02T00:00:00.000Z", cancelled_at: "2026-01-03" },
  ];

  it("exposes only active reservations, never names", () => {
    const map = gs.reservedMap_(rows);
    expect(map).toEqual({ a: "2026-01-01T00:00:00.000Z" });
    expect(JSON.stringify(map)).not.toContain("Secret");
  });

  it("a second reserve loses; a cancelled gift can be reserved again", () => {
    expect(gs.decide_(rows, "reserve", "a", "h9")).toEqual({ ok: false, error: "already_reserved" });
    expect(gs.decide_(rows, "reserve", "b", "h9")).toEqual({ ok: true, op: "append" });
  });

  it("cancel requires the same token", () => {
    expect(gs.decide_(rows, "cancel", "a", "bad")).toEqual({ ok: false, error: "wrong_token" });
    expect(gs.decide_(rows, "cancel", "a", "h1")).toEqual({ ok: true, op: "cancel", index: 0 });
    expect(gs.decide_(rows, "cancel", "b", "h2")).toEqual({ ok: false, error: "not_reserved" });
  });

  it("validates requests", () => {
    expect(gs.validateRequest_({ action: "x", giftId: "a", token: "t".repeat(20) }).ok).toBe(false);
    expect(gs.validateRequest_({ action: "reserve", giftId: "a", token: "short" }).ok).toBe(false);
    expect(gs.validateRequest_({ action: "reserve", giftId: "a", token: "t".repeat(20) }).ok).toBe(true);
  });
});
