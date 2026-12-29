/**
 * (#44 生活者目線UI) 検索結果の表示フィルタ共通ユーティリティ
 *
 * PCの一覧とモバイルの一覧タブ（ともに MobileListTab）が同じ
 * フィルタ定義・同じロジックを共有する。ヘッダーのハンバーガーメニュー
 * （HeaderMenu）はこの関数で「表示中」の結果集合を求め、エクスポート対象
 * （表示中 N / 全部 M）を明示する（「検索と出力の一致」要件 #44）。
 *
 * フィルタ状態は App.jsx の reducer state.resultFilters に置き、
 * { nameFilter, typeFilter, catFilter, sortDir } を持つ。
 *   - nameFilter:   キーワード（name / name:ja / メモ本文の部分一致、大文字小文字無視）。
 *     一覧・まちメモ帳で共用（matchesKeyword）。メモ帳はメモ本文（memo）にも効く
 *   - typeFilter:   OSM要素種別（all | node | way | relation）
 *   - catFilter:    施設タイプラベル（facilityTypeLabel で判定）。カードに現れる種別名で一致させる。
 *     旧形式（カテゴリIDなど、現在のラベル集合にない値）はフィルタなし（全件）として扱う。
 *   - purposeFilter: 目的名（その目的に属するカテゴリのいずれかに一致するものだけ）
 *   - cuisine:      料理ジャンル（tags.cuisine の '; ' 区切り値の一部一致・大小文字無視）。
 *     選択肢は cuisineFacetValues（フィルタ適用前の結果から集計）が提供する。
 *   - wifi:         WiFi有無（all | yes | no）。wifiStatus（3状態）と一致するものだけ。
 *     未登録（unknown）は「あり」にも「なし」にも含めない。
 *   - wiki:         Wikipedia記事の有無（all | yes）。yes = tags.wikipedia タグが
 *     解釈できる（parseWikipediaTag 非 null）。wikidata タグのみのものは対象外。
 *   - power:        電源有無（all | yes）。powerStatus（3状態）で 'yes' のものだけ。
 *   - wheelchair:   車椅子対応（しきい値型の単一選択）。'all' | 'gte_partial' | 'gte_yes'。
 *     'gte_partial' = 一部対応以上（yes/designated + limited）、'gte_yes' = 対応可のみ
 *     （yes/designated）。未登録（tags.wheelchair が無い）は絞り込み指定時は該当しない。
 *   - rating:       ★評価（all | gte1〜gte4 | eq5）。rating は整数 0-5（0 = 未評価）。
 *     未評価は「すべて」にのみ該当する。まちメモ帳専用の絞り込み。
 *   - wheelchairState: 車椅子の4状態（all | yes | limited | no | unknown）。
 *     (#70) バリアフリー一覧専用。「対応施設」グループのみを絞り、
 *     「設備」「移動時の参考・注意箇所」は常に残す。bf を持たない結果（施設一覧）は影響しない。
 *   - kerbHeight:   縁石の高さ（any | flat | low | high | unknown）。
 *     bf を持つ結果のみ kerbHeightClass（barrierFreeResults.js）で分類し、
 *     一致するものだけ残す。bf を持たない結果は除外される。
 *     バリアフリー一覧専用の絞り込み（施設一覧にはUIを出さない）。
 *   - bfOnly:       「バリアフリー要素があるものだけ」チェックボックス（boolean）。
 *     ON時、hasBarrierFreeFeature（barrierFreeResults.js）が true の結果だけ残す
 *     （点字ブロック yes/separate・縁石・音声/振動案内信号・エレベーター・
 *     スロープ・車椅子対応 yes/designated/limited・車椅子トイレ）。
 *     単なる歩道・階段・未記録の要素は除外される。バリアフリー一覧専用。
 *   - tactile:      点字ブロック（all | yes | no | unknown）。
 *     tactilePavingState（barrierFreeResults.js）で分類する。
 *     'yes' = tactile_paving が yes/separate、'no' = no、'unknown' = タグ未記録。
 *     バリアフリー一覧専用の絞り込み（施設一覧にはUIを出さない）。
 *   - sortDir:      施設名で並び替え（none | asc | desc）
 *
 * (#44) purposeFilter は検索フォームの目的選択のミラーとして reducer（appReducer.js）が
 * 同期する。カテゴリが設定されている間は purposeFilter は空になる（カテゴリ > 目的 の優先度）。
 * catFilter は表示フィルタとしてカードに現れる施設タイプラベル（日本語）の配列を保持する。
 */
import { categoryMatchesElement } from './categoryMatch'
import { facilityAliases, facilityName, facilityTypeLabel } from './facilityLabels'
import { getCategoriesForPurpose, getCategoryById } from '../data/categories'
import { kerbHeightClass, barrierFreeGroup, hasBarrierFreeFeature, tactilePavingState } from './barrierFreeResults'
import { wheelchairState } from './accessibility'
import { powerStatus, wifiStatus } from './powerWifi'
import { parseWikipediaTag } from './wikipedia'


// ===== 料理ジャンルファセット（cuisine） =====

/**
 * cuisine タグ値 → 日本語表示ラベル の辞書（一般的な値のみ）。
 * 載っていない値はそのまま表示する（cuisineFacetValues がフォールバック）。
 */
const CUISINE_LABELS = {
  ramen: 'ラーメン',
  udon: 'うどん',
  soba: 'そば',
  sushi: '寿司',
  japanese: '和食',
  tempura: '天ぷら',
  ramen_bar: 'ラーメン',
  italian: 'イタリアン',
  chinese: '中華',
  french: 'フレンチ',
  indian: 'インド料理',
  nepalese: 'ネパール料理',
  thai: 'タイ料理',
  vietnamese: 'ベトナム料理',
  korean: '韓国料理',
  malay: 'マレー料理',
  burger: 'ハンバーガー',
  pizza: 'ピザ',
  steak: 'ステーキ',
  barbecue: 'バーベキュー',
  yakiniku: '焼肉',
  izakaya: '居酒屋',
  curry: 'カレー',
  noodle: '麺',
  pasta: 'パスタ',
  bakery: 'パン',
  bread: 'パン',
  sweets: 'スイーツ',
  dessert: 'スイーツ',
  ice_cream: 'アイスクリーム',
  cafe: 'カフェ',
  coffee_shop: 'カフェ',
  tea: 'お茶',
  beer: 'ビール',
  wine: 'ワイン',
  bar: 'バー',
  pub: 'パブ',
  fast_food: 'ファストフード',
  mexican: 'メキシカン',
  spanish: 'スペイン料理',
  greek: 'ギリシャ料理',
  turkish: 'トルコ料理',
  persian: 'ペルシア料理',
  moroccan: 'モロッコ料理',
  russian: 'ロシア料理',
  american: 'アメリカ料理',
  australian: 'オーストラリア料理',
  brazilian: 'ブラジル料理',
  swiss: 'スイス料理',
  dutch: 'オランダ料理',
  scandinavian: '北欧料理',
  mediterranean: '地中海料理',
  seafood: '海鮮',
  vegetarian: 'ベジタリアン',
  vegan: 'ヴィーガン',
  halal: 'ハラル',
  kosher: 'コーシャ',
  buffet: 'ビュッフェ',
  beef_bowl: '牛丼',
  steak_house: 'ステーキ',
  okonomiyaki: 'お好み焼き',
  takoyaki: 'たこ焼き',
  yakitori: '焼き鳥',
  tonkatsu: 'とんかつ',
  kushiyaki: '串焼き',
  teppanyaki: '鉄板焼き',
  monjayaki: 'もんじゃ焼き',
  shabu_shabu: 'しゃぶしゃぶ',
  sukiyaki: 'すき焼き',
  jingisukan: 'ジンギスカン',
  champon: 'ちゃんぽん',
  sara_udon: '皿うどん',
  donburi: '丼',
  bento: '弁当',
  onigiri: 'おにぎり',
  unagi: 'うなぎ',
  fugu: 'ふぐ',
  horumon: 'ホルモン',
  taiyaki: 'たい焼き',
  wagashi: '和菓子',
  kakigori: 'かき氷',
  crepe: 'クレープ',
  donut: 'ドーナツ',
  donuts: 'ドーナツ',
  sandwich: 'サンドイッチ',
  hot_dog: 'ホットドッグ',
  fried_chicken: 'フライドチキン',
  chicken: 'チキン',
  kebab: 'ケバブ',
  tacos: 'タコス',
  burrito: 'ブリトー',
  fish_and_chips: 'フィッシュ＆チップス',
  german: 'ドイツ料理',
  british: 'イギリス料理',
  taiwanese: '台湾料理',
  cantonese: '広東料理',
  sichuan: '四川料理',
  dim_sum: '点心',
  hot_pot: '火鍋',
  pho: 'フォー',
  banh_mi: 'バインミー',
  pad_thai: 'パッタイ',
  indonesian: 'インドネシア料理',
  filipino: 'フィリピン料理',
  peruvian: 'ペルー料理',
  ethiopian: 'エチオピア料理',
  lebanese: 'レバノン料理',
  hawaiian: 'ハワイアン',
  bubble_tea: 'タピオカ',
  smoothie: 'スムージー',
  juice: 'ジュース',
  chocolate: 'チョコレート',
  salad: 'サラダ',
  soup: 'スープ',
  breakfast: '朝食',
  local: '郷土料理',
  regional: '郷土料理'
}

/**
 * 結果の tags.cuisine（';' 区切り）を集計したファセット値を返す。
 *
 * - 値は小文字に正規化して集計する（'Ramen' と 'ramen' は同一値）。
 *   フィルタ（applyResultFilters の cuisine）も大小文字無視で判定するため、
 *   チップの value とフィルタ値を同じ正規化で扱える。
 * - label は CUISINE_LABELS の日本語表記。載っていない値はそのまま。
 * - count の多い順に並び、同件数の場合は値の昇順で決める（安定した表示）。
 * - 最大 limit 件（既定10）まで返す。
 *
 * @param {Array} results - 料理ジャンル以外の条件を適用した結果
 * @param {number} limit - 返すファセット値の最大件数（既定10）
 * @param {string} selected - 選択中の値。0件や上位外でも解除できるように残す
 * @returns {Array<{value:string, label:string, count:number}>}
 */
/**
 * cuisine タグ値の日本語表示ラベルを返す（辞書に載っていない値はそのまま返す）。
 * チップ行（cuisineFacetValues）と折りたたみ見出し行（CuisineChips）でラベルを
 * 統一するために共用する。
 * @param {string} value - cuisine タグ値（小文字化された値）
 * @returns {string} 日本語ラベル、または生の値
 */
export function cuisineLabelOf(value) {
  return CUISINE_LABELS[value] || value
}

export function cuisineFacetValues(results, limit = 10, selected = '') {
  const counts = new Map()
  for (const r of Array.isArray(results) ? results : []) {
    const raw = r && r.tags ? r.tags.cuisine : null
    if (raw == null || raw === '') continue
    for (const part of String(raw).split(';')) {
      const value = part.trim().toLowerCase()
      if (!value) continue
      counts.set(value, (counts.get(value) || 0) + 1)
    }
  }
  const items = [...counts.entries()].map(([value, count]) => ({
    value,
    label: cuisineLabelOf(value),
    count
  }))
  items.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
  const facets = items.slice(0, limit)
  if (selected && limit > 0 && !facets.some((item) => item.value === selected)) {
    return [...facets.slice(0, limit - 1), {
      value: selected,
      label: cuisineLabelOf(selected),
      count: counts.get(selected) ?? 0,
    }]
  }
  return facets
}

/**
 * アクティブなフィルタが1つでも存在するか
 */
// ===== キーワード・WiFi・電源・車椅子・評価の判定（一覧・まちメモ帳共通） =====

/**
 * キーワード絞り込み（一覧・メモ帳で統一）:
 * 名称（name / name:ja）とメモ本文（memo）のいずれかにキーワードが
 * 部分一致すれば該当する（大文字小文字無視）。
 * 一覧の結果には memo フィールドが無いので実質 name+name:ja となる。
 */
export function matchesKeyword(item, keyword) {
  const kw = (keyword || '').trim().toLowerCase()
  if (!kw) return true
  const tags = (item && item.tags) || {}
  const haystack = [item && item.name, tags['name:ja'], tags.name, ...facilityAliases(item), item && item.memo]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(kw)
}

/**
 * WiFi 有無で絞る（'all' | 'yes' | 'no'）。
 * wifiStatus（3状態）が mode と一致するものだけ残す。
 * 'yes' = 登録されて yes、'no' = 登録されて no。未登録（unknown）はどちらにも該当しない。
 */
export function matchesWifi(item, mode) {
  if (mode === 'all') return true
  return wifiStatus((item && item.tags) || {}) === mode
}

/**
 * Wikipedia 記事の有無で絞る（'all' | 'yes'）。
 * 'yes' = tags.wikipedia タグが解釈できるものがある（parseWikipediaTag が
 * 非 null、例: 'ja:大阪城'）。wikidata タグのみのものは対象外
 * （Wikipedia記事の有無が主旨のため）。判定ロジックはリンク表示と同じ
 * wikipedia.js の parseWikipediaTag を共有する。
 */
export function matchesWiki(item, mode) {
  if (mode === 'all') return true
  return parseWikipediaTag(((item && item.tags) || {}).wikipedia) != null
}

/**
 * 電源有無で絞る（'all' | 'yes'）。
 * 「あり」のみで絞り込む仕様: powerStatus（3状態）が 'yes' のものだけ残す。
 * 'no' / 未登録（unknown）は「あり」に含まない（未登録＝なしと混同しない）。
 */
export function matchesPower(item, mode) {
  if (mode === 'all') return true
  return powerStatus((item && item.tags) || {}) === 'yes'
}

/**
 * 車椅子対応で絞る（しきい値型の単一選択: 'all' | 'gte_partial' | 'gte_yes'）。
 * 'gte_partial' = 一部対応以上（yes / designated / limited）、'gte_yes' = 対応可のみ
 * （yes / designated）。
 * 未登録（tags.wheelchair が無い）は絞り込み指定時は該当しない。
 * 旧形式（単一値 'yes'/'partial'/'no'・複数選択配列）も normalizeWheelchair で
 * 新しいしきい値値に変換して受け付ける（後方互換）。
 */
export function matchesWheelchair(item, mode) {
  const v = ((item && item.tags) || {}).wheelchair
  const m = normalizeWheelchair(mode)
  if (m === 'all') return true
  if (m === 'gte_partial') return v === 'yes' || v === 'designated' || v === 'limited'
  if (m === 'gte_yes') return v === 'yes' || v === 'designated'
  return true
}

/**
 * 車椅子フィルタの値を新しい形式（しきい値型の単一文字列）に正規化する（後方互換）。
 * 旧形式（複数選択の配列・単一文字列）の値を読み込んでも壊れないようにする（移行）。
 *
 * - 新しい形式の文字列（'all' | 'gte_partial' | 'gte_yes'）: そのまま返す
 * - 旧形式の文字列:
 *   - 'yes' → 'gte_yes'（対応可のみ）
 *   - 'partial' → 'gte_partial'（一部対応以上）
 *   - 'all' / 'no' / 不明な値 → 'all'（絞り込みなし）
 * - 旧形式の配列（複数選択）:
 *   - 'partial' を含む → 'gte_partial'（最も広いしきい値）
 *   - 'partial' を含まず 'yes' を含む → 'gte_yes'
 *   - それ以外（'no' のみ・空配列など）→ 'all'
 * - undefined / null / その他 → 'all'
 *
 * @param {*} value - wheelchair フィルタ値（文字列または配列）
 * @returns {'all'|'gte_partial'|'gte_yes'} 新しい形式の単一文字列
 */
export function normalizeWheelchair(value) {
  const VALID = ['all', 'gte_partial', 'gte_yes']
  if (Array.isArray(value)) {
    if (value.includes('partial')) return 'gte_partial'
    if (value.includes('yes')) return 'gte_yes'
    return 'all'
  }
  if (typeof value === 'string') {
    if (VALID.includes(value)) return value
    if (value === 'yes') return 'gte_yes'
    if (value === 'partial') return 'gte_partial'
    return 'all'
  }
  return 'all'
}

/**
 * 車椅子フィルタが有効か（絞り込みが掛かっているか）。
 * 単一値なら 'all' 以外、旧形式の配列なら1つ以上選択済み を判定する。
 */
function wheelchairActive(f) {
  const wc = f && f.wheelchair
  if (Array.isArray(wc)) return wc.length > 0
  return !!wc && wc !== 'all'
}

/**
 * ★評価で絞る（'all' | 'gte1'〜'gte4' | 'eq5'）。
 * rating は整数 0-5（0 = 未評価）。未評価（0）は「すべて」にのみ該当する。
 */
export function matchesRating(item, mode) {
  if (mode === 'all') return true
  const r = (item && Number.isInteger(item.rating)) ? item.rating : 0
  if (mode === 'eq5') return r === 5
  const m = /^gte(\d+)$/.exec(mode || '')
  if (m) return r >= Number(m[1])
  return false
}

/**
 * 種別フィルタ（catFilter）を正規化する。
 *
 * 状態の意味を2つに分ける:
 *  - null: 未設定（絞り込みなし）。全て表示する。
 *  - 配列: 明示的な選択。チェックされたラベルだけを表示する（空配列は0件）。
 *
 * 旧保存形式の単一ラベル（文字列）も複数選択として扱う（空文字・空白のみは未設定）。
 */
export function normalizeCategoryFilter(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' ? null : [trimmed]
  }
  if (Array.isArray(value)) {
    return [...new Set(value.filter((label) => typeof label === 'string' && label.length > 0))]
  }
  return null
}

/**
 * (#xx) 種別詳細IDから、カード・フィルタに現れる施設タイプラベルを返す。
 *
 * カテゴリの1番目のタグ（代表タグ）で合成結果を作りに facilityTypeLabel を呼ぶため、
 * 実際の検索結果と同じ解決経路（辞書→カテゴリ照合→生値）でラベルが得られる。
 * 例: 'vending_machine' → '自販機'、'convenience' → 'コンビニエンスストア'。
 * @param {string} categoryId
 * @returns {string|null}
 */
export function categoryTypeLabel(categoryId) {
  const cat = getCategoryById(categoryId)
  if (!cat || !Array.isArray(cat.tags) || cat.tags.length === 0) return null
  // (parking-split) 駐車場2種別: 合成タグ {amenity:'parking'} には名前/access/fee が
  // 無く月極・専用側に倒れるため、2種別はカテゴリのラベルをそのまま返す
  if (categoryId === 'parking_general' || categoryId === 'parking_monthly') return cat.label
  const tag = cat.tags[0]
  if (!tag?.key || !tag.values?.length) return null
  return facilityTypeLabel({ tags: { [tag.key]: tag.values[0] } })
}

// (#xx) 目的ごとの初期種別フィルタの除外対象（種別詳細ID）。検索結果画面で「買う」だけ
// 自販機を初期除外する（件数が多く初期表示では他の店に埋もれるため）。
// (parking-split) 「移動・交通」は駐車場（月極・専用）を初期除外する
// （ユーザー決定 2026-12-17）。初期検索の Overpass クエリはグループ全カテゴリの
// union なので、parking_monthly はこのラベル除外で隠す（vending_machine と同じ
// 仕組み）。種別詳細の絞り込みでは選べる。
const INITIAL_CATEGORY_EXCLUSIONS = {
  '買う': ['vending_machine'],
  '移動・交通': ['parking_monthly']
}

/**
 * (#xx) 目的ごとの初期種別フィルタ（検索結果画面で用いる初期選択）を返す。
 *
 * 除外対象のラベルが結果に存在する場合、結果の全ラベルから除外対象を取り除いた
 * 配列を返す。除外対象が結果に無い（何も除外しない）場合は null を返す（フィルタは
 * 設定しない）。目的が除外対象にない場合は null。
 * @param {string} purposeName - 目的グループ名（'買う'など）
 * @param {Array} results - 検索結果
 * @returns {Array<string>|null} 初期の catFilter、適用不要なら null
 */
export function initialCategoryFilterForPurpose(purposeName, results) {
  const excludedIds = INITIAL_CATEGORY_EXCLUSIONS[purposeName]
  if (!excludedIds || excludedIds.length === 0) return null
  const excludedLabels = new Set(excludedIds.map((id) => categoryTypeLabel(id)).filter(Boolean))
  const labels = new Set()
  for (const result of results || []) {
    const label = facilityTypeLabel(result)
    labels.add(label)
    // 取扱品によって別ラベルになる自販機も、OSM の基本タグで判定する。
    if (purposeName === '買う' && result?.tags?.amenity === 'vending_machine') {
      excludedLabels.add(label)
    }
  }
  // 除外対象のラベルが結果に無い場合は除外不要（フィルタをセットしない）
  if (![...excludedLabels].some((label) => labels.has(label))) return null
  return [...labels].filter((label) => !excludedLabels.has(label))
}

/**
 * (#xx 表示と実際の絞り込みの一致) 種別フィルタが「古い（stale）」かを判定する。
 *
 * catFilter が空でない配列なのに、そのラベルが1つも結果に存在しない状態。
 * このとき applyResultFilters は旧互換で種別絞り込みを行わない（全件表示）のに、
 * CategorySelect の表示は「種別: 選択なし」（全チェック外）になるため、
 * 表示と実際の絞り込みが矛盾する（例: 別の検索の残値で「移動・交通」検索
 * 421件が全件表示なのに「選択なし」になる。ユーザー報告 2026-12-19）。
 *
 * 空配列（明示的な選択なし＝0件）や結果が空の場合は stale ではない。
 * @param {*} catFilter - resultFilters.catFilter
 * @param {Array} results - 検索結果
 * @returns {boolean}
 */
export function isStaleCategoryFilter(catFilter, results) {
  const selected = normalizeCategoryFilter(catFilter)
  if (!Array.isArray(selected) || selected.length === 0) return false
  if (!Array.isArray(results) || results.length === 0) return false
  const labels = new Set(results.map((r) => facilityTypeLabel(r)))
  return !selected.some((label) => labels.has(label))
}

const GENRE_GROUPS = [
  { key: 'cuisine', label: '料理', labelOf: cuisineLabelOf },
  { key: 'sport', label: '競技', labels: {
    baseball: '野球', soccer: 'サッカー', tennis: 'テニス', basketball: 'バスケットボール',
    volleyball: 'バレーボール', swimming: '水泳', athletics: '陸上競技', multi: '複数競技',
  } },
  { key: 'museum', label: '展示テーマ', labels: {
    art: '美術', history: '歴史', science: '科学', railway: '鉄道', technology: '技術',
  } },
  { key: 'vending', label: '自販機の取扱品', labels: {
    drinks: '飲料', snacks: '菓子', tickets: '切符', coffee: 'コーヒー',
  } },
  { key: 'denomination', label: '宗派', labels: {
    jodo_shu: '浄土宗', jodo_shinshu: '浄土真宗', shingon_shu: '真言宗',
    soto: '曹洞宗', rinzai: '臨済宗', obaku: '黄檗宗',
    nichiren: '日蓮宗', tendai: '天台宗', zen: '禅宗',
  } },
]

function genreTokens(item, key) {
  const tags = item?.tags
  const raw = tags?.[key]
  if (typeof raw !== 'string') return []
  if (key === 'denomination') {
    const templeOrShrine = tags.building === 'temple' || tags.building === 'shrine'
      || (tags.amenity === 'place_of_worship' && ['buddhist', 'shinto'].includes(tags.religion))
    if (!templeOrShrine) return []
  }
  return raw.split(';').map((value) => value.trim().toLowerCase()).filter(Boolean)
}

const UNREGISTERED_GENRE = 'unregistered'

function genreValues(item) {
  return GENRE_GROUPS.flatMap(({ key }) => genreTokens(item, key).map((token) => `${key}:${token}`))
}

export function genreLabelOf(value) {
  if (value === UNREGISTERED_GENRE) return 'ジャンル未登録'
  const separator = value.indexOf(':')
  const key = value.slice(0, separator)
  const token = value.slice(separator + 1)
  const group = GENRE_GROUPS.find((entry) => entry.key === key)
  return group?.labelOf?.(token) ?? (Object.hasOwn(group?.labels ?? {}, token) ? group.labels[token] : token)
}

export function genreFacetGroups(items) {
  const counts = new Map()
  let unregisteredCount = 0
  for (const item of items) {
    const values = new Set(genreValues(item))
    if (values.size === 0) unregisteredCount += 1
    for (const value of values) {
      counts.set(value, (counts.get(value) ?? 0) + 1)
    }
  }
  const groups = GENRE_GROUPS.map(({ key, label }) => {
    const facets = [...counts]
      .filter(([value]) => value.startsWith(`${key}:`))
      .map(([value, count]) => ({ value, count, label: genreLabelOf(value) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ja'))
    return { key, label, facets }
  }).filter(({ facets }) => facets.length > 0)
  if (groups.length > 0 && unregisteredCount > 0) {
    groups.push({
      key: UNREGISTERED_GENRE,
      facets: [{ value: UNREGISTERED_GENRE, count: unregisteredCount, label: genreLabelOf(UNREGISTERED_GENRE) }],
    })
  }
  return groups
}

export function hasActiveFilters(filters) {
  const f = filters || {}
  return !!(
    (f.nameFilter || '').trim() ||
    (f.typeFilter && f.typeFilter !== 'all') ||
    normalizeCategoryFilter(f.catFilter) !== null ||
    (f.purposeFilter || '') ||
    Array.isArray(f.genres) ||
    (Array.isArray(f.cuisine) || (f.cuisine || '').trim() !== '') ||
    (f.wifi && f.wifi !== 'all') ||
    (f.wiki && f.wiki !== 'all') ||
    (f.power && f.power !== 'all') ||
    wheelchairActive(f) ||
    (f.rating && f.rating !== 'all') ||
    (f.wheelchairState && f.wheelchairState !== 'all') ||
    (f.kerbHeight && f.kerbHeight !== 'any') ||
    (f.bfOnly === true) ||
    (f.tactile && f.tactile !== 'all') ||
    (f.sortDir && f.sortDir !== 'none')
  )
}

/**
 * 表示フィルタを適用した結果配列を返す（新しい配列を返す。元は変更しない）
 * @param {Array} results - Overpass result 配列
 * @param {object} filters - 上記のフィルタ状態
 * @returns {Array} フィルタ＆ソート後の配列
 */
export function applyResultFilters(results, filters) {
  const f = filters || {}
  let out = results || []

  if ((f.nameFilter || '').trim()) out = out.filter((r) => matchesKeyword(r, f.nameFilter))

  if (f.typeFilter && f.typeFilter !== 'all') {
    out = out.filter((r) => r.type === f.typeFilter)
  }

  const selectedLabels = normalizeCategoryFilter(f.catFilter)
  if (selectedLabels !== null) {
    if (selectedLabels.length === 0) {
      // 明示的な空選択: チェックされたラベルが0件なので結果も0件
      out = []
    } else {
      // 他の条件を適用する前の結果に存在するラベルのみ有効。全て未知なら無条件（旧互換）。
      const labels = new Set((results || []).map((r) => facilityTypeLabel(r)))
      const validLabels = new Set(selectedLabels.filter((label) => labels.has(label)))
      if (validLabels.size) out = out.filter((r) => validLabels.has(facilityTypeLabel(r)))
    }
  }

  if (f.purposeFilter) {
    // 目的スコープ: その目的グループのカテゴリのいずれかに一致すれば残す（OR union）
    const cats = getCategoriesForPurpose(f.purposeFilter) || []
    if (cats.length > 0) {
      out = out.filter((r) => cats.some((c) => categoryMatchesElement(c.id, r)))
    }
  }

  // 料理ジャンル: tags.cuisine（';' 区切り）に値を含む結果だけ残す（部分一致・大小文字無視）
  const cuisine = Array.isArray(f.cuisine) ? f.cuisine : (f.cuisine || '').trim().toLowerCase()
  if (cuisine) {
    out = out.filter((r) => {
      const raw = r && r.tags ? r.tags.cuisine : null
      if (raw == null || raw === '') return false
      return String(raw).split(';').some((part) => {
        const token = part.trim().toLowerCase()
        return Array.isArray(cuisine) ? cuisine.includes(token) : token.includes(cuisine)
      })
    })
  }

  if (Array.isArray(f.genres)) {
    const selected = new Set(f.genres)
    out = out.filter((item) => {
      const values = genreValues(item)
      return values.length === 0 ? selected.has(UNREGISTERED_GENRE) : values.some((value) => selected.has(value))
    })
  }

  // 一覧・まちメモ帳共通: WiFi / 電源 / 車椅子 / ★評価
  if (f.wifi && f.wifi !== 'all') out = out.filter((r) => matchesWifi(r, f.wifi))
  if (f.wiki && f.wiki !== 'all') out = out.filter((r) => matchesWiki(r, f.wiki))
  if (f.power && f.power !== 'all') out = out.filter((r) => matchesPower(r, f.power))
  if (wheelchairActive(f)) out = out.filter((r) => matchesWheelchair(r, f.wheelchair))
  if (f.rating && f.rating !== 'all') out = out.filter((r) => matchesRating(r, f.rating))

  // 縁石の高さ（バリアフリー一覧専用）: bf を持つ結果のうち kerbHeightClass が
  // 一致するものだけ残し、bf を持たない結果（および縁石でない要素）は除外する
  if (f.kerbHeight && f.kerbHeight !== 'any') {
    out = out.filter((r) => {
      if (!r || !r.bf || typeof r.bf !== 'object') return false
      return kerbHeightClass(r) === f.kerbHeight
    })
  }

  // バリアフリー要素があるものだけ（バリアフリー一覧専用）:
  // hasBarrierFreeFeature（点字ブロック yes/separate・縁石・音声/振動案内信号・
  // エレベーター・スロープ・車椅子対応・車椅子トイレ）が true のものだけ残す
  if (f.bfOnly === true) {
    out = out.filter((r) => hasBarrierFreeFeature(r))
  }

  // 点字ブロックの絞り込み（バリアフリー一覧専用）:
  // tactilePavingState が 'yes'（yes/separate）/ 'no' / 'unknown'（未記録）と一致する
  // ものだけ残す。その他の記録値（'other'）は指定時のいずれにも該当しない
  if (f.tactile && f.tactile !== 'all') {
    out = out.filter((r) => tactilePavingState(r) === f.tactile)
  }

  // (#70) 車椅子の4状態（バリアフリー一覧専用）: 「対応施設」グループのみを絞り、
  // 「設備」「移動時の参考・注意箇所」は常に残す。bf を持たない結果（施設一覧）は影響しない。
  if (f.wheelchairState && f.wheelchairState !== 'all') {
    out = out.filter((r) => {
      if (!r || !r.bf || typeof r.bf !== 'object') return true
      if (barrierFreeGroup(r) !== 'facility') return true
      return wheelchairState(r.tags) === f.wheelchairState
    })
  }

  if (f.sortDir === 'asc' || f.sortDir === 'desc') {
    out = [...out].sort((a, b) => {
      const cmp = facilityName(a).localeCompare(facilityName(b), 'ja')
      return f.sortDir === 'asc' ? cmp : -cmp
    })
  }

  return out
}
