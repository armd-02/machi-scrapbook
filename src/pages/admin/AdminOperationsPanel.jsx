import { useEffect, useState } from 'react'
import { fetchAdminOperations, fetchAdminUsers, repairAdminMemo } from '../../utils/adminApi'

const buttonClass = 'rounded border border-primary-300 px-3 py-1.5 text-sm disabled:opacity-50'
const dateTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short',
})
const issueLabels = { coordinates: '座標', rating: '評価' }

function PeriodTable({ rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-left text-sm">
        <thead>
          <tr>{['期間（日本時間）', '同期成功', '同期失敗', '同期に成功したユーザー'].map((label) => (
            <th key={label} scope="col" className="px-2 py-1">{label}</th>
          ))}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.start} className="border-t border-stone-200">
              <th scope="row" className="px-2 py-1 font-normal">{row.start} 〜 {row.end}</th>
              <td className="px-2 py-1">{row.total - row.failed}</td>
              <td className="px-2 py-1">{row.failed}</td>
              <td className="px-2 py-1">{row.active_users}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AdminOperationsPanel({ bearer }) {
  const [osmId, setOsmId] = useState('')
  const [users, setUsers] = useState(null)
  const [loadedId, setLoadedId] = useState('')
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [target, setTarget] = useState(null)
  const [period, setPeriod] = useState('weeks')

  useEffect(() => {
    let cancelled = false
    fetchAdminUsers(bearer)
      .then((list) => { if (!cancelled) setUsers(list) })
      .catch(() => { if (!cancelled) setUsers([]) })
    return () => { cancelled = true }
  }, [bearer])

  async function load(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    setTarget(null)
    setData(null)
    try {
      const id = osmId.trim()
      setData(await fetchAdminOperations(bearer, id))
      setLoadedId(id)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function repair() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await repairAdminMemo(bearer, target.memo.id, target.issue)
      setNotice('異常な値を取り除きました')
      setTarget(null)
      setData(null)
      setData(await fetchAdminOperations(bearer, loadedId))
    } catch (err) {
      setError(err.message)
      setTarget(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 text-stone-800" aria-busy={busy}>
      <form onSubmit={load} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          OSM ユーザー
          <select value={osmId} onChange={(event) => setOsmId(event.target.value)} disabled={busy}
            className="rounded border border-stone-300 px-2 py-1.5">
            <option value="">全ユーザー</option>
            {(users ?? []).map((user) => (
              <option key={user.osm_id} value={String(user.osm_id)}>
                {user.display_name}（{user.osm_id}）
              </option>
            ))}
          </select>
        </label>
        <button className={buttonClass} disabled={busy}>表示・更新</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
      {data && <>
        <p className="text-sm">対象 {loadedId ? `OSM ユーザー ID ${loadedId}` : '全ユーザー'}</p>
        <h3 className="font-semibold">利用状況</h3>
        <p className="text-sm">サーバー同期の記録を集計します。記録開始前の期間も 0 件で表示されます。</p>
        <div className="flex gap-2">
          {[['weeks', '週次'], ['months', '月次']].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}
              className={`${buttonClass} aria-pressed:bg-primary-100`}>{label}</button>
          ))}
        </div>
        <PeriodTable rows={data[period]} />
        <h3 className="font-semibold">最近の同期（最大50件）</h3>
        {data.activity.length ? (
          <ul className="divide-y divide-stone-200 text-sm">
            {data.activity.map((entry) => (
              <li key={entry.id} className="flex flex-wrap gap-x-3 py-1">
                <time dateTime={entry.created_at}>{dateTime.format(new Date(entry.created_at))}</time>
                <span>{entry.display_name}（{entry.osm_id}）</span>
                <span className={entry.status === 200 ? '' : 'text-red-700'}>
                  {entry.status === 200 ? '成功' : `失敗（HTTP ${entry.status}）`}
                  {entry.detail && ` ${entry.detail}`}
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm">同期記録はありません。</p>}
        <h3 className="font-semibold">異常のある施設カード（最大50件）</h3>
        {data.issues.length ? (
          <ul className="divide-y divide-stone-200 text-sm">
            {data.issues.map((memo) => (
              <li key={memo.id} className="space-y-2 py-2">
                <p><strong>{memo.name || memo.osmid}</strong> ・ {memo.book_name} ・ {memo.display_name}（{memo.osm_id}）</p>
                {memo.bad_coordinates === 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>緯度 {memo.latitude ?? 'なし'}、経度 {memo.longitude ?? 'なし'}</span>
                    <button type="button" className={buttonClass} disabled={busy || target !== null}
                      onClick={() => setTarget({ memo, issue: 'coordinates' })}>座標を修整</button>
                  </div>
                )}
                {memo.bad_rating === 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>評価 {memo.rating}</span>
                    <button type="button" className={buttonClass} disabled={busy || target !== null}
                      onClick={() => setTarget({ memo, issue: 'rating' })}>評価を修整</button>
                  </div>
                )}
                {target?.memo.id === memo.id && (
                  <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2">
                    <p>{memo.name || memo.osmid} の{issueLabels[target.issue]}を未設定にします。</p>
                    <div className="flex gap-2">
                      <button type="button" className={buttonClass} onClick={repair} disabled={busy}>修整を実行</button>
                      <button type="button" className={buttonClass} onClick={() => setTarget(null)} disabled={busy}>キャンセル</button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm">座標と評価に異常は見つかりませんでした。</p>}
      </>}
    </div>
  )
}
