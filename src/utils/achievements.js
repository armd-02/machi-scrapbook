/**
 * 実績（アチーブメント）の記録・判定コア。
 *
 * localStorage（キー: ACHIEVEMENTS_STORAGE_KEY）に
 * { [id]: { unlockedAt: ISO文字列 } } の形で保存する。
 * React 非依存の純粋な関数群（localStorage 入出力のみ）。
 *
 * 実績の unlockedAt は「解放された瞬間（または根拠データの作成年月日）」を
 * 1つだけ持つ。既に記録済みの実績は上書きしない（二度目以降の操作では
 * 何も起きない）。
 *
 * 記録の入口は2つ:
 *   - recordAchievement(id): 操作側の明示的な記録（ハード削除など、
 *     データに残らない操作の補完）
 *   - deriveAchievements({ memoItems, books }): 既存データからの遡及判定。
 *     アプリ起動時・スクラップブック/冊子の変更時などから1回走らせる
 *
 * 表示（実績一覧UI）は別ピースのためここには含めない。
 */
import { isDeletedItem } from './memocho'

export const ACHIEVEMENTS_STORAGE_KEY = 'machi-achievements-v1'

/** 市町村ごとの実績 ID の接頭辞（first-memo-in-<市町村名>） */
export const MUNICIPALITY_PREFIX = 'first-memo-in-'

/**
 * 静的な実績定義（id / 名前 / 説明）。
 * 市町村実績（first-memo-in-<市町村名>）は id が動的なため here には置かず、
 * getAchievementDef がテンプレートから組み立てる。
 */
export const ACHIEVEMENT_DEFS = [
  { id: 'first-memo', name: 'はじめてのメモ', description: 'スクラップブックに施設を初めて追加しました' },
  { id: 'first-book', name: 'はじめての冊子制作', description: 'デフォルト以外の冊子を作りました' },
  { id: 'first-public', name: 'はじめての公開マップ', description: '冊子を初めて公開設定にしました' },
  { id: 'first-delete', name: 'はじめてのメモ削除', description: 'スクラップブックからメモを初めて削除しました' },
  { id: 'first-rating', name: 'はじめての評価', description: '初めて★評価を付けました' },
  { id: 'memo-10', name: 'メモ10件', description: 'スクラップブックにメモを10件追加しました' },
  { id: 'memo-50', name: 'メモ50件', description: 'スクラップブックにメモを50件追加しました' },
  { id: 'memo-100', name: 'メモ100件', description: 'スクラップブックにメモを100件追加しました' },
  { id: 'book-5', name: '冊子5冊', description: 'スクラップブックに冊子を5冊揃えました' },
  { id: 'municipality-5', name: '5市町村', description: '初めてメモを残した市町村が5か所に達しました' },
  { id: 'municipality-10', name: '10市町村', description: '初めてメモを残した市町村が10か所に達しました' },
]

/**
 * 実績 ID から定義（{ id, name, description }）を返す。
 * first-memo-in-<市町村名> はテンプレートから組み立てる。
 * 不明な ID の場合は null。
 */
export function getAchievementDef(id) {
  const found = ACHIEVEMENT_DEFS.find((def) => def.id === id)
  if (found) return found
  if (typeof id === 'string' && id.startsWith(MUNICIPALITY_PREFIX)) {
    const muni = id.slice(MUNICIPALITY_PREFIX.length)
    if (muni !== '') {
      return { id, name: `〈${muni}〉ではじめてのメモ`, description: `〈${muni}〉ではじめてメモを残しました` }
    }
  }
  return null
}

/** 妥当な ISO 文字列（日付として解釈できる非空文字列）かを返し、妥当ならそのまま返す */
function validDate(value) {
  return typeof value === 'string' && value !== '' && Number.isFinite(Date.parse(value)) ? value : null
}

/**
 * localStorage から実績記録を読む。
 * 未保存・壊れたJSON・オブジェクトでない・unlockedAt が不正なエントリは除外し、
 * 空オブジェクト {} を返す（寛容な方式）。
 * @returns {Record<string, { unlockedAt: string }>}
 */
export function loadAchievements() {
  let raw
  try {
    raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY)
  } catch {
    return {}
  }
  if (raw == null) return {}
  try {
    const data = JSON.parse(raw)
    if (data == null || typeof data !== 'object' || Array.isArray(data)) return {}
    const out = {}
    for (const [id, entry] of Object.entries(data)) {
      if (id === '') continue
      if (entry != null && typeof entry === 'object' && validDate(entry.unlockedAt) !== null) {
        out[id] = { unlockedAt: entry.unlockedAt }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** 実績記録を localStorage へ保存する。失敗したら false を返す */
export function saveAchievements(map) {
  try {
    localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(map && typeof map === 'object' ? map : {}))
    return true
  } catch {
    return false
  }
}

/**
 * 実績を1件記録する（操作側からの明示的な記録用）。
 *
 * - id が空でない文字列でない場合は何もしない（false）
 * - 既に記録済みの実績は上書きしない（false）
 * - unlockedAt（ISO文字列）が妥当でなければ現在時刻を入れる
 * @returns {boolean} 実際に新規記録できた場合 true
 */
export function recordAchievement(id, unlockedAt) {
  if (typeof id !== 'string' || id === '') return false
  const saved = loadAchievements()
  if (Object.prototype.hasOwnProperty.call(saved, id)) return false
  saved[id] = { unlockedAt: validDate(unlockedAt) || new Date().toISOString() }
  return saveAchievements(saved)
}

/**
 * メモ（tags）から市町村名を取り出す。取れないメモは null。
 *
 * - tags['addr:city'] があればそれ
 * - なければ tags['addr:county'] ＋ tags['addr:town'] / tags['addr:village']
 *   （county のみあれば county、town/village のみあればそれ）
 * - 住所文字列（addr:street 等）からの抽出は行わない（無理をしない）
 *
 * @param {object} item スクラップブックアイテム（tags を持つ）
 * @returns {string|null}
 */
export function memoMunicipality(item) {
  const tags = item != null && typeof item === 'object' ? item.tags : null
  if (tags == null || typeof tags !== 'object' || Array.isArray(tags)) return null
  const clean = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
  const city = clean(tags['addr:city'])
  if (city) return city
  const county = clean(tags['addr:county'])
  const town = clean(tags['addr:town']) || clean(tags['addr:village'])
  if (town) return county ? `${county}${town}` : town
  if (county) return county
  return null
}

/** リスト内の field の妥当な日付の最小値（ISO文字列）。無ければ null */
function earliestDate(list, field) {
  let best = null
  for (const entry of list) {
    const d = validDate(entry?.[field])
    if (d !== null && (best === null || Date.parse(d) < Date.parse(best))) best = d
  }
  return best
}

/**
 * field で昇順（妥当な日付のみ、欠落は末尾）に並べたとき n 番目
 * （0-based index n-1）のエントリの妥当な日付を返す。無ければ null。
 */
function nthDate(list, field, n) {
  const dated = list
    .map((entry) => ({ entry, date: validDate(entry?.[field]) }))
    .filter((item) => item.date !== null)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  if (dated.length < n) return null
  return dated[n - 1].date
}

/**
 * メモ・冊子データから解放済みの実績を導出する候補リストを作る。
 * 各要素 { id, unlockedAt: string|null }（null = 根拠データに日付がない）。
 */
function deriveCandidates({ memoItems, books }) {
  const candidates = []

  const items = Array.isArray(memoItems)
    ? memoItems.filter((item) => item != null && typeof item === 'object' && !Array.isArray(item))
    : null

  if (items) {
    // はじめてのメモ（ごみ箱のアイテムも含む＝一度でも追加されたら解放）
    if (items.length >= 1) {
      candidates.push({ id: 'first-memo', unlockedAt: earliestDate(items, 'addedAt') })
    }
    // はじめてのメモ削除（ごみ箱マーカーが証拠。ハード削除は recordAchievement 側）
    const trashed = items.filter(isDeletedItem)
    if (trashed.length > 0) {
      candidates.push({ id: 'first-delete', unlockedAt: earliestDate(trashed, 'deletedAt') })
    }
    // はじめての評価（★1以上が付いたメモが証拠）
    const rated = items.filter(
      (item) => typeof item.rating === 'number' && Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5
    )
    if (rated.length > 0) {
      candidates.push({ id: 'first-rating', unlockedAt: earliestDate(rated, 'addedAt') })
    }
    // 件数系（10/50/100件。日付は n 番目まで追加されたメモの日付）
    for (const n of [10, 50, 100]) {
      if (items.length >= n) {
        candidates.push({ id: `memo-${n}`, unlockedAt: nthDate(items, 'addedAt', n) })
      }
    }
    // 市町村実績（住所タグから市町村が取れるメモのみ対象）
    const byMunicipality = new Map()
    for (const item of items) {
      const name = memoMunicipality(item)
      if (name === null) continue
      if (!byMunicipality.has(name)) byMunicipality.set(name, [])
      byMunicipality.get(name).push(item)
    }
    for (const [name, list] of byMunicipality) {
      candidates.push({ id: `${MUNICIPALITY_PREFIX}${name}`, unlockedAt: earliestDate(list, 'addedAt') })
    }
    // 市町村数（最初にメモを残した順に並べた n か所目の日付）
    const ordered = [...byMunicipality.entries()]
      .map(([name, list]) => ({ name, date: earliestDate(list, 'addedAt') }))
      .filter((entry) => entry.date !== null)
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    for (const n of [5, 10]) {
      if (ordered.length >= n) {
        candidates.push({ id: `municipality-${n}`, unlockedAt: ordered[n - 1].date })
      }
    }
  }

  const bookList = Array.isArray(books)
    ? books.filter((book) => book != null && typeof book === 'object' && !Array.isArray(book))
    : null

  if (bookList) {
    // はじめての冊子制作（デフォルト以外の冊子。最も古い createdAt が証拠）
    const nonDefault = bookList.filter((book) => book.id !== 'default')
    if (nonDefault.length >= 1) {
      candidates.push({ id: 'first-book', unlockedAt: earliestDate(nonDefault, 'createdAt') })
    }
    // 冊子5冊（デフォルトを含む冊子リストの数。5番目の createdAt が証拠）
    if (bookList.length >= 5) {
      candidates.push({ id: 'book-5', unlockedAt: nthDate(bookList, 'createdAt', 5) })
    }
    // はじめての公開マップ（公開設定の冊子が証拠。公開した日時を持たないため
    // 根拠データに日付がなく、現在時刻になる）
    if (bookList.some((book) => book.public === true)) {
      candidates.push({ id: 'first-public', unlockedAt: null })
    }
  }

  return candidates
}

/**
 * 既存データ（スクラップブック・冊子）から遡及して実績を記録する。
 *
 * - 解放された実績は unlockedAt に根拠データの日付（addedAt / createdAt /
 *   deletedAt 等）があればそれ、なければ現在時刻を入れる
 * - 既に記録済みの実績は上書きしない（既存の unlockedAt を保持）
 * - memoItems / books が配列でない（省略含む）場合、その側の判定は行わない
 *   （例: メモの変更だけでは冊子系の実績は判定しない）
 *
 * @param {{ memoItems?: Array, books?: Array }} data
 * @returns {Record<string, string>} 今回 newly 解放された { id: unlockedAt }（無ければ {}）
 */
export function deriveAchievements({ memoItems, books } = {}) {
  const candidates = deriveCandidates({ memoItems, books })
  if (candidates.length === 0) return {}
  const saved = loadAchievements()
  const now = new Date().toISOString()
  const newly = {}
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(saved, candidate.id)) continue
    const unlockedAt = validDate(candidate.unlockedAt) || now
    saved[candidate.id] = { unlockedAt }
    newly[candidate.id] = unlockedAt
  }
  if (Object.keys(newly).length === 0) return {}
  saveAchievements(saved)
  return newly
}