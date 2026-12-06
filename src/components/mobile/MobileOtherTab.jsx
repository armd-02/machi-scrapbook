import React, { useState } from 'react'
import MobileBatchMatch from './MobileBatchMatch'
import StatisticsPanel from '../StatisticsPanel'
import AboutPanel from '../AboutPanel'
import { useLocationSearch } from '../../hooks/useLocationSearch'
import LocationSearchBlock from './LocationSearchBlock'

/**
 * (#59) モバイル「その他」タブ
 *
 * 集計・出力・店名→座標一括対応・説明をまとめて配置する。
 * 内部で3つのサブタブ（ボタン）を持つ。
 * （まちメモ帳は下部ナビの独立タブに分離したため、ここには置かない）
 *
 * (#59) 上側に場所指定ブロック（useLocationSearch + LocationSearchBlock）を置く。
 * このタブ側は独立して場所を設定して検索し、appState.results に反映できる
 * （店名→座標一括対応・集計・出力機能の前提）。地図は registerAsShared=false で
 * 共有インスタンスを壊さない（検索タブ側の地図を保持）。
 */

const SUBTABS = [
  { id: 'batch', label: '店名→座標' },
  { id: 'stats', label: '集計・出力' },
  { id: 'about', label: '使い方' },
]

export default function MobileOtherTab({ onMarkerClick = null }) {
  const [sub, setSub] = useState('batch')
  const loc = useLocationSearch('other')

  return (
    <div className="h-full flex flex-col" data-testid="mobile-other-tab">
      {/* (#59) 場所指定ブロック（検索タブと共有の構造）。このタブ側は独立に
          場所を設定して検索できる。地図は registerAsShared=false */}
      <div className="flex-1 overflow-y-auto min-h-0 px-3 py-3 space-y-3">
        <LocationSearchBlock
          loc={loc}
          onMarkerClick={onMarkerClick}
          registerAsShared={false}
          idPrefix="other"
        />
      </div>

      <div className="shrink-0 bg-white border-b border-slate-200 px-2 pt-2">
        <div className="flex gap-1" role="tablist" aria-label="その他の機能">
          {SUBTABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={sub === t.id}
              onClick={() => setSub(t.id)}
              className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
                sub === t.id
                  ? 'bg-primary-50 text-primary-700 font-medium'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {sub === 'batch' && <MobileBatchMatch />}
        {sub === 'stats' && (
          <div className="p-3 space-y-3">
            <StatisticsPanel />
            {/* (#75) CSV/GeoJSON 保存はヘッダーのハンバーガーメニューへ集約 */}
          </div>
        )}
        {sub === 'about' && (
          <div className="p-4">
            <AboutPanel />
          </div>
        )}
      </div>
    </div>
  )
}
