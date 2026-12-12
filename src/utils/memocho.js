/**
 * まちメモ帳のデータ層（お気に入り＋個人メモ）。
 *
 * localStorage（キー: 'machi-memocho-v1'）に保存するアイテム群を扱う
 * React 非依存の純粋な関数群。
 *
 * アイテムの形:
 *   { type, id, name, lat, lon, tags, memo, addedAt, mapImage?, rating, deletedAt?, bookId?, cmmId?, cmmUpdatedAt?, osmDeletedAt? }
 *   - type: 'node' | 'way' | 'relation' | 'local'
 *   - id:   数値（'local' のみ UUID 文字列）
 *   - mapImage?: 地図サムネイル（dataURL）。未設定なら省略
 *   - rating: 0〜5 の評価（整数）。0 ＝ 未評価
 *   - deletedAt?: ごみ箱（論理削除）マーカー。削除した瞬間の ISO 文字列。
 *     無い（または空）＝アクティブ（通常の一覧に出る）。ある＝ごみ箱。
 *     自動での期限消去は行わず、ユーザーが復元・完全削除・ごみ箱空にする
 *     操作を行うまでストアに残る
 *   - bookId?: スクラップブック（分類）の ID（scrapbooks.js）。欠落・不正な場合は
 *     'default'（デフォルトブック）に属するものとして扱う（読み取り時に正規化）。
 *     登録先の指定がない新規スナップショットはデフォルト扱い
 * 同一施設（同じキー）は複数冊子への登録を許可する（Issue #76 第1段階）。
 * 重複を防ぐのは同一冊子内のみ（bookId でスコープする）。bookId の比較は
 * 正規化（normalizeBookId）して行う。多くの関数は任意パラメータ bookId を
 * 持ち、未指定の場合は従来どおりキー一致の全アイテムが対象（後方互換）。
 *
 *   - osmDeletedAt?: OSM側で削除された可能性のマーク（ISO 文字列）。
 *     起動時の存在チェック（memochoPresence.js）が付与・解除する。
 *     無い（または空）＝削除の疑いはない。自動でのメモ削除はしない
 *   - cmmId? / cmmUpdatedAt?: CMM 同期用のフィールド（任意）。
 *     cmmId: 同期済み投稿の ID（文字列）。cmmUpdatedAt: 最終同期時刻（文字列）。
 *     値が無いメモは従来どおり（同期未対象）。正規化・書き出し・読み込みで
 *     空でない文字列の場合は保持する（落とさない）
 *   - 一意キー: `${type}/${id}`
 */
import { normalizeBookId, normalizeBookEntries } from './scrapbooks'

export const MEMOCHO_STORAGE_KEY = 'machi-memocho-v1'
export const MEMOCHO_APP_ID = 'machi-memocho'
export const MEMOCHO_VERSION = 1
// (Issue #76 第2段階) 選択中のブックを localStorage に保存するキー。
// メモ帳画面（MemochoSection）と公開マップページ（複製時にメモ帳へ誘導）で共有する。
export const MEMOCHO_BOOK_FILTER_KEY = 'machi-memocho-book-filter'

const VALID_TYPES = new Set(['node', 'way', 'relation', 'local'])

/** type/id が最小限の形で妥当かを検査（検索結果・保存済みアイテム両方に対応） */
function isValidSource(source) {
  if (source == null || typeof source !== 'object') return false
  // 'local'（ローカル施設）は OSM ID と衝突しない UUID 文字列を id に持つ。
  // 他の type は従来どおり有限の数値を要求する（'local' 以外で文字列 id は不正）
  if (source.type === 'local') {
    return typeof source.id === 'string' && source.id !== ''
  }
  return VALID_TYPES.has(source.type) && typeof source.id === 'number' && Number.isFinite(source.id)
}

/** {type, id} から 'node/123' 形式の一意キーを返す（'local' は 'local/<uuid>'） */
export function memochoKeyOf(source) {
  return `${source.type}/${source.id}`
}

/** ローカル施設（type が 'local' で id が非空の文字列）かどうかを判定する */
export function isLocalFacility(item) {
  return (
    item != null &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    item.type === 'local' &&
    typeof item.id === 'string' &&
    item.id !== ''
  )
}

/**
 * ローカル施設のスナップショットを作る（Issue #77 第1段階）。
 *
 * OSM の地物でないため、OSM ID と衝突しない識別子として
 * crypto.randomUUID() で発行した UUID を id に使う（架空の OSM ID は発行しない）。
 *
 * - name は tags.name にも入れる（既存の表示・検索が tags.name を見るため）
 * - tags は浅いコピー（無い・不正は null）
 * - lat / lon が有限の数値でなかった場合は null を返す（防御）
 * @param {{name?: string, lat?: number, lon?: number, tags?: object}} input
 * @returns {{type: 'local', id: string, lat: number, lon: number, tags: object|null}|null}
 */
export function createLocalFacility({ name, lat, lon, tags } = {}) {
  if (typeof lat !== 'number' || !Number.isFinite(lat)) return null
  if (typeof lon !== 'number' || !Number.isFinite(lon)) return null
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 20)}`
  let cleanTags =
    tags != null && typeof tags === 'object' && !Array.isArray(tags)
      ? { ...tags }
      : null
  if (typeof name === 'string' && name !== '') {
    if (cleanTags == null) cleanTags = {}
    cleanTags.name = name
  }
  return { type: 'local', id, lat, lon, tags: cleanTags }
}

/**
 * ローカル施設（key が 'local/' で始まる）の施設情報（name / lat / lon / tags）を更新した
 * 新しい配列を返す。
 *
 * 施設情報は施設そのものの情報なので、キー（local/<uuid>）を持つ全アイテム（冊子・ごみ箱
 * 状態を問わない）に一貫して反映する。各アイテムの memo / rating / bookId / addedAt /
 * deletedAt は変更しない。
 *
 * - 対象がローカル施設でない（キーが 'local/' で始まらない）場合は、配列をそのまま返す
 * - name は tags.name にも反映する（追加時と同じ形にそろえる）
 * - tags は浅いコピー（無い・不正は既存の tags を保持）
 * - lat / lon は有限の数値以外（未指定等）は既存値を保持
 * @param {Array} items
 * @param {string} key 'local/<uuid>' 形式
 * @param {{name?: string, lat?: number, lon?: number, tags?: object}} patch
 * @returns {Array}
 */
export function updateLocalFacility(items, key, { name, lat, lon, tags } = {}) {
  if (!key || !key.startsWith('local/')) return items
  const list = Array.isArray(items) ? items : []
  if (!list.some((item) => item != null && memochoKeyOf(item) === key)) return items
  return list.map((item) => {
    if (item == null || memochoKeyOf(item) !== key) return item
    let nextTags = item.tags
    if (tags != null && typeof tags === 'object' && !Array.isArray(tags)) {
      nextTags = { ...tags }
      // name は tags.name にも反映する（追加時と同じ形にそろえる）
      if (typeof name === 'string' && name !== '') nextTags.name = name
    }
    return {
      ...item,
      name: typeof name === 'string' && name !== '' ? name : item.name,
      lat: typeof lat === 'number' && Number.isFinite(lat) ? lat : item.lat,
      lon: typeof lon === 'number' && Number.isFinite(lon) ? lon : item.lon,
      tags: nextTags,
    }
  })
}

/**
 * ギルド結果照会で確定した「UUID → 本物の OSM 型＋ID」に基づき、
 * メモ帳アイテムの付け替え（移行）を行う純粋関数（Issue #77 第3段階-1）。
 *
 * - キーが 'local/<uuid>' の全アイテム（全冊子・ごみ箱含む）を対象に、
 *   type / id を osmType / osmId へ付け替える
 * - name・memo・rating・bookId・createdAt・lat・lon・tags・cmmId・cmmUpdatedAt
 *   などの他の項目はそのまま保持する（spread で引き継ぐ）
 * - 競合保護: 同じ冊子に付け替え先キー（'<osmType>/<osmId>'）のアイテムが既に
 *   あるアイテムは、付け替えずにそのまま残し conflictCount に数える
 *   （自動で統合・削除しない）。別冊子のアイテムは独立に付け替える
 * - 対象が無ければ items は無変更（同じ参照を返す）
 *
 * @param {Array} items メモ帳アイテムの配列
 * @param {string} uuid ローカル施設の UUID（'local/' を付けない生の値）
 * @param {string} osmType OSM 型（'node' / 'way' / 'relation'）
 * @param {string} osmId OSM ID（正の十進文字列）
 * @returns {{items: Array, migratedCount: number, conflictCount: number}}
 */
export function migrateLocalFacility(items, uuid, osmType, osmId) {
  const list = Array.isArray(items) ? items : []
  if (
    typeof uuid !== 'string' || uuid === '' ||
    !VALID_TYPES.has(osmType) || osmType === 'local' ||
    typeof osmId !== 'string' || !/^[1-9][0-9]*$/.test(osmId)
  ) {
    return { items, migratedCount: 0, conflictCount: 0 }
  }
  const localKey = `local/${uuid}`
  const targetKey = `${osmType}/${osmId}`
  if (!list.some((item) => item != null && memochoKeyOf(item) === localKey)) {
    return { items, migratedCount: 0, conflictCount: 0 }
  }
  const numericId = Number(osmId)
  let migratedCount = 0
  let conflictCount = 0
  const next = list.map((item) => {
    if (item == null || memochoKeyOf(item) !== localKey) return item
    // 競合保護: 同じ冊子に付け替え先キーのアイテムが既にある場合はそのまま残す
    const targetBook = normalizeBookId(item.bookId)
    const conflict = list.some(
      (other) =>
        other != null && other !== item &&
        memochoKeyOf(other) === targetKey &&
        normalizeBookId(other.bookId) === targetBook,
    )
    if (conflict) {
      conflictCount += 1
      return item
    }
    migratedCount += 1
    return { ...item, type: osmType, id: numericId }
  })
  return { items: next, migratedCount, conflictCount }
}

/**
 * localStorage から読み、アイテムの配列を返す。
 * 未保存・壊れたJSON・配列でない・type/id が不正な要素は []（または除外）。
 */
export function loadMemocho() {
  let raw
  try {
    raw = localStorage.getItem(MEMOCHO_STORAGE_KEY)
  } catch {
    return []
  }
  if (raw == null) return []
  try {
    const data = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    // 読み取り時に bookId を正規化する（欠落・不正 → 'default'）。
    // 保存データそのものの一括書き換え（マイグレーション）は行わない
    return data
      .filter(isValidSource)
      .map((item) => ({ ...item, bookId: normalizeBookId(item.bookId) }))
  } catch {
    return []
  }
}

/** アイテムの配列を localStorage へ保存 */
export function saveMemocho(items) {
  localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify(items))
}

/** deletedAt（ごみ箱マーカー）が有効に設定されているか */
export function isDeletedItem(item) {
  return item != null && typeof item.deletedAt === 'string' && item.deletedAt !== ''
}

/** アクティブ（ごみ箱に入っていない）アイテムの配列を返す */
export function activeItems(items) {
  return (items || []).filter((item) => !isDeletedItem(item))
}

/** ごみ箱（deletedAt が設定済み）のアイテムの配列を返す */
export function trashItems(items) {
  return (items || []).filter(isDeletedItem)
}

/**
 * 配列にキーが「登録済み」かを返す（ごみ箱（論理削除）対応）。
 * 「登録済み」＝アクティブなアイテムが存在すること。ごみ箱に入っている
 * だけなら未登録として扱う（検索結果カードの「メモ帳に追加」トグルが
 * 復元操作に使えるようにするため）。
 */
export function hasMemocho(items, key) {
  return items.some((item) => memochoKeyOf(item) === key && !isDeletedItem(item))
}

/**
 * 指定の冊子内に、キー一致かつアクティブ（ごみ箱でない）なアイテムが存在するかを返す。
 * bookId は normalizeBookId で正規化して比較する。
 */
export function hasMemochoInBook(items, key, bookId) {
  const target = normalizeBookId(bookId)
  return items.some(
    (item) => memochoKeyOf(item) === key && !isDeletedItem(item) && normalizeBookId(item.bookId) === target
  )
}

/**
 * bookId が指定された場合のみその冊子にスコープする（未指定なら全アイテムが対象）。
 * @param {object} item
 * @param {string} key
 * @param {string|null|undefined} bookId
 */
function inBookScope(item, key, bookId) {
  return (
    memochoKeyOf(item) === key &&
    (bookId == null || normalizeBookId(item.bookId) === normalizeBookId(bookId))
  )
}

/**
 * 検索結果（{type, id, lat, lon, tags}）からスナップショットを作って追加し、
 * 新しい配列を返す。
 *
 * - name: tags.name → tags['name:ja'] → '名称なし' の優先順
 * - tags: 浅いコピー（元のオブジェクトと独立）
 * - memo: '' / rating: 0（未評価）/ addedAt: 現在時刻の ISO 文字列
 * - 対象冊子（bookId、未指定なら 'default'）内に同じキーのアクティブアイテムが
 *   あれば、配列をそのまま返す（同一冊子内の二重登録防止）。別冊子に同じ
 *   施設が登録されていても、対象冊子への追加は妨げない
 * - 対象冊子内に同じキーのごみ箱アイテムがあれば、それを復元（deletedAt を
 *   除去）して返す。他冊子のごみ箱アイテムは復元しない
 * - それ以外は従来どおりスナップショットを追加する（bookId は対象冊子）
 */
export function addMemocho(items, result, bookId) {
  if (!isValidSource(result)) return items

  const key = memochoKeyOf(result)
  const targetBookId = normalizeBookId(bookId)
  if (hasMemochoInBook(items, key, targetBookId)) return items
  if (
    items.some(
      (item) => memochoKeyOf(item) === key && isDeletedItem(item) && normalizeBookId(item.bookId) === targetBookId
    )
  ) {
    return restoreMemocho(items, key, targetBookId)
  }

  const tags = result.tags && typeof result.tags === 'object' ? { ...result.tags } : null
  const name =
    (tags && (tags.name || tags['name:ja'])) || '名称なし'

  const snapshot = {
    type: result.type,
    id: result.id,
    name,
    lat: typeof result.lat === 'number' ? result.lat : null,
    lon: typeof result.lon === 'number' ? result.lon : null,
    tags,
    memo: '',
    rating: 0,
    addedAt: new Date().toISOString(),
    bookId: targetBookId,
  }
  return [...items, snapshot]
}

/**
 * (Issue #76 第2段階) 公開データ（表示アイテム）の施設を指定のブックに
 * メモとして追加する（「このスクラップブックを複製する」）。
 *
 * - name / memo / rating / lat / lon / tags は source（公開データ）から引き継ぐ。
 *   cmmId / cmmUpdatedAt は引き継がない（複製では CMM の登録 ID を継承しない）。
 *   name は source.name → tags.name → tags['name:ja'] → '名称なし' の優先順。
 * - 対象ブック内に同じキー（type/id）のアクティブな登録があれば追加しない
 *   （同一ブック内の重複排除）。ごみ箱に同じキーがあれば復元する。
 * - 他のブックに同じ施設が登録されていても、追加を妨げない（省略しない）。
 * - source 内での重複（同じ osmid が複数回）は 1 件に集約する。
 *
 * @param {Array} items - 現在のメモ帳アイテム
 * @param {Array} source - 公開データの表示アイテム配列
 *        ({ type, id, name, lat, lon, tags, memo, rating })
 * @param {string} bookId - 追加先のブック ID
 * @returns {Array} 新しいアイテム配列（変更なければ元の参照）
 */
export function addCopiedBookMemos(items, source, bookId) {
  if (!Array.isArray(source) || source.length === 0) return items
  const targetBookId = normalizeBookId(bookId)
  const base = Array.isArray(items) ? items : []
  const seen = new Set()
  let result = base
  let changed = false
  for (const src of source) {
    if (!isValidSource(src)) continue
    const key = memochoKeyOf(src)
    if (seen.has(key)) continue // source 内の重複（同じ osmid の複数回）は 1 件に
    seen.add(key)
    // 対象ブック内に同じキーのアクティブな登録がある場合は追加しない
    if (hasMemochoInBook(result, key, targetBookId)) continue
    // 対象ブック内に同じキーのごみ箱の登録がある場合は復元する
    const trashed = result.some(
      (item) => memochoKeyOf(item) === key && isDeletedItem(item) && normalizeBookId(item.bookId) === targetBookId
    )
    if (trashed) {
      result = restoreMemocho(result, key, targetBookId)
      changed = true
      continue
    }
    const tags = src.tags && typeof src.tags === 'object' ? { ...src.tags } : null
    const name =
      (typeof src.name === 'string' && src.name !== '' ? src.name : null) ||
      (tags && (tags.name || tags['name:ja'])) ||
      '名称なし'
    const snapshot = {
      type: src.type,
      id: src.id,
      name,
      lat: typeof src.lat === 'number' ? src.lat : null,
      lon: typeof src.lon === 'number' ? src.lon : null,
      tags,
      memo: src.memo == null ? '' : String(src.memo),
      rating: typeof src.rating === 'number' && Number.isInteger(src.rating) && src.rating >= 0 && src.rating <= 5
        ? src.rating
        : 0,
      addedAt: new Date().toISOString(),
      bookId: targetBookId,
    }
    result = [...result, snapshot]
    changed = true
  }
  return changed ? result : items
}

/**
 * そのキーのアイテムを除いた新しい配列を返す（完全削除・ハード削除）。
 * ごみ箱（論理削除）は trashMemocho を使う。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function removeMemocho(items, key, bookId) {
  return items.filter((item) => !(inBookScope(item, key, bookId)))
}

/**
 * そのキーのアクティブアイテムを deletedAt（現在時刻の ISO 文字列）を
 * 付けてごみ箱へ移動した新しい配列を返す（論理削除）。
 * 該当キーのアクティブアイテムが無い場合は配列をそのまま返す。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function trashMemocho(items, key, bookId) {
  const found = items.some((item) => inBookScope(item, key, bookId) && !isDeletedItem(item))
  if (!found) return items
  return items.map((item) =>
    inBookScope(item, key, bookId) && !isDeletedItem(item) ? { ...item, deletedAt: new Date().toISOString() } : item
  )
}

/**
 * （一括操作）複数ソースを addMemocho で1件ずつ畳み込み、新しい配列と
 * 実際:addMemocho の戻り値が元の配列と違う（追加または復元が起きた）件数を返す。
 * 追加・復元・スキップ（登録済み）・復元安全条件は addMemocho と同じ。
 * 呼び出し側はこれを1回のストア更新にまとめられる（useMemocho.addMany）。
 *
 * @returns {{ items: Array, added: number }}
 */
export function addMemochoBulk(items, sources, bookId) {
  let next = items
  let added = 0
  if (!Array.isArray(sources)) return { items: next, added }
  for (const source of sources) {
    const result = addMemocho(next, source, bookId)
    if (result !== next) {
      next = result
      added += 1
    }
  }
  return { items: next, added }
}

/**
 * （一括操作）複数のキーを trashMemocho で1件ずつ畳み込み、新しい配列と
 * ごみ箱へ移動した件数を返す。対象は「キー一致かつ冊子スコープ内」の
 * アクティブアイテムのみ（ごみ箱内のものは数えない）。trashMemocho と同じ
 * 論理削除なので完全削除はしない。useMemocho.trashMany から使う。
 *
 * @returns {{ items: Array, trashed: number }}
 */
export function trashMemochoBulk(items, keys, bookId) {
  let next = items
  let trashed = 0
  if (!Array.isArray(keys)) return { items: next, trashed }
  for (const key of keys) {
    const result = trashMemocho(next, key, bookId)
    if (result !== next) {
      next = result
      trashed += 1
    }
  }
  return { items: next, trashed }
}

/**
 * そのキーのごみ箱アイテムを deletedAt を除去して復元した新しい配列を
 * 返す。該当キーのごみ箱アイテムが無い場合は配列をそのまま返す。
 *
 * 安全条件: 対象範囲（冊子スコープ指定時はその冊子、未指定時はメモ帳全体）に
 * 同じキーのアクティブアイテムが既に存在する場合は復元しない（配列をそのまま
 * 返す）。復元対象が複数ある場合は最初の1件だけを復元する。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function restoreMemocho(items, key, bookId) {
  if (items.some((item) => inBookScope(item, key, bookId) && !isDeletedItem(item))) return items
  if (!items.some((item) => inBookScope(item, key, bookId) && isDeletedItem(item))) return items
  let restored = false
  return items.map((item) => {
    if (!inBookScope(item, key, bookId) || !isDeletedItem(item) || restored) return item
    restored = true
    const { deletedAt, ...rest } = item
    return rest
  })
}

/**
 * そのキーのアイテムの memo を差し替えた新しい配列を返す。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function updateMemo(items, key, memo, bookId) {
  return items.map((item) => (inBookScope(item, key, bookId) ? { ...item, memo } : item))
}

/**
 * そのキーのアイテムの mapImage（地図サムネイル dataURL）を差し替えた新しい配列を返す。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function updateMapImage(items, key, mapImage, bookId) {
  return items.map((item) => (inBookScope(item, key, bookId) ? { ...item, mapImage } : item))
}

/**
 * そのキーのアイテムの rating（0〜5 の評価、0 ＝ 未評価）を差し替えた
 * 新しい配列を返す。rating が 0〜5 の整数以外の場合は変更しない。
 * bookId が指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 * （未指定の場合は従来どおりキー一致の全アイテムが対象）。
 */
export function updateRating(items, key, rating, bookId) {
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 0 || rating > 5) {
    return items
  }
  return items.map((item) => (inBookScope(item, key, bookId) ? { ...item, rating } : item))
}

/**
 * そのキーのアイテムの bookId（スクラップブックの所属）を差し替えた
 * 新しい配列を返す。bookId が空でない文字列以外の場合は変更しない。
 *
 * 衝突防止: 移動先の冊子に、同じキーのアイテム（アクティブ・ごみ箱を問わない）
 * が既に存在する場合は、配列をそのまま返す（上書きしない）。
 *
 * fromBookId が指定された場合は、その冊子に所属するアイテムだけを変更する。
 * 同じ施設が複数の冊子に登録されている場合、いずれか1冊子の登録だけを
 * 移動したい（他冊子の登録を波及させない）ため、このスコープが必要。
 * 指定されない場合は従来どおり、該当キーの全アイテムを変更する。
 */
export function updateBook(items, key, bookId, fromBookId) {
  if (typeof bookId !== 'string' || bookId === '') return items
  const target = normalizeBookId(bookId)
  if (items.some((item) => memochoKeyOf(item) === key && normalizeBookId(item.bookId) === target)) {
    return items
  }
  const from = fromBookId != null ? normalizeBookId(fromBookId) : null
  return items.map((item) => {
    if (memochoKeyOf(item) !== key) return item
    if (from != null && normalizeBookId(item.bookId) !== from) return item
    return { ...item, bookId }
  })
}

/**
 * 指定のスクラップブックの全アイテムを別のブックへ移す。
 *
 * bookId が fromBookId と一致するアイテム（ごみ箱のアイテムを含む）の bookId を
 * toBookId に置き換える。ブックを削除したとき（そのブックのメモを「デフォルト」
 * へ移す）に使う。該当アイテムが無ければ、あるいは引数が不正なら、元の配列を
 * そのまま返す（同じ参照）。
 *
 * 衝突処理: 移動先の冊子に同じキーのアクティブアイテムが存在するアイテムは、
 * 移動先でごみ箱状態（deletedAt を現在時刻で設定。既にごみ箱ならそのまま）
 * にして移動する（データを失わず、冊子内のアクティブ一意性を保つ）。
 * 衝突しないアイテムは従来どおり移動する。
 */
export function moveBookItems(items, fromBookId, toBookId) {
  if (typeof fromBookId !== 'string' || fromBookId === '') return items
  if (typeof toBookId !== 'string' || toBookId === '') return items
  const list = Array.isArray(items) ? items : []
  const from = normalizeBookId(fromBookId)
  const to = normalizeBookId(toBookId)
  if (!list.some((item) => item != null && normalizeBookId(item.bookId) === from)) return items
  // 移動先の冊子にあるアクティブアイテムのキー集合（移動するアイテム自身は除外）
  const activeTargetKeys = new Set(
    list
      .filter(
        (item) =>
          item != null &&
          normalizeBookId(item.bookId) === to &&
          normalizeBookId(item.bookId) !== from &&
          !isDeletedItem(item)
      )
      .map((item) => memochoKeyOf(item))
  )
  return list.map((item) => {
    if (item == null || normalizeBookId(item.bookId) !== from) return item
    const next = { ...item, bookId: to }
    if (!isDeletedItem(item) && activeTargetKeys.has(memochoKeyOf(item))) {
      next.deletedAt = new Date().toISOString()
    }
    return next
  })
}

/**
 * そのキーのアイテムの指定フィールドを patch で置き替えた新しい配列を返す
 * （浅いマージ）。
 *
 * - key: 'node/123' 形式。アクティブ・ごみ箱のアイテム両方が対象
 * - bookId: 任意。指定された場合は「キー一致かつその冊子」のアイテムだけを対象にする
 *   （未指定の場合は従来どおりキー一致の全アイテムが対象）
 * - patch: 置き替えるフィールドのオブジェクト（例: { cmmId, cmmUpdatedAt }）。
 *   undefined の値は無視される（既存値を潰さない）
 * - 該当キーのアイテムが無い・patch が空の場合は、元の配列をそのまま返す
 *
 * CMM 同期の結果反映（cmmId/cmmUpdatedAt・name/memo/rating/bookId の
 * 複数フィールド同時更新）で使う。
 */
export function updateItemFields(items, key, patch, bookId) {
  if (key == null || patch == null || typeof patch !== 'object' || Array.isArray(patch)) {
    return items
  }
  const clean = {}
  for (const [field, value] of Object.entries(patch)) {
    if (value !== undefined) clean[field] = value
  }
  if (Object.keys(clean).length === 0) return items
  const list = Array.isArray(items) ? items : []
  if (!list.some((item) => item != null && inBookScope(item, key, bookId))) return items
  return list.map((item) => (item != null && inBookScope(item, key, bookId) ? { ...item, ...clean } : item))
}

/**
 * CMM 同期の取り込みエントリ（new-memo）から新しいアイテムを追加する。
 *
 * entry: { key: 'node/123'（または 'local/<uuid>'）, name, memo, rating, bookId, cmmId, cmmUpdatedAt, lat, lon, [tags] }
 *
 * - key を type/id に分解して検証（node/way/relation、または local/<uuid>）。不正なら配列をそのまま返す
 *   - 'local' はローカル施設: id は非空の文字列（UUID）。数値化しない
 *   - その他は従来どおり正の有限整数を要求
 * - entry.bookId（正規化後）とキーの両方が一致するアイテムが既にあれば
 *   （アクティブ・ごみ箱いずれも）配列をそのまま返す。別冊子への取り込みは許可する
 * - フィールドは normalizeItem と同じ正規化: name が空なら '名称なし'、
 *   rating は 0〜5 の整数以外は 0、lat/lon は数値以外は null、
 *   tags はプレーンオブジェクトの場合のみ浅いコピー（無い・不正は null）、
 *   cmmId/cmmUpdatedAt は空でない文字列の場合のみ保持
 */
export function addImportedMemo(items, entry) {
  if (entry == null || typeof entry.key !== 'string') return items
  const slash = entry.key.indexOf('/')
  if (slash <= 0) return items
  const type = entry.key.slice(0, slash)
  const id = type === 'local' ? entry.key.slice(slash + 1) : Number(entry.key.slice(slash + 1))
  if (type === 'local') {
    // (Issue #77 第1段階-6) ローカル施設: id は非空の文字列（UUID）
    if (typeof id !== 'string' || id === '') return items
  } else if (!VALID_TYPES.has(type) || !Number.isFinite(id)) {
    return items
  }
  const entryBookId = normalizeBookId(entry.bookId)
  if (
    items.some(
      (item) => item != null && memochoKeyOf(item) === entry.key && normalizeBookId(item.bookId) === entryBookId
    )
  ) return items

  const snapshot = {
    type,
    id,
    name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : '名称なし',
    lat: typeof entry.lat === 'number' && Number.isFinite(entry.lat) ? entry.lat : null,
    lon: typeof entry.lon === 'number' && Number.isFinite(entry.lon) ? entry.lon : null,
    // (ピースG0) 取り込み元 Activity の OSM タグを保存する。addMemocho と同じく
    // プレーンオブジェクトのみ浅いコピーし、無い・不正な場合は null
    tags:
      entry.tags != null && typeof entry.tags === 'object' && !Array.isArray(entry.tags)
        ? { ...entry.tags }
        : null,
    memo: entry.memo == null ? '' : String(entry.memo),
    rating:
      typeof entry.rating === 'number' &&
      Number.isInteger(entry.rating) &&
      entry.rating >= 0 &&
      entry.rating <= 5
        ? entry.rating
        : 0,
    bookId: normalizeBookId(entry.bookId),
    addedAt: new Date().toISOString(),
  }
  if (typeof entry.cmmId === 'string' && entry.cmmId !== '') snapshot.cmmId = entry.cmmId
  if (typeof entry.cmmUpdatedAt === 'string' && entry.cmmUpdatedAt !== '') {
    snapshot.cmmUpdatedAt = entry.cmmUpdatedAt
  }
  return [...items, snapshot]
}

/**
 * 読み込み用の合流。キー重複は既存（current）を優先する。
 * 戻り値: { items, added, skipped }
 *   - items:   合流後の配列
 *   - added:   imported から実際に追加されたアイテム
 *   - skipped: 既存キーと重複して追加しなかった件数
 */
/**
 * 読み込み用の合流（ごみ箱（論理削除）対応）。対応キーを「bookId（正規化後）＋キー」
 * の複合にする。同じ施設でも冊子が違えば別登録として取り込む。
 * 各冊子ごとの規則:
 *   - 既存がアクティブ              → スキップ（既存を優先）
 *   - 既存がごみ箱・読み込みがアクティブ → 復元（既存の条目を読み込み側で差し替える）
 *   - 既存がごみ箱・読み込みもごみ箱  → スキップ
 *   - 既存が無かった                 → 追加（読み込み側の deletedAt があればごみ箱として）
 * 戻り値: { items, added, skipped }
 *   - items:   合流後の配列
 *   - added:   実際に追加・復元されたアイテム
 *   - skipped: 追加しなかった件数
 */
export function mergeMemocho(current, imported) {
  const items = [...current]
  const indexByKey = new Map()
  items.forEach((item, i) => {
    const key = `${normalizeBookId(item.bookId)}/${memochoKeyOf(item)}`
    if (!indexByKey.has(key)) indexByKey.set(key, i)
  })
  const added = []
  let skipped = 0

  for (const item of imported) {
    const key = `${normalizeBookId(item.bookId)}/${memochoKeyOf(item)}`
    const i = indexByKey.get(key)
    if (i !== undefined) {
      const existing = items[i]
      if (!isDeletedItem(existing)) {
        skipped += 1 // 既存アクティブを優先
      } else if (!isDeletedItem(item)) {
        items[i] = item // ごみ箱 → 復元（読み込み側で差し替え）
        added.push(item)
      } else {
        skipped += 1 // 両方ごみ箱
      }
      continue
    }
    indexByKey.set(key, items.length)
    items.push(item)
    added.push(item)
  }
  return { items, added, skipped }
}

/**
 * 書き出し用JSON文字列。
 * 形式: { app: 'machi-memocho', version: 1, items: [...], books: [{ id, name, public, bookKey }] }
 * - items: 各アイテムの bookId を正規化（欠落・不正 → 'default'）して出力
 * - books: ブックリスト（ID・名前・公開設定 public・bookKey）。省略（または []）なら空配列
 */
/**
 * 書き出し。items＋books（ID・名前・公開）を JSON 文字列にする。
 * (Issue #77 第1段階-5) 3番目の引数でギルド申請対応付け（施設 UUID → 申請リンク）を
 * 任意セクション（guildSubmissions）として含められる。空・未指定ならセクションは含めない
 * （旧形式のバックアップと同一の形になる）。
 */
export function serializeMemocho(items, books = [], guildSubmissions = null) {
  const normalizedItems = (items || []).map((item) => ({
    ...item,
    bookId: normalizeBookId(item.bookId),
  }))
  const data = {
    app: MEMOCHO_APP_ID,
    version: MEMOCHO_VERSION,
    items: normalizedItems,
    // description（冊子の説明文）も往復で持たせる
    books: normalizeBookEntries(books).map(({ id, name, public: isPublic, bookKey, description }) => ({
      id, name, public: isPublic, bookKey, ...(description !== undefined ? { description } : {}),
    })),
  }
  if (guildSubmissions != null && typeof guildSubmissions === 'object' && !Array.isArray(guildSubmissions)
    && Object.keys(guildSubmissions).length > 0) {
    data.guildSubmissions = guildSubmissions
  }
  return JSON.stringify(data)
}

function normalizeCoordinate(value, label) {
  if (value == null) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new Error(`まちメモ帳: ${label} が数値でも null でもありません`)
}

/**
 * 正規化。要素が形式を満たさなければ Error を投げる。
 */
function normalizeItem(item) {
  if (item == null || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error('まちメモ帳: 不正なアイテム形式です')
  }
  if (!VALID_TYPES.has(item.type)) {
    throw new Error(`まちメモ帳: type が不正です（${item.type}）`)
  }
  if (item.type === 'local') {
    if (typeof item.id !== 'string' || item.id === '') {
      throw new Error(`まちメモ帳: id が文字列ではありません（${item.type}）`)
    }
  } else if (typeof item.id !== 'number' || !Number.isFinite(item.id)) {
    throw new Error(`まちメモ帳: id が数値ではありません（${item.type}）`)
  }

  const lat = normalizeCoordinate(item.lat, 'lat')
  const lon = normalizeCoordinate(item.lon, 'lon')

  const name =
    typeof item.name === 'string' && item.name !== '' ? item.name : '名称なし'
  const memo = item.memo == null ? '' : String(item.memo)
  const tags =
    item.tags != null && typeof item.tags === 'object' && !Array.isArray(item.tags)
      ? { ...item.tags }
      : null
  const addedAt = typeof item.addedAt === 'string' ? item.addedAt : null
  // 削除日時（ごみ箱マーカー）。非空の文字列なら保持する（JSON の
  // 書き出し・読み込みでごみ箱の中身も復元されるようにするため）
  const deletedAt =
    typeof item.deletedAt === 'string' && item.deletedAt !== '' ? item.deletedAt : null
  // 地図サムネイル（dataURL）。画像データでない文字列や大きすぎる値は保持しない
  const mapImage =
    typeof item.mapImage === 'string' &&
    item.mapImage.startsWith('data:image/') &&
    item.mapImage.length <= 200000
      ? item.mapImage
      : null
  // 評価（0〜5、0 ＝ 未評価）。0〜5 の整数以外は未評価として扱う（寛容な方式）
  const rating =
    typeof item.rating === 'number' &&
    Number.isInteger(item.rating) &&
    item.rating >= 0 &&
    item.rating <= 5
      ? item.rating
      : 0

  // スクラップブックの所属 ID。欠落・不正は 'default'（デフォルトブック）にする
  const bookId = normalizeBookId(item.bookId)

  // OSM側削除マーク（任意）。空でない文字列なら保持する（書き出し・読み込みで
  // マークが復元されるようにするため）
  const osmDeletedAt =
    typeof item.osmDeletedAt === 'string' && item.osmDeletedAt !== '' ? item.osmDeletedAt : null

  // CMM 同期フィールド（任意）。空でない文字列なら保持する（正規化で落とさない）
  const cmmId =
    typeof item.cmmId === 'string' && item.cmmId !== '' ? item.cmmId : null
  const cmmUpdatedAt =
    typeof item.cmmUpdatedAt === 'string' && item.cmmUpdatedAt !== '' ? item.cmmUpdatedAt : null

  const normalized = {
    type: item.type,
    id: item.id,
    name,
    lat,
    lon,
    tags,
    memo,
    addedAt,
  }
  if (mapImage) normalized.mapImage = mapImage
  if (deletedAt) normalized.deletedAt = deletedAt
  normalized.rating = rating
  normalized.bookId = bookId
  if (osmDeletedAt) normalized.osmDeletedAt = osmDeletedAt
  if (cmmId) normalized.cmmId = cmmId
  if (cmmUpdatedAt) normalized.cmmUpdatedAt = cmmUpdatedAt
  return normalized
}

/**
 * バックアップ JSON のギルド申請対応付けセクション（施設 UUID → 申請リンク）を正規化する。
 * 無い（旧形式のバックアップ）→ null。
 * 存在する場合はプレーンオブジェクトを要求し、不正なキー・値の項目は除外する
 * （読みに破綻させない）。空オブジェクトなら null。
 */
function normalizeGuildSubmissions(value) {
  if (value == null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const out = {}
  for (const [key, link] of Object.entries(value)) {
    if (typeof key !== 'string' || key === '') continue
    if (link == null || typeof link !== 'object' || Array.isArray(link)) continue
    out[key] = link
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * 読み込み用。上の形式のオブジェクトと、素のアイテム配列の両方を受け付ける。
 * 各要素を検証・正規化した { items, books, guildSubmissions } を返す。
 *   - items: 正規化されたアイテム配列（bookId 込み）
 *   - books: ブックリスト（{ id, name, createdAt: null }）。旧形式（books なし）
 *            や素の配列の場合は []（ブックは復元されない）
 *   - guildSubmissions: ギルド申請対応付け（施設 UUID → 申請リンク）。
 *            旧形式のバックアップ（セクションなし）は null
 * 全体が不正（JSONでない・形式に合わない・要素が不正）の場合は Error を投げる。
 */
export function parseMemochoJSON(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('まちメモ帳: 無効な JSON です')
  }

  if (Array.isArray(data)) {
    return { items: data.map(normalizeItem), books: [], guildSubmissions: null }
  }

  if (data != null && typeof data === 'object' && Array.isArray(data.items)) {
    if (data.app !== MEMOCHO_APP_ID) {
      throw new Error('まちメモ帳: app が一致しません')
    }
    return {
      items: data.items.map(normalizeItem),
      books: normalizeBookEntries(data.books),
      guildSubmissions: normalizeGuildSubmissions(data.guildSubmissions),
    }
  }

  throw new Error('まちメモ帳: 形式が一致しません（オブジェクトの items が配列ではありません）')
}
