import { beforeAll, describe, expect, it } from "vitest";
import { createInitialData, createMasterData } from "@/data/initial-data";
import { toCsv } from "@/lib/csv";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { kanaText, numberValue, phoneText, postalCodeText } from "@/lib/validation/common";
import {
  customerSchema,
  departmentSchema,
  employeeSchema,
  locationSchema,
  materialSchema,
  paymentTermSchema,
  processSchema,
  productSchema,
  supplierSchema,
  unitSchema,
} from "@/lib/validation/masters";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { customerService, departmentService, employeeService, locationService, materialService, productService, MASTER_SERVICES } from "@/services/masters";
import { masterUsage } from "@/selectors/master-usage";
import type { Database, MasterCollection } from "@/types/database";

const NOW = new Date(2026, 11, 8, 10, 0);
const USER = "emp-003";

function exec<I, R>(db: Database, service: Service<I, R>, input: I): { db: Database; result: R } {
  return runService(db, service, input, createContext(USER, NOW));
}

function fails<I, R>(db: Database, service: Service<I, R>, input: I): DomainError {
  try {
    exec(db, service, input);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    return e as DomainError;
  }
  throw new Error("業務ルールで止まらなかった");
}

/** 登録済みのマスタを、フォームの入力値と同じ形にする（共通項目を除く） */
function formValues<T extends { id: string; createdAt: string; updatedAt: string; createdBy: string | null; updatedBy: string | null }>(item: T) {
  const rest: Partial<T> = { ...item };
  for (const key of ["id", "createdAt", "updatedAt", "createdBy", "updatedBy"] as const) delete rest[key];
  return rest as Omit<T, "id" | "createdAt" | "updatedAt" | "createdBy" | "updatedBy">;
}

describe("入力チェックの部品", () => {
  it("フリガナはひらがな・半角カナをカタカナにそろえる", () => {
    expect(kanaText().parse("とうわ ｾｲﾐﾂ")).toBe("トウワ セイミツ");
    expect(kanaText().safeParse("Towa").success).toBe(false);
  });

  it("電話番号・郵便番号は全角で入れても半角にそろえる", () => {
    expect(phoneText().parse("０６－１２３４－５６７８")).toBe("06-1234-5678");
    expect(phoneText().safeParse("1234").success).toBe(false);
    expect(phoneText().parse("")).toBe("");
    expect(postalCodeText().parse("５７７００６６")).toBe("577-0066");
    expect(postalCodeText().safeParse("577-66").success).toBe(false);
  });

  it("数値は未入力・範囲外・小数を項目名つきのメッセージで止める", () => {
    const qty = numberValue("数量", { positive: true, int: true });
    expect(qty.parse(3)).toBe(3);
    expect(qty.safeParse(null).error?.issues[0]?.message).toBe("数量を入力してください");
    expect(qty.safeParse(0).error?.issues[0]?.message).toBe("数量は0より大きい数を入力してください");
    expect(qty.safeParse(1.5).error?.issues[0]?.message).toBe("数量は整数で入力してください");
    expect(numberValue("単価", { decimals: 2 }).safeParse(1.234).success).toBe(false);
  });
});

describe("マスタのコードの初期値", () => {
  it("いちばん多い形の次の番号にする", () => {
    expect(nextMasterCode(["C0001", "C0002", "C0020"], { prefix: "C", width: 4 })).toBe("C0021");
    expect(nextMasterCode(["M001", "M030", "TEMP"], { prefix: "M", width: 3 })).toBe("M031");
    expect(nextMasterCode([], { prefix: "S", width: 4 })).toBe("S0001");
  });
});

describe("CSV", () => {
  it("区切り文字・改行・引用符を含む値を正しく囲み、BOM と CRLF を付ける", () => {
    const csv = toCsv(["名前", "備考"], [["東和, 精密", '寸法"重要"'], ["改行\nあり", null]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toBe('﻿名前,備考\r\n"東和, 精密","寸法""重要"""\r\n"改行\nあり",\r\n');
  });

  it("式として解釈される文字列は文字として出力する", () => {
    expect(toCsv(["a"], [["=SUM(A1)"], ["-60"], [-60]])).toBe("﻿a\r\n'=SUM(A1)\r\n-60\r\n-60\r\n");
  });
});

describe("マスタの業務処理", () => {
  let master: Database;
  let full: Database;

  beforeAll(() => {
    master = createMasterData(NOW);
    full = createInitialData(NOW);
  });

  it("初期データのマスタは、そのまま保存し直せる（入力チェックに通る）", () => {
    const schemas = {
      customers: customerSchema,
      suppliers: supplierSchema,
      employees: employeeSchema,
      departments: departmentSchema,
      products: productSchema,
      materials: materialSchema,
      processes: processSchema,
      units: unitSchema,
      locations: locationSchema,
      paymentTerms: paymentTermSchema,
    } satisfies Record<MasterCollection, unknown>;
    for (const [collection, schema] of Object.entries(schemas)) {
      for (const item of master[collection as MasterCollection]) {
        const result = schema.safeParse(formValues(item));
        expect(result.success, `${collection} ${item.code}: ${result.error?.issues[0]?.message}`).toBe(true);
        // 変更せずに保存しても何も変わらない
        const { db, result: changed } = exec(master, MASTER_SERVICES[collection as MasterCollection].update, { id: item.id, data: formValues(item) as never });
        expect(changed).toBe(0);
        expect(db.auditLogs.length).toBe(master.auditLogs.length);
      }
    }
  });

  it("更新では、変わった項目だけを変更前後の名前つきで操作ログに残す", () => {
    const c = master.customers[0]!;
    const term = master.paymentTerms.find((t) => t.id !== c.paymentTermId && t.active)!;
    const { db } = exec(master, customerService.update, { id: c.id, data: { ...formValues(c), paymentTermId: term.id, creditLimit: c.creditLimit + 1_000_000 } });
    const log = db.auditLogs.at(-1)!;
    expect(log.action).toBe("更新");
    expect(log.userId).toBe(USER);
    expect(log.changes.map((x) => x.label)).toEqual(["支払条件", "与信限度額"]);
    expect(log.changes[0]!.after).toBe(term.name);
    const updated = db.customers.find((x) => x.id === c.id)!;
    expect(updated.updatedBy).toBe(USER);
    expect(updated.createdAt).toBe(c.createdAt);
  });

  it("コードは全角・小文字の違いも含めて重複させない（項目名つきで返す）", () => {
    const [a, b] = master.customers;
    const err = fails(master, customerService.update, { id: b!.id, data: { ...formValues(b!), code: a!.code.toLowerCase().replace("c", "ｃ") } });
    expect(err.field).toBe("code");
    expect(err.message).toContain(a!.name);
  });

  it("使われているマスタは削除できず、使われていなければ削除できる", () => {
    const used = full.customers.find((c) => masterUsage(full, "customers", c.id).length > 0)!;
    const err = fails(full, customerService.remove, { id: used.id });
    expect(err.message).toMatch(/見積 \d+件.*削除できません.*無効/);

    const { db, result: newId } = exec(full, customerService.create, { ...formValues(used), code: "C9999", name: "削除確認用工業株式会社" });
    const { db: after } = exec(db, customerService.remove, { id: newId });
    expect(after.customers.some((c) => c.id === newId)).toBe(false);
    expect(after.auditLogs.at(-1)).toMatchObject({ action: "削除", entityId: newId });
  });

  it("無効にしたマスタは新しく選べないが、選んだままの更新はできる", () => {
    const c = master.customers[0]!;
    const term = master.paymentTerms.find((t) => t.id !== c.paymentTermId)!;
    const { db: noTerm } = exec(master, MASTER_SERVICES.paymentTerms.setActive, { id: term.id, active: false });
    const err = fails(noTerm, customerService.update, { id: c.id, data: { ...formValues(c), paymentTermId: term.id } });
    expect(err.field).toBe("paymentTermId");
    expect(err.message).toContain("無効");

    const { db: noOwnTerm } = exec(master, MASTER_SERVICES.paymentTerms.setActive, { id: c.paymentTermId, active: false });
    expect(exec(noOwnTerm, customerService.update, { id: c.id, data: { ...formValues(c), note: "メモ" } }).result).toBe(1);
  });

  it("操作中のユーザーや、在籍者のいる部門は無効にできない", () => {
    const db = { ...master, settings: { ...master.settings, currentUserId: "emp-002" } };
    expect(fails(db, employeeService.setActive, { id: "emp-002", active: false }).message).toContain("操作中のユーザー");
    const dept = master.departments.find((d) => master.employees.some((e) => e.active && e.departmentId === d.id))!;
    expect(fails(master, departmentService.setActive, { id: dept.id, active: false }).message).toContain("在籍中の社員");
  });

  it("工程の担当部門になっている部門は、区分を「間接」にできない", () => {
    const dept = master.departments.find((d) => master.processes.some((p) => p.departmentId === d.id))!;
    expect(fails(master, departmentService.update, { id: dept.id, data: { ...formValues(dept), kind: "indirect" } }).field).toBe("kind");
  });

  it("製品は材料の重複・標準工程なし・区分違いの保管場所を受け付けない", () => {
    const p = master.products.find((x) => x.bom.length > 0)!;
    const dupBom = fails(master, productService.update, { id: p.id, data: { ...formValues(p), bom: [p.bom[0]!, p.bom[0]!] } });
    expect(dupBom.field).toBe("bom.1.materialId");
    expect(fails(master, productService.update, { id: p.id, data: { ...formValues(p), routing: [] } }).field).toBe("routing");
    const materialLoc = master.locations.find((l) => l.kind === "material")!;
    expect(fails(master, productService.update, { id: p.id, data: { ...formValues(p), locationId: materialLoc.id } }).message).toContain("製品");
  });

  it("材料の発注点は安全在庫以上でなければならない", () => {
    const m = master.materials[0]!;
    expect(fails(master, materialService.update, { id: m.id, data: { ...formValues(m), safetyStock: 50, reorderPoint: 40 } }).field).toBe("reorderPoint");
  });

  it("在庫が残っている保管場所は無効にできない", () => {
    const loc = full.locations.find((l) => full.inventoryTransactions.some((t) => t.locationId === l.id))!;
    expect(fails(full, locationService.setActive, { id: loc.id, active: false }).message).toMatch(/在庫が残って|標準の保管場所/);
  });
});
