import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

let api
let fetchMock
const valid = () => ({ external_id: 'machi_1.test:x-y', latitude: 35, longitude: 135, name: '施設', source_info: '現地調査', publish_consent: true, tags: { amenity: 'cafe' } })
function respond(data, status = 200, headers = {}) {
  fetchMock.mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => data })
}
async function login() {
  respond({ user: { osm_user_id: 123 }, csrf_token: 'csrf-test' })
  return api.fetchGuildMe()
}
beforeEach(async () => {
  vi.resetModules()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  api = await import('../guildApi.js')
})
afterEach(() => vi.unstubAllGlobals())

describe('guild API client', () => {
  it('fetches /me with credentials and returns user and token', async () => {
    expect(await login()).toEqual({ user: { osm_user_id: 123 }, csrfToken: 'csrf-test' })
    expect(fetchMock).toHaveBeenCalledWith(`${api.GUILD_API_BASE}/me`, { method: 'GET', credentials: 'include' })
  })
  it('supports a logged-out user', async () => {
    respond({ user: null, csrf_token: 'anonymous' })
    expect(await api.fetchGuildMe()).toEqual({ user: null, csrfToken: 'anonymous' })
  })
  it('returns the absolute login URL', () => {
    expect(api.guildLoginUrl()).toBe('https://guild-api.openacrossbase.net/api/auth/login?return_app=machi-scrapbook')
  })
  it.each([201, 200])('creates with CSRF automatically and handles %i', async status => {
    respond({ user: {}, csrf_token: 'auto-token' })
    respond({ submission: { id: 1 } }, status)
    expect(await api.createSubmission(valid())).toEqual({ submission: { id: 1 }, created: status === 201 })
    expect(fetchMock).toHaveBeenLastCalledWith(`${api.GUILD_API_BASE}/submissions`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'auto-token' }, body: JSON.stringify(valid()),
    })
  })
  it('reuses the token and sends version and action in PATCH', async () => {
    await login()
    for (const action of ['resubmit', 'cancel']) {
      respond({ submission: { id: 7 } })
      expect(await api.patchSubmission(7, { version: 2, action })).toEqual({ submission: { id: 7 } })
      expect(fetchMock).toHaveBeenLastCalledWith(`${api.GUILD_API_BASE}/submissions/7`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-test' }, body: JSON.stringify({ version: 2, action }),
      })
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
  it('gets an individual submission', async () => {
    respond({ submission: { id: 8 } })
    expect(await api.getSubmission(8)).toEqual({ submission: { id: 8 } })
    expect(fetchMock).toHaveBeenCalledWith(`${api.GUILD_API_BASE}/submissions/8`, { method: 'GET', credentials: 'include' })
  })
  it('builds and encodes pagination and status query parameters', async () => {
    respond({ submissions: [], next_before: 12 })
    expect(await api.listSubmissions({ before: 20, status: 'pending & returned' })).toEqual({ submissions: [], nextBefore: 12 })
    expect(fetchMock.mock.calls[0][0]).toBe(`${api.GUILD_API_BASE}/submissions?before=20&status=pending+%26+returned`)
  })
  it.each([undefined, null, '12', NaN, Infinity])('normalizes nonnumeric cursors: %s', async cursor => {
    respond({ submissions: [], next_before: cursor })
    expect((await api.listSubmissions()).nextBefore).toBeNull()
    expect(fetchMock.mock.calls[0][0]).toBe(`${api.GUILD_API_BASE}/submissions`)
  })
  it.each([400, 401, 403, 404, 409, 422, 429])('preserves HTTP status %i', async status => {
    respond({}, status, { 'Retry-After': '45' })
    const error = await api.getSubmission(1).catch(e => e)
    expect(error).toBeInstanceOf(api.GuildApiError)
    expect(error).toBeInstanceOf(Error)
    expect(error.status).toBe(status)
    if (status === 429) expect(error.retryAfter).toBe(45)
  })
  it.each([undefined, 'invalid', '-1', 'Infinity'])('uses null for invalid Retry-After: %s', async value => {
    respond({}, 429, value === undefined ? {} : { 'Retry-After': value })
    await expect(api.listSubmissions()).rejects.toMatchObject({ status: 429, retryAfter: null })
  })
  it('wraps network failures', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(api.fetchGuildMe()).rejects.toMatchObject({ name: 'GuildApiError', status: 0 })
  })
  it('stops a mutation if CSRF initialization fails', async () => {
    respond({}, 401)
    await expect(api.createSubmission(valid())).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('submitLocalFacilityIntake（Issue #77 第2段階: 匿名受付）', () => {
  const facility = { type: 'local', id: 'uuid-1234', name: 'テスト喫茶店', lat: 34.8, lon: 135.5, tags: { name: 'テスト喫茶店', amenity: 'cafe' } }

  it('パラメータを正しく組み立てて GET する（tags は JSON 文字列、publish_consent は 1）', async () => {
    respond({ submission_id: 123 }, 201)
    expect(await api.submitLocalFacilityIntake(facility)).toEqual({ submission_id: 123 })
    const expected = new URLSearchParams({
      source_app: 'machi-scrapbook',
      external_id: 'uuid-1234',
      latitude: '34.8',
      longitude: '135.5',
      name: 'テスト喫茶店',
      tags: JSON.stringify({ name: 'テスト喫茶店', amenity: 'cafe' }),
      source_info: api.GUILD_INTAKE_SOURCE_INFO,
      publish_consent: '1',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      `${api.GUILD_API_BASE}/submissions/intake?${expected}`,
      { method: 'GET', credentials: 'omit', cache: 'no-store' },
    )
  })

  it.each([200, 201])('状態 %i（新規・再送）で submission_id を返す', async (status) => {
    respond({ submission_id: 123 }, status)
    expect(await api.submitLocalFacilityIntake(facility)).toEqual({ submission_id: 123 })
  })

  it.each([400, 403, 500])('失敗（%i）は null を返す（未送信のまま）', async (status) => {
    respond({ error: 'bad' }, status)
    expect(await api.submitLocalFacilityIntake(facility)).toBeNull()
  })

  it('ネットワーク失敗は null を返す', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.submitLocalFacilityIntake(facility)).toBeNull()
  })

  it('不正な応答（JSON でない・submission_id なし）は null を返す', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, headers: new Headers(), json: async () => ({}) })
    expect(await api.submitLocalFacilityIntake(facility)).toBeNull()
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, headers: new Headers(), json: async () => { throw new Error('bad json') } })
    expect(await api.submitLocalFacilityIntake(facility)).toBeNull()
  })

  it('施設名が空の施設は送らない（fetch は呼ばれない）', async () => {
    expect(await api.submitLocalFacilityIntake({ ...facility, name: '', tags: null })).toBeNull()
    expect(await api.submitLocalFacilityIntake({ ...facility, name: '', tags: {} })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('name が無いが tags.name がある場合は tags の名前で送る', async () => {
    respond({ submission_id: 1 }, 201)
    expect(await api.submitLocalFacilityIntake({ type: 'local', id: 'uuid-1234', lat: 34.8, lon: 135.5, tags: { name: 'タグ名' } })).toEqual({ submission_id: 1 })
    expect(fetchMock.mock.calls[0][0]).toContain(`name=${encodeURIComponent('タグ名')}`)
  })

  it('ローカル施設でない（OSM 地物・非 object）は送らない', async () => {
    expect(await api.submitLocalFacilityIntake({ type: 'node', id: 123, name: 'x', lat: 1, lon: 1, tags: { name: 'x' } })).toBeNull()
    expect(await api.submitLocalFacilityIntake(null)).toBeNull()
    expect(await api.submitLocalFacilityIntake('local/uuid')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lat/lon が有限数値でない場合は送らない', async () => {
    expect(await api.submitLocalFacilityIntake({ ...facility, lat: NaN })).toBeNull()
    expect(await api.submitLocalFacilityIntake({ ...facility, lon: undefined })).toBeNull()
    expect(await api.submitLocalFacilityIntake({ ...facility, lat: '34.8' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('submitFacilityCorrectionIntake（情報の間違い報告: ギルド匿名受付）', () => {
  const osmFacility = { type: 'node', id: 123456, lat: 34.8, lon: 135.5, tags: { name: 'テスト喫茶店', amenity: 'cafe' } }
  const correction = { kind: 'opening_hours', detail: '営業時間は火〜日の 10:00〜18:00 のはずです' }
  // external_id の報告ごとの一意サフィックス（UUID または 128bit hex フォールバック）
  const tokenPattern = '[0-9a-f-]{32,36}'

  it('パラメータを正しく組み立てて GET する（external_id は報告ごとに一意、報告対象と報告内容は source_info）', async () => {
    respond({ submission_id: 321 }, 201)
    expect(await api.submitFacilityCorrectionIntake(osmFacility, correction)).toEqual({ submission_id: 321 })
    const url = new URL(fetchMock.mock.calls[0][0])
    const params = url.searchParams
    expect(url.origin + url.pathname).toBe(`${api.GUILD_API_BASE}/submissions/intake`)
    // external_id は許可文字のみ・報告ごとに一意（correction-{type}-{id}-<uuid>）
    expect(params.get('external_id')).toMatch(new RegExp(`^correction-node-123456-${tokenPattern}$`))
    expect(params.get('external_id')).toMatch(/^[A-Za-z0-9_.:-]+$/)
    expect(params.get('source_app')).toBe('machi-scrapbook')
    expect(params.get('latitude')).toBe('34.8')
    expect(params.get('longitude')).toBe('135.5')
    expect(params.get('name')).toBe('テスト喫茶店')
    expect(params.get('tags')).toBe(JSON.stringify({ name: 'テスト喫茶店', amenity: 'cafe' }))
    expect(params.get('publish_consent')).toBe('1')
    expect(params.get('source_info')).toBe([
      'まちのスクラップブックから送信された施設情報の間違い報告',
      '報告対象: OSM node/123456',
      '間違っている内容の種類: 営業時間',
      '報告内容:',
      '営業時間は火〜日の 10:00〜18:00 のはずです',
    ].join('\n'))
  })

  it('external_id は報告ごとに異なる値になる（既存申請を返さない）', async () => {
    respond({ submission_id: 1 }, 201)
    await api.submitFacilityCorrectionIntake(osmFacility, correction)
    respond({ submission_id: 2 }, 201)
    await api.submitFacilityCorrectionIntake(osmFacility, correction)
    const ids = fetchMock.mock.calls.map((call) => new URL(call[0]).searchParams.get('external_id'))
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
    expect(ids[0]).toMatch(new RegExp(`^correction-node-123456-${tokenPattern}$`))
    expect(ids[1]).toMatch(new RegExp(`^correction-node-123456-${tokenPattern}$`))
  })

  it.each([
    ['node', 1], ['way', 2], ['relation', 3],
  ])('OSM 地物（%s/%i）の型とIDを構造化項目と source_info に含める', async (type, id) => {
    respond({ submission_id: 1 }, 201)
    expect(await api.submitFacilityCorrectionIntake({ type, id, tags: { name: 'x' }, lat: 1, lon: 1 }, correction)).toEqual({ submission_id: 1 })
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams
    expect(params.get('external_id')).toMatch(new RegExp(`^correction-${type}-${id}-${tokenPattern}$`))
    expect(params.get('source_info')).toContain(`報告対象: OSM ${type}/${id}`)
    expect(params.get('osm_type')).toBe(type)
    expect(params.get('osm_id')).toBe(String(id))
  })

  it('ローカル施設の external_id も報告ごとに一意（correction-local-<uuid>-<token>）', async () => {
    respond({ submission_id: 2 }, 201)
    expect(await api.submitFacilityCorrectionIntake({ type: 'local', id: 'uuid-1234', name: 'x', lat: 1, lon: 1 }, correction)).toEqual({ submission_id: 2 })
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams
    expect(params.get('external_id')).toMatch(new RegExp(`^correction-local-uuid-1234-${tokenPattern}$`))
    expect(params.get('source_info')).toContain('報告対象: 手動追加施設（uuid-1234）')
    expect(params.has('osm_type')).toBe(false)
    expect(params.has('osm_id')).toBe(false)
  })

  it.each([200, 201])('状態 %i で submission_id を返す', async (status) => {
    respond({ submission_id: 7 }, status)
    expect(await api.submitFacilityCorrectionIntake(osmFacility, correction)).toEqual({ submission_id: 7 })
  })

  it.each([400, 403, 500])('失敗（%i）は null を返す', async (status) => {
    respond({ error: 'bad' }, status)
    expect(await api.submitFacilityCorrectionIntake(osmFacility, correction)).toBeNull()
  })

  it('ネットワーク失敗・不正な応答は null を返す', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.submitFacilityCorrectionIntake(osmFacility, correction)).toBeNull()
    fetchMock.mockResolvedValueOnce({ ok: true, status: 201, headers: new Headers(), json: async () => ({}) })
    expect(await api.submitFacilityCorrectionIntake(osmFacility, correction)).toBeNull()
  })

  it('tags が無い・配列のの場合は空オブジェクトとして送る', async () => {
    respond({ submission_id: 1 }, 201)
    expect(await api.submitFacilityCorrectionIntake({ type: 'node', id: 1, tags: null, lat: 1, lon: 1, name: 'x' }, correction)).toEqual({ submission_id: 1 })
    expect(fetchMock.mock.calls[0][0]).toContain(`tags=${encodeURIComponent('{}')}`)
  })

  it('施設名が解決できない施設は送らない（fetch は呼ばれない）', async () => {
    expect(await api.submitFacilityCorrectionIntake({ type: 'node', id: 1, lat: 1, lon: 1, tags: {} }, correction)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('不正な施設（null・文字列・不正な型/ID）は送らない', async () => {
    expect(await api.submitFacilityCorrectionIntake(null, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake('node/123', correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ type: 'node', id: 'x', name: 'x', lat: 1, lon: 1 }, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ type: 'node', id: 1.5, name: 'x', lat: 1, lon: 1 }, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ type: 'unknown', id: 1, name: 'x', lat: 1, lon: 1 }, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ type: 'local', id: '', name: 'x', lat: 1, lon: 1 }, correction)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lat/lon が有限数値でない場合は送らない', async () => {
    expect(await api.submitFacilityCorrectionIntake({ ...osmFacility, lat: NaN }, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ ...osmFacility, lon: undefined }, correction)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake({ ...osmFacility, lat: '34.8' }, correction)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('不正な報告（null・不正な kind・空・上限超の detail）は送らない', async () => {
    expect(await api.submitFacilityCorrectionIntake(osmFacility, null)).toBeNull()
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'nope', detail: 'x' })).toBeNull()
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'name' })).toBeNull()
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'name', detail: '   ' })).toBeNull()
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'name', detail: 123 })).toBeNull()
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'name', detail: 'あ'.repeat(api.FACILITY_CORRECTION_DETAIL_MAX + 1) })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('detail の前後の空白はtrimmed して source_info に含める', async () => {
    respond({ submission_id: 1 }, 201)
    expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: 'phone', detail: '  03-1234-5678  ' })).toEqual({ submission_id: 1 })
    const sourceInfo = new URL(fetchMock.mock.calls[0][0]).searchParams.get('source_info')
    expect(sourceInfo).toContain('間違っている内容の種類: 電話')
    expect(sourceInfo).toContain('報告内容:\n03-1234-5678')
  })

  it('種類は6種すべて送れる（ラベルが source_info に入る）', async () => {
    expect(api.FACILITY_CORRECTION_KINDS.map((k) => k.value)).toEqual(['name', 'address', 'opening_hours', 'phone', 'closed', 'other'])
    for (const k of api.FACILITY_CORRECTION_KINDS) {
      fetchMock.mockResolvedValueOnce({ ok: true, status: 201, headers: new Headers(), json: async () => ({ submission_id: 1 }) })
      expect(await api.submitFacilityCorrectionIntake(osmFacility, { kind: k.value, detail: 'x' })).toEqual({ submission_id: 1 })
      const sourceInfo = new URL(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0]).searchParams.get('source_info')
      expect(sourceInfo).toContain(`間違っている内容の種類: ${k.label}`)
    }
  })
})

describe('validateSubmissionPayload', () => {
  it('accepts a valid payload', () => expect(api.validateSubmissionPayload(valid())).toEqual([]))
  it('accepts inclusive limits', () => {
    expect(api.validateSubmissionPayload({ ...valid(), external_id: 'x'.repeat(128), latitude: -90, longitude: 180, name: '名'.repeat(120), source_info: '源'.repeat(2000), tags: { amenity: 'x'.repeat(120), ['a'.repeat(64)]: 'ok' } })).toEqual([])
    expect(api.validateSubmissionPayload({ ...valid(), latitude: 90, longitude: -180 })).toEqual([])
  })
  const invalidCases = [
    ...['', 'x'.repeat(129), 'space id', '日本語', null, 1, 'abc\n'].map(value => ['external_id', value]),
    ...[-91, 91, NaN, Infinity, '35', null].map(value => ['latitude', value]),
    ...[-181, 181, NaN, -Infinity, '135', null].map(value => ['longitude', value]),
    ...['', 'x'.repeat(121), null, 1].map(value => ['name', value]),
    ...['', 'x'.repeat(2001), null, 1].map(value => ['source_info', value]),
    ...[false, 'true', 1, undefined].map(value => ['publish_consent', value]),
    ...[null, [], 'tags', {}, Object.fromEntries([['amenity', 'cafe'], ...Array.from({ length: 12 }, (_, i) => [`key${i}`, 'x'])]),
      { Amenity: 'cafe' }, { '1key': 'x', amenity: 'cafe' }, { 'bad-key': 'x', amenity: 'cafe' }, { ['a'.repeat(65)]: 'x', amenity: 'cafe' },
      { amenity: '' }, { amenity: 'x'.repeat(121) }, { amenity: 3 }, { amenity: 'a\nb' }, { amenity: '\u0000' }, { amenity: '\u007f' }, { amenity: '\u0085' }, { name: '分類なし' },
    ].map(value => ['tags', value]),
  ]
  it.each(invalidCases)('rejects invalid %s (%j)', (field, value) => {
    const errors = api.validateSubmissionPayload({ ...valid(), [field]: value })
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.every(error => typeof error === 'string' && /[ぁ-んァ-ン一-龠]/.test(error))).toBe(true)
  })
  it('handles missing payload', () => expect(api.validateSubmissionPayload()).toHaveLength(7))
  it.each('amenity shop office tourism leisure healthcare craft historic emergency man_made public_transport railway aeroway building sport'.split(' '))('accepts category %s', key => {
    expect(api.validateSubmissionPayload({ ...valid(), tags: { [key]: 'yes' } })).toEqual([])
  })
  it('accepts twelve tags and valid key characters', () => {
    const tags = Object.fromEntries([['amenity', 'cafe'], ...Array.from({ length: 11 }, (_, i) => [`key:Part_${i}`, 'yes'])])
    expect(api.validateSubmissionPayload({ ...valid(), tags })).toEqual([])
  })
})

describe('resolveGuildMappings（結果照会・POST /submissions/resolve）', () => {
  const ok = (mappings) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ mappings }) })
  const map = (external_id, extra = {}) => ({ external_id, osm_type: 'node', osm_id: '14465287286', version: '1', ...extra })

  it('匿名 POST（Content-Type・credentials: omit・source_app・external_ids）で照会する', async () => {
    fetchMock.mockResolvedValueOnce(ok([map('uuid-a')]))
    const result = await api.resolveGuildMappings(['uuid-a'])
    expect(result).toEqual([map('uuid-a')])
    expect(fetchMock).toHaveBeenCalledWith(`${api.GUILD_API_BASE}/submissions/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ source_app: 'machi-scrapbook', external_ids: ['uuid-a'] }),
    })
  })

  it('重複を除いて初出順に保つ', async () => {
    fetchMock.mockResolvedValueOnce(ok([]))
    await api.resolveGuildMappings(['b', 'a', 'b', 'c', 'a'])
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.external_ids).toEqual(['b', 'a', 'c'])
  })

  it('100件超は分割して順に POST する', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `uuid-${i}`)
    fetchMock.mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok([]))
    await api.resolveGuildMappings(ids)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const first = JSON.parse(fetchMock.mock.calls[0][1].body).external_ids
    const second = JSON.parse(fetchMock.mock.calls[1][1].body).external_ids
    expect(first).toHaveLength(100)
    expect(second).toHaveLength(50)
    expect(second[0]).toBe('uuid-100')
  })

  it('空の外部IDリストではリクエストせず空配列を返す', async () => {
    expect(await api.resolveGuildMappings([])).toEqual([])
    expect(await api.resolveGuildMappings(['', 3, null])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('mappings が空応答なら空配列（全件未確定）', async () => {
    fetchMock.mockResolvedValueOnce(ok([]))
    expect(await api.resolveGuildMappings(['uuid-a'])).toEqual([])
  })

  it('不正な項目を黙って捨てる（要求外 ID・不正な型・0や負数・版の形式不正）', async () => {
    fetchMock.mockResolvedValueOnce(ok([
      map('uuid-a'),                                        // 正常
      map('uuid-other'),                                    // 今回要求していない ID
      map('uuid-b', { osm_type: 'area' }),                  // 不正な osm_type
      map('uuid-c', { osm_id: '0' }),                       // 0
      map('uuid-d', { osm_id: '-5' }),                      // 負数
      map('uuid-e', { osm_id: '012' }),                     // 先頭ゼロ
      map('uuid-f', { osm_id: '1e9' }),                     // 指数記法
      map('uuid-g', { osm_id: 123 }),                       // 文字列でない
      map('uuid-h', { version: '0' }),                      // 版が 0
      map('uuid-i', { version: '' }),                       // 版が空
      map('uuid-j', { version: 2 }),                        // 版が文字列でない
      null,                                                 // 非オブジェクト
      { external_id: 'uuid-k', osm_type: 'way', osm_id: '1', version: '3' }, // 正常（way）
    ]))
    const result = await api.resolveGuildMappings(['uuid-a', 'uuid-b', 'uuid-c', 'uuid-d', 'uuid-e', 'uuid-f', 'uuid-g', 'uuid-h', 'uuid-i', 'uuid-j', 'uuid-k'])
    expect(result).toEqual([
      { external_id: 'uuid-a', osm_type: 'node', osm_id: '14465287286', version: '1' },
      { external_id: 'uuid-k', osm_type: 'way', osm_id: '1', version: '3' },
    ])
  })

  it.each([
    ['HTTP エラー', () => fetchMock.mockResolvedValueOnce({ ok: false, status: 413, headers: new Headers(), json: async () => ({}) })],
    ['ネットワーク失敗', () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
    ['JSON 不正', () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError('bad json') } })],
    ['mappings でない応答', () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), json: async () => ({ results: [] }) })],
  ])('失敗時は null を返す（%s）', async (_label, setup) => {
    setup()
    expect(await api.resolveGuildMappings(['uuid-a'])).toBeNull()
  })
})
