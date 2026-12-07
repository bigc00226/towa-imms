import { describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { decodeStored, encodeStored } from "@/lib/storage/codec";

describe("保存データの圧縮", () => {
  it("圧縮して保存し、元どおりに読み込める（日本語を含む）", () => {
    const value = { name: "株式会社東和精密工業", items: [1, 2.5, null, "旋盤加工"], nested: { ok: true } };
    const text = encodeStored(value);
    expect(text.startsWith("z1:")).toBe(true);
    expect(decodeStored(text)).toEqual(value);
  });

  it("以前の形式（JSON をそのまま保存したもの）も読める", () => {
    expect(decodeStored('{"a":1,"b":"在庫"}')).toEqual({ a: 1, b: "在庫" });
  });

  it("壊れたデータは例外になる", () => {
    expect(() => decodeStored("z1:@@@")).toThrow();
    expect(() => decodeStored("{broken")).toThrow();
  });

  it("初期データはブラウザの保存上限より十分小さくなる", () => {
    const db = createInitialData(new Date(2026, 11, 8, 10, 30));
    const text = encodeStored(db);
    // localStorage は UTF-16 で約500万文字が上限。圧縮後は1MB（100万文字）未満に収める
    expect(text.length).toBeLessThan(1_000_000);
    expect(decodeStored(text)).toEqual(JSON.parse(JSON.stringify(db)));
  }, 60_000);
});
