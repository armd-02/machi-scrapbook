/**
 * (#62) バリアフリー検索 — 第4ピース: 地図描画用GeoJSON変換
 *
 * toStandardResults（barrierFreeResults.js）の正規化済み結果を、
 * 地図上の線（way）と点（node）描画用GeoJSONに変換する。
 * - way: bf.geometry（[[lon, lat], ...]）を LineString として使う
 *   （頂点平均の近似中心点は地図上では使わない）
 *   （ウェイ自体は当たり判定レイヤでタップできる。中点アイコンは 2026-12-01 に廃止）
 * - node: bf.geometry（[lon, lat]）を Point として使う
 * - relation: (#70) 対応施設。中心点（bf.geometry の1点）を Point として使う
 *   （node と同じ扱い: 地図上で点として扱える形にする）
 *
 * 色定数（PASSABILITY_COLORS / NODE_ROLE_COLORS / BF_NEW_ELEMENT_COLORS）は MapView の
 * レイヤ定義と凡例（BarrierFreeLegend）で共有する。
 * 第5ピース（GeoJSONダウンロード）でも bf.geometry をそのまま使える。
 */

import { tactilePavingState } from './barrierFreeResults'

// 線（way）の色: 点字ブロックの登録状態による。
// 明るいベクタベースマップ（OSMFJ）上で目立つよう高彩度の色を使う。
// あり（緑）／なし（赤）／未記録（濃いグレー）。
// (#xx) バリアフリー地図の描画は「通りやすさ」軸（PASSABILITY_COLORS）に移行済み。
// この定数は現在のところ地図描画では使っていない（点字ブロック登録状態の配色）。
export const TACTILE_LINE_COLORS = {
  yes: '#16a34a',      // 点字ブロックあり（緑）
  no: '#dc2626',       // 点字ブロックなし（濃い赤）
  unknown: '#475569'   // 未記録
}

// 点（node）の色: 役割（role）による。
// (#xx) 通りやすさ軸化で、縁石・横断歩道・その他は PASSABILITY_COLORS を使う。
// 残るのは案内信号の紫のみ。
export const NODE_ROLE_COLORS = {
  signal: '#7c3aed'    // 音声/振動案内信号（紫）
}

// (#xx) 通りやすさ（車椅子）軸の色。移動可能な要素（歩道・横断歩道・縁石・
// 階段・スロープ）は種別の代わりにこの軸で色分けする。
export const PASSABILITY_COLORS = {
  good: '#16a34a',     // 通りやすい（緑）
  caution: '#f59e0b',  // 注意（オレンジ）
  hard: '#dc2626',     // 通りにくい（赤）
  unknown: '#64748b'   // 情報なし（スレート）
}

// (#xx) スロープの「上がり/下り」グラデーションの薄・濃ペア。
// [薄い側（低い位置）, 濃い側（高い位置）] の順。
export const PASSABILITY_GRADIENTS = {
  good: ['#86efac', '#15803d'],
  caution: ['#fde68a', '#b45309'],
  hard: ['#fca5a5', '#b91c1c']
}

// (#70) 追加対象（バリアフリー検索の広げ）の要素色。
// T1で追加されたエレベーター/トイレ/車椅子用駐車場は、
// 点字ブロック・役割の分類とは別に、種別ごとに色を付ける。
// 階段・スロープは (#xx) 通りやすさ軸（PASSABILITY_COLORS）で色分けする。
// MapView のレイヤ定義と凡例（BarrierFreeLegend）で共有する。
export const BF_NEW_ELEMENT_COLORS = {
  elevator: '#2563eb',   // エレベーター（青）
  toilets: '#0f766e',    // トイレ（青緑。赤紫は警告に見えるため）
  parking: '#4f46e5'     // 車椅子用駐車場（藍。「通りやすい」の緑と紛らわしいため）
}

/**
 * (#70) T1追加対象の種別を返す（地図描画のカラー分け・凡例に使う）。
 * - highway=elevator → 'elevator'
 * - highway=steps → 'steps'
 * - amenity=toilets → 'toilets'
 * - parking_space=disabled → 'parking'
 * - ramp:wheelchair → 'ramp'
 * 上記に当てはまらない（既存の歩道/縁石/案内信号/横断歩道等）は null。
 * @param {object} result - 標準結果形状（tags を持つ）
 * @returns {'elevator'|'steps'|'toilets'|'parking'|'ramp'|null}
 */
export function newElementType(result) {
  const tags = (result && result.tags) || {}
  if (tags.highway === 'elevator') return 'elevator'
  if (tags.highway === 'steps') return 'steps'
  if (tags.amenity === 'toilets') return 'toilets'
  if (tags.parking_space === 'disabled') return 'parking'
  if (tags['ramp:wheelchair'] != null) return 'ramp'
  return null
}

/**
 * ノードの地図表示用役割（role）を返す（仕様: 第4ピース）。
 * - kerb と signal の両方: 'kerb+signal'
 * - kerb のみ: 'kerb'
 * - hasSound または hasVibration のみ: 'signal'
 * - 上記に当てはまらない横断歩道: 'crossing'
 * - どれにも当てはまらない: 'other'
 * kerb 判定は barrierFreeTypeLabel（barrierFreeResults.js）と同一
 * （barrier=kerb か kerb タグがある）。
 */
export function roleOf(result) {
  const r = result || {}
  const bf = r.bf || {}
  const tags = r.tags || {}
  const isSignal = !!(bf.hasSound || bf.hasVibration)
  const isKerb = tags.barrier === 'kerb' || tags.kerb != null
  if (isKerb && isSignal) return 'kerb+signal'
  if (isKerb) return 'kerb'
  if (isSignal) return 'signal'
  if (tags.highway === 'crossing') return 'crossing'
  return 'other'
}

// (#xx) 通りやすさ（車椅子）の判定。移動可能な要素（歩道・横断歩道・縁石・
// 階段・スロープ）を good / caution / hard / unknown の4値で返す。
// 対応施設（elevator/toilets/parking）と案内信号（role: 'signal'）は
// 種別色・案内色のままなので null を返す（passability は使わない）。
// 優先順位: hard → caution → good → unknown。
// @param {object} result - 標準結果形状（tags / bf を持つ）
// @returns {'good'|'caution'|'hard'|'unknown'|null}
export function passabilityOf(result) {
  const r = result || {}
  const tags = r.tags || {}
  const bf = r.bf || {}
  const newType = newElementType(r)
  const role = roleOf(r)

  // 施設・案内（種別色を使う）と案内信号は passability を計算しない
  if (newType === 'elevator' || newType === 'toilets' || newType === 'parking') return null
  if (role === 'signal') return null

  // 階段: hard（一律）
  if (newType === 'steps') return 'hard'

  // スロープ: wheelchair / 勾配で判定
  if (newType === 'ramp') return rampPassability(tags)

  // 横断歩道・縁石（node）: 縁石の状態で判定
  if (bf.kind === 'node') return kerbPassability(tags, bf)

  // 歩道（way）: wheelchair / 点字ブロック / 勾配で判定
  if (bf.kind === 'way') return footwayPassability(tags)

  return 'unknown'
}

// 勾配（incline）の絶対値が threshold% 以上か
function isSteepIncline(incline, threshold = 8) {
  const num = Number(incline)
  return Number.isFinite(num) && Math.abs(num) >= threshold
}

// 歩道（way）の通りやすさ。
// wheelchair=no → hard / wheelchair=limited → caution / tactile_paving=no → caution /
// |incline| >= 8% → caution / wheelchair=yes,designated か tactile_paving=yes → good /
// それ以外 → unknown
// (2026-12-19) 歩行者専用道路（highway=pedestrian）も footway と同じ判定を使う
// （passabilityOf は bf.kind === 'way' すべてに適用されるため追加処理は不要）。
function footwayPassability(tags) {
  const wheelchair = tags.wheelchair
  const tactile = tags.tactile_paving
  if (wheelchair === 'no') return 'hard'
  if (wheelchair === 'limited') return 'caution'
  if (tactile === 'no') return 'caution'
  if (isSteepIncline(tags.incline)) return 'caution'
  if (wheelchair === 'yes' || wheelchair === 'designated' || tactile === 'yes') return 'good'
  return 'unknown'
}

// 横断歩道・縁石（node）の通りやすさ。縁石の値で判定。
// kerb=flush/lowered → good / kerb=raised → hard / kerb=rolled → caution /
// それ以外（または縁石の情報なし）→ unknown
function kerbPassability(tags, bf) {
  const kerb = (bf && bf.kerb != null) ? bf.kerb : tags.kerb
  if (kerb === 'flush' || kerb === 'lowered') return 'good'
  if (kerb === 'raised') return 'hard'
  if (kerb === 'rolled') return 'caution'
  return 'unknown'
}

// スロープの通りやすさ。
// wheelchair=no → hard / wheelchair=limited → caution / |incline| >= 8% → caution /
// それ以外 → good
function rampPassability(tags) {
  const wheelchair = tags.wheelchair
  if (wheelchair === 'no') return 'hard'
  if (wheelchair === 'limited') return 'caution'
  if (isSteepIncline(tags.incline)) return 'caution'
  return 'good'
}

// (#xx) スロープのグラデーション向きを返す（incline タグから）。
// 'up' / 正の数値% → 'up'、'down' / 負の数値% → 'down'。
// 向きが分からない（未登録・空・非数値・0）場合は null。
// @param {object} tags - タグ
// @returns {'up'|'down'|null}
export function rampGradientDirection(tags) {
  const incline = (tags && tags.incline) ?? null
  if (incline == null || incline === '') return null
  if (incline === 'up') return 'up'
  if (incline === 'down') return 'down'
  const num = Number(incline)
  if (Number.isFinite(num)) {
    if (num > 0) return 'up'
    if (num < 0) return 'down'
  }
  return null
}
/**
 * バリアフリー検索結果（標準結果形状、bf フィールド付き）を
 * 地図描画用GeoJSON（FeatureCollection）に変換する。
 *
 * 各featureのproperties:
 * - key: `${type}/${id}`（結果リストのキーと同一。クリック時の特定用）
 * - kind: 'way' | 'node'（relation も 'node' として扱われる）
 * - name: name タグの値（無ければ null）
 * - way のみ: tactile（'yes' | 'no' | null）
 *   plus route: 点字ブロック付き歩道（tactile_paving = yes / separate）なら true。
 *   地図では太い線（経路）として強調描画に使う（bf-line-casing / bf-line）。
 * - node のみ: role（'signal' | 'kerb' | 'kerb+signal' | 'other'）
 * - T1追加対象（#70）: newType（'elevator' | 'steps' | 'toilets' | 'parking' | 'ramp'）。
 *   追加対象でなければ付与されない（既存の歩道等には存在しない）。
 * - (#xx) pass: 通りやすさ（'good' | 'caution' | 'hard' | 'unknown'）。
 *   対応施設・案内信号は null（種別色・案内色で描画）。
 * - (#xx) gradient: スロープのみで「上がり/下り」（'up' | 'down'）。
 *   向きが分からないときは付与しない。
 *
 * 線・点の仕分けは bf.kind（'way' / 'node' / 'relation'）で行う（仕様2）。
 * relation は中心点の Point として描画（node と同一の扱い）。
 *
 * (2026-12-19) 歩行者専用道路（highway=pedestrian）は footway と同じ扱い
 * （LineString で描画し、pass は footwayPassability で判定）。
 * area=yes の pedestrian（広場）は閉じたウェイになるが、既存の geometry 処理では
 * 頂点列そのままの LineString（輪郭）になるだけで破綻しない（面描画はしない）。
 *
 * 描画に使えるジオメトリが無い要素（wayが1点未満、node/relationが座標なし）は除外する。
 * @param {Array} results - toStandardResults の出力
 * @returns {{type:'FeatureCollection', features:Array}}
 */
export function barrierFreeToMapGeoJSON(results) {
  const features = []
  for (const r of Array.isArray(results) ? results : []) {
    if (!r || typeof r !== 'object') continue
    const geom = r.bf && Array.isArray(r.bf.geometry) ? r.bf.geometry : []
    const key = `${r.type}/${r.id}`
    const newType = newElementType(r)

    if (r.bf && r.bf.kind === 'way' && geom.length >= 2) {
      // tactile は yes / no / null の3値に正規化（その他は未記録扱い）
      const tactile = (r.bf.tactile === 'yes' || r.bf.tactile === 'no') ? r.bf.tactile : null
      // (#xx) 通りやすさ（pass）と、スロープのグラデーション向き（gradient）
      const pass = passabilityOf(r)
      const gradient = newType === 'ramp' ? rampGradientDirection(r.tags) : null
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: geom },
        properties: {
          key,
          kind: 'way',
          name: r.name || null,
          ...(r.tags?.footway === 'crossing' ? { crossing: true } : {}),
          // (#70) T1追加対象の種別（既存の歩道等には付与しない）
          ...(newType ? { newType } : {}),
          // 点字ブロック付き歩道（yes / separate）は経路として太い線で描画する。
          // 判定は tactilePavingState（検索の点字ブロック定義と同一）を使う。
          ...(tactilePavingState(r) === 'yes' ? { route: true } : {}),
          tactile,
          pass,
          ...(gradient ? { gradient } : {})
        }
      })
    } else if (r.bf && r.bf.kind === 'node' && geom.length === 2) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: geom },
        properties: {
          key,
          kind: 'node',
          name: r.name || null,
          role: roleOf(r),
          // (#70) T1追加対象の種別（既存の縁石等には付与しない）
          ...(newType ? { newType } : {}),
          // (#xx) 通りやすさ（pass）
          pass: passabilityOf(r)
        }
      })
    } else if (r.bf && r.bf.kind === 'relation' && geom.length === 2) {
      // (#70) 対応施設（relation）は中心点を Point として描画（node と同じ扱い）
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: geom },
        properties: {
          key,
          kind: 'node',
          name: r.name || null,
          role: roleOf(r),
          // (#70) T1追加対象の種別（既存の縁石等には付与しない）
          ...(newType ? { newType } : {}),
          // (#xx) 通りやすさ（pass）
          pass: passabilityOf(r)
        }
      })
    }
  }
  return { type: 'FeatureCollection', features }
}
