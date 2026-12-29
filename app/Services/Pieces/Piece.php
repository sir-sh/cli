<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use RuntimeException;

/** Portable data only. Executables, prompts, credentials and provider flags never come from the registry. */
final class Piece
{
    public const PROVIDERS = ['codex', 'claude', 'opencode'];

    public const TILES = ['attention', 'clock', 'comparison', 'earnings', 'requests', 'routines', 'today', 'workflows'];

    public const LIMIT = 4096;

    public static function key(string $key): string
    {
        if (! preg_match('~\A(integration|widget)/[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?\z~', $key)) {
            throw new RuntimeException('Use integration/name or widget/name with a lowercase slug.');
        }

        return $key;
    }

    public static function parse(string $key, string $json): array
    {
        [$kind, $id] = explode('/', self::key($key));
        // Preserve the difference between JSON collections and objects, including empty ones.
        $object = strlen($json) <= self::LIMIT ? json_decode($json, false, 5) : null;
        $data = is_object($object) ? (array) $object : null;
        $integration = $kind === 'integration';
        $layout = ! $integration && ($data['schema'] ?? null) === 2;
        $fields = ['schema', 'kind', 'id', 'title', 'version', ...($integration ? ['provider', 'focus'] : ['items']), ...($layout ? ['wide', 'compact', 'layout'] : [])];
        if (! is_array($data) || array_diff(array_keys($data), $fields) || ($data['schema'] ?? null) !== ($layout ? 2 : 1)
            || ($data['kind'] ?? '') !== $kind || ($data['id'] ?? '') !== $id
            || ! is_int($data['version'] ?? null) || $data['version'] < 1 || $data['version'] > 2147483647
            || ! is_string($data['title'] ?? null) || ! preg_match('/\A[A-Za-z](?:[A-Za-z0-9 ]{0,20}[A-Za-z0-9])?\z/', $data['title'])) {
            throw new RuntimeException('Invalid piece. Check its schema, name, version and public title.');
        }

        if ($integration) {
            if (in_array($id, ['catalog', 'operations', 'review', 'schedule', 'triage', 'github', 'mail', 'calendar'], true)
                || ! in_array($data['provider'] ?? null, self::PROVIDERS, true)
                || (in_array($id, self::PROVIDERS, true) && $data['provider'] !== $id)
                || ! in_array($data['focus'] ?? null, ['general', 'tests', 'docs'], true)) {
                throw new RuntimeException('Unknown provider, reserved provider name or invalid focus.');
            }
        } else {
            $items = $data['items'] ?? null;
            if (! $items || ! is_array($items) || ! array_is_list($items) || array_filter($items, fn ($item) => ! in_array($item, self::TILES, true)
                    && ! ($layout && is_string($item) && (in_array($item, ['mail', 'pulls', 'issues', 'calendar', 'assignments'], true) || preg_match('/\A(mean|peak|total|change)-[1-7]\z/', $item))))
                || $items !== array_values(array_unique($items))) {
                throw new RuntimeException('Use a nonempty list of unique built-in tiles.');
            }
        }
        if ($layout) {
            if (! in_array($data['layout'] ?? null, ['auto', 'split', 'board', 'shelf'], true)) {
                throw new RuntimeException('Invalid dashboard layout.');
            }
            $sized = [];
            foreach (['wide', 'compact'] as $field) {
                if (! is_array($data[$field] ?? null) || ! array_is_list($data[$field])) {
                    throw new RuntimeException('Expected widget sizes.');
                }
                foreach ($data[$field] as $tile) {
                    if (! in_array($tile, $items, true) || in_array($tile, $sized, true)) {
                        throw new RuntimeException('Invalid widget size assignment.');
                    }
                    $sized[] = $tile;
                }
            }
        }
        // Reject duplicate fields rather than previewing a different object from the one installed.
        if (substr_count($json, ':') !== count($fields)) {
            throw new RuntimeException('Invalid or duplicate piece fields.');
        }

        return $data;
    }

    public static function encode(array $data): string
    {
        return json_encode($data, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)."\n";
    }

    public static function read(string $path): string
    {
        if (is_link($path) || ! is_file($path) || ($json = @file_get_contents($path, false, null, 0, self::LIMIT + 1)) === false) {
            throw new RuntimeException('Could not read the piece file.');
        }

        return $json;
    }

    public static function directory(bool $create = false): ?string
    {
        $path = getcwd();
        if (! $path) {
            throw new RuntimeException('Project unavailable.');
        }
        foreach (['.sir', 'pieces'] as $segment) {
            $path .= '/'.$segment;
            if (! is_dir($path) && ! $create) {
                return null;
            }
            if (is_link($path) || (! is_dir($path) && ! @mkdir($path, 0700) && ! is_dir($path)) || is_link($path)) {
                throw new RuntimeException('A regular project pieces directory is required.');
            }
        }

        return $path;
    }

    public static function path(string $key, bool $create = false): string
    {
        $filename = str_replace('/', '.', self::key($key)).'.json';
        $dir = self::directory($create) ?? throw new RuntimeException('No installed pieces.');

        return $dir.'/'.$filename;
    }

    public static function installed(): array
    {
        $pieces = [];
        try {
            $dir = self::directory();
            if (! $dir) {
                return [];
            }
            foreach (scandir($dir) ?: [] as $file) {
                if (! str_ends_with($file, '.json')) {
                    continue;
                }
                $key = str_replace('.', '/', substr($file, 0, -5));
                try {
                    $pieces[$key] = self::parse($key, self::read($dir.'/'.$file));
                } catch (RuntimeException) {
                    // Ignore malformed, untrusted or future-format files.
                }
            }
        } catch (RuntimeException) {
            return [];
        }

        return $pieces;
    }

    public static function install(string $key, string $json): void
    {
        self::parse($key, $json);
        $path = self::path($key, true);
        $tmp = @tempnam(dirname($path), '.piece-');
        if (! $tmp) {
            throw new RuntimeException('Could not stage piece.');
        }
        try {
            if (realpath(dirname($tmp)) !== realpath(dirname($path)) || file_put_contents($tmp, $json) !== strlen($json)
                || ! @link($tmp, $path)) {
                throw new RuntimeException('Cannot install. Remove an existing piece explicitly before upgrading.');
            }
        } finally {
            unlink($tmp);
        }
    }
}
