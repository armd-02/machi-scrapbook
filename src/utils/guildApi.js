export const GUILD_API_BASE = 'https://guild-api.openacrossbase.net/api'

// セッションの CSRF トークンは、このモジュールのメモリ内だけに保持する。
let csrfToken = null

export class GuildApiError extends Error {
  constructor(message, status, retryAfter = null) {
    super(message)
    this.name = 'GuildApiError'
    this.status = status
    if (status === 429) this.retryAfter = retryAfter
  }
}

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(`${GUILD_API_BASE}${path}`, {
      ...options,
      method: options.method ?? 'GET',
      credentials: 'include',
    })
  } catch {
    throw new GuildApiError('ギルド API に接続できませんでした。', 0)
  }
  if (!response.ok) {
    const header = response.status === 429 ? response.headers.get('Retry-After') : null
    const seconds = header !== null && /^\d+$/.test(header.trim()) ? Number(header) : NaN
    throw new GuildApiError(
      `ギルド API のリクエストに失敗しました（${response.status}）。`,
      response.status,
      Number.isFinite(seconds) ? seconds : null,
    )
  }
  try {
    return { data: await response.json(), status: response.status }
  } catch {
    throw new GuildApiError('ギルド API の応答を読み取れませんでした。', response.status)
  }
}

export async function fetchGuildMe() {
  const { data } = await request('/me')
  csrfToken = data.csrf_token ?? null
  return { user: data.user, csrfToken }
}

export function guildLoginUrl() {
  return `${GUILD_API_BASE}/auth/login?return_app=machi-scrapbook`
}

async function mutate(path, method, body) {
  if (!csrfToken) await fetchGuildMe()
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body),
  })
}

/** ログイン不要の匿名受付（GET /submissions/intake）に送る source_info 固定文（簡潔に） */
export const GUILD_INTAKE_SOURCE_INFO = 'まちのスクラップブックで手動追加された施設'

/**
 * ローカル施設（type 'local'、id = UUID）の施設名を解決する。
 * トップレベルの name、次いで tags.name / tags['name:ja']（addMemocho と同じ順）。
 * 空・無い場合は null を返す。
 */
function facilityName(facility) {
  if (typeof facility.name === 'string' && facility.name !== '') return facility.name
  const tags = facility.tags && typeof facility.tags === 'object' && !Array.isArray(facility.tags) ? facility.tags : null
  if (tags && typeof tags.name === 'string' && tags.name !== '') return tags.name
  if (tags && typeof tags['name:ja'] === 'string' && tags['name:ja'] !== '') return tags['name:ja']
  return null
}

/**
 * ローカル施設をギルドの匿名受付（GET /submissions/intake）へ送信する。
 *
 * - 認証・Cookie・CSRF は不要。fetch は credentials: 'omit'、cache: 'no-store'
 * - パラメーター: source_app（'machi-scrapbook'）、external_id（施設のUUID）、
 *   latitude / longitude、name（施設名）、tags（タグオブジェクトを JSON 文字列化）、
 *   source_info（固定文）、publish_consent（'1'）
 * - 施設名が空の施設は送らない（null を返し、未送信のままにする）
 * - 成功時は応答の submission_id を返す。失敗時（ネットワーク・4xx・5xx・
 *   不正な応答）は null を返し、呼び出し側が「未送信のまま」にできる形にする
 *
 * @param {{type: 'local', id: string, name?: string, lat: number, lon: number, tags?: object}} facility
 * @returns {Promise<{submission_id: number}|null>}
 */
export async function submitLocalFacilityIntake(facility) {
  if (facility == null || typeof facility !== 'object' || facility.type !== 'local') return null
  if (typeof facility.id !== 'string' || facility.id === '') return null
  const name = facilityName(facility)
  if (!name) return null
  if (typeof facility.lat !== 'number' || !Number.isFinite(facility.lat)) return null
  if (typeof facility.lon !== 'number' || !Number.isFinite(facility.lon)) return null
  const tags = facility.tags && typeof facility.tags === 'object' && !Array.isArray(facility.tags)
    ? facility.tags
    : {}
  const params = new URLSearchParams({
    source_app: 'machi-scrapbook',
    external_id: facility.id,
    latitude: String(facility.lat),
    longitude: String(facility.lon),
    name,
    tags: JSON.stringify(tags),
    source_info: GUILD_INTAKE_SOURCE_INFO,
    publish_consent: '1',
  })
  let response
  try {
    response = await fetch(`${GUILD_API_BASE}/submissions/intake?${params}`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    })
  } catch {
    return null
  }
  if (!response.ok) return null
  try {
    const data = await response.json()
    if (
      data != null && typeof data === 'object' &&
      typeof data.submission_id === 'number' && Number.isFinite(data.submission_id)
    ) {
      return { submission_id: data.submission_id }
    }
    return null
  } catch {
    return null
  }
}

export async function createSubmission(payload) {
  const { data, status } = await mutate('/submissions', 'POST', payload)
  return { submission: data.submission, created: status === 201 }
}

export async function listSubmissions({ before, status } = {}) {
  const query = new URLSearchParams()
  if (before != null) query.set('before', before)
  if (status != null) query.set('status', status)
  const suffix = query.size ? `?${query}` : ''
  const { data } = await request(`/submissions${suffix}`)
  return {
    submissions: data.submissions,
    nextBefore: typeof data.next_before === 'number' && Number.isFinite(data.next_before)
      ? data.next_before : null,
  }
}

export async function getSubmission(id) {
  const { data } = await request(`/submissions/${encodeURIComponent(id)}`)
  return { submission: data.submission }
}

export async function patchSubmission(id, body) {
  const { data } = await mutate(`/submissions/${encodeURIComponent(id)}`, 'PATCH', body)
  return { submission: data.submission }
}

const CATEGORY_KEYS = new Set([
  'amenity', 'shop', 'office', 'tourism', 'leisure', 'healthcare', 'craft',
  'historic', 'emergency', 'man_made', 'public_transport', 'railway', 'aeroway', 'building', 'sport',
])
const hasLength = (value, max) => typeof value === 'string' && value.length >= 1 && value.length <= max

export function validateSubmissionPayload(payload) {
  const p = payload ?? {}
  const errors = []
  if (!hasLength(p.external_id, 128) || !/^[A-Za-z0-9_.:-]+$/.test(p.external_id)) {
    errors.push('external_id は英数字と _ . : - の1〜128文字で指定してください。')
  }
  if (!Number.isFinite(p.latitude) || p.latitude < -90 || p.latitude > 90) {
    errors.push('緯度は -90〜90 の有限数値で指定してください。')
  }
  if (!Number.isFinite(p.longitude) || p.longitude < -180 || p.longitude > 180) {
    errors.push('経度は -180〜180 の有限数値で指定してください。')
  }
  if (!hasLength(p.name, 120)) errors.push('施設名は1〜120文字の文字列で指定してください。')
  if (!hasLength(p.source_info, 2000)) errors.push('情報源は1〜2000文字の文字列で指定してください。')
  if (p.publish_consent !== true) errors.push('公開への同意が必要です。')
  if (!p.tags || typeof p.tags !== 'object' || Array.isArray(p.tags)) {
    errors.push('tags は1〜12組のオブジェクトで指定してください。')
  } else {
    const entries = Object.entries(p.tags)
    if (entries.length < 1 || entries.length > 12) errors.push('tags は1〜12組で指定してください。')
    if (entries.some(([key]) => !/^[a-z][A-Za-z0-9_:]{0,63}$/.test(key))) {
      errors.push('タグのキーは小文字英字で始まる英数字・_・: の64文字以内で指定してください。')
    }
    if (entries.some(([, value]) => !hasLength(value, 120) || /[\u0000-\u001f\u007f-\u009f]/.test(value))) {
      errors.push('タグの値は制御文字を含まない1〜120文字の文字列で指定してください。')
    }
    if (!entries.some(([key]) => CATEGORY_KEYS.has(key))) errors.push('施設の分類を示すタグを1つ以上指定してください。')
  }
  return errors
}
