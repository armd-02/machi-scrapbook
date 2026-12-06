/**
 * 自治体の代表点（中心）を取得して public/data/municipalities.json に
 * center フィールドとして組み込む。
 *
 * 用途: 自治体検索時の距離計算（並び順・カードの距離表示）の中心。
 * 自治体の bbox は山間部まで含む行政境界のため、その単純な中心は
 * 市街地から大きく外れることがある（例: 南アルプス市では夜叉神峠付近の
 * 山中になる）。OSM の place ノード（自治体の代表点。境界リレーションの
 * label ロールと一致することが多い）を中心として使うことで、
 * 市街地に近い実用的な中心が得られる。
 *
 * 実行方法（リポジトリのルートから・Node 18 以上を想定）:
 *   node scripts/fetch-municipality-centers.mjs
 *
 * 仕様:
 * - 取得先: アプリ既定のエンドポイント（src/config.js の custom = armd-01、
 *   日本国内抽出）。bbox フィルタなしのタグ検索で全域を一括取得する
 *   （fetch-stations.mjs のタイル分割は bbox 指定クエリ向けの対策で、
 *   タグのみのクエリでは不要。実測で取得できることを確認済み）。
 * - 取得対象:
 *   - place=city / town / village の名前付きノード（市区町村用）
 *   - place=suburb の名前付きノード（政令市の行政区用）
 * - 対応付け: ノードの name が自治体名と一致し、かつその自治体の bbox 内に
 *   あるものを候補とする。候補がちょうど1件のときだけ採用する。
 *   完全一致で決まらない場合は、末尾の 市/町/村/区 を除いた名前でも照合する
 *   （例: place ノード側が「倶知安」等、接尾辞なしで登録されている場合）。
 * - 採用した代表点は center: { lat, lon }（小数5桁）として各自治体に追加する。
 *   取得できなかった自治体には center を付けない（利用側は bbox 中心に
 *   フォールバックする）。
 * - 既存の center は上書きする（再実行で最新化できる）。
 * - place ノードで決まらなかった自治体は、その境界リレーション（データ内の
 *   osmId）の label / admin_centre メンバーノードで補う。place タグ自体が
 *   無いノード（例: 倶知安町）や、表記ゆれで名前が一致しないノード
 *   （例: 関ケ原町→関ヶ原町、檮原町→梼原町）はこの方法でないと取れない。
 */

import { readFile, writeFile } from 'node:fs/promises'

const OVERPASS_URL = 'https://armd-01.sakura.ne.jp/api/interpreter'
const DATA_PATH = new URL('../public/data/municipalities.json', import.meta.url)

async function overpass(query) {
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(query)
  })
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`)
  const json = await res.json()
  return json.elements || []
}

async function fetchPlaceNodes(placeValues) {
  return overpass(`[out:json][timeout:180];node["place"~"^(${placeValues})$"]["name"];out body;`)
}

// 境界リレーションの label / admin_centre メンバーノードの座標を返す。
// 戻り値は Map<relationId, { lat, lon }>。label を優先し、無ければ admin_centre。
async function fetchRelationLabelPoints(relationIds) {
  const points = new Map()
  if (relationIds.length === 0) return points
  const rels = await overpass(`[out:json][timeout:180];rel(id:${relationIds.join(',')});out body;`)
  const wanted = new Map() // nodeId -> [relationId, ...]
  for (const rel of rels) {
    const members = (rel.members || []).filter((mem) => mem.type === 'node')
    const chosen = members.find((mem) => mem.role === 'label') ||
      members.find((mem) => mem.role === 'admin_centre')
    if (chosen) {
      if (!wanted.has(chosen.ref)) wanted.set(chosen.ref, [])
      wanted.get(chosen.ref).push(rel.id)
    }
  }
  const nodeIds = [...wanted.keys()]
  for (let i = 0; i < nodeIds.length; i += 500) {
    const chunk = nodeIds.slice(i, i + 500)
    const nodes = await overpass(`[out:json][timeout:180];node(id:${chunk.join(',')});out body;`)
    for (const node of nodes) {
      for (const relId of wanted.get(node.id) || []) {
        points.set(relId, { lat: node.lat, lon: node.lon })
      }
    }
  }
  return points
}

const round5 = (n) => Math.round(n * 1e5) / 1e5
const stripSuffix = (name) => name.replace(/(市|町|村|区)$/, '')

function main() {
  return (async () => {
    const raw = await readFile(DATA_PATH, 'utf8')
    const data = JSON.parse(raw)
    const municipalities = data.municipalities
    if (!Array.isArray(municipalities)) throw new Error('municipalities 配列がありません')

    const nodes = [
      ...(await fetchPlaceNodes('city|town|village')),
      ...(await fetchPlaceNodes('suburb'))
    ]
    console.log(`place ノード取得: ${nodes.length} 件`)

    const inside = (node, bbox) =>
      bbox && node.lat >= bbox.south && node.lat <= bbox.north &&
      node.lon >= bbox.west && node.lon <= bbox.east

    let matched = 0
    const pending = []
    for (const m of municipalities) {
      delete m.center
      let cands = nodes.filter((e) => e.tags && e.tags.name === m.name && inside(e, m.bbox))
      if (cands.length !== 1) {
        const base = stripSuffix(m.name)
        cands = nodes.filter((e) => e.tags && inside(e, m.bbox) &&
          (stripSuffix(e.tags.name) === base))
      }
      if (cands.length === 1) {
        m.center = { lat: round5(cands[0].lat), lon: round5(cands[0].lon) }
        matched += 1
      } else {
        pending.push(m)
      }
    }

    // place ノードで決まらなかった自治体は、境界リレーションの label で補う
    const labelPoints = await fetchRelationLabelPoints(
      pending.map((m) => m.osmId).filter((id) => Number.isInteger(id))
    )
    const unmatched = []
    for (const m of pending) {
      const p = labelPoints.get(m.osmId)
      if (p) {
        m.center = { lat: round5(p.lat), lon: round5(p.lon) }
        matched += 1
      } else {
        unmatched.push(`${m.prefecture} ${m.name}（候補なし）`)
      }
    }

    await writeFile(DATA_PATH, JSON.stringify(data))
    console.log(`center 付与: ${matched} / ${municipalities.length} 件`)
    console.log(`未取得 ${unmatched.length} 件:`)
    for (const u of unmatched) console.log('  - ' + u)
  })()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
