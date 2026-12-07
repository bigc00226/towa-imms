import type { Audited, ID, ISODateTime } from "@/types/common";

/** マスタの初期登録者（管理部 部長） */
export const MASTER_REGISTRAR: ID = "emp-002";

/** マスタの作成・更新日時をまとめて付ける */
export function audited(id: ID, at: ISODateTime): Audited {
  return { id, createdAt: at, updatedAt: at, createdBy: MASTER_REGISTRAR, updatedBy: MASTER_REGISTRAR };
}
