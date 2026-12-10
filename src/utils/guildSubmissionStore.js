/**
 * 施設 UUID（申請の external_id）とギルド申請の対応付けキャッシュ。
 * 表示・再確認のためだけに使い、申請状態・操作可否の権威はサーバー側にある。
 * 認証情報・CSRF トークン・Cookie は保存しない。指定の8項目のみ保存する。
 */
const STORAGE_KEY = 'machi-guild-submissions-v1'

export const SUBMISSION_STATUSES = Object.freeze([
  'pending', 'returned', 'rejected', 'approved', 'completed', 'cancelled',
])

const STATUS_TEXT = {
  pending: ['審査待ち', '申請を受け付け、審査を待っています。'],
  returned: ['差戻し', '内容を確認・修正して、再提出できます。'],
  rejected: ['却下', '審査の結果、申請は却下されました。'],
  approved: ['承認済み・マッピング待ち', '申請が承認され、OpenStreetMapへのマッピングを待っています。'],
  completed: ['OpenStreetMap地物確認済み', '申請に対応するOpenStreetMapの地物が確認されました。'],
  cancelled: ['取消', '申請は取り消されました。'],
}

export function submissionStatusInfo(status) {
  if (!SUBMISSION_STATUSES.includes(status)) return null
  const [label, description] = STATUS_TEXT[status]
  return { label, description, canResubmit: status === 'returned', canCancel: status === 'pending' || status === 'returned' }
}

const FIELDS = ['submissionId', 'status', 'version', 'requestId', 'osmType', 'osmId', 'reviewComment', 'updatedAt']
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const validKey = (key) => typeof key === 'string' && key.trim() !== ''

function normalizeLink(link) {
  // 複雑な値を保持せず、想定外のデータや追加の秘密情報の混入を防ぐ。
  return Object.fromEntries(FIELDS.map((field) => {
    const value = link[field]
    return [field, typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? value : null]
  }))
}

function readLinks() {
  const raw = localStorage.getItem(STORAGE_KEY)
  try {
    const data = JSON.parse(raw)
    if (!isRecord(data) || Object.entries(data).some(([key, link]) => !validKey(key) || !isRecord(link))) return {}
    return Object.fromEntries(Object.entries(data).map(([key, link]) => [key, normalizeLink(link)]))
  } catch {
    return {}
  }
}

/** 未保存・壊れた形式・読み取り失敗は空オブジェクト。 */
export function loadSubmissionLinks() {
  try {
    return readLinks()
  } catch {
    return {}
  }
}

/** 成功時は保存後の全体、失敗時は null。読み取り失敗時も上書きしない。 */
export function saveSubmissionLink(facilityUuid, link) {
  if (!validKey(facilityUuid) || !isRecord(link)) return null
  try {
    const links = readLinks()
    const normalized = normalizeLink(link)
    if (link.updatedAt == null) normalized.updatedAt = new Date().toISOString()
    // __proto__ なども通常のキーとして扱う。
    Object.defineProperty(links, facilityUuid, { value: normalized, enumerable: true, configurable: true, writable: true })
    localStorage.setItem(STORAGE_KEY, JSON.stringify(links))
    return links
  } catch {
    return null
  }
}

/**
 * バックアップ JSON の guildSubmissions セクション（施設 UUID → 申請リンク）を
 * ストアへ書き戻す（Issue #77 第1段階-5）。既存の対応付けを保持しつつ、
 * セクションの項目を正規化して上書きする。セクションが無い（null）・空の場合は
 * 何もせず 0 を返す（既存の対応付けを消さない）。
 * 失敗時は null を返し、既存の保存内容は上書きしない。
 * 戻り値: 書き戻した項目の数（成功時）、null（失敗時）
 */
export function restoreSubmissionLinks(links) {
  if (links == null || typeof links !== 'object' || Array.isArray(links)) return 0
  const normalized = {}
  let count = 0
  for (const [key, link] of Object.entries(links)) {
    if (!validKey(key) || !isRecord(link)) continue
    normalized[key] = normalizeLink(link)
    count += 1
  }
  if (count === 0) return 0
  try {
    const current = readLinks()
    const merged = { ...current, ...normalized }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
    return count
  } catch {
    return null
  }
}

/** 成功時は削除後の全体、保存・読み取り失敗時は null。 */
export function removeSubmissionLink(facilityUuid) {
  if (!validKey(facilityUuid)) return null
  try {
    const links = readLinks()
    delete links[facilityUuid]
    localStorage.setItem(STORAGE_KEY, JSON.stringify(links))
    return links
  } catch {
    return null
  }
}

export function getSubmissionLink(facilityUuid) {
  if (!validKey(facilityUuid)) return null
  const links = loadSubmissionLinks()
  return Object.hasOwn(links, facilityUuid) ? links[facilityUuid] : null
}
