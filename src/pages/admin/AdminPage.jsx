import AdminOperationsPanel from './AdminOperationsPanel'
import { facilityName } from '../../utils/facilityLabels'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  addAdmin,
  fetchAdminGuild,
  fetchAdminMe,
  fetchAdminStats,
  fetchAdmins,
  removeAdmin,
} from '../../utils/adminApi'
import {
  getActiveBearerToken,
  startCmmOsmLogin,
  takeAdminLoginHandoff,
} from '../../utils/cmmOsmSession'
import { GA4_MEASUREMENT_ID } from '../../config'
import OperationNotice, { useOperationNotice } from '../../components/OperationNotice'

/**
 * システム管理画面（/admin/）。1ページ・セクション分け:
 * 概要 / ユーザー別件数 / 地域別集計 / 施設種別別件数 / ギルド提示リスト /
 * 管理者管理 / GA4。
 *
 * 認証は通常同期と同じ OpenStreetMap ログイン（cmmOsmSession）を再利用する。
 * 通常ログイン済みなら、ページ遷移をまたいでも保持されるセッション（cmmOsmSession が
 * sessionStorage に永続化するトークン）を getActiveBearerToken() で復元して流用し、そのまま
 * 管理画面に入れる。未ログインの場合のみ startCmmOsmLogin({ purpose: 'admin' }) で認証
 * を開始し、OAuth 復帰時（メインアプリの /oauth/callback/）に sessionStorage 経由で
 * トークンを受け取る。管理者判定は従来どおりサーバー側（admin.php）で行う。
 * 未ログインならログイン導線、管理者でなければ「管理者権限がありません」を表示する。
 */

/* ---------- 小さな表示ヘルパー ---------- */

function Section({ title, note, children }) {
  return (
    <section className="rounded-lg border border-primary-200 bg-white/70 p-4 shadow-sm">
      <h2 className="mb-2 text-lg font-bold text-primary-800">{title}</h2>
      {note ? <p className="mb-2 text-sm text-stone-600">{note}</p> : null}
      {children}
    </section>
  )
}

/** 棒グラフ風の簡易バー（最大値に対する割合で幅を出す） */
function Bar({ count, max }) {
  const width = max > 0 ? Math.max(count > 0 ? 2 : 0, (count / max) * 100) : 0
  return (
    <div className="h-2.5 w-full rounded bg-stone-100">
      <div className="h-2.5 rounded bg-primary-400" style={{ width: `${width}%` }} />
    </div>
  )
}

const TABLE_CLS = 'w-full border-collapse text-sm'
const TH_CLS = 'border-b border-primary-200 px-2 py-1.5 text-left font-semibold text-primary-800'
const TD_CLS = 'border-b border-stone-100 px-2 py-1.5 text-stone-700'

function fmt(n) {
  return Number.isSafeInteger(n) ? n.toLocaleString('ja-JP') : String(n)
}

/* ---------- セクション本体 ---------- */

function TotalsSection({ stats }) {
  const { books, memos, users } = stats.totals
  const cards = [
    { label: '冊子数（公開 / 非公開）', value: `${fmt(books.total)}（${fmt(books.public)} / ${fmt(books.private)}）` },
    { label: '施設カード数', value: fmt(memos) },
    { label: 'ユーザー数', value: fmt(users) },
  ]
  return (
    <Section title="概要">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {cards.map((card) => (
          <div key={card.label} className="rounded border border-primary-100 bg-primary-50 px-3 py-2">
            <dt className="text-xs text-stone-600">{card.label}</dt>
            <dd className="text-xl font-bold text-primary-800">{card.value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

function UsersTable({ users }) {
  return (
    <Section title="ユーザー別件数">
      <div className="overflow-x-auto">
        <table className={TABLE_CLS}>
          <thead>
            <tr>
              <th className={TH_CLS}>表示名</th>
              <th className={TH_CLS}>OSM ID</th>
              <th className={`${TH_CLS} text-right`}>冊子数</th>
              <th className={`${TH_CLS} text-right`}>施設カード数</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.osm_id}>
                <td className={TD_CLS}>{user.display_name}</td>
                <td className={TD_CLS}>{user.osm_id}</td>
                <td className={`${TD_CLS} text-right`}>{fmt(user.book_count)}</td>
                <td className={`${TD_CLS} text-right`}>{fmt(user.memo_count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

function PrefectureSection({ prefectures }) {
  const max = Math.max(0, ...prefectures.map((p) => p.count))
  return (
    <Section title="地域別集計（都道府県ごとの施設カード数）" note="メモの座標から判定。座標なし・対象外の自治体は「不明」。">
      <table className={TABLE_CLS}>
        <thead>
          <tr>
            <th className={TH_CLS}>都道府県</th>
            <th className={`${TH_CLS} text-right`}>件数</th>
            <th className={`${TH_CLS} w-1/2`}>&nbsp;</th>
          </tr>
        </thead>
        <tbody>
          {prefectures.map((pref) => (
            <tr key={pref.prefecture}>
              <td className={`${TD_CLS} whitespace-nowrap`}>{pref.prefecture}</td>
              <td className={`${TD_CLS} text-right`}>{fmt(pref.count)}</td>
              <td className={TD_CLS}><Bar count={pref.count} max={max} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

function CategorySection({ categories }) {
  const max = Math.max(0, ...categories.map((c) => c.count))
  return (
    <Section title="施設種別別件数">
      <table className={TABLE_CLS}>
        <thead>
          <tr>
            <th className={TH_CLS}>種別</th>
            <th className={`${TH_CLS} text-right`}>件数</th>
            <th className={`${TH_CLS} w-1/2`}>&nbsp;</th>
          </tr>
        </thead>
        <tbody>
          {categories.map((cat) => (
            <tr key={cat.id}>
              <td className={`${TD_CLS} whitespace-nowrap`}>{cat.label}</td>
              <td className={`${TD_CLS} text-right`}>{fmt(cat.count)}</td>
              <td className={TD_CLS}><Bar count={cat.count} max={max} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

function GuildSection({ guild, unresolvedOnly, onToggleUnresolvedOnly }) {
  return (
    <Section
      title="ギルド提示リスト（local 施設）"
      note={
        guild.guild_check === 'unavailable'
          ? 'guild への解決確認ができないため、すべて未解決扱いです。'
          : undefined
      }
    >
      <label className="mb-2 inline-flex items-center gap-2 text-sm text-stone-700">
        <input
          type="checkbox"
          checked={unresolvedOnly}
          onChange={(event) => onToggleUnresolvedOnly(event.target.checked)}
        />
        未解決のみ表示
      </label>
      {guild.facilities.length === 0 ? (
        <p className="text-sm text-stone-600">
          {unresolvedOnly ? '未解決の local 施設はありません。' : 'local 施設はありません。'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className={TABLE_CLS}>
            <thead>
              <tr>
                <th className={TH_CLS}>施設名</th>
                <th className={TH_CLS}>冊子</th>
                <th className={TH_CLS}>登録者</th>
                <th className={TH_CLS}>追加日</th>
                <th className={TH_CLS}>解決状態</th>
              </tr>
            </thead>
            <tbody>
              {guild.facilities.map((facility) => (
                <tr key={facility.memo_id}>
                  <td className={TD_CLS}>{facilityName(facility)}</td>
                  <td className={TD_CLS}>{facility.book_name}</td>
                  <td className={TD_CLS}>{facility.owner_display_name}</td>
                  <td className={`${TD_CLS} whitespace-nowrap`}>{facility.created_at.slice(0, 10)}</td>
                  <td className={TD_CLS}>
                    {facility.resolved ? (
                      <span className="text-green-700">解決済み（{facility.resolved_osm_id}）</span>
                    ) : (
                      <span className="text-stone-500">未解決</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}

function AdminsSection({ admins, onAdd, onRemove }) {
  const [osmId, setOsmId] = useState('')
  const [displayName, setDisplayName] = useState('')
  // 共通通知（OperationNotice）を使う: 成功は一時通知（数秒で自動消滅）、
  // エラーは✕で閉じるまで残るその場表示
  const [notice, setNotice] = useOperationNotice()
  const [busy, setBusy] = useState(false)
  // 2段階確認: 削除ボタンを一度押すと「確認」状態になり、もう一度押すと実行する
  const [confirmOsmId, setConfirmOsmId] = useState(null)

  async function submitAdd(event) {
    event.preventDefault()
    const parsed = Number(osmId)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setNotice({ kind: 'error', message: 'OSM ID は正の整数で入力してください' })
      return
    }
    setBusy(true)
    try {
      await onAdd({ osmId: parsed, displayName: displayName.trim() })
      setNotice({ kind: 'success', transient: true, message: `OSM ID ${parsed} を管理者に追加しました` })
      setOsmId('')
      setDisplayName('')
    } catch (err) {
      setNotice({ kind: 'error', message: err.message })
    } finally {
      setBusy(false)
    }
  }

  async function submitRemove(osmIdToRemove) {
    setBusy(true)
    try {
      await onRemove(osmIdToRemove)
      setNotice({ kind: 'success', transient: true, message: `OSM ID ${osmIdToRemove} を管理者から削除しました` })
      setConfirmOsmId(null)
    } catch (err) {
      setNotice({ kind: 'error', message: err.message })
      setConfirmOsmId(null)
    } finally {
      setBusy(false)
    }
  }

  const canDelete = admins.length > 1

  return (
    <Section
      title="管理者管理"
      note={canDelete ? undefined : '管理者が1人のため、削除はできません。'}
    >
      <form onSubmit={submitAdd} className="mb-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-sm text-stone-700">
          OSM ID（数字）
          <input
            type="text"
            inputMode="numeric"
            value={osmId}
            onChange={(event) => setOsmId(event.target.value)}
            placeholder="例: 12345"
            className="mt-1 w-36 rounded border border-stone-300 px-2 py-1.5 text-sm"
            aria-label="追加する管理者のOSM ID"
          />
        </label>
        <label className="flex flex-col text-sm text-stone-700">
          表示名（任意）
          <input
            type="text"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            className="mt-1 w-48 rounded border border-stone-300 px-2 py-1.5 text-sm"
            aria-label="追加する管理者の表示名"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
        >
          管理者を追加
        </button>
      </form>
      {notice ? (
        <OperationNotice
          kind={notice.kind}
          className="mb-2"
          onDismiss={notice.transient ? undefined : () => setNotice(null)}
        >
          {notice.message}
        </OperationNotice>
      ) : null}
      <div className="overflow-x-auto">
        <table className={TABLE_CLS}>
          <thead>
            <tr>
              <th className={TH_CLS}>表示名</th>
              <th className={TH_CLS}>OSM ID</th>
              <th className={TH_CLS}>由来</th>
              <th className={TH_CLS}>操作</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((admin) => (
              <tr key={admin.osm_id}>
                <td className={TD_CLS}>{admin.display_name !== '' ? admin.display_name : '（未設定）'}</td>
                <td className={TD_CLS}>{admin.osm_id}</td>
                <td className={TD_CLS}>
                  {admin.source === 'env' ? '環境変数' : '登録'}
                </td>
                <td className={TD_CLS}>
                  {admin.source === 'env' ? (
                    <span className="text-xs text-stone-500">削除不可（環境変数由来）</span>
                  ) : !canDelete ? (
                    <button
                      type="button"
                      disabled
                      title="最後の管理者は削除できません"
                      className="rounded border border-stone-300 px-2 py-1 text-xs text-stone-400"
                    >
                      削除
                    </button>
                  ) : confirmOsmId === admin.osm_id ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => submitRemove(admin.osm_id)}
                      className="rounded bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      本当に削除
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmOsmId(admin.osm_id)}
                      className="rounded border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                    >
                      削除
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

function Ga4Section() {
  const configured = typeof GA4_MEASUREMENT_ID === 'string' && GA4_MEASUREMENT_ID !== ''
  return (
    <Section title="GA4（Google アナリティクス）">
      {configured ? (
        <div className="space-y-1 text-sm text-stone-700">
          <p>
            測定ID: <span className="font-mono font-semibold">{GA4_MEASUREMENT_ID}</span>
          </p>
          <p>
            {/* GA4 にはプロパティ概要を埋め込む simple な組み込み方法がないため、
                管理コンソールへの外部リンクを提示する（表示方法の判断は報告参照）。 */}
            <a
              href="https://analytics.google.com/analytics/web/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-700 underline hover:text-primary-800"
            >
              Google アナリティクス管理コンソールを開く
            </a>
          </p>
        </div>
      ) : (
        <p className="text-sm text-stone-600">
          GA4: 未設定（測定IDが設定されていません。接続は別途設定してください）
        </p>
      )}
    </Section>
  )
}

/* ---------- ページ本体 ---------- */

export default function AdminPage() {
  // 'checking'（認証確認中）/ 'anonymous'（未ログイン）/ 'forbidden'（管理者でない）
  // / 'ready'（管理者として表示中）
  const [status, setStatus] = useState('checking')
  const [me, setMe] = useState(null)
  const bearerRef = useRef(null)
  const [loginError, setLoginError] = useState(null)
  const [pageError, setPageError] = useState(null)
  const [stats, setStats] = useState(null)
  const [guild, setGuild] = useState(null)
  const [guildUnresolvedOnly, setGuildUnresolvedOnly] = useState(false)
  const [admins, setAdmins] = useState(null)

  const loadGuild = useCallback(async (bearer, unresolvedOnly) => {
    setGuild(await fetchAdminGuild(bearer, { unresolvedOnly }))
  }, [])

  const loadAll = useCallback(async (bearer) => {
    setPageError(null)
    try {
      const [statsPayload, guildPayload, adminsPayload] = await Promise.all([
        fetchAdminStats(bearer),
        fetchAdminGuild(bearer, { unresolvedOnly: guildUnresolvedOnly }),
        fetchAdmins(bearer),
      ])
      setStats(statsPayload)
      setGuild(guildPayload)
      setAdmins(adminsPayload)
    } catch (err) {
      setPageError(err.message)
    }
  }, [guildUnresolvedOnly])

  const runMe = useCallback(async (bearer) => {
    bearerRef.current = bearer
    try {
      const info = await fetchAdminMe(bearer)
      setMe(info)
      if (!info.is_admin) {
        setStatus('forbidden')
        return
      }
      setStatus('ready')
      await loadAll(bearer)
    } catch (err) {
      if (err.status === 401) {
        // トークンが無効・期限切れ → 未ログインとしてやり直す
        bearerRef.current = null
        setStatus('anonymous')
        return
      }
      setPageError(err.message)
      setStatus('ready')
    }
  }, [loadAll])

  // 初回マウント: 管理画面ログインの受け渡し → セッション（メモリ内または通常ログインの
  // 永続化レコード）→ 無ければ未ログイン。通常ログイン済みならそのセッションを流用する。
  useEffect(() => {
    const handoff = takeAdminLoginHandoff()
    if (handoff?.error) setLoginError(handoff.error)
    const bearer = handoff?.token ?? getActiveBearerToken()
    if (!bearer) {
      setStatus('anonymous')
      return
    }
    runMe(bearer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleLogin() {
    setLoginError(null)
    try {
      await startCmmOsmLogin({ purpose: 'admin' })
    } catch (err) {
      setLoginError(err.message)
    }
  }

  async function handleToggleUnresolvedOnly(value) {
    setGuildUnresolvedOnly(value)
    try {
      await loadGuild(bearerRef.current, value)
    } catch (err) {
      setPageError(err.message)
    }
  }

  async function handleAddAdmin({ osmId, displayName }) {
    setAdmins(await addAdmin(bearerRef.current, { osmId, displayName }))
  }

  async function handleRemoveAdmin(osmId) {
    setAdmins(await removeAdmin(bearerRef.current, osmId))
  }

  return (
    <div className="min-h-screen bg-primary-50 text-stone-800">
      <header className="border-b border-primary-200 bg-white/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <h1 className="whitespace-nowrap text-base font-bold text-primary-800 sm:text-lg">
            <a href="/" className="hover:underline">まちのスクラップブック</a>
            <span className="mx-1 text-primary-300 sm:mx-2">|</span>
            システム管理
          </h1>
          {status === 'ready' && me ? (
            <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-sm text-stone-600">
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="h-4 w-4 shrink-0"
              >
                <path
                  fillRule="evenodd"
                  d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z"
                  clipRule="evenodd"
                />
              </svg>
              {me.userid}
            </span>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        {status === 'checking' ? (
          <p className="text-stone-600">認証を確認しています…</p>
        ) : status === 'anonymous' ? (
          <Section title="ログインが必要です">
            <p className="mb-3 text-sm text-stone-700">
              管理画面は OpenStreetMap アカウントでのログインと管理者権限が必要です。
            </p>
            {loginError ? (
              <p role="alert" className="mb-2 text-sm text-red-700">⚠️ {loginError}</p>
            ) : null}
            <button
              type="button"
              onClick={handleLogin}
              className="rounded bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
            >
              OpenStreetMap でログイン
            </button>
          </Section>
        ) : status === 'forbidden' ? (
          <Section title="管理者権限がありません">
            <p className="text-sm text-stone-700">
              このアカウント（{me ? me.userid : ''}）には管理者権限がありません。
              管理者に連絡して権限の付与を依頼してください。
            </p>
          </Section>
        ) : (
          <>
            {pageError ? (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                ⚠️ 読み込みに失敗しました: {pageError}
                <button
                  type="button"
                  onClick={() => bearerRef.current && runMe(bearerRef.current)}
                  className="ml-3 rounded border border-red-300 px-2 py-0.5 hover:bg-red-100"
                >
                  再試行
                </button>
              </div>
            ) : null}
            {me?.is_admin && (
              <Section title="運用状況とデータ修整">
                <AdminOperationsPanel bearer={bearerRef.current} />
              </Section>
            )}
            {stats ? (
              <>
                <TotalsSection stats={stats} />
                <UsersTable users={stats.users} />
                <PrefectureSection prefectures={stats.prefectures} />
                <CategorySection categories={stats.categories} />
              </>
            ) : null}
            {guild ? (
              <GuildSection
                guild={guild}
                unresolvedOnly={guildUnresolvedOnly}
                onToggleUnresolvedOnly={handleToggleUnresolvedOnly}
              />
            ) : null}
            {admins ? (
              <AdminsSection admins={admins} onAdd={handleAddAdmin} onRemove={handleRemoveAdmin} />
            ) : null}
            <Ga4Section />
          </>
        )}
      </main>
    </div>
  )
}