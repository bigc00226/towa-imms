import type { ComboboxOption } from "@/components/forms/combobox";
import type { SelectOption } from "@/components/forms/form-fields";
import { describePaymentTerm } from "@/lib/calculations/payment-terms";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { LocationKind } from "@/types/masters";

/**
 * 入力欄の選択肢。新しく選べるのは有効なものだけ。
 * ただし今選ばれている値が無効になっている場合は、表示が崩れないよう「（無効）」を付けて残す。
 */
function keepOrActive<T extends { id: ID; active: boolean }>(items: readonly T[], keep: readonly (ID | null | undefined)[]): T[] {
  const keepSet = new Set(keep.filter(Boolean));
  return items.filter((i) => i.active || keepSet.has(i.id));
}

const suffix = (active: boolean) => (active ? "" : "（無効）");

export function paymentTermOptions(db: Database, ...keep: (ID | null | undefined)[]): SelectOption[] {
  return keepOrActive(db.paymentTerms, keep).map((t) => ({ value: t.id, label: `${t.name}${suffix(t.active)}` }));
}

export function paymentTermHint(db: Database, id: ID | null | undefined): string | undefined {
  const t = db.paymentTerms.find((x) => x.id === id);
  return t ? `${describePaymentTerm(t)}・${t.method}` : undefined;
}

export function employeeOptions(db: Database, ...keep: (ID | null | undefined)[]): ComboboxOption[] {
  const order = new Map(db.departments.map((d) => [d.id, d.sortOrder]));
  return keepOrActive(db.employees, keep)
    .sort((a, b) => (order.get(a.departmentId) ?? 0) - (order.get(b.departmentId) ?? 0) || a.kana.localeCompare(b.kana, "ja"))
    .map((e) => ({
      value: e.id,
      label: `${e.name}${suffix(e.active)}`,
      description: [e.position, e.code].filter(Boolean).join(" "),
      group: db.departments.find((d) => d.id === e.departmentId)?.name ?? "",
    }));
}

export function departmentOptions(db: Database, kind?: "production" | "indirect", ...keep: (ID | null | undefined)[]): SelectOption[] {
  return keepOrActive(db.departments, keep)
    .filter((d) => !kind || d.kind === kind || keep.includes(d.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((d) => ({ value: d.id, label: `${d.name}${suffix(d.active)}` }));
}

export function unitOptions(db: Database, ...keep: (ID | null | undefined)[]): SelectOption[] {
  return keepOrActive(db.units, keep).map((u) => ({ value: u.id, label: `${u.name}（${u.code}）${suffix(u.active)}` }));
}

export function locationOptions(db: Database, kind: LocationKind, ...keep: (ID | null | undefined)[]): SelectOption[] {
  return keepOrActive(db.locations, keep)
    .filter((l) => l.kind === kind || keep.includes(l.id))
    .map((l) => ({ value: l.id, label: `${l.name}${suffix(l.active)}` }));
}

export function supplierOptions(db: Database, ...keep: (ID | null | undefined)[]): ComboboxOption[] {
  return keepOrActive(db.suppliers, keep).map((s) => ({ value: s.id, label: `${s.name}${suffix(s.active)}`, description: s.code }));
}

export function materialOptions(db: Database, keep: readonly (ID | null | undefined)[] = []): ComboboxOption[] {
  return keepOrActive(db.materials, keep).map((m) => ({
    value: m.id,
    label: `${m.name}${suffix(m.active)}`,
    description: m.code,
    group: m.grade || "その他",
  }));
}

export function processOptions(db: Database, keep: readonly (ID | null | undefined)[] = []): SelectOption[] {
  return keepOrActive(db.processes, keep)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({ value: p.id, label: `${p.name}${suffix(p.active)}` }));
}

export function nameById<T extends { id: ID; name: string }>(items: readonly T[], id: ID | null | undefined): string {
  if (!id) return "";
  return items.find((i) => i.id === id)?.name ?? "";
}

export function customerOptions(db: Database, ...keep: (ID | null | undefined)[]): ComboboxOption[] {
  return keepOrActive(db.customers, keep)
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => ({ value: c.id, label: `${c.name}${suffix(c.active)}`, description: c.code }));
}

/** 製品の選択肢（分類ごと） */
export function productOptions(db: Database, keep: readonly (ID | null | undefined)[] = []): ComboboxOption[] {
  return keepOrActive(db.products, keep)
    .slice()
    .sort((a, b) => a.category.localeCompare(b.category, "ja") || a.code.localeCompare(b.code))
    .map((p) => ({ value: p.id, label: `${p.name}${suffix(p.active)}`, description: p.code, group: p.category || "その他" }));
}

/** 材料の選択肢。仕入先を指定すると、その仕入先が主仕入先の材料を先に並べる */
export function materialOptionsForSupplier(db: Database, supplierId: ID | null | undefined, keep: readonly (ID | null | undefined)[] = []): ComboboxOption[] {
  const options = materialOptions(db, keep);
  if (!supplierId) return options;
  const own = new Set(db.materials.filter((m) => m.supplierId === supplierId).map((m) => m.id));
  return [
    ...options.filter((o) => own.has(o.value)).map((o) => ({ ...o, group: "この仕入先の材料" })),
    ...options.filter((o) => !own.has(o.value)).map((o) => ({ ...o, group: `その他の材料（${o.group}）` })),
  ];
}
