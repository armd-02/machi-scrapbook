import { useEffect, useMemo, useState } from 'react'
import { AppContext } from '../../context/AppContext'
import { createInitialState } from '../../state/appReducer'
import MobileResultsMap from '../../components/mobile/MobileResultsMap'
import AppIcon from '../../components/mobile/AppIcon'
import MobileFacilityCard from '../../components/mobile/MobileFacilityCard'
import { CategorySelect } from '../../components/ResultFilterBar'
import { fetchPublicBooks, fetchPublicBookMemos } from '../../utils/scrapbookApi'
import { booksToGroups } from '../../utils/publicMapExplorer'
import { memoToMapItem } from '../../utils/publicMapItems'
import { memochoKeyOf } from '../../utils/memocho'
import { facilityTypeLabel, formatAddress } from '../../utils/facilityLabels'
import { applyResultFilters } from '../../utils/resultFilters'
import { bookTheme } from '../../utils/bookThemes'
import { geocode } from '../../utils/geo'
import PublicDiscoveryNav from './PublicDiscoveryNav'
import { PublicMapMenu } from './PublicMapPage'
import ScrapbookHeaderLayout from '../../components/ScrapbookHeaderLayout'

const mapContext = { state: createInitialState() }

function MapCameraControls({ map }) {
  const [camera, setCamera] = useState(null)

  useEffect(() => {
    if (!map) return
    const update = () => {
      const zoom = map.getZoom().toFixed(1)
      const bearing = Math.round(map.getBearing())
      setCamera((previous) => previous?.zoom === zoom && previous.bearing === bearing
        ? previous : { zoom, bearing })
    }
    update()
    map.on('move', update)
    return () => map.off('move', update)
  }, [map])

  if (!map || !camera) return null
  return (
    <div role="group" aria-label="地図コントロール"
      className="absolute right-2 top-2 z-10 flex items-center divide-x divide-slate-200 overflow-hidden rounded-lg border border-slate-300 bg-white text-sm text-slate-700 shadow-sm">
      <button type="button" aria-label="縮小" title="縮小" className="size-11 hover:bg-slate-50" onClick={() => map.zoomOut()}>
        −
      </button>
      <span className="px-2 tabular-nums">ズーム {camera.zoom}</span>
      <button type="button" aria-label="拡大" title="拡大" className="size-11 hover:bg-slate-50" onClick={() => map.zoomIn()}>
        ＋
      </button>
      <button type="button" aria-label={`回転角度 ${camera.bearing}度。北を上に戻す`} title="北を上に戻す"
        className="flex min-h-11 items-center gap-1 px-2 tabular-nums hover:bg-slate-50" onClick={() => map.resetNorth()}>
        <span aria-hidden="true" className="inline-block" style={{ transform: `rotate(${-camera.bearing}deg)` }}>↑</span>
        {camera.bearing}°
      </button>
    </div>
  )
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

export default function PublicFacilityMap() {
  const [params] = useState(() => new URLSearchParams(window.location.search))
  const owner = params.get('userid')
  const bookKey = params.get('book_key')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [keyword, setKeyword] = useState('')
  const [categories, setCategories] = useState(null)
  const [place, setPlace] = useState('')
  const [map, setMap] = useState(null)
  const [locating, setLocating] = useState(false)
  const [placeMessage, setPlaceMessage] = useState('')
  const [selected, setSelected] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)

  useEffect(() => {
    let active = true
    loadFacilities(owner, bookKey).then(
      (result) => { if (active) setData(result) },
      () => { if (active) setError('公開施設を読み込めませんでした。') }
    )
    return () => { active = false }
  }, [owner, bookKey])

  const results = useMemo(() => applyResultFilters(data?.facilities, { catFilter: categories }).filter((item) =>
    (!keyword || [item.name, facilityTypeLabel(item), formatAddress(item.tags ?? {})]
      .some((text) => text?.toLowerCase().includes(keyword)))
  ), [data, keyword, categories])
  const mapTheme = bookTheme(data?.book?.theme)
  const selectedThemes = new Set(selected?.books.map((book) => bookTheme(book.theme)))
  const cardTheme = data?.book ? mapTheme
    : selectedThemes.size === 1 ? selectedThemes.values().next().value : 'natural'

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
              <span className="scrapbook-title text-xl font-bold">まちの公開マップ</span>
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
        <div id="public-map-search" hidden={!searchOpen} className="relative z-20 shrink-0 border-b border-slate-200 bg-white px-3 pt-2">
          <form className="mb-2 flex flex-wrap items-center gap-2" onSubmit={(event) => {
            event.preventDefault()
            setSelected(null)
            setKeyword(query.trim().toLowerCase())
          }}>
            <input className="min-h-11 w-64 max-w-full rounded-lg border px-3" aria-label="施設名・キーワード"
              placeholder="施設名・キーワード" value={query} onChange={(event) => setQuery(event.target.value)} />
            <CategorySelect
              items={data?.facilities}
              value={categories}
              onChange={(labels) => { setSelected(null); setCategories(labels) }}
              className="min-w-0 max-w-sm flex-[1_1_12rem]"
              heading={null}
            />
            <button className="min-h-11 rounded-lg bg-primary-700 px-3 text-white">施設を検索</button>
          </form>
          <form className="mb-2 flex flex-wrap items-center gap-2" onSubmit={findPlace}>
            <input className="min-h-11 w-64 max-w-full rounded-lg border px-3" aria-label="地名・駅名"
              placeholder="地名・駅名" value={place} onChange={(event) => setPlace(event.target.value)} />
            <button className="min-h-11 rounded-lg border px-3" disabled={!map || locating || !place.trim()}>
              {locating ? '検索中…' : '地名へ移動'}
            </button>
          </form>
          {placeMessage && <p role="status" className="pb-2 text-sm">{placeMessage}</p>}
        </div>
        <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-x-3 px-3 py-1.5 text-xs text-slate-700">
          {bookKey && <>
            <span>{data?.book?.book ?? '指定の冊子'}</span>
            <a href="/map/" className="text-blue-800 underline">絞り込み解除</a>
          </>}
          {!!data?.failures && <span role="alert">一部の冊子を読み込めませんでした。</span>}
          <span role="status">{error || (!data ? '読み込み中…' :
            results.length ? `該当施設 ${results.length.toLocaleString()}件` : '該当する施設がありません')}</span>
        </div>
        <main className="relative min-h-0 flex-1">
          {data ? (
            <MobileResultsMap fillHeight clusterPoi fitInitialResults results={results} onMapReady={setMap} onMarkerClick={setSelected} />
          ) : (
            <div className="grid h-full place-items-center bg-slate-50 text-sm text-slate-600">
              {error || '地図を準備しています…'}
            </div>
          )}
          <MapCameraControls map={map} />
          {selected && (
            <section aria-label="施設情報" data-book-theme={cardTheme}
              className="public-map-facility-panel absolute inset-x-1 bottom-8 z-10 max-h-[55%] max-w-md overflow-auto px-2 pb-3 pt-2">
              <MobileFacilityCard key={memochoKeyOf(selected)} compact showMapThumb hideMemoToggle result={selected} cornerAction={
                <button type="button" aria-label="施設情報を閉じる" onClick={() => setSelected(null)}
                  className="size-11 shrink-0 rounded-full text-slate-700 hover:bg-slate-100">×</button>
              } footer={<div className="border-t border-[var(--book-line)] pt-2">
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
              </div>} />
            </section>
          )}
        </main>
      </div>
    </AppContext.Provider>
  )
}
