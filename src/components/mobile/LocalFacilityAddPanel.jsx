import BookOptions from './BookOptions'
import React, { useState } from 'react'
import { CATEGORIES, CATEGORY_GROUPS, getCategoryById } from '../../data/categories'
import { primaryTagForCategory, categoryIdForPrimaryTag } from '../../utils/categoryTag'
import { createLocalFacility, memochoKeyOf, isLocalFacility } from '../../utils/memocho'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import { useMemocho, isLastSaveOk } from '../../hooks/useMemocho'
import { useRegistrationBook } from '../../hooks/useRegistrationBook'
import { submitLocalFacility } from '../../utils/guildIntake'
import LocalLocationPicker from './LocalLocationPicker'

/**
 * ローカル施設追加パネル（Issue #77 第1段階-2）。
 *
 * フロー:
 *   ① 位置選択: マップ上で中心を動かして位置を指定。
 *      「この位置で登録」でフォームへ進む。
 *   ② 情報入力: 名称（必須）・種別（barrier_free 除外）・登録先冊子・位置表示。
 *      保存で createLocalFacility() + useMemocho の addLocal() を呼び、
 *      選択した冊子へ追加する。
 *
 * 保存後に onClose()（フローを閉じる）と onSaved(name, bookId)（親が
 * 「追加しました」通知を表示）を呼び出す。
 *
 * (#77 第1段階-4) 編集モード（facility prop を渡す場合）:
 *   既存のローカル施設の名称・種別・位置を訂正する。フォームを最初から表示し、
 *   現在の値を初期値にする。登録先冊子を選ばない（編集はキーを持つ全アイテムに
 *   一貫して反映される）。保存で useMemocho の updateLocal() を呼び、
 *   onSaved(name) を呼んだあと onClose()（フローを閉じる）を呼び出す。
 *
 * 種別は primaryTagForCategory() の代表タグ（例: cafe → amenity=cafe）を
 * tags に含める（barrier_free は代表タグが無く、ここからは除外）。
 */

// 種別セレクト用: グループ（optgroup）ごとに並べ、代表タグがある種別だけを表示する。
const LOCAL_CATEGORY_GROUPS = CATEGORY_GROUPS.map((g) => ({
  name: g.name,
  categories: g.ids.map((id) => getCategoryById(id)).filter((c) => c && primaryTagForCategory(c.id)),
}))

export default function LocalFacilityAddPanel({
  initialCenter = null,
  // 位置選択マップの初期ズーム（見ていた地図のズームを引き継ぐ。null で picker 側既定）
  initialZoom = null,
  defaultBookId = 'default',
  onClose = null,
  onSaved = null,
  onAddToResults = null,
  // (#77 第1段階-4) 編集モード: 既存のローカル施設を訂正する。渡すと編集モードになる
  facility = null,
}) {
  const { books } = useScrapbooks()
  const { addLocal, updateLocal } = useMemocho()
  const { registrationBookId } = useRegistrationBook()
  const isEdit = isLocalFacility(facility)

  const [step, setStep] = useState(isEdit ? 'form' : 'location')
  const [center, setCenter] = useState(isEdit ? [facility.lon, facility.lat] : initialCenter)
  const [mapLoaded, setMapLoaded] = useState(isEdit ? true : false)
  const [name, setName] = useState(isEdit ? (facility.name || '') : '')
  // 編集モード: 現在の種別は代表タグから逆引き。逆引きできない場合は未選択（選び直し）
  const [category, setCategory] = useState(isEdit ? (categoryIdForPrimaryTag(facility.tags) ?? '') : '')
  // 登録先冊子: defaultBookId が 'all'（全冊子フィルタ中）の場合は
  // 登録先冊子（既定）を使う。編集モードでは使わない
  const [bookId, setBookId] = useState(
    defaultBookId === 'all' ? registrationBookId : defaultBookId,
  )
  const [error, setError] = useState('')

  const handleCenterChange = (c) => {
    setCenter(c)
    setMapLoaded(true)
  }

  const handleSave = (e) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError('名称を入力してください。')
      return
    }
    if (!category) {
      setError('種別を選んでください。')
      return
    }
    const tag = primaryTagForCategory(category)
    const tags = tag ? { name: trimmed, [tag.key]: tag.value } : { name: trimmed }
    // center は [経度, 緯度]（位置選択マップが通知する形式）
    const lon = center[0]
    const lat = center[1]
    if (isEdit) {
      // (#77 第1段階-4) 編集: キーを持つ全アイテムに施設情報を反映する
      const changed = updateLocal(memochoKeyOf(facility), { name: trimmed, lat, lon, tags })
      if (!changed || !isLastSaveOk()) {
        setError('保存できませんでした。容量不足の可能性があります。')
        return
      }
      // 保存成功: フローを閉じ、親に通知（「変更しました」表示）
      onSaved?.(trimmed)
      onClose?.()
      return
    }
    const newFacility = createLocalFacility({ name: trimmed, lat, lon, tags })
    if (!newFacility) {
      setError('位置を正しく取得できません。「位置を直す」で再指定してください。')
      return
    }
    if (onAddToResults) {
      onAddToResults(newFacility)
      onClose?.()
      return
    }
    if (!books.some((book) => book.id === bookId)) {
      setError('登録先の冊子を選んでください。')
      return
    }
    const added = addLocal(newFacility, bookId)
    if (!added || !isLastSaveOk()) {
      setError('保存できませんでした。容量不足の可能性があります。')
      return
    }
    // (Issue #77) 追加成功 → ギルドへの匿名送信（無言・非同期）。失敗しても未送信のままにし、
    // 次の起動時のスイープで再試行される
    void submitLocalFacility(newFacility)
    // 保存成功: フローを閉じ、親に通知（「追加しました」表示）
    onSaved?.(trimmed, bookId)
    onClose?.()
  }

  // 位置表示（緯度・経度は小数5桁）
  const locationText = center
    ? `緯度 ${center[1].toFixed(5)}, 経度 ${center[0].toFixed(5)}`
    : '位置が未定着です'

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-end justify-center"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? '施設情報を編集' : '施設を追加'}
        // PC（sm以上）ではパネル幅を広げ、マップを縦横とも大きく使えるようにする
        // （ユーザー指示 2026-12-18: 追加時のマップが小さい）
        className="w-full sm:max-w-2xl bg-white border border-slate-200 rounded-t-lg shadow-lg max-h-[90dvh] flex flex-col"
      >
        <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-800">{isEdit ? '施設情報を編集' : '施設を追加'}</h2>
          <button
            type="button"
            onClick={() => onClose?.()}
            aria-label="閉じる"
            className="min-h-[44px] grid place-items-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div className="flex-1 overflow-y-auto min-h-0 p-4">
          {step === 'location' ? (
            <>
              <p className="text-sm text-slate-700">
                地図をドラッグ・ピンチで位置を移動し、マーカーが対象の場所に来るようにしてください。
              </p>
              {!isEdit && (
                <p className="mt-2 text-xs text-slate-500">検索しても見つからない場合は手動登録します</p>
              )}
              <LocalLocationPicker
                // 位置を直すで再マウントした場合、最後の選択位置を継承する
                // （picker はマウント時の値のみ使うため、中心変化で再マウントされない）
                initialCenter={center}
                initialZoom={initialZoom}
                onCenterChange={handleCenterChange}
              />
              <button
                type="button"
                disabled={!mapLoaded || !center}
                onClick={() => setStep('form')}
                className="mt-3 w-full min-h-[44px] px-3 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isEdit ? 'この位置を使う' : onAddToResults ? 'この位置で次へ' : 'この位置で登録'}
              </button>
            </>
          ) : (
            <form onSubmit={handleSave}>
              <div className="space-y-3">
                {/* 名称（必須） */}
                <div>
                  <label htmlFor="local-facility-name" className="block text-sm font-medium text-slate-700 mb-1">
                    名称 <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id="local-facility-name"
                    type="text"
                    value={name}
                    onChange={(e) => { setName(e.target.value); setError('') }}
                    placeholder="例: 街角の喫茶店"
                    className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>

                {/* 種別（必須・barrier_free は除外） */}
                <div>
                  <label htmlFor="local-facility-category" className="block text-sm font-medium text-slate-700 mb-1">
                    種別 <span aria-hidden="true">*</span>
                  </label>
                  <select
                    id="local-facility-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    required
                    className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    {LOCAL_CATEGORY_GROUPS.map((g) => (
                      <optgroup key={g.name} label={g.name}>
                        {g.categories.map((c) => (
                          <option key={c.id} value={c.id}>{c.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {/* 登録先冊子（編集モードでは出さない: 全アイテムに反映される） */}
                {!isEdit && !onAddToResults && (
                  <div>
                    <label htmlFor="local-facility-book" className="block text-sm font-medium text-slate-700 mb-1">
                      登録先冊子
                    </label>
                    <select
                      id="local-facility-book"
                      value={bookId}
                      onChange={(e) => setBookId(e.target.value)}
                      required
                      className="w-full min-h-[44px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <option value="" disabled>冊子を選択</option>
                      <BookOptions books={books} />
                    </select>
                  </div>
                )}

                {/* 位置表示＋位置を直す */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-sm text-slate-700" data-testid="local-facility-location">
                    {locationText}
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep('location')}
                    className="text-sm font-medium text-primary-600 hover:text-primary-700"
                  >
                    位置を直す
                  </button>
                </div>
              </div>

              {error && (
                <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>
              )}

              <button
                type="submit"
                className="mt-4 w-full min-h-[44px] px-3 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
              >
                {isEdit ? '変更を保存' : onAddToResults ? '検索結果に追加' : 'スクラップブックに追加'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
