"use client";

import { useEffect } from "react";
import { useUiStore } from "@/stores/ui-store";

/** 詳細画面で、パンくずの最後に伝票番号や名称を出す */
export function useBreadcrumbLabel(label: string | null | undefined) {
  const setDetailLabel = useUiStore((s) => s.setDetailLabel);
  useEffect(() => {
    setDetailLabel(label ?? null);
    return () => setDetailLabel(null);
  }, [label, setDetailLabel]);
}
