"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Play, Square, X } from "lucide-react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { Panel } from "@/components/dashboard/panel";
import { FormDialog } from "@/components/forms/form-dialog";
import { ComboboxField, DateField, NumberField, SelectField, TextField, TimeField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { PageHeader } from "@/components/layout/page-header";
import { employeeOptions, nameById } from "@/components/masters/options";
import { num } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { formatDuration, hmToMinutes, isValidTime, workMinutes } from "@/lib/calculations/time";
import { toLocalDateTime } from "@/lib/dates";
import { formatDate, formatNumber } from "@/lib/formatting";
import { finishWorkSchema, startWorkSchema, workRecordSchema, type FinishWorkFormValues, type StartWorkFormValues, type WorkRecordFormValues } from "@/lib/validation/production";
import { progressOfStep, stepActualsOf } from "@/selectors/production";
import { cancelWorkSession, finishWork, registerWorkRecord, startWork } from "@/services/work";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { WorkSession } from "@/types/transactions";
import { defaultStepId, lunchBreakMinutes, StepContext, workOrderOptions, workStepOptions } from "./work-parts";

function currentEmployee(db: Database): ID {
  return db.employees.find((e) => e.id === db.settings.currentUserId && e.active)?.id ?? "";
}

/** 経過時間の表示を更新するための今の時刻（30秒ごと） */
function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function WorkEntryView() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("production") ? "manual" : "clock";
  const { values, set } = useUrlFilters({ tab: initialTab });
  return (
    <>
      <PageHeader
        title="作業実績入力"
        description="現場では「作業開始・終了」で開始と終了を押すだけで、時刻が記録されます。後からまとめて入れるときは「実績を手入力」を使ってください。登録した実績は工程と生産指示の進捗にすぐ反映されます。"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/work-records">作業実績一覧</Link>
          </Button>
        }
      />
      <Tabs value={values.tab} onValueChange={(v) => set("tab", v)}>
        <TabsList>
          <TabsTrigger value="clock">作業開始・終了</TabsTrigger>
          <TabsTrigger value="manual">実績を手入力</TabsTrigger>
        </TabsList>
        <TabsContent value="clock" className="mt-4">
          <ClockPanel />
        </TabsContent>
        <TabsContent value="manual" className="mt-4">
          <ManualEntry presetOrder={searchParams.get("production")} presetStep={searchParams.get("step")} />
        </TabsContent>
      </Tabs>
    </>
  );
}

/* ───────── 作業開始・終了 ───────── */

function ClockPanel() {
  const db = useDbStore((s) => s.db);
  const sessions = db.workSessions;
  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <StartWorkForm />
      <Panel title={`作業中（${sessions.length}人）`} description="作業を終えたら「終了」を押して、良品数・不良数を入れてください" className="lg:col-span-3">
        {sessions.length === 0 ? (
          <EmptyState compact title="作業中の人はいません" description="「作業を開始する」で作業者・生産指示・工程を選んで始めてください。" />
        ) : (
          <ActiveSessions sessions={sessions} />
        )}
      </Panel>
    </div>
  );
}

function StartWorkForm() {
  const run = useRun();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<StartWorkFormValues>(() => ({ employeeId: currentEmployee(useDbStore.getState().db), productionOrderId: "", stepId: "" }));
  const { form, submitting, handle } = useDocumentForm({ schema: startWorkSchema, defaultValues: defaults, warnUnsaved: false });
  const [orderId, stepId] = useWatch({ control: form.control, name: ["productionOrderId", "stepId"] });
  const order = db.productionOrders.find((o) => o.id === orderId);
  const orderOptions = useMemo(() => workOrderOptions(db), [db]);
  const stepOptions = useMemo(() => workStepOptions(db, order), [db, order]);

  const submit = handle((values) => {
    const result = run(startWork, values);
    if (!applyRunResult(form, result)) return false;
    const step = order?.steps.find((s) => s.id === values.stepId);
    toast.success(`${nameById(db.employees, values.employeeId)} さんの作業を開始しました（${order?.number} ${nameById(db.processes, step?.processId)}）`);
    form.reset({ employeeId: "", productionOrderId: "", stepId: "" });
    // 続けて別の人の作業を始められるよう、入力欄を空に戻す（保存済みの扱いにはしない）
    return false;
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border bg-card p-4 lg:col-span-2" aria-label="作業を開始する">
      <div>
        <h2 className="text-sm font-semibold">作業を開始する</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">開始時刻は「開始」を押した時刻になります</p>
      </div>
      <ComboboxField control={form.control} name="employeeId" label="作業者" required options={employeeOptions(db)} placeholder="作業者を選んでください" />
      <ComboboxField
        control={form.control}
        name="productionOrderId"
        label="生産指示"
        required
        options={orderOptions}
        placeholder="生産指示を選んでください"
        onValueChange={(v) => form.setValue("stepId", defaultStepId(db.productionOrders.find((o) => o.id === v)), { shouldValidate: form.formState.isSubmitted })}
      />
      <SelectField control={form.control} name="stepId" label="工程" required options={stepOptions} placeholder={order ? "工程を選んでください" : "先に生産指示を選んでください"} disabled={!order} />
      <StepContext db={db} order={order} stepId={stepId} />
      <Button type="submit" className="w-full" disabled={submitting}>
        <Play className="size-4" />
        開始
      </Button>
    </form>
  );
}

function ActiveSessions({ sessions }: { sessions: WorkSession[] }) {
  const run = useRun();
  const confirm = useConfirm();
  const db = useDbStore((s) => s.db);
  const now = useNow();
  const nowText = toLocalDateTime(now);
  const [finishing, setFinishing] = useState<WorkSession | null>(null);

  const cancel = async (s: WorkSession) => {
    const name = nameById(db.employees, s.employeeId);
    const ok = await confirm({
      title: `${name} さんの作業を取り消しますか？`,
      description: "開始の記録を消します。作業実績は登録されません。押し間違えたときに使ってください。",
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (!ok) return;
    const result = run(cancelWorkSession, { sessionId: s.id });
    if (result.ok) toast.success(`${name} さんの作業開始を取り消しました`);
    else toast.error(result.error);
  };

  const sorted = [...sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return (
    <>
      <ul className="divide-y">
        {sorted.map((s) => {
          const order = db.productionOrders.find((o) => o.id === s.productionOrderId);
          const step = order?.steps.find((x) => x.id === s.stepId);
          const sameDay = s.startedAt.slice(0, 10) === nowText.slice(0, 10);
          const elapsed = sameDay ? Math.max(0, hmToMinutes(nowText.slice(11, 16)) - hmToMinutes(s.startedAt.slice(11, 16))) : null;
          const name = nameById(db.employees, s.employeeId);
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{name}</p>
                <p className="text-xs text-muted-foreground">
                  {order ? (
                    <Link href={`/production/${order.id}`} className="num hover:text-primary hover:underline">
                      {order.number}
                    </Link>
                  ) : null}
                  {"　"}
                  {step ? `${step.seq} ${nameById(db.processes, step.processId)}` : ""}・{nameById(db.products, order?.productId)}
                </p>
              </div>
              <div className="num text-right text-sm">
                <p>{s.startedAt.slice(11, 16)} 開始</p>
                <p className={sameDay ? "text-xs text-muted-foreground" : "text-xs font-medium text-red-700"}>{sameDay ? `経過 ${formatDuration(elapsed ?? 0)}` : `${formatDate(s.startedAt.slice(0, 10))} から（日をまたいでいます）`}</p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" onClick={() => setFinishing(s)} disabled={!sameDay} title={sameDay ? undefined : "日をまたいだ作業は終了できません。取り消して、実績を手入力してください"} aria-label={`${name} さんの作業を終了`}>
                  <Square className="size-3.5" />
                  終了
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void cancel(s)} aria-label={`${name} さんの作業開始を取り消す`}>
                  <X className="size-3.5" />
                  取消
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {finishing && <FinishWorkDialog session={finishing} onClose={() => setFinishing(null)} />}
    </>
  );
}

function FinishWorkDialog({ session, onClose }: { session: WorkSession; onClose: () => void }) {
  const run = useRun();
  const db = useDbStore((s) => s.db);
  const order = db.productionOrders.find((o) => o.id === session.productionOrderId);
  const step = order?.steps.find((s) => s.id === session.stepId);
  const name = nameById(db.employees, session.employeeId);
  const now = useNow();
  const endText = toLocalDateTime(now).slice(11, 16);
  const startText = session.startedAt.slice(11, 16);
  const [defaults] = useState<FinishWorkFormValues>(() => ({
    sessionId: session.id,
    breakMinutes: lunchBreakMinutes(startText, toLocalDateTime(new Date()).slice(11, 16)),
    goodQty: null,
    defectQty: 0,
    memo: "",
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: finishWorkSchema, defaultValues: defaults, warnUnsaved: false });
  const rest = num(useWatch({ control: form.control, name: "breakMinutes" }));
  const minutes = hmToMinutes(endText) > hmToMinutes(startText) ? workMinutes(startText, endText, rest) : 0;

  const submit = handle((values) => {
    const result = run(finishWork, values);
    if (!applyRunResult(form, result)) return false;
    const db2 = useDbStore.getState().db;
    const number = db2.workRecords.find((r) => r.id === result.value)?.number ?? "";
    const updated = db2.productionOrders.find((o) => o.id === session.productionOrderId)?.steps.find((s) => s.id === session.stepId);
    const progress = updated ? progressOfStep(updated, stepActualsOf(db2, updated.id)) : 0;
    toast.success(`${name} さんの作業実績 ${number} を登録しました（${nameById(db2.processes, updated?.processId)} の進捗 ${Math.round(progress * 100)}%）`);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title={`${name} さんの作業を終了する`}
      description={`${order?.number ?? ""} ${step ? `${step.seq} ${nameById(db.processes, step.processId)}` : ""}。${startText} 開始〜${endText} 終了（実作業 ${formatDuration(minutes)}）`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="終了して実績を登録"
      size="wide"
    >
      <StepContext db={db} order={order} stepId={session.stepId} className="sm:col-span-2" />
      <NumberField control={form.control} name="goodQty" label="良品数" required maxDecimals={0} />
      <NumberField control={form.control} name="defectQty" label="不良数" required maxDecimals={0} />
      <NumberField control={form.control} name="breakMinutes" label="休憩時間" required suffix="分" maxDecimals={0} description="昼休み（12:00〜13:00）と重なる分を入れてあります" />
      <TextField control={form.control} name="memo" label="作業メモ" maxLength={200} placeholder="例：外径寸法 NG 2個（工具摩耗）" />
    </FormDialog>
  );
}

/* ───────── 実績を手入力 ───────── */

function ManualEntry({ presetOrder, presetStep }: { presetOrder: string | null; presetStep: string | null }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [defaults] = useState<WorkRecordFormValues>(() => {
    const current = useDbStore.getState().db;
    const order = current.productionOrders.find((o) => o.id === presetOrder && (o.status === "released" || o.status === "in_progress"));
    const step = order?.steps.find((s) => s.id === presetStep && s.status !== "completed" && s.status !== "on_hold");
    return {
      date: today,
      employeeId: currentEmployee(current),
      productionOrderId: order?.id ?? "",
      stepId: step?.id ?? defaultStepId(order),
      startTime: "08:30",
      endTime: "",
      breakMinutes: 0,
      goodQty: null,
      defectQty: 0,
      memo: "",
    };
  });
  const { form, submitting, handle } = useDocumentForm({ schema: workRecordSchema, defaultValues: defaults, warnUnsaved: false });
  const [orderId, stepId, date, employeeId, start, end, rest] = useWatch({ control: form.control, name: ["productionOrderId", "stepId", "date", "employeeId", "startTime", "endTime", "breakMinutes"] });
  const order = db.productionOrders.find((o) => o.id === orderId);
  const orderOptions = useMemo(() => workOrderOptions(db), [db]);
  const stepOptions = useMemo(() => workStepOptions(db, order), [db, order]);
  const minutes = isValidTime(start ?? "") && isValidTime(end ?? "") ? workMinutes(start, end, num(rest)) : 0;

  const onTimeChange = () => {
    const s = form.getValues("startTime");
    const e = form.getValues("endTime");
    if (isValidTime(s) && isValidTime(e)) form.setValue("breakMinutes", lunchBreakMinutes(s, e), { shouldDirty: true });
  };

  const submit = handle((values) => {
    const result = run(registerWorkRecord, values);
    if (!applyRunResult(form, result)) return false;
    const after = useDbStore.getState().db;
    const number = after.workRecords.find((r) => r.id === result.value)?.number ?? "";
    const updated = after.productionOrders.find((o) => o.id === values.productionOrderId);
    const step = updated?.steps.find((s) => s.id === values.stepId);
    const progress = step ? progressOfStep(step, stepActualsOf(after, step.id)) : 0;
    toast.success(`作業実績 ${number} を登録しました（${nameById(after.processes, step?.processId)} の進捗 ${Math.round(progress * 100)}%${step?.status === "completed" ? "・工程完了" : ""}）`);
    // 続けて入力できるよう、作業日・作業者・生産指示は残し、開始時刻を今の終了時刻にする
    const stillOpen = updated && (updated.status === "released" || updated.status === "in_progress");
    form.reset({
      ...values,
      productionOrderId: stillOpen ? values.productionOrderId : "",
      stepId: stillOpen ? defaultStepId(updated) : "",
      startTime: values.endTime,
      endTime: "",
      breakMinutes: 0,
      goodQty: null,
      defectQty: 0,
      memo: "",
    });
    return false;
  });

  return (
    <div className="grid gap-4 xl:grid-cols-5">
      <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border bg-card p-4 xl:col-span-3" aria-label="作業実績を手入力する">
        <div>
          <h2 className="text-sm font-semibold">作業実績を登録する</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">良品＋不良は、前の工程の良品数（最初の工程は生産数量）までです。同じ人の時間帯が重なる実績は登録できません。</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField control={form.control} name="date" label="作業日" required max={today} />
          <ComboboxField control={form.control} name="employeeId" label="作業者" required options={employeeOptions(db)} placeholder="作業者を選んでください" />
          <ComboboxField
            control={form.control}
            name="productionOrderId"
            label="生産指示"
            required
            options={orderOptions}
            placeholder="生産指示を選んでください"
            onValueChange={(v) => form.setValue("stepId", defaultStepId(db.productionOrders.find((o) => o.id === v)), { shouldValidate: form.formState.isSubmitted })}
          />
          <SelectField control={form.control} name="stepId" label="工程" required options={stepOptions} placeholder={order ? "工程を選んでください" : "先に生産指示を選んでください"} disabled={!order} />
          <StepContext db={db} order={order} stepId={stepId} className="sm:col-span-2" />
          <div className="grid grid-cols-2 gap-3">
            <div onBlur={onTimeChange}>
              <TimeField control={form.control} name="startTime" label="開始時刻" required />
            </div>
            <div onBlur={onTimeChange}>
              <TimeField control={form.control} name="endTime" label="終了時刻" required />
            </div>
          </div>
          <NumberField control={form.control} name="breakMinutes" label="休憩時間" required suffix="分" maxDecimals={0} description={`実作業 ${formatDuration(minutes)}（時間:分）。昼休みと重なる分は自動で入ります`} />
          <NumberField control={form.control} name="goodQty" label="良品数" required maxDecimals={0} />
          <NumberField control={form.control} name="defectQty" label="不良数" required maxDecimals={0} />
          <TextField control={form.control} name="memo" label="作業メモ" maxLength={200} className="sm:col-span-2" placeholder="例：外径寸法 NG 2個（工具摩耗）・段取りのみ" />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={submitting}>
            登録する
          </Button>
        </div>
      </form>
      <DayRecords db={db} date={date} employeeId={employeeId} />
    </div>
  );
}

/** 選んだ作業者・作業日の実績（時間帯の重なりを避けるための確認用） */
function DayRecords({ db, date, employeeId }: { db: Database; date: string; employeeId: string }) {
  const records = useMemo(
    () => db.workRecords.filter((r) => r.date === date && r.employeeId === employeeId).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [db.workRecords, date, employeeId],
  );
  const total = records.reduce((s, r) => s + r.workMinutes, 0);
  const name = nameById(db.employees, employeeId);
  return (
    <Panel
      title={name ? `${name} さんの ${formatDate(date, "M月d日")} の実績` : "その日の実績"}
      description={records.length ? `${records.length}件・実作業 ${formatDuration(total)}` : undefined}
      className="xl:col-span-2 xl:self-start"
      href={employeeId ? `/work-records?employee=${employeeId}&period=custom&from=${date}&to=${date}` : undefined}
      hrefLabel="一覧で見る"
    >
      {!employeeId ? (
        <EmptyState compact title="作業者を選ぶと、その日の実績を表示します" />
      ) : records.length === 0 ? (
        <EmptyState compact title="この日の実績はまだありません" />
      ) : (
        <ul className="divide-y text-sm">
          {records.map((r) => {
            const order = db.productionOrders.find((o) => o.id === r.productionOrderId);
            return (
              <li key={r.id} className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 px-1 py-2">
                <span className="num text-xs text-muted-foreground">
                  {r.startTime}〜{r.endTime}
                </span>
                <span className="min-w-0 truncate">
                  <span className="num">{order?.number}</span> {nameById(db.processes, r.processId)}
                </span>
                <span className="num text-xs">
                  良 {formatNumber(r.goodQty)}
                  {r.defectQty > 0 && <span className="ml-1 text-red-700">不 {formatNumber(r.defectQty)}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
