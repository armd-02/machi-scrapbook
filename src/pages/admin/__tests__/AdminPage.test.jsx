// @vitest-environment jsdom
/**
 * システム管理画面（/admin/ の AdminPage）
 *
 * - 未ログイン（受け渡しなし・セッションなし）→ ログイン導線。ボタンで
 *   startCmmOsmLogin({ purpose: 'admin' }) が呼ばれる
 * - 受け渡しの認証エラーメッセージが alert として出る
 * - 認証済みだが非管理者 → 「管理者権限がありません」
 * - 管理者 → 概要（冊子数 公開/非公開・施設カード数・ユーザー数）・
 *   ユーザー別件数表・地域別集計・施設種別別件数・ギルド提示リスト・
 *   管理者一覧・GA4（未設定表示）が出る
 * - me が 401 → 未ログイン表示に戻る
 * - ギルドの「未解決のみ」チェックで unresolvedOnly 付き再取得
 * - 管理者の追加（OSM ID 必須・追加後の一覧反映・エラー表示）
 * - 管理者の削除（2段階確認）。環境変数由来は「削除不可」表示、
 *   管理者が1人のときは削除不可
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import AdminPage from '../AdminPage'
import * as adminApi from '../../../utils/adminApi'
import * as cmmOsmSession from '../../../utils/cmmOsmSession'
import { ScrapbookApiError } from '../../../utils/scrapbookApi'

vi.mock('../../../utils/adminApi', () => ({
  fetchAdminMe: vi.fn(),
  fetchAdminStats: vi.fn(),
  fetchAdminOperations: vi.fn(),
  fetchAdminUsers: vi.fn(),
  repairAdminMemo: vi.fn(),
  fetchAdminGuild: vi.fn(),
  fetchAdmins: vi.fn(),
  addAdmin: vi.fn(),
  removeAdmin: vi.fn(),
}))
vi.mock('../../../utils/cmmOsmSession', () => ({
  takeAdminLoginHandoff: vi.fn(),
  getActiveBearerToken: vi.fn(),
  startCmmOsmLogin: vi.fn(),
}))

const bearer = 'a'.repeat(64)
const me = { userid: 'admin user', osm_id: 7, is_admin: true }
const stats = {
  totals: { books: { total: 3, public: 2, private: 1 }, memos: 42, users: 5 },
  users: [
    { osm_id: 7, display_name: 'admin user', book_count: 3, memo_count: 42 },
    { osm_id: 8, display_name: 'user two', book_count: 0, memo_count: 4 },
  ],
  categories: [
    { id: 'leisure', label: 'レジャー', count: 10 },
    { id: 'amenity:cafe', label: 'カフェ', count: 4 },
  ],
  prefectures: [
    { prefecture: '山梨県', count: 30 },
    { prefecture: '東京都', count: 10 },
    { prefecture: '不明', count: 2 },
  ],
}
const guild = {
  guild_check: 'ok',
  facilities: [
    { memo_id: 'local/1', name: '公園', book_name: '冊子A', owner_display_name: 'user two', created_at: '2026-11-01 10:00:00', resolved: false, resolved_osm_id: null },
    { memo_id: 'local/2', name: ' café', book_name: '冊子A', owner_display_name: 'admin user', created_at: '2026-11-02 09:00:00', resolved: true, resolved_osm_id: 'node/5' },
  ],
  unresolved: [],
}
const envAdmin = { osm_id: 7, display_name: 'admin user', source: 'env' }
const tableAdmin = { osm_id: 8, display_name: 'user two', source: 'table' }

beforeEach(() => {
  cmmOsmSession.takeAdminLoginHandoff.mockReturnValue(null)
  cmmOsmSession.getActiveBearerToken.mockReturnValue(null)
  cmmOsmSession.startCmmOsmLogin.mockResolvedValue(undefined)
  adminApi.fetchAdminMe.mockResolvedValue(me)
  adminApi.fetchAdminStats.mockResolvedValue(stats)
  adminApi.fetchAdminGuild.mockResolvedValue(guild)
  adminApi.fetchAdmins.mockResolvedValue([envAdmin])
  adminApi.fetchAdminUsers.mockResolvedValue([
    { osm_id: 7, display_name: 'admin user' },
    { osm_id: 8, display_name: 'user two' },
  ])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function renderAsAdmin() {
  cmmOsmSession.getActiveBearerToken.mockReturnValue(bearer)
  render(<AdminPage />)
  await waitFor(() => expect(screen.getByText('概要')).toBeTruthy())
}

describe('認証 state', () => {
  it('未ログインではログイン導線を出し、ボタンで purpose "admin" のログインを開始する', async () => {
    render(<AdminPage />)
    expect(await screen.findByText('ログインが必要です')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OpenStreetMap でログイン' }))
    expect(cmmOsmSession.startCmmOsmLogin).toHaveBeenCalledWith({ purpose: 'admin' })
    expect(adminApi.fetchAdminMe).not.toHaveBeenCalled()
  })

  it('受け渡しの認証エラーメッセージが出る', async () => {
    cmmOsmSession.takeAdminLoginHandoff.mockReturnValue({ error: '認証がキャンセルされました。' })
    render(<AdminPage />)
    expect((await screen.findByRole('alert')).textContent).toContain('認証がキャンセルされました。')
  })

  it('ログイン開始の失敗はエラーメッセージとして表示する', async () => {
    cmmOsmSession.startCmmOsmLogin.mockRejectedValue(new Error('login start failed'))
    render(<AdminPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'OpenStreetMap でログイン' }))
    expect((await screen.findByRole('alert')).textContent).toContain('login start failed')
  })

  it('管理者でない場合は「管理者権限がありません」を表示し、集計は取得しない', async () => {
    cmmOsmSession.getActiveBearerToken.mockReturnValue(bearer)
    adminApi.fetchAdminMe.mockResolvedValue({ ...me, is_admin: false })
    render(<AdminPage />)
    expect(await screen.findByRole('heading', { name: /管理者権限がありません/ })).toBeTruthy()
    expect(adminApi.fetchAdminStats).not.toHaveBeenCalled()
  })

  it('ヘッダーに「再読み込み」ボタンを出さない', async () => {
    await renderAsAdmin()
    expect(screen.queryByRole('button', { name: '再読み込み' })).toBeNull()
    expect(within(screen.getByRole('banner')).getByText('admin user')).toBeTruthy()
  })

  it('ヘッダーのタイトルとユーザー名が折り返さないクラスを持つ', async () => {
    await renderAsAdmin()
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.className).toContain('whitespace-nowrap')
    // タイトルは省略（truncate）せず1行で完全表示する
    expect(heading.className).not.toContain('truncate')
    const nameEl = within(screen.getByRole('banner')).getByText('admin user')
    expect(nameEl.className).toContain('whitespace-nowrap')
    expect(nameEl.className).toContain('shrink-0')
  })

  it('ユーザー名の横にアイコンが出る（「さん」は付けない）', async () => {
    await renderAsAdmin()
    expect(screen.queryByText(/さん/)).toBeNull()
    const nameEl = within(screen.getByRole('banner')).getByText('admin user')
    const icon = nameEl.querySelector('svg[aria-hidden="true"]')
    expect(icon).toBeTruthy()
  })

  it('me が 401 の場合は未ログイン表示に戻る', async () => {
    cmmOsmSession.getActiveBearerToken.mockReturnValue(bearer)
    adminApi.fetchAdminMe.mockRejectedValue(new ScrapbookApiError({ status: 401, message: '認証が必要です' }))
    render(<AdminPage />)
    expect(await screen.findByText('ログインが必要です')).toBeTruthy()
  })
})

describe('管理者ダッシュボード', () => {
  it('概要のカードに冊子数（公開/非公開）と施設カード数・ユーザー数が出る', async () => {
    await renderAsAdmin()

    // 概要（冊子数 3・公開2・非公開1 / 施設カード数 42 / ユーザー数 5）
    expect(screen.getByText('3（2 / 1）')).toBeTruthy()
    expect(screen.getAllByText('42').length).toBeGreaterThan(0)
    expect(screen.getByText('5')).toBeTruthy()
  })

  it('ユーザー別件数表と各地域・種別の行が出る', async () => {
    await renderAsAdmin()
    expect(screen.getAllByText('user two').length).toBeGreaterThan(0)
    expect(screen.getByText('山梨県')).toBeTruthy()
    expect(screen.getByText('東京都')).toBeTruthy()
    expect(screen.getByText('カフェ')).toBeTruthy()
  })

  it('ギルド提示リスト出一覧と解決状態、未解決のみチェックで再取得する', async () => {
    await renderAsAdmin()
    expect(screen.getByText('公園')).toBeTruthy()
    expect(screen.getByText(/解決済み（node\/5）/)).toBeTruthy()
    expect(screen.getAllByText('未解決').length).toBeGreaterThan(0)

    adminApi.fetchAdminGuild.mockResolvedValue({ ...guild, facilities: [guild.facilities[0]], unresolved: [] })
    fireEvent.click(screen.getByRole('checkbox', { name: /未解決のみ表示/ }))
    await waitFor(() => expect(adminApi.fetchAdminGuild).toHaveBeenCalledWith(bearer, { unresolvedOnly: true }))
    expect(await screen.findByText('公園')).toBeTruthy()
  })

  it('guild_check が unavailable のときは案内文を出す', async () => {
    adminApi.fetchAdminGuild.mockResolvedValue({ ...guild, guild_check: 'unavailable' })
    await renderAsAdmin()
    expect(screen.getByText(/すべて未解決扱い/)).toBeTruthy()
  })

  it('GA4 は測定ID未設定の案内を出す', async () => {
    await renderAsAdmin()
    expect(screen.getByText(/GA4: 未設定/)).toBeTruthy()
  })
})

it('ユーザー別の同期結果を表示し、確認後に異常な評価を修整する', async () => {
  cmmOsmSession.takeAdminLoginHandoff.mockReturnValue({ token: bearer })
  const report = {
    activity: [{
      id: 1, osm_id: 8, display_name: 'user two', status: 400,
      detail: 'creates の osmid は必須です', created_at: '2026-12-22T00:00:00Z',
    }],
    issues: [{ id: 21, name: 'テスト施設', rating: '9', bad_rating: 1, bad_coordinates: 0 }],
    weeks: [{ start: '2026-12-21', end: '2026-12-27', total: 1, failed: 1, active_users: 0 }],
    months: [{ start: '2026-12-01', end: '2026-12-31', total: 1, failed: 1, active_users: 0 }],
  }
  adminApi.fetchAdminOperations.mockResolvedValueOnce(report).mockResolvedValueOnce({ ...report, issues: [] })
  adminApi.repairAdminMemo.mockResolvedValue(undefined)
  render(<AdminPage />)

  // 表示名からユーザーを選ぶ（空欄＝全ユーザーのセレクト）
  fireEvent.change(await screen.findByRole('combobox', { name: 'OSM ユーザー' }), { target: { value: '8' } })
  fireEvent.click(screen.getByRole('button', { name: '表示・更新' }))
  expect(await screen.findByText(/失敗（HTTP 400）.*osmid は必須/)).toBeTruthy()
  expect(adminApi.fetchAdminOperations).toHaveBeenCalledWith(bearer, '8')
  // セレクトの選択肢は表示名＋（OSM ID）
  const userSelect = screen.getByRole('combobox', { name: 'OSM ユーザー' })
  expect([...userSelect.options].map((o) => o.textContent)).toEqual([
    '全ユーザー', 'admin user（7）', 'user two（8）',
  ])
  fireEvent.click(screen.getByRole('button', { name: '月次' }))
  expect(screen.getByText('2026-12-01 〜 2026-12-31')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: '評価を修整' }))
  expect(adminApi.repairAdminMemo).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '修整を実行' }))
  expect(await screen.findByText('座標と評価に異常は見つかりませんでした。')).toBeTruthy()
  expect(adminApi.repairAdminMemo).toHaveBeenCalledWith(bearer, 21, 'rating')
  expect(adminApi.fetchAdminOperations).toHaveBeenCalledTimes(2)
})

describe('管理者管理', () => {
  it('環境変数由来は「削除不可」と表示し、削除ボタンを出さない', async () => {
    await renderAsAdmin()
    expect(screen.getByText('環境変数')).toBeTruthy()
    expect(screen.getByText('削除不可（環境変数由来）')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '削除' })).toBeNull()
  })

  it('管理者が1人のときは削除ボタンが無効', async () => {
    adminApi.fetchAdmins.mockResolvedValue([{ ...tableAdmin, source: 'table' }])
    await renderAsAdmin()
    const remove = screen.getByRole('button', { name: '削除' })
    expect(remove.disabled).toBe(true)
  })

  it('削除は2段階確認で実行され、成功メッセージが出る', async () => {
    adminApi.fetchAdmins.mockResolvedValue([envAdmin, tableAdmin])
    adminApi.removeAdmin.mockResolvedValue([envAdmin])
    await renderAsAdmin()

    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(adminApi.removeAdmin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '本当に削除' }))
    await waitFor(() => expect(adminApi.removeAdmin).toHaveBeenCalledWith(bearer, 8))
    expect(await screen.findByText(/OSM ID 8 を管理者から削除しました/)).toBeTruthy()
    // 確認状態が解除され、削除ボタンが元に戻る
    expect(screen.queryByRole('button', { name: '本当に削除' })).toBeNull()
  })

  it('OSM ID なし・不正では通信せずエラー表示', async () => {
    await renderAsAdmin()
    fireEvent.click(screen.getByRole('button', { name: '管理者を追加' }))
    expect(adminApi.addAdmin).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('OSM ID は正の整数で入力してください')
  })

  it('OSM ID を指定して追加すると一覧が更新され成功メッセージが出る', async () => {
    adminApi.fetchAdmins.mockResolvedValue([envAdmin])
    adminApi.addAdmin.mockResolvedValue([envAdmin, tableAdmin])
    await renderAsAdmin()

    fireEvent.change(screen.getByLabelText('追加する管理者のOSM ID'), { target: { value: '8' } })
    fireEvent.change(screen.getByLabelText('追加する管理者の表示名'), { target: { value: 'user two' } })
    fireEvent.click(screen.getByRole('button', { name: '管理者を追加' }))
    await waitFor(() => expect(adminApi.addAdmin).toHaveBeenCalledWith(bearer, { osmId: 8, displayName: 'user two' }))
    expect(await screen.findByText(/OSM ID 8 を管理者に追加しました/)).toBeTruthy()
  })

  it('追加のサーバーエラーはエラーメッセージとして表示する', async () => {
    adminApi.fetchAdmins.mockResolvedValue([envAdmin, tableAdmin])
    adminApi.addAdmin.mockRejectedValue(new ScrapbookApiError({ status: 403, message: '管理者のみ利用できます' }))
    await renderAsAdmin()

    fireEvent.change(screen.getByLabelText('追加する管理者のOSM ID'), { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: '管理者を追加' }))
    expect((await screen.findByText(/管理者のみ利用できます/)).textContent).toContain('管理者のみ利用できます')
  })
})