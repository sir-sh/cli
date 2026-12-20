<?php

namespace App\Services\Home;

use App\Services\Approvals\PendingRuns;
use Throwable;

/** Compose status from project-scoped receipts. No logs, inputs or command text. */
final class Briefing
{
    public function __construct(private PendingRuns $pending, private Routines $routines) {}

    public function snapshot(): array
    {
        $runs = $this->pending->history(getcwd() ?: '');
        $stats = array_count_values(array_column($runs, 'state'));
        $issues = [];
        foreach ($runs as $run) {
            if ($run['state'] === 'failed') {
                $issues[] = ['kind' => 'request', 'id' => $run['requestId'], 'tag' => $run['outcome'] ?? 'execution_error', 'count' => 1];
            }
        }
        try {
            $schedules = $this->routines->listing();
            foreach ($this->routines->followups() as $row) {
                $issues[] = ['kind' => $row['source'], 'id' => $row['workflow'], 'tag' => $row['source'].'_failed', 'count' => $row['occurrences']];
            }
        } catch (Throwable) {
            $schedules = [];
            $issues[] = ['kind' => 'store', 'id' => 'Local routines', 'tag' => 'storage_unavailable', 'count' => 1];
        }
        foreach ($schedules as $row) {
            foreach ($row['incidents'] as $tag => $count) {
                $issues[] = ['kind' => 'routine', 'id' => $row['name'], 'tag' => $tag, 'count' => $count];
            }
        }

        return ['requests' => $stats, 'routines' => $schedules, 'attention' => $issues];
    }
}
