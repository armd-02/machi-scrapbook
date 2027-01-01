import React, { useState } from 'react'
import { useApp } from '../context/AppContext'
import {
  PASSABILITY_COLORS,
  PASSABILITY_GRADIENTS,
  BF_NEW_ELEMENT_COLORS,
  NODE_ROLE_COLORS
} from '../utils/barrierFreeGeoJSON'
import { getFacilityIcon, facilityIconUrl } from '../utils/facilityIcon'

/**
 * (#62) バリアフリー検索の地図凡例（第4ピース）
 *
 * バリアフリー検索（resultKind === 'barrier_free'）の結果を地図上で
 * 線（歩道way）と点（縁石・案内信号node）として表示するときの色を説明する。
 *
 * (#xx) 通りやすさ軸化: 移動可能な要素（歩道・横断歩道・縁石・階段・スロープ）は
 * 「通りやすさ」軸（good/caution/hard/unknown）で色分けし、対応施設は種別色、
 * 案内信号は紫にする。凡例も 2 グループ（通りやすさ / 施設・案内）に再編成。
 *
 * (2026-12-17) 大阪市バリアフリーマップの凡例（誘導ブロックの線誘導／街角整備・
 * エレベーター・音響信号）に対応する名称に見直した。点字ブロック付き歩道は
 * 太い線で「通れる経路」として描画されるため、凡例でも太い線のスウォッチで
 * 示す。街角整備（低い縁石）は点表示の通りやすい（緑）に対応する。
 *
 * (2026-12-19) 凡例は折りたたみ式で、初期は閉じた状態にする
 * （ユーザー指摘: 凡例が大きく開いたままになるのは他 UI と不統一）。
 *
 * (2026-12-20) 凡例のトイレ項目は、種別色の点ではなく通常の施設アイコン
 * （amenity=toilets → icons/toilet.png。他施設と同じ getFacilityIcon 解決）にする。
 *
 * - 表示条件はコンポーネント内で context（AppContext）から判定する。
 *   resultKind === 'barrier_free' かつ結果が1件以上ある場合のみ表示、
 *   それ以外は null（非表示）。
 * - 地図ブロック側（固定領域）に通常のレイアウトフローで描画する。リストや本文の
 *   スクロールで凡例が流れていかないよう、地図ブロック内に配置する
 *   （モバイル検索タブの地図ブロック・一覧タブの地図ブロック）。
 * - 色は bf-line / bf-node レイヤのpaintと同一の定数（barrierFreeGeoJSON.js）
 *   を使うため、凡例と地図表示がずれることはない。
 */

// (2026-12-17) 点字ブロック付き歩道（経路・太い線）の項目。
// 市のマップの「誘導ブロック（線誘導）」に対応。色は通りやすさ軸に従うため、
// スウォッチは typical な「通りやすい」の緑を太く描画する。
const ROUTE_ITEM = {
  color: PASSABILITY_COLORS.good,
  label: '点字ブロック付き歩道（線誘導）',
  note: '太い線。色は通りやすさによる'
}

// (#xx) 通りやすさ（車椅子）軸の項目（線スウォッチ）。
const PASSABILITY_ITEMS = [
  { color: PASSABILITY_COLORS.good, label: '通りやすい' },
  { color: PASSABILITY_COLORS.caution, label: '注意' },
  { color: PASSABILITY_COLORS.hard, label: '通りにくい（階段など）' },
  { color: PASSABILITY_COLORS.unknown, label: '情報なし（横断歩道など）' }
]

// (2026-12-17) 施設・案内の項目（点スウォッチ）。市のマップの凡例
// （エレベーター・街角整備・音響信号）に対応する名称にする。
// (2026-12-20) トイレは点スウォッチの代わりに通常の施設アイコンを使う
// （useNormalIcon: getFacilityIcon({ amenity: 'toilets' }) → toilet.png）。
const FACILITY_ITEMS = [
  { color: BF_NEW_ELEMENT_COLORS.elevator, label: 'エレベーター' },
  { color: NODE_ROLE_COLORS.signal, label: '音響信号（音・振動案内）' },
  { color: PASSABILITY_COLORS.good, label: '街角整備（低い縁石）' },
  { useNormalIcon: true, label: 'トイレ' },
  { color: BF_NEW_ELEMENT_COLORS.parking, label: '車椅子用駐車場' }
]

// 通常アイコンの URL（amenity=toilets の施設アイコン。他施設と同じ解決経路）
const TOILET_ICON_URL = facilityIconUrl(getFacilityIcon({ amenity: 'toilets' }))

export default function BarrierFreeLegend({ twoColumns = false, overlay = false }) {
  const { state } = useApp()
  const [open, setOpen] = useState(false)
  const results = state.results || []
  if (state.resultKind !== 'barrier_free' || results.length === 0) return null

  return (
    <div className={overlay ? 'absolute bottom-3 left-2 z-10 flex flex-col-reverse items-start gap-1' : 'rounded-lg border border-slate-200 bg-white/95 px-3 py-2 shadow-md'}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={overlay ? 'grid size-11 place-items-center rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 shadow-md' : 'mb-1 flex w-full items-center justify-between text-xs font-semibold text-slate-700'}
      >
        凡例
        {!overlay && <span aria-hidden="true" className="text-slate-500">{open ? '▾' : '▸'}</span>}
      </button>
      {open && (
      <div className={`${overlay ? 'max-h-[min(60dvh,240px)] max-w-[calc(100vw-3rem)] overflow-y-auto rounded-lg border border-slate-200 bg-white/95 p-3 shadow-md ' : ''}space-y-2 ${twoColumns ? 'grid grid-flow-col grid-cols-2 gap-x-3' : ''}`}>
        {/* (2026-12-17) グループ1: 経路（点字ブロック）＋通りやすさ（車椅子） */}
        <div>
          <div className="mb-0.5 text-[11px] font-medium text-slate-500">経路（通りやすさ・車椅子）</div>
          <ul className="space-y-1">
            {/* 点字ブロック付き歩道: 太い線のスウォッチ（地図の bf-line route を太く見せる） */}
            <li className="flex items-start gap-1.5 text-[11px] text-slate-600">
              <span
                aria-hidden="true"
                className="mt-[2px] inline-block h-[6px] w-5 shrink-0 rounded-full"
                style={{ backgroundColor: ROUTE_ITEM.color }}
              />
              <div>
                {ROUTE_ITEM.label}
                <div className="text-slate-500">{ROUTE_ITEM.note}</div>
              </div>
            </li>
            {PASSABILITY_ITEMS.map((item) => (
              <li key={item.label} className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <span
                  aria-hidden="true"
                  className="inline-block h-[3px] w-5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                {item.label}
              </li>
            ))}
            {/* (#xx) スロープのグラデーションの例（薄い→濃い） */}
            <li className="flex items-start gap-1.5 text-[11px] text-slate-600">
              <span
                aria-hidden="true"
                className="inline-block h-[3px] w-5 shrink-0 rounded-full"
                style={{
                  background: `linear-gradient(to right, ${PASSABILITY_GRADIENTS.good[0]}, ${PASSABILITY_GRADIENTS.good[1]})`
                }}
              />
              <div>
                スロープ
                <div className="text-slate-500">濃い方が高い位置</div>
              </div>
            </li>
          </ul>
        </div>
        {/* (#xx) グループ2: 施設・案内 */}
        <div>
          <div className="mb-0.5 text-[11px] font-medium text-slate-500">施設・案内</div>
          <ul className="space-y-1">
            {FACILITY_ITEMS.map((item) => (
              <li key={item.label} className="flex items-center gap-1.5 text-[11px] text-slate-600">
                {item.useNormalIcon ? (
                  <img
                    src={TOILET_ICON_URL}
                    alt=""
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white"
                    style={{ backgroundColor: item.color }}
                  />
                )}
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      </div>
      )}
    </div>
  )
}
