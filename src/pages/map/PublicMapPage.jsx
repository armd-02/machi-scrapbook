import React, { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { AppContext } from '../../context/AppContext'
import { appReducer, createInitialState } from '../../state/appReducer'
import CollapsibleResultsMap from '../../components/mobile/CollapsibleResultsMap'
import MobileFacilityCard from '../../components/mobile/MobileFacilityCard'
import MarkdownText from '../../components/MarkdownText'
import {
  FilterInput, WifiPowerRow, CategorySelect, CuisineChips,
  RatingStarsRow, PairedFilterRow, KEYWORD_LABEL
} from '../../components/ResultFilterBar'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { useMemocho } from '../../hooks/useMemocho'
import { useScrapbooks, isLastSaveOk as isScrapbooksLastSaveOk } from '../../hooks/useScrapbooks'
import { fetchPublicBooks, fetchPublicBookMemos, fetchPublicOwnerMemos } from '../../utils/scrapbookApi'
import { loadLastUserId } from '../../hooks/useCmmSync'
import { getCmmOsmSession } from '../../utils/cmmOsmSession'
import { memoToMapItem } from '../../utils/publicMapItems'
import { memochoKeyOf, hasMemocho, MEMOCHO_BOOK_FILTER_KEY } from '../../utils/memocho'
import { memoViewUrl } from '../../utils/memoViewUrl'
import { DEFAULT_MEMO_FILTERS, applyMemochoFilters, isMemoFilterActive } from '../../utils/memochoFilters'
import { cuisineFacetValues, cuisineLabelOf, normalizeCategoryFilter } from '../../utils/resultFilters'
import BookCopyDialog from '../../components/BookCopyDialog'
import { booksToGroups, filterBookGroups, totalExplorationItems } from '../../utils/publicMapExplorer'
import './publicMapLayout.css'

/**
 * (ピースG1) 公開マップページ（/map/）
 *
 * URL の `userid` パラメータで指定されたユーザーの公開スクラップブックを、
 * 地図＋カード一覧で表示する独立ページ。
 *
 * URL 形: /map/?userid=<ユーザーID>&book_key=<冊子キー>（または &book=<冊子名>・旧リンク互換）
 *   - book_key / book あり: その冊子の詳細表示（地図＋カード一覧）
 *   - book_key / book なし: そのユーザーの公開冊子の一覧（冊子カード）。冊子を選ぶと
 *     その冊子の詳細表示へ（公開冊子が無い場合は案内文を表示）
 *
 * - データソースは専用サーバー API（scrapbookApi.js・認証不要の GET）:
 *     GET /api/books.php?user=<userid>  公開冊子一覧（userid 無しが全公開冊子）
 *     GET /api/memos.php?user=<userid>&book_key=<key>  冊子のメモ
 *     GET /api/memos.php?user=<userid>  ユーザーの全公開メモ（book 旧リンク用）
 *   userid は OSM 表示名。Overpass には一切アクセスしない。
 * - 各メモをまちメモ帳アイテムと同じ形の表示アイテムに変換する
 *   （publicMapItems.js の memoToMapItem）。
 * - 冊子カード・冊子詳細には説明文（description）を表示する（空なら非表示）。
 *   所有者は books.php が解決した表示名（owner_display_name）を「所有者」として
 *   表示する（CMM 時代の「最終更新者」の概念は廃止）。
 * - PCの横長画面は左に地図、右にフィルタとカード一覧を表示する。
 *   それ以外は地図を上部に固定する。カード一覧側は独立してスクロールする。
 * - 地図のピンタップは対応するカードへスクロールして選択状態にする
 *   （まちメモ帳・検索結果と同じ挙動）。カードタップは地図のピンを
 *   選択する（双向）。
 * - カードデザインはメモ帳・検索結果で共用の MobileFacilityCard
 *   （右側に地図サムネイル・種別は情報行）。
 * - (ピースG2) フィルタ: メモ帳画面と同じフィルタバー（キーワード・
 *   種別詳細・Wi-Fi／電源・車椅子・★評価。ResultFilterBar 部品と
 *   memochoFilters のロジックを再利用）。状態はページローカル。
 *   絞り込みはカード一覧と地図のピンの両方に効く（メモ帳と同じ挙動）。
 * - (ピースG2) 「メモ帳に追加」ボタン: 検索結果カードと同じ
 *   MobileFacilityCard のトグルボタン（hideMemoToggle しない）。追加先は
 *   この端末のメモ帳のデフォルト冊子で、保存形式・重複時の扱いは検索結果
 *   からの追加と同一（useMemocho の addMemocho を再利用）。投稿の
 *   tags もそのまま保存される。
 *
 * (Issue #74) userid が無い場合: 案内文ではなく、全公開冊子を
 * fetchPublicBooks(null) で取得し、冊子カード一覧（探索画面・キーワード検索）を
 * 表示する。冊子を選ぶと、その冊子のメモを遅延取得（memos.php?user&book_key）し、
 * 既存の公開マップ表示（地図＋カード一覧＋既存フィルタ）で閲覧できる。
 *
 * このページは独立した Vite エントリ（map/index.html）で、メインアプリの
 * AppProvider がない。MobileResultsMap が useApp() を呼ぶため、空の
 * appReducer 状態を AppContext.Provider で包む（results prop を常に
 * 明示的に渡しているため、state 側のフォールバックは使われない）。
 */
export default function PublicMapPage() {
  const { userid, book, bookKey } = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return {
      userid: params.get('userid')?.trim() || null,
      book: params.get('book') || null,
      bookKey: params.get('book_key') || null,
    }
  }, [])
  // userid と book_key（または book）のいずれかあり: その冊子単位の詳細表示。
  // book_key を優先して読む（book は旧リンク互換として book_key が無い場合のみ使う）。
  // userid のみ・探索モード: 公開冊子一覧（books.php）を表示し、冊子を選ぶと
  // その冊子のメモを遅延取得して詳細表示する。
  const showDirectDetail = !!(userid && (bookKey || book))
  // 自分の冊子かどうか（複製ボタンの出し分け）: ログイン中セッションの userid、
  // 無ければこの端末で最後に同期した userid と、対象の userid を比べる
  // （アカウント変更ガードと同じ記録・同じ大文字小文字を区別しない比較）
  const ownUserid = getCmmOsmSession()?.userid ?? loadLastUserId()
  const isOwnBook = (uid) => !!(
    uid && ownUserid && String(uid).toLowerCase() === String(ownUserid).toLowerCase()
  )

  // 一覧モード（userid のみ・探索）: 公開冊子一覧（books.php）
  const [bookList, setBookList] = useState(null) // null = 読み込み中、[] = 完了
  const [selectedBookKey, setSelectedBookKey] = useState(null)
  // 選択中冊子のメモの遅延取得結果（memos.php?user&book_key）
  const [bookDetail, setBookDetail] = useState(null) // { key, items, error }
  const [exploreKeyword, setExploreKeyword] = useState('')
  // 再取得用のリフレッシュキー
  const [refreshKey, setRefreshKey] = useState(0)

  const [state, dispatch] = useReducer(appReducer, createInitialState())
  // 直接詳細モード（userid + book_key/book）: 冊子のメモと冊子メタ
  const [items, setItems] = useState(null)
  const [bookMeta, setBookMeta] = useState(null)
  // null = エラーなし、文字列 = エラーメッセージ
  const [error, setError] = useState(null)

  useEffect(() => {
    setError(null)
    if (showDirectDetail) {
      setItems(null)
      setBookMeta(null)
    } else {
      setBookList(null)
      setSelectedBookKey(null)
      setBookDetail(null)
    }
    let cancelled = false
    ;(async () => {
      try {
        if (showDirectDetail) {
          if (bookKey) {
            // book_key 指定（新サーバーの正式キー）: その冊子のメモと冊子メタを並行取得
            const [memos, books] = await Promise.all([
              fetchPublicBookMemos(userid, bookKey),
              fetchPublicBooks(userid).catch(() => []),
            ])
            if (cancelled) return
            setBookMeta((books ?? []).find((b) => b?.book_key === bookKey) ?? null)
            setItems(memos.map(memoToMapItem).filter(Boolean))
          } else {
            // book 指定（旧リンク互換）: 所有者の全公開メモから冊子名で絞り込む
            const [memos, books] = await Promise.all([
              fetchPublicOwnerMemos(userid),
              fetchPublicBooks(userid).catch(() => []),
            ])
            if (cancelled) return
            setBookMeta((books ?? []).find((b) => b?.name === book) ?? null)
            setItems(memos.filter((m) => m?.book_name === book).map(memoToMapItem).filter(Boolean))
          }
        } else {
          // userid のみ: そのユーザーの公開冊子。userid 無し（探索モード）: 全公開冊子
          const books = await fetchPublicBooks(userid)
          if (cancelled) return
          setBookList(books)
        }
      } catch (err) {
        if (!cancelled) setError(err?.message ?? '公開マップの読み取りに失敗しました')
      }
    })()
    return () => { cancelled = true }
  }, [userid, book, bookKey, showDirectDetail, refreshKey])

  const bookGroups = useMemo(() => booksToGroups(bookList ?? []), [bookList])
  const selectedBook = useMemo(
    () => (selectedBookKey != null ? bookGroups.find((g) => g.key === selectedBookKey) ?? null : null),
    [selectedBookKey, bookGroups]
  )

  // 一覧モードで冊子を選択したときのメモの遅延取得。
  // userid は OSM 表示名で解決される（books.php / memos.php の resolveUser）
  useEffect(() => {
    if (showDirectDetail || selectedBookKey == null) return
    const owner = userid ?? selectedBook?.userid
    if (!owner) return
    setBookDetail({ key: selectedBookKey, items: null, error: null })
    let cancelled = false
    ;(async () => {
      try {
        const memos = await fetchPublicBookMemos(owner, selectedBookKey)
        if (cancelled) return
        setBookDetail({ key: selectedBookKey, items: memos.map(memoToMapItem).filter(Boolean), error: null })
      } catch (err) {
        if (!cancelled) setBookDetail({ key: selectedBookKey, items: null, error: err?.message ?? '公開マップの読み取りに失敗しました' })
      }
    })()
    return () => { cancelled = true }
  }, [showDirectDetail, selectedBookKey, selectedBook, userid])

  // 詳細タイトル: 所有者は books.php が解決した表示名（owner_display_name）。
  // 「最終更新者」の概念は廃止済みで、所有者表示に寄せる。
  const exploreDetailTitle = selectedBook
    ? (selectedBook.book
      ? (selectedBook.userid ? `${selectedBook.book}（所有者: ${selectedBook.userid}）` : selectedBook.book)
      : '冊子')
    : 'まちのスクラップブック メモ帳'

  // 直接詳細モードの見出し: 冊子メタの現在の名前を優先し、次いで URL の book、
  // 最後にメモの book フィールド
  const displayBookName = useMemo(() => {
    if (!showDirectDetail) return null
    if (bookMeta?.name) return bookMeta.name
    if (book) return book
    if (items && items.length > 0) {
      const found = items.find((i) => i.book != null)
      if (found) return found.book
    }
    return null
  }, [showDirectDetail, bookMeta, book, items])

  // 直接詳細モードの説明文（冊子メタの description。空なら非表示）
  const displayBookDescription = useMemo(() => {
    if (!showDirectDetail) return null
    return typeof bookMeta?.description === 'string' && bookMeta.description !== '' ? bookMeta.description : null
  }, [showDirectDetail, bookMeta])

  // タイトル（h1 と document.title）:
  // - userid と book_key/book の両方: {userid}さんのメモ帳（{book}）
  //   （この userid は URL の指定者＝所有者であり、books.php が表示名に解決する）
  // - userid のみ（冊子一覧）: {userid}さんのメモ帳
  // - 探索モードで冊子選択: 所有者表示（exploreDetailTitle）
  // - 探索モードの先頭（冊子未選択）: まちのスクラップブック メモ帳
  const title = showDirectDetail
    ? (displayBookName ? `${userid}さんのメモ帳（${displayBookName}）` : `${userid}さんのメモ帳`)
    : userid
      ? `${userid}さんのメモ帳`
      : exploreDetailTitle

  // 詳細表示（地図＋カード一覧）で使うアイテム:
  //  - userid と book_key（または book）: 取得した items
  //  - 一覧モードで冊子選択中: 遅延取得したその冊子のメモ
  const listItems = useMemo(() => {
    if (showDirectDetail) return items ?? []
    return bookDetail?.items ?? []
  }, [showDirectDetail, items, bookDetail])

  // 探索画面の絞り込み（冊子カード一覧）: キーワードのみ。
  // 冊子単位のメタデータ（名前・説明文・所有者）で絞るため、
  // 施設単位の種別絞り込みは一覧画面では行わない（詳細表示内のフィルタは従来どおり）
  const filteredBookGroups = useMemo(
    () => filterBookGroups(bookGroups, { keyword: exploreKeyword }),
    [bookGroups, exploreKeyword]
  )
  const exploreFiltersActive = exploreKeyword.trim() !== ''
  const resetExploreFilters = () => { setExploreKeyword('') }
  const filteredTotalItems = totalExplorationItems(filteredBookGroups)

  // タブタイトルもページタイトルに合わせる
  useEffect(() => {
    document.title = title
  }, [title])

  // 一覧モードで詳細から一覧へ戻る（遅延取得結果も破棄）
  const handleBackToList = useCallback(() => {
    setSelectedBookKey(null)
    setBookDetail(null)
  }, [])

  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <div className="h-dvh flex flex-col overflow-hidden scrapbook-bg">
        <header className="shrink-0 px-3 pt-3 pb-2">
          <h1 className="scrapbook-title text-lg font-bold break-words">
            {title}
          </h1>
        </header>

        {showDirectDetail ? (
          error ? (
            <div className="flex-1 overflow-y-auto min-h-0 px-3 py-6" role="alert">
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">
                公開スクラップブックを読み込めませんでした: {error}
              </div>
            </div>
          ) : items === null ? (
            <div className="flex-1 min-h-0 grid place-items-center">
              <p className="text-sm text-slate-500">読み込み中…</p>
            </div>
          ) : listItems.length === 0 ? (
            <div className="flex-1 overflow-y-auto min-h-0 px-3 py-6">
              <p className="text-sm text-slate-500">
                {displayBookName ? `「${displayBookName}」の公開データが見つかりませんでした。` : `ユーザー「${userid}」の公開データが見つかりませんでした。`}
              </p>
            </div>
          ) : (
            <PublicMapDetailView listItems={listItems} bookName={displayBookName} bookDescription={displayBookDescription} isOwnBook={isOwnBook(userid)} />
          )
        ) : error ? (
          <div className="flex-1 overflow-y-auto min-h-0 px-3 py-6" role="alert">
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 space-y-2">
              <p>公開マップを読み込めませんでした: {error}</p>
              <button
                type="button"
                onClick={() => setRefreshKey((k) => k + 1)}
                className="min-h-[44px] px-4 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg"
              >
                再取得する
              </button>
            </div>
          </div>
        ) : bookList === null ? (
          <div className="flex-1 min-h-0 grid place-items-center">
            <p className="text-sm text-slate-500">読み込み中…</p>
          </div>
        ) : bookGroups.length === 0 ? (
          <div className="flex-1 overflow-y-auto min-h-0 px-3 py-6">
            <div className="space-y-2 text-sm text-slate-500">
              <p>公開データが見つかりませんでした。</p>
              <p className="text-xs text-slate-400">この範囲に公開されているスクラップブックはありません。</p>
            </div>
          </div>
        ) : selectedBook ? (
          selectedBookKey != null && bookDetail?.key === selectedBookKey ? (
            bookDetail.items === null ? (
              <div className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3">
                <button
                  type="button"
                  onClick={handleBackToList}
                  className="min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 hover:bg-slate-50"
                >
                  ← 一覧に戻る
                </button>
                <div className="flex-1 min-h-0 grid place-items-center">
                  <p className="text-sm text-slate-500">読み込み中…</p>
                </div>
              </div>
            ) : bookDetail.error ? (
              <div className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3" role="alert">
                <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 space-y-2">
                  <p>公開スクラップブックを読み込めませんでした: {bookDetail.error}</p>
                  <button
                    type="button"
                    onClick={handleBackToList}
                    className="min-h-[44px] px-3 py-2 bg-white border border-red-200 text-sm text-red-700 hover:bg-red-100 rounded-lg"
                  >
                    ← 一覧に戻る
                  </button>
                </div>
              </div>
            ) : (
              <PublicMapDetailView
                key={selectedBook.key}
                listItems={bookDetail.items}
                bookName={selectedBook.book}
                bookDescription={selectedBook.description}
                showBack
                onBack={handleBackToList}
                isOwnBook={isOwnBook(selectedBook.userid)}
              />
            )
          ) : (
            <div className="flex-1 min-h-0 grid place-items-center">
              <p className="text-sm text-slate-500">読み込み中…</p>
            </div>
          )
        ) : (
          <ExploreBookList
            groups={bookGroups}
            filteredGroups={filteredBookGroups}
            totalItems={totalExplorationItems(bookGroups)}
            filteredTotalItems={filteredTotalItems}
            filtersActive={exploreFiltersActive}
            keyword={exploreKeyword}
            onKeywordChange={setExploreKeyword}
            onResetFilters={resetExploreFilters}
            onSelectBook={setSelectedBookKey}
          />
        )}
      </div>
    </AppContext.Provider>
  )
}

/**
 * (Issue #74) 公開マップの詳細表示（地図＋カード一覧＋既存フィルタ）。
 *
 * userid 指定モードと一覧モードの「冊子選択後」で共有する。
 * listItems が変化するたびに、地図・カード・フィルタをそのアイテムで表示する。
 * showBack が true のときは「一覧に戻る」導線を置く。
 * bookDescription があるときは先頭に説明文を表示する（空なら非表示）。
 */
function PublicMapDetailView({ listItems, showBack = false, onBack = null, bookName = null, bookDescription = null, isOwnBook = false }) {
  // (ピースG2) フィルタ状態はページローカル（メモ帳の memoFilters と同じ形状）
  const [memoFilters, setMemoFilters] = useState(DEFAULT_MEMO_FILTERS)
  // フィルタバーの開閉（メモ帳と同じく初期は閉じ、見出しボタンで開閉する）
  const [filtersOpen, setFiltersOpen] = useState(false)
  const selectedCategoryLabels = normalizeCategoryFilter(memoFilters.catFilter) || []
  const filterSummary = [
    memoFilters.nameFilter && `キーワード「${memoFilters.nameFilter}」`,
    memoFilters.wifi !== 'all' && 'Wi-Fi',
    memoFilters.power !== 'all' && '電源',
    memoFilters.wheelchair !== 'all' && '車椅子',
    /^(gte[1-4]|eq5)$/.test(memoFilters.rating) && `★${memoFilters.rating.slice(-1)}以上`,
    selectedCategoryLabels.length > 0 && `種別: ${selectedCategoryLabels.join('、')}`,
    memoFilters.cuisine && `料理: ${cuisineLabelOf(memoFilters.cuisine)}`,
  ].filter(Boolean).join('・')

  // (Issue #76 第2段階) このスクラップブックを複製する
  const { items: memoItems, copyBookMemos } = useMemocho()
  const { create, remove } = useScrapbooks()
  const [showCopyDialog, setShowCopyDialog] = useState(false)
  const [copyResult, setCopyResult] = useState(null)

  // そのうち、自分のメモ帳にすでに登録済みの施設数（冊子を問わず）
  const alreadyRegistered = useMemo(
    () => listItems.filter((item) => hasMemocho(memoItems, memochoKeyOf(item))).length,
    [listItems, memoItems]
  )

  const handleCopy = (name) => {
    const created = create(name)
    if (!created) {
      setCopyResult({ type: 'error', message: 'ブックの数が上限に達しているため複製できません。' })
      return
    }
    // (Issue #76) 冊子の作成自体の保存が失敗した場合は複製を進めない
    // （作成された冊子を削除して残さない）
    if (!isScrapbooksLastSaveOk()) {
      remove(created.id)
      setCopyResult({ type: 'error', message: 'メモ帳への保存に失敗しました。' })
      return
    }
    const { added, ok } = copyBookMemos(listItems, created.id)
    if (!ok) {
      // (Issue #76) 保存失敗時は作成した冊子を削除して空の冊子を残さない
      // （永続化できなかった追加は copyBookMemos 側で取り消済み）
      remove(created.id)
      setCopyResult({ type: 'error', message: 'メモ帳への保存に失敗しました。' })
      return
    }
    if (added === 0) {
      // (Issue #76) 追加が 0 件なら作成した冊子は削除する
      remove(created.id)
      setCopyResult({ type: 'warn', message: '追加できる施設がなかったため、冊子は作成しませんでした。' })
      return
    }
    // 成功: 選択ブックを新しいブックに設定し、メモ帳へ誘導する準備（次回表示で反映）
    try {
      localStorage.setItem(MEMOCHO_BOOK_FILTER_KEY, created.id)
    } catch {
      // localStorage 不可でもメモ帳への誘導は可能（フィルタは次回表示で反映）
    }
    setCopyResult({ type: 'success', message: `「${created.name}」に${added}件を追加しました。` })
  }

  // (Issue #76 第2段階) メモ帳画面（?view=memo）へ誘導。
  // 選択ブックは copyBookMemos 時に localStorage に書き出される
  const openInMemo = () => {
    window.location.replace(memoViewUrl())
  }

  // (ピースG2) 絞り込み: 各条件 AND 結合（メモ帳と同じロジック）。
  // カード一覧と地図ピンの両方に適用する
  const filtered = useMemo(
    () => applyMemochoFilters(listItems, memoFilters),
    [listItems, memoFilters]
  )
  // 料理の種別チップのファセット（他の条件を適用したアイテムから集計・
  // メモ帳の CuisineChips と同じ流儀）
  const cuisineFacets = useMemo(
    () => cuisineFacetValues(applyMemochoFilters(listItems, { ...memoFilters, cuisine: '' }), 10, memoFilters.cuisine),
    [listItems, memoFilters]
  )
  const filtersActive = isMemoFilterActive(memoFilters)
  const resetMemoFilters = () => setMemoFilters(DEFAULT_MEMO_FILTERS)

  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(filtered)

  // 地図のピンタップ: カードへスクロールして選択する（まちメモ帳と同じ挙動）
  const handlePinSelect = useCallback((item) => {
    const key = selectPin(item)
    if (!key) return
    const el = document.getElementById(`map-card-${key}`)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [selectPin])

  // 地図ピンを出すのは座標を持つアイテムのみ（座標無いものはカードだけ）。
  // (ピースG2) フィルタで除外されたアイテムはピンにも出ない
  const mapItems = filtered.filter((i) => i.lat != null && i.lon != null)

  return (
    <main className="public-map-layout flex min-h-0 flex-1 flex-col">
      {/* 座標を持つアイテムが1件以上あるときだけ地図を表示 */}
      {mapItems.length > 0 && (
        <div className="public-map-pane shrink-0 px-3 pt-2">
          <CollapsibleResultsMap
            title="公開マップ"
            initiallyOpen
            collapsible={false}
            results={mapItems}
            onMarkerClick={handlePinSelect}
            selection={selection}
            heightStorageKey="mapHeight.publicmap"
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 min-w-0 px-3 py-3 space-y-3 [container-type:inline-size]">
        {/* 冊子の説明文（空なら非表示） */}
        {bookDescription && (
          <div className="notebook-paper scrapbook-tape p-3 mt-2">
            <p className="text-[11px] font-semibold tracking-wider text-amber-700/70">説明文</p>
            <MarkdownText text={bookDescription} className="mt-1 text-sm text-slate-700" />
          </div>
        )}
        {/* (Issue #74) 一覧画面からの戻り導線 */}
        {showBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 hover:bg-slate-50"
          >
            ← 一覧に戻る
          </button>
        )}
        {/* (Issue #76 第2段階) 複製の結果表示 */}
        {copyResult && (
          <div
            className={`rounded-xl p-3 border ${
              copyResult.type === 'success' ? 'bg-emerald-50 border-emerald-200'
                : copyResult.type === 'warn' ? 'bg-amber-50 border-amber-200'
                : 'bg-red-50 border-red-200'
            }`}
          >
            <p role="status" className={`text-sm ${copyResult.type === 'success' ? 'text-emerald-800' : copyResult.type === 'warn' ? 'text-amber-800' : 'text-red-700'}`}>
              {copyResult.message}
            </p>
            <div className="mt-2 flex items-center justify-end gap-2">
              {copyResult.type === 'success' && (
                <button
                  type="button"
                  onClick={openInMemo}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
                >
                  メモ帳で開く
                </button>
              )}
              <button
                type="button"
                onClick={() => setCopyResult(null)}
                className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg"
              >
                閉じる
              </button>
            </div>
          </div>
        )}
        {/* (ピースG2) フィルタバー（メモ帳画面と同じ構成・部品を再利用）。
            見出しボタンで開閉でき、初期状態は閉じている（メモ帳と同じ） */}
        <div className="scrap-paper p-3 space-y-2">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className="flex items-center gap-2 w-full text-left text-sm font-medium text-slate-700"
          >
            <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18l-7 8v5l-4 2v-7L3 5z" /></svg>
            <span className="shrink-0">絞り込み <span aria-hidden="true">{filtersOpen ? '▾' : '▸'}</span></span>
            {filterSummary && <span className="min-w-0 text-xs font-normal text-slate-500">{filterSummary}</span>}
          </button>
          {filtersOpen && <>
          <FilterInput
            label={KEYWORD_LABEL}
            value={memoFilters.nameFilter}
            onChange={(e) => setMemoFilters((f) => ({ ...f, nameFilter: e.target.value }))}
            filter="keyword"
            heading={null}
            showClearAll={filtersActive}
            onClearAll={resetMemoFilters}
          />
          <WifiPowerRow
            wifiValue={memoFilters.wifi}
            onWifiChange={(v) => setMemoFilters((f) => ({ ...f, wifi: v }))}
            powerValue={memoFilters.power}
            onPowerChange={(v) => setMemoFilters((f) => ({ ...f, power: v }))}
            wheelchairValue={memoFilters.wheelchair}
            onWheelchairChange={(v) => setMemoFilters((f) => ({ ...f, wheelchair: v }))}
          />
          {/* 評価と種別詳細は1行にまとめる（幅が足りない画面では
              PairedFilterRow の flex-wrap で折り返す） */}
          <PairedFilterRow>
            <RatingStarsRow
              value={memoFilters.rating}
              onChange={(v) => setMemoFilters((f) => ({ ...f, rating: v }))}
            />
            <CategorySelect
              items={listItems}
              value={memoFilters.catFilter}
              onChange={(labels) => setMemoFilters((f) => ({ ...f, catFilter: labels }))}
              className="flex-[1_1_12rem] min-w-0"
              heading={null}
            />
          </PairedFilterRow>
          <CuisineChips
            facets={cuisineFacets}
            value={memoFilters.cuisine || ''}
            onChange={(v) => setMemoFilters((prev) => ({ ...prev, cuisine: v }))}
          />
          </>}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            {filtersActive
              ? `全${listItems.length.toLocaleString()}件中、${filtered.length.toLocaleString()}件を表示`
              : `${listItems.length}件`}
          </p>
          {/* (Issue #76 第2段階) 複製は補助的な操作なので、独立した大きなボタンにせず
              件数行の右端に小さく置く */}
          {bookName && !isOwnBook && (
            <button
              type="button"
              onClick={() => setShowCopyDialog(true)}
              className="shrink-0 rounded-md border border-slate-200 bg-white/60 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            >
              このスクラップブックを複製する
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center space-y-2">
            <p className="text-sm text-amber-800">現在の絞り込み条件に一致するアイテムはありません。</p>
            <button
              type="button"
              onClick={resetMemoFilters}
              className="min-h-[44px] px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg"
            >
              フィルタをリセット
            </button>
          </div>
        ) : (
          <ul className="card-grid">
            {filtered.map((item) => (
              <li key={memochoKeyOf(item)}>
                <PublicMapCard
                  item={item}
                  onSelect={selectFacility}
                  selected={selectedKey === memochoKeyOf(item)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* (Issue #76 第2段階) 「このスクラップブックを複製する」確認ダイアログ */}
      {showCopyDialog && !isOwnBook && (
        <BookCopyDialog
          defaultBookName={`${bookName}のコピー`}
          totalToImport={listItems.length}
          alreadyRegistered={alreadyRegistered}
          facilities={listItems}
          onCopy={handleCopy}
          onCancel={() => setShowCopyDialog(false)}
        />
      )}
    </main>
  )
}

/**
 * (Issue #74) 探索画面: 全公開冊子のカード一覧＋キーワード検索。
 *
 * - 各カード: 冊子名、説明文（空なら非表示）、所有者（books.php が解決した
 *   OSM 表示名・owner_display_name）、「最終更新者」の概念は廃止済みで
 *   所有者表示に寄せる。施設数（メモ件数）と最終更新日時も表示する。
 * - 絞り込みはキーワードのみ（冊子の名前・説明文・所有者に部分一致）。
 *   施設単位の種別絞り込みは一覧画面では行わない（詳細表示内のフィルタは従来どおり）。
 * - 件数表示: 「公開中の全○冊子・○件を表示」（全件取得である旨を明示）。
 *   フィルタ適用中は絞り込み件数も表示する。
 */
function ExploreBookList({
  groups, filteredGroups, totalItems, filteredTotalItems, filtersActive,
  keyword, onKeywordChange, onResetFilters, onSelectBook
}) {
  return (
    <main className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3 [container-type:inline-size]">
      {/* フィルタバー（キーワード） */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
        <FilterInput
          label={KEYWORD_LABEL}
          value={keyword}
          onChange={(e) => onKeywordChange(e.target.value)}
          filter="keyword"
          heading={null}
          showClearAll={filtersActive}
          onClearAll={onResetFilters}
        />
      </div>

      <p className="text-xs text-slate-500">
        {filtersActive
          ? `公開中の全${groups.length.toLocaleString()}冊子・${totalItems.toLocaleString()}件中、${filteredGroups.length.toLocaleString()}冊子・${filteredTotalItems.toLocaleString()}件を表示`
          : `公開中の全${groups.length.toLocaleString()}冊子・${totalItems.toLocaleString()}件を表示`}
      </p>

      {filteredGroups.length === 0 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center space-y-2">
          <p className="text-sm text-amber-800">該当する冊子はありません。</p>
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-[44px] px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg"
          >
            条件をリセット
          </button>
        </div>
      ) : (
        <ul className="card-grid">
          {filteredGroups.map((group) => (
            <li key={group.key}>
              <ExploreBookCard group={group} onSelect={() => onSelectBook(group.key)} />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

/**
 * (Issue #74) 探索画面の1冊子のカード。
 * タップするとその冊子の施設を詳細表示する。
 */
function ExploreBookCard({ group, onSelect }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group w-full text-left flex overflow-hidden rounded-r-xl rounded-l-md bg-amber-50 border border-amber-200/80 shadow-[2px_2px_0_0_rgba(180,140,60,0.18),4px_4px_0_0_rgba(180,140,60,0.10)] transition hover:border-amber-400 hover:shadow-[2px_2px_0_0_rgba(180,140,60,0.30),4px_4px_0_0_rgba(180,140,60,0.16)]"
    >
      {/* 背表紙（リング綴じ） */}
      <span aria-hidden="true" className="relative w-4 shrink-0 bg-gradient-to-b from-primary-500 to-primary-700">
        <span className="absolute left-1/2 top-3 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-50 shadow-inner" />
        <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-50 shadow-inner" />
        <span className="absolute bottom-3 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-50 shadow-inner" />
      </span>
      {/* 表紙 */}
      <span className="min-w-0 flex-1 space-y-1 px-3 py-3">
        <span className="flex items-start justify-between gap-2">
          <span className="text-base font-bold leading-snug text-slate-800 break-words">
            {group.book ?? '冊子なし'}
          </span>
          <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-amber-200">
            {group.count.toLocaleString()}件
          </span>
        </span>
        {group.description && (
          <span className="block text-xs text-slate-600 whitespace-pre-line break-words">{markdownExcerpt(group.description)}</span>
        )}
        <span className="block text-xs text-slate-500">
          <span className="text-slate-400">所有者</span>
          <span className="ml-1">{group.userid ?? '不明'}</span>
        </span>
        <span className="block text-xs text-slate-400">
          <span className="text-slate-400">最終更新</span>
          <span className="ml-1">{formatUpdatedAt(group.lastUpdatedAt)}</span>
        </span>
      </span>
    </button>
  )
}

/** 冊子カード用の説明文抜粋。Markdown 記号を落として素の文章にする。 */
function markdownExcerpt(text) {
  return String(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_`~]/g, '')
    .trim()
}

/** ISO 形式の日付を「yyyy/mm/dd」で表示する（欠落は「不明」）。 */
function formatUpdatedAt(value) {
  if (typeof value !== 'string' || value === '') return '不明'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}/${m}/${d}`
}

/**
 * 公開マップのカード1件: MobileFacilityCard（共通デザイン）＋
 * 評価・ブック・メモの読み取り専用表示。
 *
 * - (ピースG2) 「メモ帳に追加」ボタンは検索結果カードと同じもの
 *   （MobileFacilityCard 内蔵のトグル・useMemocho の addMemocho を利用）。
 *   追加先はこの端末のメモ帳のデフォルト冊子で、保存形式・重複時の扱いは検索結果
 *   からの追加と同一（useMemocho の addMemocho を再利用）。投稿の
 *   tags もそのまま保存される。
 * - 編集操作（メモ編集・評価変更）は無い。
 * - カードDOMの id は map-card-<key>（ピンタップ時のスクロール先）。
 */
function PublicMapCard({ item, onSelect, selected = false }) {
  const key = memochoKeyOf(item)
  const rating = Number.isInteger(item.rating) ? item.rating : 0
  const memo = item.memo || ''
  const hasExtra = rating > 0 || item.book !== null || memo !== ''
  return (
    <div
      id={`map-card-${key}`}
      className={`scrap-card relative bg-[#fffdf7] border rounded-md shadow-[2px_3px_0_rgba(160,130,80,0.16)] overflow-visible transition-transform ${
        selected ? 'facility-card--selected' : 'border-[#eadfc6]'
      }`}
    >
      <MobileFacilityCard bare showMapThumb result={item} onSelect={onSelect} />
      {hasExtra && (
        <div className="px-3 pb-3 space-y-1">
          {rating > 0 && (
            <p className="text-xs leading-none text-amber-500" aria-label={`評価 ${rating} / 5`}>
              {'★'.repeat(rating)}
              {'☆'.repeat(5 - rating)}
            </p>
          )}
          {item.book && (
            <p className="text-xs text-slate-600 break-words">
              <span className="text-slate-400">ブック</span>
              <span className="ml-1">{item.book}</span>
            </p>
          )}
          {memo !== '' && (
            <p className="text-xs text-slate-600 whitespace-pre-line break-words">
              <span className="text-slate-400">メモ</span>
              <span className="ml-1">{memo}</span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
