import { describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { migrate } from "@/lib/storage/migrations";
import { SCHEMA_VERSION } from "@/types/database";

describe("migrate", () => {
  it("現在の版のデータはそのまま読み込める", () => {
    const db = createInitialData(new Date("2026-12-07T09:00:00+09:00"));
    const result = migrate(JSON.parse(JSON.stringify(db)));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.db.meta.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("形式の違うデータは読み込まない", () => {
    expect(migrate(null).ok).toBe(false);
    expect(migrate({ foo: 1 }).ok).toBe(false);
    expect(migrate({ meta: { schemaVersion: "1" } }).ok).toBe(false);
  });

  it("新しい版のシステムで保存したデータは読み込まない", () => {
    const result = migrate({ meta: { schemaVersion: SCHEMA_VERSION + 1 } });
    expect(result.ok).toBe(false);
  });
});

describe("createInitialData", () => {
  it("基準日を記録する", () => {
    const db = createInitialData(new Date("2026-12-07T09:00:00+09:00"));
    expect(db.meta.seedBaseDate).toBe("2026-12-07");
  });

  it("自社の登録番号は実在の法人番号と一致しない（チェックデジット不一致）", () => {
    const db = createInitialData(new Date("2026-12-07T09:00:00+09:00"));
    const digits = db.settings.company.invoiceRegistrationNo.replace(/^T/, "");
    expect(digits).toMatch(/^\d{13}$/);
    const base = digits.slice(1);
    let sum = 0;
    for (let n = 1; n <= 12; n++) {
      const p = Number(base[12 - n]);
      sum += p * (n % 2 === 1 ? 1 : 2);
    }
    const validCheckDigit = 9 - (sum % 9);
    expect(Number(digits[0])).not.toBe(validCheckDigit);
  });
});
