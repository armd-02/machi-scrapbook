import React, { useMemo, useState } from 'react'
import { CategorySelect, FacetSelect, FilterInput, FilterSelect, KEYWORD_LABEL, WifiPowerRow } from '../ResultFilterBar'
import { applyResultFilters, genreFacetGroups, genreLabelOf } from '../../utils/resultFilters'

export default function WorkspaceFilters({
  items, categoryItems = items, filters, onChange, filtersActive, onClearAll, defaultSortLabel, compact = false, inlinePanels = false, children,
}) {
  const [panelTarget, setPanelTarget] = useState(null)
  const [activePanel, setActivePanel] = useState(null)
  const groups = useMemo(
    () => genreFacetGroups(applyResultFilters(items, { catFilter: filters.catFilter })),
    [items, filters.catFilter],
  )
  const facetCount = groups.reduce((count, group) => count + group.facets.length, 0)

  const changeCategory = (catFilter) => {
    const genres = filters.genres
    if (!genres?.length) {
      onChange({ catFilter })
      return
    }
    const nextGroups = genreFacetGroups(applyResultFilters(items, { catFilter }))
    const available = new Set(nextGroups.flatMap(({ facets }) => facets.map(({ value }) => value)))
    const remaining = genres.filter((genre) => available.has(genre))
    onChange({ catFilter, genres: remaining.length > 0 ? remaining : null })
  }

  return (
    <div
      className={`workspace-filters space-y-1 p-2 ${compact ? 'workspace-filters--compact' : ''}`}
      /* シート内（inlinePanels）では、シートの内容領域さいっぱいまで高さを伸ばし、
         パネル行（minmax(0, 1fr)）に残りの高さを渡す。パネル内のリストは flex でそれを受ける。 */
      style={inlinePanels ? { minHeight: '100%', gridTemplateRows: 'auto auto auto minmax(0, 1fr)' } : undefined}
    >
      <div className="workspace-filter-primary flex flex-wrap items-center gap-1.5">
        <FilterInput
          label={KEYWORD_LABEL}
          value={filters.nameFilter}
          onChange={(event) => onChange({ nameFilter: event.target.value })}
          filter="keyword"
          heading={null}
          className="workspace-keyword flex-[1_1_14rem] min-w-0"
        />
        <WifiPowerRow
          className="workspace-equipment flex-[1_1_18rem] min-w-0"
          wifiValue={filters.wifi}
          onWifiChange={(wifi) => onChange({ wifi })}
          powerValue={filters.power}
          onPowerChange={(power) => onChange({ power })}
          wheelchairValue={filters.wheelchair}
          onWheelchairChange={(wheelchair) => onChange({ wheelchair })}
        />
      </div>
      <div className="workspace-facets relative grid grid-cols-2 gap-2">
        <CategorySelect
          items={categoryItems}
          panelTarget={inlinePanels ? panelTarget : null}
          panelOpen={inlinePanels ? activePanel === 'category' : undefined}
          onPanelOpenChange={inlinePanels ? (open) => setActivePanel(open ? 'category' : null) : undefined}
          value={filters.catFilter}
          onChange={changeCategory}
          className="min-w-0"
          heading={null}
        />
        <FacetSelect
          className="min-w-0"
          panelTarget={inlinePanels ? panelTarget : null}
          panelOpen={inlinePanels ? activePanel === 'genre' : undefined}
          onPanelOpenChange={inlinePanels ? (open) => setActivePanel(open ? 'genre' : null) : undefined}
          groups={groups}
          label="ジャンル"
          icon="🏷️"
          labelInButton
          labelOf={genreLabelOf}
          multiple
          showEmpty
          value={filters.genres ?? ''}
          onChange={(genres) => onChange({
            genres: !genres || (genres.length > 0 && genres.length === facetCount) ? null : genres,
            cuisine: '',
          })}
        />
      </div>
      {inlinePanels && <div ref={setPanelTarget} className="workspace-inline-panel flex min-h-0 flex-1 flex-col overflow-hidden" />}
      <div className="workspace-filter-sort-row flex flex-wrap items-center gap-2">
        <FilterSelect
          label="並び順"
          value={filters.sortDir}
          onChange={(event) => onChange({ sortDir: event.target.value })}
          className="workspace-sort flex-1 min-w-0"
          filter="sort"
          heading={null}
        >
          <option value="none">{defaultSortLabel}</option>
          <option value="asc">名前あ行順</option>
          <option value="desc">名前逆順</option>
        </FilterSelect>
        {/* (design-p1) フィルタ全クリアは文字ボタンに一本化（✕は入力クリア専用） */}
        {filtersActive && (
          <button
            type="button"
            onClick={onClearAll}
            className="workspace-reset shrink-0 min-h-[44px] px-2 text-xs text-slate-600 bg-[#fffdf7] border border-slate-200 rounded-lg hover:bg-slate-100 focus-visible:outline-primary-500"
          >
            条件をリセット
          </button>
        )}
      </div>
      {children}
    </div>
  )
}
