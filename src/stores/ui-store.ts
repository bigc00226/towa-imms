import { create } from "zustand";

/** 画面表示だけに関わる状態（業務データとは別に管理する） */
interface UiState {
  /** 詳細画面のパンくずに出す伝票番号・名称 */
  detailLabel: string | null;
  setDetailLabel: (label: string | null) => void;
  /** 全体検索ダイアログ */
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>()((set) => ({
  detailLabel: null,
  setDetailLabel: (detailLabel) => set({ detailLabel }),
  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
}));
