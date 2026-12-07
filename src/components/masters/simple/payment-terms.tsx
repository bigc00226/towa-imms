"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Wand2 } from "lucide-react";
import { useWatch } from "react-hook-form";
import type { DataTableColumn } from "@/components/common/data-table";
import { ACTIVE_OPTIONS, ALL, FilterSelect, matchActive } from "@/components/common/filter-select";
import { RelatedTable } from "@/components/common/related-table";
import { Panel } from "@/components/dashboard/panel";
import { SelectField, SwitchField, TextField } from "@/components/forms/form-fields";
import { Button } from "@/components/ui/button";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { closingDateFor, dueDateFor } from "@/lib/calculations/payment-terms";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { formatDate } from "@/lib/formatting";
import { paymentTermSchema, type PaymentTermInput } from "@/lib/validation/masters";
import { suggestPaymentTermName } from "@/services/masters";
import { useDb, useDbStore, useToday } from "@/stores/db-store";
import { PAYMENT_METHODS, type PaymentTerm } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { useMasterForm } from "../use-master-form";
import { countBy, DAY_OPTIONS, dayLabel, PAYMENT_MONTH_LABEL } from "./labels";
import { MasterFormDialog } from "./master-form-dialog";
import { SimpleMasterPage, type SimpleMasterFormProps } from "./simple-master-page";

const META = MASTER_META.paymentTerms;

const paymentLabel = (t: Pick<PaymentTerm, "paymentMonthOffset" | "paymentDay">) => `${PAYMENT_MONTH_LABEL[t.paymentMonthOffset] ?? `${t.paymentMonthOffset}か月後`}${dayLabel(t.paymentDay)}`;

export function PaymentTermMasterPage() {
  const today = useToday();
  const terms = useDb((db) => db.paymentTerms);
  const customers = useDb((db) => db.customers);
  const suppliers = useDb((db) => db.suppliers);
  const { values, set, clear, filtered } = useUrlFilters({ status: ALL, method: ALL });
  const customerCount = useMemo(() => countBy(customers, (c) => c.paymentTermId), [customers]);
  const supplierCount = useMemo(() => countBy(suppliers, (s) => s.paymentTermId), [suppliers]);
  const rows = useMemo(() => terms.filter((t) => matchActive(t.active, values.status) && (values.method === ALL || t.method === values.method)), [terms, values]);

  const columns: DataTableColumn<PaymentTerm>[] = [
    { id: "code", header: "コード", cell: (t) => <span className="num font-medium">{t.code}</span>, sortValue: (t) => t.code, className: "w-24" },
    { id: "name", header: "名称", cell: (t) => <span className="font-medium">{t.name}</span>, sortValue: (t) => t.name },
    { id: "closing", header: "締日", cell: (t) => dayLabel(t.closingDay), sortValue: (t) => t.closingDay, hideBelow: "sm", csv: (t) => dayLabel(t.closingDay) },
    { id: "payment", header: "支払", cell: (t) => paymentLabel(t), sortValue: (t) => t.paymentMonthOffset * 100 + t.paymentDay, hideBelow: "sm", csv: (t) => paymentLabel(t) },
    { id: "method", header: "支払方法", cell: (t) => t.method, sortValue: (t) => PAYMENT_METHODS.indexOf(t.method), hideBelow: "md" },
    { id: "customers", header: "顧客", align: "right", cell: (t) => (customerCount.get(t.id) ? `${customerCount.get(t.id)}社` : "—"), sortValue: (t) => customerCount.get(t.id) ?? 0, hideBelow: "lg", csvHeader: "顧客数", csv: (t) => customerCount.get(t.id) ?? 0 },
    { id: "suppliers", header: "仕入先", align: "right", cell: (t) => (supplierCount.get(t.id) ? `${supplierCount.get(t.id)}社` : "—"), sortValue: (t) => supplierCount.get(t.id) ?? 0, hideBelow: "lg", csvHeader: "仕入先数", csv: (t) => supplierCount.get(t.id) ?? 0 },
  ];

  return (
    <SimpleMasterPage
      collection="paymentTerms"
      all={terms}
      rows={rows}
      columns={columns}
      searchText={(t) => `${t.code} ${t.name} ${t.method}`}
      searchPlaceholder="コード・名称・支払方法"
      filters={
        <>
          <FilterSelect label="状態" value={values.status} onChange={(v) => set("status", v)} options={ACTIVE_OPTIONS} />
          <FilterSelect label="支払方法" value={values.method} onChange={(v) => set("method", v)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} />
        </>
      }
      filtered={filtered}
      onClearFilters={clear}
      unit="件"
      details={(t) => {
        const closing = closingDateFor(today, t.closingDay);
        return {
          items: [
            { label: "名称", value: t.name },
            { label: "支払方法", value: t.method },
            { label: "締日", value: dayLabel(t.closingDay) },
            { label: "支払", value: paymentLabel(t) },
            {
              label: "支払期限の例",
              value: (
                <span className="num">
                  今日（{formatDate(today)}）の取引 → {formatDate(closing)}締め → 支払期限 {formatDate(dueDateFor(closing, t))}
                </span>
              ),
              wide: true,
            },
          ],
          extra: <PaymentTermPartners term={t} />,
        };
      }}
      Form={PaymentTermForm}
    />
  );
}

function PaymentTermPartners({ term }: { term: PaymentTerm }) {
  const customers = useDb((db) => db.customers);
  const suppliers = useDb((db) => db.suppliers);
  const rows = [
    ...customers.filter((c) => c.paymentTermId === term.id).map((c) => ({ id: c.id, kind: "顧客", code: c.code, name: c.name, href: `/masters/customers/${c.id}` })),
    ...suppliers.filter((s) => s.paymentTermId === term.id).map((s) => ({ id: s.id, kind: "仕入先", code: s.code, name: s.name, href: `/masters/suppliers/${s.id}` })),
  ];
  return (
    <Panel title={`この条件の取引先（${rows.length}社）`}>
      <RelatedTable
        rows={rows}
        limit={10}
        getKey={(r) => r.id}
        href={(r) => r.href}
        empty="この支払条件の取引先はありません"
        moreHref={`/masters/customers?term=${term.id}`}
        moreLabel="顧客マスタで見る"
        columns={[
          { header: "区分", cell: (r) => r.kind },
          { header: "コード", cell: (r) => <span className="num">{r.code}</span> },
          { header: "名称", cell: (r) => <span className="line-clamp-1">{r.name}</span> },
        ]}
      />
    </Panel>
  );
}

function toInput(t: PaymentTerm): PaymentTermInput {
  return { code: t.code, name: t.name, closingDay: t.closingDay, paymentMonthOffset: t.paymentMonthOffset, paymentDay: t.paymentDay, method: t.method, active: t.active };
}

function PaymentTermForm({ item, onClose, onSaved }: SimpleMasterFormProps<PaymentTerm>) {
  const [defaults] = useState<PaymentTermInput>(() => {
    if (item) return toInput(item);
    const db = useDbStore.getState().db;
    const base = { closingDay: 99, paymentMonthOffset: 1, paymentDay: 99, method: "銀行振込" as const };
    return {
      code: nextMasterCode(
        db.paymentTerms.map((t) => t.code),
        META.codeFallback!,
      ),
      name: suggestPaymentTermName(base),
      ...base,
      active: true,
    };
  });
  const { form, submit, submitting, dirty } = useMasterForm({ collection: "paymentTerms", schema: paymentTermSchema, defaultValues: defaults, id: item?.id, nameOf: (v) => v.name, onSaved });
  const control = form.control;
  const [closingDay, paymentMonthOffset, paymentDay, method] = useWatch({ control, name: ["closingDay", "paymentMonthOffset", "paymentDay", "method"] });
  const complete = typeof closingDay === "number" && typeof paymentMonthOffset === "number" && typeof paymentDay === "number" && Boolean(method);
  const suggestion = complete ? suggestPaymentTermName({ closingDay, paymentMonthOffset, paymentDay, method }) : "";

  // 名称が空か、前回の自動の名称のままなら、条件に合わせて名称も変える
  const lastSuggestion = useRef(complete ? suggestion : "");
  useEffect(() => {
    if (!suggestion) return;
    const name = form.getValues("name");
    if (!name || name === lastSuggestion.current) form.setValue("name", suggestion, { shouldDirty: true, shouldValidate: Boolean(name) });
    lastSuggestion.current = suggestion;
  }, [suggestion, form]);

  return (
    <MasterFormDialog open onClose={onClose} title={item ? "支払条件の編集" : "支払条件の新規登録"} dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel={item ? "更新する" : "登録する"}>
      <TextField control={control} name="code" label="コード" required inputClassName="num uppercase" maxLength={10} description="半角英数字。重複はできません" />
      <SelectField control={control} name="method" label="支払方法" required options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} />
      <SelectField control={control} name="closingDay" label="締日" required numeric options={DAY_OPTIONS} />
      <div className="grid grid-cols-2 gap-2">
        <SelectField control={control} name="paymentMonthOffset" label="支払月" required numeric options={PAYMENT_MONTH_LABEL.map((l, i) => ({ value: String(i), label: l }))} />
        <SelectField control={control} name="paymentDay" label="支払日" required numeric options={DAY_OPTIONS} />
      </div>
      <TextField
        control={control}
        name="name"
        label="名称"
        required
        className="sm:col-span-2"
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            締日・支払日・支払方法を変えると自動で入れ直します（手で書き換えた名称はそのまま）。
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={!suggestion} onClick={() => form.setValue("name", suggestion, { shouldDirty: true, shouldValidate: true })}>
              <Wand2 className="size-3" />
              条件から入れる
            </Button>
          </span>
        }
      />
      <SwitchField control={control} name="active" label="状態" description="無効にすると、顧客・仕入先の支払条件として選べなくなります" />
    </MasterFormDialog>
  );
}
