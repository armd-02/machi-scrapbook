/**
 * 全国駅データファイル（public/data/stations.json）の読み込みと端末内照合
 *
 * 地名入力サジェストの駅候補は、現在地周辺の Overpass 取得ではなく
 * 全国の駅・路面電車・ケーブルカーをあらかじめファイル化した
 * stations.json（scripts/fetch-stations.mjs で手動生成）から取る。
 * 遠方の駅（富田にいて「大阪」と入力しても大阪駅）も候補に出せるようにする。
 *
 * - stations.json の形式: [名前, 緯度, 経度, 種別, 事業者] の配列の配列
 *   （種別: 0=駅・1=路面電車・2=ケーブルカー。緯度・経度は小数5桁。
 *   事業者は operator タグ。operator の無い行は5要素目が省略される
 *   後方互換の4要素形式でもよい）
 * - 読み込み: サイト（トップ）表示時に1回だけ fetch（import.meta.env.BASE_URL
 *   付きで本番の GitHub Pages base を踏む）。モジュールレベルのキャッシュ
 *   （Promise）で二重取得を防ぐ。再試行はページ再読み込みのみ
 * - 読み込み失敗・形式不正（配列でない）時は Error で reject する。
 *   呼び出し側（MobileSearchTab）が通信エラーとして利用者に示す
 *
 * 照合ルールは周辺候補（matchNearbyCandidates）と同じ:
 *  - 名前の部分一致（大小文字無視・両方向の包含）
 *  - 駅は入力に「駅」が無くても当たる（「大阪」で「大阪駅」）
 *  - 路面電車の停留所・ケーブルカーの駅はそのまま部分一致で扱う
 */

import { haversineKm, MAX_NEARBY_SUGGEST } from './nearbyCandidates'

// 駅データに住所がないため、確認済みの所在地だけ個別に補う。
const KNOWN_STATION_REGIONS = [
  { name: '富田', lat: 34.83512, lon: 135.5926, prefecture: '大阪府', city: '高槻市' },
]

export function withStationRegion(station, municipalities) {
  if (!['駅', '路面電車', 'ケーブルカー'].includes(station.kind) || station.prefecture || station.city) return station
  const known = KNOWN_STATION_REGIONS.find(item => item.name === station.name &&
    haversineKm(item.lat, item.lon, station.lat, station.lon) < 0.1)
  if (known) return { ...station, prefecture: known.prefecture, city: known.city }
  const matches = (municipalities || []).filter(({ bbox }) => bbox &&
    station.lat >= bbox.south && station.lat <= bbox.north &&
    station.lon >= bbox.west && station.lon <= bbox.east)
  if (matches.length === 1) return { ...station, prefecture: matches[0].prefecture, city: matches[0].name }
  const prefectures = [...new Set(matches.map(item => item.prefecture).filter(Boolean))]
  return prefectures.length === 1 ? { ...station, prefecture: prefectures[0] } : station
}

// stations.json の種別コード → 候補の kind ラベル
export const STATION_KIND_LABELS = {
  0: '駅',
  1: '路面電車',
  2: 'ケーブルカー'
}

let cachePromise = null

/**
 * stations.json をフェッチし、[名前, 緯度, 経度, 種別, 事業者] の配列を返す。
 * （事業者は5要素目。operator の無い行は省略された4要素形式でもよい）
 *
 * - URL 組み立ては municipalities.json と同じ方式
 *   （import.meta.env.BASE_URL + 'data/stations.json'）
 * - モジュールレベルのキャッシュ（Promise）で二重取得を防ぐ（失敗時も
 *   キャッシュされるため再試行はページ再読み込みのみ）
 * - 取得失敗（HTTPエラー・fetch例外）・形式不正（配列でない）時は
 *   Error で reject する。呼び出し側が通信エラーとして表示する
 * @returns {Promise<Array>} 行（[名前, 緯度, 経度, 種別, 事業者]）の配列
 */
export function loadStationFile() {
  if (!cachePromise) {
    const base = import.meta.env.BASE_URL || '/'
    cachePromise = fetch(base + 'data/stations.json')
      .then((r) => {
        if (!r.ok) throw new Error(`stations.json の取得に失敗しました (HTTP ${r.status})`)
        return r.json()
      })
      .then((rows) => {
        if (!Array.isArray(rows)) throw new Error('stations.json の形式が不正です')
        return rows
      })
  }
  return cachePromise
}

/**
 * モジュールレベルのキャッシュをクリアする（テスト用）。
 * テストごとに stations.json のフェッチモックを差し替えられるようにする
 */
export function clearStationCache() {
  cachePromise = null
}

/**
 * stations.json の行を表示用候補（周辺候補・自治体候補と同じ形状）に変換する。
 * 形式不正な行（要素数不足・名前が空・座標が数値でない・未知の種別）は除外する
 * @param {Array} rows loadStationFile の戻り値
 * @returns {Array} 候補 { name, lat, lon, kind, operator, displayName, prefecture, city }
 */
export function stationFileToCandidates(rows) {
  return (rows || [])
    .filter(
      (r) =>
        Array.isArray(r) &&
        r.length >= 4 &&
        typeof r[0] === 'string' &&
        // 実データに1文字の駅名（呉・津・旭など）があるため1文字も通す
        r[0].trim().length >= 1 &&
        typeof r[1] === 'number' &&
        typeof r[2] === 'number' &&
        r[3] in STATION_KIND_LABELS
    )
    .map((r) => ({
      name: r[0].trim(),
      lat: r[1],
      lon: r[2],
      kind: STATION_KIND_LABELS[r[3]],
      // 事業者名（阪急と阪神の「大阪梅田」の区別表示用）。
      // operator タグの無い行（4要素形式）は空文字
      operator: typeof r[4] === 'string' ? r[4].trim() : '',
      displayName: r[0].trim(),
      prefecture: '',
      city: ''
    }))
}

/**
 * 入力テキストを駅ファイルの候補と端末内で照合する（周辺候補と同じルール）。
 * 入力中のネットワーク問い合わせは行わない。
 * - 名前の部分一致で絞り込む（大小文字無視・候補名が入力を含む方向のみ。
 *   入力が候補名を含む逆方向は一致させない: 「島本町」と入力して「本町」が
 *   出るのはおかしいため。ユーザー指摘 2026-12-07）
 * - 1文字の入力は完全一致のみ（駅は「駅」を除いた名前との完全一致を含む。
 *   1文字の部分一致を全部出すと候補が多すぎるため。例: 「呉」→ 呉駅。
 *   ユーザー指示 2026-12-16）
 * - 駅は入力に「駅」が無くても当たる（「大阪」で「大阪駅」）
 * - 路面電車・ケーブルカーは名前に「駅」が付かないことがあるため、
 *   通常の部分一致だけで扱う
 * @param {Array} candidates stationFileToCandidates の戻り値
 * @param {string} query 入力テキスト
 * @returns {Array} 一致した候補（ファイルの並び順のまま・上限は結合側で適用）
 */
export function matchStationCandidates(candidates, query) {
  const q = (query || '').trim()
  if (!q) return []
  const qLower = q.toLowerCase()
  // 駅名の「駅」を外した入力（「大阪駅」→「大阪」）でも駅に当たるようにする
  const qNoStation = qLower.replace(/駅$/, '')

  // 1文字の入力: 完全一致のみ（駅は「駅」を除いた名前との完全一致も含む）
  if (q.length === 1) {
    return (candidates || []).filter((c) => {
      const name = (c.name || '').toLowerCase()
      if (name === qLower) return true
      if (c.kind === '駅' && name.replace(/駅$/, '') === qLower) return true
      return false
    })
  }

  return (candidates || []).filter((c) => {
    const name = (c.name || '').toLowerCase()
    if (name.includes(qLower)) return true
    if (c.kind === '駅' && qNoStation.length >= 2 && name.includes(qNoStation)) return true
    return false
  })
}

/**
 * 入力テキストを駅ファイルの候補と端末内で完全一致で照合する（地名検索の
 * ローカル駅解決用）。部分一致（matchStationCandidates）では「上野公園」のような
 * 駅名を含まない地名も「上野」に引っ掛かるため、完全一致限定にする。
 * - 入力を正規化する: 前後の空白除去 → 先頭の「JR」「ＪＲ」除去 → 末尾の「周辺」
 *   除去 → 末尾の「駅」除去
 *   例: 「JR高槻駅周辺」→「高槻」、"高槻駅"→"高槻"、"上野"→"上野"、"上野公園"→"上野公園"（変更なし）
 * - 正規化した入力と、駅ファイルの駅名（「駅」サフィックスなし）が完全一致する候補のみ返す
 * - 同名の駅が複数あれば全部返す（候補リストに提示するため）
 * @param {Array} candidates stationFileToCandidates の戻り値
 * @param {string} query 入力テキスト
 * @returns {Array} 完全一致した候補（ファイルの並び順のまま）
 */
export function matchStationCandidatesExact(candidates, query) {
  let q = (query || '').trim()
  // 先頭の「JR」「ＪＲ」を除去（「JR高槻駅周辺」→「高槻駅周辺」）
  q = q.replace(/^(?:JR|ＪＲ)/i, '')
  // 末尾の「周辺」を除去（「高槻駅周辺」→「高槻駅」）
  q = q.replace(/周辺$/, '')
  // 末尾の「駅」を除去（「高槻駅」→「高槻」）
  q = q.replace(/駅$/, '')
  q = q.trim()
  if (!q) return []
  const qLower = q.toLowerCase()
  return (candidates || []).filter((c) => {
    // 駅名の「駅」を外して比較（「高槻駅」→「高槻」）
    const name = (c.name || '').replace(/駅$/, '').toLowerCase()
    return name === qLower
  })
}

/**
 * 駅候補（ファイル）と周辺候補（地区・公園）の照合結果をサジェスト候補に
 * 結合する。
 *
 * - 現在地が分かっている場合（center あり）: 駅候補にも distanceKm を付け、
 *   周辺候補と合せて距離順に並び替える
 * - 分からない場合: ファイルの駅候補→周辺候補の順
 * - どちらの場合も表示上限（MAX_NEARBY_SUGGEST 件）に絞る
 *
 * @param {Array} stationMatches matchStationCandidates の戻り値
 * @param {Array} nearbyMatches matchNearbyCandidates の戻り値
 * @param {{ lat: number, lon: number }|null} center 現在位置（無ければ null）
 * @returns {Array} サジェスト候補（最大 MAX_NEARBY_SUGGEST 件）
 */
export function combineSuggestCandidates(stationMatches, nearbyMatches, center) {
  const stations = stationMatches || []
  const nearby = nearbyMatches || []
  if (center) {
    const withDist = stations.map((c) => ({
      ...c,
      distanceKm: haversineKm(center.lat, center.lon, c.lat, c.lon)
    }))
    return [...withDist, ...nearby]
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, MAX_NEARBY_SUGGEST)
  }
  return [...stations, ...nearby].slice(0, MAX_NEARBY_SUGGEST)
}

/**
 * 自治体候補と駅・周辺候補を1つのリストに統一して並べる。
 *
 * - 現在位置（center）が分かっている場合: 検索語と名前が完全一致する候補を
 *   最初に置き、次に自治体候補（自治体同士は距離順）、その後に駅・周辺候補を
 *   距離の近い順に並べる。距離は候補の
 *   lat/lon（自治体は bbox 中心）から
 *   現在位置までの haversineKm で測る（distanceKm を付与・更新する）。
 *   座標を持たない候補は末尾に置く（安定ソートで同距離・末尾間の相対順は
 *   維持される）
 * - 分からない場合（center が null）: 現行の並び（自治体→駅・周辺）を
 *   そのまま維持して並び替えしない
 *
 * 表示上限はここで変えない: 自治体側（matchMunicipalities が3件）・
 * 駅・周辺側（combineSuggestCandidates が MAX_NEARBY_SUGGEST 件）の既存上限
 * を維持したまま、統一リストの並び順だけを整える
 *
 * @param {Array} muniMatches matchMunicipalities(...).map(municipalityToCandidate)
 * @param {Array} otherMatches combineSuggestCandidates(...) の戻り値（駅＋周辺）
 * @param {{ lat: number, lon: number }|null} center 現在位置（無ければ null）
 * @returns {Array} 統一したサジェスト候補
 */
export function unifySuggestCandidates(muniMatches, otherMatches, center, query = '') {
  const list = [...(muniMatches || []), ...(otherMatches || [])]
  if (!center) return list
  const q = String(query || '').trim()
  return list
    .map((c) =>
      typeof c.lat === 'number' && typeof c.lon === 'number'
        ? { ...c, distanceKm: haversineKm(center.lat, center.lon, c.lat, c.lon) }
        : c
    )
    .sort((a, b) => {
      // 完全一致（名前 === 検索語）を最優先する（ユーザー指示 2026-12-07）
      const ea = q && a.name === q ? 0 : 1
      const eb = q && b.name === q ? 0 : 1
      if (ea !== eb) return ea - eb
      // 自治体候補は地区・駅などの候補より先に表示する（距離より優先する。
      // ユーザー指示 2026-12-07: 「島本町」で地区が自治体より上に来るのは違和感）
      const ma = a.kind === '自治体' ? 0 : 1
      const mb = b.kind === '自治体' ? 0 : 1
      if (ma !== mb) return ma - mb
      const da = typeof a.distanceKm === 'number' ? a.distanceKm : Infinity
      const db = typeof b.distanceKm === 'number' ? b.distanceKm : Infinity
      return da - db
    })
}
