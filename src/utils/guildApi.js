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

/** 匿名受付（GET /submissions/intake）へパラメーターを送る共通処理。
 * 認証・Cookie・CSRF は不要（credentials: 'omit'、cache: 'no-store'）。
 * 成功時は応答の submission_id、失敗時（ネットワーク・4xx・5xx・不正な応答）は null。
 *
 * @param {URLSearchParams} params
 * @returns {Promise<{submission_id: number}|null>
 */
async function sendIntake(params) {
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
  return sendIntake(params)
}

/** 情報の間違い報告で選べる「間違っている内容の種類」（値 → 日本語ラベル） */
export const FACILITY_CORRECTION_KINDS = [
  { value: 'name', label: '名前' },
  { value: 'address', label: '住所' },
  { value: 'opening_hours', label: '営業時間' },
  { value: 'phone', label: '電話' },
  { value: 'closed', label: '閉店・移転' },
  { value: 'other', label: 'その他' },
]

// 報告内容の自由記述の上限（source_info 全体が2000文字以内になるよう余裕を持たせる）
export const FACILITY_CORRECTION_DETAIL_MAX = 1500

// 報告ごとの一意サフィックス（UUID）。external_id は報告ごとに新規の値にするため
// （同じ値だとギルド側で既存申請が返り、新規報告にならない）。
// randomUUID がない環境では 128bit の hex 32 文字にフォールバックする。
function generateReportToken() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 施設情報の間違い報告をギルドの匿名受付（GET /submissions/intake）へ送信する。
 * 未ログインでも送れる（既存の submitLocalFacilityIntake と同じ受付仕様）。
 *
 * - external_id は報告ごとに一意の値にする: 'correction-{type}-{id}-<uuid>'
 *   （例: 'correction-way-34575789-<uuid>'。許可文字（英数字と _ . : -）のみ）。
 *   'way/34575789' のようにスラッシュはギルド受付の文字制約で 400 になるため使わない。
 *   同じ external_id を使い回すと既存申請が返って新規報告にならないため、
 *   末尾に UUID を付けて報告ごとに異なる値にする（ローカル施設も同様）。
 * - OSM施設では osm_type（node / way / relation）と osm_id（IDの文字列）を送る。
 *   source_info にも報告対象（node/123 等）を明記する。手動追加施設では両パラメーターを省略する。
 * - その他のパラメーターは既存受付の仕様に合わせる:
 *     source_app（'machi-scrapbook'）、latitude / longitude、name（施設名）、
 *     tags（施設のタグを JSON 文字列化）、source_info（報告の内容を含む文）、
 *     publish_consent（'1'）
 * - 報告内容（種類のラベル＋自由記述）は source_info に含める
 *   （既存受付が source_info に情報源の説明を書くのと同じ使い方）
 * - 施設名・座標・種類・報告内容が揃わない場合は送らない（null を返す）
 * - 成功時は応答の submission_id を返す。失敗時は null
 *
 * @param {({type: 'node'|'way'|'relation', id: number}|{type: 'local', id: string}) & {name?: string, lat: number, lon: number, tags?: object}} facility OSM施設のIDは整数、手動追加施設のIDは空でない文字列
 * @param {{kind: string, detail: string}} correction 間違っている内容の種類と正しい情報の自由記述
 * @returns {Promise<{submission_id: number}|null>}
 */
export async function submitFacilityCorrectionIntake(facility, correction) {
  if (facility == null || typeof facility !== 'object') return null
  if (facility.type === 'local') {
    if (typeof facility.id !== 'string' || facility.id === '') return null
  } else if (!['node', 'way', 'relation'].includes(facility.type)) {
    return null
  } else if (!Number.isInteger(facility.id)) {
    return null
  }
  const name = facilityName(facility)
  if (!name) return null
  if (typeof facility.lat !== 'number' || !Number.isFinite(facility.lat)) return null
  if (typeof facility.lon !== 'number' || !Number.isFinite(facility.lon)) return null
  if (correction == null || typeof correction !== 'object') return null
  const kind = FACILITY_CORRECTION_KINDS.find((k) => k.value === correction.kind)
  if (!kind) return null
  const detail = correction.detail
  if (typeof detail !== 'string') return null
  const trimmed = detail.trim()
  if (trimmed === '' || trimmed.length > FACILITY_CORRECTION_DETAIL_MAX) return null
  const tags = facility.tags && typeof facility.tags === 'object' && !Array.isArray(facility.tags)
    ? facility.tags
    : {}
  const target = facility.type === 'local'
    ? `報告対象: 手動追加施設（${facility.id}）`
    : `報告対象: OSM ${facility.type}/${facility.id}`
  const sourceInfo = [
    'まちのスクラップブックから送信された施設情報の間違い報告',
    target,
    `間違っている内容の種類: ${kind.label}`,
    '報告内容:',
    trimmed,
  ].join('\n')
  const params = new URLSearchParams({
    source_app: 'machi-scrapbook',
    external_id: `correction-${facility.type}-${facility.id}-${generateReportToken()}`,
    latitude: String(facility.lat),
    longitude: String(facility.lon),
    name,
    tags: JSON.stringify(tags),
    source_info: sourceInfo,
    publish_consent: '1',
  })
  if (facility.type !== 'local') {
    params.set('osm_type', facility.type)
    params.set('osm_id', String(facility.id))
  }
  return sendIntake(params)
}

/**
 * ギルド結果照会（POST /submissions/resolve、Issue #77 第3段階-1）。
 *
 * 手動追加施設の UUID（external_id）に対し、ギルド側で確定した
 * 「UUID → 本物の OSM 型＋ID」の対応を引く。匿名（認証・Cookie・CSRF 不要）。
 *
 * - 重複を除いて初出順に並べ、100件ずつに分けて順に POST する
 *   （上限は重複除去前の件数で判定されるため、送る前に除く）
 * - 応答は検証し、正しい対応だけを返す:
 *   external_id が今回要求した集合に含まれる／osm_type が node・way・relation の
 *   いずれか／osm_id・version が正の十進文字列（/^[1-9][0-9]*$/）。不正な項目は黙って捨てる
 * - mappings に含まれないことは「未確定」を意味するだけで、削除・巻き戻しの指示ではない
 * - 失敗（HTTP エラー・ネットワーク・JSON 不正・想定外の応答）は null を返す
 *   （空配列＝全件未確定とは区別する）
 *
 * @param {string[]} externalIds UUID の配列（'local/' を付けない生の値）
 * @returns {Promise<Array<{external_id: string, osm_type: string, osm_id: string, version: string}>|null>}
 */
const RESOLVE_CHUNK_SIZE = 100
const RESOLVE_OSM_TYPES = new Set(['node', 'way', 'relation'])
const POSITIVE_DECIMAL = /^[1-9][0-9]*$/

export async function resolveGuildMappings(externalIds) {
  if (!Array.isArray(externalIds)) return null
  // 重複を除いて初出順に保つ（上限は重複除去前の件数で判定される）
  const seen = new Set()
  const ids = []
  for (const id of externalIds) {
    if (typeof id !== 'string' || id === '') continue
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  if (ids.length === 0) return []

  const mappings = []
  for (let i = 0; i < ids.length; i += RESOLVE_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + RESOLVE_CHUNK_SIZE)
    let response
    try {
      response = await fetch(`${GUILD_API_BASE}/submissions/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({ source_app: 'machi-scrapbook', external_ids: chunk }),
      })
    } catch {
      return null
    }
    if (!response.ok) return null
    let data
    try {
      data = await response.json()
    } catch {
      return null
    }
    if (data == null || typeof data !== 'object' || !Array.isArray(data.mappings)) return null
    for (const entry of data.mappings) {
      if (entry == null || typeof entry !== 'object') continue
      if (!seen.has(entry.external_id)) continue // 今回要求しなかった ID は捨てる
      if (!RESOLVE_OSM_TYPES.has(entry.osm_type)) continue
      if (typeof entry.osm_id !== 'string' || !POSITIVE_DECIMAL.test(entry.osm_id)) continue
      if (typeof entry.version !== 'string' || !POSITIVE_DECIMAL.test(entry.version)) continue
      mappings.push({
        external_id: entry.external_id,
        osm_type: entry.osm_type,
        osm_id: entry.osm_id,
        version: entry.version,
      })
    }
  }
  return mappings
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
