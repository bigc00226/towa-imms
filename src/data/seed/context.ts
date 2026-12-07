import { addDays } from "date-fns";
import { addBusinessDays, isBusinessDay, parseDate, toISODate } from "@/lib/dates";
import { DomainError, type Service, type ServiceContext } from "@/services/core";
import type { ID, ISODate, TimeHM } from "@/types/common";
import type { Database } from "@/types/database";
import type { Random } from "./random";

/**
 * 業務シミュレーションの共通部品。
 * 本番と同じサービス関数を、日付と操作者を指定して呼び出す。
 */
export class SimContext {
  private idSeq = 0;
  readonly holidays: ReadonlySet<string>;
  /** 営業日の早見表（営業日の計算は何十万回も呼ばれるので、期間内は表を引く） */
  private readonly businessDays: ISODate[] = [];
  /** 日付 → その日以降で最初の営業日の位置 */
  private readonly nextIndex = new Map<ISODate, number>();
  /** 日付 → その日以前で最後の営業日の位置 */
  private readonly prevIndex = new Map<ISODate, number>();

  constructor(
    readonly db: Database,
    readonly rng: Random,
    /** シミュレーションの最初の日 */
    readonly start: ISODate,
    /** 基準日（今日）。この日の業務は行わない */
    readonly today: ISODate,
    /** 基準日時（今日の現在時刻） */
    readonly now: Date,
  ) {
    this.holidays = new Set(db.settings.companyHolidays);
    const from = addDays(parseDate(start), -120);
    const to = addDays(parseDate(today), 500);
    const days: ISODate[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const iso = toISODate(d);
      days.push(iso);
      if (isBusinessDay(d, this.holidays)) this.businessDays.push(iso);
    }
    let next = 0;
    for (const iso of days) {
      while (next < this.businessDays.length && this.businessDays[next]! < iso) next++;
      this.nextIndex.set(iso, next);
      this.prevIndex.set(iso, this.businessDays[next] === iso ? next : next - 1);
    }
  }

  /** 初期データの ID（短く、毎回同じになる） */
  readonly newId = (): ID => `s${(++this.idSeq).toString(36)}`;

  context(date: ISODate, time: TimeHM, userId: ID | null): ServiceContext {
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    const [hh, mm] = time.split(":").map(Number) as [number, number];
    return { now: new Date(y, m - 1, d, hh, mm), userId, newId: this.newId };
  }

  /** サービスを実行する。業務ルール違反はシミュレーションの不具合なので、日時と処理名を付けて投げ直す */
  run<I, R>(service: Service<I, R>, input: I, date: ISODate, time: TimeHM, userId: ID | null): R {
    try {
      return service(this.db, input, this.context(date, time, userId));
    } catch (e) {
      if (e instanceof DomainError) {
        throw new Error(`初期データの作成に失敗しました（${date} ${time} ${service.name}）：${e.message}`, { cause: e });
      }
      throw e;
    }
  }

  isBusinessDay(date: ISODate): boolean {
    const i = this.nextIndex.get(date);
    if (i !== undefined) return this.businessDays[i] === date;
    return isBusinessDay(parseDate(date), this.holidays);
  }

  /** n 営業日後（n=0 なら指定日以降の最初の営業日） */
  addBusinessDays(date: ISODate, n: number): ISODate {
    const i = this.nextIndex.get(date);
    const hit = i !== undefined ? this.businessDays[i + n] : undefined;
    if (hit) return hit;
    return toISODate(addBusinessDays(parseDate(date), n, this.holidays));
  }

  /** n 営業日前（指定日が休日なら、その前の営業日から数える） */
  subtractBusinessDays(date: ISODate, n: number): ISODate {
    const i = this.prevIndex.get(date);
    const hit = i !== undefined && i - n >= 0 ? this.businessDays[i - n] : undefined;
    if (hit) return hit;
    let d = parseDate(date);
    while (!isBusinessDay(d, this.holidays)) d = addDays(d, -1);
    let remaining = n;
    while (remaining > 0) {
      d = addDays(d, -1);
      if (isBusinessDay(d, this.holidays)) remaining -= 1;
    }
    return toISODate(d);
  }

  addDays(date: ISODate, n: number): ISODate {
    return toISODate(addDays(parseDate(date), n));
  }

  daysAgo(n: number): ISODate {
    return this.addDays(this.today, -n);
  }

  /** 基準日の前日 */
  get yesterday(): ISODate {
    return this.addDays(this.today, -1);
  }
}

export function minutesToTime(minutes: number): TimeHM {
  const m = Math.round(minutes);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function timeToMinutes(time: TimeHM): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** 切り上げ（step 単位） */
export function roundUpTo(value: number, step: number): number {
  return Math.ceil(value / step - 1e-9) * step;
}
