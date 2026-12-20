import React from 'react'
import OperationNotice, { copyPublicUrlNotice, useOperationNotice } from './OperationNotice'
import { publicMapUrl } from '../utils/publicMapUrl'

/**
 * CMM 同期結果パネル（ピースC）
 *
 * 同期完了後にスクラップブックバーの下に表示される。
 *
 * - 成功（errors が空）: role="status" で
 *   「同期完了: N件新規 M件更新 K件削除 I件取り込み」を表示し、
 *   （sync-result-after）その下に反映した冊子一覧（冊子名＋件数、result.targetBooks）を表示
 * - エラー: role="alert" で kind 別に分かりやすいメッセージを表示
 *   （auth / permission / validation / network・その他）
 * - （ピースF）403 の project_access_denied を含む場合は、
 *   「プロジェクトに参加していない」旨の専用案内とポータルの参加リンクを
 *   優先して表示する（他のエラーは従来どおりの表示のまま併記）
 * - （ピースJ → 2026-12-18 コンパクト化）公開地図のURL: userId が空でなく「@」を
 *   含まず、かつ auth / permission のエラーが無いときに、バナーの中に
 *   「リンクをコピー」ボタンだけを小さく置く（全文表示は廃止。コピーされる
 *   URLは従来どおり）。ただし非公開の冊子を選択して同期したときは表示しない
 *   （book が null の「すべて」選択時は、公開冊子の一覧ページとして userid のみのURL）
 *
 * banner の右端の ✕ ボタンで閉じる。
 *
 * props:
 *   result   同期結果（syncMemos の戻り値＋ userId。{ created, updated,
 *            deleted, imported, errors, lastSyncAt, userId }）
 *   onClose  閉じるコールバック
 */
export default function CmmSyncResultPanel({ result, book, onClose, publicMapUserId = result?.userId }) {
  // (2026-12-18) コピー結果の通知はバナーの下に出すため、フックは最上位で保持する
  const [notice, setNotice] = useOperationNotice()

  if (result == null) return null

  const errors = Array.isArray(result.errors) ? result.errors : []
  const denied = errors.some(isProjectAccessDenied)
  const otherErrors = denied ? errors.filter((e) => !isProjectAccessDenied(e)) : errors
  // (ピースJ) 認証・権限のエラーがあるときは公開URLを表示しない
  const authOrPermission = errors.some((e) => e != null && (e.kind === 'auth' || e.kind === 'permission'))
  // 非公開の冊子が選択されているときは公開地図のURLを出さない
  const publicUrl = book != null && book.public === false
    ? null
    : publicMapUrl(publicMapUserId, book)
  // (Issue #76 W3) 所属冊子が特定できず書き戻しを保留した件数
  const unresolved = typeof result.unresolved === 'number' ? result.unresolved : 0
  // (local-facilities-public) サーバー側で OpenStreetMap ID に切り替わった手動追加施設
  // を付け替えた件数（Info表示。0件のときは出さない）
  const migrated = Array.isArray(result.migrated) ? result.migrated : []
  // (sync-result-after) 同期後に反映した冊子一覧（冊子名＋件数）。useCmmSync が付与する
  const targetBooks = Array.isArray(result.targetBooks) ? result.targetBooks : []

  // (2026-12-18) URLの全文表示をやめ、バナーの中にコピーボタンだけを置く。
  // flex-wrap で狭い画面でもボタンがはみ出さず、必要なら2行目へ折り返す。
  const copyButton = publicUrl != null && !authOrPermission ? (
    <CopyPublicUrlButton url={publicUrl} onNotice={setNotice} />
  ) : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="同期結果">
      <div className="w-full max-w-sm space-y-1.5 rounded-xl bg-white p-4 shadow-xl">
      {errors.length === 0 ? (
        <OperationNotice kind="success" onDismiss={onClose} dismissLabel="同期結果を閉じる">
          <div className="space-y-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0">
                同期完了: {result.created.length}件新規 {result.updated.length}件更新{' '}
                {result.deleted.length}件削除 {result.imported.length}件取り込み
                {migrated.length > 0 && ` ${migrated.length}件をOpenStreetMap IDに切替`}
                {unresolved > 0 && ` ${unresolved}件が特定できず保留されました`}
              </span>
              {copyButton}
            </span>
            {/* (sync-result-after) 反映した冊子一覧（冊子名＋件数）。従来の反映前
                確認ダイアログ（SyncConfirmDialog・廃止）の列表を同期後に移したもの */}
            {targetBooks.length > 0 && (
              <ul className="space-y-0.5 text-xs">
                {targetBooks.map(({ name, count }, index) => (
                  <li key={`${name}-${index}`} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{name}</span>
                    <span className="shrink-0">{count}件</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </OperationNotice>
      ) : (
        <OperationNotice kind="error" onDismiss={onClose} dismissLabel="エラーメッセージを閉じる">
          <div className="flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
              <span>同期に失敗しました</span>
              {copyButton}
            </div>
            {denied && (
              <p>
                このプロジェクトに参加していないため、同期できませんでした。
                <a
                  href="https://cmapmaker.openacrossbase.net/#projects"
                  target="_blank"
                  rel="noopener"
                  className="underline underline-offset-2"
                >
                  コミュニティマップメーカーのポータル
                </a>
                でプロジェクト「まちのスクラップブック」に参加してから、もう一度同期してください。
              </p>
            )}
            {otherErrors.map((error, index) => (
              <p key={index}>{errorMessage(error)}</p>
            ))}
          </div>
        </OperationNotice>
      )}
      {notice && (
        <OperationNotice kind={notice.kind} onDismiss={notice.transient ? undefined : () => setNotice(null)}>
          {notice.message}
        </OperationNotice>
      )}
      </div>
    </div>
  )
}

/**
 * （2026-12-18 コンパクト化）「リンクをコピー」だけの小さなボタン。
 * URLの全文表示は廃止され、コピーされるURLは従来どおり。
 * コピー結果は共通の通知（OperationNotice）で表示する。
 */
function CopyPublicUrlButton({ url, onNotice }) {
  const handleCopy = async () => {
    onNotice(null)
    onNotice(await copyPublicUrlNotice(url))
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="shrink-0 min-h-7 px-2 text-xs font-medium rounded-md border border-current bg-white/80 text-current hover:bg-white"
    >
      リンクをコピー
    </button>
  )
}

/**
 * エラーが「プロジェクト未参加」（403 project_access_denied）かどうか。
 * 該当するエラーには専用案内（ポータルの参加リンク）を表示し、
 * 汎用の権限メッセージは出さない。
 */
function isProjectAccessDenied(error) {
  return (
    error != null &&
    error.kind === 'permission' &&
    error.status === 403 &&
    error.code === 'project_access_denied'
  )
}

/** エラーの kind に応じたユーザー向けメッセージ */
function errorMessage(error) {
  if (error == null) return '不明なエラーが発生しました。'
  switch (error.kind) {
    case 'auth':
      if (error.code === 'osm_account_changed') return '前回同期した OpenStreetMap アカウントでログインしてください。'
      return 'OpenStreetMap での認証を確認できませんでした。再度ログインしてください。'
    case 'permission':
      return 'この操作には権限がありません。アカウントの確認をお願いしています。'
    case 'validation':
      return 'リクエストの内容に問題があります。時間をおいて再試行してください。'
    default:
      return '通信エラーが発生しました。ネットワーク接続を確認して再試行してください。'
  }
}
