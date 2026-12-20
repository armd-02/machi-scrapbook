import { BookPickerButton, BookPickerList, useBookPicker } from './BookPicker'
import { NewBookDialog } from './BookThemePicker'
import { bookTheme } from '../../utils/bookThemes'
import OperationNotice, { useOperationNotice } from '../OperationNotice'
import { compoundCriteria } from '../../utils/compoundSearch'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../context/AppContext'
import { applyResultFilters, hasActiveFilters, genreLabelOf, cuisineLabelOf } from '../../utils/resultFilters'
import MobileFacilityCard, { FacilityCardCheckbox } from './MobileFacilityCard'
import MemoIcon from './MemoIcon'
import CollapsibleResultsMap from './CollapsibleResultsMap'
import WorkspaceToolPanel from './WorkspaceToolPanel'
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
import { facilityName, hasFacilityName } from '../../utils/facilityLabels'
import { kerbDetailLabel } from '../../utils/barrierFree'
import { barrierFreeToMapGeoJSON } from '../../utils/barrierFreeGeoJSON'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import BookEditForm from './BookEditForm'
import LocalFacilityAddPanel from './LocalFacilityAddPanel'
import LocalOsmDetectedPanel from './LocalOsmDetectedPanel'
import { isValidBbox } from '../../utils/searchBbox'
import { searchCenterOf } from '../../utils/geo'
import { haversineKm } from '../../utils/nearbyCandidates'
import { useRegistrationBook } from '../../hooks/useRegistrationBook'
import { isLastSaveOk, useMemocho } from '../../hooks/useMemocho'
import { memochoKeyOf } from '../../utils/memocho'
import { useSearch } from '../../hooks/useSearch'
import { buildSearchCriteria } from '../../utils/searchCriteria'
import { DEFAULT_BOOK_NAME, DEFAULT_BOOK_ID, MAX_BOOKS, normalizeBookId } from '../../utils/scrapbooks'
import { queueDeletedBookKey } from '../../utils/deletedBookKeys'
// (registration-sync-flow-review) 手動同期（公開地図へ反映）: スクラップブック画面と同じフロー
import { useCmmSync } from '../../hooks/useCmmSync'
import { useUnsyncedFlag } from '../../hooks/useUnsyncedFlag'
import { getCmmOsmSession, startCmmOsmLogin } from '../../utils/cmmOsmSession'
import { isSyncableMemo } from '../../utils/cmmSync'
import SyncConfirmDialog from './SyncConfirmDialog'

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

function scrollResultCard(list, cardId) {
  const card = list?.ownerDocument.getElementById(cardId)
  if (!card || !list.contains(card)) return
  const cardBounds = card.getBoundingClientRect()
  const listBounds = list.getBoundingClientRect()
  const top = list.scrollTop + cardBounds.top - listBounds.top - (list.clientHeight - cardBounds.height) / 2
  list.scrollTo?.({ top, behavior: 'smooth' })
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
  return state.resultKind === 'barrier_free' ? <BarrierFreeMobileList /> : <PoiMobileList />
}

/**
 * (折りたたみフィルタバー) 絞り込みの見出しトグル。スクラップブック・公開マップの
 * フィルタバーと同じ構成。折りたたみ中でも
 * 条件が有効なことが分かるよう、有効条件の要約（filterSummary）を小さく添える。
 */
function FilterToggleButton({ open, active, summary, onToggle }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-h-11 w-full items-center gap-2 rounded-b-md border-t border-[#eadfc6] px-3 text-left text-sm font-semibold text-slate-700 hover:bg-primary-100 aria-expanded:bg-[#faf2df] focus-visible:outline-primary-500"
    >
      <MemoIcon name="filter" />
      <span className="shrink-0">絞り込み</span>
      {active && (
        <span className="min-w-0 truncate rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900" title={summary}>
          {summary || '絞り込み中'}
        </span>
      )}
      <span className="ml-auto shrink-0" aria-hidden="true">{open ? '▾' : '▸'}</span>
    </button>
  )
}

function PoiMobileList() {
  const { state, dispatch } = useApp()
  const { results, status, resultFilters, searchSource, resultSample, resultCompound, resultContext } = state
  const { books, create: createBook, rename: renameBook, remove: removeBook, setDescription: setBookDescription, setTheme: setBookTheme } = useScrapbooks()
  // (#76 V3) 登録先冊子はモジュールストア＋localStorage に持ち、一覧タブと詳細シートで共有する
  const { selectedRegistrationBookId, setRegistrationBookId } = useRegistrationBook()
  const [dismissedSample, setDismissedSample] = useState(null)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [activeTool, setActiveTool] = useState(null)
  const targetBookId = books.some((book) => book.id === selectedRegistrationBookId)
    ? selectedRegistrationBookId
    : ''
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
  const searchCenter = searchCenterOf(state.bbox)

  // (#73 U2) 保存フィードバックのトースト（約3秒で自動消滅）。
  // 取得バナーのトースト（StatusBanner）と同じ fixed＋自動消滅のパターンを倣う。
  const [memoToast, setMemoToast] = useOperationNotice()
  // (registration-sync-flow-review) 保存のおともに同期の案内を添える: 公開冊子なら
  // 「公開地図へ反映」で反映できることを、非公開冊子なら公開マップには反映されないことを
  // 示す（非公開冊子への登録は同期不要であることが誤解なく伝わる）。
  const syncHint = (book) => (book?.public === true
    ? '。「公開地図へ反映」で公開マップに反映できます'
    : '。非公開の冊子なので公開マップには反映されません')
  const handleMemoAdded = (bookName) =>
    setMemoToast({ kind: 'success', transient: true, message: bookName ? `『${bookName}』に保存しました${syncHint(targetBook)}` : '保存しました' })
  const handleMemoFailed = () =>
    setMemoToast({ kind: 'error', message: '保存できませんでした。容量不足の可能性があります' })

  // 縁石の高さ絞り込み（kerbHeight）はバリアフリー一覧専用なので、
  // 施設一覧では 'any' に固定して適用しない（旧BF検索の残値で全件が消えるのを防ぐ）
  const poiFilters = useMemo(() => ({ ...resultFilters, kerbHeight: 'any', wheelchairState: 'all', bfOnly: false, tactile: 'all' }), [resultFilters])

  // (#44) カテゴリ選択は表示フィルタ（resultFilters.catFilter）として扱う。
  // 選択肢はカードに現れる施設タイプラベル（日本語）で、検索フォームのカテゴリとは独立。
  const searchFormType = searchSource === 'municipality' ? 'SET_MUNICIPALITY_SEARCH' : 'SET_SIMPLE_SEARCH'

  const setFilters = (patch) => dispatch({ type: 'SET_RESULT_FILTERS', payload: patch })

  // (#44) PCのResultsPanelと共通のフィルタロジック（resultFilters.js）を使う
  const filtered = useMemo(
    () => applyResultFilters(results, poiFilters),
    [results, poiFilters]
  )
  const filtersActive = hasActiveFilters(poiFilters)

  // 有効な絞り込みを一覧の件数欄で確認できるようにする。
  const poiFilterSummary = [
    (poiFilters.nameFilter || '').trim() && `キーワード「${poiFilters.nameFilter.trim()}」`,
    poiFilters.wifi !== 'all' && 'Wi-Fi',
    poiFilters.wiki !== 'all' && 'Wiki',
    poiFilters.power !== 'all' && '電源',
    poiFilters.wheelchair !== 'all' && '車椅子',
    Array.isArray(poiFilters.genres) && (poiFilters.genres.length
      ? `ジャンル: ${genreLabelOf(poiFilters.genres[0])}` + (poiFilters.genres.length > 1 ? ` ほか${poiFilters.genres.length - 1}件` : '')
      : 'ジャンル: 選択なし'),
    poiFilters.cuisine && `料理: ${cuisineLabelOf(poiFilters.cuisine)}`,
    poiFilters.sortDir !== 'none' && '並び順変更',
  ].filter(Boolean).join('・')

  const narrowing = filtersActive && filtered.length < (results || []).length
  const { place, subject } = resultContext ?? {}
  const resultTitle = `${place ? place + 'の' : ''}${subject ? `「${subject}」` : ''}検索結果`
  const totalLabel = `全${(results || []).length.toLocaleString()}件`
  const resultCount = narrowing ? `${totalLabel}中、${filtered.length.toLocaleString()}件を表示` : totalLabel
  const hasResults = status === 'success' && (results || []).length > 0
  // (research-area-reload) 結果パネル（マップ/絞り込み/選択）が再検索中の loading で
  // アンマウントされ、検索成功後にマップが再作成されていた（白フラッシュ→タイル再取得
  // →視点リセットで「画面が再読み込みされた」ように見える）。
  // loading 中も検索前の状態（結果の有無/検索済み範囲）でパネルを維持し、
  // 成功後にマップの内容だけその場で更新する。
  const showResultsPanel = hasResults
    || (status === 'success' && !!state.resultSearchArea)
    || (status === 'loading' && ((results || []).length > 0 || !!state.resultSearchArea))
  const visible = useMemo(() => filtered.slice(0, MAX_CARDS), [filtered])
  // 一括追加・一括削除のトースト/確認文で使う登録先冊子名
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
    setBulkDeleteConfirm(false)
    closeNewBook()
  }

  const memocho = useMemocho()
  // (results-book-edit) 編集対象（登録冊子）のアクティブメモ件数（削除確認の案内に表示）
  const targetBookCount = useMemo(
    () => memocho.active.filter((it) => normalizeBookId(it.bookId) === targetBookId).length,
    [memocho.active, targetBookId]
  )
  // (registration-sync-flow-review) 手動同期（公開地図へ反映）。スクラップブック画面
  // （MemochoSection）と同じ入口・同じフロー: 確認パネルのあと、登録冊子ではなく
  // 公開設定済みの全冊子が対象になる。未ログインなら OSM 認証へ進み、復帰後の同期は
  // 常駐している MemochoSection の復帰エフェクトが実行する。ここでは結果をトーストで表示。
  // 公開冊子が無いときは無効化、同期中は二重押しできないようにする（syncing）。
  const cmmSync = useCmmSync()
  // (unsynced-indicator) 未同期の変更があるかを同期ボタンに表す。公開冊子が
  // 無いときは表示しない（ユーザー依頼 2026-12-17）。無効化条件は不変
  const unsynced = useUnsyncedFlag()
  const [syncConfirmOpen, setSyncConfirmOpen] = useState(false)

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
  const hasPublicBook = books.some((b) => b != null && b.public === true)
  const syncTargetBooks = useMemo(
    () => books.filter((b) => b != null && b.public === true)
      .map((b) => ({
        book: b,
        count: memocho.active.filter((it) => normalizeBookId(it.bookId) === b.id && isSyncableMemo(it)).length,
      })),
    [books, memocho.active]
  )

  // 「公開地図へ反映」の入口: 同期を即実行せず、確認パネルを出す（MemochoSection と同じ）
  function handleSyncClick() {
    if (syncConfirmOpen) return
    setSyncConfirmOpen(true)
  }

  // 確認パネルの「反映する」: パネルを閉じて認証→同期を実行（MemochoSection の runSyncFlow と同じ分岐）
  async function runListSyncFlow() {
    const session = getCmmOsmSession()
    if (!session) {
      // 未ログイン: OSM 認証へ進む（復帰後の同期は MemochoSection が担う）
      try {
        await startCmmOsmLogin()
      } catch (error) {
        setMemoToast({ kind: 'error', message: error.message })
      }
      return
    }
    const result = await cmmSync.runSync(session)
    if (result == null) return // 同期実行中の重複は無視（runSync 側の guard）
    if ((result.errors || []).length === 0) {
      setMemoToast({ kind: 'success', transient: true, message: '公開地図へ反映しました' })
    } else {
      setMemoToast({ kind: 'error', message: result.errors[0]?.message ?? '公開地図へ反映できませんでした' })
    }
  }

  const selecting = activeTool === 'select'
  const [checkedKeys, setCheckedKeys] = useState(() => new Set())
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false)
  const selectedItems = visible.filter((item) => checkedKeys.has(memochoKeyOf(item)))
  const registeredCount = !targetBookId ? 0 : selectedItems.filter((item) => memocho.has(memochoKeyOf(item), targetBookId)).length

  useEffect(() => {
    setCheckedKeys(new Set())
    setBulkDeleteConfirm(false)
  }, [results])

  const toggleChecked = (key) => {
    setBulkDeleteConfirm(false)
    setCheckedKeys((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleBulkAdd = () => {
    if (!targetBookId) return
    const added = memocho.addMany(selectedItems, targetBookId)
    if (added === 0 || !isLastSaveOk()) {
      handleMemoFailed()
      return
    }
    setCheckedKeys(new Set())
    setMemoToast({ kind: 'success', transient: true, message: `${added}件を『${targetBookName}』に追加しました${syncHint(targetBook)}` })
  }

  const handleBulkRemove = () => {
    if (!targetBookId || registeredCount === 0) return
    const trashed = memocho.trashMany(selectedItems.map(memochoKeyOf), targetBookId)
    setBulkDeleteConfirm(false)
    if (trashed === 0 || !isLastSaveOk()) {
      setMemoToast({ kind: 'error', message: '選択した施設を削除できませんでした' })
      return
    }
    setCheckedKeys(new Set())
    setMemoToast({ kind: 'success', message: `${trashed}件を『${targetBookName}』から削除しました` })
  }

  const registrationBookButton = (
    <BookPickerButton picker={bookPicker} value={targetBookId} book={targetBook}
      placeholder="冊子を選択" label="登録冊子" theme={bookTheme(targetBook?.theme)} />
  )
  const registrationBookList = bookPicker.open && (
    <BookPickerList picker={bookPicker} books={books} value={targetBookId} floating
      onCreate={() => {
        bookPicker.close()
        setCreatingBook(true)
      }}
      onSelect={(id) => {
        setRegistrationBookId(id)
        setBulkDeleteConfirm(false)
      }}
      onEdit={(id) => {
        // 編集は選択中の冊子に対する操作: 選んだ冊子を登録冊子にして編集フォームを開く
        setRegistrationBookId(id)
        setBulkDeleteConfirm(false)
        setBookEditOpen(true)
      }} />
  )

  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(visible, results)
  const openTool = (tool) => {
    bookPicker.setOpen(false)
    setCheckedKeys(new Set())
    setBulkDeleteConfirm(false)
    setActiveTool((active) => active === tool ? null : tool)
  }
  const handleFacilitySelect = (item, geometry, options) => {
    selectFacility(item, geometry, options)
    const key = `${item.type}/${item.id}`
    if (selectedKey !== key && (geometry || (Number.isFinite(item.lon) && Number.isFinite(item.lat)))) {
      setBulkDeleteConfirm(false)
      setActiveTool('map')
    }
  }
  const listRef = useRef(null)
  const { search } = useSearch()
  const handleResearchArea = useResearchArea(search)

  // 結果マップのピンタップ: カードが表示されているならスクロールして選択する。
  // カードが非表示（フィルタ除外・MAX_CARDS を超える分）なら何もしない。
  const handleMarkerSelect = useCallback((result) => {
    const key = selectPin(result)
    if (!key) return
    scrollResultCard(listRef.current, `facility-card-${key}`)
  }, [selectPin])

  const resetFilters = () => {
    // 検索フォームのカテゴリ・目的選択も一緒に解除する（状態の整合性）
    dispatch({ type: searchFormType, payload: { category: '', purpose: '' } })
    setFilters({ nameFilter: '', typeFilter: 'all', catFilter: null, purposeFilter: '', sortDir: 'none', cuisine: '', genres: null, wifi: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', wheelchairState: 'all', bfOnly: false, tactile: 'all' })
  }

  return (
    <div className="relative h-full flex flex-col scrapbook-bg [container-type:size]">
      {status === 'success' && (
        <WorkspaceHeading title={resultTitle}>
          {hasResults ? (
            <button type="button" aria-expanded={summaryExpanded}
              className="inline-flex min-h-5 items-center gap-1 rounded hover:bg-primary-100 focus-visible:outline-primary-500"
              onClick={() => setSummaryExpanded((expanded) => !expanded)}>
              <span>{resultCount}</span>
              <span aria-hidden="true">{summaryExpanded ? '▾' : '▸'}</span>
            </button>
          ) : resultCount}
        </WorkspaceHeading>
      )}
      {status === 'success' && resultCompound && (
        <div className="mx-3 mt-2 flex shrink-0 flex-wrap items-center gap-2 text-sm">
          <strong className="break-all">{resultCompound.place} {resultCompound.term}</strong>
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
              <span aria-hidden="true">↓ </span>検索結果マップで施設の位置を確認し、施設カードの「＋」でスクラップブックに保存できます。
            </p>
          )}
        </aside>
      )}
      {showResultsPanel && (
        <WorkspaceToolPanel
          tools={[
            { key: 'map', label: 'マップ' },
            { key: 'filter', label: '絞り込み', available: hasResults },
            { key: 'select', label: '選択', available: hasResults },
          ]}
          activeTool={activeTool}
          onToolClick={openTool}
        >
          {activeTool === 'map' ? (
            <CollapsibleResultsMap
              panelClassName=""
              collapsible={false}
              onRequestClose={() => setActiveTool(null)}
              onViewportChange={handleResultsViewportChange}
              results={visible}
              fitPoiDensity
              showWindowControls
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
          ) : hasResults && activeTool === 'filter' ? (
            <WorkspaceFilters
              items={results}
              filters={resultFilters}
              onChange={setFilters}
              filtersActive={filtersActive}
              onClearAll={resetFilters}
              defaultSortLabel="距離の近い順"
            />
          ) : hasResults && selecting ? (
            <div className="flex flex-wrap items-center gap-2 p-3">
              {bulkDeleteConfirm ? (
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="一括削除の確認">
                  <span className="text-xs font-bold text-red-700">
                    選択した施設のうち{registeredCount}件を『{targetBookName}』から削除しますか？
                  </span>
                  {/* (design-p4) 確認ボタンは「キャンセル左・実行右」の統一順 */}
                  <button
                    type="button"
                    onClick={() => setBulkDeleteConfirm(false)}
                    className="min-h-11 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-600 hover:bg-[#faf3e3] focus-visible:outline-primary-500"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkRemove}
                    className="min-h-11 rounded-lg border border-red-600 bg-red-600 px-2.5 text-xs font-bold text-white hover:bg-red-700 focus-visible:outline-primary-500"
                  >
                    削除する
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span aria-live="polite" className="text-sm text-slate-700">{selectedItems.length}件選択中</span>
                    <button type="button" onClick={() => setCheckedKeys(new Set(visible.map(memochoKeyOf)))}
                      disabled={visible.length === 0} className="min-h-11 rounded-lg border bg-white px-2 text-sm disabled:opacity-40">
                      全て選択
                    </button>
                    <button type="button" onClick={() => setCheckedKeys(new Set())}
                      disabled={selectedItems.length === 0} className="min-h-11 rounded-lg border bg-white px-2 text-sm disabled:opacity-40">
                      全て解除
                    </button>
                  </div>
                  {/* (選択ボタン名) 意味が伝わるよう「選択を冊子へ追加／から削除」と明記。
                      2ボタンは1行に並べ（flex-1で折り返し・はみ出しなし）スマホ幅でも収める。 */}
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={handleBulkAdd}
                      disabled={!targetBookId || selectedItems.length === registeredCount}
                      className="min-h-11 flex-1 whitespace-nowrap rounded-lg border border-primary-600 bg-primary-600 px-2 text-xs font-bold text-white hover:bg-primary-700 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      選択を冊子へ追加
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        bookPicker.setOpen(false)
                        setBulkDeleteConfirm(true)
                      }}
                      disabled={registeredCount === 0}
                      className="min-h-11 flex-1 whitespace-nowrap rounded-lg border border-red-300 bg-white px-2 text-xs font-bold text-red-600 hover:bg-red-50 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      選択を冊子から削除
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </WorkspaceToolPanel>
      )}
      {hasResults && (
        <div ref={registrationPickerRef} className={`scrap-paper relative mx-3 mt-2 flex shrink-0 items-center gap-2 p-2 ${bookPicker.open ? "z-30" : ""}`}>
          <span className="shrink-0 text-sm font-medium">登録冊子</span>
          {registrationBookButton}
          {/* (design-p1) アイコンのみのボタンには短い文字ラベルを添える（追加／反映） */}
          <button type="button" className="memo-tool w-12 shrink-0 flex-col rounded-lg border border-slate-200 bg-white"
            aria-label="冊子を追加" aria-haspopup="dialog" title="冊子を追加"
            onClick={() => { bookPicker.close(); setCreatingBook(true) }}>
            <MemoIcon name="bookAdd" />
            <span className="memo-tool-label">追加</span>
          </button>
          {/* (design-p4) 操作列の並びは画面間で固定: [冊子選択][追加][反映]。
              同期（反映）ボタンは常に操作行の最後（右端）。スクラップブック画面
              （MemochoSection）の操作行と同じ並び。
          {/* (registration-sync-flow-review) 手動同期（公開地図へ反映）ボタン。スクラップブック
              画面の操作行と同じ見た目・同じ表記。同期は全公開冊子が対象。公開冊子が無い
              ときは無効化し、title で理由を出す */}
          <button type="button" className="memo-tool relative w-12 shrink-0 flex-col rounded-lg border border-slate-200 bg-white disabled:opacity-40"
            onClick={handleSyncClick}
            disabled={!hasPublicBook || cmmSync.syncing}
            aria-label={cmmSync.syncing ? '公開地図へ反映中'
              : (hasPublicBook && unsynced ? '未同期の変更があります。公開地図へ反映' : '公開地図へ反映')}
            title={cmmSync.syncing ? '公開地図へ反映中'
              : (hasPublicBook ? (unsynced ? '未同期の変更があります。公開地図へ反映' : '公開地図へ反映') : '公開冊子がありません')}>
            {cmmSync.syncing ? (
              <span className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
            ) : (
              <MemoIcon name="sync" />
            )}
            <span className="memo-tool-label">{cmmSync.syncing ? '反映中' : '反映'}</span>
            {/* (design-fix-unsynced-dot) 未同期の変更があることを表す小さな丸（ドット）。
                意味はボタン自身の aria-label / title（「未同期の変更があります」）で
                伝えるため、ドット自体は aria-hidden。絶対配置なので
                ボタンサイズ・配置は変わらない */}
            {hasPublicBook && unsynced && (
              <span aria-hidden="true" className="memo-unsynced-dot absolute right-1 top-1 size-2 rounded-full bg-primary-600" />
            )}
          </button>
          {registrationBookList}
        </div>
      )}
      {/* (results-book-edit) 登録冊子の編集: スクラップブック画面の「冊子の管理」と
          同じ BookEditForm を使う（編集は選択中の冊子に対する操作） */}
      {hasResults && bookEditOpen && (
        <div className="scrap-paper mx-3 mt-2 shrink-0 p-2">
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
      {/* 下部に確保した余白内に配置し、スクロールする内容に重ねない。 */}
      <AddFacilityFab onClick={() => setAddLocalOpen(true)} />
      <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 px-3 pt-3 pb-20 space-y-3">
        {status === 'idle' && (
          <p className="text-sm text-slate-500 text-center pt-8">
            検索を実行すると、結果がこの一覧に表示されます。
          </p>
        )}

        {status === 'success' && (results || []).length === 0 && (
          <div className="text-center pt-8">
            <p className="text-sm text-slate-500">
              見つかりませんでした。
            </p>
            <p className="text-xs text-slate-500 mt-1">
              OpenStreetMapに未登録である可能性、または表記の違いで一致しない可能性があります。
            </p>
          </div>
        )}

        {hasResults && <LocalOsmDetectedPanel results={results} />}

        {hasResults && summaryExpanded && (
          <div className="scrap-paper p-3">
            <WorkspacePowerWifiSummary results={filtered} className="pb-2" />
            <AttributeCompleteness results={filtered} />
          </div>
        )}

        {hasResults && poiFilterSummary && (
          <p className="text-xs text-slate-600">{poiFilterSummary}</p>
        )}

        {hasResults && filtered.length === 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-center space-y-2">
            <p className="text-sm text-slate-700">現在の絞り込み条件に一致する施設はありません。</p>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-4 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium rounded-lg"
            >
              条件をリセット
            </button>
          </div>
        )}

        <div className="card-grid">
          {visible.map((r) => (
            <MobileFacilityCard
              key={`${r.type}/${r.id}`}
              result={r}
              distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
              cardId={`facility-card-${r.type}/${r.id}`}
              registrationBookId={targetBookId}
              selected={selectedKey === `${r.type}/${r.id}`}
              showMapThumb
              onSelect={selecting ? () => toggleChecked(memochoKeyOf(r)) : handleFacilitySelect}
              selectionOnly={selecting}
              hideMemoToggle={selecting || !targetBookId}
              cornerAction={selecting && (
                <FacilityCardCheckbox
                  label={`${facilityName(r, '（名称無し）')}を追加・削除対象に選ぶ`}
                  checked={checkedKeys.has(memochoKeyOf(r))}
                  onChange={() => toggleChecked(memochoKeyOf(r))}
                />
              )}
              onMemoAdded={handleMemoAdded}
              onMemoFailed={handleMemoFailed}
            />
          ))}
        </div>

        {filtered.length > MAX_CARDS && (
          <p className="text-xs text-slate-500 text-center">
            最初の{MAX_CARDS.toLocaleString()}件を表示しています（全{filtered.length.toLocaleString()}件）。
            絞り込みで対象を減らすと、ほかの施設を表示できます。
          </p>
        )}
      </div>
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
      {/* (registration-sync-flow-review) 「公開地図へ反映」の確認パネル（スクラップブック画面と同じ部品） */}
      {syncConfirmOpen && (
        <SyncConfirmDialog
          targetBooks={syncTargetBooks}
          onConfirm={() => { setSyncConfirmOpen(false); runListSyncFlow() }}
          onCancel={() => setSyncConfirmOpen(false)}
        />
      )}
      {/* (#77 第1段階-2) ローカル施設追加パネル（入口ボタンで開く） */}
      {addLocalOpen && (
        <LocalFacilityAddPanel
          initialCenter={initialCenter}
          initialZoom={resultsMapZoom}
          defaultBookId={targetBookId}
          onClose={() => setAddLocalOpen(false)}
          onSaved={(name, bookId) => {
            const bookName = books.find((b) => b.id === bookId)?.name
            handleMemoAdded(bookName)
          }}
        />
      )}
    </div>
  )
}


/**
 * (#62) バリアフリー検索の結果一覧（モバイル）
 *
 * 対象要素: 歩道・歩行者用通路（way）/ 縁石・音声案内信号・振動案内信号（node）。
 * 名称は name タグがなければ barrierFreeLabel（タグから生成した表示名）を表示する。
 * フィルタは名称・要素種別のみに絞る（カテゴリ・Webサイト・属性欠落は対象外）。
 */
function BarrierFreeMobileList() {
  const { state, dispatch } = useApp()
  const { results, status, resultFilters, searchSource, resultSample } = state

  // バリアフリー要素には意味のないフィルタ（料理ジャンル・
  // WiFi・電源・車椅子）は適用しない（旧POI検索の残値で全件が消えるのを防ぐ）
  const bfFilters = { ...resultFilters, cuisine: '', genres: null, wifi: 'all', power: 'all', wheelchair: 'all' }
  const filtered = useMemo(
    () => applyResultFilters(results || [], bfFilters),
    [results, resultFilters]
  )

  // キーワード行のクリアシンボル表示条件: この画面で resetFilters が解除できる絞り込み
  // 条件のみ集計する（カテゴリ・目的は検索条件そのものなので集計しない）
  const filtersActive = hasActiveFilters({ ...bfFilters, catFilter: null, purposeFilter: '' })
  // (折りたたみフィルタバー) 開閉状態（POI一覧・スクラップブックと同じく初期は閉）と
  // 折りたたみ中に表示する有効条件の要約
  const [filtersOpen, setFiltersOpen] = useState(false)
  const bfFilterSummary = [
    (resultFilters.nameFilter || '').trim() && `キーワード「${resultFilters.nameFilter.trim()}」`,
    resultFilters.typeFilter && resultFilters.typeFilter !== 'all'
      && `要素種別: ${resultFilters.typeFilter === 'way' ? '線' : '点'}`,
    resultFilters.kerbHeight && resultFilters.kerbHeight !== 'any' && '縁石の高さ',
    resultFilters.wheelchairState && resultFilters.wheelchairState !== 'all' && '車椅子の状況',
    resultFilters.tactile && resultFilters.tactile !== 'all' && '点字ブロック',
    resultFilters.bfOnly === true && 'バリアフリー要素あり',
  ].filter(Boolean).join('・')

  const setFilters = (patch) => dispatch({ type: 'SET_RESULT_FILTERS', payload: patch })
  // バリアフリー検索ではフォームのカテゴリ（barrier_free）は検索条件そのものなので、
  // リセットは表示フィルタのみに限る
  const resetFilters = () => {
    setFilters({ nameFilter: '', typeFilter: 'all', sortDir: 'none', cuisine: '', genres: null, wifi: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', wheelchairState: 'all', bfOnly: false, tactile: 'all' })
  }

  const hasResults = status === 'success' && (results || []).length > 0
  // (research-area-reload) POI一覧と同じ方針: 再検索中の loading で結果パネルを
  // アンマウントしない（マップの再作成＝「画面が再読み込みされた」ように見える表示を防ぐ）。
  const showResultsPanel = hasResults
    || (status === 'success' && !!state.resultSearchArea)
    || (status === 'loading' && ((results || []).length > 0 || !!state.resultSearchArea))
  const visible = useMemo(() => filtered.slice(0, MAX_CARDS), [filtered])
  const narrowing = filtered.length < (results || []).length
  // カードの距離表示の基準点: POI一覧と同じ検索範囲の中心。
  // (#xx) 自治体の代表点（bbox.center）があればそれを、なければ bbox 中心
  const searchCenter = searchCenterOf(state.bbox)

  // (#70) 対応施設 / 設備 / 移動時の参考・注意箇所 の3グループに分ける。
  // グループ内は既存の並び順（filtered の順）を維持する。
  const groups = useMemo(() => {
    const g = { facility: [], equipment: [], reference: [] }
    for (const r of visible) g[barrierFreeGroup(r)].push(r)
    return g
  }, [visible])
  // (bf-way-bundle) 端点が接続され束ねキー（highway種別＋tactile_paving）が同じ
  // 歩道ウェイ（footway/path/pedestrian）を1枚のカードに束ねる。2ウェイ以上の
  // 束ねだけ individual カードを置き換える（1ウェイの束ねは従来どおり単独カード）。
  // 地図上は構成ウェイ全部が線のまま残り、束ねカード選択時に highlightKeys で強調する。
  const bundles = useMemo(() => bundleSidewalkWays(visible, searchCenter), [visible, searchCenter])
  // wayキー -> { bundle, primary }。primary は表示順で束ねの先頭のウェイ
  //（束ねカードの描画位置と、地図のピンタップ時のスクロール先に使う）
  const bundleInfoByKey = useMemo(() => {
    const bundleByKey = new Map()
    for (const b of bundles) {
      if (b.segmentCount < 2) continue
      for (const id of b.wayIds) bundleByKey.set(id, b)
    }
    const info = new Map()
    const claimed = new Set()
    for (const r of visible) {
      const key = `${r.type}/${r.id}`
      const bundle = bundleByKey.get(key)
      if (!bundle) continue
      const primary = !claimed.has(bundle)
      if (primary) claimed.add(bundle)
      info.set(key, { bundle, primary })
    }
    return info
  }, [bundles, visible])
  const wayByKey = useMemo(
    () => new Map(visible.map((r) => [`${r.type}/${r.id}`, r])),
    [visible]
  )
  // 束ねカードの選択状態（地図の線強調に使う）。ピン選択（selection）とは独立。
  const [selectedBundleKey, setSelectedBundleKey] = useState(null)
  const selectedBundle = useMemo(() => {
    if (!selectedBundleKey) return null
    return bundles.find((b) => b.segmentCount >= 2 && b.wayIds.join(',') === selectedBundleKey) ?? null
  }, [bundles, selectedBundleKey])
  const bundleHighlightKeys = selectedBundle ? selectedBundle.wayIds : null
  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(visible, results)
  const listRef = useRef(null)
  const { search } = useSearch()
  const handleResearchArea = useResearchArea(search)

  const selectFeature = (result) => {
    const feature = barrierFreeToMapGeoJSON([result]).features[0]
    if (feature) selectFacility(result, feature.geometry)
  }
  const handleMarkerSelect = useCallback((result) => {
    const key = selectPin(result)
    if (!key) return
    // (bf-way-bundle) 束ねられたウェイのピンをタップしたら、そのウェイは個別カードを
    // 持たないため束ねカードの位置へスクロールする
    const info = bundleInfoByKey.get(key)
    const cardId = info?.primary
      ? `barrier-free-bundle-card-${info.bundle.wayIds.join(',')}`
      : `barrier-free-card-${key}`
    scrollResultCard(listRef.current, cardId)
  }, [selectPin, bundleInfoByKey])

  return (
    <div className="h-full flex flex-col scrapbook-bg [container-type:size]">
      {showResultsPanel && (
        <div className="shrink-0 px-3 pt-3 [--results-map-max-height:max(0px,calc(100cqh_-_12rem))]">
          <CollapsibleResultsMap
            panelClassName="scrap-paper"
            kind="barrier_free"
            results={visible}
            initiallyOpen
            showWindowControls
            selection={selection}
            onMarkerClick={handleMarkerSelect}
            // (bf-way-bundle) 選択された束ねカードの構成ウェイを線で強調
            highlightKeys={bundleHighlightKeys}
            // (検索の中心マーカー) 距離表示の基準点を地図にマーカーで示す
            center={searchCenter}
            searchArea={state.resultSearchArea}
            // (このエリアで再検索) 自治体モードの結果（表示範囲での再検索が
            // 意味を持たない）とサンプル検索の結果（サンプルの条件はフォーム
            // state に無い）にはボタンを出さない
            onResearchArea={searchSource === 'municipality' || resultSample != null ? null : handleResearchArea}
          />
          {/* 凡例は地図ブロック側（固定領域）に置く。リストのスクロール領域から
              外すことで、リストをスクロールしても凡例が表示され続ける。 */}
          <BarrierFreeLegend twoColumns />
        </div>
      )}
      <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 px-3 pt-3 pb-20 space-y-3">
        {status === 'idle' && (
          <p className="text-sm text-slate-500 text-center pt-8">
            検索を実行すると、結果がこの一覧に表示されます。
          </p>
        )}

        {status === 'success' && (results || []).length === 0 && (
          <div className="bg-white border border-dashed border-slate-200 rounded-xl p-4 text-center space-y-1">
            <p className="text-sm text-slate-500">この地域ではバリアフリー関連の登録がありません。</p>
          </div>
        )}

        {hasResults && (
          <div className="scrap-paper">
            <p className="px-3 py-3 text-sm font-semibold text-slate-700">
              {(results || []).length.toLocaleString()}件中、{filtered.length.toLocaleString()}件を表示
              {narrowing ? '（フィルタ適用中）' : ''}
            </p>

            {/* (共通フィルタバー) コントロールは ResultFilterBar 共用。
                折りたたみ式（POI一覧・スクラップブックと同じ）で初期は閉じる */}
            <FilterToggleButton
              open={filtersOpen}
              active={filtersActive}
              summary={bfFilterSummary}
              onToggle={() => setFiltersOpen((open) => !open)}
            />
            {filtersOpen && (
            <div className="border-t border-[#eadfc6] p-3 space-y-2">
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
            )}
          </div>
        )}

        {hasResults && filtered.length === 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-center space-y-2">
            <p className="text-sm text-slate-700">現在の絞り込み条件に一致する要素はありません。</p>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-4 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium rounded-lg"
            >
              条件をリセット
            </button>
          </div>
        )}

        {/* (#70) 3グループで表示（対応施設 / 設備 / 移動時の参考・注意箇所）。
            グループが空の場合は見出しごと非表示。グループ内は既存の並び順を維持。 */}
        {groups.facility.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">施設</h2>
            <div className="card-grid">
              {groups.facility.map((r) => (
                <MobileFacilityCard
                  key={`${r.type}/${r.id}`}
                  result={r}
                  cardId={`barrier-free-card-${r.type}/${r.id}`}
                  showMapThumb
                  distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
                  selected={selectedKey === `${r.type}/${r.id}`}
                  onSelect={selectFeature}
                  extraBadges={barrierFreeBadges(r)}
                />
              ))}
            </div>
          </section>
        )}
        {groups.equipment.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">設備</h2>
            <div className="card-grid">
              {groups.equipment.map((r) => (
                <MobileFacilityCard
                  key={`${r.type}/${r.id}`}
                  result={r}
                  cardId={`barrier-free-card-${r.type}/${r.id}`}
                  showMapThumb
                  distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
                  selected={selectedKey === `${r.type}/${r.id}`}
                  onSelect={selectFeature}
                  extraBadges={barrierFreeBadges(r)}
                />
              ))}
            </div>
          </section>
        )}
        {groups.reference.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">移動時の参考・注意箇所</h2>
            <div className="card-grid">
              {groups.reference.map((r) => {
                // (bf-way-bundle) 束ねられたウェイは1枚の束ねカードに置き換える。
                // 束ねの先頭ウェイ（primary）の位置にだけ描画し、他の構成ウェイは描画しない。
                const info = bundleInfoByKey.get(`${r.type}/${r.id}`)
                if (info) {
                  if (!info.primary) return null
                  const bundleKey = info.bundle.wayIds.join(',')
                  const bundleWays = info.bundle.wayIds
                    .map((id) => wayByKey.get(id))
                    .filter(Boolean)
                  return (
                    <BarrierFreeBundleCard
                      key={`bundle-${bundleKey}`}
                      bundle={info.bundle}
                      ways={bundleWays}
                      cardId={`barrier-free-bundle-card-${bundleKey}`}
                      selected={selectedBundleKey === bundleKey}
                      onSelect={() => setSelectedBundleKey((k) => (k === bundleKey ? null : bundleKey))}
                    />
                  )
                }
                return (
                  <MobileFacilityCard
                    key={`${r.type}/${r.id}`}
                    result={r}
                    cardId={`barrier-free-card-${r.type}/${r.id}`}
                    showMapThumb
                    distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
                    selected={selectedKey === `${r.type}/${r.id}`}
                    onSelect={selectFeature}
                    extraBadges={barrierFreeBadges(r)}
                  />
                )
              })}
            </div>
          </section>
        )}

        {filtered.length > MAX_CARDS && (
          <p className="text-xs text-slate-500 text-center">
            最初の{MAX_CARDS.toLocaleString()}件を表示しています（全{filtered.length.toLocaleString()}件）。
            絞り込みで対象を減らすと、ほかの要素を表示できます。
          </p>
        )}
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
