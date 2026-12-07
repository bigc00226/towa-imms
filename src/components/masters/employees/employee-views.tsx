"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { DescriptionList, RecordNotFound } from "@/components/common/detail-parts";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { formatDuration, workMinutes } from "@/lib/calculations/time";
import { formatDate, formatDateShort, formatNumber, formatYen } from "@/lib/formatting";
import { STEP_STATUS } from "@/lib/status";
import { assignedSteps, employeeMonth, recentWorkRecords } from "@/selectors/masters";
import { useDb, useToday } from "@/stores/db-store";
import type { Employee } from "@/types/masters";
import { MasterDetailShell } from "../master-detail-shell";
import { MASTER_META } from "../master-config";
import { nameById } from "../options";
import { EmployeeForm } from "./employee-form";

const META = MASTER_META.employees;

function useEmployeeFromUrl(): Employee | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.employees.find((e) => e.id === id));
}

export function EmployeeNewView() {
  return (
    <>
      <PageHeader title="社員の新規登録" description="必須の項目を入力して「登録する」を押してください。社員番号は次の番号を入れてあります。" />
      <EmployeeForm />
    </>
  );
}

export function EmployeeEditView() {
  const employee = useEmployeeFromUrl();
  useBreadcrumbLabel(employee?.name);
  if (!employee) {
    return (
      <>
        <PageHeader title="社員の編集" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="社員の編集" description={`${employee.code} ${employee.name}`} />
      <EmployeeForm employee={employee} />
    </>
  );
}

export function EmployeeDetailView() {
  const employee = useEmployeeFromUrl();
  if (!employee) {
    return (
      <>
        <PageHeader title="社員詳細" />
        <RecordNotFound listHref={META.href} listLabel={META.title} noun={META.noun} />
      </>
    );
  }
  return <EmployeeDetail employee={employee} />;
}

const hours = (minutes: number) => `${formatNumber(minutes / 60, 1)}時間`;

function EmployeeDetail({ employee }: { employee: Employee }) {
  const today = useToday();
  const month = useDb((db) => employeeMonth(db, employee.id, today));
  const db = useDb((d) => d);
  const steps = assignedSteps(db, employee.id);
  const records = recentWorkRecords(db, employee.id, 15);
  const customers = db.customers.filter((c) => c.salesRepId === employee.id);
  const isCurrentUser = db.settings.currentUserId === employee.id;
  const scheduled = workMinutes(employee.workStart, employee.workEnd, employee.breakMinutes);
  const productNameOfOrder = (orderId: string) => {
    const order = db.productionOrders.find((o) => o.id === orderId);
    return order ? nameById(db.products, order.productId) : "";
  };

  return (
    <MasterDetailShell
      collection="employees"
      item={employee}
      subtitle={
        <span>
          {employee.kana}・{nameById(db.departments, employee.departmentId)}
          {employee.position && `・${employee.position}`}
          {isCurrentUser && "・操作中のユーザー"}
        </span>
      }
      stats={
        <StatGrid>
          <Stat label="今月の出勤" value={`${month.workDays}日`} note={month.paidLeaveDays > 0 ? `有給休暇 ${month.paidLeaveDays}日` : "今月1日から今日まで"} />
          <Stat label="今月の実働" value={hours(month.workMinutes)} note="勤怠の出退勤から計算" />
          <Stat label="今月の残業" value={hours(month.overtimeMinutes)} tone={month.overtimeMinutes > 45 * 60 ? "warning" : "default"} note={month.overtimeMinutes > 45 * 60 ? "月45時間を超えています" : "1日8時間を超えた分"} />
          <Stat label="今月の作業工数" value={hours(month.recordMinutes)} note={month.workMinutes > 0 ? `実働に対する割合 ${formatNumber((month.recordMinutes / month.workMinutes) * 100, 0)}%` : "作業実績の合計"} />
        </StatGrid>
      }
      info={
        <DescriptionList
          items={[
            { label: "氏名", value: `${employee.name}（${employee.kana}）` },
            { label: "部門", value: nameById(db.departments, employee.departmentId) },
            { label: "役職", value: employee.position },
            { label: "雇用区分", value: employee.employmentType },
            { label: "入社日", value: <span className="num">{formatDate(employee.hireDate)}</span> },
            {
              label: "メールアドレス",
              value: employee.email ? (
                <a href={`mailto:${employee.email}`} className="text-primary hover:underline">
                  {employee.email}
                </a>
              ) : (
                ""
              ),
            },
            { label: "内線", value: <span className="num">{employee.extension}</span> },
            {
              label: "所定勤務",
              value: (
                <span className="num">
                  {employee.workStart}〜{employee.workEnd}（休憩{employee.breakMinutes}分・所定{formatDuration(scheduled)}）
                </span>
              ),
            },
            { label: "工数単価", value: <span className="num">{formatYen(employee.hourlyCost)}/時間</span> },
            {
              label: "担当している顧客",
              value: customers.length ? (
                <span className="flex flex-wrap gap-x-2">
                  {customers.map((c) => (
                    <Link key={c.id} href={`/masters/customers/${c.id}`} className="text-primary hover:underline">
                      {c.shortName || c.name}
                    </Link>
                  ))}
                </span>
              ) : (
                ""
              ),
              wide: true,
            },
          ]}
        />
      }
      tabs={[
        {
          value: "work",
          label: `作業（担当中 ${steps.length}工程）`,
          content: (
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title="担当中の工程" description="生産指示で作業者に割り当てられ、まだ完了していない工程">
                <RelatedTable
                  rows={steps}
                  limit={20}
                  getKey={(r) => r.step.id}
                  href={(r) => `/production/${r.order.id}`}
                  empty="担当中の工程はありません"
                  columns={[
                    { header: "生産指示", cell: (r) => <span className="num font-medium">{r.order.number}</span> },
                    { header: "製品", cell: (r) => <span className="line-clamp-1">{nameById(db.products, r.order.productId)}</span>, hideBelow: "md" },
                    { header: "工程", cell: (r) => nameById(db.processes, r.step.processId) },
                    { header: "予定", cell: (r) => <span className="num">{formatDateShort(r.step.plannedStart.slice(0, 10))}</span> },
                    { header: "状態", cell: (r) => <StatusBadge status={STEP_STATUS[r.step.status]} /> },
                  ]}
                />
              </Panel>
              <Panel title="最近の作業実績">
                <RelatedTable
                  rows={records}
                  limit={15}
                  getKey={(r) => r.id}
                  href={(r) => `/production/${r.productionOrderId}`}
                  empty="作業実績はまだありません"
                  moreHref={`/work-records?employee=${employee.id}`}
                  columns={[
                    { header: "日付", cell: (r) => <span className="num">{formatDateShort(r.date)}</span> },
                    { header: "工程", cell: (r) => nameById(db.processes, r.processId) },
                    { header: "製品", cell: (r) => <span className="line-clamp-1">{productNameOfOrder(r.productionOrderId)}</span>, hideBelow: "md" },
                    { header: "時間", cell: (r) => <span className="num">{r.startTime}〜{r.endTime}</span>, hideBelow: "sm" },
                    { header: "工数", cell: (r) => formatDuration(r.workMinutes), align: "right" },
                    { header: "良品", cell: (r) => formatNumber(r.goodQty), align: "right" },
                  ]}
                />
              </Panel>
            </div>
          ),
        },
      ]}
    />
  );
}
