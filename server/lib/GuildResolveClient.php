<?php
/**
 * OSM Mappers Guild 紐付け解決クライアント（POST /submissions/resolve）。
 *
 * 手動追加施設の UUID（external_id）に対して、guild 側で確定した
 * OpenStreetMap の ID（osm_type/osm_id）を照会する。
 *
 * - external_ids を 100 件刻みで { source_app, external_ids } として送信する。
 *   いずれかのバッチが失敗したら全体を null とする。guild が無応答でも
 *   呼び出し側は手動追加のまま表示を続ければよく、処理を止めない。
 * - 検証ルールはフロントエンド src/utils/guildApi.js（resolveGuildMappings）と
 *   同じ: external_id が今回要求した集合に含まれる／osm_type が
 *   node・way・relation のいずれか／osm_id・version が正の十進文字列
 *   （/^[1-9][0-9]*$/）。不正な項目は黙って捨てる。
 */

declare(strict_types=1);

class GuildResolveClient
{
    public const GUILD_API_BASE = 'https://guild-api.openacrossbase.net/api';
    public const SOURCE_APP = 'machi-scrapbook';

    private const CHUNK_SIZE = 100;
    private const OSM_TYPES = ['node', 'way', 'relation'];

    /**
     * UUID 群をバッチ送信して検証済みマッピング一覧を返す。
     * mappings に含まれない UUID は「未確定」を意味する（失敗ではない）。
     *
     * @param string[] $externalIds 手動追加施設の UUID（'local/' を付けない生の値）
     * @return ?array [{external_id, osm_type, osm_id, version}, ...]（失敗時は null）
     */
    public static function resolve(array $externalIds, int $timeoutSeconds = 10): ?array
    {
        // 重複を除いて初出順に保つ（空でない文字列のみ）
        $seen = [];
        $ids = [];
        foreach ($externalIds as $id) {
            if (!is_string($id) || $id === '' || isset($seen[$id])) {
                continue;
            }
            $seen[$id] = true;
            $ids[] = $id;
        }
        if ($ids === []) {
            return [];
        }

        $mappings = [];
        foreach (array_chunk($ids, self::CHUNK_SIZE) as $chunk) {
            $ctx = stream_context_create(['http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/json\r\n",
                'content' => json_encode([
                    'source_app' => self::SOURCE_APP,
                    'external_ids' => $chunk,
                ]),
                'ignore_errors' => true,
                'timeout' => $timeoutSeconds,
            ]]);
            $body = @file_get_contents(self::GUILD_API_BASE . '/submissions/resolve', false, $ctx);
            if ($body === false) {
                return null;
            }
            $data = json_decode((string) $body, true);
            // ignore_errors: true では HTTP エラーも通るため、mappings が配列で
            // ない応答（エラー応答含む）は失敗として扱う
            if (!is_array($data) || !isset($data['mappings']) || !is_array($data['mappings'])) {
                return null;
            }
            foreach (self::validateMappings($data['mappings'], $seen) as $m) {
                $mappings[] = $m;
            }
        }
        return $mappings;
    }

    /**
     * 応答の mappings 配列を検証して整える（純粋関数・単体テスト可）。
     * 不正な項目は捨てる。$requested は external_id をキーにした集合（連想配列）。
     */
    public static function validateMappings(array $mappings, array $requested): array
    {
        $out = [];
        foreach ($mappings as $entry) {
            if (!is_array($entry)) {
                continue;
            }
            $externalId = $entry['external_id'] ?? null;
            $osmType = $entry['osm_type'] ?? null;
            $osmId = $entry['osm_id'] ?? null;
            $version = $entry['version'] ?? null;
            if (!is_string($externalId) || !isset($requested[$externalId])) {
                continue; // 今回要求しなかった ID は捨てる
            }
            if (!is_string($osmType) || !in_array($osmType, self::OSM_TYPES, true)) {
                continue;
            }
            if (!is_string($osmId) || preg_match('/^[1-9][0-9]*$/', $osmId) !== 1) {
                continue;
            }
            if (!is_string($version) || preg_match('/^[1-9][0-9]*$/', $version) !== 1) {
                continue;
            }
            $out[] = [
                'external_id' => $externalId,
                'osm_type' => $osmType,
                'osm_id' => $osmId,
                'version' => $version,
            ];
        }
        return $out;
    }
}