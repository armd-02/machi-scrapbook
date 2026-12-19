/**
 * 施設アイコン画像（public/icons/*.png）のアセット検証。
 *
 * (icon-whitespace-2) ユーザー指摘「アイコン画像の余白が残っている」への対応で、
 * 全アイコンを「透明余白を切り取り → 本文を60×60に収めて中央配置 →
 * 64×64 の透明キャンバスにペースト（上下左右均一2px余白）」に正規化した。
 * 本テストはその不変条件をリグレッションとして固定する:
 *
 * - 全ファイルが 64×64・8bit・カラータイプ6（RGBA）・非インターレース
 *   （表示側が h-6 w-6 の正方形 img で使うため正方形が必須。
 *    非正方形ファイルは表示時に引き伸ばされ歪む）
 * - 不透明コンテンツ（alpha > 0）の最小余白が 2px 以上
 *   （余白が再び広がってアイコンが小さく見える退行を検出する）
 *
 * 画像デコードは依存パッケージなしで実装する（PNG の IHDR/IDAT パース＋
 * zlib 展開＋スキャンラインのアンフィルタ。対象はすべて 8bit RGBA
 * 非インターlace の単純なPNGのため最小構成で足りる）。
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const ICONS_DIR = join(process.cwd(), 'public', 'icons')

const CANVAS = 64
const MIN_MARGIN = 2

/** PNG バッファから { width, height, bitDepth, colorType, interlace, alpha } を取り出す。 */
function decodePng(buf) {
  const sig = buf.subarray(0, 8)
  expect([...sig]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  let pos = 8
  let ihdr = null
  const idatParts = []
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12]
      }
    } else if (type === 'IDAT') {
      idatParts.push(data)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + length
  }
  expect(ihdr, 'IHDR chunk missing').toBeTruthy()

  const { width, height, bitDepth, colorType, interlace } = ihdr
  const raw = inflateSync(Buffer.concat(idatParts))
  const channels = 4 // colorType 6 = RGBA（テスト側の前提を検査で担保する）
  const bpp = (channels * bitDepth) / 8
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)

  // スキャンラインのアンフィルタ（PNG仕様: filter 0〜4）
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    const cur = out.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = line[x]
      switch (filter) {
        case 0: break
        case 1: v = (v + a) & 0xff; break
        case 2: v = (v + b) & 0xff; break
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
          break
        }
        default: throw new Error(`unknown PNG filter ${filter}`)
      }
      cur[x] = v
    }
    prev = cur
  }

  // アルファチャンネル（4ch目）を収集
  const alpha = Buffer.alloc(width * height)
  for (let i = 0; i < width * height; i++) {
    alpha[i] = out[i * channels + 3]
  }
  return { ...ihdr, alpha }
}

/** alpha > 0 のバウンディングボックス { left, top, right, bottom }（right/bottom は排他）。 */
function alphaBBox({ width, height, alpha }) {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha[y * width + x] > 0) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0) return null // 完全透明
  return { left, top, right: right + 1, bottom: bottom + 1 }
}

const iconFiles = readdirSync(ICONS_DIR).filter((f) => f.endsWith('.png')).sort()

describe('施設アイコン画像アセット（public/icons）', () => {
  it('PNGファイルが存在する（400件規模のアセット一式）', () => {
    expect(iconFiles.length).toBeGreaterThan(400)
  })

  it.each(iconFiles)('%s は 64×64・8bit RGBA・非インターlace のPNG', (file) => {
    const img = decodePng(readFileSync(join(ICONS_DIR, file)))
    expect(img.width).toBe(CANVAS)
    expect(img.height).toBe(CANVAS)
    expect(img.bitDepth).toBe(8)
    expect(img.colorType).toBe(6) // RGBA
    expect(img.interlace).toBe(0)
  })

  it.each(iconFiles)('%s の透明余白は最小2px以上（コンテンツが全面に広がっている）', (file) => {
    const img = decodePng(readFileSync(join(ICONS_DIR, file)))
    const bbox = alphaBBox(img)
    expect(bbox, 'コンテンツが全くない（完全透明）ファイルは想定外').toBeTruthy()
    const margins = [
      bbox.left,
      bbox.top,
      CANVAS - bbox.right,
      CANVAS - bbox.bottom
    ]
    expect(Math.min(...margins)).toBeGreaterThanOrEqual(MIN_MARGIN)
  })
})