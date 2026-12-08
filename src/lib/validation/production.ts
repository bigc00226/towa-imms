import { z } from "zod";
import { isValidTime } from "@/lib/calculations/time";
import { dateText, numberValue, optionalRefId, optionalText, refId, timeText } from "./common";

/**
 * 生産指示・作業実績の入力チェック。
 * 画面のフォームと業務処理（services/production.ts・services/work.ts）で同じ定義を使う。
 * 製品・工程・社員が有効か、受注の未手配数、工程の数量のつながりなどは業務処理で確かめる。
 */

export const MAX_STEPS = 20;
const MAX_PRODUCTION_QTY = 999_999;

/** 日時（YYYY-MM-DDTHH:mm） */
function dateTimeText(label: string) {
  return z
    .string({ error: `${label}を入力してください` })
    .min(1, `${label}を入力してください`)
    .refine((v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && isValidTime(v.slice(11, 16)) && !Number.isNaN(new Date(v).getTime()), `${label}は正しい日時で入力してください`);
}

/** 任意の日付（未入力は null） */
function optionalDateText(label: string) {
  return z
    .string()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00`).getTime())), `${label}は正しい日付で入力してください`);
}

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;

export const productionStepSchema = z.object({
  id: z.string().optional(),
  processId: refId("工程"),
  assigneeId: optionalRefId(),
  setupMinutes: numberValue("段取時間", { min: 0, max: 9_999, int: true }),
  minutesPerUnit: numberValue("1個あたりの時間", { min: 0, max: 9_999, decimals: 2 }),
  /** 省略すると開始予定日から就業時間に割り付ける */
  plannedStart: dateTimeText("開始予定日時").optional(),
  plannedEnd: dateTimeText("完了予定日時").optional(),
  note: optionalText("工程の指示事項", 100).optional(),
});

export const productionOrderSchema = z
  .object({
    salesOrderId: optionalRefId(),
    salesOrderLineId: optionalRefId(),
    productId: refId("製品"),
    quantity: numberValue("生産数量", { positive: true, int: true, max: MAX_PRODUCTION_QTY }),
    plannedStart: dateText("開始予定日"),
    plannedEnd: optionalDateText("完了予定日"),
    departmentId: refId("担当部署"),
    managerId: optionalRefId(),
    priority: z.enum(PRIORITIES, { error: "優先度を選んでください" }),
    note: optionalText("備考", 500),
    /** 省略すると製品の標準工程から作る */
    steps: z.array(productionStepSchema).min(1, "工程を1つ以上設定してください").max(MAX_STEPS, `工程は${MAX_STEPS}までです`).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.plannedEnd && v.plannedEnd < v.plannedStart) ctx.addIssue({ code: "custom", path: ["plannedEnd"], message: "完了予定日は開始予定日以降にしてください" });
    v.steps?.forEach((s, i) => {
      if (s.plannedStart && s.plannedEnd && s.plannedEnd < s.plannedStart) ctx.addIssue({ code: "custom", path: ["steps", i, "plannedEnd"], message: "完了予定日時は開始予定日時以降にしてください" });
    });
  });

export type ProductionOrderFormValues = z.input<typeof productionOrderSchema>;
export type ProductionOrderInput = z.output<typeof productionOrderSchema>;
export type ProductionStepInput = z.output<typeof productionStepSchema>;

/** 工程の担当・日程の変更（生産指示の詳細画面から1工程ずつ） */
export const stepAssignmentSchema = z
  .object({
    productionOrderId: refId("生産指示"),
    stepId: refId("工程"),
    assigneeId: optionalRefId(),
    plannedStart: dateTimeText("開始予定日時"),
    plannedEnd: dateTimeText("完了予定日時"),
    note: optionalText("工程の指示事項", 100),
  })
  .superRefine((v, ctx) => {
    if (v.plannedEnd < v.plannedStart) ctx.addIssue({ code: "custom", path: ["plannedEnd"], message: "完了予定日時は開始予定日時以降にしてください" });
  });

export type StepAssignmentFormValues = z.input<typeof stepAssignmentSchema>;
export type StepAssignmentInput = z.output<typeof stepAssignmentSchema>;

/** 完成品入庫 */
export const finishedGoodsSchema = z.object({
  productionOrderId: refId("生産指示"),
  quantity: numberValue("入庫数", { positive: true, int: true, max: MAX_PRODUCTION_QTY }),
  date: dateText("入庫日"),
  locationId: refId("入庫場所"),
});

export type FinishedGoodsFormValues = z.input<typeof finishedGoodsSchema>;
export type FinishedGoodsInput = z.output<typeof finishedGoodsSchema>;

/** 材料出庫 */
export const materialIssueSchema = z.object({
  productionOrderId: refId("生産指示"),
  date: dateText("出庫日"),
});

export type MaterialIssueFormValues = z.input<typeof materialIssueSchema>;

/* ───────── 作業実績 ───────── */

export const workRecordSchema = z
  .object({
    date: dateText("作業日"),
    employeeId: refId("作業者"),
    productionOrderId: refId("生産指示"),
    stepId: refId("工程"),
    startTime: timeText("開始時刻"),
    endTime: timeText("終了時刻"),
    breakMinutes: numberValue("休憩時間", { min: 0, max: 600, int: true }),
    goodQty: numberValue("良品数", { min: 0, max: MAX_PRODUCTION_QTY, int: true }),
    defectQty: numberValue("不良数", { min: 0, max: MAX_PRODUCTION_QTY, int: true }),
    memo: optionalText("作業メモ", 200),
  })
  .superRefine((v, ctx) => {
    if (isValidTime(v.startTime) && isValidTime(v.endTime) && v.endTime <= v.startTime) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "終了時刻は開始時刻より後にしてください" });
    }
  });

export type WorkRecordFormValues = z.input<typeof workRecordSchema>;
export type WorkRecordInput = z.output<typeof workRecordSchema>;

/** 現場での作業開始 */
export const startWorkSchema = z.object({
  employeeId: refId("作業者"),
  productionOrderId: refId("生産指示"),
  stepId: refId("工程"),
});

export type StartWorkFormValues = z.input<typeof startWorkSchema>;

/** 現場での作業終了（時刻は終了した時点で決まる） */
export const finishWorkSchema = z.object({
  sessionId: refId("作業中のデータ"),
  breakMinutes: numberValue("休憩時間", { min: 0, max: 600, int: true }),
  goodQty: numberValue("良品数", { min: 0, max: MAX_PRODUCTION_QTY, int: true }),
  defectQty: numberValue("不良数", { min: 0, max: MAX_PRODUCTION_QTY, int: true }),
  memo: optionalText("作業メモ", 200),
});

export type FinishWorkFormValues = z.input<typeof finishWorkSchema>;
