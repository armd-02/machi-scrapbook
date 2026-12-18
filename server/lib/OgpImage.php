<?php
/**
 * (#82) 公開マップ OGP 画像（1200x630）の合成（ピース1/2: サーバー側）。
 *
 * - 施設写真がある場合は写真を全面に切り出して使う（coverResize）。
 * - 写真がない場合は OSM ラスタタイル（tile.openstreetmap.jp）を合成した
 *   地図＋施設位置の丸ピン＋© OpenStreetMap 帰属表示にフォールバックする。
 * - タイトル・作者名は日本語 TTF フォントが見つかった場合のみ描画する
 *   （フォントがなければ文字なしでよい、という仕様）。
 *
 * GD 拡張が必要（extension_loaded('gd')）。呼出側は available() で判定する。
 * タイル取得は呼出側から注入した $tileFetcher（fn(string $url): ?string）に
 * 委譲するため、テストでは HTTP なしで検証できる。
 */

class OgpImage
{
    public const WIDTH = 1200;
    public const HEIGHT = 630;
    /** OSM ラスタタイルのサイズ（zoom ごとのピクセルは 256x256） */
    private const TILE = 256;
    /** 地図に描くときの余白（px） */
    private const MARGIN = 60;

    /** GD が使えるか */
    public static function available(): bool
    {
        return extension_loaded('gd') && function_exists('imagecreatetruecolor');
    }

    /**
     * 画像バイト列を中央クロップ（center crop）して 1200x630 に収める。
     * デコードに失敗したら null。
     */
    public static function coverResize(?string $bytes)
    {
        if (!is_string($bytes) || $bytes === '') {
            return null;
        }
        $src = @imagecreatefromstring($bytes);
        if ($src === false) {
            return null;
        }
        $sw = imagesx($src);
        $sh = imagesy($src);
        $dst = imagecreatetruecolor(self::WIDTH, self::HEIGHT);
        $scale = max(self::WIDTH / $sw, self::HEIGHT / $sh);
        $cw = (int) round(self::WIDTH / $scale);
        $ch = (int) round(self::HEIGHT / $scale);
        $sx = (int) round(($sw - $cw) / 2);
        $sy = (int) round(($sh - $ch) / 2);
        imagecopyresampled($dst, $src, 0, 0, $sx, $sy, self::WIDTH, self::HEIGHT, $cw, $ch);
        imagedestroy($src);
        return $dst;
    }

    /**
     * 施設座標の範囲に収まるズームで OSM ラスタタイルを合成した地図キャンバスを作る。
     *
     * @param array $points 施設座標の配列 [[lat, lon], ...]（空配列可）
     * @param callable $tileFetcher fn(string $tileUrl): ?string（PNG バイト列）
     * @param array $options 'defaultBounds' => [[south, west], [north, east]]
     *        （$points が空きのとき使う既定範囲。未指定なら日本全体）
     * @return resource GdImage。タイルが1枚も取れなくても帰属表示入りの空地図を返す
     */
    public static function fromMap(array $points, callable $tileFetcher, array $options = [])
    {
        $canvas = self::blank();
        $bounds = self::boundsOfPoints($points);
        if ($bounds === null && isset($options['defaultBounds'])) {
            $bounds = $options['defaultBounds'];
        }
        if ($bounds === null) {
            // 既定: 日本全体（北海道南〜九州北の概ねの範囲）
            $bounds = [[31.0, 128.0], [45.5, 146.0]];
        }

        $zoom = 1;
        for ($z = 17; $z >= 1; $z--) {
            $px = self::pixelBounds($bounds, $z);
            if (($px[2] - $px[0]) <= self::WIDTH - self::MARGIN * 2
                && ($px[3] - $px[1]) <= self::HEIGHT - self::MARGIN * 2) {
                $zoom = $z;
                break;
            }
        }
        $px = self::pixelBounds($bounds, $zoom);
        $scale = self::TILE * (2 ** $zoom);
        $centerX = ($px[0] + $px[2]) / 2;
        $centerY = ($px[1] + $px[3]) / 2;
        $originX = $centerX - self::WIDTH / 2;
        $originY = $centerY - self::HEIGHT / 2;

        $maxTile = (2 ** $zoom) - 1;
        $x0 = (int) floor($originX / self::TILE);
        $x1 = (int) floor(($originX + self::WIDTH - 1) / self::TILE);
        $y0 = (int) floor($originY / self::TILE);
        $y1 = (int) floor(($originY + self::HEIGHT - 1) / self::TILE);
        for ($tx = $x0; $tx <= $x1; $tx++) {
            if ($tx < 0 || $tx > $maxTile) {
                continue;
            }
            for ($ty = $y0; $ty <= $y1; $ty++) {
                if ($ty < 0 || $ty > $maxTile) {
                    continue;
                }
                $url = 'https://tile.openstreetmap.jp/' . $zoom . '/' . $tx . '/' . $ty . '.png';
                $bytes = $tileFetcher($url);
                if (!is_string($bytes) || $bytes === '') {
                    continue;
                }
                $tile = @imagecreatefromstring($bytes);
                if ($tile === false) {
                    continue;
                }
                imagecopy($canvas, $tile, (int) round($tx * self::TILE - $originX), (int) round($ty * self::TILE - $originY), 0, 0, self::TILE, self::TILE);
                imagedestroy($tile);
            }
        }

        // 施設位置に丸ピン（しずく型: 円＋下向きの三角）を描く
        $pin = imagecolorallocate($canvas, 231, 76, 60);
        $pinInner = imagecolorallocate($canvas, 255, 255, 255);
        foreach ($points as $pt) {
            $lat = (float) $pt[0];
            $lon = (float) $pt[1];
            $x = (int) round(self::pixelX($lon, $zoom) - $originX);
            $y = (int) round(self::pixelY($lat, $zoom) - $originY);
            self::drawPin($canvas, $x, $y, $pin, $pinInner);
        }

        self::drawAttribution($canvas);
        return $canvas;
    }

    /**
     * 冊子名・作者名を左下に描く（日本語フォントがある場合のみ。なければ何もしない）。
     */
    public static function drawCaption($canvas, string $title, string $subtitle): void
    {
        $font = self::findFont();
        if ($font === null || $title === '') {
            return;
        }
        $lines = array_values(array_filter([$title, $subtitle], static fn ($s) => $s !== ''));
        $size = 40;
        $subSize = 26;
        $pad = 18;
        $boxW = 0;
        foreach ($lines as $i => $line) {
            $box = imagettfbbox($i === 0 ? $size : $subSize, 0, $font, $line);
            $boxW = max($boxW, (int) ($box[2] - $box[0]));
        }
        $lineH = $size + 10 + ($subtitle !== '' ? $subSize + 8 : 0);
        $boxH = $lineH + $pad * 2;
        $boxW += $pad * 2;
        $bg = imagecolorallocatealpha($canvas, 20, 20, 20, 40);
        imagefilledrectangle($canvas, 24, self::HEIGHT - $boxH - 24, 24 + $boxW, self::HEIGHT - 24, $bg);
        $white = imagecolorallocate($canvas, 255, 255, 255);
        $y = self::HEIGHT - 24 - $pad - $size;
        imagettftext($canvas, $size, 0, 24 + $pad, $y, $white, $font, $title);
        if ($subtitle !== '') {
            imagettftext($canvas, $subSize, 0, 24 + $pad, $y + $size + 10 + $subSize - 6, $white, $font, $subtitle);
        }
    }

    /** キャンバスを PNG バイト列にエンコードする */
    public static function encodePng($canvas): string
    {
        ob_start();
        imagepng($canvas);
        $bytes = (string) ob_get_clean();
        imagedestroy($canvas);
        return $bytes;
    }

    /** 白っぽい空のキャンバス */
    private static function blank()
    {
        $canvas = imagecreatetruecolor(self::WIDTH, self::HEIGHT);
        $bg = imagecolorallocate($canvas, 245, 245, 240);
        imagefilledrectangle($canvas, 0, 0, self::WIDTH, self::HEIGHT, $bg);
        return $canvas;
    }

    /** 円＋下向き三角の丸ピンを描く（($x, $y) が先の先端） */
    private static function drawPin($canvas, int $x, int $y, $color, $inner): void
    {
        $r = 11;
        $cy = $y - $r - 6;
        imagefilledpolygon($canvas, [$x - 7, $cy + 4, $x + 7, $cy + 4, $x, $y], $color);
        imagefilledellipse($canvas, $x, $cy, $r * 2, $r * 2, $color);
        imagefilledellipse($canvas, $x, $cy, 8, 8, $inner);
    }

    /** 右下に © OpenStreetMap contributors の帰属表示をする */
    private static function drawAttribution($canvas): void
    {
        $font = self::findFont();
        $text = '© OpenStreetMap contributors';
        $boxW = 300;
        $boxH = 26;
        $bg = imagecolorallocatealpha($canvas, 255, 255, 255, 25);
        imagefilledrectangle($canvas, self::WIDTH - $boxW - 8, self::HEIGHT - $boxH - 8, self::WIDTH - 8, self::HEIGHT - 8, $bg);
        $dark = imagecolorallocate($canvas, 60, 60, 60);
        if ($font !== null) {
            imagettftext($canvas, 16, 0, self::WIDTH - $boxW + 4, self::HEIGHT - 14, $dark, $font, $text);
        } else {
            // 日本語フォントが無い環境でも帰属表示を欠かさない（組み込みフォントは ASCII のみ）
            imagestring($canvas, 2, self::WIDTH - $boxW + 8, self::HEIGHT - 20, '(c) OpenStreetMap contributors', $dark);
        }
    }

    /**
     * 日本語 TTF フォントを探す。見つからなければ null。
     * 環境変数 OGP_FONT_TTF（コロン区切りの候補パス）を最優先で見る。
     */
    public static function findFont(): ?string
    {
        $candidates = [];
        $env = getenv('OGP_FONT_TTF');
        if (is_string($env) && $env !== '') {
            foreach (explode(':', $env) as $path) {
                $candidates[] = trim($path);
            }
        }
        $candidates[] = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc';
        $candidates[] = '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc';
        foreach ($candidates as $path) {
            if ($path !== '' && is_file($path)) {
                return $path;
            }
        }
        // /usr/share/fonts 以下の CJK / Noto / IPA フォントを再帰的に探す
        $dirs = ['/usr/share/fonts', '/usr/local/share/fonts'];
        foreach ($dirs as $dir) {
            if (!is_dir($dir)) {
                continue;
            }
            $rit = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
            foreach ($rit as $file) {
                $name = strtolower($file->getFilename());
                if (preg_match('/\.(ttf|ttc|otf)$/', $name)
                    && (strpos($name, 'cjk') !== false || strpos($name, 'noto') !== false || strpos($name, 'ipa') !== false)) {
                    return $file->getPathname();
                }
            }
        }
        return null;
    }

    /** 座標範囲のピクセル境界 [minX, minY, maxX, maxY]（指定ズーム・256pxタイル） */
    private static function pixelBounds(array $bounds, int $zoom): array
    {
        $xs = [];
        $ys = [];
        foreach ($bounds as $corner) {
            $xs[] = self::pixelX((float) $corner[1], $zoom);
            $ys[] = self::pixelY((float) $corner[0], $zoom);
        }
        return [min($xs), min($ys), max($xs), max($ys)];
    }

    /** 点の集合の範囲 [[south, west], [north, east]]。点が無ければ null */
    private static function boundsOfPoints(array $points): ?array
    {
        $south = null;
        $west = null;
        $north = null;
        $east = null;
        foreach ($points as $pt) {
            $lat = (float) $pt[0];
            $lon = (float) $pt[1];
            $south = $south === null ? $lat : min($south, $lat);
            $north = $north === null ? $lat : max($north, $lat);
            $west = $west === null ? $lon : min($west, $lon);
            $east = $east === null ? $lon : max($east, $lon);
        }
        return $south === null ? null : [[$south, $west], [$north, $east]];
    }

    /** 経度 → Web Mercator ピクセル X */
    private static function pixelX(float $lon, int $zoom): float
    {
        return ($lon + 180) / 360 * self::TILE * (2 ** $zoom);
    }

    /** 緯度 → Web Mercator ピクセル Y */
    private static function pixelY(float $lat, int $zoom): float
    {
        $lat = max(-85.0, min(85.0, $lat));
        $rad = deg2rad($lat);
        return (1 - log(tan($rad) + 1 / cos($rad)) / M_PI) / 2 * self::TILE * (2 ** $zoom);
    }
}