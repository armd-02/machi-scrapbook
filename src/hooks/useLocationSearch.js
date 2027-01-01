import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useApp } from '../context/AppContext'
import { CATEGORIES, CUISINES, getPurposeOfCategory } from '../data/categories'
import { splitCompoundSearch, compoundCriteria, shouldResolveCompoundPlaceFirst } from '../utils/compoundSearch'
import { useSearch } from './useSearch'
import { buildSearchCriteria } from '../utils/searchCriteria'
import { boundsToBbox, isValidBbox } from '../utils/searchBbox'
import { GEOCODE_CANDIDATE_LIMIT, checkBboxSize, geocodeCandidates, isBboxTooLarge, isMunicipalityCandidate, mergeGeocodeCandidates, searchAreaFromGeocode, searchAreaAroundGeocode, sortCandidatesByDistance, viewboxAround, overpassNameSearch, displayNameWithOperator, geocodeCandidateKindLabel } from '../utils/geo'
import { matchNearbyCandidates } from '../utils/nearbyCandidates'
import { loadStationFile, stationFileToCandidates, matchStationCandidates, matchStationCandidatesExact, combineSuggestCandidates, unifySuggestCandidates, withStationRegion } from '../utils/stationCandidates'
import { useNearbyPlaceCandidates } from './useNearbyPlaceCandidates'
import { loadMunicipalities, matchMunicipalities, exactMatchMunicipalities, municipalityToCandidate, attachMunicipalityCenter } from '../utils/municipalities'
import { loadPlaceHistory, rememberPlace, removePlaceHistory, historyEntryToBbox } from '../utils/placeHistory'
import { MAP_HEIGHT_STORAGE_KEY_MOBILE } from './useDraggableHeight'
import { useMapHeight } from './useMapHeight'

/**
 * (#59/#63) モバイル「場所の指定」ブロックの状態・ハンドラーを管理するフック。
 *
 * 検索タブ（MobileSearchTab）とその他タブ（MobileOtherTab）の両方で同じ
 * 場所指定ブロック（地名・施設で探す／都道府県で探す／地図で検索、トップ地図、
 * 種別タイル、検索ボタン、検証エラー表示）を共用できるように、状態とハンドラーを
 * ここに集中する。各タブは独立したインスタンス（useState はタブごとに別）で、
 * 検索実行時は共通の appState（bbox・results 等）に反映される。
 *
 * 地図インスタンスは MapView が生成する（onMapCreated 経由で mapRef に保持）。
 * 地図の現在表示範囲を読む readMapBounds / mapBbox / handleMapResize /
 * moveend・zoomend リスナーは mapRef.current を使う（getMapInstance の代替）。
 */
export function useLocationSearch(idPrefix = 'search') {
  const { state, dispatch } = useApp()
  const { search } = useSearch()
  const { searchSource, searchMode, bbox, bboxSource, selectedMunicipality } = state
  const [boundsVersion, setBoundsVersion] = useState(0)

  // (#63) 地図インスタンスは MapView が生成し、onMapCreated 経由で mapRef に保持する。
  // readMapBounds / mapBbox / handleMapResize / moveend・zoomend が mapRef.current を使う
  // （getMapInstance の代替）。フックの冒頭で宣言する（後続の mapBbox IIFE が使う）
  const mapRef = useRef(null)

  // (#63) 場所指定（クイックトップの地名入力）。親コンポーネントがview切替に
  // 関係なく同じインスタンスを維持するため、入力状態はこのコンポーネントが保持する
  const [placeQuery, setPlaceQuery] = useState('')
  const [placeFocused, setPlaceFocused] = useState(false)
  const [placeHistory, setPlaceHistory] = useState(loadPlaceHistory)
  const [searchError, setSearchError] = useState(null)
  // 検索エリアとして設定した場所の表示名（成功フィードバック用）
  const [areaName, setAreaName] = useState(null)
  // 確定した場所の種別表示（selectedPlaceKind）は廃止: 「どこあたりの場所？」
  // ラベル横の种別チップは入力欄側の表示と重複するため削除した
  // （design-fix-remove-labels）。履歴には kind を保存する経路は残す
  const [confirmedPlaceLabel, setConfirmedPlaceLabel] = useState(null)
  // 「検索する」で geocode → 検索エリア設定に成功したか。true の場合、
  // 場所入力欄を緑色で表示する。入力内容の編集やエラー時は解除される
  const [placeAreaSet, setPlaceAreaSet] = useState(false)
  // (top) 選択中の目的タイル（QUICK_TILES の要素）。タップで選択だけを行い、
  // 別のタイルを押すと選択が移る（同時に選べるのは1つだけ）。
  // 施設検索はタイル下の「検索する」ボタンで実行される
  const [selectedTile, setSelectedTile] = useState(null)
  const [selectedTemplate, setSelectedTemplate] = useState(null)

  // (top) 「場所の指定」セクションのタブ選択:
  // 'place'（地名・施設で探す）/ 'municipality'（都道府県で探す）/ 'mapArea'（地図で検索）。既定は「地名・施設で探す」
  const [topAreaTab, setTopAreaTab] = useState('place')
  // (#xx) 場所未設定エラー時の「地名・施設で探す」入力欄へのスクロール・枠強調。
  // scrollToLocation はカウント（1回の押下ごとに増やす）。locationFlash は入力欄の
  // 赤いリング・背景色を付けるかどうか（約2.5秒で自動的に元へ戻る）
  const [scrollToLocation, setScrollToLocation] = useState(0)
  const [locationFlash, setLocationFlash] = useState(false)

  // (top) 地名入力のサジェスト: 入力欄の下に表示する候補（自治体候補＋
  // Overpass 周辺キャッシュの端末内照合。入力中の Nominatim 問い合わせは行わない）
  const [suggestCandidates, setSuggestCandidates] = useState([])
  // 「場所検索」実行中（明示的な Nominatim ジオコード）。地名入力欄右端の
  // スピナー表示に使う（入力欄自体は無効化しない）。「場所検索」ボタンの
  // 無効化・Enter のガードにも使う
  const [geocoding, setGeocoding] = useState(false)
  // (top) 「現在地付近」ボタン（地名入力欄の右・「場所検索」ボタンの隣）:
  // 現在位置の取得中。取得中はボタンを無効化し、ボタン内にスピナーを表示
  const [locating, setLocating] = useState(false)
  // (top) 自治体サジェスト候補（municipalities.json からローカル計算）。Nominatim の
  // 順位に左右されず、自治体名を確実に選べるようにするため Nominatim 候補より
  // 前に表示する（ローカル計算なので即座に出る）。QuickTopIntro 渡しの候補は
  // [...muniSuggest, ...suggestCandidates] の順で組み立てる
  const [muniSuggest, setMuniSuggest] = useState([])
  // (top) サジェストの並び替えに使う現在地のスナップショット。入力（キー
  // ストローク）の時点と、空の一覧へ後着データで候補を作った時点でだけ更新
  // する。表示中の一覧は、位置情報が後から確定しても並び替えない
  // （表示中のサジェストは次の入力まで固定する。ユーザー指示 2026-12-07）
  const [suggestCenter, setSuggestCenter] = useState(null)
  // 表示中のサジェスト件数の ref（毎レンダー後に同期）。後着データの
  // エフェクトが「表示中かどうか」を判定するために使う。依存配列に候補の
  // state 自体を入れると、空配列の再セットでエフェクトが自己再実行して
  // 無限ループになるため、ref 経由で読む
  const suggestCountsRef = useRef({ muni: 0, sugg: 0 })
  useEffect(() => {
    suggestCountsRef.current = { muni: muniSuggest.length, sugg: suggestCandidates.length }
  })
  // (top) 自治体データ（municipalities.json）。トップ表示時に読み込む
  const [municipalities, setMunicipalities] = useState([])

  // 周辺地名候補（地区・大きな公園）。地名入力欄のフォーカス時に現在位置
  // から5km圏内を Overpass で1回取得してキャッシュし、入力中の端末内照合に
  // 使う。位置情報が拒否された場合は空配列（自治体候補のみで動作）。
  // 駅・路面電車・ケーブルカーの候補は全国駅ファイル（stations.json）から取る
  const nearby = useNearbyPlaceCandidates()

  // 全国駅ファイルの候補（stations.json。トップ表示時に1回だけ読み込む・
  // モジュールキャッシュで再読み込みを防ぐ）。読み込み失敗時はエラー表示
  // （stationLoadFailed）し駅候補は出さない（無言で空に落とさない・
  // 再試行はページ再読み込みのみ）
  const [stations, setStations] = useState([])
  const [stationLoadFailed, setStationLoadFailed] = useState(false)
  // 駅ファイル読み込み失敗メッセージ（トップ・フォーム両方の場所入力まわりに
  // 表示する。駅候補は出さない・再試行はページ再読み込みのみ）
  const stationError = stationLoadFailed
    ? '駅データの読み込みに失敗しました。駅候補は表示されません（ページを再読み込みしてください）。'
    : null
  // stations への反映は1回だけ（トップ↔フォームのview切替で effect が
  // 再実行されても同じ Promise が返るので状態の書き換えを1回に抑える）
  const stationsLoadedRef = useRef(false)

  // 地名入力欄フォーカス時: 周辺候補の現在位置取得・Overpass キャッシュ
  // （nearby.request）。駅ファイルはトップ表示時に読み込むためここではしない
  const handlePlaceFocus = useCallback(() => {
    setPlaceFocused(true)
    nearby.request()
  }, [nearby.request])
  const handlePlaceBlur = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setPlaceFocused(false)
  }

  // (top) トップ表示時に自治体データと全国駅ファイルを読み込む。
  // 両方ともモジュールキャッシュで二重取得しない（loadMunicipalities は
  // 失敗時も空配列を返すため catch は不要）。駅ファイルは失敗時に Error で
  // reject するため catch でエラー表示する（駅候補は出さない・再試行しない）。
  // 状態への反映は view 切替後に解決しても行う（フォーム表示の場所入力も
  // 自治体候補・駅候補の両方を使うため cancelled 判定を付けない）。駅ファイルの
  // 反映は stationsLoadedRef で1回に抑え、自治体データはモジュールキャッシュが
  // 同じ配列参照を返すため React が更新をスキップして冪等になる
  useEffect(() => {
    loadMunicipalities().then((list) => setMunicipalities(list))
    loadStationFile()
      .then((rows) => {
        if (stationsLoadedRef.current) return
        stationsLoadedRef.current = true
        setStations(stationFileToCandidates(rows))
      })
      .catch(() => setStationLoadFailed(true))
  }, [])

  // 自治体データが後から読み込み完了した場合に、現在の入力値で自治体候補を
  // 再計算する（データより先にユーザーが入力したケースに対応。フォーム表示の
  // 場所入力も自治体候補を使うためトップ表示に限定しない）。検索エリアが
  // 設定済みならスキップする（入力欄には選択した候補の displayName が入っていて
  // ユーザーの入力ではないため・view 切替で設定済みエリアのリストが再出現しない）
  useEffect(() => {
    if (placeAreaSet) return
    // 表示中のサジェストは次の入力まで固定する: 候補が表示されていれば、
    // 後から読み込めた自治体データでは差し替えない（次に入力した時点で
    // handlePlaceQueryChange が最新のデータで再計算する）
    if (suggestCountsRef.current.muni > 0 || suggestCountsRef.current.sugg > 0) return
    const q = placeQuery.trim()
    setMuniSuggest(q.length >= 1
      ? matchMunicipalities(municipalities, q).map(municipalityToCandidate)
      : [])
  }, [municipalities, placeAreaSet])

  // (top) 周辺キャッシュが取得完了（フォーカス→Overpass取得→完了）したとき
  // に、現在の入力値で周辺候補を再導出する（取得中にすでに文字が入力されて
  // いたケースに対応）
  useEffect(() => {
    const q = placeQuery.trim()
    if (!q) return
    // 検索エリアが設定済みなら再導出しない（候補選択の瞬間に通信中だった
    // 周辺候補の結果が後から届いても、候補リストを再表示させない）。入力が
    // 編集されると placeAreaSet がクリアされるので、その後はリストが再表示
    // される
    if (placeAreaSet) return
    // 表示中のサジェストは次の入力まで固定する（ユーザー指示 2026-12-07）:
    // 候補が表示されていれば、後から届いた駅ファイル・周辺候補・位置情報
    // では差し替えない。何も表示されていないときだけ、届いたデータで
    // 一覧を作る（データより先に入力したケースへの対応はこの範囲で維持）
    if (suggestCountsRef.current.muni > 0 || suggestCountsRef.current.sugg > 0) return
    // 駅ファイルが後から読み込み完了した場合もここで再導出される
    setSuggestCandidates(
      combineSuggestCandidates(
        matchStationCandidates(stations, q),
        matchNearbyCandidates(nearby.candidates, q),
        nearby.center
      )
    )
    setSuggestCenter(nearby.center)
  }, [stations, nearby.candidates, nearby.center, placeQuery, placeAreaSet])

  // 場所未設定エラーのたびに入力欄へスクロールし、枠を一時的に強調する。
  useEffect(() => {
    if (scrollToLocation === 0) return
    const el = document.getElementById(`quick-place-input-${idPrefix}`)
    if (!el) return
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    setLocationFlash(true)
    const t = setTimeout(() => setLocationFlash(false), 2500)
    return () => clearTimeout(t)
  }, [scrollToLocation])

  // (top) 「場所検索」で候補が複数（2件以上）だったときの選択待ち候補。
  // 入力欄の下に「候補が複数あります。選んでください。」の案内付きで表示され、
  // 候補タップで検索エリアが設定される。施設検索は実行されない
  const [pendingCandidates, setPendingCandidates] = useState(null)
  // (top) 検索エリアが設定された地名（trim 済み入力値）。同じ名前で
  // 「場所検索」を再度押したときは、geocode せず設定済みエリアを再利用する
  // （複数候補の提示→選択→再度「場所検索」の流れで、提示がループしないように）
  const [areaSetQuery, setAreaSetQuery] = useState(null)
  const [confirmedCompound, setConfirmedCompound] = useState(null)

  const confirmPlace = ({ query, displayName, bbox, remember = true, placeLabel = query || displayName, kind = null, compound = null }) => {
    dispatch({ type: 'SET_BBOX', payload: bbox })
    setAreaName(displayName)
    setConfirmedPlaceLabel(placeLabel.split(/[,，]/, 1)[0].trim())
    setPlaceAreaSet(true)
    setPlaceQuery(displayName)
    setAreaSetQuery(displayName)
    setConfirmedCompound(compound)
    setSearchError(null)
    setSuggestCandidates([])
    setMuniSuggest([])
    setPendingCandidates(null)
    // 「現在地付近」は場所履歴に記録しない（remember: false）。押下時点に
    // 依存する範囲を履歴から再利用すると古い範囲が適用されるため
    if (remember) {
      setPlaceHistory(rememberPlace(placeHistory, { query, displayName, bbox, kind }))
    }
  }

  // (top) 「現在地付近」ボタン（アイコンのみ、地名入力欄の右）:
  // 既存の現在位置取得機構（nearby.awaitPosition — サジェストや geocode の
  // viewbox 付けと同一の Promise 共有・タイムアウト保証・再試行挙動）で
  // 現在位置を取得し、その位置を確定した場所として設定する（表示名
  // 「現在地付近（緯度, 経度）」、座標は小数5桁）。以前に確定した場所が
  // あれば上書きする。
  // 検索範囲は当該点中心の around 半径 1.0km（現在地は自治体以外の点状場所）。
  // 2段階検索で上限以下なら 2.0km まで広がる（useSearch 側）。
  // 位置情報が取得できない・拒否された場合は入力欄の下にエラーを提示
  // （searchError の既存の流儀）。施設検索は実行しない（「指定した場所と
  // 種別で検索」押下時まで待たせる）
  const handleUseCurrentLocation = async () => {
    if (state.status === 'loading' || locating) return
    setLocating(true)
    setSearchError(null)
    try {
      const pos = await nearby.awaitPosition()
      if (!pos) {
        setSearchError(
          '現在位置を取得できませんでした。\nブラウザの設定で位置情報の利用を許可してから、ボタンをもう一度押してください。'
        )
        return
      }
      // around 半径 1.0km の検索エリア（bbox.around メタデータ付き）に
      // source: 'geocode' を付ける: 「確定した場所」の扱いをする
      // （resolveSearchBbox の確定優先・MapView の fitBounds・BBOXオーバーレイ・
      // AreaCard の「確定した場所の範囲で検索されます」表示・フォーム側の
      // 「この範囲で検索」ラベルが bboxSource: geocode をキーにしている）
      const bbox = { ...searchAreaAroundGeocode({ lat: pos.lat, lon: pos.lon }), source: 'geocode' }
      const displayName = `現在地付近（${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)}）`
      confirmPlace({ query: '現在地付近', displayName, bbox, remember: false })
    } finally {
      setLocating(false)
    }
  }

  // (top) 目的タイル → 検索条件（handleTopSearch と自治体セクションへの引き継ぎで共用）
  const tileConditions = (tile) => (tile.purpose
    ? { category: '', cuisine: '', keyword: '', purpose: tile.purpose }
    : { category: tile.category, cuisine: '', keyword: '', purpose: '' })

  // 通常の検索とサンプル検索で共用する。サンプルは選択直後の範囲・条件を渡す。
  // (#xx) options.allFacilities: 種別で絞らず全種別詳細対象のPOIを取得する
  // （「その他」タブ「この場所の施設を取得」。種別タイルを持たないため
  //  ②の種別検証をスキップし、条件は空にする。場所検証・上限/エラー時の
  //  挙動は同じ本体経由で既存検索と同一）
  const runTopSearch = (selection, areaBbox, sample = null, options = {}) => {
    const { allFacilities = false } = options
    if (state.status === 'loading') return

    // 検索ごとに、その検索方法で確定した範囲だけを使い前回範囲を引き継がない。
    // 場所側検索（handleTopSearch / handleFetchAll / サンプル）が使うのは
    // 場所確定（地名検索・候補タップ・都道府県で探す・現在地）で確定した範囲。
    // 地図検索で残されたbbox（bboxSource 'search'）は場所確定済みの範囲ではない
    // ので「場所未設定」として場所指定を促す（バグ修正: 地図検索の後、場所側
    // 検索が前回の地図検索範囲を使う不具合）。
    // 「都道府県で探す」のbboxは素のBBOX（source 'search'）なので、
    // 選択中の自治体のbboxと一致する場合のみ確定済みとみなす。
    const isPlaceConfirmedArea = areaBbox && isValidBbox(areaBbox) && (
      areaBbox.source === 'geocode' || areaBbox.source === 'municipality' ||
      bboxSource === 'geocode' || bboxSource === 'municipality' ||
      (!!state.selectedMunicipality && !!state.selectedMunicipality.bbox &&
        isValidBbox(state.selectedMunicipality.bbox) &&
        state.selectedMunicipality.bbox.south === areaBbox.south &&
        state.selectedMunicipality.bbox.west === areaBbox.west &&
        state.selectedMunicipality.bbox.north === areaBbox.north &&
        state.selectedMunicipality.bbox.east === areaBbox.east)
    )

    if (!isPlaceConfirmedArea) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        // 文の区切りで改行（\n）。表示側は whitespace-pre-line で改行を保持する
        payload: '場所がまだ設定されていません。\n地名・駅名を入力して候補を選ぶか「さらに検索」を押すか、\n「都道府県で探す」で自治体を選択してください。',
        errorType: 'validation',
        errorKind: 'location'
      })
      // 場所未設定エラー: 「地名・施設で探す」タブへ切り替え、入力欄へスクロールして強調する
      setTopAreaTab('place')
      setPlaceFocused(false)
      setScrollToLocation((n) => n + 1)
      return
    }

    // ② 種別（目的タイル）が未選択（全種別取得（allFacilities）では種別を要求しない）
    if (!selection && !allFacilities) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        payload: '種別を選んでください。\n目的タイルか検索サンプルを1つ選んでください。',
        errorType: 'validation',
        errorKind: 'category'
      })
      return
    }

    // ③ 施設検索（旧タイル即検索と同じ方式: 更新後の状態スナップショット
    //    → buildSearchCriteria → search）
    // (#xx) 全種別取得時は条件を空にする（buildSearchCriteria → buildSimpleQuery の
    // カテゴリ・目的とも未指定分岐 = POI対象タグの全種別詳細対象になる）
    const conditions = allFacilities
      ? { category: '', cuisine: '', keyword: '', purpose: '' }
      : tileConditions(selection)

    // 地図モードで検索する。自治体モード等なら先に地図モードへ切替
    // （目的タイル・フォーム経由のいずれの流れでも地図モードで検索する既存設計を維持）
    if (state.searchSource !== 'map') {
      dispatch({ type: 'SET_SEARCH_SOURCE', payload: 'map' })
    }
    if (searchMode !== 'simple') dispatch({ type: 'SET_SEARCH_MODE', payload: 'simple' })
    dispatch({ type: 'SET_SIMPLE_SEARCH', payload: conditions })

    // stale-state競合を避けるため、更新後の状態からスナップショットを構築 (#47)。
    // トップでは地図の表示範囲ではなく、指定された検索エリアを使う。
    const next = {
      ...state,
      searchSource: 'map',
      searchMode: 'simple',
      simpleSearch: { ...state.simpleSearch, ...conditions }
    }
    const criteria = buildSearchCriteria(next, {
      bboxOverride: areaBbox,
      // 全種別取得時は selection が null なので車椅子条件も付けない
      wheelchairOnly: selection ? selection.wheelchairOnly : false,
    })
    // criteria が ok でない場合、壊れた criteria を search() に渡さない
    // （渡すと useSearch 側の検証エラーが発火し、通信エラーとして表示される）。
    // 代わりに criteria 自身の message / suggestion をエラー表示する。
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
    search({ ...criteria, sample, placeLabel: sample?.place ?? (placeAreaSet ? confirmedPlaceLabel : null) })
  }

  const compoundChoices = useMemo(() => idPrefix === 'search'
    ? splitCompoundSearch(placeQuery, stations, municipalities)
    : null, [idPrefix, placeQuery, stations, municipalities])
  const resolvePlaceFirst = shouldResolveCompoundPlaceFirst(compoundChoices)

  const confirmCompoundPlace = (target) => {
    const category = CATEGORIES.find(({ label }) => label === target.term)
    const cuisine = CUISINES.find(({ label }) => label === target.term)
    const purpose = getPurposeOfCategory(category?.id ?? (cuisine ? 'food_drink' : null))
    if (purpose) {
      const source = isMunicipalityCandidate(target) ? 'municipality' : 'geocode'
      confirmPlace({
        query: target.place,
        displayName: displayNameWithOperator(target) || target.place,
        placeLabel: target.place,
        bbox: attachMunicipalityCenter({ ...areaForCandidate(target), source }, target),
        kind: geocodeCandidateKindLabel(target),
      })
      handleTileSelect({ id: purpose, purpose })
      return
    }
    confirmPlace({
      displayName: placeQuery.trim(),
      placeLabel: target.place,
      bbox: compoundCriteria(target).bbox,
      remember: false,
      compound: target,
    })
    setSelectedTemplate(null)
    setSelectedTile(null)
  }

  const searchCompound = (target) => {
    if (state.status === 'loading') return
    dispatch({ type: 'SET_SEARCH_SOURCE', payload: 'map' })
    dispatch({ type: 'SET_SEARCH_MODE', payload: 'simple' })
    dispatch({ type: 'SET_SIMPLE_SEARCH', payload: { category: '', purpose: '', keyword: '', cuisine: '' } })
    search(compoundCriteria(target))
  }

  const handleTopSearch = () => {
    const selection = selectedTemplate ?? selectedTile
    if (topAreaTab === 'place' && !selection) {
      if (confirmedCompound && placeAreaSet && placeQuery.trim() === areaSetQuery) {
        return searchCompound(confirmedCompound)
      }
      if (compoundChoices) return handleGeocodePlace()
    }
    return runTopSearch(selection, bbox)
  }

  // (#xx)「この場所の施設を取得」（その他タブ専用）: 確定した場所（state.bbox）の
  // bbox 内全施設を種別で絞らず（全種別詳細対象）に取得する。
  // 場所未確定時は runTopSearch の場所未設定エラー（errorKind='location'）で
  // 場所指定を促す（「地名・施設で探す」タブへの切替・スクロール込み）。
  // 上限・失敗時の挙動も「指定した場所と種別で検索」と同一。
  const handleFetchAll = () => runTopSearch(null, bbox, null, { allFacilities: true })

  const handleSampleSearch = async (template) => {
    if (state.status === 'loading' || geocoding || locating) return
    // (#xx) 検索範囲: サンプルテンプレートは確定済みの点を持たず、location（kind+name）で
    // 場所の指定方法を表す。アプリ自身の候補データから候補を解決し、利用者が候補を選んだ
    // ときと同じ処理（confirmPlace 等）で場所を確定する。駅候補・自治体候補は端末内データ、
    // 地名候補は通常の地名検索と同じ Nominatim 取得。検索範囲は確定した候補から通常の規則
    // （searchAreaFromGeocode）で導出する（テンプレート由来の範囲は一切使わない）。
    const candidate = await resolveTemplateLocation(template.location, { stations, municipalities })
    if (!candidate) return
    // (#xx) 自治体候補（代表点あり）のときは bbox に center を付ける（距離計算の基準点）
    // 検索範囲: 自治体候補は従来どおり bbox、それ以外（駅・地名地物など）は
    // around 半径 1.0km（ユーザー依頼 2026-12-16）
    const areaBbox = attachMunicipalityCenter({ ...areaForCandidate(candidate), source: 'geocode' }, candidate)
    setSelectedTile(null)
    setSelectedTemplate(template)
    confirmPlace({ query: template.place, displayName: template.place, bbox: areaBbox, remember: false })
    // (#xx) サンプルが結果フィルタの初期値を持つ場合（例: 車椅子「一部対応以上」）は
    // 検索と同時に適用する（通常のフィルタ操作で外すことも可能）
    if (template.initialWheelchairFilter) {
      dispatch({ type: 'SET_RESULT_FILTERS', payload: { wheelchair: template.initialWheelchairFilter } })
    }
    runTopSearch(template, areaBbox, { place: template.place, label: template.label, resultCategory: template.resultCategory })
  }

  // (top) 地名入力欄の「場所検索」ボタン（または Enter）で実行する
  // ジオコードフロー。Nominatim で地名を確定し、結果を検索エリアに設定する
  // （施設検索は実行しない。施設検索は「指定した場所と種別で検索」で行う）。
  // - 入力が空ならエラー案内
  // - 同じ地名のエリアが既に設定済みなら何もしない（再geocodeしない。
  //   Nominatim のレート制限・候補提示ループの防止）
  // - 自治体の完全一致が1件: その自治体の範囲をエリアに設定（Nominatim 呼ばない）
  // - 完全一致が2件以上: 自治体候補だけ複数提示（Nominatim 呼ばない）
  // - それ以外: Nominatim で geocode（1リクエスト/秒の制限）。Nominatim 問い合わせ
  //   前に現在位置の取得確定を待つ（未取得ならその場で取得を開始して待つ、
  //   失敗なら viewbox なしで従来どおり）。位置が取れていれば viewbox（現在地中心
  //   ±0.15度）を付けて近傍の結果を優先する（bounded=1 は付けない）。viewbox
  //   付きでは limit=40（GEOCODE_CANDIDATE_LIMIT）で取得し、現在位置からの距離順に並べ替えて先頭40件を使う
  //   ・候補1件: エリア設定（成功で入力欄が緑＋フィードバック）
  //   ・候補複数: 候補リストを提示（タップでエリア設定）
  //   ・0件・広すぎる: 入力欄の下にエラー表示
  const handleGeocodePlace = async () => {
    const q = placeQuery.trim()
    if (!q) {
      setSearchError('先に地名・駅名を入力してください。')
      return
    }
    if (state.status === 'loading' || geocoding) return

    // 同じ地名のエリアが既に設定済みなら何もしない（再geocodeしない）
    if (placeAreaSet && q === areaSetQuery && bbox && isValidBbox(bbox)) return

    if (compoundChoices && !resolvePlaceFirst) {
      setSearchError(null)
      setPendingCandidates(compoundChoices)
      return
    }

    // 端末内のローカルサジェスト（自治体・周辺キャッシュ）をクリアする。
    // ジオコードの結果（単一候補でのエリア設定、または複数候補の提示）が
    // 代わりに表示されるため
    setSuggestCandidates([])
    setMuniSuggest([])
    setGeocoding(true)
    setSearchError(null)
    setAreaName(null)
    // 実行中は緑を解除。成功時のみ再度設定される（見つからなかった場合は緑にならない）
    setPlaceAreaSet(false)
    setAreaSetQuery(null)
    setPendingCandidates(null)
    try {
      // 自治体の完全一致をNominatimより先に調べる（静的データでローカル解決）。
      // Nominatim の順位に左右されず、自治体名は確実にその自治体で解決される
      const exact = exactMatchMunicipalities(municipalities, q)
      if (exact.length === 1) {
        const result = municipalityToCandidate(exact[0])
        // 自治体の完全一致（この分岐は自治体専用）は従来どおり bbox
        const areaBbox = searchAreaFromGeocode(result)
        // (#xx) 代表点（bbox.center）を付ける（距離計算の基準点）
        confirmPlace({ query: q, displayName: result.displayName, bbox: attachMunicipalityCenter({ ...areaBbox, source: 'municipality' }, result), kind: geocodeCandidateKindLabel(result) })
        return
      }
      if (exact.length >= 2) {
        setPendingCandidates(exact.map(municipalityToCandidate))
        return
      }
      // 駅名の完全一致（matchStationCandidatesExact）は、Nominatim・全国名前
      // 検索の結果と統合して提示する（駅だけで打ち切らない）。以前は駅の
      // 完全一致があれば駅候補だけを提示していたため、「島本」で島本町
      // （自治体）など同名の地物に到達できなかった（ユーザー指摘
      // 2026-12-07）。「JR高槻駅周辺」のように Nominatim で名前一致が
      // 出ない入力でも、統合後に駅候補が残るため従来どおり選べる（他に
      // 候補が無ければ単一候補として自動確定する）
      // 初回の読み込み中に検索しても、駅ファイルを候補の統合に間に合わせる。
      const stationCandsPromise = stations.length > 0
        ? Promise.resolve(matchStationCandidatesExact(stations, q))
        : loadStationFile()
          .then((rows) => matchStationCandidatesExact(stationFileToCandidates(rows), q))
          .catch(() => [])

      // 完全一致なし: Nominatim の流れ。Nominatim を問い合わせる前に現在位置
      // の取得が確定するのを待つ（既に取れていれば即決。進行中なら確定を待ち、
      // 未開始ならその場で取得を開始して待つ。拒否・失敗・タイムアウトなら
      // viewbox なしで従来どおり問い合わせる — ユーザーをブロックしない）
      const pos = await nearby.awaitPosition()
      const viewbox = viewboxAround(pos)
      // viewbox 付きのときは limit=GEOCODE_CANDIDATE_LIMIT（40）で取得し、現在位置
      // からの距離順に並べ替えて先頭40件を候補として使う（Nominatim は距離順に
      // 並べないため）。viewbox なしは limit=40・Nominatim の順序のまま
      // Nominatim（geocodeCandidates）と Overpass の全国名前検索（overpassNameSearch）を
      // 並行で実行する。名前検索は常に実行する（Nominatim に名前一致があっても）。
      // 名前検索の失敗・タイムアウトは空で扱い、Nominatim のみで進む（Nominatim の
      // 結果だけが使われる）。両者は mergeGeocodeCandidates で統合する（重複集約・上限・
      // 距離順）。Nominatim の候補（名前に検索語を含まないものも含む）は全て保留する
      const [nomCands, nameSearchCands, stationCands] = await Promise.all([
        viewbox
          ? geocodeCandidates(q, { viewbox, limit: GEOCODE_CANDIDATE_LIMIT })
          : geocodeCandidates(q, { limit: GEOCODE_CANDIDATE_LIMIT }),
        overpassNameSearch(q, { center: pos, maxCount: GEOCODE_CANDIDATE_LIMIT }),
        stationCandsPromise,
      ])
      const nomSorted = viewbox
        ? sortCandidatesByDistance(nomCands, pos, GEOCODE_CANDIDATE_LIMIT)
        : nomCands
      let cands = mergeGeocodeCandidates(nomSorted, nameSearchCands, pos, q, stationCands)

      if (resolvePlaceFirst) {
        const term = compoundChoices[0].term.normalize('NFKC').toLowerCase()
        const matched = cands.filter(candidate => (candidate.name || '').normalize('NFKC').toLowerCase().includes(term))
        if (matched.length) cands = matched
        else if (/島$/.test(term)) {
          setSearchError(`「${compoundChoices[0].term}」の場所を特定できませんでした。島名だけでもう一度検索してください。`)
          return
        }
        else {
          setPendingCandidates(compoundChoices)
          return
        }
      }

      if (cands.length === 0) {
        setSearchError('場所が見つかりませんでした。別の表記で試してください。')
        return
      }
      if (cands.length >= 2) {
        setPendingCandidates(cands)
        return
      }
      // 候補が1件: その範囲を検索エリアに設定
      const result = cands[0]
      // 候補の元のBBOXが広すぎる（国・外国の州・都道府県など）: 検索エリアに
      // 設定せず、場所入力欄の下でエラー表示（広範囲全域の巨大クエリを防ぐ）。
      // 市区町村レベルの行政区域（isMunicipalityCandidate）はガードの対象外
      // （大きな市（例: 高山市）を地名入力から検索できる仕様）
      if (!isMunicipalityCandidate(result) && isBboxTooLarge(result.boundingbox)) {
        setSearchError(tooLargeSearchError(result.name))
        return
      }
      // 自治体候補は従来どおり bbox、それ以外（駅・地物など）は around 半径 1.0km
      const areaBbox = areaForCandidate(result)
      // 表示名に事業者名を含める（候補タップ経路と同じ: 履歴・テキストボックスで区別できる）
      confirmPlace({ query: q, displayName: displayNameWithOperator(result), bbox: { ...areaBbox, source: 'geocode' }, kind: geocodeCandidateKindLabel(result) })
    } catch (error) {
      setSearchError(error.message || '地名検索に失敗しました')
    } finally {
      setGeocoding(false)
    }
  }

  // (top) 目的タイル: タップは「選択」だけ（検索は実行しない）。
  // 同時に選べるのは1つだけ: 別のタイルを押すと選択が移る。
  // 実際の施設検索はタイル下の「検索する」ボタン（handleTopSearch）で実行される。
  const handleTileSelect = (tile) => {
    if (state.status === 'loading') return
    setSelectedTemplate(null)
    setSelectedTile(tile)
    // 自治体が選択済みなら、セクション内検索にも種別を引き継ぐ
    // （自治体→タイルの順で操作しても、セクションの「検索する」で種別が効く）
    if (state.selectedMunicipality) {
      dispatch({ type: 'SET_MUNICIPALITY_SEARCH', payload: tileConditions(tile) })
    }
  }

  // (top) 自治体セクションの「検索する」: #47 パターン（更新後の状態スナップショット →
  // buildSearchCriteria → search()）を自治体モードに応用。
  // 通常はソースが municipality でセクション内の条件は既に state に反映済みなので
  // state をそのまま読む。ソースが map（目的タイルや「地図で見る」で切替された流れ）の
  // 場合は、まず municipality へ切替し、直後にセクション内で設定された条件をそのまま
  // 再dispatchして、reducer の #49 引き継ぎ（last-wins）による上書きを防ぐ。
  // これによりスナップショットと dispatch 後の状態が一致する。
  const handleMuniSectionSearch = () => {
    if (state.status === 'loading') return
    const ms = selectedTemplate
      ? tileConditions(selectedTemplate)
      : state.municipalitySearch || { category: '', cuisine: '', purpose: '' }
    const next = { ...state, searchSource: 'municipality', municipalitySearch: ms }
    if (state.searchSource !== 'municipality') {
      dispatch({ type: 'SET_SEARCH_SOURCE', payload: 'municipality' })
    }
    if (selectedTemplate || state.searchSource !== 'municipality') {
      dispatch({ type: 'SET_MUNICIPALITY_SEARCH', payload: ms })
    }
    const criteria = buildSearchCriteria(next, { wheelchairOnly: selectedTemplate?.wheelchairOnly })
    if (criteria.ok !== true) return
    search(criteria)
  }

  // (#xx) 「地図で検索」タブ: 地図の現在表示範囲（liveBounds）を
  // 検索範囲として検索を実行。地図の表示範囲は確定場所（geocode/自治体）より
  // 優先される（bboxOverride）。種別の条件はトップ画面で選択中の種別タイル／
  // 目的スコープをそのまま使い、何も選択されていなければ種別指定なしで検索する
  // （フォーム側でカテゴリ未選択のときと同じ）。
  const buildMapAreaCriteria = (mapBounds) => {
    const selection = selectedTemplate ?? selectedTile
    const conditions = selection
      ? tileConditions(selection)
      : { category: '', cuisine: '', keyword: '', purpose: '' }
    const bbox = mapBounds ? boundsToBbox(mapBounds) : null
    const next = {
      ...state,
      searchSource: 'map',
      searchMode: 'simple',
      simpleSearch: { ...state.simpleSearch, ...conditions }
    }
    return buildSearchCriteria(next, bbox ? { bboxOverride: bbox } : {})
  }

  const handleMapAreaSearch = () => {
    if (state.status === 'loading') return
    // クリック時点で地図表示範囲を新鮮に読み取る
    const mapBounds = readMapBounds()
    const criteria = buildMapAreaCriteria(mapBounds)
    if (criteria.ok !== true) return
    // 地図検索がエリアを引き継いだ時点で、以前に確定していた場所の状態は
    // 無効になるためクリアする。残しておくと場所入力欄が緑のまま「場所検索」
    // がスキップされ、場所側検索が今回の地図範囲を使ってしまいます
    // （バグ修正: 場所側検索が前回の地図検索範囲を使う不具合）。
    setPlaceAreaSet(false)
    setAreaName(null)
    setAreaSetQuery(null)
    search(criteria)
  }
  // 場所入力の内容が編集されたら、緑のスタイルと検索エリアを未設定に戻す。
  // 入力内容と検索エリアが食い合う状態を作らないため（「指定した場所と種別で
  // 検索」の未設定ガードが再び働く）。エラー表示・成功フィードバックも一緒に消す。
  // サジェストは即座に再計算する: 自治体候補（ローカルデータ）＋周辺 Overpass
  // キャッシュの端末内照合（matchNearbyCandidates）。入力中のネットワーク
  // 問い合わせは行わない（公開 Nominatim の利用ポリシー）。
  const handlePlaceQueryChange = (value) => {
    setPlaceQuery(value)
    setPlaceAreaSet(false)
    setAreaName(null)
    setSearchError(null)
    setAreaSetQuery(null)
    dispatch({ type: 'SET_BBOX', payload: null })
    // 選択待ち候補をリセットする（古いリストを残さない）
    setPendingCandidates(null)

    const q = value.trim()
    // 自治体候補: 静的データでローカル計算するため即座に表示する
    setMuniSuggest(q.length >= 1
      ? matchMunicipalities(municipalities, q).map(municipalityToCandidate)
      : [])
    // 駅候補（全国駅ファイル）＋周辺候補（地区・公園）: 端末内で照合して
    // 結合する（位置が分かっていれば距離順・分からなければ駅→周辺の順）
    setSuggestCandidates(q.length >= 1
      ? combineSuggestCandidates(
          matchStationCandidates(stations, q),
          matchNearbyCandidates(nearby.candidates, q),
          nearby.center
        )
      : [])
    // 並び替えに使う現在地は入力時点のもので固定する（後から位置が
    // 確定・更新されても、表示中の一覧は並び替えない）
    setSuggestCenter(nearby.center)
  }

  // (top) 候補をタップしたら、その候補で検索エリアを設定する（既存の
  // 「地名が見つかった」ときと全く同じ流れ: bbox → state.bbox、入力欄が緑になり
  // 候補の表示名（displayName）が入る）。リストは閉じる。
  // 施設検索はまだ実行しない（「指定した場所と種別で検索」ボタンで実行）。
  // サジェストの候補（自治体・周辺 Overpass キャッシュ）と「候補が複数あります」
  // の候補（Nominatim）で共通。
  // エリアの範囲: 自治体候補は従来どおり searchAreaFromGeocode（bbox）。
  // それ以外（駅・地区・公園など自治体以外の地物）は around 半径 1.0km
  // （ユーザー依頼 2026-12-16。bbox.around メタデータ付き）。
  const handleCandidateSelect = (candidate) => {
    if (candidate.term) return confirmCompoundPlace(candidate)
    // 候補の元のBBOXが広すぎる（国・外国の州・都道府県など）: 検索エリアを設定
    // せず（広範囲全域の巨大クエリを防ぐ）、場所入力欄の下でエラー表示
    // （searchError）で知らせる。通常候補（駅・地名など）は従来どおり
    // エリアが設定される。市区町村レベルの候補（自治体データ由来、または
    // Nominatim の addresstype が市区町村レベルの行政区域）はガードの対象外
    // （大きな市（例: 高山市）を地名入力から検索できる仕様・
    // 「都道府県で探す」等の自治体検索経路を現行仕様に維持）
    if (!isMunicipalityCandidate(candidate) && isBboxTooLarge(candidate.boundingbox)) {
      dispatch({ type: 'SET_BBOX', payload: null })
      setAreaName(null)
      setPlaceAreaSet(false)
      setAreaSetQuery(null)
      setSearchError(tooLargeSearchError(candidate.name))
      setSuggestCandidates([])
      setMuniSuggest([])
      setPendingCandidates(null)
      return
    }
    const areaBbox = areaForCandidate(
      candidate,
      candidate.kind === '公園' ? { thresholdKm2: 0.01 } : {}
    )
    // 候補の由来: 自治体（静的データ由来 kind='自治体'・市区町村レベルのaddresstype）→
    // 'municipality'、それ以外（Nominatim・周辺Overpassキャッシュ由来）→ 'geocode'
    confirmPlace({
      query: placeQuery.trim() || candidate.displayName,
      // 駅候補の事業者名を表示名に含める（履歴・テキストボックスで
      // 阪急／阪神のどちらの駅か区別できるように。無ければそのまま）
      displayName: displayNameWithOperator(candidate),
      placeLabel: candidate.name || candidate.displayName,
      // 選択後も入力欄近くに種別を出すための種別表示（サジェストと同一基準）
      kind: geocodeCandidateKindLabel(candidate),
      // (#xx) 自治体候補（代表点あり）のときは bbox に center を付ける（距離計算の基準点）
      bbox: attachMunicipalityCenter({
        ...areaBbox,
        source: isMunicipalityCandidate(candidate) ? 'municipality' : 'geocode'
      }, candidate)
    })
  }

  // 地図の高さをドラッグで変更（既定240px）。地図高さ調整は共通フック
  // useMapHeight に統一（一覧タブ・メモ帳タブのマップと同一: 範囲160〜480px・
  // localStorage保存・ハンドル見た目も共通化済み）。高さ変更に合わせて
  // map.resize() を呼ぶことで、MapLibre の描画がドラッグに追随する
  // （MapView側のResizeObserverは2重の安全策）
  const mapHeight = useMapHeight({ defaultHeight: 240, storageKey: MAP_HEIGHT_STORAGE_KEY_MOBILE, mapRef })

  // (#63) 「都道府県で探す」セクションで
  // 自治体が選択されたら、その範囲を検索エリア（state.bbox）として保持する。
  // これでトップ画面でタイルを選択して「検索する」を押すと、その自治体の範囲で
  // 検索できる（入力が空ならこのエリアがそのまま使われる）。
  // セクション自身の「検索する」ボタンの動作は変えない（自治体モードの条件は
  // 自治体のbboxを直接使用するため）。選択解除（null）時はエリアを消さない。
  const prevMunRef = useRef(state.selectedMunicipality)
  useEffect(() => {
    const mun = state.selectedMunicipality
    if (mun === prevMunRef.current) return
    prevMunRef.current = mun
    if (mun && mun.bbox && isValidBbox(mun.bbox)) {
      dispatch({ type: 'SET_BBOX', payload: { ...mun.bbox } })
      // 目的タイルが選択済みなら、その種別を自治体モードの条件にも引き継ぐ
      // （「都道府県で探す」セクション内の「検索する」でも、タイルで選んだ
      // 種別が効くようにする。タイルだけ見て検索する流れとの一貫性のため）
      if (selectedTile) {
        dispatch({ type: 'SET_MUNICIPALITY_SEARCH', payload: tileConditions(selectedTile) })
      }
      // 自治体選択で検索エリアが上書きされるため、地名入力由来の緑・フィードバックを
      // 解除する（入力内容と検索エリアが食い合う状態を防ぐ）
      setPlaceAreaSet(false)
      setAreaName(null)
      setAreaSetQuery(null)
      // 地名入力のサジェスト・選択待ち候補も古いものになるためクリアする
      setSuggestCandidates([])
      setMuniSuggest([])
      setPendingCandidates(null)
    }
  }, [state.selectedMunicipality, dispatch])

  // 地図が動いた場合（地理コード等）に範囲情報を再計算
  // （地図のアンマウント/再マウントに追従させるため searchSource を依存に含める）
  useEffect(() => {
    if (searchSource !== 'map') return undefined
    const map = mapRef.current
    if (!map || typeof map.on !== 'function' || typeof map.off !== 'function') return undefined
    const update = () => setBoundsVersion((v) => v + 1)
    map.on('moveend', update)
    map.on('zoomend', update)
    return () => {
      map.off('moveend', update)
      map.off('zoomend', update)
    }
  }, [searchSource])

  // 地図の現在表示範囲を読む（生LatLngBounds。buildSearchCriteria側でBBOX変換する）
  const readMapBounds = () => {
    const map = mapRef.current
    return map && typeof map.getBounds === 'function' ? map.getBounds() : null
  }

  // (top) 自治体セクション「検索する」ボタンの無効判定（自治体モードの条件スナップショット）。
  // 実行時の handleMuniSectionSearch と同じ入力（セクション内条件＋選択自治体BBOX）で判定する
  const muniCriteria = useMemo(() => {
    const next = state.searchSource === 'municipality' ? state : { ...state, searchSource: 'municipality' }
    return buildSearchCriteria(next)
  }, [state])

  // 表示用のBBOX（縮退・逆順の場合はnull＝未設定扱い）
  // 毎レンダリングで読むことで、マウント後の地図取得にも追従する
  const mapBbox = (() => {
    if (searchSource !== 'map') return null
    const map = mapRef.current
    return map && typeof map.getBounds === 'function' ? boundsToBbox(map.getBounds()) : null
  })()

  // 地名入力のサジェスト候補（トップの QuickTopIntro と地図モードの場所入力で
  // 共有）。自治体候補＋駅・周辺候補を unifySuggestCandidates で統一する:
  // 現在位置（nearby.center）が分かっている場合は3種を合せて距離の近い順、
  // 分からない場合は現行の並び（自治体→駅・周辺）を維持。選択待ちなら
  // pendingCandidates を表示
  const showHistory = placeFocused && !placeQuery.trim() && placeHistory.length > 0
  const visibleCandidates = showHistory
    ? placeHistory.map((entry) => {
        // 表示ラベル: 検索語が表示名の先頭なら表示名だけを使う
        // （駅候補は表示名に事業者名が付く: 「大阪梅田」→「大阪梅田（阪急電鉄）
        // 」を「大阪梅田（大阪梅田（阪急電鉄））」と二重付けしない）。
        // 既存の履歴データ（事業者名なし）も従来どおり表示できる
        const label = entry.query && entry.displayName && entry.displayName.startsWith(entry.query)
          ? entry.displayName
          : entry.query === entry.displayName ? entry.query : `${entry.query}（${entry.displayName}）`
        return { ...entry, label, removable: true }
      })
    : pendingCandidates ?? (placeFocused ? (!resolvePlaceFirst && compoundChoices) || unifySuggestCandidates(muniSuggest, suggestCandidates, suggestCenter, placeQuery) : [])
  const unifiedSuggest = showHistory ? visibleCandidates : visibleCandidates.map(candidate => withStationRegion(candidate, municipalities))
  const candidatesHeading = showHistory
    ? '最近使った地名'
    : pendingCandidates ? (pendingCandidates.length === 1 ? '候補を選んでください。' : '候補が複数あります。選んでください。') : null
  // (トップ) 履歴エントリの選択: 履歴には範囲を保存しないため、保存済みの
  // 名前＋座標から範囲を作り直して確定する（historyEntryToBbox）。自治体は
  // municipalities.json を名前で引き直してbboxを復元し、引けない場合は
  // 代表点中心の around 半径1.0km、非自治体は around 半径1.0km で復元する。
  // 確定後は rememberPlace が新形式（座標のみ）で保存し直す
  const handleHistorySelect = (entry) => {
    const areaBbox = historyEntryToBbox(entry, municipalities)
    if (!areaBbox) return
    confirmPlace({
      query: entry.query,
      displayName: entry.displayName,
      placeLabel: entry.query || entry.displayName,
      // 種別表示: 保存済みの kind（新形式）→ 自治体フラグの順にフォールバック
      // （旧履歴には kind が無いため自治体だけ種別が分かる。ユーザー指摘 2026-12-19）
      kind: entry.kind || (entry.municipality ? '自治体' : null),
      bbox: areaBbox
    })
  }
  const onPlaceSelect = showHistory ? handleHistorySelect : handleCandidateSelect
  // (トップ) 履歴エントリの削除（行の×ボタン用・ユーザー提案 2026-12-19）:
  // その履歴エントリだけを履歴から外し、localStorage にも反映する。
  // removable フラグ付き（履歴行）にしか出ない×ボタンから呼ばれる
  const handleHistoryRemove = (entry) => {
    setPlaceHistory((history) => removePlaceHistory(history, entry))
  }

  return {
    // appState
    state, dispatch, search,
    // 地図
    mapRef, readMapBounds, mapBbox, mapHeight, handleMapResize: mapHeight.handleMapResize,
    // state
    placeQuery, setPlaceQuery, placeFocused, setPlaceFocused, placeHistory, setPlaceHistory,
    searchError, setSearchError, areaName, setAreaName, placeAreaSet, setPlaceAreaSet,
    selectedTile, setSelectedTile, selectedTemplate, setSelectedTemplate,
    topAreaTab, setTopAreaTab, scrollToLocation, setScrollToLocation, locationFlash, setLocationFlash,
    suggestCandidates, setSuggestCandidates, geocoding, setGeocoding, locating, setLocating,
    muniSuggest, setMuniSuggest, municipalities, setMunicipalities,
    stations, setStations, stationLoadFailed, setStationLoadFailed, stationError,
    pendingCandidates, setPendingCandidates, areaSetQuery, setAreaSetQuery,
    boundsVersion, setBoundsVersion, nearby,
    // derived
    showHistory, unifiedSuggest, candidatesHeading, onPlaceSelect, handleHistoryRemove, muniCriteria,
    // handlers
    handlePlaceFocus, handlePlaceBlur, confirmPlace, handleUseCurrentLocation,
    tileConditions, runTopSearch, handleTopSearch, handleFetchAll, handleSampleSearch, handleGeocodePlace,
    handleTileSelect, handleMuniSectionSearch, buildMapAreaCriteria, handleMapAreaSearch,
    handlePlaceQueryChange, handleCandidateSelect,
  }
}

// 候補から検索エリアを決定する（自治体の判定で分岐）。
// - 自治体候補（isMunicipalityCandidate）: 従来どおり searchAreaFromGeocode（bbox）
// - それ以外（駅・寺社仏閣など地物。ポリゴンを持つものも含む）: around 半径
//   1.0km（bbox.around メタデータ付き・ユーザー依頼 2026-12-16）。座標が
//   無い候補は searchAreaFromGeocode にフォールバックする
function areaForCandidate(candidate, options = {}) {
  if (isMunicipalityCandidate(candidate)) return searchAreaFromGeocode(candidate, options)
  return searchAreaAroundGeocode(candidate, options) || searchAreaFromGeocode(candidate, options)
}

// 「広すぎる」ガード（BBOX面積ベース: geo.js の isBboxTooLarge）で統一する
// エラー文。候補選択時（handleCandidateSelect）と「場所検索」時
// （handleGeocodePlace）で共通にする
const tooLargeSearchError = (name) =>
  `『${(name || '').trim()}』の範囲が広すぎるため検索できません。市区町村や駅・地名を指定してください。`

/**
 * (#xx) 検索サンプルの場所候補をアプリ自身の候補データから解決する。
 *
 * テンプレートは point/boundingbox を持たず、location（{ kind, name }）で「場所の
 * 指定方法」を表現する。利用者が候補を選んだときと同じ候補を確定するために:
 * - station: stations.json の候補（name で完全一致）
 * - municipality: municipalities.json の候補（name で完全一致 → municipalityToCandidate）
 * - geocode: Nominatim（geocodeCandidates）の候補（name で完全一致）。候補が複数あっても
 *   テンプレートが指す候補（名称が一致するもの）を選ぶ
 *
 * 解決できない場合は null を返す（呼び出し側は検索を実行しない）。
 * @param {{ kind: string, name: string }|null} location テンプレートの場所指定
 * @param {{ stations: Array, municipalities: Array }} data コンポーネント側の候補データ
 * @returns {Promise<object|null>} 候補 { name, lat, lon, boundingbox, displayName }（失敗時は null）
 */
async function resolveTemplateLocation(location, { stations, municipalities }) {
  if (!location || !location.name) return null
  switch (location.kind) {
    case 'station': {
      return (stations || []).find((c) => c.name === location.name) || null
    }
    case 'municipality': {
      const m = (municipalities || []).find((m) => m.name === location.name)
      return m ? municipalityToCandidate(m) : null
    }
    case 'geocode': {
      const cands = await geocodeCandidates(location.name, { limit: GEOCODE_CANDIDATE_LIMIT })
      return cands.find((c) => (c.name || '').trim() === location.name) || null
    }
    default:
      return null
  }
}
