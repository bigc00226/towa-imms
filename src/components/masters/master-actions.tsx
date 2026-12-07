"use client";

import Link from "next/link";
import { Ban, CircleCheck, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { describeUsage, masterUsage } from "@/selectors/master-usage";
import { MASTER_SERVICES } from "@/services/masters";
import { useDbStore, useRun } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { MasterCollection } from "@/types/database";
import { MASTER_META } from "./master-config";

export interface MasterRecordRef {
  id: ID;
  code: string;
  name: string;
  active: boolean;
}

/**
 * マスタの「有効／無効の切り替え」と「削除」。
 * 削除は、どこにも使われていないときだけ確認のうえ実行する。
 * 使われていれば理由を示し、代わりに無効にするよう案内する。
 */
export function useMasterCommands(collection: MasterCollection) {
  const run = useRun();
  const confirm = useConfirm();
  const meta = MASTER_META[collection];
  const service = MASTER_SERVICES[collection];

  const setActive = async (item: MasterRecordRef, active: boolean): Promise<boolean> => {
    if (!active) {
      const ok = await confirm({
        title: `${meta.noun}「${item.name}」を無効にしますか？`,
        description: "無効にすると、新しい伝票や入力では選べなくなります。登録済みの伝票はそのまま表示されます。あとで有効に戻せます。",
        confirmLabel: "無効にする",
      });
      if (!ok) return false;
    }
    const result = run(service.setActive, { id: item.id, active });
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    toast.success(`${meta.noun}「${item.name}」を${active ? "有効" : "無効"}にしました`);
    return true;
  };

  const remove = async (item: MasterRecordRef): Promise<boolean> => {
    const usage = masterUsage(useDbStore.getState().db, collection, item.id);
    if (usage.length > 0) {
      const description = (
        <div className="space-y-2">
          <p>次のデータで使われています。過去の伝票の表示や集計が崩れるため、使われている{meta.noun}は削除できません。</p>
          <ul className="list-disc space-y-0.5 pl-5 text-foreground">
            {usage.map((u) => (
              <li key={u.label}>
                {u.label} <span className="num">{u.count.toLocaleString("ja-JP")}</span>件
              </li>
            ))}
          </ul>
          {item.active && <p>今後使わない場合は「無効」にしてください。新しい伝票では選べなくなります。</p>}
        </div>
      );
      if (item.active) {
        const ok = await confirm({ title: `${meta.noun}「${item.name}」は削除できません`, description, confirmLabel: "無効にする", cancelLabel: "閉じる" });
        if (ok) await setActiveWithoutConfirm(item);
      } else {
        await confirm({ title: `${meta.noun}「${item.name}」は削除できません`, description, confirmLabel: "閉じる", hideCancel: true });
      }
      return false;
    }
    const ok = await confirm({
      title: `${meta.noun}「${item.name}」を削除しますか？`,
      description: "どの伝票にも使われていないため削除できます。削除すると元に戻せません。",
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return false;
    const result = run(service.remove, { id: item.id });
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    toast.success(`${meta.noun}「${item.name}」を削除しました`);
    return true;
  };

  const setActiveWithoutConfirm = async (item: MasterRecordRef) => {
    const result = run(service.setActive, { id: item.id, active: false });
    if (!result.ok) toast.error(result.error);
    else toast.success(`${meta.noun}「${item.name}」を無効にしました`);
  };

  return { setActive, remove, describeUsage };
}

/** 詳細画面の右上に置く操作ボタン（編集・有効／無効・削除） */
export function MasterActions({
  collection,
  item,
  editHref,
  onEdit,
  onDeleted,
}: {
  collection: MasterCollection;
  item: MasterRecordRef;
  editHref?: string;
  onEdit?: () => void;
  onDeleted?: () => void;
}) {
  const { setActive, remove } = useMasterCommands(collection);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => remove(item).then((ok) => ok && onDeleted?.())}>
        <Trash2 className="size-3.5" />
        削除
      </Button>
      {item.active ? (
        <Button variant="outline" size="sm" onClick={() => setActive(item, false)}>
          <Ban className="size-3.5" />
          無効にする
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setActive(item, true)}>
          <CircleCheck className="size-3.5" />
          有効に戻す
        </Button>
      )}
      {editHref ? (
        <Button asChild size="sm">
          <Link href={editHref}>
            <Pencil className="size-3.5" />
            編集
          </Link>
        </Button>
      ) : (
        onEdit && (
          <Button size="sm" onClick={onEdit}>
            <Pencil className="size-3.5" />
            編集
          </Button>
        )
      )}
    </>
  );
}
