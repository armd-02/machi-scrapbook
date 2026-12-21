import React from 'react'
import OperationNotice, { copyPublicUrlNotice, useOperationNotice } from './OperationNotice'
import { publicMapUrl } from '../utils/publicMapUrl'

// 手動同期の結果を表示する。成功時は操作欄の下で確認できる。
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

  const changes = [
    result.created?.length > 0 && `公開地図に${result.created.length}件追加`,
    result.updated?.length > 0 && `${result.updated.length}件更新`,
    result.deleted?.length > 0 && `${result.deleted.length}件削除`,
    result.imported?.length > 0 && `${result.imported.length}件取り込み`,
    migrated.length > 0 && `${migrated.length}件をOpenStreetMap IDに切替`,
  ].filter(Boolean)

  const copyButton = publicUrl != null && !authOrPermission ? (
    <CopyPublicUrlButton url={publicUrl} bookName={book?.name} onNotice={setNotice} />
  ) : null

  const failed = errors.length > 0
  return (
    <div
      className={failed ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4' : undefined}
      role={failed ? 'dialog' : undefined}
      aria-modal={failed ? true : undefined}
      aria-label={failed ? '同期結果' : undefined}
    >
      <div className={failed ? 'w-full max-w-sm space-y-1.5 rounded-xl bg-white p-4 shadow-xl' : 'space-y-1.5'}>
        {!failed ? (
          <OperationNotice kind="success" onDismiss={onClose} dismissLabel="同期結果を閉じる">
            <div className="min-w-0 space-y-1.5">
              <p className="font-semibold">同期が完了しました</p>
              <p>{changes.join(' · ') || (unresolved > 0 ? '反映した変更はありません' : '変更はありません')}</p>
              {unresolved > 0 && <p>{unresolved}件は所属する冊子を特定できなかったため保留しました</p>}
              {copyButton}
              {targetBooks.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer py-1">同期対象の件数（スクラップブック別）</summary>
                  <ul className="space-y-0.5">
                    {targetBooks.map(({ name, count }, index) => (
                      <li key={`${name}-${index}`} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">{name}</span>
                        <span className="shrink-0">{count}件</span>
                      </li>
                    ))}
                  </ul>
                </details>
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

function CopyPublicUrlButton({ url, bookName, onNotice }) {
  const handleCopy = async () => {
    onNotice(null)
    onNotice(await copyPublicUrlNotice(url))
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="max-w-full min-h-8 break-words px-2 text-xs font-medium rounded-md border border-current bg-white/80 text-current hover:bg-white"
    >
      {bookName ? `「${bookName}」の公開地図リンクをコピー` : '公開スクラップブック一覧のリンクをコピー'}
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
