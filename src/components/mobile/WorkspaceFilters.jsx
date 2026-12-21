import React, { useMemo } from 'react'
import { CategorySelect, FacetSelect, FilterInput, FilterSelect, KEYWORD_LABEL, WifiPowerRow } from '../ResultFilterBar'
import { genreFacetGroups, genreLabelOf } from '../../utils/resultFilters'

export default function WorkspaceFilters({
  items, categoryItems = items, filters, onChange, filtersActive, onClearAll, defaultSortLabel, children,
}) {
  const groups = useMemo(() => genreFacetGroups(items), [items])

  return (
    <div className="workspace-filters space-y-1 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <FilterInput
          label={KEYWORD_LABEL}
          value={filters.nameFilter}
          onChange={(event) => onChange({ nameFilter: event.target.value })}
          filter="keyword"
          heading={null}
          className="flex-[1_1_14rem]"
        />
        <WifiPowerRow
          className="workspace-equipment flex-[1_1_18rem] min-w-0"
          wifiValue={filters.wifi}
          onWifiChange={(wifi) => onChange({ wifi })}
          powerValue={filters.power}
          onPowerChange={(power) => onChange({ power })}
          wheelchairValue={filters.wheelchair}
          onWheelchairChange={(wheelchair) => onChange({ wheelchair })}
          wikiValue={filters.wiki}
          onWikiChange={(wiki) => onChange({ wiki })}
        />
      </div>
      <div className="workspace-facets relative grid grid-cols-2 gap-2">
        <CategorySelect
          items={categoryItems}
          value={filters.catFilter}
          onChange={(catFilter) => onChange({ catFilter })}
          className="min-w-0"
          heading={null}
        />
        <FacetSelect
          className="min-w-0"
          groups={groups}
          label="ジャンル"
          icon="🏷️"
          labelInButton
          labelOf={genreLabelOf}
          multiple
          showEmpty
          value={filters.genres ?? ''}
          onChange={(genres) => onChange({ genres: genres || null, cuisine: '' })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="並び順"
          value={filters.sortDir}
          onChange={(event) => onChange({ sortDir: event.target.value })}
          className="flex-1 min-w-0"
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
            className="shrink-0 min-h-[44px] px-2 text-xs text-slate-600 bg-[#fffdf7] border border-slate-200 rounded-lg hover:bg-slate-100 focus-visible:outline-primary-500"
          >
            条件をリセット
          </button>
        )}
      </div>
      {children}
    </div>
  )
}
