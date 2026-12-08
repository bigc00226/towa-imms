import { produce } from "immer";
import type { z } from "zod";
import { toISODate, toLocalDateTime } from "@/lib/dates";
import { firstIssue } from "@/lib/validation/common";
import type { Audited, ID, ISODate, ISODateTime } from "@/types/common";
import type { Database } from "@/types/database";
import type { AuditLog, EntityType, FieldChange } from "@/types/transactions";
import { uuid } from "@/utils/id";

/** 業務ルールに反する操作。メッセージはそのまま利用者に表示する。 */
export class DomainError extends Error {
  /** 原因になった入力項目（フォームでは、その項目の下にメッセージを出す） */
  readonly field?: string;
  constructor(message: string, options?: { field?: string }) {
    super(message);
    this.name = "DomainError";
    this.field = options?.field;
  }
}

/** 入力を Zod の定義で確かめ、整えた値を返す。誤りがあれば最初のものを DomainError にする */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = firstIssue(result.error);
    throw new DomainError(issue.message, { field: issue.path || undefined });
  }
  return result.data;
}

export interface ServiceContext {
  /** 処理日時 */
  now: Date;
  /** 操作者（社員ID） */
  userId: ID | null;
  /** 新しい ID を作る */
  newId: () => ID;
}

/**
 * 業務処理。db は immer の下書きなので直接書き換えてよい。
 * 途中で例外を投げれば、それまでの変更はすべて捨てられる（トランザクション）。
 */
export type Service<I, R> = (db: Database, input: I, ctx: ServiceContext) => R;

export function runService<I, R>(
  db: Database,
  service: Service<I, R>,
  input: I,
  ctx: ServiceContext,
): { db: Database; result: R } {
  let result!: R;
  const next = produce(db, (draft) => {
    result = service(draft as Database, input, ctx);
  });
  return { db: next, result };
}

export function createContext(userId: ID | null, now = new Date()): ServiceContext {
  return { now, userId, newId: uuid };
}

/** 条件を満たさなければ DomainError を投げる（field は原因の入力項目。フォームではその欄にメッセージを出す） */
export function ensure(condition: unknown, message: string, field?: string): asserts condition {
  if (!condition) throw new DomainError(message, { field });
}

/**
 * 参照先（顧客・製品・社員など）が存在し、有効であることを確かめる。
 * keep に含まれる ID（更新前から選ばれていたもの）は、その後に無効になっていてもよい。
 */
export function ensureRef(
  items: readonly { id: ID; active: boolean; name?: string }[],
  id: ID | null | undefined,
  label: string,
  field: string,
  keep?: ID | null | ReadonlySet<ID>,
  /** 無効だったときのメッセージ（省略すると「〇〇は無効になっています」） */
  inactiveMessage?: (name: string) => string,
): void {
  if (!id) return;
  const item = items.find((i) => i.id === id);
  if (!item) throw new DomainError(`${label}が見つかりません。選び直してください`, { field });
  const kept = keep instanceof Set ? keep.has(id) : keep === id;
  if (item.active || kept) return;
  const name = item.name ?? id;
  throw new DomainError(inactiveMessage ? inactiveMessage(name) : `${label}「${name}」は無効になっています。別の${label}を選んでください`, { field });
}

/** 小数を使わない単位（個・本など）の数量が整数であることを確かめる */
export function ensureUnitQuantity(db: Pick<Database, "units">, unitId: ID, quantity: number, label: string, field: string): void {
  const unit = db.units.find((u) => u.id === unitId);
  if (!unit || unit.allowDecimal) return;
  ensure(Math.abs(quantity - Math.round(quantity)) < 1e-9, `${label}は整数で入力してください（単位：${unit.name}）`, field);
}

export function nowISO(ctx: ServiceContext): ISODateTime {
  return ctx.now.toISOString();
}

export function todayOf(ctx: ServiceContext): ISODate {
  return toISODate(ctx.now);
}

export function localNow(ctx: ServiceContext): ISODateTime {
  return toLocalDateTime(ctx.now);
}

/** 新規作成時の共通項目 */
export function newAudited(ctx: ServiceContext, id: ID = ctx.newId()): Audited {
  const at = nowISO(ctx);
  return { id, createdAt: at, updatedAt: at, createdBy: ctx.userId, updatedBy: ctx.userId };
}

/** 更新時の共通項目 */
export function touch(entity: Audited, ctx: ServiceContext): void {
  entity.updatedAt = nowISO(ctx);
  entity.updatedBy = ctx.userId;
}

export function findById<T extends { id: ID }>(items: T[], id: ID | null | undefined): T | undefined {
  if (!id) return undefined;
  return items.find((item) => item.id === id);
}

export function getOrThrow<T extends { id: ID }>(items: T[], id: ID | null | undefined, label: string): T {
  const item = findById(items, id);
  if (!item) throw new DomainError(`${label}が見つかりません`);
  return item;
}

/** 操作ログの上限（古いものから消す） */
const AUDIT_LOG_LIMIT = 3000;

export function writeAudit(
  db: Database,
  ctx: ServiceContext,
  entry: {
    entityType: EntityType;
    entityId: ID;
    entityLabel: string;
    action: string;
    summary: string;
    changes?: FieldChange[];
  },
): void {
  const log: AuditLog = {
    id: ctx.newId(),
    at: nowISO(ctx),
    userId: ctx.userId,
    changes: entry.changes ?? [],
    ...entry,
  };
  db.auditLogs.push(log);
  if (db.auditLogs.length > AUDIT_LOG_LIMIT) db.auditLogs.splice(0, db.auditLogs.length - AUDIT_LOG_LIMIT);
}

/** 変更前後の値を比べて、変わった項目だけを返す */
export function diffFields<T extends object>(
  before: T,
  after: T,
  labels: Partial<Record<keyof T, string>>,
  format: (key: keyof T, value: unknown) => string = (_k, v) => (v === null || v === undefined ? "" : String(v)),
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const key of Object.keys(labels) as (keyof T)[]) {
    const b = format(key, before[key]);
    const a = format(key, after[key]);
    if (b !== a) changes.push({ label: labels[key] as string, before: b, after: a });
  }
  return changes;
}

/** 数値入力の共通チェック */
export function ensurePositive(value: number, label: string): void {
  ensure(Number.isFinite(value) && value > 0, `${label}は0より大きい数を入力してください`);
}

export function ensureNonNegative(value: number, label: string): void {
  ensure(Number.isFinite(value) && value >= 0, `${label}は0以上の数を入力してください`);
}

export function ensureInteger(value: number, label: string): void {
  ensure(Number.isInteger(value), `${label}は整数で入力してください`);
}
