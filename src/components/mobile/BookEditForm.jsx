import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookThemePicker } from './BookThemePicker'
import MemoIcon from './MemoIcon'
import OperationNotice from '../OperationNotice'
import { DEFAULT_BOOK_ID } from '../../utils/scrapbooks'

/**
 * 冊子の編集フォーム（スクラップブック画面の「冊子の管理」と、検索結果の
 * 登録冊子セレクトから同じものを使うための共通コンポーネント）。
 *
 * 選択中の冊子 1 つに対する操作として、名前変更・テーマ・説明文・削除を
 * 縦に並べて表示する。入力欄の状態（編集中の値・保存結果）はこのコンポーネントの
 * 内部で持つ。冊子が切り替わったら入力欄を新しい冊子の値に追随させる。
 *
 * @param {object|null} book 編集対象の冊子。null のときは emptyHint を出す
 * @param {string} [emptyHint] book が null のときに出す案内文
 * @param {(id: string, name: string) => boolean} onRename 名前変更。できたら true
 * @param {(id: string, theme: string) => void} onSetTheme テーマの変更
 * @param {(id: string, description: string) => boolean} onSetDescription 説明文の保存（空文字可）。できたら true
 * @param {(id: string) => boolean} onDelete 削除（メモは「デフォルト」へ移動済みであること）。できたら true
 * @param {number} [bookCount] 削除確認の案内に表示するメモ件数
 * @param {(id: string) => void} [onDeleted] 削除に成功したときに呼ぶ（選択の戻しなどに使う）
 * @param {() => void} [onClose] 渡すと下部に閉じるボタンを出す
 * @param {string} [closeLabel] 閉じるボタンのラベル
 */
export default function BookEditForm({
  book, emptyHint, onRename, onSetDescription, onSetTheme, onDelete,
  bookCount = 0, onDeleted, onClose, closeLabel = '設定を閉じる'
}) {
  const [renameName, setRenameName] = useState(book?.name ?? '')
  const [renameStatus, setRenameStatus] = useState(null)
  const [renameDesc, setRenameDesc] = useState(book?.description ?? '')
  const [descriptionStatus, setDescriptionStatus] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // 冊子の切り替えでは入力欄の状態をリセットする（パネルを閉じて開き直した時と同じ）
  useEffect(() => {
    setRenameStatus(null)
    setDescriptionStatus(null)
  }, [book?.id])
  // テーマ変更や保存で冊子の値が変わっても、入力中の名前・説明文の保存結果は消さない
  // （スクラップブック画面の旧実装と同じ Semantics: 入力欄は冊子の値に追随させ、
  //   ステータスのクリアは上の冊子切替Effects任せる）
  useEffect(() => {
    setRenameName(book?.name ?? '')
  }, [book?.id, book?.name])
  useEffect(() => {
    setRenameDesc(book?.description ?? '')
  }, [book?.id, book?.description])

  const canDelete = book != null && book.id !== DEFAULT_BOOK_ID

  const handleRename = () => {
    if (!book) return
    const name = renameName.trim()
    if (!name) return
    setRenameStatus(onRename(book.id, name) ? 'saved' : 'error')
  }

  // 説明文の保存（空文字可＝説明文の消去）
  const handleSaveDescription = () => {
    if (!book) return
    setDescriptionStatus(onSetDescription(book.id, renameDesc) ? 'saved' : 'error')
  }

  // 削除の実行（確認モーダルの「削除する」から呼ばれる）
  const handleDelete = () => {
    if (!book) return
    if (onDelete(book.id)) {
      setConfirmDelete(false)
      onDeleted?.(book.id)
    }
  }

  const actionButtonClass =
    'shrink-0 min-h-[44px] px-3 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <>
      <div className="memo-settings space-y-3 p-1">
        {!book && emptyHint && <p className="text-sm text-slate-600">{emptyHint}</p>}
        {book && (
          <>
            {/* 名前を変更 */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700 break-words">
                名前を変更（{book.name}）
              </p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={renameName}
                  onChange={(e) => {
                    setRenameName(e.target.value)
                    setRenameStatus(null)
                  }}
                  placeholder="新しい名前"
                  aria-label="冊子の名前"
                  className="min-w-0 flex-1 min-h-[44px] px-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
                <button
                  type="button"
                  onClick={handleRename}
                  disabled={!renameName.trim() || renameName.trim() === book.name}
                  className={actionButtonClass}
                >
                  変更
                </button>
              </div>
              {renameStatus === 'saved' && (
                <OperationNotice kind="success" inline>
                  ✓ 冊子名を「{book.name}」に変更しました。
                  {book.public && '公開マップへの反映は「共有」から行えます。'}
                </OperationNotice>
              )}
              {renameStatus === 'error' && (
                <OperationNotice kind="error" inline>
                  冊子名を保存できませんでした。端末の空き容量やブラウザーの保存設定を確認して、もう一度お試しください。
                </OperationNotice>
              )}
            </div>

            <div className="border-t border-slate-200" />

            <BookThemePicker value={book.theme} onChange={(theme) => onSetTheme(book.id, theme)} />

            <div className="border-t border-slate-200" />

            {/* 説明文（複数行）。公開マップの冊子カード・詳細に表示される。空保存で消去。
                編集欄は6行以上の高さを確保する */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700 break-words">説明文</p>
              <textarea
                value={renameDesc}
                onChange={(e) => { setRenameDesc(e.target.value); setDescriptionStatus(null) }}
                placeholder="冊子の説明（複数行入力できます）"
                aria-label="冊子の説明文"
                rows={6}
                className="block w-full bg-white px-2.5 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 resize-y"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex-[1_1_14rem] text-xs leading-relaxed text-slate-600">
                  説明文は公開マップの冊子カードと詳細に表示されます（Markdown 対応、画像は不可）。空のまま保存すると非表示になります。
                </p>
                <button
                  type="button"
                  onClick={handleSaveDescription}
                  disabled={descriptionStatus === 'saved'}
                  className={descriptionStatus === 'saved'
                    ? 'ml-auto min-h-11 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white'
                    : `${actionButtonClass} ml-auto`}
                >
                  {descriptionStatus === 'saved' ? '✓ 保存しました' : '説明文を保存'}
                </button>
              </div>
              {descriptionStatus === 'saved' && (
                <OperationNotice kind="success" inline>
                  この端末に保存しました。{book.public && '公開マップへの反映は「共有」から行えます。'}
                </OperationNotice>
              )}
              {descriptionStatus === 'error' && (
                <OperationNotice kind="error" inline>説明文を保存できませんでした。端末の空き容量やブラウザーの保存設定を確認して、もう一度お試しください。</OperationNotice>
              )}
            </div>

            <div className="border-t border-slate-200" />

            {canDelete && (
              <button
                type="button"
                aria-label={`「${book.name}」を削除`}
                onClick={() => setConfirmDelete(true)}
                className="memo-tool rounded-lg border border-red-300 bg-white px-4 text-red-700 shadow-sm hover:bg-red-50"
              >
                <MemoIcon name="trash" />冊子を削除
              </button>
            )}

            {!canDelete && (
              <p className="text-xs text-slate-500">「デフォルト」は削除できません（名前変更はできます）。</p>
            )}
          </>
        )}
      </div>
      {onClose && (
        <div className="flex justify-center border-t border-slate-200 pt-3">
          <button type="button" className="memo-tool rounded-lg border border-slate-300 bg-white px-5 shadow-sm"
            onClick={onClose}>
            {closeLabel}
          </button>
        </div>
      )}

      {/* 冊子削除の確認モーダル（公開取り下げ確認などと同形式） */}
      {confirmDelete && book && createPortal(
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="book-delete-title"
            className="w-full max-w-md scrap-paper shadow-lg">
            <div className="px-4 py-4">
              <h2 id="book-delete-title" className="text-sm font-semibold text-slate-800">
                冊子を削除
              </h2>
              <p className="mt-2 text-sm text-slate-700">
                『{book.name}』を削除しますか？メモ{bookCount}件が「デフォルト」へ移動します。
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  削除する
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}