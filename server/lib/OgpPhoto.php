<?php
/**
 * (#82) OSM 施設タグから OGP 用写真の URL を解決する（ピース1/2: サーバー側）。
 *
 * クライアント側 src/utils/facilityPhotos.js の photoSources と同じ優先順位:
 *   1. image タグ
 *   2. wikimedia_commons タグ（誤記 wikimedic_commons もクライアントに合わせて許容）
 *   3. wikidata タグ（P18 画像、preferred 優先）
 *   4. wikipedia タグ（記事メイン画像）
 *
 * HTTP 取得は呼出側から注入した $httpGet（fn(string $url): ?string）を使うため、
 * テストでは HTTP なしで検証できる。既定は cURL 取得。
 */

class OgpPhoto
{
    /** 写真のサムネイル幅（px）。OGP は 1200x630 なので横幅に合わせて取得する */
    private const THUMB_WIDTH = 1200;
    private const USER_AGENT = 'machi-scrapbook-ogp/1.0 (server-side OGP image generation)';

    /** @var callable */
    private $httpGet;

    public function __construct(?callable $httpGet = null)
    {
        $this->httpGet = $httpGet ?? [self::class, 'curlGet'];
    }

    /**
     * OSM タグの配列から写真 URL を解決する（見つからなければ null）。
     * @param array $tags タグ連想配列（tags_json をデコードしたもの）
     */
    public function urlForTags(array $tags): ?string
    {
        $url = $this->urlFromTag($tags['image'] ?? null, false);
        if ($url !== null) {
            return $url;
        }
        // クライアント側と同じくwikimedic_commons の誤記も拾う
        $commons = $tags['wikimedia_commons'] ?? ($tags['wikimedic_commons'] ?? null);
        $url = $this->urlFromTag($commons, true);
        if ($url !== null) {
            return $url;
        }
        $qid = self::parseWikidataTag($tags['wikidata'] ?? null);
        if ($qid !== null) {
            $file = $this->wikidataImageFile($qid);
            if ($file !== null) {
                $url = $this->commonsThumbUrl($file);
                if ($url !== null) {
                    return $url;
                }
            }
        }
        $article = self::parseWikipediaTag($tags['wikipedia'] ?? null);
        if ($article !== null) {
            $file = $this->wikipediaMainImage($article['lang'], $article['title']);
            if ($file !== null) {
                $url = $this->commonsThumbUrl($file);
                if ($url !== null) {
                    return $url;
                }
            }
        }
        return null;
    }

    /**
     * 単一のタグ値から写真 URL を解決する（API 解決を伴う）。
     * @param string|null $raw タグ値
     * @param bool $commonsOnly wikimedia_commons タグ用（commons ホストのみ許可）
     */
    private function urlFromTag(?string $raw, bool $commonsOnly): ?string
    {
        $value = trim((string) $raw);
        if ($value === '') {
            return null;
        }
        if (preg_match('#^(File|Image|ファイル):#iu', $value, $m)) {
            $title = 'File:' . substr($value, strlen($m[0]));
            return $this->commonsThumbUrl($title);
        }
        if (preg_match('#^https?://#i', $value)) {
            $host = parse_url($value, PHP_URL_HOST);
            $path = (string) parse_url($value, PHP_URL_PATH);
            if ($host === 'commons.wikimedia.org' && preg_match('#^/wiki/(File|Image):#i', $path, $m)) {
                $title = $m[1] . ':' . rawurldecode(substr($path, strlen('/wiki/' . $m[1] . ':')));
                return $this->commonsThumbUrl($title);
            }
            if ($host === 'commons.wikimedia.org') {
                // commons のファイルページ以外（カテゴリページなど）は解決できない
                return null;
            }
            if (preg_match('#^(upload|thumb)\.wikimedia\.org$#i', (string) $host)) {
                return $value;
            }
            // commons 以外のホストは https かつ HTML でなければ直接 URL として扱う
            if (stripos($value, 'https://') === 0 && stripos($path, '.html') === false) {
                return $value;
            }
            return null;
        }
        return null;
    }

    /**
     * Commons API（imageinfo）で File タイトルのサムネイル URL を得る。
     * 許可ホスト（upload./thumb.wikimedia.org）の https のみ返す（クライアント同様）。
     */
    private function commonsThumbUrl(string $title): ?string
    {
        $url = 'https://commons.wikimedia.org/w/api.php?' . http_build_query([
            'action' => 'query',
            'titles' => $title,
            'prop' => 'imageinfo',
            'iiprop' => 'url',
            'iiurlwidth' => self::THUMB_WIDTH,
            'format' => 'json',
            'formatversion' => '2',
        ]);
        $data = $this->getJson($url);
        $page = $data['query']['pages'][0] ?? null;
        $info = $page['imageinfo'][0] ?? null;
        $thumb = $info['thumburl'] ?? null;
        if (!is_string($thumb) || $thumb === '') {
            return null;
        }
        $host = parse_url($thumb, PHP_URL_HOST);
        if (preg_match('#^(upload|thumb)\.wikimedia\.org$#i', (string) $host) && stripos($thumb, 'https://') === 0) {
            return $thumb;
        }
        return null;
    }

    /** Wikidata の P18（画像）claim から File タイトルを得る（preferred 優先） */
    private function wikidataImageFile(string $qid): ?string
    {
        $url = 'https://www.wikidata.org/w/api.php?' . http_build_query([
            'action' => 'wbgetclaims',
            'entity' => $qid,
            'property' => 'P18',
            'format' => 'json',
            'formatversion' => '2',
        ]);
        $data = $this->getJson($url);
        $claims = $data['claims']['P18'] ?? null;
        if (!is_array($claims)) {
            return null;
        }
        $fallback = null;
        foreach ($claims as $claim) {
            if (($claim['rank'] ?? '') === 'deprecated') {
                continue;
            }
            $value = $claim['mainsnak']['datavalue']['value'] ?? null;
            if (!is_string($value) || $value === '') {
                continue;
            }
            if (($claim['rank'] ?? '') === 'preferred') {
                return $value;
            }
            $fallback = $fallback ?? $value;
        }
        return $fallback;
    }

    /** Wikipedia 記事のメイン画像（File タイトル）を得る */
    private function wikipediaMainImage(string $lang, string $title): ?string
    {
        $url = 'https://' . $lang . '.wikipedia.org/w/api.php?' . http_build_query([
            'action' => 'query',
            'titles' => $title,
            'prop' => 'pageimages',
            'piprop' => 'name',
            'pilicense' => 'free',
            'redirects' => '1',
            'format' => 'json',
            'formatversion' => '2',
        ]);
        $data = $this->getJson($url);
        $page = $data['query']['pages'][0] ?? null;
        $name = $page['pageimage'] ?? null;
        if (!is_string($name) || $name === '') {
            return null;
        }
        return 'File:' . $name;
    }

    /** $httpGet で JSON を取って連想配列にする（失敗時 null） */
    private function getJson(string $url): ?array
    {
        $body = ($this->httpGet)($url);
        if (!is_string($body) || $body === '') {
            return null;
        }
        $data = json_decode($body, true);
        return is_array($data) ? $data : null;
    }

    /** wikidata タグから QID を取り出す（; 区切りの最初の有効なもの） */
    public static function parseWikidataTag(?string $tag): ?string
    {
        if (!is_string($tag)) {
            return null;
        }
        foreach (explode(';', $tag) as $part) {
            $trimmed = trim($part);
            if (preg_match('/^Q\d+$/', $trimmed)) {
                return $trimmed;
            }
        }
        return null;
    }

    /** wikipedia タグ（言語コード:記事名）を解釈する（クライアントと同じ規則） */
    public static function parseWikipediaTag(?string $tag): ?array
    {
        if (!is_string($tag) || trim($tag) === '') {
            return null;
        }
        $value = trim($tag);
        $idx = strpos($value, ':');
        $lang = 'ja';
        $title = $value;
        if ($idx !== false && $idx > 0) {
            $prefix = substr($value, 0, $idx);
            if (preg_match('/^[a-z]{2,3}$/i', $prefix)) {
                $lang = strtolower($prefix);
                $title = trim(substr($value, $idx + 1));
            }
        }
        if ($title === '') {
            return null;
        }
        return ['lang' => $lang, 'title' => $title];
    }

    /** 既定の HTTP 取得（cURL）。失敗時 null。10秒タイムアウト */
    public static function curlGet(string $url): ?string
    {
        if (!function_exists('curl_init')) {
            return null;
        }
        $ch = curl_init($url);
        if ($ch === false) {
            return null;
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_USERAGENT => self::USER_AGENT,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if (!is_string($body) || $body === '' || $status < 200 || $status >= 300) {
            return null;
        }
        return $body;
    }
}