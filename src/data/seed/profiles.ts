/** 業務シミュレーションで使う、顧客ごとの取引の傾向 */
export interface CustomerProfile {
  customerId: string;
  /** 引き合いの多さ（相対値） */
  weight: number;
  /** よく注文する製品 */
  products: string[];
  /** 見積の受注率 */
  winRate: number;
  /** 見積なしのリピート注文のしやすさ（相対値） */
  repeatWeight: number;
  /** 客先の注文番号の接頭辞 */
  poPrefix: string;
  /** 入金時に差し引かれる振込手数料 */
  transferFee: number;
  deliveryPlace: string;
  /** 取引開始（基準日の何日前から） */
  activeFromDaysAgo?: number;
  /** 取引休止（基準日の何日前まで） */
  activeUntilDaysAgo?: number;
}

export const CUSTOMER_PROFILES: CustomerProfile[] = [
  { customerId: "cus-001", weight: 10, products: ["prd-01", "prd-02", "prd-13", "prd-24", "prd-28"], winRate: 0.72, repeatWeight: 4, poPrefix: "KKO", transferFee: 0, deliveryPlace: "関西機工株式会社 本社工場 資材受入" },
  { customerId: "cus-002", weight: 7, products: ["prd-14", "prd-15", "prd-23", "prd-30"], winRate: 0.64, repeatWeight: 2, poPrefix: "YS", transferFee: 660, deliveryPlace: "大和産業設備株式会社 八尾工場" },
  { customerId: "cus-003", weight: 5, products: ["prd-09", "prd-10", "prd-32", "prd-11"], winRate: 0.6, repeatWeight: 1, poPrefix: "HM", transferFee: 0, deliveryPlace: "北摂メカニクス株式会社 江坂事業所" },
  { customerId: "cus-004", weight: 8, products: ["prd-17", "prd-18", "prd-19", "prd-04"], winRate: 0.68, repeatWeight: 3, poPrefix: "CSK", transferFee: 0, deliveryPlace: "株式会社中央精工 淀川工場" },
  { customerId: "cus-005", weight: 6, products: ["prd-28", "prd-29", "prd-30", "prd-03"], winRate: 0.62, repeatWeight: 2, poPrefix: "HA", transferFee: 0, deliveryPlace: "阪和オートメーション株式会社 堺工場" },
  { customerId: "cus-006", weight: 4, products: ["prd-25", "prd-31", "prd-24"], winRate: 0.58, repeatWeight: 2, poPrefix: "SKK", transferFee: 440, deliveryPlace: "摂津工機株式会社 本社工場" },
  { customerId: "cus-007", weight: 7, products: ["prd-27", "prd-34", "prd-23", "prd-26"], winRate: 0.66, repeatWeight: 2, poPrefix: "NE", transferFee: 0, deliveryPlace: "南港エンジニアリング株式会社 南港工場" },
  { customerId: "cus-008", weight: 6, products: ["prd-12", "prd-09", "prd-18", "prd-05"], winRate: 0.6, repeatWeight: 1, poPrefix: "KRT", transferFee: 0, deliveryPlace: "京滋ロボテック株式会社 伏見工場" },
  { customerId: "cus-009", weight: 3, products: ["prd-06", "prd-20", "prd-21"], winRate: 0.55, repeatWeight: 2, poPrefix: "IT", transferFee: 0, deliveryPlace: "和泉テクノ株式会社 岸和田工場" },
  { customerId: "cus-010", weight: 6, products: ["prd-26", "prd-04", "prd-17", "prd-19"], winRate: 0.63, repeatWeight: 2, poPrefix: "NMC", transferFee: 0, deliveryPlace: "浪速マシナリー株式会社 築港工場" },
  { customerId: "cus-011", weight: 3, products: ["prd-16", "prd-13", "prd-03"], winRate: 0.6, repeatWeight: 2, poPrefix: "NKS", transferFee: 660, deliveryPlace: "中河内産業株式会社 本社" },
  { customerId: "cus-012", weight: 4, products: ["prd-05", "prd-07", "prd-08", "prd-35"], winRate: 0.57, repeatWeight: 1, poPrefix: "KNS", transferFee: 0, deliveryPlace: "湖南精密株式会社 草津工場" },
  { customerId: "cus-013", weight: 4, products: ["prd-14", "prd-26", "prd-23"], winRate: 0.55, repeatWeight: 1, poPrefix: "HJ", transferFee: 0, deliveryPlace: "播磨重機株式会社 広畑工場" },
  { customerId: "cus-014", weight: 3, products: ["prd-22", "prd-08", "prd-06"], winRate: 0.6, repeatWeight: 1, poPrefix: "KF", transferFee: 0, deliveryPlace: "紀州ファクトリー株式会社 和歌山工場" },
  { customerId: "cus-015", weight: 4, products: ["prd-33", "prd-15", "prd-25"], winRate: 0.6, repeatWeight: 2, poPrefix: "HPK", transferFee: 660, deliveryPlace: "枚方プレス工業株式会社 本社工場" },
  { customerId: "cus-016", weight: 3, products: ["prd-20", "prd-21", "prd-22", "prd-11"], winRate: 0.55, repeatWeight: 1, poPrefix: "NSS", transferFee: 0, deliveryPlace: "奈良精機システム株式会社 奈良工場" },
  { customerId: "cus-017", weight: 3, products: ["prd-29", "prd-28", "prd-02"], winRate: 0.52, repeatWeight: 1, poPrefix: "MLT", transferFee: 0, deliveryPlace: "港島ロジテック株式会社 神戸物流センター" },
  { customerId: "cus-018", weight: 4, products: ["prd-01", "prd-24", "prd-31", "prd-35"], winRate: 0.6, repeatWeight: 1, poPrefix: "SHK", transferFee: 0, deliveryPlace: "吹田搬送機器株式会社 本社工場" },
  { customerId: "cus-019", weight: 3, products: ["prd-36", "prd-09", "prd-07"], winRate: 0.7, repeatWeight: 0, poPrefix: "RSK", transferFee: 0, deliveryPlace: "洛西精工株式会社 本社", activeFromDaysAgo: 130 },
  { customerId: "cus-020", weight: 2, products: ["prd-32", "prd-06"], winRate: 0.55, repeatWeight: 1, poPrefix: "HAP", transferFee: 0, deliveryPlace: "彦根オートパーツ株式会社 彦根工場", activeUntilDaysAgo: 200 },
];

/** 使用停止になる製品（基準日の何日前に停止するか） */
export const PRODUCT_RETIREMENTS: { productId: string; daysAgo: number; note: string }[] = [
  { productId: "prd-36", daysAgo: 75, note: "設計変更により AL-220 に切り替え。新規の受注は受けない" },
];

export const LOST_REASONS = [
  "価格で他社に決定",
  "相見積で失注（価格差 約8%）",
  "希望納期に対応できず",
  "先方の設備計画が延期",
  "内製化の方針により見送り",
  "数量減のため先方で在庫品を使用",
];

export const REQUOTE_REASON = "仕様変更のため再見積";

export const DEFECT_MEMOS: Record<string, string[]> = {
  "prc-03": ["外径寸法不良", "面粗度不良", "端面キズ"],
  "prc-04": ["溝幅寸法不良", "ポケット深さ不良", "工具摩耗によるバリ"],
  "prc-05": ["穴位置ずれ", "ねじ不良"],
  "prc-07": ["外観キズ", "寸法公差外れ", "打痕"],
};

export const WORK_MEMOS = ["段取り替えあり", "刃物交換", "初品検査済み", "治具調整", "寸法を再確認", "材料ロット切替"];
