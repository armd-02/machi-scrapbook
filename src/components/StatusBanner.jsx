import React, { useEffect } from 'react'
import { useApp } from '../context/AppContext'
import OperationNotice, { useOperationNotice } from './OperationNotice'

/**
 * 検索成功の一時通知（トースト）。
 *
 * メッセージ表示は2種類に統一されている（2026-12-19 ユーザー決定）:
 *  1. 一時通知（トースト）: 成功と情報。数秒で自動的に消える（このコンポーネント）
 *  2. その場のエラー表示: 失敗と検証エラー。直すまで残り、操作している場所の近くに
 *     出す（LocationSearchBlock のインライン表示など）
 *
 * 従来の上部バナー（検索中・0件・エラー）は廃止:
 *  - 検索中は検索ボタンの「検索中…」表示だけで伝える
 *  - 0件は結果欄の「見つかりませんでした。」で伝える
 *  - エラーは LocationSearchBlock が検索ボタンの近くに表示する
 *
 * - fixed 配置で画面に重ねて表示する（常時バナーではなくポップアップ）。
 *   位置はヘッダー（AppHeader）の直下。pointer-events: none で操作を妨げない
 * - 約3秒で自動的に消える。消えた後の縦スペースは残らない
 * - 文言は「N件見つかりました」だけ（取得時刻・キャッシュ・接続先は出さない）
 * - 新しい検索が成功するたびに再表示する（fetchedAt・件数の変化でタイマーが
 *   リセットされる。新規検索は status が loading になりはいったんアンマウント
 *   されるため、成功時に毎回新規マウントされる）
 */
function SuccessToast({ count, fetchMeta }) {
  const [notice, setNotice] = useOperationNotice()
  // 再表示のトリガー: 取得時刻＋件数。同じ検索の再描画では発火しない
  const trigger = `${fetchMeta?.fetchedAt ?? 0}|${count}`

  useEffect(() => {
    setNotice({ kind: 'success', transient: true })
  }, [trigger, setNotice])

  if (!notice) return null

  return (
    <div className="fixed inset-x-0 top-[57px] z-30 px-3 pointer-events-none">
      <OperationNotice kind={notice.kind} className="mx-auto max-w-xl shadow-md">
        <span className="text-sm text-green-800">
          {count.toLocaleString()}件見つかりました
        </span>
      </OperationNotice>
    </div>
  )
}

function StatusBanner() {
  const { state } = useApp()
  const { status, results, fetchMeta } = state

  // 0件は結果欄（MobileListTab）の「見つかりませんでした。」に寄せるため、
  // ここでは何も出さない。loading・error も上部には出さない（エラーは
  // LocationSearchBlock のその場表示、検索中は検索ボタンの「検索中…」）
  if (status !== 'success') return null
  const count = (results || []).length
  if (count === 0) return null

  return <SuccessToast count={count} fetchMeta={fetchMeta} />
}

export default StatusBanner