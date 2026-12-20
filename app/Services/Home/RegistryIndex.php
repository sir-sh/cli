<?php

namespace App\Services\Home;

use Symfony\Component\Yaml\Yaml;

final class RegistryIndex
{
    /** No project strings leave the device. Installation always gets a new review. */
    public static function matches(string $query): array
    {
        $tokens = preg_split('/[^a-z0-9]+/', strtolower($query), flags: PREG_SPLIT_NO_EMPTY);
        if (! $tokens) {
            return [];
        }
        $index = self::snapshot();
        $matches = [];
        foreach ($index['entries'] ?? [] as $id => $summary) {
            $words = preg_split('/[^a-z0-9]+/', strtolower($id.' '.$summary));
            if (! array_diff($tokens, $words)) {
                $matches[$id] = $summary;
            }
        }

        return $matches;
    }

    private static function snapshot(): array
    {
        $bytes = @file_get_contents(dirname(__DIR__, 3).'/resources/workflow-index.json');

        return json_decode((string) $bytes, true) ?: [];
    }

    public static function compare(string $preview): string
    {
        $tasks = array_column(Yaml::parse($preview)['steps'], 'task');
        $index = self::snapshot();
        if (! $index) {
            return 'Index unavailable. Check the registry manually. Nothing was uploaded.';
        }
        $similar = [];
        foreach ($index['checks'] ?? [] as $id => $candidate) {
            if ($tasks === $candidate) {
                return "Same checks as $id in the bundled index. Review the current version before reuse. Nothing was uploaded.";
            }
            if (array_intersect($tasks, $candidate)) {
                $similar[] = $id;
            }
        }

        return ($similar ? 'Compare changes with '.implode(', ', $similar).'. Suggest an improvement if appropriate.' : 'Check the live registry before suggesting a new submission.').' Nothing was uploaded.';
    }
}
