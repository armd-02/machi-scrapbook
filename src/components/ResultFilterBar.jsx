import React, { useMemo, useState, useEffect, useRef, useId } from 'react'
import { createPortal } from 'react-dom'
import MemoIcon from './mobile/MemoIcon'
import { facilityTypeLabel } from '../utils/facilityLabels'
import { cuisineLabelOf, normalizeWheelchair, normalizeCategoryFilter } from '../utils/resultFilters'

/**
 * (共通フィルタバー部品) 検索一覧（MobileListTab: POI / バリアフリー）と
 * まちメモ帳（MemochoSection）が共用するフィルタ制御と選択肢定義。
 *
 * CSSクラス構成・コントロール実装・選択肢（ラベル・値・挙動）をこのモジュールに
 * 1か所に集約し、画面側での重複定義をなくする。
 *
 * 共通6項目（両画面で同じラベル・選択肢・挙動）:
 *   キーワード(nameFilter) / カテゴリ(catFilter) / 料理ジャンル(cuisine) /
 *   WiFi(wifi) / 電源(power) / 車椅子(wheelchair)
 * 画面固有項目（このモジュールのコントロールで描画し、定義は各画面が持つ）:
 *   一覧 = 要素種別(typeFilter)・縁石の高さ(kerbHeight)
 *   メモ帳 = ★評価(rating)
 *
 * 判定ロジックは utils/resultFilters.js（applyResultFilters 等）が担当し、
 * このモジュールはUIだけを担当する。
 */

// ===== CSSクラス構成（1か所に集約） =====

const FIELD_CLASS =
  'px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500'
const CHIP_BASE = 'min-h-[44px] shrink-0 whitespace-nowrap px-2 py-2 text-xs font-medium rounded-lg border transition-colors'
const CHIP_SELECTED = 'bg-primary-600 text-white border-primary-600'
const CHIP_UNSELECTED = 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'

// ===== 横長コンパクト行レイアウト（スマホで縦長になるのを抑える） =====

/** 見出しとコントロールを横に並べる。 */
const ROW_CLASS = 'min-h-[44px] flex items-center gap-2'
/** 行内見出しのクラス（縦積みの HEADING_CLASS と同じ style token を含み、幅・padding を落とす） */
const INLINE_HEADING_CLASS =
  'shrink-0 flex items-center gap-1.5 min-h-[44px] text-sm font-medium text-slate-700'

export function PairedFilterRow({ children, className = '' }) {
  return (
    <div className={`${className} flex flex-wrap items-center gap-2 [&_select]:px-1.5 [&_select]:text-xs`}>
      {children}
    </div>
  )
}

// ===== 選択肢定義（両画面共通の単一ソース） =====

/** キーワード入力の共通ラベル（placeholder・aria-label にも使用） */
export const KEYWORD_LABEL = '名前・メモで絞り込む'

export const WIFI_OPTIONS = [
  { value: 'all', label: 'すべて' },
  { value: 'yes', label: 'WiFiあり' },
  { value: 'no', label: 'WiFiなし' },
]

export const POWER_OPTIONS = [
  { value: 'all', label: 'すべて' },
  { value: 'yes', label: '電源あり' },
]

// 車椅子対応の選択肢（しきい値型の単一選択）。
// 'gte_partial' = 一部対応以上（yes/designated + limited）、'gte_yes' = 対応可のみ
export const WHEELCHAIR_OPTIONS = [
  { value: 'all', label: 'すべて' },
  { value: 'gte_partial', label: '一部対応以上' },
  { value: 'gte_yes', label: '対応可のみ' },
]

/** filter キー → 選択肢（FilterCheckboxRow が options を渡されないときに解決用） */
const FILTER_OPTIONS = {
  wifi: WIFI_OPTIONS,
  power: POWER_OPTIONS,
}

/** ★評価の選択肢（まちメモ帳用。0 = 未評価） */
export const RATING_OPTIONS = [
  { value: 'all', label: 'すべて' },
  { value: 'gte1', label: '★1以上' },
  { value: 'gte2', label: '★2以上' },
  { value: 'gte3', label: '★3以上' },
  { value: 'gte4', label: '★4以上' },
  { value: 'eq5', label: '★5のみ' },
]

// ===== 統一「アイコン＋見出し」定義（フィルタバー全項目・id 27） =====

/**
 * フィルタバー全項目の「アイコン＋見出し」を 1 か所に集約する単一ソース。
 *
 * 共通6項目（キーワード/カテゴリ/料理/WiFi/電源/車椅子）＋
 * 画面固有項目（★評価/並び順/要素種別/縁石の高さ）のアイコンと見出しをここで
 * 定義し、一覧タブ・まちメモ帳・バリアフリー一覧のいずれでも同じ表示になる。
 *
 * アイコンはアプリ内で既に使われている表現に揃える（電源=⚡・Wi-Fi=📶 は
 * WorkspacePowerWifiSummary の集計表示、料理=🍜・カテゴリ=📁 は categories.js、
 * 車椅子=♿ はバリアフリー関連、評価=★ は RATING_OPTIONS と同じ星、
 * 並び順=↕️ は順序）。
 * (design-p3) キーワードの 🔍 絵文字は線画の虫眼鏡（MemoIcon search）に
 * 置き換えた。検索アイコンは下部ナビ・公開マップの検索ボタンと同じ線画
 * 1系統で揃える（二重表現の解消）。その他の絵文字は設備属性など「色が
 * 意味を持つ場所」の集計表現と揃えるためそのまま。
 */
export const FILTER_META = {
  keyword:     { icon: <MemoIcon name="search" />, heading: 'キーワード' },
  wifi:        { icon: '📶', heading: 'Wi-Fi' },
  power:       { icon: '⚡', heading: '電源' },
  wheelchair:  { icon: '♿', heading: '車椅子' },
  category:    { icon: '📁', heading: '種別' },
  cuisine:     { icon: '🍜', heading: '料理ジャンル' },
  rating:      { icon: '★', heading: '評価' },
  sort:        { icon: '↕️', heading: '並び順' },
  type:        { icon: '📏', heading: '要素種別' },
  kerb:        { icon: '📐', heading: '縁石の高さ' },
  tactile:     { icon: '🦯', heading: '点字ブロック' },
}

/** filter キーからアイコン・見出しを解決する（無い場合は null/null） */
function metaOf(filter) {
  return (filter && FILTER_META[filter]) || { icon: null, heading: null }
}

/** 見出しの共通スタイル（既存の料理ジャンル・視点・車椅子見出しと同一） */
const HEADING_CLASS =
  'w-full min-h-[44px] px-3 py-2 flex items-center gap-2 text-sm font-medium text-slate-700'

/**
 * (id 27) 統一「アイコン＋見出し」行。フィルタバーの全項目で同じ見た目にする。
 * アイコンは aria-hidden（装飾）で、見出しテキストは truncate ではみ出しを防ぐ。
 */
export function FilterHeading({ icon = null, heading = null }) {
  if (!heading && !icon) return null
  return (
    <span className={INLINE_HEADING_CLASS}>
      {icon ? <span aria-hidden="true" className="shrink-0 leading-none">{icon}</span> : null}
      {heading ? <span className="whitespace-nowrap">{heading}</span> : null}
    </span>
  )
}

// ===== コントロール =====

/**
 * フィルタ用テキスト入力（共通の見た目・クラス構成）
 * @param {string} label - placeholder・aria-label として使用
 * @param {string} value - 現在値
 * @param {(e) => void} onChange - React の input イベントハンドラ
 * @param {string} [className='w-full'] - 幅指定（w-full 等）
 * @param {string} [filter] - FILTER_META のキー（アイコン・見出しの解決）
 * @param {string|null} [heading] - 見出し文言のオーバーライド。省略時は filter 由来の
 *   見出しを使う。null を渡すと見出し文言を除去する（アイコンのみ残る）。
 *   例: キーワード行はプレースホルダ（「名前・メモで絞り込む」）で意味が伝わるため
 *   見出し文言を外し、右側をクリアシンボル用に確保する。
 * (design-p1) 入力欄内の ✕ は「入力クリア専用」（design-p1-symbols.md）:
 *   入力しているときだけ出て、クリックすると入力欄の文字だけ消す。
 *   フィルタ全クリアは文字ボタン「条件をリセット」側が担う（WorkspaceFilters 等）。
 */
export function FilterInput({ label, value, onChange, className = 'w-full', filter = null, heading = undefined }) {
  const meta = metaOf(filter)
  const finalHeading = heading === undefined ? meta.heading : heading
  // 入力が無いときは ✕ を出さない（消すものが無い）
  const hasValue = typeof value === 'string' && value !== ''
  return (
    <div className={`${className} ${ROW_CLASS}`}>
      <FilterHeading icon={meta.icon} heading={finalHeading} />
      {/* クリアシンボル用: テキストボックスを relative のラッパーで包み、シンボルは
          ボックス内の右端に重ねる。入力文字と重ならないよう右パディング（pr-10）を
          常に確保するため、シンボルの出し入れでレイアウトがずれない */}
      <div className="relative flex-1 min-w-0">
        <input
          type="text"
          value={value}
          onChange={onChange}
          placeholder={label}
          aria-label={label}
          className={`w-full min-w-0 ${FIELD_CLASS} pr-10`}
        />
        {hasValue && (
          <button
            type="button"
            onClick={() => onChange({ target: { value: '' } })}
            aria-label="キーワードをクリア"
            title="入力したキーワードを消します"
            className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md text-slate-500 flex items-center justify-center hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <span aria-hidden="true" className="text-sm leading-none">✕</span>
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * フィルタ用ドロップダウン（共通の見た目・クラス構成）
 * @param {string} label - aria-label として使用
 * @param {string} value - 現在値
 * @param {(e) => void} onChange - React の select イベントハンドラ
 * @param {React.ReactNode} children - <option> 群
 * @param {string} [className='w-full'] - 幅指定（w-full | w-36 | 'flex-1 min-w-0'）
 */
export function FilterSelect({ label, value, onChange, children, className = 'w-full', filter = null, heading = undefined }) {
  const meta = metaOf(filter)
  const finalHeading = heading === undefined ? meta.heading : heading
  return (
    <div className={`${className} ${ROW_CLASS}`}>
      <FilterHeading icon={meta.icon} heading={finalHeading} />
      <select value={value} onChange={onChange} aria-label={label} className={`flex-1 min-w-0 ${FIELD_CLASS}`}>
        {children}
      </select>
    </div>
  )
}

/**
 * フィルタチップ（単一選択ボタンの共通見た目）
 * @param {string} label - 表示ラベル
 * @param {boolean} selected - 選択中か（aria-pressed）
 * @param {() => void} onPress - クリックハンドラ
 */
export function FilterChip({ label, selected, onPress }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPress}
      className={`${CHIP_BASE} ${selected ? CHIP_SELECTED : CHIP_UNSELECTED}`}
    >
      {label}
    </button>
  )
}

const CHECKBOX_GROUP_CLASS =
  'flex-1 min-w-0 flex items-center gap-2.5 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none]'

/**
 * チップ見た目のチェックボックス（1個）。既存のチップ（FilterChip）と同じ
 * ピル形状・色・サイズ（min-h-[44px]・px-3・text-xs・font-medium・rounded-lg）
 * で描画し、チェックボックスの箱（✓）を中に残す。選択中はチップと同じ
 * primary-600 の実色ピルになり、箱は accent を white に切り替えて視認性を保つ。
 *
 * @param {boolean} checked - チェック状態
 * @param {(e) => void} onChange - input の onChange ハンドラ
 * @param {React.ReactNode} children - ラベルテキスト
 */
function CheckboxPill({ checked, onChange, children }) {
  return (
    <label
      className={`${CHIP_BASE} ${checked ? CHIP_SELECTED : CHIP_UNSELECTED} flex items-center gap-2 cursor-pointer select-none`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className={`w-4 h-4 shrink-0 ${checked ? 'accent-white' : 'accent-primary-600'}`}
      />
      <span className="whitespace-nowrap">{children}</span>
    </label>
  )
}

/**
 * 単一条件的なチェックボックス（1個）。バリアフリー一覧の
 * 「バリアフリー要素があるものだけ」のようなオン/オフ絞り込み用に、
 * CheckboxPill と同じピル形状で1個だけを描画する。
 *
 * @param {string} label - ラベルテキスト兼 aria-label
 * @param {boolean} checked - チェック状態
 * @param {(checked: boolean) => void} onChange - 新しいチェック状態を渡して呼ばれる
 */
export function FilterCheckbox({ label, checked, onChange }) {
  return (
    <CheckboxPill checked={!!checked} onChange={(e) => onChange(e.target.checked)}>
      {label}
    </CheckboxPill>
  )
}

/**
 * フィルタチェックボックス行（単一選択）。Wi-Fi／電源／車椅子用に、
 * チップからチェックボックスへ置き換えて描画する（表示の圧縮のため）。
 *
 * チップと同じ「一度に1つだけ選択できる」単一選択の挙動をそのまま保持しつつ、
 * 見た目をチェックボックスにする。選択肢配列の先頭（default、通常
 * {value:'all',label:'すべて'}）はチェックボックスとして描画せず、「全 unchecked
 * ＝ すべて（default）」で表現する。
 *   - unchecked の箱をタップ → その値を選択（他は自動で unchecked）
 *   - checked   の箱をタップ → 選択解除（全 unchecked ＝ default に戻る）
 *
 * 状態の形（単一値 'all'|'yes'|...）と絞り込みロジック（utils/resultFilters.js）
 * は変更しない。onChange には単一値を渡す（従来チップと同じ契約）。
 *
 * @param {string} label - グループの aria-label（例: 'WiFi有無で絞る'）
 * @param {string} value - 現在選択中の値（default ＝ 全 unchecked）
 * @param {(value: string) => void} onChange - 新値（default ＝ 解除）を渡して呼ばれる
 * @param {string} [filter] - FILTER_META のキー（アイコン・見出し・選択肢の解決）
 * @param {Array<{value: string, label: string}>} [options] - 選択肢（省略時は filter 由来）
 * @param {string} [className=''] - 追加クラス
 */
export function FilterCheckboxRow({ label, value, onChange, filter = null, options = null, className = '' }) {
  const meta = metaOf(filter)
  const opts = options != null ? options : ((filter && FILTER_OPTIONS[filter]) || [])
  if (!opts.length) return null
  // default（「すべて」）＝ options の先頭。チェックボックスには出さない（全 unchecked ＝ default）。
  const defaultValue = opts[0].value
  const realOptions = opts.filter((o) => o.value !== defaultValue)
  return (
    <div className={`${className} ${ROW_CLASS}`}>
      <FilterHeading icon={meta ? meta.icon : null} heading={meta ? meta.heading : null} />
      <div className={CHECKBOX_GROUP_CLASS} role="group" aria-label={label}>
        {realOptions.map((o) => {
          const checked = value === o.value
          return (
            <CheckboxPill key={o.value} checked={checked} onChange={() => onChange(checked ? defaultValue : o.value)}>
              {o.label}
            </CheckboxPill>
          )
        })}
      </div>
    </div>
  )
}

/**
 * 設備（Wi-Fi・電源・車椅子）の統合チェックボックス行。
 *
 * 3つのフィルタをまとめ、チェックボックスで絞り込む。Wi-Fi・電源は
 * 独立したオン/オフ（複数 checked にできる ＝ AND）。車椅子は単一のチェックボックスで
 * 「一部対応以上」（gte_partial）を表現する（checked ＝ 'all' 以外）。unchecked ＝
 * その条件を絞らない（'all'）。従来の「なし」絞り込みは廃止（選択肢に 'no' が
 * 無いため UI から選択できない）。
 *
 * 状態は単一値のまま（Wi-Fi・電源は 'all' | 'yes'、車椅子は
 * 'all' | 'gte_partial' | 'gte_yes'）。チェック時は 'gte_partial'、外したときは
 * 'all' を onWheelchairChange に渡す。絞り込みロジック（resultFilters.js）は変更
 * しない（両方 'yes' のとき AND になるのは既存の仕来り）。共有URLなどで 'gte_yes'
 * が入っている場合は checked 表示になり、外せば 'all'、付け直せば 'gte_partial'
 * になる（「対応可のみ」の選択肢はUIから無くなる）。
 *
 * @param {string} wifiValue - 現在の Wi-Fi 状態（'all' | 'yes'）
 * @param {(v: string) => void} onWifiChange - 'yes' / 'all' を渡して呼ばれる
 * @param {string} powerValue - 現在の電源状態（'all' | 'yes'）
 * @param {(v: string) => void} onPowerChange
 * @param {string} [wheelchairValue] -現在の車椅子状態（'all' | 'gte_partial' | 'gte_yes'）
 * @param {(v: string) => void} [onWheelchairChange] - 'gte_partial' / 'all' を渡して呼ばれる
 * @param {string} [className=''] - 追加クラス
 */
export function WifiPowerRow({ wifiValue, onWifiChange, powerValue, onPowerChange, wheelchairValue, onWheelchairChange, className = '' }) {
  const wifiChecked = wifiValue === 'yes'
  const powerChecked = powerValue === 'yes'
  const wheelchairChecked = wheelchairValue != null && wheelchairValue !== 'all'
  return (
    <div className={`${className} ${ROW_CLASS}`}>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" role="group" aria-label="設備で絞る">
        <CheckboxPill checked={wifiChecked} onChange={() => onWifiChange(wifiChecked ? 'all' : 'yes')}>
          Wi-Fi
        </CheckboxPill>
        <CheckboxPill checked={powerChecked} onChange={() => onPowerChange(powerChecked ? 'all' : 'yes')}>
          電源
        </CheckboxPill>
        <CheckboxPill checked={wheelchairChecked} onChange={() => onWheelchairChange(wheelchairChecked ? 'all' : 'gte_partial')}>
          車椅子
        </CheckboxPill>
      </div>
    </div>
  )
}



/**
 * 評価フィルタ値を「点灯する星の数」に変換（0 = 未選択＝「すべて」）。
 * 'gte1'..'gte4' → 1..4、'eq5' → 5、それ以外（'all' 等）→ 0
 */
function ratingSelectedStars(value) {
  const m = /^gte([1-4])$/.exec(value || '')
  if (m) return Number(m[1])
  if (value === 'eq5') return 5
  return 0
}

/**
 * 星 n → 評価フィルタ値。★5 は「5以上」＝「5のみ」なので 'eq5'。
 * （matchesRating は gte5 と eq5 を同一挙動として扱う）
 */
function ratingValueOf(n) {
  return n === 5 ? 'eq5' : `gte${n}`
}

/**
 * ★ 評価フィルタ行（星ボタン5つ）。まちメモ帳カードの★評価行
 * （MemochoSection の MemochoCard）と同じ見た目・操作で揃える。
 *
 * - 星 n を押す →「★n以上」で絞り込む（n=1..4）。★5 は実質「★5のみ」。
 * - 選択中にもう一度同じ星を押す → 解除して「すべて」に戻る
 *   （カード側のトグル操作に合わせる）。
 * - 状態は従来どおり単一文字列（'all' | 'gte1'..'gte4' | 'eq5'）のままなので、
 *   絞り込みロジック（matchesRating / applyResultFilters）は変更しない。
 * - 見出しは他の行と同じ統一形式（★ 評価）。
 * - (design-p3) 星ボタンはタップ領域44px（size-11・星は中央に配置）。
 * - (design-p3) フィルタ適用中（'all' 以外）は星だけでなく「★n以上」／
 *   「★5のみ」の文字バッジを常時表示し、色（点灯）だけに頼らない。
 *
 * @param {string} value - 現在の評価フィルタ値（'all' = 未選択）
 * @param {(value: string) => void} onChange - 新値を渡して呼ばれる
 * @param {string} [filter='rating'] - FILTER_META のキー（アイコン・見出しの解決）
 * @param {string} [className=''] - 追加クラス
 */
export function RatingStarsRow({ value, onChange, filter = 'rating', className = '' }) {
  const meta = metaOf(filter)
  const selected = ratingSelectedStars(value)
  return (
    <div className={`${className} ${ROW_CLASS} flex-wrap`}>
      <FilterHeading icon={meta.icon} heading={meta.heading} />
      {/* 星5つの並び: カードの★評価行と同一の操作（押した星まで★・
          同じ星を再タップで解除）。タップ領域は44px（design-p3）。
          トグルのaria-pressedは現在値と一致する星だけ */}
      <div role="group" aria-label="評価で絞る" className="flex items-center gap-0">
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            aria-label={i === 5 ? '★5のみで絞り込む' : `★${i}以上で絞り込む`}
            aria-pressed={value === ratingValueOf(i)}
            onClick={() => onChange(value === ratingValueOf(i) ? 'all' : ratingValueOf(i))}
            className={`grid size-11 shrink-0 place-items-center text-base leading-none rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${
              i <= selected ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'
            }`}
          >
            {i <= selected ? '★' : '☆'}
          </button>
        ))}
      </div>
      {/* 適用中の条件を文字で常時表示（design-p3: 色だけに頼らない） */}
      {value !== 'all' && (
        <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
          {value === 'eq5' ? '★5のみ' : `★${ratingSelectedStars(value)}以上`}
        </span>
      )}
    </div>
  )
}

/**
 * 料理ジャンルのセレクト（セレクトボックス風ドロップダウン＋チェックボックス）。
 * 一覧・まちメモ帳・公開マップで共用。種別（CategorySelect）と同じ流儀に
 * 揃えた見た目・操作:
 *
 * - セレクトボックス風のボタン（summary ＋ ▾）を常に表示し、タップで
 *   ドロップダウンを開閉する（aria-expanded / aria-controls）。
 *   ボタンの summary は種別と同じ表記（「料理ジャンル: すべて」／
 *   「料理ジャンル: ラーメン」）。
 * - ドロップダウン内の選択肢は件数付き。形は選択方式で分ける
 *   （design-p4）: 単一選択＝ラジオボタン、複数選択（multiple）＝チェックボックス。
 *   単一モード: 1つ選ぶ → そのジャンルで絞り込む（他は自動で解除）。
 *   複数モード: チェックの付け外しで選択集合を作る。
 * - 解除ボタン: 複数モードは「全て解除（0件表示）」（全外し＝選択なし＝0件）、
 *   単一モードは「すべて表示に戻す」（絞り込みなしで全件表示）。
 * - facets が空（料理タグのある結果・アイテムが無い）ときは行ごと非表示。
 * - multiple を指定すると、'' は全選択、配列は選択中の値（空配列は選択なし）。
 *
 * @param {Array<{value: string, label: string, count: number}>} facets
 *   cuisineFacetValues で集計したファセット（label は日本語ラベル済み）
 * @param {string} value - 現在選択中のジャンル値（'' = 未選択）
 * @param {(value: string) => void} onChange - 新値（'' = 解除）を渡して呼ばれる
 */
export function CuisineChips({ facets, ...props }) {
  return <FacetSelect {...props} groups={[{ facets: Array.isArray(facets) ? facets : [] }]} labelOf={cuisineLabelOf} icon={FILTER_META.cuisine.icon}
    label={props.label ?? FILTER_META.cuisine.heading} />
}

export function FacetSelect({ groups, value, onChange, label, labelOf, icon, labelInButton = false, className = '', multiple = false, showEmpty = false, panelTarget = null, panelOpen, onPanelOpenChange }) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = panelOpen ?? localOpen
  const setOpen = onPanelOpenChange ?? setLocalOpen
  const rootRef = useRef(null)
  const panelRef = useRef(null)
  const buttonRef = useRef(null)
  const panelId = useId()

  useEffect(() => {
    if (!open || panelTarget) return
    const outside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target) && !panelRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, panelTarget])
  useEffect(() => {
    if (open && panelTarget) panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, panelTarget])

  const facets = groups.flatMap((group) => group.facets ?? [])
  const empty = facets.length === 0
  if (empty && !showEmpty) return null
  const disabled = empty && !value
  const expanded = open && !disabled

  const selected = Array.isArray(value) ? value : value ? [value] : multiple ? facets.map((facet) => facet.value) : []
  const selectedLabel = disabled ? '該当ジャンルなし' : selected.length === 0
    ? (multiple ? '選択なし' : 'すべて')
    : multiple && !value
      ? 'すべて'
      : (facets.find((facet) => facet.value === selected[0])?.label ?? labelOf(selected[0])) + (selected.length > 1 ? ` ほか${selected.length - 1}件` : '')

  const optionsPanel = expanded && (
    <div ref={panelRef} id={panelId} role="group" aria-label={`${label}の選択肢`} className={`${panelTarget ? 'relative min-w-0 flex min-h-0 flex-1 flex-col overflow-hidden' : 'absolute top-full left-0 z-30 min-w-48'} w-full rounded-lg border border-slate-200 bg-white shadow-lg`}>
      {/* シート内（panelTarget）では先に見出しと閉じるボタン（×）を置き、
          ×でパネルを閉じて元の絞り込み画面に戻る。リストは flex で残りを埋める。 */}
      {panelTarget && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 pl-3 pr-1">
          <span className="text-sm font-bold text-slate-800">{label}</span>
          <button type="button" aria-label={`${label}を閉じる`} onClick={() => setOpen(false)}
            className="grid size-11 place-items-center rounded-lg text-xl text-slate-600 hover:bg-slate-100">×</button>
        </div>
      )}
      <div className="flex gap-2 p-2 border-b border-slate-200">
        {multiple && <button type="button" className="min-h-[44px] px-2 text-sm text-primary-700" onClick={() => onChange('')}>全て選択</button>}
        {/* (design-p4) 解除ボタンの文言改善: 複数選択では全チェックを外すと
            選択なし＝0件表示になることを文言で示す。単一選択では
            「すべて解除」が「全部消して0件」と誤読されやすいため、
            実態（絞り込みなしで全件表示に戻る）を明示する。 */}
        <button type="button" className="min-h-[44px] px-2 text-sm text-primary-700" onClick={() => onChange(multiple ? [] : '')}>{multiple ? '全て解除（0件表示）' : 'すべて表示に戻す'}</button>
      </div>
      <div className={`${panelTarget ? 'min-h-0 flex-1 overflow-y-auto' : 'max-h-64 overflow-y-auto'}`}>
        {groups.map((group) => (
          <div key={group.key ?? label} role={group.label ? 'group' : undefined} aria-label={group.label}>
            {group.label && <p className="border-t border-slate-100 px-3 pt-2 text-xs font-semibold text-slate-600">{group.label}</p>}
            {group.facets?.map((f) => (
              <label key={f.value} className="flex items-center gap-2 min-h-[44px] px-3 text-sm hover:bg-slate-50 cursor-pointer">
                {/* (design-p4) 単一選択はラジオ・複数選択はチェックボックスと形で分ける。
                    単一モードでは同時選択1つ（他は自動解除）なので radio が形と挙動が一致する。
                    状態の形（'' or 値 / 配列）と onChange の契約は変更しない。 */}
                <input type={multiple ? 'checkbox' : 'radio'} name={multiple ? undefined : panelId} checked={selected.includes(f.value)} onChange={(event) => {
                  const checked = event.target.checked
                  if (!multiple) {
                    onChange(checked ? f.value : '')
                    return
                  }
                  const next = checked ? [...selected, f.value] : selected.filter((entry) => entry !== f.value)
                  onChange(next)
                }} />
                <span>{f.label}（{f.count.toLocaleString('ja-JP')}件）</span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </div>
  )

  return (
    <div ref={rootRef} className={`${className} ${ROW_CLASS} relative`} onKeyDown={(event) => {
      if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() }
    }}>
      <FilterHeading icon={icon} heading={labelInButton ? null : label} />
      <button ref={buttonRef} type="button" aria-label={`${label}で絞り込む`} aria-expanded={expanded} aria-controls={panelId} disabled={disabled}
        className={`flex flex-1 min-w-0 items-center gap-1 text-left disabled:text-slate-500 ${FIELD_CLASS}`} onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1 truncate">{labelInButton && `${label}: `}{selectedLabel}</span><span aria-hidden="true" className="shrink-0"> ▾</span>
      </button>
      {expanded && (panelTarget ? createPortal(optionsPanel, panelTarget) : optionsPanel)}
    </div>
  )
}

/** 結果に存在する種別を件数降順で複数選択する共通フィルタ。 */
export function CategorySelect({ items, value, onChange, className = 'w-full', filter = 'category', heading = undefined, panelTarget = null, panelOpen, onPanelOpenChange }) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = panelOpen ?? localOpen
  const setOpen = onPanelOpenChange ?? setLocalOpen
  const [vendingExpanded, setVendingExpanded] = useState(false)
  const rootRef = useRef(null)
  const panelRef = useRef(null)
  const buttonRef = useRef(null)
  const panelId = useId()
  const normalized = normalizeCategoryFilter(value)
  const { options, vendingOptions, restaurantOptions } = useMemo(() => {
    const counts = new Map()
    const vendingLabels = new Set()
    const restaurantLabels = new Set()
    for (const item of items || []) {
      const label = facilityTypeLabel(item)
      counts.set(label, (counts.get(label) || 0) + 1)
      if (item?.tags?.amenity === 'vending_machine') vendingLabels.add(label)
      if (item?.tags?.amenity === 'restaurant') restaurantLabels.add(label)
    }
    const sorted = [...counts].sort((a, b) => b[1] - a[1])
    return {
      options: sorted,
      vendingOptions: vendingLabels.size > 1 ? sorted.filter(([label]) => vendingLabels.has(label)) : [],
      restaurantOptions: sorted.filter(([label]) => restaurantLabels.has(label)),
    }
  }, [items])
  // null = 未設定（全選択）。配列 = 明示的な選択（空配列 = 選択なし）。
  const allLabels = options.map(([label]) => label)
  const selected = normalized === null ? allLabels : normalized
  const matched = selected.filter((label) => options.some(([option]) => option === label))
  // (#xx 表示と実際の絞り込みの一致) 選択ラベルが結果に1つも存在しない場合
  // （別の検索の残値など）、applyResultFilters は旧互換で種別絞り込みを行わず
  // 全件表示になる。表示を実態に合わせ「すべて」（全チェック）で示す。
  // 空配列（明示的な選択なし＝実際に0件）は対象外。
  const selectedEffective = normalized !== null && normalized.length > 0 && matched.length === 0 && options.length > 0
    ? allLabels
    : selected
  const active = selectedEffective.filter((label) => options.some(([option]) => option === label))
  const excluded = allLabels.filter((label) => !selectedEffective.includes(label))
  const vendingLabels = new Set(vendingOptions.map(([label]) => label))
  const vendingSelectedCount = active.filter((label) => vendingLabels.has(label)).length
  const vendingCount = vendingOptions.reduce((total, [, count]) => total + count, 0)
  const vendingName = '自動販売機'
  const restaurantName = 'レストラン'
  const restaurantLabels = new Set(restaurantOptions.map(([label]) => label))
  const restaurantSelectedCount = active.filter((label) => restaurantLabels.has(label)).length
  const restaurantCount = restaurantOptions.reduce((total, [, count]) => total + count, 0)
  const compactLabels = (labels, group, name) => {
    if (!group.size || ![...group].every((label) => labels.includes(label))) return labels
    const first = labels.find((label) => group.has(label))
    return labels.flatMap((label) => label === first ? [name] : group.has(label) ? [] : [label])
  }
  const summarizeLabels = (labels) => compactLabels(
    compactLabels(labels, vendingLabels, vendingName), restaurantLabels, restaurantName,
  )
  const activeSummary = summarizeLabels(active)
  const excludedSummary = summarizeLabels(excluded)
  const onlyVendingExcluded = vendingLabels.size > 0 && vendingSelectedCount === 0 && excludedSummary.length === 1
  const summary =
    normalized === null || active.length === options.length
      ? '種別: すべて'
      : active.length === 0
        ? '種別: 選択なし'
        : onlyVendingExcluded || excludedSummary.length < activeSummary.length
          // (#xx) 除外している方が少ない場合は除外側を表示（例: 「自販機を除く」）。
          // 初期フィルタで「自販機だけ外している」状態でも誤解を招かないようにする。
          ? excludedSummary.join('・') + 'を除く'
          : activeSummary[0] + (activeSummary.length > 1 ? ` ほか${activeSummary.length - 1}件` : '')
  const toggleLabels = (labels, checked) => {
    const next = new Set(selectedEffective)
    for (const label of labels) {
      if (checked) next.add(label)
      else next.delete(label)
    }
    onChange([...next])
  }
  const renderOption = ([label, count], displayLabel = label) => (
    <label key={label} className="flex items-center gap-2 min-h-[44px] px-3 text-sm hover:bg-slate-50 cursor-pointer">
      <input type="checkbox" checked={selectedEffective.includes(label)}
        onChange={(event) => toggleLabels([label], event.target.checked)} />
      <span>{displayLabel}（{count.toLocaleString('ja-JP')}件）</span>
    </label>
  )
  useEffect(() => {
    if (!open || panelTarget) return
    const outside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target) && !panelRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, panelTarget])
  useEffect(() => {
    if (open && panelTarget) panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, panelTarget])
  const meta = metaOf(filter)
  const optionsPanel = open && (
    <div ref={panelRef} id={panelId} role="group" aria-label="種別の選択肢" className={`${panelTarget ? 'relative min-w-0 flex min-h-0 flex-1 flex-col overflow-hidden' : 'absolute top-full left-0 z-30 min-w-48'} w-full rounded-lg border border-slate-200 bg-white shadow-lg`}>
      {/* シート内（panelTarget）では先に見出しと閉じるボタン（×）を置き、
          ×でパネルを閉じて元の絞り込み画面に戻る。リストは flex で残りを埋める。 */}
      {panelTarget && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 pl-3 pr-1">
          <span className="text-sm font-bold text-slate-800">種別</span>
          <button type="button" aria-label="種別を閉じる" onClick={() => setOpen(false)}
            className="grid size-11 place-items-center rounded-lg text-xl text-slate-600 hover:bg-slate-100">×</button>
        </div>
      )}
      <div className="flex gap-2 p-2 border-b border-slate-200">
        <button type="button" className="min-h-[44px] px-2 text-sm text-primary-700" onClick={() => onChange(options.map(([label]) => label))}>全て選択</button>
        {/* (design-p4) 全チェックを外すと「種別: 選択なし」＝0件表示になることを文言で示す */}
        <button type="button" className="min-h-[44px] px-2 text-sm text-primary-700" onClick={() => onChange([])}>全て解除（0件表示）</button>
      </div>
      {/* シート内（panelTarget）では flex で残りの高さいっぱいに伸ばす。通常ドロップダウンは従来どおり max-h-64 */}
      <div className={`${panelTarget ? 'min-h-0 flex-1 overflow-y-auto' : 'max-h-64 overflow-y-auto'}`}>
        {options.map((option) => {
          const [label] = option
          if (restaurantLabels.has(label)) {
            if (label !== restaurantOptions[0][0]) return null
            return (
              <label key={label} className="flex items-center gap-2 min-h-[44px] px-3 text-sm hover:bg-slate-50 cursor-pointer">
                <input type="checkbox"
                  ref={(input) => {
                    if (input) input.indeterminate = restaurantSelectedCount > 0 && restaurantSelectedCount < restaurantOptions.length
                  }}
                  checked={restaurantSelectedCount === restaurantOptions.length}
                  onChange={(event) => toggleLabels(restaurantLabels, event.target.checked)} />
                <span>{restaurantName}（{restaurantCount.toLocaleString('ja-JP')}件）</span>
              </label>
            )
          }
          if (!vendingLabels.has(label)) return renderOption(option)
          if (label !== vendingOptions[0][0]) return null
          return (
            <div key={label}>
              <div className="flex items-center gap-2 px-3 text-sm hover:bg-slate-50">
                <input type="checkbox" aria-label={vendingName}
                  ref={(input) => {
                    if (input) input.indeterminate = vendingSelectedCount > 0 && vendingSelectedCount < vendingOptions.length
                  }}
                  checked={vendingSelectedCount === vendingOptions.length}
                  onChange={(event) => toggleLabels(vendingLabels, event.target.checked)} />
                <button type="button" aria-expanded={vendingExpanded} aria-controls={`${panelId}-vending`}
                  className="flex min-h-[44px] flex-1 items-center justify-between gap-2 text-left"
                  onClick={() => setVendingExpanded(!vendingExpanded)}>
                  {vendingName}（{vendingCount.toLocaleString('ja-JP')}件）
                  <span aria-hidden="true">{vendingExpanded ? '▴' : '▾'}</span>
                </button>
              </div>
              <div id={`${panelId}-vending`} hidden={!vendingExpanded} className="ml-5 border-l border-slate-200">
                {vendingOptions.map((child) => renderOption(child, child[0] === vendingName ? '取扱品の分類なし' : child[0]))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <div ref={rootRef} className={`${className} ${ROW_CLASS} relative`} onKeyDown={(event) => {
      if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() }
    }}>
      <FilterHeading icon={meta.icon} heading={heading === undefined ? meta.heading : heading} />
      <button ref={buttonRef} type="button" aria-label="種別で絞り込む" aria-expanded={open} aria-controls={panelId}
        className={`flex flex-1 min-w-0 items-center gap-1 text-left ${FIELD_CLASS}`} onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1 truncate">{summary}</span><span aria-hidden="true" className="shrink-0"> ▾</span>
      </button>
      {open && (panelTarget ? createPortal(optionsPanel, panelTarget) : optionsPanel)}
    </div>
  )
}
