"use client";

import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { DateField, NumberField, SelectField, SwitchField, TextField, TimeField } from "@/components/forms/form-fields";
import { FormActions, FormSection } from "@/components/forms/form-layout";
import { formatDuration, isValidTime, workMinutes } from "@/lib/calculations/time";
import { nextMasterCode } from "@/lib/numbering/master-code";
import { employeeSchema, type EmployeeInput } from "@/lib/validation/masters";
import { useDbStore, useToday } from "@/stores/db-store";
import { EMPLOYMENT_TYPES, type Employee } from "@/types/masters";
import { MASTER_META } from "../master-config";
import { departmentOptions } from "../options";
import { useMasterForm } from "../use-master-form";

const META = MASTER_META.employees;

function toInput(e: Employee): EmployeeInput {
  return {
    code: e.code,
    name: e.name,
    kana: e.kana,
    departmentId: e.departmentId,
    position: e.position,
    employmentType: e.employmentType,
    hireDate: e.hireDate,
    email: e.email,
    extension: e.extension,
    hourlyCost: e.hourlyCost,
    workStart: e.workStart,
    workEnd: e.workEnd,
    breakMinutes: e.breakMinutes,
    active: e.active,
  };
}

function emptyInput(today: string): EmployeeInput {
  const db = useDbStore.getState().db;
  return {
    code: nextMasterCode(
      db.employees.map((e) => e.code),
      META.codeFallback!,
    ),
    name: "",
    kana: "",
    departmentId: "",
    position: "",
    employmentType: "正社員",
    hireDate: today,
    email: "",
    extension: "",
    hourlyCost: null,
    workStart: "08:30",
    workEnd: "17:30",
    breakMinutes: 60,
    active: true,
  };
}

export function EmployeeForm({ employee }: { employee?: Employee }) {
  const router = useRouter();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const { form, submit, submitting, dirty } = useMasterForm({
    collection: "employees",
    schema: employeeSchema,
    defaultValues: employee ? toInput(employee) : emptyInput(today),
    id: employee?.id,
    nameOf: (v) => v.name,
    onSaved: (id) => router.push(`${META.href}/${id}`),
  });
  const control = form.control;
  const [start, end, rest] = useWatch({ control, name: ["workStart", "workEnd", "breakMinutes"] });
  const scheduled = isValidTime(start ?? "") && isValidTime(end ?? "") && typeof rest === "number" ? workMinutes(start, end, rest) : null;
  const isCurrentUser = employee && db.settings.currentUserId === employee.id;

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="基本情報">
        <TextField control={control} name="code" label="社員番号" required inputClassName="num" maxLength={10} description="重複はできません" />
        <TextField control={control} name="name" label="氏名" required placeholder="例：山田 太郎" description="姓と名の間に空白を入れてください" />
        <TextField control={control} name="kana" label="フリガナ" required placeholder="ヤマダ タロウ" />
        <SelectField control={control} name="departmentId" label="部門" required options={departmentOptions(db, undefined, employee?.departmentId)} />
        <TextField control={control} name="position" label="役職" placeholder="例：主任" />
        <SelectField control={control} name="employmentType" label="雇用区分" required options={EMPLOYMENT_TYPES.map((t) => ({ value: t, label: t }))} />
        <DateField control={control} name="hireDate" label="入社日" required />
        <SwitchField
          control={control}
          name="active"
          label="状態"
          onLabel="在籍"
          offLabel="無効（退職など）"
          disabled={Boolean(isCurrentUser)}
          description={isCurrentUser ? "操作中のユーザーは無効にできません" : "無効にすると、担当者や作業者として選べなくなります"}
        />
      </FormSection>

      <FormSection title="連絡先">
        <TextField control={control} name="email" label="メールアドレス" type="email" className="lg:col-span-2" />
        <TextField control={control} name="extension" label="内線" inputMode="numeric" inputClassName="num" maxLength={10} />
      </FormSection>

      <FormSection title="所定勤務・工数単価" description="勤怠の遅刻・早退・残業の判定と、作業工数の原価計算に使います" columns={4}>
        <TimeField control={control} name="workStart" label="始業時刻" required />
        <TimeField control={control} name="workEnd" label="終業時刻" required />
        <NumberField
          control={control}
          name="breakMinutes"
          label="休憩時間"
          required
          suffix="分"
          maxDecimals={0}
          description={scheduled !== null && scheduled > 0 ? `所定労働時間 ${formatDuration(scheduled)}` : undefined}
        />
        <NumberField control={control} name="hourlyCost" label="工数単価" required suffix="円/時" maxDecimals={0} description="作業1時間あたりの人件費" />
      </FormSection>

      <FormActions dirty={dirty} submitting={submitting} cancelHref={employee ? `${META.href}/${employee.id}` : META.href} submitLabel={employee ? "更新する" : "登録する"} />
    </form>
  );
}
