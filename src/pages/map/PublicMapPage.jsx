import { bookTheme } from '../../utils/bookThemes'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { AppContext } from '../../context/AppContext'
import { appReducer, createInitialState } from '../../state/appReducer'
import CollapsibleResultsMap from '../../components/mobile/CollapsibleResultsMap'
import MarkdownText from '../../components/MarkdownText'
import {
  FilterInput, WifiPowerRow, CategorySelect, CuisineChips, FilterSelect, FilterCheckbox,
  RatingStarsRow, PairedFilterRow, KEYWORD_LABEL
} from '../../components/ResultFilterBar'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { useMemocho } from '../../hooks/useMemocho'
import { useScrapbooks, isLastSaveOk as isScrapbooksLastSaveOk } from '../../hooks/useScrapbooks'
import { fetchPublicBooks, fetchPublicBookMemos, fetchPublicOwnerMemos, postBookRating } from '../../utils/scrapbookApi'
import { loadRaterToken } from '../../utils/raterToken'
import { loadLastUserId } from '../../hooks/useCmmSync'
import { getCmmOsmSession, getActiveBearerToken } from '../../utils/cmmOsmSession'
import { memoToMapItem } from '../../utils/publicMapItems'
import { memochoKeyOf, MEMOCHO_BOOK_FILTER_KEY } from '../../utils/memocho'
import { memoViewUrl } from '../../utils/memoViewUrl'
import { DEFAULT_MEMO_FILTERS, applyMemochoFilters, isMemoFilterActive } from '../../utils/memochoFilters'
import { cuisineFacetValues, cuisineLabelOf, normalizeCategoryFilter } from '../../utils/resultFilters'
import { facilityTypeLabel, formatAddress, safeWebsite } from '../../utils/facilityLabels'
import { getFacilityIcon, facilityIconUrl } from '../../utils/facilityIcon'
import { keyInfoFor } from '../../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../../utils/openingHours'
import AppIcon from '../../components/mobile/AppIcon'
import { booksToGroups, filterBookGroups, sortBookGroups, totalExplorationItems } from '../../utils/publicMapExplorer'
import useListDragScroll from './useListDragScroll'
import FacilityListHandle from './FacilityListHandle'
import PublicDiscoveryNav from './PublicDiscoveryNav'
import ScrapbookHeaderLayout from '../../components/ScrapbookHeaderLayout'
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
 * - 各メモをスクラップブックアイテムと同じ形の表示アイテムに変換する
 *   （publicMapItems.js の memoToMapItem）。
 * - 冊子カード・冊子詳細には説明文（description）を表示する（空なら非表示）。
 *   所有者は books.php が解決した表示名（owner_display_name）を「所有者」として
 *   表示する（CMM 時代の「最終更新者」の概念は廃止）。
 * - PCの横長画面は左に地図、右にフィルタとカード一覧を表示する。
 *   それ以外は地図を上部に固定する。カード一覧側は独立してスクロールする。
 * - 地図のピンタップは対応するカードへスクロールして選択状態にする
 *   （スクラップブック・検索結果と同じ挙動）。リストのスクロール位置で
 *   最上部の行が選択され、地図のピンも追随する（ピースB・双方向）。
 * - リスト行はコンパクト行（アイコン・施設名・種別・評価・メモ要約）で、
 *   選択された行だけ詳細（メモ全文・ブック・住所/電話/Web/営業時間・
 *   施設情報）を平滑に展開する（ピースB）。
 * - (ピースG2) フィルタ: スクラップブック画面と同じフィルタバー（キーワード・
 *   種別詳細・Wi-Fi／電源・車椅子・★評価。ResultFilterBar 部品と
 *   memochoFilters のロジックを再利用）。状態はページローカル。
 *   絞り込みはカード一覧と地図のピンの両方に効く（スクラップブックと同じ挙動）。
 * - 施設カードには「スクラップブックに追加」「スクラップブックから削除」ボタンは
 *   どちらも無い（追加・削除とも公開マップには置かない。実機指示 2026-12-12）。
 *   投稿の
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
    const listUrl = window.history.state?.publicBookNavigation?.listUrl
    const params = new URLSearchParams(listUrl ? new URL(listUrl, window.location.href).search : window.location.search)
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
  // 自分の冊子かどうか（メニューからのコピー可否）: ログイン中セッションの userid、
  // 無ければこの端末で最後に同期した userid と、対象の userid を比べる
  // （アカウント変更ガードと同じ記録・同じ大文字小文字を区別しない比較）
  const ownUserid = getCmmOsmSession()?.userid ?? loadLastUserId()
  const isOwnBook = (uid) => !!(
    uid && ownUserid && String(uid).toLowerCase() === String(ownUserid).toLowerCase()
  )

  // 一覧モード（userid のみ・探索）: 公開冊子一覧（books.php）
  const [bookList, setBookList] = useState(null) // null = 読み込み中、[] = 完了
  const [selectedBookKey, setSelectedBookKey] = useState(() => window.history.state?.publicBookNavigation?.bookKey ?? null)
  // 選択中冊子のメモの遅延取得結果（memos.php?user&book_key）
  const [bookDetail, setBookDetail] = useState(null) // { key, items, error }
  const [exploreKeyword, setExploreKeyword] = useState(() => window.history.state?.publicBookNavigation?.keyword ?? '')
  // 探索画面の並び替え（'none' 既定の返順 | 'rating' 評価順 | 'updated' 新しい順 | 'memo' 件数順）
  const [exploreSort, setExploreSort] = useState('none')
  // 「評価済みのみ」絞り込み（評価0件の冊子を隠す）
  const [exploreRatedOnly, setExploreRatedOnly] = useState(false)
  // 評価の登録直後の上書き（book_key ごとにサーバー返答の平均・件数・自分の評価を反映）。
  // 一覧の再取得を待たずに平均☆と件数を即座に更新するため
  const [ratingOverrides, setRatingOverrides] = useState({})
  // 評価の登録エラー（null = なし）。一覧の上部に role="alert" で表示
  const [ratingError, setRatingError] = useState(null)
  // 評価送信中の冊子キー（送信中はそのカードの星を無効化して二重投稿を防ぐ）
  const [ratingInFlightKey, setRatingInFlightKey] = useState(null)
  const listScroll = useRef(window.history.state?.publicBookNavigation?.scrollTop ?? 0)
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
          // userid のみ: そのユーザーの公開冊子。userid 無し（探索モード）: 全公開冊子。
          // 探索モードでは匿名評価トークン（未ログインでも ☆1〜5 を送れる）と
          // ログイン中セッションの Bearer を添えて、「自分の評価」（my_rating）を取得する
          const books = await fetchPublicBooks(
            userid,
            userid ? {} : { raterToken: loadRaterToken(), bearer: getActiveBearerToken() }
          )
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
    : 'まちの公開スクラップブック'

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
  // - userid と book_key/book の両方（直接詳細）: 見出しは「冊子名」のみ（短く）。
  //   「{userid}さんの公開スクラップブック」は小さく添える。document.title は
  //   「{冊子名}（{userid}）」。
  // - userid のみ: 一覧は所有者名、冊子選択後は冊子名
  // - 探索モードで冊子選択: 所有者表示（exploreDetailTitle）
  // - 探索モードの先頭（冊子未選択）: まちのスクラップブック
  const title = userid
    ? selectedBook?.book || `${userid}さんの公開スクラップブック`
    : exploreDetailTitle
  const documentTitle = showDirectDetail
    ? (displayBookName ? `${displayBookName}（${userid}）` : `${userid}さんの公開スクラップブック`)
    : title

  // 詳細表示（地図＋カード一覧）で使うアイテム:
  //  - userid と book_key（または book）: 取得した items
  //  - 一覧モードで冊子選択中: 遅延取得したその冊子のメモ
  const listItems = useMemo(() => {
    if (showDirectDetail) return items ?? []
    return bookDetail?.items ?? []
  }, [showDirectDetail, items, bookDetail])

  // 探索画面の絞り込み（冊子カード一覧）: キーワード（冊子名・説明文・所有者）
  // と「評価済みのみ」。評価の登録直後の上書き（ratingOverrides）を反映してから
  // 絞り込む。冊子単位のメタデータで絞るため、施設単位の種別絞り込みは
  // 一覧画面では行わない（詳細表示内のフィルタは従来どおり）
  const ratedBookGroups = useMemo(
    () => bookGroups.map((g) => (ratingOverrides[g.key] ? { ...g, ...ratingOverrides[g.key] } : g)),
    [bookGroups, ratingOverrides]
  )
  const filteredBookGroups = useMemo(
    () => sortBookGroups(
      filterBookGroups(ratedBookGroups, { keyword: exploreKeyword, ratedOnly: exploreRatedOnly }),
      exploreSort
    ),
    [ratedBookGroups, exploreKeyword, exploreRatedOnly, exploreSort]
  )
  const exploreFiltersActive = exploreKeyword.trim() !== '' || exploreRatedOnly
  const resetExploreFilters = () => { setExploreKeyword(''); setExploreRatedOnly(false) }
  const filteredTotalItems = totalExplorationItems(filteredBookGroups)

  // ☆を1つ押したとき: サーバー（ratings.php）に登録/更新して、返答の平均と
  // 件数・自分の評価を一覧に即座に反映する。未ログインでも anonymous トークンでok
  const handleRateBook = useCallback(async (group, stars) => {
    if (!group?.userid || !group?.key) return
    if (ratingInFlightKey != null) return
    setRatingError(null)
    setRatingInFlightKey(group.key)
    try {
      const rating = await postBookRating({
        userid: group.userid,
        bookKey: group.key,
        stars,
        raterToken: loadRaterToken(),
        bearer: getActiveBearerToken(),
      })
      setRatingOverrides((prev) => ({
        ...prev,
        [group.key]: {
          ratingAvg: typeof rating.avg === 'number' ? rating.avg : null,
          ratingCount: Number.isInteger(rating.count) ? rating.count : 0,
          myRating: Number.isInteger(rating.my_rating) ? rating.my_rating : stars,
        },
      }))
    } catch (err) {
      setRatingError(err?.message ?? '評価を登録できませんでした')
    } finally {
      setRatingInFlightKey(null)
    }
  }, [ratingInFlightKey])

  // (共通ヘッダー) メニュー「自分のスクラップブックへコピーする」のコンテキスト:
  // 対象冊子の所有者 userid と、コピー項目を出せるか。
  // 所有者は userid モード（一覧・直接詳細）では userid、探索モードでは選択中冊子の所有者。
  // コピー項目は詳細表示がマウントされていない（エラー・0件・未選択）とき出さない。
  // 自分のマップでも項目は常に表示するが、押下時はエラーになる
  // （他人のマップならコピーしてアプリ本体を開く。実機指示 2026-12-12）
  const theme = bookTheme(showDirectDetail ? bookMeta?.theme : selectedBook?.theme)
  const ownerUserid = userid ?? selectedBook?.userid ?? null
  const canCopyBook = showDirectDetail
    ? (!error && listItems.length > 0)
    : !!(selectedBook
      && bookDetail?.key === selectedBookKey
      && bookDetail.items && bookDetail.items.length > 0 && !bookDetail.error)
  // メニューのコピー項目のシグナル（押下ごとにインクリメント）。詳細表示側で
  // マウント後の変化だけを監視し、メニューからコピーするのに使う
  const [copyRequest, setCopyRequest] = useState(0)

  // タブタイトルもページタイトルに合わせる
  useEffect(() => {
    document.title = documentTitle
  }, [documentTitle])

  useEffect(() => {
    if (showDirectDetail) return undefined
    const restoreNavigation = (event) => {
      const navigation = event.state?.publicBookNavigation
      listScroll.current = navigation?.scrollTop ?? 0
      setExploreKeyword(navigation?.keyword ?? '')
      setSelectedBookKey(navigation?.bookKey ?? null)
      setBookDetail(null)
    }
    window.addEventListener('popstate', restoreNavigation)
    return () => window.removeEventListener('popstate', restoreNavigation)
  }, [showDirectDetail])

  const handleSelectBook = (group, scrollTop) => {
    const owner = userid ?? group.userid
    if (!owner) return
    const listUrl = window.location.pathname + window.location.search + window.location.hash
    const navigation = { listUrl, keyword: exploreKeyword, scrollTop }
    const url = new URL(window.location.href)
    url.searchParams.set('userid', owner)
    url.searchParams.set('book_key', group.key)
    url.searchParams.delete('book')
    window.history.replaceState({ ...window.history.state, publicBookNavigation: navigation }, '')
    window.history.pushState({ publicBookNavigation: { ...navigation, bookKey: group.key } }, '', url)
    setSelectedBookKey(group.key)
  }

  const handleBackToList = () => window.history.back()
  const mapBookKey = showDirectDetail ? (bookKey || bookMeta?.book_key) : selectedBook?.key
  const mapBookOwner = showDirectDetail ? userid : selectedBook?.userid ?? userid

  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <div data-book-theme={theme} className="h-dvh flex flex-col overflow-hidden scrapbook-bg">
        {/* (共通ヘッダー) アプリ本体と同じ形のヘッダー: アイコン＋タイトル
            （アプリ本体へのリンク）＋ハンバーガーメニュー（PublicMapMenu） */}
        <ScrapbookHeaderLayout
          title={
              <a
                href={import.meta.env.BASE_URL}
                aria-label="まちのスクラップブック本体を開く"
                className="flex items-center gap-2.5"
              >
                <AppIcon className="w-9 h-9" />
                {/* タイトル表示は公開マップ向け（アプリ本体のヘッダーは「まちのスクラップブック」のまま）。
                    リンク先はアプリ本体のまま */}
                <span className="scrapbook-title text-xl font-bold">まちの公開スクラップブック</span>
              </a>
          }
          navigation={<PublicDiscoveryNav current="books" inHeader />}
          actions={
              <PublicMapMenu
                ownerUserid={ownerUserid}
                canCopy={canCopyBook}
                onRequestCopy={() => setCopyRequest((n) => n + 1)}
              />
          }
        />
        {/* 冊子名・ページタイトルはヘッダーの下へ（短く1行） */}
        <div className="flex min-w-0 shrink-0 flex-col gap-2 px-3 py-2 md:flex-row md:items-center md:justify-between md:gap-4">
          {showDirectDetail ? (
            // 直接詳細: 冊子名のみ。所有者のスクラップブック名は小さく添える。
            // 冊子一覧へのリンクは廃止済み（ハンバーガーメニューの
            // 「{userid}さんの公開スクラップブック一覧」が担う）
            <div className="min-w-0">
              <h2 className="scrapbook-title text-lg font-bold break-words">
                {displayBookName ?? `${userid}さんの公開スクラップブック`}
              </h2>
              {displayBookName && (
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="block truncate">{userid}さんの公開スクラップブック</span>
                </p>
              )}
            </div>
          ) : (
            <h2 className="scrapbook-title min-w-0 break-words text-lg font-bold">
              {title}
            </h2>
          )}
          {mapBookKey && mapBookOwner && (
            <a
              className="inline-flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-lg border border-[var(--book-line)] bg-[var(--book-paper)] px-3 text-sm font-semibold text-[var(--book-ink)] hover:border-[var(--book-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--book-accent)]"
              href={`/map/?${new URLSearchParams({ userid: mapBookOwner, book_key: mapBookKey })}`}
              aria-label="この冊子を地図で見る"
            >
              <span aria-hidden="true">🗺️</span>
              地図で見る
            </a>
          )}
        </div>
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
          ) : listItems.length === 0 && !bookMeta ? (
            <div className="flex-1 overflow-y-auto min-h-0 px-3 py-6">
              <p className="text-sm text-slate-500">
                {displayBookName ? `「${displayBookName}」の公開データが見つかりませんでした。` : `ユーザー「${userid}」の公開データが見つかりませんでした。`}
              </p>
            </div>
          ) : (
            <PublicMapDetailView theme={theme} listItems={listItems} bookName={displayBookName} bookDescription={displayBookDescription} isOwnBook={isOwnBook(userid)} copyRequestNonce={copyRequest} />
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
            bookDetail.items === null && !bookDetail.error ? (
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
                theme={theme}
                listItems={bookDetail.items}
                bookName={selectedBook.book}
                bookDescription={selectedBook.description}
                showBack
                onBack={handleBackToList}
                isOwnBook={isOwnBook(selectedBook.userid)}
                copyRequestNonce={copyRequest}
              />
            )
          ) : (
            <div className="flex-1 min-h-0 grid place-items-center">
              <p className="text-sm text-slate-500">読み込み中…</p>
            </div>
          )
        ) : (
          <ExploreBookList
            groups={ratedBookGroups}
            filteredGroups={filteredBookGroups}
            totalItems={totalExplorationItems(bookGroups)}
            filteredTotalItems={filteredTotalItems}
            filtersActive={exploreFiltersActive}
            keyword={exploreKeyword}
            onKeywordChange={setExploreKeyword}
            onResetFilters={resetExploreFilters}
            sort={exploreSort}
            onSortChange={setExploreSort}
            ratedOnly={exploreRatedOnly}
            onRatedOnlyChange={setExploreRatedOnly}
            ratingError={ratingError}
            ratingInFlightKey={ratingInFlightKey}
            onRateBook={handleRateBook}
            onSelectBook={handleSelectBook}
            initialScrollTop={listScroll.current}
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
function PublicMapDetailView({ theme, listItems, showBack = false, onBack = null, bookName = null, bookDescription = null, isOwnBook = false, copyRequestNonce = 0 }) {
  // (ピースG2) フィルタ状態はページローカル（スクラップブックの memoFilters と同じ形状）
  const [memoFilters, setMemoFilters] = useState(DEFAULT_MEMO_FILTERS)
  // フィルタバーの開閉（スクラップブックと同じく初期は閉じ、見出しボタンで開閉する）
  const [filtersOpen, setFiltersOpen] = useState(false)
  const selectedCategoryLabels = normalizeCategoryFilter(memoFilters.catFilter) || []
  const filterSummary = [
    memoFilters.nameFilter && `キーワード「${memoFilters.nameFilter}」`,
    memoFilters.wifi !== 'all' && 'Wi-Fi',
    memoFilters.wiki !== 'all' && 'Wiki',
    memoFilters.power !== 'all' && '電源',
    memoFilters.wheelchair !== 'all' && '車椅子',
    /^(gte[1-4]|eq5)$/.test(memoFilters.rating) && `★${memoFilters.rating.slice(-1)}以上`,
    selectedCategoryLabels.length > 0 && `種別: ${selectedCategoryLabels.join('、')}`,
    Array.isArray(memoFilters.cuisine) && `詳細: ${memoFilters.cuisine.length
      ? memoFilters.cuisine.map(cuisineLabelOf).join('・') : '選択なし'}`,
  ].filter(Boolean).join('・')

  // (Issue #76 第2段階) このスクラップブックを複製する
  const { copyBookMemos } = useMemocho()
  const { create, remove } = useScrapbooks()
  const [copyResult, setCopyResult] = useState(null)

  // (Issue #76 第2段階) この冊子の施設を新しいスクラップブックにコピーする。
  // 成功時 true を返し、失敗・特殊時は copyResult にメッセージを設定して false。
  const performCopy = useCallback((name) => {
    const created = create(name, theme)
    if (!created) {
      setCopyResult({ type: 'error', message: 'ブックの数が上限に達しているため複製できません。' })
      return false
    }
    // (Issue #76) 冊子の作成自体の保存が失敗した場合は複製を進めない
    // （作成された冊子を削除して残さない）
    if (!isScrapbooksLastSaveOk()) {
      remove(created.id)
      setCopyResult({ type: 'error', message: 'スクラップブックへの保存に失敗しました。' })
      return false
    }
    const { added, ok } = copyBookMemos(listItems, created.id)
    if (!ok) {
      // (Issue #76) 保存失敗時は作成した冊子を削除して空の冊子を残さない
      // （永続化できなかった追加は copyBookMemos 側で取り消済み）
      remove(created.id)
      setCopyResult({ type: 'error', message: 'スクラップブックへの保存に失敗しました。' })
      return false
    }
    if (added === 0) {
      // (Issue #76) 追加が 0 件なら作成した冊子は削除する
      remove(created.id)
      setCopyResult({ type: 'warn', message: '追加できる施設がなかったため、冊子は作成しませんでした。' })
      return false
    }
    // 成功: 選択ブックを新しいブックに設定し、スクラップブックへ誘導する準備（次回表示で反映）
    try {
      localStorage.setItem(MEMOCHO_BOOK_FILTER_KEY, created.id)
    } catch {
      // localStorage 不可でもスクラップブックへの誘導は可能（フィルタは次回表示で反映）
    }
    setCopyResult({ type: 'success', message: `「${created.name}」に${added}件を追加しました。` })
    return true
  }, [listItems, copyBookMemos, create, remove, theme])

  // (共通ヘッダー) メニュー「自分のスクラップブックへコピーする」のシグナル
  // （実機指示 2026-12-12）: マウント後にコピー要求シグナルが変わったときだけ
  //   - 自分以外のマップ: 自分のスクラップブックにコピーして
  //     まちのスクラップブック（アプリ本体・?view=memo）を開く
  //   - 自分のマップ: エラーを表示するだけ（コピーしない。所有者判定は
  //     isOwnBook＝ログイン中セッション/最終同期 userid の一致）
  // （マウント時点で既に値がある場合は、別の冊子への遷移で自動起動しない）
  const lastCopyNonceRef = useRef(copyRequestNonce)
  useEffect(() => {
    if (copyRequestNonce === lastCopyNonceRef.current) return
    lastCopyNonceRef.current = copyRequestNonce
    if (isOwnBook) {
      setCopyResult({ type: 'error', message: '自分のマップのためコピーできません。' })
      return
    }
    // 自分以外のマップ: 既定名でコピーし、
    // 成功したらアプリ本体へ遷移する（失敗は copyResult に表示される）
    if (performCopy(bookName ? `${bookName}のコピー` : '公開マップのコピー')) {
      window.location.replace(memoViewUrl())
    }
  }, [copyRequestNonce, isOwnBook, bookName, performCopy])

  // (Issue #76 第2段階) スクラップブック画面（?view=memo）へ誘導。
  // 選択ブックは copyBookMemos 時に localStorage に書き出される
  const openInMemo = () => {
    window.location.replace(memoViewUrl())
  }

  // (ピースG2) 絞り込み: 各条件 AND 結合（スクラップブックと同じロジック）。
  // カード一覧と地図ピンの両方に適用する
  const filtered = useMemo(
    () => applyMemochoFilters(listItems, memoFilters),
    [listItems, memoFilters]
  )
  // 料理の種別チップのファセット（他の条件を適用したアイテムから集計・
  // スクラップブックの CuisineChips と同じ流儀）
  const cuisineFacets = useMemo(
    () => cuisineFacetValues(applyMemochoFilters(listItems, { ...memoFilters, cuisine: '' }), Infinity),
    [listItems, memoFilters]
  )
  const filtersActive = isMemoFilterActive(memoFilters)
  const resetMemoFilters = () => setMemoFilters(DEFAULT_MEMO_FILTERS)

  const { selection, selectedKey, selectFacility, selectPin, selectRow } = useFacilityMapSelection(filtered)

  // (ピースB) リストスクロール連動: パネル最上部に来た行を「選択中」として選択する
  const [collapsed, setCollapsed] = useState(false)
  const listPanelRef = useRef(null)
  const listDrag = useListDragScroll()
  const filteredRef = useRef(filtered)
  filteredRef.current = filtered
  const selectedKeyRef = useRef(selectedKey)
  selectedKeyRef.current = selectedKey
  const rowScrollRequest = useRef(null)
  const ignoredScrollTop = useRef(null)

  const handlePinSelect = useCallback((item) => {
    setCollapsed(false)
    const key = selectPin(item)
    const panel = listPanelRef.current
    if (!key || !panel) return
    const head = document.getElementById(`map-card-${key}`)?.querySelector('.pm-row-head')
    const bounds = panel.getBoundingClientRect()
    const heading = head?.getBoundingClientRect()
    const visible = !collapsed && heading && heading.top >= bounds.top && heading.bottom <= bounds.bottom
    rowScrollRequest.current = { key, reveal: !visible, previousTop: panel.scrollTop }
  }, [selectPin, collapsed])

  const handleRowSelect = (item) => {
    const panel = listPanelRef.current
    const key = memochoKeyOf(item)
    if (panel) {
      const row = document.getElementById(`map-card-${key}`)
      rowScrollRequest.current = {
        key,
        reveal: key !== selectedKey,
        previousTop: panel.scrollTop,
        previousCardTop: row?.getBoundingClientRect().top,
      }
    }
    selectFacility(item, null, { centerOnly: true })
  }

  // 選択の反映後に測り、一覧だけを必要な距離だけ動かす。
  useLayoutEffect(() => {
    const request = rowScrollRequest.current
    rowScrollRequest.current = null
    const panel = listPanelRef.current
    if (!request || !panel) return
    const row = document.getElementById(`map-card-${request.key}`)
    if (!row) return

    const viewport = panel.getBoundingClientRect()
    const card = row.getBoundingClientRect()
    if (request.reveal && selectedKey === request.key) {
      const height = viewport.bottom - viewport.top
      if (height > 0) {
        // 全文が収まらないカードは、見出しと冒頭が見えるところまでに留める。
        const previewHeight = Math.min(height, 72)
        const revealBottom = card.bottom - card.top > height
          ? card.top + previewHeight
          : card.bottom
        // 上にあるカードが閉じても、押した見出しは元の画面位置を保つ。
        const revealHeight = revealBottom - card.top
        const desiredTop = Math.max(
          viewport.top,
          Math.min(request.previousCardTop ?? card.top, viewport.bottom - revealHeight)
        )
        const delta = card.top - desiredTop
        if (delta !== 0) panel.scrollTop += delta
      }
    }
    // 高さの変化で末尾のスクロール位置が補正された場合も、選択を維持する。
    if (panel.scrollTop !== request.previousTop) ignoredScrollTop.current = panel.scrollTop
  }, [selection, selectedKey])

  // (ピースB) スクロール位置から最上行を判定して選択する。
  // 判定: パネル見口中にまだ見えている最初の行（上端から8pxの余裕を持つ）。
  const handleListScroll = useCallback(() => {
    const container = listPanelRef.current
    if (!container) return
    const ignoredPosition = ignoredScrollTop.current
    ignoredScrollTop.current = null
    if (ignoredPosition === container.scrollTop) return
    const containerTop = container.getBoundingClientRect().top
    let topItem = null
    for (const item of filteredRef.current) {
      const el = document.getElementById(`map-card-${memochoKeyOf(item)}`)
      if (!el) continue
      if (el.getBoundingClientRect().bottom - containerTop > 8) {
        topItem = item
        break
      }
    }
    if (!topItem) return
    const topKey = memochoKeyOf(topItem)
    if (topKey === selectedKeyRef.current) return
    selectRow(topItem)
  }, [selectRow])

  // スクロールリスナー（passive）。スクロールイベントはフレーム間隔で発火するため
  // 追加のスロットルは行わず、毎回軽量な DOM 判定のみ行う。
  useEffect(() => {
    const el = listPanelRef.current
    if (!el || typeof el.addEventListener !== 'function') return
    // ホイールの慣性スクロール中も選択を維持。別の入力ならすぐに追随を再開する。
    let wheeling = false
    const startWheel = () => { wheeling = true }
    const resetWheel = () => { wheeling = false }
    const onScroll = () => {
      if (!wheeling) handleListScroll()
    }
    const resetEvents = ['scrollend', 'pointerdown', 'keydown']
    el.addEventListener('wheel', startWheel, { passive: true })
    el.addEventListener('scroll', onScroll, { passive: true })
    for (const event of resetEvents) el.addEventListener(event, resetWheel)
    return () => {
      el.removeEventListener('wheel', startWheel)
      el.removeEventListener('scroll', onScroll)
      for (const event of resetEvents) el.removeEventListener(event, resetWheel)
    }
  }, [handleListScroll])

  // (ピースB) 初期表示では最上行を選択中にする（スクロール追随と同じ状態）。
  // 同じ filtered 配列のままで行をタップして解除した場合は、またたくまに再選択しない。
  const autoSelectedRef = useRef(null)
  useEffect(() => {
    if (filtered.length === 0) return
    if (selectedKey != null) return
    if (autoSelectedRef.current === filtered) return
    autoSelectedRef.current = filtered
    selectRow(filtered[0])
  }, [filtered, selectedKey, selectRow])

  // 地図ピンを出すのは座標を持つアイテムのみ（座標無いものはカードだけ）。
  // (ピースG2) フィルタで除外されたアイテムはピンにも出ない
  const mapItems = useMemo(() => filtered.filter((i) => i.lat != null && i.lon != null), [filtered])
  // (ピースA) 地図を出すときは全面表示＋リストパネルを重ねるレイアウト
  const hasMap = mapItems.length > 0
  const count = filtersActive
    ? `全${listItems.length.toLocaleString()}件中、${filtered.length.toLocaleString()}件を表示`
    : `${listItems.length}件`

  return (
    <main className={`public-map-layout flex min-h-0 flex-1 flex-col${hasMap ? ' relative' : ''}`}>
      {/* 座標を持つアイテムが1件以上あるときだけ地図を表示（全面に広げ、地図の見出し行はCSSで非表示） */}
      {hasMap && (
        <div className="public-map-pane public-map-pane--full shrink-0">
          <CollapsibleResultsMap
            title="公開マップ"
            initiallyOpen
            collapsible={false}
            results={mapItems}
            onMarkerClick={handlePinSelect}
            selection={selection}
            heightStorageKey="mapHeight.publicmap"
            fillHeight
            panSelectionOnlyWhenOffscreen
          />
        </div>
      )}

      <div className={hasMap ? 'pm-window' : 'contents'} data-collapsed={hasMap && collapsed}>
        {hasMap && <FacilityListHandle count={count} collapsed={collapsed} setCollapsed={setCollapsed} />}
      <div id="pm-facilities" ref={listPanelRef} {...listDrag} className={`${hasMap ? 'public-map-list-panel ' : ''}flex-1 overflow-y-auto overscroll-y-contain [overflow-anchor:none] min-h-0 min-w-0 px-3 py-3 space-y-3 [container-type:inline-size]`}>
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
                  スクラップブックで開く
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
        {/* (ピースG2) フィルタバー（スクラップブック画面と同じ構成・部品を再利用）。
            見出しボタンで開閉でき、初期状態は閉じている（スクラップブックと同じ） */}
        {listItems.length > 0 && <div className="scrap-paper px-2 py-1 space-y-2">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className="flex items-center gap-2 min-h-10 w-full text-left text-sm font-medium text-slate-700"
          >
            <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18l-7 8v5l-4 2v-7L3 5z" /></svg>
            <span className="shrink-0">絞り込み <span aria-hidden="true">{filtersOpen ? '▾' : '▸'}</span></span>
            {filterSummary && <span className="min-w-0 text-xs font-normal text-slate-500">{filterSummary}</span>}
          </button>
          {filtersOpen && <>
          {/* 各ブロックを flex-wrap で横に詰める（設備の右の空白に評価・
              種別などが入る）。モバイル幅では折り返して従来どおり縦積みのまま */}
          <div className="flex flex-wrap items-center gap-2">
          <FilterInput
            label={KEYWORD_LABEL}
            value={memoFilters.nameFilter}
            onChange={(e) => setMemoFilters((f) => ({ ...f, nameFilter: e.target.value }))}
            filter="keyword"
            heading={null}
            className="flex-[1_1_14rem]"
            showClearAll={filtersActive}
            onClearAll={resetMemoFilters}
          />
          <WifiPowerRow
            className="flex-[1_1_16rem]"
            wifiValue={memoFilters.wifi}
            onWifiChange={(v) => setMemoFilters((f) => ({ ...f, wifi: v }))}
            powerValue={memoFilters.power}
            onPowerChange={(v) => setMemoFilters((f) => ({ ...f, power: v }))}
            wheelchairValue={memoFilters.wheelchair}
            onWheelchairChange={(v) => setMemoFilters((f) => ({ ...f, wheelchair: v }))}
            wikiValue={memoFilters.wiki}
            onWikiChange={(v) => setMemoFilters((f) => ({ ...f, wiki: v }))}
          />
          {/* 評価と種別詳細は1行にまとめる（幅が足りない画面では
              PairedFilterRow の flex-wrap で折り返す） */}
          <PairedFilterRow className="flex-[1_1_18rem]">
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
            label="詳細"
            multiple
            className="flex-[1_1_14rem]"
            facets={cuisineFacets}
            value={memoFilters.cuisine || ''}
            onChange={(v) => setMemoFilters((prev) => ({ ...prev, cuisine: v }))}
          />
          </div>
          </>}
        </div>}

        {!hasMap && <p className="text-xs text-slate-500">{count}</p>}

        {listItems.length === 0 ? (
          <p className="text-sm text-slate-600">この冊子にはまだ公開されている施設がありません</p>
        ) : filtered.length === 0 ? (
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
          <ul className="public-map-list">
            {filtered.map((item) => (
              <li key={memochoKeyOf(item)}>
                <PublicMapRow
                  item={item}
                  onSelect={handleRowSelect}
                  selected={selectedKey === memochoKeyOf(item)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      </div>
    </main>
  )
}

/**
 * (Issue #74) 探索画面: 全公開冊子のカード一覧＋キーワード検索。
 *
 * - 各カード: 冊子名、説明文（空なら非表示）、所有者（books.php が解決した
 *   OSM 表示名・owner_display_name）、「最終更新者」の概念は廃止済みで
 *   所有者表示に寄せる。施設数（メモ件数）と最終更新日時、評価（平均☆と
 *   件数）も表示する。
 * - 絞り込みはキーワード（冊子の名前・説明文・所有者に部分一致）と
 *   「評価済みのみ」。並び替えは評価順・新しい順・メモ件数順。
 *   施設単位の種別絞り込みは一覧画面では行わない（詳細表示内のフィルタは従来どおり）。
 * - 該当冊子の数と、各冊子に収録されている施設の合計を表示する。
 * - ☆1〜5 のタップで評価を登録できる（未ログインでも OK。匿名トークンは
 *   raterToken.js）。自分の評価は塗り星で示し、同じカードの星を取り直して
 *   変更できる。登録後は平均☆と件数が即座に更新される（ratingOverrides）。
 */
function ExploreBookList({
  groups, filteredGroups, totalItems, filteredTotalItems, filtersActive,
  keyword, onKeywordChange, onResetFilters,
  sort, onSortChange, ratedOnly, onRatedOnlyChange,
  ratingError, ratingInFlightKey, onRateBook,
  onSelectBook, initialScrollTop
}) {
  const scrollRef = useRef(null)
  useLayoutEffect(() => {
    scrollRef.current.scrollTop = initialScrollTop
  }, [initialScrollTop])

  return (
    <main ref={scrollRef} className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3 [container-type:inline-size]">
      {/* フィルタバー（キーワード・並び替え・評価済みのみ） */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-white border border-slate-200 rounded-xl p-3">
        <div className="min-w-0 max-w-lg flex-[1_1_20rem]">
          <FilterInput
            label="冊子名・説明文・所有者で絞り込む"
            value={keyword}
            onChange={(e) => onKeywordChange(e.target.value)}
            filter="keyword"
            heading={null}
            showClearAll={filtersActive}
            onClearAll={onResetFilters}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect
            label="並び順"
            value={sort}
            onChange={(e) => onSortChange(e.target.value)}
            className="w-auto flex-none"
            filter="sort"
            heading={null}
          >
            <option value="none">並び順</option>
            <option value="rating">評価が高い順</option>
            <option value="updated">新しい順</option>
            <option value="memo">メモ件数が多い順</option>
          </FilterSelect>
          <FilterCheckbox
            label="評価済みのみ"
            checked={ratedOnly}
            onChange={onRatedOnlyChange}
          />
        </div>
      </div>

      {/* 評価の登録失敗の案内（成功時は平均☆と件数がカードに即反映される） */}
      {ratingError != null && (
        <p role="alert" className="text-xs text-red-600">評価を登録できませんでした: {ratingError}</p>
      )}

      <p className="text-xs text-slate-500">
        {filtersActive
          ? `公開中の全${groups.length.toLocaleString()}冊子のうち、該当する冊子 ${filteredGroups.length.toLocaleString()}冊（収録施設 合計${filteredTotalItems.toLocaleString()}件）`
          : `公開中の全${groups.length.toLocaleString()}冊子（収録施設 合計${totalItems.toLocaleString()}件）`}
      </p>

      {filteredGroups.length === 0 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center space-y-2">
          <p className="text-sm text-amber-800">該当する冊子はありません。</p>
          <p className="text-sm text-slate-600">施設名やメモは冊子を開いてから検索できます。</p>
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
              <ExploreBookCard
                group={group}
                ratingSubmitting={ratingInFlightKey === group.key}
                onRate={(stars) => onRateBook(group, stars)}
                onSelect={() => onSelectBook(group, scrollRef.current.scrollTop)}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

/**
 * (Issue #74) 探索画面の1冊子のカード。
 * 表紙部分（ボタン）をタップするとその冊子の施設を詳細表示する。
 * 表紙の下に評価行（平均☆と件数＋☆1〜5 の登録ボタン）を置く。
 * 星ボタンは表紙ボタン外の別のボタンなので、ボタンが入れ子にならず、
 * 星のタップで詳細表示に遷移しない。
 */
function ExploreBookCard({ group, onRate, onSelect, ratingSubmitting = false }) {
  return (
    <div
      data-book-theme={bookTheme(group.theme)}
      className="book-cover w-full text-left flex flex-col overflow-hidden rounded-r-xl rounded-l-md bg-amber-50 border border-amber-200/80 shadow-[2px_2px_0_0_rgba(180,140,60,0.18),4px_4px_0_0_rgba(180,140,60,0.10)] transition hover:border-amber-400 hover:shadow-[2px_2px_0_0_rgba(180,140,60,0.30),4px_4px_0_0_rgba(180,140,60,0.16)]"
    >
      {/* 表紙（タップで詳細表示） */}
      <div className="w-full flex overflow-hidden flex-1">
        {/* 背表紙（リング綴じ） */}
        <span aria-hidden="true" className="relative w-4 shrink-0 bg-gradient-to-b from-primary-500 to-primary-700">
          <span className="absolute left-1/2 top-3 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-50 shadow-inner" />
          <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-50 shadow-inner" />
          <span className="absolute bottom-3 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-50 shadow-inner" />
        </span>
        {/* 表紙の本文 */}
        <div className="min-w-0 flex-1 space-y-1 px-3 py-3">
          <button type="button" onClick={onSelect} className="group block w-full cursor-pointer space-y-1 text-left">
          <span className="flex items-start justify-between gap-2">
            <span className="text-base font-bold leading-snug text-slate-800 break-words group-hover:underline">
              {group.book ?? '冊子なし'}
            </span>
            <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-amber-200">
              {group.count.toLocaleString()}件
            </span>
          </span>
          {group.description && (
            <span className="block text-xs text-slate-600 whitespace-pre-line break-words">{markdownExcerpt(group.description)}</span>
          )}
          </button>
          <span className="block text-sm text-slate-700 break-words">
            <span className="mr-1.5">作者</span>
            {group.userid ? (
              <a href={`?userid=${encodeURIComponent(group.userid)}`}
                className="font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-950">
                {group.userid}
              </a>
            ) : <span>不明</span>}
          </span>
          <span className="block text-xs text-slate-400">
            <span className="text-slate-400">最終更新</span>
            <span className="ml-1">{formatUpdatedAt(group.lastUpdatedAt)}</span>
          </span>
        </div>
      </div>
      {/* 評価行（平均☆と件数＋ ☆1〜5 の登録ボタン） */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-t border-amber-200/80 bg-white/60">
        <span className="text-xs text-slate-500 shrink-0">
          {group.ratingCount > 0 && group.ratingAvg != null
            ? <>☆{formatRatingAverage(group.ratingAvg)}（{group.ratingCount.toLocaleString()}件）</>
            : '未評価'}
        </span>
        <BookRatingStars
          myRating={group.myRating}
          disabled={ratingSubmitting || !group.userid}
          onRate={onRate}
        />
      </div>
    </div>
  )
}

/**
 * 冊子カードの評価ボタン（☆1〜5）。押した星まで★（塗り）で、自分の評価は
 * aria-pressed で示す。同じ星を再タップしても変更として登録される
 * （サーバーは同一評価者の再評価を上書き・解除は不支持）。
 */
function BookRatingStars({ myRating, disabled, onRate }) {
  return (
    <span role="group" aria-label="この冊子を評価" className="ml-auto flex items-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={disabled}
          aria-label={`☆${n}つ星で評価`}
          aria-pressed={myRating === n}
          onClick={() => onRate(n)}
          className={`min-h-[32px] min-w-[28px] text-base leading-none p-0.5 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${
            myRating != null && n <= myRating ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'
          }`}
        >
          {myRating != null && n <= myRating ? '★' : '☆'}
        </button>
      ))}
    </span>
  )
}

/** 評価の平均値を表示用の形にする（小数第2位まで・末尾の0は落とす。例 4 / 3.67）。 */
function formatRatingAverage(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return String(Math.round(value * 100) / 100)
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
 * 公開マップのリスト行1件（ピースB）: コンパクト行＋選択時のみ詳細展開。
 *
 * - コンパクト部分（常時表示）: 施設アイコン・施設名・種別・評価・メモ要約（1行省略）。
 *   タップでその行を選択/解除する（選択は地図のピンと連動する）。
 * - 詳細部分: 選択された行だけが表示される（高さアニメーションは
 *   publicMapLayout.css の .pm-row-details が grid-template-rows で平滑化）。
 *   メモ全文・ブック・住所/電話/Web/営業時間・「施設情報」折りたたみ。
 *   非選択行でも詳細は DOM に残るが CSS で隠れる（アニメーションのため）。
 * - 「スクラップブックに追加」「スクラップブックから削除」ボタンはどちらも
 *   置かない（追加・削除とも公開マップには置かない。実機指示 2026-12-12）。
 * - 編集操作（メモ編集・評価変更）は無い。
 * - カードDOMの id は map-card-<key>（ピンタップ時のスクロール先）。
 */
function PublicMapRow({ item, onSelect, selected = false }) {
  const key = memochoKeyOf(item)
  const tags = item.tags || {}
  const rating = Number.isInteger(item.rating) ? item.rating : 0
  const memo = item.memo || ''
  const typeLabel = facilityTypeLabel(item)
  const iconUrl = facilityIconUrl(getFacilityIcon(tags))
  const address = formatAddress(tags)
  const phone = tags.phone || tags['contact:phone'] || ''
  const websiteUrl = safeWebsite(tags)
  const openingHours = formatOpeningHoursJa(tags.opening_hours)
  const infoItems = keyInfoFor(item).items

  const [detailsOpen, setDetailsOpen] = useState(false)

  return (
    <div
      id={`map-card-${key}`}
      className={`scrap-card pm-row relative bg-[#fffdf7] border rounded-md shadow-[2px_3px_0_rgba(160,130,80,0.16)] overflow-hidden transition-transform ${
        selected ? 'facility-card--selected pm-row--selected' : 'border-[#eadfc6]'
      }`}
    >
      {/* コンパクト見出し（常時表示）: タップでこの行を選択/解除 */}
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => onSelect(item)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect(item)
          }
        }}
        className="pm-row-head flex cursor-pointer items-center gap-1.5 px-3 py-2"
      >
        <img src={iconUrl} alt="" aria-hidden="true" loading="lazy" className="h-6 w-6 shrink-0" />
        <span className="min-w-0 truncate text-sm font-bold text-slate-800">{item.name}</span>
        {rating > 0 && (
          <span className="shrink-0 text-xs leading-none text-amber-500" aria-label={`評価 ${rating} / 5`}>
            {'★'.repeat(rating)}
            {'☆'.repeat(5 - rating)}
          </span>
        )}
        {typeLabel && typeLabel !== item.name && (
          <span className="ml-auto max-w-[45%] shrink-0 truncate rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800" title={typeLabel}>
            {typeLabel}
          </span>
        )}
      </div>
      {/* メモ要約（1行省略）: 非選択時のみ。選択時は詳細に全文が出るため出さない */}
      {memo !== '' && !selected && (
        <p className="truncate px-3 pb-2 text-xs text-slate-500">{memo}</p>
      )}
      {/* 詳細部分: 選択された行だけ開く（表示切替と同じ描画で一覧の位置を補正） */}
      <div
        className={`pm-row-details${selected ? ' pm-row-details--open' : ''}`}
        aria-hidden={!selected}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-1 border-t border-[#eadfc6] px-3 py-2">
            {memo !== '' && (
              <p className="whitespace-pre-line break-words text-xs text-slate-600">
                <span className="text-slate-400">メモ</span>
                <span className="ml-1">{memo}</span>
              </p>
            )}
            {item.book && (
              <p className="break-words text-xs text-slate-600">
                <span className="text-slate-400">ブック</span>
                <span className="ml-1">{item.book}</span>
              </p>
            )}
            {address && (
              <p className="break-words text-xs text-slate-600">
                <span className="text-slate-400">住所</span>
                <span className="ml-1">📍 {address}</span>
              </p>
            )}
            {phone && (
              <p className="text-xs text-slate-600">
                <a href={`tel:${phone}`} className="text-primary-600">
                  <span className="text-slate-400">電話</span>
                  <span> 📞 {phone}</span>
                </a>
              </p>
            )}
            {websiteUrl && (
              <p className="text-xs text-slate-600">
                <a href={websiteUrl} target="_blank" rel="noreferrer" className="break-all text-primary-600">
                  <span className="text-slate-400">Web</span>
                  <span> 🌐 {websiteUrl}</span>
                </a>
              </p>
            )}
            {openingHours && (
              <p className="whitespace-pre-line break-words text-xs text-slate-600">
                <span className="text-slate-400">営業時間</span>
                <span className="ml-1">{openingHours}</span>
              </p>
            )}
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="flex min-h-7 items-center gap-1 text-xs font-medium text-slate-600"
            >
              <span aria-hidden="true">{detailsOpen ? '▼' : '▶'}</span>
              施設情報
            </button>
            {detailsOpen && infoItems.length > 0 && (
              <ul className="space-y-1">
                {infoItems.map((it) => (
                  <li key={it.key} className="break-words text-xs text-slate-600">
                    {it.text}
                  </li>
                ))}
              </ul>
            )}
            {/* 追加・削除ボタンは置かない（実機指示 2026-12-12） */}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * (共通ヘッダー) 公開マップのハンバーガーメニュー。
 *
 * アプリ本体の HeaderMenu と同じ形（☰ ボタン＋role="menu" のドロップダウン、
 * メニュー外タップで閉じる）だが、公開マップ向けの内容:
 *   - {userid}さんの公開スクラップブック一覧   そのアカウントの公開冊子一覧（?userid=○○）
 *   - 自分のスクラップブックへコピーする
 *       自分以外のマップ: 自分のスクラップブックにコピーして
 *       まちのスクラップブック（アプリ本体）を開く
 *       自分のマップ: エラーを表示する（コピーしない）
 *   - まちのスクラップブックを開く   アプリ本体（BASE_URL）
 *   - 使い方マニュアル / プライバシーポリシー（AboutPanel と同じ静的ページ）
 *
 * 「公開マップ一覧」は対象冊子の所有者が分かる場合のみ、「コピー」は
 * 冊子詳細表示中は常に表示する（自分のマップでも項目は出す。押下時は
 * エラーになる。実機指示 2026-12-12）。
 * 項目は1行表示（whitespace-nowrap）、メニュー幅は内容に合わせる（w-max）。
 * 長いユーザー名でも画面幅を超える場合は横スクロールで対応する。
 */
export function PublicMapMenu({ ownerUserid, canCopy, onRequestCopy }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef(null)

  const closeMenu = () => setMenuOpen(false)

  // メニュー外をタップしたら閉じる（HeaderMenu と同じ方式）
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) closeMenu()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  // 項目は1行表示（長いユーザー名でも改行しない）。メニュー全体は
  // 内容に合わせる幅（w-max）＋はみ出す場合は横スクロールで対応する
  const itemClass = 'w-full min-h-[44px] px-3 py-2 flex flex-col items-start gap-0.5 text-left text-sm whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-50'

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-label="メニュー"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
        className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
          <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>

      {menuOpen && (
        <div
          role="menu"
          aria-label="メニュー"
          className="absolute right-0 top-full mt-1.5 w-max min-w-56 max-w-[calc(100vw-2rem)] overflow-x-auto overflow-y-hidden z-40 bg-white border border-slate-200 rounded-xl shadow-lg"
        >
          {(ownerUserid || canCopy) && (
            <>
              <p aria-hidden="true" className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-400">この公開マップ</p>
              {ownerUserid && (
                <a
                  role="menuitem"
                  href={`/scrapbooks/?userid=${encodeURIComponent(ownerUserid)}`}
                  onClick={closeMenu}
                  className={itemClass}
                >
                  {ownerUserid}さんの公開スクラップブック一覧
                </a>
              )}
              {canCopy && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { closeMenu(); onRequestCopy() }}
                  className={itemClass}
                  title="このマップを自分のスクラップブックにコピーして開きます（自分のマップはコピーできません）"
                >
                  📋 自分のスクラップブックへコピーする
                </button>
              )}
            </>
          )}
          <p aria-hidden="true" className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 border-t border-slate-100 mt-0.5">まちのスクラップブック</p>
          <a role="menuitem" href={import.meta.env.BASE_URL} onClick={closeMenu} className={itemClass}>
            📔 まちのスクラップブックを開く
          </a>
          <a role="menuitem" href="/manual/" onClick={closeMenu} className={itemClass}>
            📖 使い方マニュアル
          </a>
          <a role="menuitem" href="/privacy/" onClick={closeMenu} className={itemClass}>
            プライバシーポリシー
          </a>
        </div>
      )}
    </div>
  )
}
