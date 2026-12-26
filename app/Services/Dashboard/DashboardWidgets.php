<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use App\Services\Home\Briefing;
use App\Services\Workflows\WorkflowInspection;

/** Read-only projections. Never return workflow inputs, raw replies or file paths. */
final class DashboardWidgets
{
    public function __construct(private Briefing $briefing, private WorkflowInspection $inspection) {}

    public function snapshot(): array
    {
        $facts = $this->briefing->snapshot();
        $requests = $facts['requests'];
        $offline = in_array('storage_unavailable', array_column($facts['attention'], 'tag'), true);

        return [
            'workflows' => count($this->inspection->listing()['workflows']),
            'routines' => $offline ? null : count($facts['routines']),
            'paused' => $offline ? null : count(array_filter($facts['routines'], fn ($row) => $row['paused'])),
            'due' => $offline ? null : count(array_filter($facts['routines'], fn ($row) => ! $row['paused'] && $row['state'] !== 'running' && (int) $row['due'] <= time())),
            'issues' => count($facts['attention']),
            'pending' => $requests['pending'] ?? 0,
            'active' => $requests['running'] ?? 0,
            'earnings' => self::earnings(getenv('SIR_DASHBOARD_EARNINGS_FILE')),
        ];
    }

    /** Optional local workflow export in USD cents, oldest day first. */
    public static function earnings(string|false $file): ?array
    {
        if (! $file || ! str_starts_with($file, DIRECTORY_SEPARATOR) && ! preg_match('~^[A-Za-z]:[\\\\/]~', $file)) {
            return null;
        }
        if (str_starts_with($file, '\\\\') || str_starts_with($file, '//') || is_link($file) || ! is_file($file)) {
            return null;
        }
        $bytes = @file_get_contents($file, false, null, 0, 4097);
        if (! $bytes || strlen($bytes) > 4096) {
            return null;
        }
        $data = json_decode($bytes, true, 4);
        foreach (['week', 'previous'] as $key) {
            $values = $data[$key] ?? null;
            if (! is_array($values) || ! array_is_list($values) || count($values) !== 7) {
                return null;
            }
            foreach ($values as $amount) {
                if (! is_int($amount) || abs($amount) > 1000000000000) {
                    return null;
                }
            }
        }

        return ['week' => $data['week'], 'previous' => $data['previous'], 'sample' => ($data['sample'] ?? false) === true];
    }
}
