/**
 * (#61) OSMバリアフリータグの解釈 → 日本語表示アイテム
 *
 * 解釈対象（OSMに登録済みのタグのみ表示。未登録は出さない・捏造しない）:
 *   wheelchair                 車椅子（yes / no / limited / designated）
 *   wheelchair:description     補足説明（:ja > 本体 > :en の優先順）
 *   toilets:wheelchair         バリアフリートイレ
 *   capacity:disabled          バリアフリー駐車台数
 *   elevator (+elevator:count) エレベーター
 *   tactile_paving             点字ブロック
 *   hearing_loop               ヒアリングループ
 *   stroller                   ベビーカー
 *
 * 利用箇所:
 *   - MobileFacilityDetail（詳細シートの「バリアフリー情報」セクション）
 *   - MobileFacilityCard（車椅子バッジ）
 *   - ResultsPanel（PC一覧表の「バリアフリー」列）
 *   - MapView（マーカーポップアップ）
 */

const TONE_CLASSES = {
  yes: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  no: 'text-rose-700 bg-rose-50 border-rose-200',
  limited: 'text-amber-700 bg-amber-50 border-amber-200',
  designated: 'text-sky-700 bg-sky-50 border-sky-200',
  unknown: 'text-slate-600 bg-slate-50 border-slate-200'
}

const TONE_LABELS = {
  yes: 'あり',
  no: 'なし',
  limited: '一部利用可',
  designated: '専用あり',
  unknown: ''
}

/** 値 → トーン（yes/no/limited/designated/unknown） */
export function toneOf(value) {
  const v = String(value).toLowerCase()
  if (v === 'yes' || v === 'full' || v === '1') return 'yes'
  if (v === 'no' || v === 'none' || v === '0') return 'no'
  if (v === 'limited' || v === 'partial') return 'limited'
  if (v === 'designated') return 'designated'
  return 'unknown'
}

/**
 * 地域言語付き値の選択: `${key}:ja` → `${key}` → `${key}:en` の優先順
 * @returns {string} 該当がなければ ''
 */
export function pickLocalized(tags, baseKey) {
  if (!tags) return ''
  return tags[`${baseKey}:ja`] || tags[baseKey] || tags[`${baseKey}:en`] || ''
}

const WC_LABELS = {
  yes: '車椅子対応',
  no: '車椅子非対応',
  limited: '車椅子一部対応',
  designated: '車椅子専用スペースあり',
  unknown: ''
}

/**
 * タグからバリアフリー情報を解析する
 * @param {object|null} tags OSMタグ
 * @returns {Array<{key:string, icon:string, label:string, status:string, tone:string, cls:string, note:string}>}
 *          該当タグがなければ空配列
 */
export function parseAccessibility(tags) {
  if (!tags) return []
  const items = []

  const push = (key, icon, label, value, note = '') => {
    const tone = toneOf(value)
    items.push({
      key,
      icon,
      label,
      status: tone === 'unknown' ? String(value) : TONE_LABELS[tone],
      tone,
      cls: TONE_CLASSES[tone],
      note
    })
  }

  // 車椅子（主情報。unknown値は生の値をそのまま表示）
  if (tags.wheelchair) {
    const tone = toneOf(tags.wheelchair)
    items.push({
      key: 'wheelchair',
      icon: '♿',
      label: '車椅子',
      status: WC_LABELS[tone] || String(tags.wheelchair),
      tone,
      cls: TONE_CLASSES[tone],
      note: pickLocalized(tags, 'wheelchair:description')
    })
  }

  if (tags['toilets:wheelchair']) {
    push('toilets:wheelchair', '🚻', 'バリアフリートイレ', tags['toilets:wheelchair'])
  }

  if (tags['capacity:disabled']) {
    items.push({
      key: 'capacity:disabled',
      icon: '🅿️',
      label: 'バリアフリー駐車',
      status: `${tags['capacity:disabled']}台`,
      tone: 'yes',
      cls: TONE_CLASSES.yes,
      note: ''
    })
  }

  if (tags.elevator) {
    push('elevator', '🛗', 'エレベーター', tags.elevator,
      tags['elevator:count'] ? `${tags['elevator:count']}基` : '')
  }

  // 点字ブロック: separate（別設置）は「あり」系として扱う
  if (tags.tactile_paving) {
    if (tags.tactile_paving === 'separate') {
      items.push({
        key: 'tactile_paving', icon: '🦯', label: '点字ブロック',
        status: '別設置（誘導線等）', tone: 'yes', cls: TONE_CLASSES.yes, note: ''
      })
    } else {
      push('tactile_paving', '🦯', '点字ブロック', tags.tactile_paving)
    }
  }

  if (tags.hearing_loop) push('hearing_loop', '🎧', 'ヒアリングループ', tags.hearing_loop)
  if (tags.stroller) push('stroller', '🚼', 'ベビーカー', tags.stroller)

  return items
}

/**
 * カード・一覧表用: 車椅子情報のコンパクトバッジ
 * @returns {{text:string, cls:string}|null} wheelchairタグがなければnull
 */
export function wheelchairBadge(tags) {
  if (!tags || !tags.wheelchair) return null
  const tone = toneOf(tags.wheelchair)
  return {
    text: WC_LABELS[tone] || `♿ ${tags.wheelchair}`,
    cls: TONE_CLASSES[tone]
  }
}

/**
 * (#70) バリアフリー要素の数値タグ（幅・勾配・平滑度・路面）の表示項目。
 *
 * 詳細シートに「登録されている項目のみ」を表示する（未登録は出さない・捏造しない）。
 * 幅（width）は OSM の単位（メートル）に従って m を付ける。数値らしくない値はそのまま。
 * @param {object} tags - OSM の tags
 * @returns {{key:string, label:string, value:string}[]}
 */
export function parseBarrierFreeMeasurements(tags) {
  if (!tags) return []
  const items = []
  if (tags.width != null && tags.width !== '') {
    const w = tags.width
    items.push({
      key: 'width',
      label: '幅',
      value: Number.isFinite(Number(w)) ? `${w} m` : `${w}`
    })
  }
  if (tags.incline != null && tags.incline !== '') {
    items.push({ key: 'incline', label: '勾配', value: `${tags.incline}` })
  }
  if (tags.smoothness != null && tags.smoothness !== '') {
    items.push({ key: 'smoothness', label: '平滑度', value: `${tags.smoothness}` })
  }
  if (tags.surface != null && tags.surface !== '') {
    items.push({ key: 'surface', label: '路面', value: `${tags.surface}` })
  }
  return items
}

// (#70) wheelchair タグの「4状態」判定（対応施設カードの表示用）
//   yes → 'yes'、limited → 'limited'、no → 'no'、未登録または不明な値 → 'unknown'
// designated（車椅子専用スペースあり）は「対応」に含める。
// toneOf と独立に、4状態に収束させる（designated は yes に統合）。
export function wheelchairState(tags) {
  const v = (tags || {}).wheelchair
  if (v == null) return 'unknown'
  if (v === 'yes' || v === 'designated') return 'yes'
  if (v === 'limited') return 'limited'
  if (v === 'no') return 'no'
  return 'unknown'
}

// (#70) wheelchair タグの4状態の日本語表示ラベル
// 色だけに頼らず文字で示すため、各状態に明確な文字ラベルを付ける。
export const WHEELCHAIR_STATE_LABELS = {
  yes: '対応（登録情報）',
  limited: '条件付き',
  no: '非対応（登録情報）',
  unknown: '不明'
}

// (#70) wheelchair タグの4状態のバッジ色（文字と併用。色だけに頼らない）
export const WHEELCHAIR_STATE_CLASSES = {
  yes: 'bg-emerald-50 text-emerald-700',
  limited: 'bg-amber-50 text-amber-700',
  no: 'bg-rose-50 text-rose-600',
  unknown: 'bg-slate-100 text-slate-500'
}

// (#70 Y4) 詳細シート用の車椅子状態ラベル。カードのバッジ（WHEELCHAIR_STATE_LABELS）より
// 「（登録情報）」注記を省略した短い表示（フィルタ選択肢と同じ文字列）
export const WHEELCHAIR_STATE_DETAIL_LABELS = {
  yes: '対応',
  limited: '条件付き',
  no: '非対応',
  unknown: '不明'
}

// (#70) wheelchair タグの4状態ラベルを返す（未登録 → 「不明」）
export function wheelchairStateLabel(tags) {
  return WHEELCHAIR_STATE_LABELS[wheelchairState(tags)]
}
