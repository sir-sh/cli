<?php

namespace App\Services\Dashboard;

use App\Services\Home\Briefing;
use App\Services\Home\ProjectCheck;

final class Operations
{
    public function __construct(private Briefing $briefing) {}

    public function count(): int
    {
        return count($this->briefing->snapshot()['attention']);
    }

    /** Fetch a single consistent snapshot for the assigned view. */
    public function report(string $view): array
    {
        $data = $this->briefing->snapshot();
        $html = match ($view) {
            'briefing' => $this->summary($data).$this->attention($data).$this->routines($data),
            'attention' => $this->attention($data),
            'routines' => $this->routines($data),
        };

        return [$html, count($data['attention'])];
    }

    private function summary(array $data): string
    {
        $counts = $data['requests'];

        return '<p><b>Operations</b> · The latest 50 project receipts show '.($counts['pending'] ?? 0).' pending approvals and '
            .($counts['running'] ?? 0).' active requests. <a href="runs">Review recent runs</a></p>';
    }

    public function attention(?array $data = null): string
    {
        $data ??= $this->briefing->snapshot();
        $html = '<h2>Needs attention</h2><p>Current routine, terminal and relay issues plus failed requests in the latest 50 receipts within 24 hours.</p>';
        if (! $data['attention']) {
            return $html.'<p>No recorded failures in this view.</p>';
        }
        foreach ($data['attention'] as $entry) {
            $id = self::escape($entry['id']);
            $tag = $entry['tag'];
            $next = match ($tag) {
                'review_revision' => 'Paused. Review the definition before removing and adding it again.',
                'interrupted' => 'Confirm the last outcome before retrying.',
                'storage_unavailable' => 'Check PDO SQLite and profile permissions.',
                default => ProjectCheck::CHECKS[$tag] ?? 'Inspect the failed steps before requesting another run.',
            };
            $label = $entry['kind'] === 'request' ? '<a href="run?id='.$id.'">'.$id.'</a>' : $id;
            $html .= '<p><strong>'.$label.'</strong> · '.self::escape($tag).' × '.(int) $entry['count'].'<br>'.$next.'</p>';
        }

        return $html;
    }

    private function routines(array $data): string
    {
        $html = '<h2>Routines</h2>';
        foreach ($data['routines'] as $row) {
            $html .= '<p><b>'.self::escape($row['name']).'</b> · '.($row['paused'] ? 'paused' : self::escape($row['state']))
                .' · every '.(int) $row['minutes'].' min · '.(int) $row['attempts'].' attempts · no model</p>';
        }

        return $html.($data['routines'] ? '' : '<p>No routines listed. Use <code>sir routine --help</code> in a terminal.</p>');
    }

    private static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
