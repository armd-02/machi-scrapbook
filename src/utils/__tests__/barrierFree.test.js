import { describe, it, expect } from 'vitest'
import { buildBarrierFreeQuery, parseBarrierFreeElements, barrierFreeLabel } from '../barrierFree'

const testBbox = { south: 34.700000, west: 135.480000, north: 34.710000, east: 135.490000 }

// ===== buildBarrierFreeQuery =====

describe('buildBarrierFreeQuery (#62)', () => {
  it('bbox 値が6桁小数でエンコードされる', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('34.700000,135.480000,34.710000,135.490000')
  })

  it('タイムアウトが60秒で設定される（#63: クライアント側60秒打ち切り・全体150秒予算に対応）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('[out:json][timeout:60]')
    expect(query).not.toContain('[timeout:25]')
  })

  it('歩道ウェイ（footway・path）が out geom で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[highway=footway]')
    expect(query).toContain('way[highway=path]')
    expect(query).toContain('out geom')
  })

  it('歩行者専用道路（highway=pedestrian）が way として out geom で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[highway=pedestrian]')
    expect(query).not.toContain('node[highway=pedestrian]')
  })

  it('縁石ノード（barrier=kerb / kerb）が out body で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('node[barrier=kerb]')
    expect(query).toContain('node[kerb]')
    expect(query).toContain('out body')
  })

  it('音声案内ノード（sound / vibration）が out body で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('node["traffic_signals:sound"]')
    expect(query).toContain('node["traffic_signals:vibration"]')
  })

  // --- (#70) 追加対象のセレクタ ---

  it('エレベーター（highway=elevator）は way と node の両方で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[highway=elevator]')
    expect(query).toContain('node[highway=elevator]')
  })

  it('トイレ（amenity=toilets）は way と node の両方で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[amenity=toilets]')
    expect(query).toContain('node[amenity=toilets]')
  })

  it('車椅子用駐車スペース（parking_space=disabled）は way と node の両方で取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[parking_space=disabled]')
    expect(query).toContain('node[parking_space=disabled]')
  })

  it('階段（highway=steps）は way のみで取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way[highway=steps]')
    expect(query).not.toContain('node[highway=steps]')
  })

  it('スロープ（ramp:wheelchair）は way と node の両方で取得される（コロン付きキーはダブルクォート）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('way["ramp:wheelchair"]')
    expect(query).toContain('node["ramp:wheelchair"]')
    // コロン付きキーはダブルクォートで囲まれている（引用符なしの形式は出現しない）
    expect(query).not.toContain('way[ramp:wheelchair]')
    expect(query).not.toContain('node[ramp:wheelchair]')
  })

  // --- (#70) 対応施設（車いす属性のある店舗・施設）のセレクタ ---

  it('wheelchair タグ（yes/limited/no/designated）は node / way / relation のすべてで取得される', () => {
    const query = buildBarrierFreeQuery(testBbox)
    for (const v of ['yes', 'limited', 'no', 'designated']) {
      expect(query).toContain(`node[wheelchair=${v}]`)
      expect(query).toContain(`way[wheelchair=${v}]`)
      expect(query).toContain(`relation[wheelchair=${v}]`)
    }
  })

  it('toilets:wheelchair タグは node / way / relation のすべてで取得される（コロン付きキーはダブルクォート）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('node["toilets:wheelchair"]')
    expect(query).toContain('way["toilets:wheelchair"]')
    expect(query).toContain('relation["toilets:wheelchair"]')
    // コロン付きキーはダブルクォートで囲まれている（引用符なしの形式は出現しない）
    expect(query).not.toContain('node[toilets:wheelchair]')
    expect(query).not.toContain('way[toilets:wheelchair]')
    expect(query).not.toContain('relation[toilets:wheelchair]')
  })

  it('車いす属性の無い店舗・施設は取得されない（wheelchair 以外の POI セレクタなし）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).not.toContain('node[amenity=cafe]')
    expect(query).not.toContain('node[amenity=restaurant]')
    expect(query).not.toContain('node[shop]')
    expect(query).not.toContain('relation[amenity=cafe]')
  })

  it('relation の取得は out center で行う（way は out geom / node は out body を維持）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    expect(query).toContain('out geom;')
    expect(query).toContain('out body;')
    expect(query).toContain('out center;')
    // relation だけ中心点が必要なため、別ブロック + out center
    expect(query).toContain('relation[wheelchair=yes]')
    expect(query).toContain(');\nout center;')
  })

  it('生成クエリが正しい Overpass QL 文法構造である（全体構造の完全一致）', () => {
    const query = buildBarrierFreeQuery(testBbox)
    // クエリ全体を完全一致で固定:
    // - union（forブロック）は `);` で閉じ、`out geom;` / `out body;` / `out center;` は独立した文
    // - コロンを含むタグキーはダブルクォートで囲む
    expect(query).toBe(`[out:json][timeout:60];
(
  way[highway=footway](34.700000,135.480000,34.710000,135.490000);
  way[highway=path](34.700000,135.480000,34.710000,135.490000);
  way[highway=pedestrian](34.700000,135.480000,34.710000,135.490000);
  way[highway=elevator](34.700000,135.480000,34.710000,135.490000);
  way[highway=steps](34.700000,135.480000,34.710000,135.490000);
  way[amenity=toilets](34.700000,135.480000,34.710000,135.490000);
  way[parking_space=disabled](34.700000,135.480000,34.710000,135.490000);
  way["ramp:wheelchair"](34.700000,135.480000,34.710000,135.490000);
  way[wheelchair=yes](34.700000,135.480000,34.710000,135.490000);
  way[wheelchair=limited](34.700000,135.480000,34.710000,135.490000);
  way[wheelchair=no](34.700000,135.480000,34.710000,135.490000);
  way[wheelchair=designated](34.700000,135.480000,34.710000,135.490000);
  way["toilets:wheelchair"](34.700000,135.480000,34.710000,135.490000);
);
out geom;
(
  node[highway=crossing](34.700000,135.480000,34.710000,135.490000);
  node[barrier=kerb](34.700000,135.480000,34.710000,135.490000);
  node[kerb](34.700000,135.480000,34.710000,135.490000);
  node["traffic_signals:sound"](34.700000,135.480000,34.710000,135.490000);
  node["traffic_signals:vibration"](34.700000,135.480000,34.710000,135.490000);
  node[highway=elevator](34.700000,135.480000,34.710000,135.490000);
  node[amenity=toilets](34.700000,135.480000,34.710000,135.490000);
  node[parking_space=disabled](34.700000,135.480000,34.710000,135.490000);
  node["ramp:wheelchair"](34.700000,135.480000,34.710000,135.490000);
  node[wheelchair=yes](34.700000,135.480000,34.710000,135.490000);
  node[wheelchair=limited](34.700000,135.480000,34.710000,135.490000);
  node[wheelchair=no](34.700000,135.480000,34.710000,135.490000);
  node[wheelchair=designated](34.700000,135.480000,34.710000,135.490000);
  node["toilets:wheelchair"](34.700000,135.480000,34.710000,135.490000);
);
out body;
(
  relation[wheelchair=yes](34.700000,135.480000,34.710000,135.490000);
  relation[wheelchair=limited](34.700000,135.480000,34.710000,135.490000);
  relation[wheelchair=no](34.700000,135.480000,34.710000,135.490000);
  relation[wheelchair=designated](34.700000,135.480000,34.710000,135.490000);
  relation["toilets:wheelchair"](34.700000,135.480000,34.710000,135.490000);
);
out center;
`)
    // 不正な並び `) out`（閉じ括弧の直後に out）が存在しない
    expect(query).not.toContain(') out')
    // out 文は `);` の直後に来る
    expect(query).toContain(');\nout geom;')
    expect(query).toContain(');\nout body;')
    // コロン付きキーがダブルクォートで囲まれている
    expect(query).toContain('node["traffic_signals:sound"]')
    expect(query).toContain('node["traffic_signals:vibration"]')
  })
})

// ===== parseBarrierFreeElements =====

describe('parseBarrierFreeElements (#62)', () => {
  // --- ウェイ ---

  it('ウェイを整形する: kind, osmId, geometry, tags, tactile, lengthM', () => {
    const elements = [{
      type: 'way',
      id: 123456,
      tags: { highway: 'footway', tactile_paving: 'yes' },
      geometry: [
        { lat: 34.700, lon: 135.480 },
        { lat: 34.701, lon: 135.481 },
        { lat: 34.702, lon: 135.482 },
      ],
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    const w = result[0]
    expect(w.kind).toBe('way')
    expect(w.osmId).toBe('way/123456')
    expect(w.geometry).toEqual([
      [135.480, 34.700],
      [135.481, 34.701],
      [135.482, 34.702],
    ])
    expect(w.tags).toEqual({ highway: 'footway', tactile_paving: 'yes' })
    expect(w.tactile).toBe('yes')
    expect(w.lengthM).toBeGreaterThan(0)
  })

  it('tactile_paving が未設定の場合は null', () => {
    const elements = [{
      type: 'way',
      id: 1,
      tags: { highway: 'footway' },
      geometry: [
        { lat: 34.7, lon: 135.48 },
        { lat: 34.71, lon: 135.49 },
      ],
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result[0].tactile).toBeNull()
  })

  it('tactile_paving が yes/no 以外の値の場合は null', () => {
    const elements = [{
      type: 'way',
      id: 1,
      tags: { highway: 'footway', tactile_paving: 'designated' },
      geometry: [
        { lat: 34.7, lon: 135.48 },
        { lat: 34.71, lon: 135.49 },
      ],
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result[0].tactile).toBeNull()
  })

  it('geometry の無いウェイは除外される', () => {
    const elements = [
      { type: 'way', id: 1, tags: { highway: 'footway' }, geometry: [] },
      { type: 'way', id: 2, tags: { highway: 'path' }, geometry: [
        { lat: 34.7, lon: 135.48 },
        { lat: 34.71, lon: 135.49 },
      ]},
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('way/2')
  })

  it('lengthM が概算で計算される（正の値）', () => {
    // 約 100m 程度の短いウェイ
    const elements = [{
      type: 'way',
      id: 1,
      tags: { highway: 'footway' },
      geometry: [
        { lat: 34.7000, lon: 135.4800 },
        { lat: 34.7009, lon: 135.4800 }, // 約100m北
      ],
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result[0].lengthM).toBeGreaterThan(90)
    expect(result[0].lengthM).toBeLessThan(110)
  })

  // --- ノード ---

  it('ノードを整形する: kind, osmId, geometry, tags, kerb, hasSound, hasVibration, tactile', () => {
    const elements = [{
      type: 'node',
      id: 789,
      lat: 34.705,
      lon: 135.485,
      tags: { barrier: 'kerb', kerb: 'lifted', 'traffic_signals:sound': 'yes' },
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    const n = result[0]
    expect(n.kind).toBe('node')
    expect(n.osmId).toBe('node/789')
    expect(n.geometry).toEqual([135.485, 34.705])
    expect(n.kerb).toBe('lifted')
    expect(n.hasSound).toBe(true)
    expect(n.hasVibration).toBe(false)
    expect(n.tactile).toBeNull()
  })

  it('#70: traffic_signals:sound / vibration は値が yes のときだけ true（no は false）', () => {
    const elements = [{
      type: 'node',
      id: 123,
      lat: 34.705,
      lon: 135.485,
      tags: { 'traffic_signals:sound': 'no', 'traffic_signals:vibration': 'no' },
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].hasSound).toBe(false)
    expect(result[0].hasVibration).toBe(false)
  })

  it('#70: traffic_signals:sound / vibration の未知の値も false になる', () => {
    const elements = [{
      type: 'node',
      id: 124,
      lat: 34.705,
      lon: 135.485,
      tags: { 'traffic_signals:sound': 'maybe', 'traffic_signals:vibration': 'unknown' },
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].hasSound).toBe(false)
    expect(result[0].hasVibration).toBe(false)
  })

  it('barrier=kerb のみで kerb タグがない場合: kerb は null', () => {
    const elements = [{
      type: 'node',
      id: 1,
      lat: 34.7,
      lon: 135.48,
      tags: { barrier: 'kerb' },
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result[0].kerb).toBeNull()
  })

  it('lat/lon の無いノードは除外される', () => {
    const elements = [
      { type: 'node', id: 1, tags: { barrier: 'kerb' } }, // lat/lon なし
      { type: 'node', id: 2, lat: 34.7, lon: 135.48, tags: { kerb: 'low' } },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('node/2')
  })

  // --- 重複排除 ---

  it('同一ノードが複数条件に該当しても1件にまとまる', () => {
    // 同じノードが barrier=kerb と traffic_signals:sound の両方から取得された場合
    const elements = [
      {
        type: 'node', id: 42, lat: 34.7, lon: 135.48,
        tags: { barrier: 'kerb', kerb: 'lowered', 'traffic_signals:sound': 'yes' },
      },
      {
        // 同一ノードの重複（Overpassが複数セレクタで返すケース）
        type: 'node', id: 42, lat: 34.7, lon: 135.48,
        tags: { barrier: 'kerb', kerb: 'lowered', 'traffic_signals:sound': 'yes' },
      },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('node/42')
    expect(result[0].kerb).toBe('lowered')
    expect(result[0].hasSound).toBe(true)
    expect(result[0].hasVibration).toBe(false)
  })

  it('異なるノードはそれぞれ独立した項目になる', () => {
    const elements = [
      { type: 'node', id: 1, lat: 34.7, lon: 135.48, tags: { barrier: 'kerb' } },
      { type: 'node', id: 2, lat: 34.71, lon: 135.49, tags: { 'traffic_signals:vibration': 'yes' } },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(2)
    expect(result[0].osmId).toBe('node/1')
    expect(result[1].osmId).toBe('node/2')
  })

  // --- (#70) レレーション（対応施設） ---

  it('レレーションを整形する: kind, osmId, geometry (center), tags, tactile', () => {
    const elements = [{
      type: 'relation',
      id: 98765,
      center: { lat: 34.705, lon: 135.485 },
      tags: { name: '駅前ビル', wheelchair: 'yes' },
    }]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    const r = result[0]
    expect(r.kind).toBe('relation')
    expect(r.osmId).toBe('relation/98765')
    expect(r.geometry).toEqual([135.485, 34.705])
    expect(r.tags).toEqual({ name: '駅前ビル', wheelchair: 'yes' })
    expect(r.tactile).toBeNull()
    expect(r.kerb).toBeNull()
    expect(r.hasSound).toBe(false)
    expect(r.hasVibration).toBe(false)
  })

  it('center の無いレレーションは除外される', () => {
    const elements = [
      { type: 'relation', id: 1, tags: { wheelchair: 'yes' } }, // center なし
      { type: 'relation', id: 2, center: { lat: 34.7, lon: 135.48 }, tags: { wheelchair: 'no' } },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('relation/2')
  })

  it('同一レレーションが複数条件に該当しても1件にまとまる', () => {
    // 同じレレーションが wheelchair=yes と toilets:wheelchair の両方から取得された場合
    const elements = [
      {
        type: 'relation', id: 42, center: { lat: 34.7, lon: 135.48 },
        tags: { name: 'ビル', wheelchair: 'yes', 'toilets:wheelchair': 'yes' },
      },
      {
        // 同一レレーションの重複（Overpassが複数セレクタで返すケース）
        type: 'relation', id: 42, center: { lat: 34.7, lon: 135.48 },
        tags: { name: 'ビル', wheelchair: 'yes', 'toilets:wheelchair': 'yes' },
      },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('relation/42')
    expect(result[0].geometry).toEqual([135.48, 34.7])
  })

  it('既存対象（トイレ）と車いす属性が重なっても type+id で1件に統合される', () => {
    // 同一ノードが amenity=toilets と wheelchair=yes の両方から取得された場合
    const elements = [
      {
        type: 'node', id: 42, lat: 34.7, lon: 135.48,
        tags: { amenity: 'toilets', wheelchair: 'yes', 'toilets:wheelchair': 'yes' },
      },
      {
        // 同一ノードの重複（Overpassが複数セレクタで返すケース）
        type: 'node', id: 42, lat: 34.7, lon: 135.48,
        tags: { amenity: 'toilets', wheelchair: 'yes', 'toilets:wheelchair': 'yes' },
      },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].osmId).toBe('node/42')
  })

  // --- 混合 ---

  it('ウェイとノードが混在する配列も正しく処理される', () => {
    const elements = [
      {
        type: 'way', id: 100, tags: { highway: 'footway' },
        geometry: [{ lat: 34.7, lon: 135.48 }, { lat: 34.71, lon: 135.49 }],
      },
      {
        type: 'node', id: 200, lat: 34.7, lon: 135.48, tags: { barrier: 'kerb' },
      },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(2)
    expect(result[0].kind).toBe('way')
    expect(result[1].kind).toBe('node')
  })

  // --- エッジケース ---

  it('空配列を渡すと空配列を返す', () => {
    expect(parseBarrierFreeElements([])).toEqual([])
  })

  it('null/undefined を渡すと空配列を返す', () => {
    expect(parseBarrierFreeElements(null)).toEqual([])
    expect(parseBarrierFreeElements(undefined)).toEqual([])
  })

  it('tags が未定義の要素も処理できる', () => {
    const elements = [
      { type: 'node', id: 1, lat: 34.7, lon: 135.48 },
    ]
    const result = parseBarrierFreeElements(elements)
    expect(result).toHaveLength(1)
    expect(result[0].tags).toEqual({})
    expect(result[0].kerb).toBeNull()
    expect(result[0].hasSound).toBe(false)
    expect(result[0].hasVibration).toBe(false)
  })
})

// ===== barrierFreeLabel (#62 仕様4) =====

/** 整形済みウェイ要素（parseBarrierFreeElements の出力形状）を生成 */
function wayEl(tags, opts = {}) {
  const t = tags.tactile_paving
  return {
    kind: 'way',
    osmId: 'way/1',
    geometry: [[135.0, 34.0], [135.01, 34.0]],
    tags,
    tactile: t === 'yes' || t === 'no' ? t : null,
    lengthM: 100,
    ...opts
  }
}

/** 整形済みノード要素（parseBarrierFreeElements の出力形状）を生成 */
function nodeEl(tags) {
  const t = tags.tactile_paving
  return {
    kind: 'node',
    osmId: 'node/1',
    geometry: [135.0, 34.0],
    tags,
    kerb: tags.kerb ?? null,
    hasSound: 'traffic_signals:sound' in tags,
    hasVibration: 'traffic_signals:vibration' in tags,
    tactile: t === 'yes' || t === 'no' ? t : null
  }
}

/** 標準結果形状（bf フィールド付き）に変換（barrierFreeLabel が両形状を受け取ることを確認） */
function standardResult(el) {
  return {
    type: el.kind,
    id: 1,
    tags: el.tags,
    lat: 34.0,
    lon: 135.0,
    name: el.tags.name || null,
    osmId: el.osmId,
    bf: {
      kind: el.kind,
      tactile: el.tactile ?? null,
      lengthM: el.lengthM ?? null,
      kerb: el.kerb ?? null,
      hasSound: !!el.hasSound,
      hasVibration: !!el.hasVibration,
      geometry: el.geometry
    }
  }
}

describe('barrierFreeLabel (#62 仕様4)', () => {
  // --- (#70) 追加対象: ウェイ ---

  it('highway=elevator → エレベーター', () => {
    expect(barrierFreeLabel(wayEl({ highway: 'elevator' }))).toBe('エレベーター')
  })

  it('highway=steps → 階段', () => {
    expect(barrierFreeLabel(wayEl({ highway: 'steps' }))).toBe('階段')
  })

  it('amenity=toilets → トイレ', () => {
    expect(barrierFreeLabel(wayEl({ amenity: 'toilets' }))).toBe('トイレ')
  })

  it('parking_space=disabled → 車椅子用駐車場', () => {
    expect(barrierFreeLabel(wayEl({ parking_space: 'disabled' }))).toBe('車椅子用駐車場')
  })

  it('ramp:wheelchair が付いたウェイ → スロープ', () => {
    expect(barrierFreeLabel(wayEl({ 'ramp:wheelchair': 'yes' }))).toBe('スロープ')
  })

  it('highway=pedestrian → 歩行者専用道路（点字ブロックの状態付き）', () => {
    expect(barrierFreeLabel(wayEl({ highway: 'pedestrian' }))).toBe('歩行者専用道路（点字ブロック未記録）')
    expect(barrierFreeLabel(wayEl({ highway: 'pedestrian', tactile_paving: 'yes' }))).toBe('歩行者専用道路（点字ブロックあり）')
    expect(barrierFreeLabel(wayEl({ highway: 'pedestrian', tactile_paving: 'no' }))).toBe('歩行者専用道路（点字ブロックなし）')
  })

  it('highway=footway / path のベース名は従来どおり（pedestrian の変更で影響しない）', () => {
    expect(barrierFreeLabel(wayEl({ highway: 'footway' }))).toBe('歩道（点字ブロック未記録）')
    expect(barrierFreeLabel(wayEl({ highway: 'path' }))).toBe('歩行者用通路（点字ブロック未記録）')
  })

  it('highway=elevator でも tactile_paving があると優先されない（エレベーター）', () => {
    expect(barrierFreeLabel(wayEl({ highway: 'elevator', tactile_paving: 'yes' }))).toBe('エレベーター')
  })

  // --- node: 縁石（kerb 値） ---

  it('縁石の表示名は登録された高さを lowered より優先する', () => {
    expect(barrierFreeLabel(nodeEl({ kerb: 'lowered', 'kerb:height': '0' }))).toBe('縁石（0 cm）')
    expect(barrierFreeLabel(nodeEl({ kerb: 'lowered', 'kerb:height': '不明' }))).toBe('縁石 低め（3 cm以下）')
  })

  // --- node: 音声/振動案内信号 ---

  it('案内信号が優先される（kerb と sound が両方ある場合）', () => {
    expect(barrierFreeLabel(nodeEl({ barrier: 'kerb', kerb: 'low', 'traffic_signals:sound': 'yes' }))).toBe('音声案内信号')
  })

  // --- (#70) 追加対象: ノード ---

  it('highway=elevator のノード → エレベーター', () => {
    expect(barrierFreeLabel(nodeEl({ highway: 'elevator' }))).toBe('エレベーター')
  })

  it('amenity=toilets のノード → トイレ', () => {
    expect(barrierFreeLabel(nodeEl({ amenity: 'toilets' }))).toBe('トイレ')
  })

  it('parking_space=disabled のノード → 車椅子用駐車場', () => {
    expect(barrierFreeLabel(nodeEl({ parking_space: 'disabled' }))).toBe('車椅子用駐車場')
  })

  it('ramp:wheelchair=yes のノード → スロープ', () => {
    expect(barrierFreeLabel(nodeEl({ 'ramp:wheelchair': 'yes' }))).toBe('スロープ')
  })

  it('#70: ramp:wheelchair=no のノードはスロープと表示されない', () => {
    expect(barrierFreeLabel(nodeEl({ 'ramp:wheelchair': 'no' }))).toBe('バリアフリー要素')
  })

  it('#70: ramp:wheelchair の未知の値（left 等）はスロープと表示されない', () => {
    expect(barrierFreeLabel(nodeEl({ 'ramp:wheelchair': 'left' }))).toBe('バリアフリー要素')
  })

  it('エレベーターノードは案内信号より優先されない（タグが両方ある場合）', () => {
    // 案内信号のタグが同時に付いている場合は案内信号を優先（既存の優先順位を維持）
    expect(barrierFreeLabel(nodeEl({ highway: 'elevator', 'traffic_signals:sound': 'yes' }))).toBe('音声案内信号')
  })

  it('トイレノードが car の wheelchair タグを持ってもトイレットとして表示', () => {
    expect(barrierFreeLabel(nodeEl({ amenity: 'toilets', wheelchair: 'yes' }))).toBe('トイレ')
  })

})
