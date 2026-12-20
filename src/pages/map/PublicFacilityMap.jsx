import { useEffect, useMemo, useRef, useState } from 'react'
import { AppContext } from '../../context/AppContext'
import { createInitialState } from '../../state/appReducer'
import MobileResultsMap from '../../components/mobile/MobileResultsMap'
import AppIcon from '../../components/mobile/AppIcon'
import MobileFacilityCard from '../../components/mobile/MobileFacilityCard'
import { CategorySelect, FilterSelect, FilterCheckbox } from '../../components/ResultFilterBar'
import { fetchPublicBooks, fetchPublicBookMemos } from '../../utils/scrapbookApi'
import { booksToGroups, filterBookGroups, sortBookGroups, totalExplorationItems } from '../../utils/publicMapExplorer'
import { memoToMapItem } from '../../utils/publicMapItems'
import { memochoKeyOf } from '../../utils/memocho'
import { bundleRegisteredWays } from '../../utils/barrierFreeBundles'
import { getFacilityIcon, facilityIconUrl, FACILITY_ICON_IMG_CLASS } from '../../utils/facilityIcon'
import { facilityName, facilityTypeLabel, formatAddress } from '../../utils/facilityLabels'
import { applyResultFilters } from '../../utils/resultFilters'
import { bookTheme } from '../../utils/bookThemes'
import { bookletPolygonsGeoJSON } from '../../utils/bookletPolygons'
import { geocode } from '../../utils/geo'
import PublicDiscoveryNav from './PublicDiscoveryNav'
import { PublicMapMenu, ExploreBookCard, useBookRatings } from './PublicMapPage'
import ScrapbookHeaderLayout from '../../components/ScrapbookHeaderLayout'

const mapContext = { state: createInitialState() }

/**
 * 冊子モード（引数なし）の読み込み: 全公開冊子（books.php）を
 * /scrapbooks/ の探索一覧と同じ booksToGroups で冊子グループへ変換し、
 * 各冊子の地図ピンの代表座標（収録施設の重心）と、冊子ポリゴンのために
 * 収載施設の全座標（points: [[lon, lat], …]）を既存の施設データ
 * （memos.php・loadFacilities）から算出する。
 * 重心を求めるため全冊子の施設取得は従来（施設単位表示）と同じ経路を使う。
 * @returns {Promise<{groups: Array, failures: number}>} groups は座標付き
 *   （lat/lon は収載施設が無いとき null、points は常に配列）
 */
async function loadBooklets() {
  const groups = booksToGroups(await fetchPublicBooks(null))
  const { facilities, failures } = await loadFacilities(null, null)
  const sums = new Map()
  // 冊子ポリゴンの凸包用に、冊子ごとの全施設座標を集める
  // （重心は userid なしの book.key キー、こちらは所有者込みのキー）
  const pointsByKey = new Map()
  for (const facility of facilities) {
    for (const book of facility.books ?? []) {
      const sum = sums.get(book.key) ?? { lat: 0, lon: 0, n: 0 }
      sum.lat += facility.lat
      sum.lon += facility.lon
      sum.n += 1
      sums.set(book.key, sum)
      const pk = `${book.userid}|${book.key}`
      const list = pointsByKey.get(pk)
      if (list) list.push([facility.lon, facility.lat])
      else pointsByKey.set(pk, [[facility.lon, facility.lat]])
    }
  }
  return {
    groups: groups.map((group) => {
      const sum = sums.get(group.key)
      const points = pointsByKey.get(`${group.userid}|${group.key}`) ?? []
      return sum && sum.n > 0
        ? { ...group, lat: sum.lat / sum.n, lon: sum.lon / sum.n, points }
        : { ...group, points }
    }),
    failures,
  }
}


async function loadFacilities(owner, bookKey) {
  const groups = booksToGroups(await fetchPublicBooks(owner)).filter(
    (book) => book.userid && (!bookKey || book.key === bookKey)
  )
  const facilities = new Map()
  let failures = 0
  // 同時リクエスト数を抑え、読めない冊子があっても取得できた施設を表示する。
  for (let index = 0; index < groups.length; index += 4) {
    await Promise.all(groups.slice(index, index + 4).map(async (book) => {
      try {
        const memos = await fetchPublicBookMemos(book.userid, book.key)
        for (const memo of memos) {
          const item = memoToMapItem(memo)
          if (!item || item.lat == null || item.lon == null) continue
          const key = memochoKeyOf(item)
          if (!facilities.has(key)) facilities.set(key, { ...item, books: [] })
          const facility = facilities.get(key)
          if (!facility.books.includes(book)) facility.books.push(book)
        }
      } catch {
        failures++
      }
    }))
  }
  return { facilities: [...facilities.values()], failures, book: bookKey ? groups[0] : null }
}

/**
 * 冊子の既存詳細表示（/scrapbooks/ の詳細・PublicMapPage の直接詳細モード）への URL。
 * 所有者（userid）または冊子キー（key）がなければ null（詳細ページを開けない）。
 * テストしやすいよう component の外に置いてある
 */
export function bookletDetailUrl(group) {
  if (!group?.userid || !group?.key) return null
  return `/scrapbooks/?${new URLSearchParams({ userid: group.userid, book_key: group.key })}`
}

// 冊子ポリゴンタップの遷移先: その冊子だけの公開マップ（施設単位表示）
export function bookletMapUrl(group) {
  if (!group?.userid || !group?.key) return null
  return `/map/?${new URLSearchParams({ userid: group.userid, book_key: group.key })}`
}

// 冊子モード以外の地図に渡す空 FeatureCollection（安定参照）
const NO_POLYGONS = { type: 'FeatureCollection', features: [] }

// (bf-way-bundle-books) 点字ブロックの表示は検索結果・スクラップブックの
// 束ねカードと同じ有/無/未記録
function tactileBadgeOf(bundle) {
  return bundle.tactile === 'yes'
    ? { text: '点字ブロック 有', cls: 'bg-emerald-50 text-emerald-700' }
    : bundle.tactile === 'no'
      ? { text: '点字ブロック 無', cls: 'bg-red-50 text-red-600' }
      : { text: '点字ブロック 未記録', cls: 'bg-slate-100 text-slate-600' }
}

/**
 * (bf-way-bundle-books) 公開マップの情報パネルの束ねカード。
 * bundleRegisteredWays が表示時に束ねた登録済みウェイを1枚のカードで示す:
 * 束ね情報（名前・区間数・種別・点字ブロック）と構成ウェイ一覧（OSMリンク）を
 * 表示する。登録データは個別ウェイのまま変更されない（構成ウェイ一覧と掲載冊子
 * リンクで確認できる）。カードを閉じるのは onClose。
 */
function BundleInfoCard({ bundle, members = [], onClose, footer = null }) {
  const title = bundle.name || `${bundle.segmentCount}区間の${bundle.typeLabel}`
  const iconUrl = facilityIconUrl(getFacilityIcon({ highway: bundle.highway }))
  const tactileBadge = tactileBadgeOf(bundle)
  return (
    <div className="relative w-full rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <img src={iconUrl} alt="" aria-hidden="true" className={`h-6 w-6 shrink-0 ${FACILITY_ICON_IMG_CLASS}`} loading="lazy" />
          <h3 className="min-w-0 break-words text-base font-bold text-slate-800">{title}</h3>
        </div>
        <button type="button" aria-label="施設情報を閉じる" onClick={onClose}
          className="size-11 shrink-0 rounded-full text-slate-700 hover:bg-slate-100">×</button>
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        <span className="inline-flex items-center rounded-full bg-[#f3e8cf] text-slate-600 px-2 py-0.5 text-xs">{bundle.segmentCount}区間</span>
        <span className="inline-flex items-center rounded-full bg-[#f3e8cf] text-slate-600 px-2 py-0.5 text-xs">{bundle.typeLabel}</span>
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${tactileBadge.cls}`}>{tactileBadge.text}</span>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500">
        登録済みウェイ{bundle.segmentCount}件を表示時に束ねたカードです。登録は個別ウェイのままです。
      </p>
      <div className="mt-2 border-t border-slate-200 pt-2">
        <h4 className="text-xs font-semibold text-slate-700">構成ウェイ（{members.length}件）</h4>
        <ul className="mt-1 space-y-1 text-sm">
          {members.map((member) => (
            <li key={`${member.type}/${member.id}`}>
              <a className="inline-block break-words py-0.5 text-[var(--book-ink)] underline"
                href={`https://www.openstreetmap.org/${member.type}/${member.id}`}
                target="_blank" rel="noreferrer">
                {member.name || `${member.type}/${member.id}`}
              </a>
            </li>
          ))}
        </ul>
      </div>
      {footer}
    </div>
  )
}

/**
 * 公開マップ（/map/・独立エントリ）
 *
 * 表示モードは URL の引数で切り替える:
 * - **引数なし（冊子モード）**: 施設ではなく**公開冊子**を表示する
 *   （ユーザー指摘 2026-12-17: 「/map/ で引数の無い時は、施設ではなく、
 *   冊子を表示できますか？」）。地図は冊子単位のピン（代表座標は収載施設の
 *   重心）、一覧は冊子カード（ExploreBookCard・/scrapbooks/ の探索一覧と
 *   同じカード。評価ボタンも共用）。冊子を選ぶと既存の冊子詳細表示
 *   （/scrapbooks/?userid=&book_key=）へ進む。冊子一覧の「正」は
 *   /scrapbooks/ の探索一覧で、このページは同じ API（books.php）と
 *   同じカードコンポーネントを使う地理的な入口。
 * - **userid / book_key あり（施設モード）**: その範囲の公開施設を
 *   施設単位のピンと施設カードで表示する（従来どおり。施設単位の
 *   全体表示はここに残す）。
 */
export default function PublicFacilityMap() {
  const [params] = useState(() => new URLSearchParams(window.location.search))
  const owner = params.get('userid')
  const bookKey = params.get('book_key')
  // 引数なし = 冊子モード。userid / book_key ありは施設モード（従来どおり）
  const bookMode = !owner && !bookKey
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  // キーワード入力の表示用値（入力された大文字小文字のまま保つ）。適用値は
  // keyword（小文字化済み）で、入力の変化に即反映する（送信ボタンなし）
  const [query, setQuery] = useState('')
  const [keyword, setKeyword] = useState('')
  const [categories, setCategories] = useState(null)
  const [place, setPlace] = useState('')
  const [map, setMap] = useState(null)
  const [locating, setLocating] = useState(false)
  const [placeMessage, setPlaceMessage] = useState('')
  const [selected, setSelected] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)
  // 冊子モードの状態: 冊子グループ（代表座標付き）・選択冊子・
  // 並び順・「評価済みのみ」（いずれも /scrapbooks/ 探索一覧と同じ意味）
  const [booklets, setBooklets] = useState(null)
  const [selectedBookletKey, setSelectedBookletKey] = useState(null)
  const [bookletSort, setBookletSort] = useState('none')
  const [bookletRatedOnly, setBookletRatedOnly] = useState(false)
  const [bookletListOpen, setBookletListOpen] = useState(true)
  const bookletListRef = useRef(null)
  // 冊子カードの評価は /scrapbooks/ 探索一覧と同じフック（ratings.php へ登録し
  // サーバー返答の平均・件数・自分の評価を即反映）
  const { rateBook, ratingOverrides, ratingError, ratingInFlightKey } = useBookRatings()

  useEffect(() => {
    let active = true
    const loader = bookMode ? loadBooklets() : loadFacilities(owner, bookKey)
    loader.then(
      (result) => {
        if (!active) return
        if (bookMode) {
          setBooklets(result)
          // 地図の表示ゲート（data != null）と失敗冊数の案内は従来どおり data を使う
          setData({ facilities: [], failures: result.failures, book: null })
        } else {
          setData(result)
        }
      },
      () => { if (active) setError(bookMode ? '公開スクラップブックを読み込めませんでした。' : '公開施設を読み込めませんでした。') }
    )
    return () => { active = false }
  }, [owner, bookKey, bookMode])

  const results = useMemo(() => applyResultFilters(data?.facilities, { catFilter: categories }).filter((item) =>
    (!keyword || [facilityName(item), item.name, facilityTypeLabel(item), formatAddress(item.tags ?? {})]
      .some((text) => text?.toLowerCase().includes(keyword)))
  ), [data, keyword, categories])
  // 冊子モードの絞り込み（キーワード・並び替え・「評価済みのみ」）。
  // 判定・並び替えは /scrapbooks/ 探索一覧と同じ filterBookGroups/sortBookGroups。
  // 評価の登録直後の上書き（ratingOverrides）を反映してから絞り込む
  const filteredBooklets = useMemo(() => {
    if (!bookMode || booklets == null) return []
    const rated = booklets.groups.map((g) => (ratingOverrides[g.key] ? { ...g, ...ratingOverrides[g.key] } : g))
    return sortBookGroups(
      filterBookGroups(rated, { keyword, ratedOnly: bookletRatedOnly }),
      bookletSort
    )
  }, [bookMode, booklets, ratingOverrides, keyword, bookletRatedOnly, bookletSort])
  // 冊子モードの地図ピン: 座標を持つ冊子だけ（1冊子1ピン。代表座標は収載施設の重心）。
  // MobileResultsMap は {type, id, name, lat, lon, tags} を見るので、冊子でも
  // 同じ形の疑似結果として渡す（アイコンは既定の施設アイコンになる）
  const bookletPins = useMemo(
    () => (bookMode
      ? filteredBooklets
        .filter((group) => group.lat != null && group.lon != null)
        .map((group) => ({ type: 'booklet', id: group.key, name: group.book ?? '冊子なし', lat: group.lat, lon: group.lon, tags: {}, group }))
      : []),
    [bookMode, filteredBooklets]
  )
  // 冊子モードの地図ポリゴン: 各冊子の収載施設の全座標の凸包
  // （1件→点・2件→線・3件以上→多角形。bookletPolygons.js）。色は冊子カードの
  // テーマアクセント色と同じ。表示は絞り込み後の冊子だけ（ピンと同じ）。
  const bookletPolygons = useMemo(
    () => (bookMode ? bookletPolygonsGeoJSON(filteredBooklets) : NO_POLYGONS),
    [bookMode, filteredBooklets]
  )
  // (bf-way-bundle-books) 施設モード: 近くの同じ束ねキー（highway種別＋
  // tactile_paving）の登録済みウェイを1本のピン・1枚のカードに束ねる
  // （表示時のみ。登録データは変更しない）。束ねたピンは代表ウェイを基に
  // 束ね情報のフィールド（bundle/bundleMembers）を持っており、情報パネルは
  // BundleInfoCard で束ねカードを描画する。2区間以上の束ねのみ対象。
  const { mapResults } = useMemo(() => {
    if (bookMode) return { mapResults: bookletPins }
    const bundleByWayId = new Map()
    for (const bundle of bundleRegisteredWays(results)) {
      if (bundle.segmentCount < 2) continue
      for (const osmId of bundle.wayIds) bundleByWayId.set(osmId, bundle)
    }
    if (bundleByWayId.size === 0) return { mapResults: results }
    const membersByBundle = new Map()
    for (const item of results) {
      const bundle = bundleByWayId.get(`${item.type}/${item.id}`)
      if (!bundle) continue
      const arr = membersByBundle.get(bundle) ?? []
      arr.push(item)
      membersByBundle.set(bundle, arr)
    }
    const done = new Set()
    const out = []
    for (const item of results) {
      const bundle = bundleByWayId.get(`${item.type}/${item.id}`)
      if (!bundle) { out.push(item); continue }
      if (done.has(bundle)) continue
      done.add(bundle)
      const members = membersByBundle.get(bundle)
      // 掲載冊子は全構成ウェイの冊子の和集合（userid+key で重複除去）
      const books = []
      for (const member of members) {
        for (const book of member.books ?? []) {
          if (!books.some((b) => b.userid === book.userid && b.key === book.key)) books.push(book)
        }
      }
      out.push({
        ...item,
        name: bundle.name || `${bundle.segmentCount}区間の${bundle.typeLabel}`,
        lat: bundle.representative.lat,
        lon: bundle.representative.lon,
        books,
        bundle,
        bundleMembers: members
      })
    }
    return { mapResults: out }
  }, [bookMode, bookletPins, results])
  const selectedBooklet = useMemo(
    () => filteredBooklets.find((group) => group.key === selectedBookletKey) ?? null,
    [filteredBooklets, selectedBookletKey]
  )
  const mapTheme = bookTheme(data?.book?.theme)
  const selectedThemes = new Set(selected?.books.map((book) => bookTheme(book.theme)))
  const cardTheme = data?.book ? mapTheme
    : selectedThemes.size === 1 ? selectedThemes.values().next().value : 'natural'
  // (bf-way-bundle-books) 掲載冊子フッターは施設カード（MobileFacilityCard の
  // footer）と束ねカード（BundleInfoCard の footer）で共用する
  const booksFooter = selected && (
    <div className="border-t border-[var(--book-line)] pt-2">
    <h3 className="text-sm font-semibold text-[var(--book-ink)]">掲載されている冊子</h3>
    <ul className="text-sm">
      {selected.books.map((book) => (
        <li key={JSON.stringify([book.userid, book.key])}>
          <a className="inline-block break-words py-1 text-[var(--book-ink)] underline"
            href={`/scrapbooks/?${new URLSearchParams({ userid: book.userid, book_key: book.key })}`}>
            {book.book ?? '名称なし'}（{book.userid}）
          </a>
        </li>
      ))}
    </ul>
    </div>
  )

  // 冊子のピンタップ: 一覧の該当カードへスクロールして選択状態にする
  // （施設モードのピンタップ → 施設カードと同じ双方向の選択）
  useEffect(() => {
    if (!bookMode || selectedBookletKey == null || !bookletListOpen) return
    bookletListRef.current
      ?.querySelector(`[data-booklet-key="${CSS.escape(selectedBookletKey)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [bookMode, selectedBookletKey, bookletListOpen, filteredBooklets])

  // 冊子を選ぶ → 既存の冊子詳細表示（/scrapbooks/ の詳細）へ進む。
  // 所有者不明の冊子は詳細ページ（userid 必須）を開けないため何もしない
  const openBooklet = (group) => {
    if (!group?.userid || !group?.key) return
    window.location.href = `/scrapbooks/?${new URLSearchParams({ userid: group.userid, book_key: group.key })}`
  }

  // 冊子ポリゴンのタップ: その冊子だけの公開マップ（施設単位表示）へ切り替える
  // （2026-12-17 ユーザー依頼）。所有者不明の冊子は切り替え先 URL が作れないため何もしない
  const openBookletMapFromPolygon = (props) => {
    const url = bookletMapUrl({ userid: props?.userid, key: props?.key })
    if (url) window.location.href = url
  }

  const findPlace = async (event) => {
    event.preventDefault()
    if (!place.trim() || !map || locating) return
    setSelected(null)
    setLocating(true)
    setPlaceMessage('')
    try {
      const location = await geocode(place)
      if (!location) setPlaceMessage('該当する地名が見つかりませんでした。')
      else {
        map.easeTo({ center: [location.lon, location.lat], zoom: 15 })
        setPlaceMessage(location.displayName)
      }
    } catch {
      setPlaceMessage('地名を検索できませんでした。')
    } finally {
      setLocating(false)
    }
  }

  return (
    <AppContext.Provider value={mapContext}>
      <div data-book-theme={mapTheme} className="flex h-dvh flex-col overflow-hidden bg-white">
        <ScrapbookHeaderLayout
          title={
            <a href="/" aria-label="まちのスクラップブック本体を開く" className="flex items-center gap-2.5">
              <AppIcon className="h-9 w-9" />
              <span className="scrapbook-title text-xl font-bold">まちの公開スクラップマップ</span>
            </a>
          }
          navigation={<PublicDiscoveryNav current="map" inHeader />}
          actions={<>
            <button type="button" aria-label="検索" title="検索" aria-expanded={searchOpen} aria-controls="public-map-search"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              onClick={() => setSearchOpen(!searchOpen)}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
                <circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="m12.5 12.5 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
            <PublicMapMenu ownerUserid={owner} />
          </>}
        />
        {/* 件数表示の場所は固定: ヘッダーの直後に常時表示し、検索パネルの
            開閉で動かない位置にする（design-p4）。読み込み中・エラーも同じ行 */}
        <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-x-3 px-3 py-1.5 text-xs text-slate-700">
          {bookKey && <>
            <span>{data?.book?.book ?? '指定の冊子'}</span>
            <a href="/map/" className="text-blue-800 underline">絞り込み解除</a>
          </>}
          {!!data?.failures && <span role="alert">一部の冊子を読み込めませんでした。</span>}
          <span role="status">{error || (!data ? '読み込み中…' : bookMode ? (
            !booklets ? '読み込み中…' : filteredBooklets.length
              ? `公開中の全${booklets.groups.length.toLocaleString()}冊子のうち、該当する冊子 ${filteredBooklets.length.toLocaleString()}冊（収載施設 合計${totalExplorationItems(booklets.groups).toLocaleString()}件）`
              : '該当する冊子がありません'
          ) : (
            results.length ? `該当施設 ${results.length.toLocaleString()}件` : '該当する施設がありません'
          ))}</span>
        </div>
        {/* 検索パネル（開閉式）: キーワードは入力に即反映（design-p4: 公開マップの
            反映方式を即時に統一。/scrapbooks/ の探索一覧と同じ）。送信ボタンは
            持たせない。地名への移動はアクションなので従来どおり送信方式のまま */}
        <div id="public-map-search" hidden={!searchOpen} className="relative z-20 shrink-0 border-b border-slate-200 bg-white px-3 pt-2">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input className="min-h-11 w-64 max-w-full rounded-lg border px-3" aria-label={bookMode ? '冊子名・キーワード' : '施設名・キーワード'}
              placeholder={bookMode ? '冊子名・キーワード' : '施設名・キーワード'} value={query} onChange={(event) => {
                const value = event.target.value
                setQuery(value)
                setSelected(null)
                setSelectedBookletKey(null)
                setKeyword(value.trim().toLowerCase())
              }} />
            {bookMode ? (
              <>
                {/* 冊子モード: 冊子の一覧と同じ並び順・「評価済みのみ」（CategorySelect は
                    施設カテゴリーのものなので出さない） */}
                <FilterSelect label="並び順" value={bookletSort} onChange={(event) => setBookletSort(event.target.value)} className="w-auto flex-none">
                  <option value="none">並び順</option>
                  <option value="rating">評価が高い順</option>
                  <option value="updated">新しい順</option>
                  <option value="memo">メモ件数が多い順</option>
                </FilterSelect>
                <FilterCheckbox label="評価済みのみ" checked={bookletRatedOnly} onChange={setBookletRatedOnly} />
              </>
            ) : (
              <CategorySelect
                items={data?.facilities}
                value={categories}
                onChange={(labels) => { setSelected(null); setCategories(labels) }}
                className="min-w-0 max-w-sm flex-[1_1_12rem]"
                heading={null}
              />
            )}
          </div>
          <form className="mb-2 flex flex-wrap items-center gap-2" onSubmit={findPlace}>
            <input className="min-h-11 w-64 max-w-full rounded-lg border px-3" aria-label="地名・駅名"
              placeholder="地名・駅名" value={place} onChange={(event) => setPlace(event.target.value)} />
            <button className="min-h-11 rounded-lg border px-3" disabled={!map || locating || !place.trim()}>
              {locating ? '検索中…' : '地名へ移動'}
            </button>
          </form>
          {placeMessage && <p role="status" className="pb-2 text-sm">{placeMessage}</p>}
        </div>
        <main className="relative min-h-0 flex-1">
          {data ? (
            <MobileResultsMap fillHeight clusterPoi fitInitialResults showNavigation results={mapResults}
              polygons={bookMode ? bookletPolygons : null}
              onPolygonClick={bookMode ? openBookletMapFromPolygon : null}
              onMapReady={setMap}
              onMarkerClick={bookMode
                ? (result) => {
                  if (result?.type !== 'booklet') return
                  setSelectedBookletKey(result.id)
                  setBookletListOpen(true)
                }
                : setSelected} />
          ) : (
            <div className="grid h-full place-items-center bg-slate-50 text-sm text-slate-600">
              {error || '地図を準備しています…'}
            </div>
          )}
          {bookMode && booklets != null && (
            /* 冊子カード一覧（/scrapbooks/ の探索一覧と同じ ExploreBookCard）。
               ピンタップまたは開閉ボタンで表示を切り替える */
            <section aria-label="公開スクラップブック一覧" className="absolute inset-x-1 bottom-8 z-10 mx-auto max-w-md rounded-xl border border-slate-200 bg-white/95 shadow-lg">
              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-xs font-semibold text-slate-700">公開スクラップブック {filteredBooklets.length.toLocaleString()}冊</span>
                <button type="button" aria-expanded={bookletListOpen} aria-controls="pm-booklet-list"
                  onClick={() => setBookletListOpen((open) => !open)}
                  className="min-h-8 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50">
                  {bookletListOpen ? '一覧を閉じる' : '一覧を開く'}
                </button>
              </div>
              {ratingError != null && (
                <p role="alert" className="px-3 pb-1 text-xs text-red-600">評価を登録できませんでした: {ratingError}</p>
              )}
              {bookletListOpen && (
                <div id="pm-booklet-list" ref={bookletListRef} className="max-h-[45dvh] overflow-y-auto px-2 pb-2">
                  {filteredBooklets.length === 0 ? (
                    <p className="px-1 py-3 text-center text-sm text-slate-500">該当する冊子がありません</p>
                  ) : (
                    <ul className="card-grid">
                      {filteredBooklets.map((group) => (
                        <li key={group.key} data-booklet-key={group.key}
                          className={group.key === selectedBookletKey ? 'rounded-xl ring-2 ring-primary-500' : undefined}>
                          <ExploreBookCard
                            group={group}
                            ratingSubmitting={ratingInFlightKey === group.key}
                            onRate={(stars) => rateBook(group, stars)}
                            onSelect={() => openBooklet(group)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                  {!!booklets.failures && <p className="px-1 pt-2 text-xs text-amber-700">一部の冊子を取得できませんでした（{booklets.failures}冊）。表示件数が少なくなる場合があります。</p>}
                </div>
              )}
            </section>
          )}
          {selected && (
            <section aria-label="施設情報" data-book-theme={cardTheme}
              className="public-map-facility-panel absolute inset-x-1 bottom-8 z-10 max-h-[55%] max-w-md overflow-auto px-2 pb-3 pt-2">
              {/* (bf-way-bundle-books) 束ねたウェイのピンは束ねカードで表示する */}
              {selected.bundle ? (
                <BundleInfoCard bundle={selected.bundle} members={selected.bundleMembers}
                  onClose={() => setSelected(null)} footer={booksFooter} />
              ) : (
                <MobileFacilityCard key={memochoKeyOf(selected)} compact showMapThumb hideMemoToggle result={selected} cornerAction={
                  <button type="button" aria-label="施設情報を閉じる" onClick={() => setSelected(null)}
                    className="size-11 shrink-0 rounded-full text-slate-700 hover:bg-slate-100">×</button>
                } footer={booksFooter} />
              )}
            </section>
          )}
        </main>
      </div>
    </AppContext.Provider>
  )
}
