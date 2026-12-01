/**
 * (#63) モバイル「一般向けトップ」（クイックトップ）
 *
 * 検索タブの既定の初期表示。一般ユーザーは検索フォームの学習コストを
 * かけずに「場所 × 目的」だけで検索できるようにする:
 *
 * - QuickTopIntro: 一文の説明 ＋ 場所指定（地名・駅名入力）
 *   （トップ画面には地図を描画しない #63。「地図で見る」は結果側の導線）
 * - QuickTopTiles: 種別（目的グループ）タイル10種
 *   → タップで「選択」だけ（タップで検索しない）。
 *   タイルはすべて目的（purpose）単位で、詳しく探すの種別選択
 *   （CATEGORY_GROUPS）と同一の体系・表示順を使う（単一データソース）。
 *   バリアフリーも通常のタイルとしてグリッド内に入る（「移動・交通」の右隣）。
 *   選択中のタイルはハイライト（枠・背景色）で表示され、同時に選べるのは1つだけ
 *   （別のタイルを押すと選択が移る）。
 * - タイルの下に「検索する」ボタン: 押下（または場所入力欄で Enter）で初めて
 *   施設検索が実行される（成功でリストタブへ自動切替）。
 * - 「くわしく探す」: 従来の検索フォームへ（フォーム側には戻る導線がある）
 *
 * 「地名検索」押下時の流れ（親の handleGeocodePlace で実行）:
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
 * ② エリアが未設定なら検索せず、「先に場所を指定してください（「地名検索」
 *    か「都道府県から探す」で）」趣旨の案内を出す。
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
 * 検索範囲は「設定済みの検索エリア」（state.bbox）。「地名検索」での
 * geocode または「都道府県から探す」での自治体選択で設定される。
 * トップ画面には地図を描画しない（#63）。地図は親（MobileSearchTab）
 * が常時マウントした単一インスタンスとして保持し、フォーム表示の地図モードで
 * のみ表示される（位置・範囲はトップ⇄フォーム切替時に引き継がれる）。
 *
 * タイルはすべて目的グループ名として渡され、getPurposeUnionFilters で
 * グループ内カテゴリの union として解決される（CATEGORY_GROUPS）。
 */

import GeocodeCandidateList from '../GeocodeCandidateList'
import PlaceNameInput from '../PlaceNameInput'
import PurposeTile from '../PurposeTile'
import { CATEGORY_GROUPS } from '../../data/categories'

// 種別（目的グループ）タイル10種。
// CATEGORY_GROUPS から組み立てる（単一データソース）: ラベル・表示順・アイコン・
// 所属はすべて groups 側の定義に由来し、タイル側に複製した定義を持たない。
// すべて purpose（グループ名）単位（単一カテゴリのタイルは廃止）。
// バリアフリーも通常のタイルとしてグリッド内に入る（「移動・交通」の右隣）。
// id はグループ名（CATEGORY_GROUPS 内で一意）を使い、選択ハイライトのキーにする。
const toTile = (group) => ({ id: group.name, label: group.name, icon: group.icon, purpose: group.name })

export const QUICK_TILES = CATEGORY_GROUPS.map(toTile)

/**
 * トップ冒頭ブロック: 説明一行（「まちを探す。集める。共有する。」＋説明文）。
 * (#161) 場所指定部分は「地名・施設から探す」タブのパネルへ移され、ここでは説明文のみを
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
 * 場所指定: 地名・駅名を入力し、「地名検索」を押すと geocode → 検索エリア確定 が実行される。
 *
 * 入力欄の右に「地名検索」ボタンを置く（onGeocode を渡した場合）: 押下（または
 * 入力欄で Enter）で Nominatim ジオコードを実行し、検索エリアを設定する。
 * 施設検索は目的タイルの下にある「指定した場所と種別で検索」ボタンで行う。
 *
 * (#161) トップの「場所の指定」セクションの「地名・施設から探す」タブのパネルに
 * 配置される。ここではカード枠を持たず、パネルの padding を使う（他タブの中身と揃える）。
 *
 * @param {string} placeQuery 場所入力値（親が管理: 切替時に状態を保持）
 * @param {(value: string) => void} onPlaceQueryChange
 * @param {(() => void) | null} onGeocode 「地名検索」実行（親で Nominatim
 *   ジオコード→検索エリア設定）。入力欄で Enter を押したときにも呼ばれる
 * @param {(() => void) | null} onFocus 地名入力欄のフォーカス時（親で周辺
 *   候補の取得を起動）
 * @param {boolean} [geocodeDisabled] 「地名検索」ボタンを無効化（ジオコード実行中等）
 * @param {string | null} searchError 地名検索エラー
 * @param {string | null} [stationError] 駅ファイル（stations.json）の読み込み
 *   失敗エラー。場所入力まわりに通信エラーとして表示（駅候補は出ない）
 * @param {boolean} areaSet 検索エリアが設定済み（成功）か。true の場合、
 *   場所入力欄を緑系（緑の枠線・薄い緑の背景）に表示する
 * @param {boolean} disabled 検索中などでの無効化
 * @param {Array | null} [candidates] 入力欄の下に表示する地名候補
 *   （geocodeCandidates() の戻り値）。サジェスト（入力中の候補）と
 *   「候補が複数あります」の提示で共通。null・空配列のときは非表示。
 *   GeocodeCandidateList（共通コンポーネント）で描画される。
 * @param {string | null} [candidatesHeading] 候補リスト上部の案内文。
 *   複数候補の提示時（「候補が複数あります。選んでください。」等）、
 *   サジェスト時は null。
 * @param {((candidate: object) => void) | null} [onCandidateSelect] 候補タップ時
 *   のコールバック。候補で検索エリアを設定する（親で処理）。
 * @param {(() => void) | null} [onUseCurrentLocation] 「現在地付近」ボタン（入力欄の
 *   右・「地名検索」ボタンの隣、アイコンのみ）の押下。指定した場合にのみ表示。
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
  stationError = null,
  areaSet = false,
  geocoding = false,
  disabled = false,
  candidates = null,
  candidatesHeading = null,
  onCandidateSelect = null,
  onUseCurrentLocation = null,
  locating = false
}) {
  // 入力欄で Enter を押した場合は「地名検索」ボタンと同じ動作（ジオコード実行）
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && onGeocode && !disabled && !geocodeDisabled) {
      e.preventDefault()
      onGeocode()
    }
  }
  return (
    <section className="space-y-2" aria-label="どこで探すか" onBlur={onPlaceBlur}>
      <label htmlFor="quick-place-input" className="block text-sm font-semibold text-slate-700">
        どこあたりの場所？
      </label>
      <PlaceNameInput
        id="quick-place-input"
        value={placeQuery}
        onChange={onPlaceQueryChange}
        onKeyDown={handleKeyDown}
        onFocus={onFocus}
        onGeocode={onGeocode}
        placeholder="地名・駅名（例: 大阪駅）"
        disabled={disabled}
        geocoding={geocoding}
        geocodeDisabled={geocodeDisabled}
        areaSet={areaSet}
        onCurrentLocation={onUseCurrentLocation}
        currentLocationBusy={locating}
      />
      {/* 地名候補リスト（入力欄の下）。サジェスト（入力中の候補: 自治体＋
          Overpass 周辺キャッシュ）と「候補が複数あります」の提示で共通の
          GeocodeCandidateList を使う。候補タップで検索エリアが設定され、
          リストは閉じる（親で制御） */}
      {candidates && candidates.length > 0 && (
        <GeocodeCandidateList
          candidates={candidates}
          heading={candidatesHeading}
          onSelect={onCandidateSelect}
          disabled={disabled}
        />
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
 * 目的タイルグリッド（選択）＋「検索する」ボタン ＋ 「くわしく探す」導線。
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
 * @param {() => void} onOpenDetailed 「くわしく探す」で従来フォームへ
 * @param {boolean} searching 施設検索実行中（「検索中…」表示・無効化）
 * @param {boolean} disabled 検索中などでの無効化
 */
export function QuickTopTiles({
  onTileTap = () => {},
  onSearch = () => {},
  onOpenDetailed = () => {},
  selectedTileId = null,
  children,
  searching = false,
  disabled = false
}) {
  return (
    <>
      <section className="bg-white rounded-xl p-3 shadow-sm space-y-2" aria-label="目的から探す">
        <div className="grid grid-cols-2 gap-2">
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

        {children}
        {/* 「指定した場所と種別で検索」: 施設検索を実行する唯一のエントリ
            （設定済みエリア＋タイルで検索→一覧切替。ジオコードは行わない）。
            エリア未設定・種別未選択のまま押下しても検索は実行されず、
            親が案内表示を出す */}
        <button
          type="button"
          onClick={onSearch}
          disabled={disabled || searching}
          className="w-full min-h-[44px] text-sm font-medium bg-primary-600 text-white rounded-lg disabled:opacity-50"
        >
          {searching ? '検索中…' : '指定した場所と種別で検索'}
        </button>
      </section>

      {/* 従来の検索フォームへ (#63) */}
      <button
        type="button"
        onClick={onOpenDetailed}
        className="w-full min-h-[44px] text-sm font-medium text-primary-600 bg-white border border-primary-200 rounded-xl hover:bg-primary-50"
      >
        くわしく探す →
      </button>
    </>
  )
}

export const SEARCH_TEMPLATES = [
  {
    id: 'station-cafe',
    category: 'cafe',
    label: '高槻駅周辺のカフェ',
    description: 'JR高槻駅のすぐ近くで探す',
    icon: '☕',
    place: 'JR高槻駅周辺',
    // (#xx) 確定済みの場所の点（アプリの地名検索で得られるJR高槻駅の候補と同じ点）。
    // point に候補の boundingbox を持たせる。searchAreaFromGeocode は boundingbox の面積
    // が 1km² 以上ならそのまま検索範囲にするため、手動で地名検索してJR高槻駅の候補を
    // 選んだ場合と検索範囲が完全に一致する（点中心の ±0.75km 正方形にならない）。
    point: {
      lat: 34.8516198,
      lon: 135.6176729,
      boundingbox: { south: 34.8466198, north: 34.8566198, west: 135.6126729, east: 135.6226729 },
    },
  },
  {
    id: 'wheelchair-toilets',
    category: 'toilets',
    label: '上野公園周辺の車いす対応トイレ',
    description: '上野公園周辺で対応の登録があるトイレを探す',
    icon: '♿',
    place: '上野公園周辺',
    // (#xx) 確定済みの場所の点（アプリの地名検索で得られる上野公園の候補と同じ点）。
    // point に上野公園（公園候補）の boundingbox を持たせる。searchAreaFromGeocode は
    // boundingbox の面積が 1km² 以上ならそのまま検索範囲にするため、手動で地名検索
    // して上野公園の公園候補を選んだ場合と検索範囲が完全に一致する（点中心の ±0.75km
    // 正方形にならない）。Overpass クエリには wheelchair 条件を含めず、結果フィルタの
    // 車椅子を初期値としてチェックする。
    point: {
      lat: 35.7140191,
      lon: 139.7739291,
      boundingbox: { south: 35.7094463, north: 35.7211723, west: 139.7678948, east: 139.7786394 },
    },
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
    // (#xx) 確定済みの場所の点（アプリの地名検索で得られる東山区の候補と同じ点）。
    // point に候補の boundingbox を持たせる。searchAreaFromGeocode は boundingbox の面積
    // が 1km² 以上ならそのまま検索範囲にするため、手動で地名検索して東山区の候補を
    // 選んだ場合と検索範囲が完全に一致する（点中心の ±0.75km 正方形にならない）。
    point: {
      lat: 34.9970931,
      lon: 135.7764641,
      boundingbox: { south: 34.9699550, north: 35.0108540, west: 135.7646440, east: 135.7911370 },
    },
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
            className="flex min-h-[44px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left hover:bg-slate-50 aria-pressed:border-primary-600 aria-pressed:bg-primary-50 disabled:opacity-50"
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
