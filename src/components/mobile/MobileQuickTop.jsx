/**
 * (#63) モバイル「一般向けトップ」（クイックトップ）
 *
 * 検索タブの既定の初期表示。一般ユーザーは検索フォームの学習コストを
 * かけずに「場所 × 目的」だけで検索できるようにする:
 *
 * - QuickTopIntro: 一文の説明 ＋ 場所指定（地名・駅名入力）
 *   （トップ画面には地図を描画しない #63。「地図で見る」は結果側の導線）
 * - QuickTopTiles: 種別（目的グループ）タイル12種
 *   → タップで「選択」だけ（タップで検索しない）。
 *   タイルはすべて目的（purpose）単位で、詳しく探すの種別選択
 *   （CATEGORY_GROUPS）と同一の体系・表示順を使う（単一データソース）。
 *   バリアフリーも通常のタイルとしてグリッド内に入る（「移動・交通」の右隣）。
 *   選択中のタイルはハイライト（枠・背景色）で表示され、同時に選べるのは1つだけ
 *   （別のタイルを押すと選択が移る）。
 * - タイルの下に「検索する」ボタン: 押下（または場所入力欄で Enter）で初めて
 *   施設検索が実行される（成功でリストタブへ自動切替）。
 *
 * 「場所検索」押下時の流れ（親の handleGeocodePlace で実行）:
 * ① 入力した地名を Nominatim でジオコードする（1リクエスト/秒の制限）。
 *    現在位置が取得できていれば viewbox（現在地中心 ±0.15度）を付けて
 *    近傍の結果を優先する。bounded=1 は付けない。
 * ② 結果が1件の場合は検索エリアを設定する（入力欄を緑にし、候補の
 *    表示名（displayName）を入力欄に入れる）。複数なら候補リストを
 *    提示し、タップでエリアを設定する（入力欄に候補の表示名が入る）。
 * ③ 0件の場合は「見つからなかった」趣旨の案内を出す。
 *
 * 「指定した場所と種別で検索」押下時の流れ（親の handleTopSearch で実行）:
 * ① ジオコードは行わない。「設定済みの検索エリア＋選ばれたタイル」で
 *    施設検索を実行するだけ。
 * ② エリアが未設定なら検索せず、「先に場所を指定してください（「場所検索」
 *    か「都道府県で探す」で）」趣旨の案内を出す。
 * ③ タイル（種別）が選ばれていなければ検索せず「種別を選んでください」
 *    趣旨の案内を出す。
 * ④ 場所と種別がそろえば、その範囲・種別で施設検索を実行する。
 *
 * 入力中のサジェストは Nominatim に問い合わせない（公開 Nominatim の利用
 * ポリシーでオートコンプリートが禁止されているため）。代わりに:
 * - 自治体候補（ローカルデータ）
 * - 周辺キャッシュ（入力欄フォーカス時に現在位置から5km圏内の駅・地区・
 *   大きな公園を Overpass で1回取得した結果）の名前部分一致
 *
 * 検索範囲は「設定済みの検索エリア」（state.bbox）。「場所検索」での
 * geocode または「都道府県で探す」での自治体選択で設定される。
 * トップ画面には地図を描画しない（#63）。地図は親（MobileSearchTab）
 * が常時マウントした単一インスタンスとして保持し、「地図で検索」タブが
 * 選択されている間にのみ表示される（位置・範囲はタブ切替時に引き継がれる）。
 *
 * タイルはすべて目的グループ名として渡され、getPurposeUnionFilters で
 * グループ内カテゴリの union として解決される（CATEGORY_GROUPS）。
 */

import GeocodeCandidateList from '../GeocodeCandidateList'
import PlaceNameInput from '../PlaceNameInput'
import PurposeTile from '../PurposeTile'
import { CATEGORY_GROUPS } from '../../data/categories'

// 種別（目的グループ）タイル12種。
// CATEGORY_GROUPS から組み立てる（単一データソース）: ラベル・表示順・アイコン・
// 所属はすべて groups 側の定義に由来し、タイル側に複製した定義を持たない。
// すべて purpose（グループ名）単位（単一カテゴリのタイルは廃止）。
// バリアフリーも通常のタイルとしてグリッド内に入る（「移動・交通」の右隣）。
// id はグループ名（CATEGORY_GROUPS 内で一意）を使い、選択ハイライトのキーにする。
const toTile = (group) => ({ id: group.name, label: group.name, icon: group.icon, purpose: group.name })

export const QUICK_TILES = CATEGORY_GROUPS.map(toTile)

/**
 * トップ冒頭ブロック: 説明一行（「まちを探す。集める。共有する。」＋説明文）。
 * (#161) 場所指定部分は「地名・施設で探す」タブのパネルへ移され、ここでは説明文のみを
 * タブの外に固定表示で残す。
 */
export function QuickTopIntro() {
  return (
    <div className="space-y-1 pt-1">
      <p className="text-base font-semibold text-slate-800">まちを探す。集める。共有する。</p>
      <p className="text-sm text-slate-600">まちのお店や施設を探して、気になる場所をまとめよう。</p>
    </div>
  )
}

/**
 * 場所指定: 地名・駅名を入力し、「場所検索」を押すと geocode → 検索エリア確定 が実行される。
 *
 * 入力欄の右に「場所検索」ボタンを置く（onGeocode を渡した場合）: 押下（または
 * 入力欄で Enter）で Nominatim ジオコードを実行し、検索エリアを設定する。
 * 施設検索は目的タイルの下にある「指定した場所と種別で検索」ボタンで行う。
 *
 * (#161) トップの「場所の指定」セクションの「地名・施設で探す」タブのパネルに
 * 配置される。ここではカード枠を持たず、パネルの padding を使う（他タブの中身と揃える）。
 *
 * @param {string} placeQuery 場所入力値（親が管理: 切替時に状態を保持）
 * @param {(value: string) => void} onPlaceQueryChange
 * @param {(() => void) | null} onGeocode 「場所検索」実行（親で Nominatim
 *   ジオコード→検索エリア設定）。入力欄で Enter を押したときにも呼ばれる
 * @param {(() => void) | null} onFocus 地名入力欄のフォーカス時（親で周辺
 *   候補の取得を起動）
 * @param {boolean} [geocodeDisabled] 「場所検索」ボタンを無効化（ジオコード実行中等）
 * @param {string | null} searchError 地名検索エラー
 * @param {string | null} [stationError] 駅ファイル（stations.json）の読み込み
 *   失敗エラー。場所入力まわりに通信エラーとして表示（駅候補は出ない）
 * @param {boolean} areaSet 検索エリアが設定済み（成功）か。true の場合、
 *   場所入力欄を緑系（緑の枠線・薄い緑の背景）に表示する
 * @param {boolean} disabled 検索中などでの無効化
 * @param {Array | null} [candidates] 入力欄に重ねて表示する地名候補
 *   （geocodeCandidates() の戻り値）。サジェスト（入力中の候補）と
 *   「候補が複数あります」の提示で共通。null・空配列のときは非表示。
 *   GeocodeCandidateList（共通コンポーネント）で描画され、入力欄の下に
 *   絶対配置で重ねる（下の要素を押し下げない。ユーザー指示 2026-12-16）。
 *   履歴表示も同じ枠を使うため同様に重ねる。
 * @param {string | null} [candidatesHeading] 候補リスト上部の案内文。
 *   複数候補の提示時（「候補が複数あります。選んでください。」等）、
 *   サジェスト時は null。
 * @param {((candidate: object) => void) | null} [onCandidateSelect] 候補タップ時
 *   のコールバック。候補で検索エリアを設定する（親で処理）。
 * @param {((candidate: object) => void) | null} [onCandidateRemove] 候補削除時
 *   のコールバック（最近使った地名の履歴×ボタン用・ユーザー提案 2026-12-19）。
 *   指定した場合、removable フラグ付きの候補行（履歴）の右側に×ボタンが出る。
 *   押下でその履歴だけが削除される（地名選択は発火しない）。
 * @param {(() => void) | null} [onUseCurrentLocation] 「現在地付近」ボタン（入力欄の
 *   右・「場所検索」ボタンの隣、アイコンのみ）の押下。指定した場合にのみ表示。
 *   押下で現在位置を確定した場所（表示名「現在地付近」）として設定する（親で処理）。
 * @param {boolean} [locating] 現在位置取得中。「現在地付近」ボタンを無効化し
 *   ボタン内をスピナーにする。
 */
export function QuickTopPlaceInput({
  placeQuery = '',
  onPlaceQueryChange = () => {},
  onGeocode = null,
  onFocus = null,
  onPlaceBlur,
  geocodeDisabled = false,
  searchError = null,
  locationError = null,
  stationError = null,
  areaSet = false,
  geocoding = false,
  disabled = false,
  candidates = null,
  candidatesHeading = null,
  placeFocused = false,
  onCandidateSelect = null,
  onCandidateRemove = null,
  onUseCurrentLocation = null,
  locating = false,
  highlight = false,
  // (#59) 同一ブロックを複数タブで描画する際（検索タブ/その他タブ）に id を衝突させない
  id = 'quick-place-input'
}) {
  // 入力欄で Enter を押した場合は「場所検索」ボタンと同じ動作（ジオコード実行）
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && onGeocode && !disabled && !geocodeDisabled) {
      e.preventDefault()
      onGeocode()
    }
  }
  const candidateList = candidates?.length > 0 && (
    <GeocodeCandidateList
      candidates={candidates}
      heading={candidatesHeading}
      onSelect={onCandidateSelect}
      onRemove={onCandidateRemove}
      disabled={disabled}
    />
  )
  const showFurtherSearch = Boolean(onGeocode && placeQuery.trim() && !areaSet && (placeFocused || candidatesHeading))

  return (
    <section className="flex flex-col gap-2" aria-label="どこで探すか" onBlur={onPlaceBlur}>
      <div>
        <label htmlFor={id} className="text-sm font-semibold text-slate-700">どこあたりの場所？</label>
        {id === 'quick-place-input-search' && <span className="ml-2 text-xs font-normal text-slate-600">例：高槻駅 カフェ</span>}
        {/* 選択後の種別表示（placeKind チップ）は廃止: 入力欄側の表示と
            重複するため（design-fix-remove-labels） */}
      </div>
      <div className="relative">
        <PlaceNameInput
          id={id}
          value={placeQuery}
          onChange={onPlaceQueryChange}
          onKeyDown={handleKeyDown}
          onFocus={onFocus}
          placeholder="地名・駅名（例: 大阪駅）"
          disabled={disabled}
          geocoding={geocoding}
          geocodeDisabled={geocodeDisabled}
          areaSet={areaSet}
          onCurrentLocation={onUseCurrentLocation}
          currentLocationBusy={locating}
          highlight={highlight}
          errorId={locationError ? `${id}-error` : undefined}
        />
        {(candidateList || showFurtherSearch) && (
          <div className="absolute inset-x-0 top-full z-40 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            {candidateList}
            {showFurtherSearch && (
              <button type="button" onMouseDown={(event) => event.preventDefault()}
                onClick={onGeocode} disabled={disabled || geocodeDisabled}
                className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-medium text-primary-700 hover:bg-primary-50 disabled:opacity-50">
                「{placeQuery.trim()}」をさらに検索
              </button>
            )}
          </div>
        )}
      </div>
      {locationError && (
        <div id={`${id}-error`} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <span className="text-sm font-medium text-red-600 whitespace-pre-line">⚠️ {locationError}</span>
        </div>
      )}
      {searchError && (
        <p role="alert" className="text-sm text-red-600">{searchError}</p>
      )}
      {stationError && (
        <p role="alert" className="text-sm text-red-600">{stationError}</p>
      )}
      {/* 成功フィードバック（「設定しました」文言）は廃止: 候補を選ぶと
          入力欄に候補の表示名が入るため、何が設定されたか欄から分かる */}
    </section>
  )
}

/**
 * 目的タイルグリッド（選択）＋「検索する」ボタン。
 *
 * タイルはタップで「選択」だけ行う（タップで検索しない）。同時に選べる
 * のは1つだけ（別のタイルを押すと選択が移る）。選択中のタイルは枠と背景色で
 * ハイライトされる。施設検索は「検索する」ボタンの押下で初めて実行される。
 *
 * @param {(tile: object) => void} onTileTap タイルタップ（親で選択だけ行う）
 * @param {React.ReactNode} [children] 検索ボタンの上に表示する条件の案内
 * @param {string | null} selectedTileId 選択中のタイルのid（ハイライト表示用）
 * @param {() => void} onSearch 「指定した場所と種別で検索」押下（親で
 *   設定済みエリア＋種別に絞った施設検索→一覧切替。ジオコードは行わない）
 * @param {boolean} searching 施設検索実行中（「検索中…」表示・無効化）
 * @param {boolean} disabled 検索中などでの無効化
 * @param {string} searchLabel 検索ボタンの文言（「地図で検索」タブでは「この範囲で検索」）
 */
export function QuickTopTiles({
  onTileTap = () => {},
  onSearch = () => {},
  selectedTileId = null,
  children,
  searching = false,
  disabled = false,
  searchLabel = '指定した場所と種別で検索'
}) {
  return (
    <section className="border-t border-[#eadfc6] p-3 space-y-2" aria-label="目的から探す">
      <div className="grid grid-cols-3 gap-2 max-[359px]:[&>button]:text-xs">
        {QUICK_TILES.map((tile) => {
          const selected = selectedTileId === tile.id
          return (
            <PurposeTile
              key={tile.id}
              icon={tile.icon}
              label={tile.label}
              state={selected ? 'selected' : 'default'}
              onClick={() => onTileTap(tile)}
              disabled={disabled}
              ariaPressed={selected}
            />
          )
        })}
      </div>

      {/* 「○○で検索中」表示は廃止（design-fix-remove-labels）: どの目的でも
          出さない。選択状態はタイル自体のハイライト（aria-pressed）で表現する */}
      {children}
      {/* 「指定した場所と種別で検索」: 施設検索を実行する唯一のエントリ
          （設定済みエリア＋タイルで検索→一覧切替。ジオコードは行わない）。
          「地図で検索」タブでは地図の現在表示範囲で検索し、文言も「この範囲で検索」になる。
          エリア未設定・種別未選択のまま押下しても検索は実行されず、
          親が案内表示を出す */}
      <button
        type="button"
        onClick={onSearch}
        disabled={disabled || searching}
        className="w-full min-h-[44px] text-sm font-medium bg-primary-600 text-white rounded-lg disabled:opacity-50"
      >
        {searching ? '検索中…' : searchLabel}
      </button>
    </section>
  )
}

export const SEARCH_TEMPLATES = [
  {
    id: 'station-cafe',
    purpose: '食べる',
    label: '高槻駅のカフェ',
    description: '高槻駅周辺で喫茶店を探す',
    icon: '☕',
    place: '高槻駅',
    resultCategory: '喫茶店',
    // (#xx) 場所は「駅サジェスト」の候補名で指定する（point・boundingbox の保持を廃止）。
    // 検索実行時に stations.json の「高槻」駅候補を解決し、地名検索と同じ経路
    // （searchAreaFromGeocode）で検索範囲を導出する。
    location: { kind: 'station', name: '高槻' },
  },
  {
    id: 'wheelchair-toilets',
    category: 'toilets',
    label: '上野公園周辺の車いす対応トイレ',
    description: '上野公園周辺で対応の登録があるトイレを探す',
    icon: '♿',
    place: '上野公園周辺',
    // (#xx) 場所は「場所検索」の候補名で指定する（point・boundingbox の保持を廃止）。
    // 検索実行時に Nominatim（geocodeCandidates）で「上野公園」の候補を解決し、
    // 地名検索と同じ経路（searchAreaFromGeocode）で検索範囲を導出する。
    location: { kind: 'geocode', name: '上野公園' },
    // 検索後の結果フィルタの初期値: 車椅子「一部対応以上」（チェック済み）
    initialWheelchairFilter: 'gte_partial',
  },
  {
    id: 'kyoto-worship',
    category: 'worship',
    label: '京都・東山の寺院・神社',
    description: '東山の寺院・神社を探す',
    icon: '⛩️',
    place: '京都・東山',
    // (#xx) 場所は「自治体候補」の名前（「東山区」）で指定する（point・boundingbox の保持を廃止）。
    // 検索実行時に municipalities.json の「東山区」候補を解決し、地名検索と同じ経路
    // （searchAreaFromGeocode）で検索範囲を導出する。
    location: { kind: 'municipality', name: '東山区' },
  },
]

export function QuickSearchTemplates({ selected, onSearch, disabled }) {
  return (
    <section aria-labelledby="search-templates-heading" className="space-y-2">
      <h2 id="search-templates-heading" className="text-base font-semibold text-slate-800">検索サンプル</h2>
      <div className="grid gap-2 lg:grid-cols-2">
        {SEARCH_TEMPLATES.map((template) => (
          <button
            key={template.id}
            type="button"
            disabled={disabled}
            aria-pressed={selected?.id === template.id}
            onClick={() => onSearch(template)}
            className="flex min-h-[44px] items-center gap-3 scrap-paper p-3 text-left hover:bg-primary-100 aria-pressed:border-primary-600 aria-pressed:bg-primary-100 disabled:opacity-50"
          >
            <span className="text-xl" aria-hidden="true">{template.icon}</span>
            <span>
              <span className="block text-sm font-semibold text-slate-800">{template.label}</span>
              <span className="block text-xs text-slate-600">{template.description}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}
