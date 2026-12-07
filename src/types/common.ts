/** 識別子（UUID、マスタは読みやすい固定値） */
export type ID = string;
/** 日付 YYYY-MM-DD（日本時間） */
export type ISODate = string;
/** 日時 ISO 8601 */
export type ISODateTime = string;
/** 時刻 HH:mm */
export type TimeHM = string;

/** すべてのエンティティが持つ項目（将来のテーブルの id / created_at / updated_at / created_by / updated_by） */
export interface Audited {
  id: ID;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  createdBy: ID | null;
  updatedBy: ID | null;
}
