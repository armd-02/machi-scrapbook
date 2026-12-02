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
