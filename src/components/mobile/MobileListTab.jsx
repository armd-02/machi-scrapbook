import { useBookPicker } from './BookPicker'
import BookToolbar from './BookToolbar'
import SelectionControls from './SelectionControls'
import WorkspaceToolButton from './WorkspaceToolButton'
import { NewBookDialog } from './BookThemePicker'
import { bookTheme } from '../../utils/bookThemes'
import OperationNotice, { useOperationNotice } from '../OperationNotice'
import { compoundCriteria } from '../../utils/compoundSearch'
import { createPortal } from 'react-dom'
import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useApp } from '../../context/AppContext'
import { applyResultFilters, hasActiveFilters, genreLabelOf, cuisineLabelOf } from '../../utils/resultFilters'
import MobileFacilityCard, { FacilityCardCheckbox } from './MobileFacilityCard'
import CollapsibleResultsMap from './CollapsibleResultsMap'
import MemoIcon from './MemoIcon'
import WorkspaceFilters from './WorkspaceFilters'
import WorkspaceHeading from './WorkspaceHeading'
import BarrierFreeLegend from '../BarrierFreeLegend'
import AddFacilityFab from './AddFacilityFab'
import {
  FilterInput, FilterSelect, FilterCheckbox, KEYWORD_LABEL
} from '../ResultFilterBar'
import AttributeCompleteness from '../AttributeCompleteness'
import WorkspacePowerWifiSummary from '../WorkspacePowerWifiSummary'
import { ATTRIBUTE_LABELS } from '../../utils/statistics'
import { barrierFreeTypeLabel, tactileStatus, lengthLabel, signalLabels, barrierFreeGroup, isFootwayWay } from '../../utils/barrierFreeResults'
import { bundleSidewalkWays } from '../../utils/barrierFreeBundles'
import BarrierFreeBundleCard from './BarrierFreeBundleCard'
import { facilityName, hasFacilityName, facilityTypeLabel } from '../../utils/facilityLabels'
import { kerbDetailLabel } from '../../utils/barrierFree'
import { barrierFreeToMapGeoJSON } from '../../utils/barrierFreeGeoJSON'
import { useCardListSnap } from '../../hooks/useCardListSnap'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { useIsMobile } from '../../hooks/useIsMobile'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import BookEditForm from './BookEditForm'
import LocalFacilityAddPanel from './LocalFacilityAddPanel'
import LocalOsmDetectedPanel from './LocalOsmDetectedPanel'
import { isValidBbox } from '../../utils/searchBbox'
import { searchCenterOf, squareBboxAround } from '../../utils/geo'
import { haversineKm } from '../../utils/nearbyCandidates'
import { useRegistrationBook } from '../../hooks/useRegistrationBook'
import { getMemochoStoreItems, isLastSaveOk, useMemocho } from '../../hooks/useMemocho'
import { memochoKeyOf, isLocalFacility } from '../../utils/memocho'
import { submitLocalFacility } from '../../utils/guildIntake'
import { useSearch } from '../../hooks/useSearch'
import { buildSearchCriteria } from '../../utils/searchCriteria'
import { DEFAULT_BOOK_NAME, DEFAULT_BOOK_ID, MAX_BOOKS, normalizeBookId } from '../../utils/scrapbooks'
import { queueDeletedBookKey } from '../../utils/deletedBookKeys'
// (registration-sync-flow-review) 手動同期（公開地図へ反映）: スクラップブック画面と同じフロー
import { useCmmSync } from '../../hooks/useCmmSync'
import { getCmmOsmSession } from '../../utils/cmmOsmSession'

/**
 * (#59) モバイル「一覧」タブ
 *
 * - 結果をカード形式で表示（施設名で地図上のピンを選択）
 * - クライアント側フィルタ: 施設名 / カテゴリ / Webサイト有無 / 並び順
 * - フィルタは AppContext（resultFilters）に保存するため、
 *   タブを離れても選択が保持される
 * - 検索0件時は「見つかりませんでした」の一文とOpenStreetMap未登録の注記を表示
 *   （0件の上部バナーは廃止済み。注記は結果欄側に寄せる）
 * - (#75) CSV/GeoJSON 保存はヘッダーのハンバーガーメニュー（HeaderMenu）へ集約
 */

const MAX_CARDS = 2000
const CARD_BATCH_SIZE = 100
const BOOK_GUIDE_KEY = 'machi-registration-guide-done-v1'
const PENDING_FACILITIES_KEY = 'machi-pending-facilities-v1'

function readPendingFacilities() {
  try {
    const items = JSON.parse(sessionStorage.getItem(PENDING_FACILITIES_KEY) || '[]')
    const savedKeys = new Set(getMemochoStoreItems().map(memochoKeyOf))
    return Array.isArray(items) ? items.filter(item => isLocalFacility(item) && !savedKeys.has(memochoKeyOf(item))) : []
  } catch { return [] }
}

function writePendingFacilities(items) {
  try {
    if (items.length) sessionStorage.setItem(PENDING_FACILITIES_KEY, JSON.stringify(items))
    else sessionStorage.removeItem(PENDING_FACILITIES_KEY)
    return true
  } catch { return false }
}

function useBookGuide(hasItems) {
  const [done, setDone] = useState(() => {
    try {
      return localStorage.getItem(BOOK_GUIDE_KEY) === '1'
    } catch {
      return false
    }
  })
  const dismiss = useCallback(() => {
    setDone(true)
    try {
      localStorage.setItem(BOOK_GUIDE_KEY, '1')
    } catch {
      // 保存できない環境でも、この画面では閉じた状態を保つ。
    }
  }, [])
  useEffect(() => {
    if (hasItems && !done && isLastSaveOk()) dismiss()
  }, [hasItems, done, dismiss])
  return { show: !done && !hasItems, dismiss }
}

// (このエリアで再検索) 地図の表示範囲（bboxOverride）で新しい検索を実行する。
// POI検索・バリアフリー検索の共通ハンドラ。
// status が 'loading' の間は何かをしない。criteria の検証が失敗した場合は
// MobileSearchTab と同じ形式でエラーを dispatch する（壊れた criteria を
// search() に渡さない）。
function useResearchArea(search) {
  const { state, dispatch } = useApp()
  return useCallback((bbox) => {
    if (state.status === 'loading') return
    const criteria = buildSearchCriteria(state, { bboxOverride: bbox })
    if (criteria.ok !== true) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        payload: criteria.message,
        errorType: 'validation',
        errorSuggestion: criteria.suggestion
      })
      return
    }
    search(criteria)
  }, [state, dispatch, search])
}

export default function MobileListTab() {
  const { state } = useApp()
  const barrierFree = state.resultKind === 'barrier_free'
  return <ResultList key={String(barrierFree)} barrierFree={barrierFree} />
}

function ResultList({ barrierFree }) {
  const listToolsId = useId()
  const isMobile = useIsMobile()
  const filterButtonRef = useRef(null)
  const { state, dispatch } = useApp()
  const { results: searchResults, status, resultFilters, searchSource, resultSample, resultCompound, resultContext } = state
  const [pendingFacilities, setPendingFacilities] = useState(readPendingFacilities)
  const results = useMemo(() => pendingFacilities.length ? [...pendingFacilities, ...searchResults] : searchResults,
    [pendingFacilities, searchResults])
  const { books, create: createBook, rename: renameBook, remove: removeBook, setDescription: setBookDescription, setTheme: setBookTheme } = useScrapbooks()
  // (#76 V3) 登録先冊子はモジュールストア＋localStorage に持ち、一覧タブと詳細シートで共有する
  const { selectedRegistrationBookId, setRegistrationBookId } = useRegistrationBook()
  const [dismissedSample, setDismissedSample] = useState(null)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [activeTool, setActiveTool] = useState(null)
  const sampleTimer = useRef(null)
  const [sampleNarrowing, setSampleNarrowing] = useState(false)
  useEffect(() => {
    if (status !== 'success' || !resultSample?.resultCategory) return
    const category = resultSample.resultCategory
    setActiveTool('filter')
    setSampleNarrowing(true)
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    sampleTimer.current = setTimeout(() => {
      dispatch({ type: 'SET_RESULT_FILTERS', payload: { catFilter: searchResults.some(item => facilityTypeLabel(item) === category) ? [category] : [] } })
      setSampleNarrowing(false)
      sampleTimer.current = null
    }, reducedMotion ? 0 : 1500)
    return () => { clearTimeout(sampleTimer.current); sampleTimer.current = null }
  }, [status, resultSample, searchResults, dispatch])
  const targetBookId = books.some((book) => book.id === selectedRegistrationBookId)
    ? selectedRegistrationBookId
    : barrierFree ? DEFAULT_BOOK_ID : ''
  // (#77 第1段階-2) ローカル施設追加フローの開閉状態。
  // 入口ボタン（一覧上部の固定領域）から開く。
  const [addLocalOpen, setAddLocalOpen] = useState(false)
  const [resultsMapCenter, setResultsMapCenter] = useState(null)
  // 結果マップの現在のズーム（追加パネルの位置選択マップに引き継ぐ。未確認なら null）
  const [resultsMapZoom, setResultsMapZoom] = useState(null)
  // 結果マップのviewport変化（中心＋ズーム）を受け取る
  const handleResultsViewportChange = (center, zoom) => {
    setResultsMapCenter(center)
    setResultsMapZoom(typeof zoom === 'number' && Number.isFinite(zoom) ? zoom : null)
  }
  // 結果マップの現在の中心を優先し、未取得なら検索範囲の中心を使う。
  // 未検索・無効bboxなら null（マップ側のフォールバックを使う）。
  const initialCenter = useMemo(() => {
    if (resultsMapCenter) return resultsMapCenter
    if (state.bbox && isValidBbox(state.bbox)) {
      return [ (state.bbox.west + state.bbox.east) / 2, (state.bbox.south + state.bbox.north) / 2 ]
    }
    return null
  }, [resultsMapCenter, state.bbox])

  // カードの距離表示の基準点: 並び順（距離の近い順）と同じ検索範囲の中心。
  // (#xx) 自治体の代表点（bbox.center）があればそれを、なければ bbox 中心
  const searchCenter = useMemo(() => searchCenterOf(state.bbox), [state.bbox])

  // (#73 U2) 保存フィードバックのトースト（約3秒で自動消滅）。
  // 取得バナーのトースト（StatusBanner）と同じ fixed＋自動消滅のパターンを倣う。
  const [memoToast, setMemoToast] = useOperationNotice()
  // (registration-sync-flow-review) 保存のおともに同期の案内を添える: 公開冊子なら
  // 「同期」で反映できることを、非公開冊子なら公開マップには反映されないことを
  // 示す（非公開冊子への登録は同期不要であることが誤解なく伝わる）。
  const syncHint = (book) => (book?.public === true
    ? '。「同期」で公開マップに反映できます'
    : '。非公開の冊子なので公開マップには反映されません')
  const handleMemoFailed = () =>
    setMemoToast({ kind: 'error', message: '保存できませんでした。容量不足の可能性があります' })

  // 別の検索画面で指定した条件を持ち込まない。
  const listFilters = useMemo(() => barrierFree
    ? { ...resultFilters, catFilter: null, purposeFilter: '', cuisine: '', genres: null, wifi: 'all', wiki: 'all', power: 'all', wheelchair: 'all' }
    : { ...resultFilters, kerbHeight: 'any', wheelchairState: 'all', bfOnly: false, tactile: 'all' },
  [barrierFree, resultFilters])

  // (#44) カテゴリ選択は表示フィルタ（resultFilters.catFilter）として扱う。
  // 選択肢はカードに現れる施設タイプラベル（日本語）で、検索フォームのカテゴリとは独立。
  const searchFormType = searchSource === 'municipality' ? 'SET_MUNICIPALITY_SEARCH' : 'SET_SIMPLE_SEARCH'

  const setFilters = (patch) => {
    if (sampleTimer.current !== null) {
      clearTimeout(sampleTimer.current)
      sampleTimer.current = null
      setSampleNarrowing(false)
    }
    dispatch({ type: 'SET_RESULT_FILTERS', payload: patch })
  }

  // (#44) PCのResultsPanelと共通のフィルタロジック（resultFilters.js）を使う
  const deferredFilters = useDeferredValue(listFilters)
  // 検索目的は新しい検索結果と同時に反映する。設備などの操作だけを遅延し、
  // 目的外の施設が検索直後に一瞬表示されるのを防ぐ。
  const displayFilters = useMemo(() => ({
    ...deferredFilters,
    purposeFilter: listFilters.purposeFilter,
  }), [deferredFilters, listFilters.purposeFilter])
  const filtered = useMemo(
    () => applyResultFilters(results, displayFilters),
    [results, displayFilters]
  )
  const filtersActive = hasActiveFilters(listFilters)
  // 検索目的と並び順は、利用者が一覧で追加した絞り込みには含めない。
  const hasExtraFilters = hasActiveFilters({ ...listFilters, purposeFilter: '', sortDir: 'none' })

  // 有効な絞り込みを一覧の件数欄で確認できるようにする。
  const filterSummary = barrierFree ? [
    (resultFilters.nameFilter || '').trim() && `キーワード「${resultFilters.nameFilter.trim()}」`,
    resultFilters.typeFilter && resultFilters.typeFilter !== 'all'
      && `要素種別: ${resultFilters.typeFilter === 'way' ? '線' : '点'}`,
    resultFilters.kerbHeight && resultFilters.kerbHeight !== 'any' && '縁石の高さ',
    resultFilters.wheelchairState && resultFilters.wheelchairState !== 'all' && '車椅子の状況',
    resultFilters.tactile && resultFilters.tactile !== 'all' && '点字ブロック',
    resultFilters.bfOnly === true && 'バリアフリー要素あり',
  ].filter(Boolean).join('・') : [
    (listFilters.nameFilter || '').trim() && `キーワード「${listFilters.nameFilter.trim()}」`,
    listFilters.wifi !== 'all' && 'Wi-Fi',
    listFilters.wiki !== 'all' && 'Wiki',
    listFilters.power !== 'all' && '電源',
    listFilters.wheelchair !== 'all' && '車椅子',
    Array.isArray(listFilters.genres) && (listFilters.genres.length
      ? `ジャンル: ${genreLabelOf(listFilters.genres[0])}` + (listFilters.genres.length > 1 ? ` ほか${listFilters.genres.length - 1}件` : '')
      : 'ジャンル: 選択なし'),
    listFilters.cuisine && `料理: ${cuisineLabelOf(listFilters.cuisine)}`,
    listFilters.sortDir !== 'none' && '並び順変更',
  ].filter(Boolean).join('・')

  const narrowing = filtersActive && filtered.length < (results || []).length
  const { place, subject } = resultContext ?? {}
  const titleSubject = barrierFree ? 'バリアフリー' : subject
  const resultTitle = `${place ? place + 'の' : ''}${titleSubject ? `「${titleSubject}」` : ''}検索結果`
  const totalLabel = `全${(results || []).length.toLocaleString()}件`
  const resultCount = narrowing ? `${totalLabel}中、${filtered.length.toLocaleString()}件を表示` : totalLabel
  const hasResults = (status === 'success' || (pendingFacilities.length > 0 && status !== 'loading')) && results.length > 0
  // (research-area-reload) 結果パネル（マップ/絞り込み/選択）が再検索中の loading で
  // アンマウントされ、検索成功後にマップが再作成されていた（白フラッシュ→タイル再取得
  // →視点リセットで「画面が再読み込みされた」ように見える）。
  // loading 中も検索前の状態（結果の有無/検索済み範囲）でパネルを維持し、
  // 成功後にマップの内容だけその場で更新する。
  const showResultsPanel = hasResults
    || (status === 'success' && !!state.resultSearchArea)
    || (status === 'loading' && ((results || []).length > 0 || !!state.resultSearchArea))
  const showBookToolbar = hasResults || status === 'success' || (status === 'loading' && showResultsPanel)
  const visible = useMemo(() => filtered.slice(0, MAX_CARDS), [filtered])
  const [cardLimit, setCardLimit] = useState(CARD_BATCH_SIZE)
  useEffect(() => { setCardLimit(CARD_BATCH_SIZE) }, [visible])
  // 一括追加のトーストで使う登録先冊子名
  const targetBook = books.find((book) => book.id === targetBookId)
  const targetBookName = targetBook?.name || DEFAULT_BOOK_NAME
  const bookPicker = useBookPicker()
  const registrationPickerRef = useRef(null)
  const [creatingBook, setCreatingBook] = useState(false)
  // (results-book-edit) 登録冊子の編集フォーム（スクラップブック画面の「冊子の管理」と
  // 同じ BookEditForm）。開いているときは登録冊子セレクトの下に出す
  const [bookEditOpen, setBookEditOpen] = useState(false)
  const [createBookError, setCreateBookError] = useState('')
  const { open: bookPickerOpen, setOpen: setBookPickerOpen } = bookPicker

  useEffect(() => {
    if (!bookPickerOpen) return
    const closeOnOutsideClick = (event) => {
      if (!registrationPickerRef.current?.contains(event.target)) setBookPickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [bookPickerOpen, setBookPickerOpen])

  const closeNewBook = () => {
    setCreatingBook(false)
    setCreateBookError('')
    bookPicker.close()
  }

  const createRegistrationBook = (name, theme) => {
    const book = createBook(name, theme, { requireSave: true })
    if (!book) {
      setCreateBookError('冊子を作成できませんでした。')
      return
    }
    setRegistrationBookId(book.id)
    closeNewBook()
  }

  const memocho = useMemocho()
  const bookGuide = useBookGuide(memocho.items.length > 0)
  // (results-book-edit) 編集対象（登録冊子）のアクティブメモ件数（削除確認の案内に表示）
  const targetBookCount = useMemo(
    () => memocho.active.filter((it) => normalizeBookId(it.bookId) === targetBookId).length,
    [memocho.active, targetBookId]
  )
  // 公開冊子の削除時には、削除内容を同期する。
  const cmmSync = useCmmSync()
  // (results-book-edit) 編集フォームからの冊子削除: スクラップブック画面の
  // handleDeleteBook と同じく、メモを「デフォルト」へ移してから削除し、
  // 公開済みなら静かに同期する（公開マップへの残存を防ぐ）
  const handleEditBookDelete = (bookId) => {
    const book = books.find((entry) => entry.id === bookId)
    if (!book || bookId === DEFAULT_BOOK_ID || cmmSync.syncing) return false
    if (!queueDeletedBookKey(book.bookKey)) return false
    memocho.moveBook(bookId, DEFAULT_BOOK_ID)
    if (!removeBook(bookId)) return false
    // 削除した冊子が登録冊子なら登録先を「デフォルト」に戻す
    // （setRegistrationBookId は不正値・未選択を 'default' に正規化して保存する）
    if (bookId === targetBookId) setRegistrationBookId('')
    const session = getCmmOsmSession()
    if (session) cmmSync.runSync(session, { silent: true })
    return true
  }

  const [checkedKeys, setCheckedKeys] = useState(() => new Set())
  const selectedItems = visible.filter((item) => checkedKeys.has(memochoKeyOf(item)))
  const registeredCount = !targetBookId ? 0 : selectedItems.filter((item) => memocho.has(memochoKeyOf(item), targetBookId)).length

  useEffect(() => {
    setCheckedKeys(new Set())
  }, [searchResults])

  useEffect(() => {
    const visibleKeys = new Set(visible.map(memochoKeyOf))
    setCheckedKeys((previous) => {
      const remaining = new Set([...previous].filter((key) => visibleKeys.has(key)))
      return remaining.size === previous.size ? previous : remaining
    })
  }, [visible])

  const checkItems = useCallback((keys, checked) => {
    setCheckedKeys((previous) => {
      const next = new Set(previous)
      for (const key of keys) {
        if (checked) next.add(key)
        else next.delete(key)
      }
      return next
    })
  }, [])

  const registrationCount = selectedItems.length - registeredCount

  const handleBulkAdd = () => {
    if (!targetBookId || registrationCount === 0) return
    const pendingKeys = new Set(pendingFacilities.map(memochoKeyOf))
    const toSubmit = selectedItems.filter(item => pendingKeys.has(memochoKeyOf(item)) && !memocho.has(memochoKeyOf(item), targetBookId))
    const added = memocho.addMany(selectedItems, targetBookId)
    if (added === 0 || !isLastSaveOk()) {
      handleMemoFailed()
      return
    }
    if (toSubmit.length) {
      const savedKeys = new Set(toSubmit.map(memochoKeyOf))
      const remaining = pendingFacilities.filter(item => !savedKeys.has(memochoKeyOf(item)))
      writePendingFacilities(remaining)
      setPendingFacilities(remaining)
      for (const facility of toSubmit) void submitLocalFacility(facility)
    }
    if (bookGuide.show) bookGuide.dismiss()
    setCheckedKeys(new Set())
    setActiveTool(null)
    setMemoToast(null)
    dispatch({
      type: 'COMPLETE_MEMOCHO_REGISTRATION',
      payload: { bookId: targetBookId, message: `${added}件を『${targetBookName}』に登録しました${syncHint(targetBook)}` },
    })
  }

  const addPendingFacility = (facility) => {
    const next = [facility, ...pendingFacilities]
    const stored = writePendingFacilities(next)
    setPendingFacilities(next)
    const willShow = applyResultFilters([facility, ...results], listFilters).some(item => memochoKeyOf(item) === memochoKeyOf(facility))
    if (willShow) setCheckedKeys(previous => new Set([...previous, memochoKeyOf(facility)]))
    const visibility = willShow ? '検索結果に追加しました。冊子を選んで登録してください。' : '登録待ちに追加しました。現在の条件では表示されないため、条件をリセットしてください。'
    setMemoToast({ kind: stored ? 'success' : 'error', message: stored ? visibility : `${visibility} このタブを閉じると登録待ちは失われます。` })
  }
  const removePendingFacility = (facility) => {
    const key = memochoKeyOf(facility)
    const remaining = pendingFacilities.filter(item => memochoKeyOf(item) !== key)
    writePendingFacilities(remaining)
    setPendingFacilities(remaining)
    setCheckedKeys(previous => { const next = new Set(previous); next.delete(key); return next })
  }

  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(visible, results)
  const openTool = (tool) => {
    if (sampleTimer.current !== null) {
      clearTimeout(sampleTimer.current)
      sampleTimer.current = null
      setSampleNarrowing(false)
    }
    bookPicker.setOpen(false)
    setActiveTool((active) => active === tool ? null : tool)
  }
  const handleFacilitySelect = useCallback((item, geometry, options) => {
    if (barrierFree) {
      setSelectedBundleKey(null)
      geometry = barrierFreeToMapGeoJSON([item]).features[0]?.geometry
    }
    selectFacility(item, geometry, options)
    const key = `${item.type}/${item.id}`
    if (selectedKey !== key && (geometry || (Number.isFinite(item.lon) && Number.isFinite(item.lat)))) {
      setActiveTool('map')
    }
  }, [barrierFree, selectFacility, selectedKey])
  const listRef = useRef(null)
  const moreCardsRef = useRef(null)
  const { search } = useSearch()
  const handleResearchArea = useResearchArea(search)
  const expandEmptySearch = () => {
    const criteria = state.resultSearchCriteria
    const around = criteria?.bbox?.around
    if (!around || typeof criteria.rebuildQuery !== 'function') return
    const area = {
      ...criteria.bbox,
      ...squareBboxAround({ lat: around.lat, lon: around.lon }, 20),
      around: { ...around, radiusM: 10000 },
    }
    search({ ...criteria, bbox: area, query: criteria.rebuildQuery(area) })
  }

  const { groups, bundleInfoByKey, wayByKey } = useBarrierGroups(barrierFree ? visible : null, searchCenter)
  const orderedCards = useMemo(() => barrierFree ? groups.flatMap(group => group.items) : visible, [barrierFree, groups, visible])
  const renderedGroups = useMemo(() => {
    let remaining = cardLimit
    return groups.map(group => {
      const items = group.items.slice(0, remaining)
      remaining -= items.length
      return { ...group, items }
    })
  }, [groups, cardLimit])
  const loadMoreCards = useCallback(() => setCardLimit(limit => Math.min(limit + CARD_BATCH_SIZE, MAX_CARDS)), [])
  useEffect(() => {
    const root = listRef.current
    const target = moreCardsRef.current
    if (!root || !target) return
    if (typeof IntersectionObserver !== 'function') {
      const onScroll = () => {
        if (root.scrollHeight - root.scrollTop - root.clientHeight <= 400) loadMoreCards()
      }
      root.addEventListener('scroll', onScroll, { passive: true })
      return () => root.removeEventListener('scroll', onScroll)
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadMoreCards()
    }, { root, rootMargin: '400px 0px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [cardLimit, orderedCards.length, loadMoreCards])
  const [selectedBundleKey, setSelectedBundleKey] = useState(null)
  const bundle = bundleInfoByKey.get(selectedKey)?.bundle
  const activeBundle = selectedBundleKey && bundleInfoByKey.get(selectedBundleKey)?.bundle
  const prefix = barrierFree ? 'barrier-free-card' : 'facility-card'
  const cardId = activeBundle || bundle
    ? `barrier-free-bundle-card-${(activeBundle || bundle).wayIds.join(',')}`
    : selectedKey && `${prefix}-${selectedKey}`
  useCardListSnap(listRef, orderedCards.slice(0, cardLimit), selection, cardId, { snapAfterScroll: true })
  const handleMarkerSelect = useCallback((item) => {
    if (selectPin(item)) {
      setSelectedBundleKey(null)
      const index = orderedCards.findIndex(row => memochoKeyOf(row) === memochoKeyOf(item))
      if (index >= 0) setCardLimit(limit => Math.max(limit, Math.ceil((index + 1) / CARD_BATCH_SIZE) * CARD_BATCH_SIZE))
    }
  }, [selectPin, orderedCards])

  const resetFilters = () => {
    // 検索フォームのカテゴリ・目的選択も一緒に解除する（状態の整合性）
    if (!barrierFree) dispatch({ type: searchFormType, payload: { category: '', purpose: '' } })
    setFilters({ nameFilter: '', typeFilter: 'all', catFilter: null, purposeFilter: '', sortDir: 'none', cuisine: '', genres: null, wifi: 'all', wiki: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', wheelchairState: 'all', bfOnly: false, tactile: 'all' })
  }

  function renderCard(r) {
    const key = memochoKeyOf(r)
    // 一括操作は保存単位と同じく、区間ごとに選択できるようにする。
    const info = bundleInfoByKey.get(key)
    if (info) {
      if (!info.primary) return null
      const ids = info.bundle.wayIds
      return (
        <BarrierFreeBundleCard
          key={key}
          bundle={info.bundle}
          ways={ids.map(id => wayByKey.get(id)).filter(Boolean)}
          checkedKeys={checkedKeys}
          onCheck={checkItems}
          cardId={`barrier-free-bundle-card-${ids.join(',')}`}
          selected={activeBundle === info.bundle}
          onSelect={() => {
            setActiveTool('map')
            setSelectedBundleKey(current => current === key ? null : key)
          }}
        />
      )
    }
    return (
      <ResultFacilityCard
        key={`${r.type}/${r.id}`}
        result={r}
        distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
        barrierFree={barrierFree}
        cardId={`${prefix}-${r.type}/${r.id}`}
        selected={selectedKey === `${r.type}/${r.id}`}
        checked={checkedKeys.has(key)}
        onCheck={checkItems}
        onSelect={handleFacilitySelect}
        onRemovePending={pendingFacilities.includes(r) ? removePendingFacility : null}
      />
    )
  }

  const mapToggle = (
    <WorkspaceToolButton icon="map" label="マップ" expanded={activeTool === 'map'} onClick={() => openTool('map')} />
  )

  return (
    <div className="relative h-full flex flex-col scrapbook-bg [container-type:size]">
      {(status === 'success' || hasResults) && (
        <WorkspaceHeading title={resultTitle}>
          {hasResults && !barrierFree ? (
            <button type="button" aria-expanded={summaryExpanded}
              className="inline-flex min-h-5 items-center gap-1 rounded hover:bg-primary-100 focus-visible:outline-primary-500"
              onClick={() => setSummaryExpanded((expanded) => !expanded)}>
              <span>{resultCount}</span>
              <span aria-hidden="true">{summaryExpanded ? '▾' : '▸'}</span>
            </button>
          ) : resultCount}
        </WorkspaceHeading>
      )}
      {status === 'success' && state.fetchMeta?.searchRadiusM && (
        <p className="mx-3 mt-1 text-xs text-slate-600">検索範囲：半径{state.fetchMeta.searchRadiusM / 1000}km</p>
      )}
      {status === 'success' && state.fetchMeta?.boundaryUnavailable && (
        <p role="status" className="mx-3 mt-2 shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          自治体の境界を取得できなかったため、周辺の自治体の施設が含まれる場合があります。
        </p>
      )}
      {status === 'success' && resultCompound && (
        <div className="mx-3 mt-2 flex shrink-0 flex-wrap items-center gap-2 text-sm">
          {!resultCompound.radius && <strong className="break-all">{resultCompound.place} {resultCompound.term}</strong>}
          {resultCompound.radius && (
            <>
              <span>半径{resultCompound.radius}m</span>
              {[1000, 3000].filter(m => m > resultCompound.radius).map(radius => (
                <button key={radius} type="button"
                  className="min-h-11 rounded-lg border border-primary-300 bg-white px-2 text-primary-700"
                  onClick={() => search(compoundCriteria({ ...resultCompound, radius }))}>
                  {radius / 1000}kmに広げる
                </button>
              ))}
            </>
          )}
        </div>
      )}
      {status === 'success' && resultSample && resultSample !== dismissedSample && (
        <aside aria-label="検索サンプルの案内" className="mx-3 mt-3 shrink-0 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-slate-700">
          <div className="flex items-start justify-between gap-2">
            <div role="status">
              <p className="font-semibold text-primary-800">{resultSample.label}の検索結果</p>
              <p>検索した場所 <strong>{resultSample.place}</strong></p>
              {sampleNarrowing && <p className="animate-pulse motion-reduce:animate-none">種別を「{resultSample.resultCategory}」に絞り込みます</p>}
            </div>
            <button
              type="button"
              onClick={() => setDismissedSample(resultSample)}
              aria-label="検索サンプルの案内を閉じる"
              className="-my-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-lg text-lg text-primary-800 hover:bg-primary-100"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {hasResults && (
            <p className="mt-1">
              <span aria-hidden="true">↓ </span>検索結果マップで施設の位置を確認し、保存先の冊子を選び、登録する施設を選ぶと、まとめてスクラップブックに保存できます。
            </p>
          )}
        </aside>
      )}
      <div className={`relative flex min-h-0 flex-1 flex-col ${showBookToolbar
        ? 'mx-3 mt-2 rounded-lg border border-[var(--book-line,#eadfc6)] bg-[var(--book-bg,#f7f3e9)]'
        : ''}`}>
        {showBookToolbar && (
          <div ref={registrationPickerRef} className={`relative flex shrink-0 items-center gap-2 rounded-t-lg border-b border-[var(--book-line,#eadfc6)] bg-[var(--book-paper,#fffdf7)] px-3 py-2 ${bookPicker.open ? "z-30" : ""}`}>
            <span className="shrink-0 text-sm font-medium @max-[400px]:hidden">登録冊子</span>
            <BookToolbar picker={bookPicker} books={books} value={targetBookId} book={targetBook}
              placeholder="冊子を選択" label="登録冊子" theme={bookTheme(targetBook?.theme)}
              onCreate={() => setCreatingBook(true)}
              onSelect={(id) => {
                setRegistrationBookId(id)
              }}
              onEdit={(id) => {
                setRegistrationBookId(id)
                setBookEditOpen(true)
              }}>
              {showResultsPanel && mapToggle}
              {hasResults && <WorkspaceToolButton ref={filterButtonRef} icon="filter" label="条件" accessibleLabel="条件（絞り込み）"
                expanded={activeTool === 'filter'} controls={listToolsId} applied={hasExtraFilters}
                onClick={() => openTool('filter')} />}
            </BookToolbar>
          </div>
        )}
        {showResultsPanel && activeTool === 'map' && (
          <div className="shrink-0 border-b border-[var(--book-line,#eadfc6)] bg-[var(--book-paper,#fffdf7)]">
            <>
              <CollapsibleResultsMap
                kind={barrierFree ? 'barrier_free' : 'poi'}
                highlightKeys={activeBundle?.wayIds}
                panelClassName=""
                collapsible={false}
                onRequestClose={() => setActiveTool(null)}
                onViewportChange={handleResultsViewportChange}
                results={visible}
                fitPoiDensity={!barrierFree}
                showWindowControls
                overlayWindowControls
                mapOverlay={barrierFree ? <BarrierFreeLegend twoColumns overlay /> : null}
                onMarkerClick={handleMarkerSelect}
                selection={selection}
                // (検索の中心マーカー) 距離表示の基準点を地図にマーカーで示す
                center={searchCenter}
                searchArea={state.resultSearchArea}
                // (このエリアで再検索) 自治体モードの結果（表示範囲での再検索が
                // 意味を持たない）とサンプル検索の結果（サンプルの条件はフォーム
                // state に無い）にはボタンを出さない
                onResearchArea={searchSource === 'municipality' || resultSample != null || resultCompound ? null : handleResearchArea}
              />
            </>
          </div>
        )}
        {hasResults && (isMobile ? (
          activeTool === 'filter' && (
            <FilterSheet id={listToolsId} triggerRef={filterButtonRef} count={filtered.length}
              updating={deferredFilters !== listFilters} onClose={() => setActiveTool(null)}>
              {barrierFree ? (
                <BarrierFreeFilters resultFilters={resultFilters} setFilters={setFilters} resetFilters={resetFilters} />
              ) : (
                <WorkspaceFilters compact inlinePanels items={results} filters={resultFilters} onChange={setFilters}
                  filtersActive={filtersActive} onClearAll={resetFilters} defaultSortLabel="距離の近い順" />
              )}
            </FilterSheet>
          )
        ) : (
          <div id={listToolsId} className="shrink-0 border-b border-[var(--book-line,#eadfc6)] bg-[var(--book-paper,#fffdf7)]"
            hidden={activeTool !== 'filter'}>
            {activeTool === 'filter' && (barrierFree ? (
              <BarrierFreeFilters resultFilters={resultFilters} setFilters={setFilters} resetFilters={resetFilters} />
            ) : (
              <WorkspaceFilters compact items={results} filters={resultFilters} onChange={setFilters}
                filtersActive={filtersActive} onClearAll={resetFilters} defaultSortLabel="距離の近い順" />
            ))}
          </div>
        ))}
        {hasResults && (
          <div className="shrink-0 border-b border-[var(--book-line,#eadfc6)] bg-[var(--book-paper,#fffdf7)] p-3">
            <SelectionControls count={selectedItems.length} canSelectAll={visible.length > 0}
              onSelectAll={() => setCheckedKeys(new Set(visible.map(memochoKeyOf)))}
              onClear={() => setCheckedKeys(new Set())}
              selectAllLabel={filtered.length > visible.length ? `表示中の${visible.length.toLocaleString()}件を選択` : '全て選択'} />
          </div>
        )}
        {hasResults && visible.length > 0 && bookGuide.show && !activeTool &&
          !bookPickerOpen && !bookEditOpen && !creatingBook && !addLocalOpen && (
          <aside aria-label="冊子登録ガイド"
            className="mx-2 mt-1 flex shrink-0 items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 pl-2 text-xs text-amber-950">
            <span aria-hidden="true" className="rounded-full bg-amber-100 px-2 py-1 font-bold">
              {targetBook ? '2/2' : '1/2'}
            </span>
            {targetBook ? (
              <p className="flex-1">カード右上のチェックを入れ、画面下で登録できます。</p>
            ) : (
              <button type="button" onClick={() => setBookPickerOpen(true)}
                className="min-h-11 flex-1 text-left font-semibold underline underline-offset-4">
                施設を保存する冊子を選びましょう
              </button>
            )}
            <button type="button" aria-label="冊子登録ガイドを閉じる" onClick={bookGuide.dismiss}
              className="grid size-11 shrink-0 place-items-center rounded-lg text-lg hover:bg-amber-100">×</button>
          </aside>
        )}
        {/* (results-book-edit) 登録冊子の編集: スクラップブック画面の「冊子の管理」と
            同じ BookEditForm を使う（編集は選択中の冊子に対する操作） */}
        {showBookToolbar && bookEditOpen && (
          <div className="scrap-paper mx-2 mt-2 shrink-0 p-2">
            <BookEditForm
              book={targetBook}
              emptyHint="上の一覧から編集する冊子を選んでください。"
              onRename={renameBook}
              onSetDescription={setBookDescription}
              onSetTheme={setBookTheme}
              onDelete={handleEditBookDelete}
              bookCount={targetBookCount}
              onDeleted={() => setBookEditOpen(false)}
              onClose={() => setBookEditOpen(false)}
              closeLabel="設定を閉じる"
            />
          </div>
        )}
        {creatingBook && (
          <NewBookDialog atLimit={books.length >= MAX_BOOKS} limit={MAX_BOOKS}
            onCreate={createRegistrationBook} onClose={closeNewBook} error={createBookError} />
        )}
        <div ref={listRef} className={`facility-list search-results-facility-list flex-1 overflow-y-auto overscroll-y-contain min-h-0 pt-3 pb-20 space-y-3 ${hasResults ? 'px-2' : 'px-3'}`}>
          {status === 'idle' && (
            <p className="text-sm text-slate-500 text-center pt-8">
              検索を実行すると、結果がこの一覧に表示されます。
            </p>
          )}

          {status === 'success' && (results || []).length === 0 && (
            <div className="text-center pt-8">
              <p className="text-sm text-slate-500">
                {state.fetchMeta?.searchRadiusM === 5000 ? '半径5km以内には見つかりませんでした。' : barrierFree ? 'この地域ではバリアフリー関連の登録がありません。' : '見つかりませんでした。'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                OpenStreetMapに未登録である可能性、または表記の違いで一致しない可能性があります。
              </p>
              {state.fetchMeta?.searchRadiusM === 5000 && state.resultSearchCriteria && (
                <button type="button" onClick={expandEmptySearch}
                  className="mt-3 min-h-11 rounded-lg border border-primary-600 bg-white px-4 text-sm font-medium text-primary-700">
                  10kmまで広げる
                </button>
              )}
            </div>
          )}

          {hasResults && <LocalOsmDetectedPanel results={results} />}

          {hasResults && summaryExpanded && (
            <div className="scrap-paper p-3">
              <WorkspacePowerWifiSummary results={filtered} className="pb-2" />
              <AttributeCompleteness results={filtered} />
            </div>
          )}

          {deferredFilters !== listFilters && <p role="status" className="text-xs text-slate-600">絞り込みを更新しています…</p>}
          {hasResults && filterSummary && (
            <p className="text-xs text-slate-600">{filterSummary}</p>
          )}

          {hasResults && filtered.length === 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-center space-y-2">
              <p className="text-sm text-slate-700">現在の絞り込み条件に一致する{barrierFree ? '要素' : '施設'}はありません。</p>
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[44px] px-4 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium rounded-lg"
              >
                条件をリセット
              </button>
            </div>
          )}

          {barrierFree ? renderedGroups.map(({ title, items }) => items.length > 0 && (
            <section key={title} className="space-y-2">
              <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
              <div className="card-grid">{items.map(renderCard)}</div>
            </section>
          )) : (
            <div className="card-grid">{visible.slice(0, cardLimit).map(renderCard)}</div>
          )}

          {cardLimit < orderedCards.length && (
            <div ref={moreCardsRef} aria-hidden="true" className="h-px" />
          )}

          {filtered.length > MAX_CARDS && (
            <p className="text-xs text-slate-500 text-center">
              最初の{MAX_CARDS.toLocaleString()}件を表示しています（全{filtered.length.toLocaleString()}件）。
              絞り込みで対象を減らすと、ほかの施設を表示できます。
            </p>
          )}
        </div>
        <AddFacilityFab onClick={() => setAddLocalOpen(true)} />
      </div>
      {hasResults && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--book-line,#eadfc6)] bg-[var(--book-paper,#fffdf7)] px-3 py-2">
          <div className="min-w-0 text-sm text-slate-700">
            <p className="truncate">{targetBook?.name ?? '登録冊子を選んでください'}</p>
            {targetBook && registeredCount > 0 && (
              <p role="status" className="text-xs text-slate-600">
                {registrationCount === 0
                  ? `選択した${registeredCount}件はこの冊子に登録済みです。別の冊子にも登録できます。`
                  : `${registeredCount}件はこの冊子に登録済みです。未登録の${registrationCount}件を追加します。`}
              </p>
            )}
          </div>
          <button type="button" onClick={handleBulkAdd}
            disabled={!targetBook || registrationCount === 0}
            className="min-h-11 shrink-0 rounded-md bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-700 focus-visible:outline-primary-500 disabled:opacity-40">
            {targetBook && selectedItems.length > 0 && registrationCount === 0 ? '登録済み' : `${registrationCount.toLocaleString()}件を登録`}
          </button>
        </div>
      )}
      {/* (#73 U2) 保存フィードバックのトースト（画面下部・約3秒で消滅） */}
      {memoToast && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pointer-events-none pb-3">
          <OperationNotice kind={memoToast.kind}
            className={`mx-auto max-w-xl shadow-md ${memoToast.transient ? '' : 'pointer-events-auto'}`}
            onDismiss={memoToast.transient ? undefined : () => setMemoToast(null)}>
            {memoToast.message}
          </OperationNotice>
        </div>
      )}
      {/* (#77 第1段階-2) ローカル施設追加パネル（入口ボタンで開く） */}
      {addLocalOpen && (
        <LocalFacilityAddPanel
          initialCenter={initialCenter}
          initialZoom={resultsMapZoom}
          onClose={() => setAddLocalOpen(false)}
          onAddToResults={addPendingFacility}
        />
      )}
    </div>
  )
}


function useBarrierGroups(visible, searchCenter) {
  return useMemo(() => {
    const groups = { facility: [], equipment: [], reference: [] }
    const bundleInfoByKey = new Map()
    const wayByKey = new Map()
    if (visible) {
      for (const item of visible) {
        groups[barrierFreeGroup(item)].push(item)
        wayByKey.set(memochoKeyOf(item), item)
      }
      for (const bundle of bundleSidewalkWays(visible, searchCenter)) {
        if (bundle.segmentCount < 2) continue
        for (const id of bundle.wayIds) bundleInfoByKey.set(id, { bundle, primary: false })
      }
      const claimed = new Set()
      for (const item of groups.reference) {
        const info = bundleInfoByKey.get(memochoKeyOf(item))
        if (info && !claimed.has(info.bundle)) {
          info.primary = true
          claimed.add(info.bundle)
        }
      }
    }
    return {
      groups: [
        { title: '施設', items: groups.facility },
        { title: '設備', items: groups.equipment },
        { title: '移動時の参考・注意箇所', items: groups.reference },
      ],
      bundleInfoByKey, wayByKey,
    }
  }, [visible, searchCenter])
}

function FilterSheet({ id, triggerRef, count, updating, onClose, children }) {
  const sheetRef = useRef(null)
  const closeRef = useRef(null)
  useEffect(() => {
    closeRef.current?.focus()
    return () => triggerRef.current?.focus()
  }, [triggerRef])

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      // 開いている選択肢は先に閉じる。
      if (sheetRef.current?.querySelector('button[aria-expanded="true"]')) return
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const controls = [...sheetRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
      .filter(element => !element.closest('[hidden]'))
    if (!controls.length) return
    if (event.shiftKey && document.activeElement === controls[0]) {
      event.preventDefault()
      controls[controls.length - 1].focus()
    } else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) {
      event.preventDefault()
      controls[0].focus()
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end bg-slate-900/50" onClick={onClose}>
      <section ref={sheetRef} id={id} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
        onClick={event => event.stopPropagation()} onKeyDown={handleKeyDown}
        className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-[#fffdf7] shadow-xl [container-type:inline-size]">
        <header className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-1">
          <h2 id={`${id}-title`} className="text-base font-bold text-slate-800">条件で絞り込む</h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="条件を閉じる"
            className="grid size-11 place-items-center rounded-lg text-xl text-slate-600 hover:bg-slate-100">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">{children}</div>
        <footer className="shrink-0 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} className="min-h-11 w-full rounded-lg bg-primary-600 px-4 font-bold text-white">
            {updating ? '更新中…' : `${count.toLocaleString()}件を表示`}
          </button>
        </footer>
      </section>
    </div>, document.body
  )
}

// 一覧の条件だけが変わったとき、残っているカードの描画を再利用する。
const ResultFacilityCard = React.memo(function ResultFacilityCard({ result, distanceKm, barrierFree, cardId, selected, checked, onCheck, onSelect, onRemovePending }) {
  const key = memochoKeyOf(result)
  return (
    <MobileFacilityCard
      result={result}
      distanceKm={distanceKm}
      extraBadges={barrierFree ? barrierFreeBadges(result) : null}
      showWheelchairNo={!barrierFree}
      cardId={cardId}
      selected={selected}
      showMapThumb
      onSelect={onSelect}
      cornerActionAtTop
      hideMemoToggle
      footer={onRemovePending && <button type="button" onClick={() => onRemovePending(result)}
        className="min-h-11 text-xs text-slate-600 underline">登録待ちから除く</button>}
      cornerAction={
        <FacilityCardCheckbox
          label={`${facilityName(result, '（名称無し）')}を登録対象に選ぶ`}
          checked={checked}
          onChange={(event) => onCheck([key], event.target.checked)}
        />
      }
    />
  )
})

function BarrierFreeFilters({ resultFilters, setFilters, resetFilters }) {
  return (
    <div className="max-h-[40dvh] overflow-y-auto overscroll-contain p-2 space-y-1">
      {/* キーワード行: 見出し文言は除去し、入力クリア専用の✕はボックス内の右端に出る
          （POI一覧と同様）。フィルタ全クリアは下の「条件をリセット」ボタンが担う */}
      <FilterInput
        label={KEYWORD_LABEL}
        value={resultFilters.nameFilter}
        onChange={(e) => setFilters({ nameFilter: e.target.value })}
        filter="keyword"
        heading={null}
      />
      <div className="flex gap-2">
        <FilterSelect
          label="要素種別で絞り込む"
          value={resultFilters.typeFilter}
          onChange={(e) => setFilters({ typeFilter: e.target.value })}
          className="flex-1 min-w-0"
          filter="type"
        >
          <option value="all">タイプ: すべて</option>
          <option value="way">線</option>
          <option value="node">点</option>
        </FilterSelect>
        <button
          type="button"
          onClick={resetFilters}
          className="shrink-0 min-h-[44px] px-3 text-sm text-slate-500 bg-[#fffdf7] border border-slate-200 rounded-lg"
        >
          条件をリセット
        </button>
      </div>
      <p className="text-xs text-slate-500">
        OpenStreetMapに登録済みのデータのみ。点字ブロックは登録情報（tactile_paving）を表示します。
      </p>
      {/* 縁石の高さ（バリアフリー一覧専用）: bf を持つ結果のうち
          kerbHeightClass が一致するものだけ残す */}
      <FilterSelect
        label="縁石の高さ"
        value={resultFilters.kerbHeight || 'any'}
        onChange={(e) => setFilters({ kerbHeight: e.target.value })}
        filter="kerb"
      >
        <option value="any">縁石の高さ: すべて</option>
        <option value="flat">縁石の高さ: 段差なし</option>
        <option value="low">縁石の高さ: 低め（3cm以下）</option>
        <option value="high">縁石の高さ: 高め（3cm超）</option>
        <option value="unknown">縁石の高さ: 未記録</option>
      </FilterSelect>
      {/* (#70) 車椅子の状況（バリアフリー一覧専用）: 「対応施設」グループのみを絞り、
          設備・移動時の参考・注意箇所は常に残す */}
      <FilterSelect
        label="車椅子の状況"
        value={resultFilters.wheelchairState || 'all'}
        onChange={(e) => setFilters({ wheelchairState: e.target.value })}
        filter="wheelchair-state"
      >
        <option value="all">車椅子の状況: すべて</option>
        <option value="yes">対応</option>
        <option value="limited">条件付き</option>
        <option value="no">非対応</option>
        <option value="unknown">不明</option>
      </FilterSelect>
      {/* 点字ブロックの絞り込み（縁石の高さと同じ見た目のセレクト）:
          tactilePavingState（barrierFreeResults.js）で 'yes'（yes/separate）/
          'no' / 'unknown'（タグ未記録）に分類して絞り込む */}
      <FilterSelect
        label="点字ブロック"
        value={resultFilters.tactile || 'all'}
        onChange={(e) => setFilters({ tactile: e.target.value })}
        filter="tactile"
      >
        <option value="all">点字ブロック: すべて</option>
        <option value="yes">点字ブロック: あり</option>
        <option value="no">点字ブロック: なし</option>
        <option value="unknown">点字ブロック: 未記録</option>
      </FilterSelect>
      {/* バリアフリー要素があるものだけ（オン/オフ）:
          hasBarrierFreeFeature（barrierFreeResults.js）が true のものだけ残す。
          単なる歩道・階段・未記録の要素は除外される */}
      <div className="flex items-center">
        <FilterCheckbox
          label="バリアフリー要素があるものだけ"
          checked={resultFilters.bfOnly === true}
          onChange={(checked) => setFilters({ bfOnly: checked })}
        />
      </div>
    </div>
  )
}

/**
 * (#78) バリアフリー要素のカード（MobileFacilityCard の extraBadges）に渡すバッジ群。
 *
 * 現行 BarrierFreeCard が組み立てていたものから「種別バッジ（バリアフリー要素等のチップ）」
 * だけを除いたものを、そのままの見た目（flex flex-wrap gap-1.5 のチップ行）で返す。
 * 残すもの: 点字ブロックバッジ、延長、案内信号、縁石バッジ、追加チップ（幅、路面）。
 * バッジがなければ null を返す。
 *
 * (2026-12-19) 車椅子の表示は右下の設備チップ（FacilityCornerIcons・
 * cardCornerIcons.js）だけに統一した。旧実装の車椅子4状態バッジ
 * （「対応（登録情報）」等）と「車椅子 可」チップは、右下チップとの
 * 3重表示になるため削除した（通常カードと同じ表示経路に共通化）。
 */
function barrierFreeBadges(result) {
  const named = hasFacilityName(result)
  const tags = result.tags || {}
  const tactile = tactileStatus(result)
  const signals = signalLabels(result)
  const kind = result.bf?.kind
  // (#70) 点字ブロックバッジ・延長表示は歩道・歩行者用通路（highway=footway / highway=path）の way のみ。
  // 他の way（階段・トイレ等）には出さない（barrierFreeSummary の歩道集計と同一の判定）。
  const isFootway = kind === 'way' && isFootwayWay(result)
  const length = isFootway ? lengthLabel(result) : null

  // 横断歩道のチップは、カードタイトル（MobileFacilityCard の facilityName）が
  // 「横断歩道」になるため重複を避ける（旧実装は barrierFreeTypeLabel の値と
  // 比較していたが、種別ラベルが iD プリセット由来になってタイトルと一致し
  // なくなったため、タイトルと同じ解決方法で判定する）
  const title = facilityName(result)

  // 点字ブロックバッジ: 歩道・歩行者用通路の way では 有/無/未記録 のどれか必ず1つ出す。
  // ノードでは tactile が記録されている場合のみ 有/無 を出す。
  // 他の way（階段・トイレ等）には出さない (#70)。
  let tactileBadge = null
  let tactileClass = ''
  if (isFootway) {
    if (tactile === '有') {
      tactileBadge = '点字ブロック 有'
      tactileClass = 'bg-emerald-50 text-emerald-700'
    } else if (tactile === '無') {
      tactileBadge = '点字ブロック 無'
      tactileClass = 'bg-red-50 text-red-600'
    } else {
      tactileBadge = '点字ブロック 未記録'
      tactileClass = 'bg-slate-100 text-slate-600'
    }
  } else if (kind !== 'way' && tactile != null) {
    tactileBadge = `点字ブロック ${tactile}`
    tactileClass = tactile === '有' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
  }

  const kerbValue = result.bf?.kerb ?? tags.kerb ?? null
  const isKerb = tags.barrier === 'kerb' || kerbValue != null
  const kerbDetail = isKerb ? kerbDetailLabel(kerbValue, tags['kerb:height']) : null
  const kerbBadge = isKerb ? (kerbDetail ? `縁石 ${kerbDetail}` : '縁石') : null

  // 追加チップ: バリアフリー関連タグがある場合だけ出す
  // （車椅子は右下の設備チップが担うため、ここには出さない・2026-12-19）
  const extraChips = []
  if (title !== '横断歩道' && (tags.footway === 'crossing' || tags.highway === 'crossing')) extraChips.push('横断歩道')
  if (tags.width) {
    const w = tags.width
    extraChips.push(Number.isFinite(Number(w)) ? `幅 ${w} m` : `幅 ${w}`)
  }
  if (tags.surface) extraChips.push(`路面 ${tags.surface}`)

  const hasBadges = tactileBadge != null || length != null ||
    signals.length > 0 || kerbBadge != null || extraChips.length > 0
  if (!hasBadges) return null

  return (
    <div className="flex flex-wrap gap-1.5">
      {tactileBadge && (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${tactileClass}`}>{tactileBadge}</span>
      )}
      {length && (
        <span className="inline-flex items-center rounded-full bg-[#f3e8cf] text-slate-600 px-2 py-0.5 text-xs">{length}</span>
      )}
      {signals.map((s) => (
        <span key={s} className="inline-flex items-center rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-xs">{s}案内</span>
      ))}
      {kerbBadge && (
        <span className="inline-flex items-center rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 text-xs">{kerbBadge}</span>
      )}
      {extraChips.map((c) => (
        <span key={c} className="inline-flex items-center rounded-full bg-[#f3e8cf] text-slate-600 px-2 py-0.5 text-xs">{c}</span>
      ))}
    </div>
  )
}
