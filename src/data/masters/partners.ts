import type { ISODateTime } from "@/types/common";
import type { Customer, Supplier } from "@/types/masters";
import { audited } from "./common";
import { TERM } from "./settings-masters";

/*
 * 取引先はすべて架空の会社。
 * - 郵便番号と町名は実在の組み合わせ（郵便番号検索で確認）、番地は架空。
 * - 電話番号は市内局番が「1」で始まる、割り当てのない番号。
 * - メールのドメインは DNS に登録がないことを確認済み。
 */

interface CustomerRow {
  id: string;
  code: string;
  name: string;
  kana: string;
  shortName: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  contactName: string;
  contactDept: string;
  domain: string;
  term: string;
  rep: string;
  creditLimit: number;
  note?: string;
  active?: boolean;
}

const CUSTOMER_ROWS: CustomerRow[] = [
  { id: "cus-001", code: "C0001", name: "関西機工株式会社", kana: "カンサイキコウ", shortName: "関西機工", postalCode: "577-0066", address: "大阪府東大阪市高井田本通3丁目7番12号", phone: "06-1782-4410", fax: "06-1782-4411", contactName: "西田 浩", contactDept: "購買課", domain: "kansai-kiko.co.jp", term: TERM.eomNextEom, rep: "emp-004", creditLimit: 20_000_000, note: "主要顧客。月初に翌月の内示あり" },
  { id: "cus-002", code: "C0002", name: "大和産業設備株式会社", kana: "ヤマトサンギョウセツビ", shortName: "大和産業設備", postalCode: "581-0038", address: "大阪府八尾市若林町2丁目58番地", phone: "072-1924-3381", fax: "072-1924-3382", contactName: "松井 孝之", contactDept: "資材部", domain: "yamato-sangyo-setsubi.co.jp", term: TERM.d20NextEom, rep: "emp-005", creditLimit: 12_000_000 },
  { id: "cus-003", code: "C0003", name: "北摂メカニクス株式会社", kana: "ホクセツメカニクス", shortName: "北摂メカニクス", postalCode: "564-0063", address: "大阪府吹田市江坂町1丁目16番8号", phone: "06-1386-2275", fax: "06-1386-2276", contactName: "荒木 真由美", contactDept: "調達グループ", domain: "hokusetsu-mechanics.co.jp", term: TERM.eomTwoMonths10, rep: "emp-006", creditLimit: 8_000_000 },
  { id: "cus-004", code: "C0004", name: "株式会社中央精工", kana: "チュウオウセイコウ", shortName: "中央精工", postalCode: "532-0011", address: "大阪府大阪市淀川区西中島5丁目9番3号", phone: "06-1305-7718", fax: "06-1305-7719", contactName: "上田 晃", contactDept: "購買部", domain: "chuo-seiko-osaka.co.jp", term: TERM.eomNextEom, rep: "emp-004", creditLimit: 15_000_000 },
  { id: "cus-005", code: "C0005", name: "阪和オートメーション株式会社", kana: "ハンワオートメーション", shortName: "阪和オートメーション", postalCode: "590-0985", address: "大阪府堺市堺区戎島町4丁目45番地", phone: "072-1238-6602", fax: "072-1238-6603", contactName: "久保 亮介", contactDept: "生産技術部", domain: "hanwa-automation.co.jp", term: TERM.eomNext25, rep: "emp-005", creditLimit: 10_000_000 },
  { id: "cus-006", code: "C0006", name: "摂津工機株式会社", kana: "セッツコウキ", shortName: "摂津工機", postalCode: "566-0001", address: "大阪府摂津市千里丘7丁目11番20号", phone: "06-1318-5547", fax: "06-1318-5548", contactName: "宮本 聡", contactDept: "購買課", domain: "settsu-koki.co.jp", term: TERM.d20NextEom, rep: "emp-006", creditLimit: 6_000_000 },
  { id: "cus-007", code: "C0007", name: "南港エンジニアリング株式会社", kana: "ナンコウエンジニアリング", shortName: "南港エンジニアリング", postalCode: "559-0034", address: "大阪府大阪市住之江区南港北2丁目1番10号", phone: "06-1612-8830", fax: "06-1612-8831", contactName: "野村 智子", contactDept: "資材調達課", domain: "nanko-eng.co.jp", term: TERM.d20Densai, rep: "emp-004", creditLimit: 18_000_000, note: "支払は電子記録債権" },
  { id: "cus-008", code: "C0008", name: "京滋ロボテック株式会社", kana: "ケイジロボテック", shortName: "京滋ロボテック", postalCode: "612-8418", address: "京都府京都市伏見区竹田向代町136番地", phone: "075-1681-2290", fax: "075-1681-2291", contactName: "杉山 和人", contactDept: "購買部", domain: "keiji-robotech.co.jp", term: TERM.eomTwoMonths10, rep: "emp-005", creditLimit: 9_000_000 },
  { id: "cus-009", code: "C0009", name: "和泉テクノ株式会社", kana: "イズミテクノ", shortName: "和泉テクノ", postalCode: "596-0001", address: "大阪府岸和田市磯上町3丁目12番5号", phone: "072-1436-1185", fax: "072-1436-1186", contactName: "北村 修一", contactDept: "製造部", domain: "izumi-techno-mfg.co.jp", term: TERM.eomNextEom, rep: "emp-006", creditLimit: 5_000_000 },
  { id: "cus-010", code: "C0010", name: "浪速マシナリー株式会社", kana: "ナニワマシナリー", shortName: "浪速マシナリー", postalCode: "552-0021", address: "大阪府大阪市港区築港1丁目8番22号", phone: "06-1576-3304", fax: "06-1576-3305", contactName: "大塚 雅彦", contactDept: "購買課", domain: "naniwa-machinery.co.jp", term: TERM.eomBill, rep: "emp-004", creditLimit: 12_000_000, note: "支払は手形（サイト60日）" },
  { id: "cus-011", code: "C0011", name: "中河内産業株式会社", kana: "ナカカワチサンギョウ", shortName: "中河内産業", postalCode: "578-0921", address: "大阪府東大阪市水走4丁目6番31号", phone: "072-1962-4471", fax: "072-1962-4472", contactName: "岩崎 隆", contactDept: "工務部", domain: "nakakawachi-sangyo.co.jp", term: TERM.d20NextEom, rep: "emp-005", creditLimit: 4_000_000 },
  { id: "cus-012", code: "C0012", name: "湖南精密株式会社", kana: "コナンセイミツ", shortName: "湖南精密", postalCode: "525-0059", address: "滋賀県草津市野路9丁目3番18号", phone: "077-1563-8822", fax: "077-1563-8823", contactName: "武田 恵子", contactDept: "購買課", domain: "konan-seimitsu-shiga.co.jp", term: TERM.eomNext25, rep: "emp-006", creditLimit: 7_000_000 },
  { id: "cus-013", code: "C0013", name: "播磨重機株式会社", kana: "ハリマジュウキ", shortName: "播磨重機", postalCode: "671-1101", address: "兵庫県姫路市広畑区東夢前台1丁目52番地", phone: "079-1237-4416", fax: "079-1237-4417", contactName: "藤原 正和", contactDept: "調達部", domain: "harima-juki.co.jp", term: TERM.eomBill, rep: "emp-004", creditLimit: 15_000_000 },
  { id: "cus-014", code: "C0014", name: "紀州ファクトリー株式会社", kana: "キシュウファクトリー", shortName: "紀州ファクトリー", postalCode: "640-8287", address: "和歌山県和歌山市築港3丁目21番地", phone: "073-1422-6650", fax: "073-1422-6651", contactName: "坂本 洋平", contactDept: "資材課", domain: "kishu-factory.co.jp", term: TERM.eomNextEom, rep: "emp-006", creditLimit: 5_000_000 },
  { id: "cus-015", code: "C0015", name: "枚方プレス工業株式会社", kana: "ヒラカタプレスコウギョウ", shortName: "枚方プレス工業", postalCode: "573-0137", address: "大阪府枚方市春日北町2丁目14番1号", phone: "072-1858-2201", fax: "072-1858-2202", contactName: "石田 直人", contactDept: "生産管理課", domain: "hirakata-press.co.jp", term: TERM.d20NextEom, rep: "emp-005", creditLimit: 6_000_000 },
  { id: "cus-016", code: "C0016", name: "奈良精機システム株式会社", kana: "ナラセイキシステム", shortName: "奈良精機システム", postalCode: "630-8115", address: "奈良県奈良市大宮町4丁目281番地", phone: "0742-18-3305", fax: "0742-18-3306", contactName: "森田 健二", contactDept: "購買部", domain: "nara-seiki-ss.co.jp", term: TERM.eomTwoMonths10, rep: "emp-006", creditLimit: 5_000_000 },
  { id: "cus-017", code: "C0017", name: "港島ロジテック株式会社", kana: "ミナトジマロジテック", shortName: "港島ロジテック", postalCode: "650-0047", address: "兵庫県神戸市中央区港島南町5丁目4番2号", phone: "078-1335-9024", fax: "078-1335-9025", contactName: "河野 由美", contactDept: "設備管理課", domain: "minatojima-logitech.co.jp", term: TERM.eomNextEom, rep: "emp-005", creditLimit: 4_000_000 },
  { id: "cus-018", code: "C0018", name: "吹田搬送機器株式会社", kana: "スイタハンソウキキ", shortName: "吹田搬送機器", postalCode: "564-0063", address: "大阪府吹田市江坂町5丁目2番15号", phone: "06-1389-6617", fax: "06-1389-6618", contactName: "平田 誠", contactDept: "購買課", domain: "suita-hanso-kiki.co.jp", term: TERM.eomNext25, rep: "emp-004", creditLimit: 8_000_000 },
  { id: "cus-019", code: "C0019", name: "洛西精工株式会社", kana: "ラクサイセイコウ", shortName: "洛西精工", postalCode: "615-0801", address: "京都府京都市右京区西京極豆田町25番地", phone: "075-1314-7762", fax: "075-1314-7763", contactName: "村上 啓太", contactDept: "資材部", domain: "rakusai-seiko.co.jp", term: TERM.eomNextEom, rep: "emp-006", creditLimit: 4_000_000, note: "新規取引先（試作品から開始）" },
  { id: "cus-020", code: "C0020", name: "彦根オートパーツ株式会社", kana: "ヒコネオートパーツ", shortName: "彦根オートパーツ", postalCode: "522-0201", address: "滋賀県彦根市高宮町2485番地", phone: "0749-15-2207", fax: "0749-15-2208", contactName: "小川 浩", contactDept: "購買課", domain: "hikone-autoparts.co.jp", term: TERM.eomNextEom, rep: "emp-005", creditLimit: 3_000_000, note: "先方の事業再編により取引休止中", active: false },
];

export function buildCustomers(at: ISODateTime): Customer[] {
  return CUSTOMER_ROWS.map((r) => ({
    ...audited(r.id, at),
    code: r.code,
    name: r.name,
    kana: r.kana,
    shortName: r.shortName,
    postalCode: r.postalCode,
    address: r.address,
    phone: r.phone,
    fax: r.fax,
    contactName: r.contactName,
    contactDept: r.contactDept,
    email: `order@${r.domain}`,
    paymentTermId: r.term,
    salesRepId: r.rep,
    creditLimit: r.creditLimit,
    note: r.note ?? "",
    active: r.active ?? true,
  }));
}

interface SupplierRow {
  id: string;
  code: string;
  name: string;
  kana: string;
  shortName: string;
  postalCode: string;
  address: string;
  phone: string;
  fax: string;
  contactName: string;
  domain: string;
  tradeTerms: string;
  term: string;
  leadTimeDays: number;
  note?: string;
}

const SUPPLIER_ROWS: SupplierRow[] = [
  { id: "sup-001", code: "S0001", name: "浪速鋼材株式会社", kana: "ナニワコウザイ", shortName: "浪速鋼材", postalCode: "555-0012", address: "大阪府大阪市西淀川区御幣島3丁目10番6号", phone: "06-1471-2208", fax: "06-1471-2209", contactName: "大西 勝", domain: "naniwa-kozai.co.jp", tradeTerms: "炭素鋼の丸棒・角材。5万円以上は運賃無料、定尺切りは無料", term: TERM.eomNextEom, leadTimeDays: 4 },
  { id: "sup-002", code: "S0002", name: "阪神ステンレス株式会社", kana: "ハンシンステンレス", shortName: "阪神ステンレス", postalCode: "660-0083", address: "兵庫県尼崎市道意町7丁目1番3号", phone: "06-1416-5530", fax: "06-1416-5531", contactName: "吉川 直美", domain: "hanshin-stainless.co.jp", tradeTerms: "ステンレス材全般。ミルシート添付可", term: TERM.eomNextEom, leadTimeDays: 6 },
  { id: "sup-003", code: "S0003", name: "茨木アルミ販売株式会社", kana: "イバラキアルミハンバイ", shortName: "茨木アルミ", postalCode: "567-0052", address: "大阪府茨木市室山2丁目3番7号", phone: "072-1641-0098", fax: "072-1641-0099", contactName: "中島 達也", domain: "ibaraki-alumi.co.jp", tradeTerms: "アルミ板・丸棒・角材。板の切り板加工に対応", term: TERM.eomNextEom, leadTimeDays: 5 },
  { id: "sup-004", code: "S0004", name: "泉州特殊鋼株式会社", kana: "センシュウトクシュコウ", shortName: "泉州特殊鋼", postalCode: "592-0001", address: "大阪府高石市高砂1丁目9番地", phone: "072-1268-3317", fax: "072-1268-3318", contactName: "福田 雄一", domain: "senshu-tokushuko.co.jp", tradeTerms: "合金鋼・軸受鋼・工具鋼。特寸は別途見積", term: TERM.eomTwoMonths10, leadTimeDays: 8 },
  { id: "sup-005", code: "S0005", name: "北河内伸銅株式会社", kana: "キタカワチシンドウ", shortName: "北河内伸銅", postalCode: "572-0076", address: "大阪府寝屋川市仁和寺本町4丁目12番18号", phone: "072-1829-6643", fax: "072-1829-6644", contactName: "安田 博", domain: "kitakawachi-shindo.co.jp", tradeTerms: "黄銅・りん青銅の丸棒。銅建値により月次で単価改定", term: TERM.eomNextEom, leadTimeDays: 6 },
  { id: "sup-006", code: "S0006", name: "生野メッキ工業株式会社", kana: "イクノメッキコウギョウ", shortName: "生野メッキ", postalCode: "544-0025", address: "大阪府大阪市生野区生野東2丁目5番21号", phone: "06-1715-4426", fax: "06-1715-4427", contactName: "辻 和夫", domain: "ikuno-mekki.co.jp", tradeTerms: "無電解ニッケル・亜鉛メッキの外注加工", term: TERM.eomNextEom, leadTimeDays: 5, note: "外注加工先（材料の購入はなし）" },
  { id: "sup-007", code: "S0007", name: "淀川梱包資材株式会社", kana: "ヨドガワコンポウシザイ", shortName: "淀川梱包資材", postalCode: "534-0011", address: "大阪府大阪市都島区高倉町1丁目7番5号", phone: "06-1922-7781", fax: "06-1922-7782", contactName: "菅原 恵美", domain: "yodogawa-konpo.co.jp", tradeTerms: "段ボール・防錆紙・緩衝材。翌日配送", term: TERM.eomNextEom, leadTimeDays: 2 },
  { id: "sup-008", code: "S0008", name: "河内工具株式会社", kana: "カワチコウグ", shortName: "河内工具", postalCode: "578-0982", address: "大阪府東大阪市吉田本町2丁目6番40号", phone: "072-1965-3302", fax: "072-1965-3303", contactName: "小野 卓也", domain: "kawachi-kogu.co.jp", tradeTerms: "切削工具・測定工具・消耗品", term: TERM.eomNextEom, leadTimeDays: 2 },
  { id: "sup-009", code: "S0009", name: "堺鋼板センター株式会社", kana: "サカイコウハンセンター", shortName: "堺鋼板センター", postalCode: "593-8327", address: "大阪府堺市西区鳳中町8丁目3番11号", phone: "072-1274-5560", fax: "072-1274-5561", contactName: "原 浩之", domain: "sakai-kohan.co.jp", tradeTerms: "鋼板の切板・シャーリング。図面支給でレーザー切断に対応", term: TERM.eomNextEom, leadTimeDays: 4 },
  { id: "sup-010", code: "S0010", name: "平野熱処理工業株式会社", kana: "ヒラノネツショリコウギョウ", shortName: "平野熱処理", postalCode: "547-0002", address: "大阪府大阪市平野区加美東6丁目13番29号", phone: "06-1793-8814", fax: "06-1793-8815", contactName: "樋口 誠司", domain: "hirano-netsushori.co.jp", tradeTerms: "焼入れ・焼戻し・高周波焼入れの外注加工", term: TERM.eomNextEom, leadTimeDays: 5, note: "外注加工先（材料の購入はなし）" },
  { id: "sup-011", code: "S0011", name: "近畿パイプ販売株式会社", kana: "キンキパイプハンバイ", shortName: "近畿パイプ", postalCode: "581-0814", address: "大阪府八尾市楠根町3丁目35番地", phone: "072-1993-0217", fax: "072-1993-0218", contactName: "渡部 隆司", domain: "kinki-pipe-sales.co.jp", tradeTerms: "機械構造用鋼管。定尺 5.5m、切断は有料", term: TERM.eomNextEom, leadTimeDays: 5 },
  { id: "sup-012", code: "S0012", name: "京阪油化株式会社", kana: "ケイハンユカ", shortName: "京阪油化", postalCode: "570-0011", address: "大阪府守口市金田町5丁目22番3号", phone: "06-1909-4475", fax: "06-1909-4476", contactName: "永井 美穂", domain: "keihan-yuka.co.jp", tradeTerms: "切削油・防錆油・洗浄剤。ペール缶単位", term: TERM.eomNextEom, leadTimeDays: 3 },
];

export function buildSuppliers(at: ISODateTime): Supplier[] {
  return SUPPLIER_ROWS.map((r) => ({
    ...audited(r.id, at),
    code: r.code,
    name: r.name,
    kana: r.kana,
    shortName: r.shortName,
    postalCode: r.postalCode,
    address: r.address,
    phone: r.phone,
    fax: r.fax,
    contactName: r.contactName,
    email: `sales@${r.domain}`,
    tradeTerms: r.tradeTerms,
    paymentTermId: r.term,
    leadTimeDays: r.leadTimeDays,
    note: r.note ?? "",
    active: true,
  }));
}
