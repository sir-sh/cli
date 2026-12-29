<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use RuntimeException;

/** Persist the minimum needed to reconstruct a proposal, never a reusable approval. */
final class AssignmentRun
{
    public static function settings(mixed $options): ?array
    {
        if ($options === null) {
            return null;
        }
        if (! is_array($options)) {
            throw new RuntimeException('Invalid checkpoint settings.');
        }
        $limits = ['calls' => range(1, 12), 'seconds' => [15, 30, 60, 120], 'days' => [1, 7, 30]];
        $settings = [];
        foreach ($limits as $key => $allowed) {
            if (! in_array($options[$key] ?? null, array_map('strval', $allowed), true)) {
                throw new RuntimeException('Check your assignment limits.');
            }
            $settings[$key] = (int) $options[$key];
        }

        return $settings;
    }

    public static function create(array $ticket, string $mode, array $settings): array
    {
        if (! AssignmentStore::safe($ticket['task']) || strlen($ticket['task']) > 1000
            || ! AssignmentStore::safe($ticket['id']) || ! AssignmentStore::safe($ticket['next'] ?? '')
            || ImagePreview::requested($ticket['task']) || isset($ticket['chain'])) {
            throw new RuntimeException('Use a short coding brief without sensitive data to enable recovery.');
        }
        $owner = ['id' => $ticket['id'], 'profile' => $ticket['profile']];

        return [
            'schema' => 1, 'id' => $ticket['nonce'], 'version' => 0, 'project' => AssignmentStore::project(),
            'name' => AssignmentStore::safe(basename(getcwd())) ? basename(getcwd()) : 'Local project', 'expires' => time() + $settings['days'] * 86400,
            'calls' => $settings['calls'], 'seconds' => $settings['seconds'], 'brief' => $ticket['task'],
            'head' => $ticket['head'], 'editor' => $owner, 'requested' => $ticket['next'] ?? null,
            'round' => 0, 'limit' => null, 'steps' => [], 'state' => 'waiting',
            'next' => ['kind' => $mode === 'edit' ? 'edit' : 'inspect'] + $owner,
        ];
    }

    public static function begin(AssignmentStore $store, array &$row, array $ticket, string $mode): void
    {
        $kind = isset($ticket['revision']) ? 'fix' : (isset($ticket['snapshot']) ? 'review' : ($mode === 'edit' ? 'edit' : 'inspect'));
        if (! in_array($row['state'], ['waiting', 'failed', 'stopped', 'paused'], true)
            || $kind !== ($row['next']['kind'] ?? null) || $ticket['id'] !== $row['next']['id']
            || $ticket['profile'] !== $row['next']['profile'] || count($row['steps']) >= $row['calls']) {
            throw new RuntimeException('Step unavailable or call limit reached.');
        }
        if ($kind === 'review') {
            $limit = $ticket['chain']['limit'];
            if (isset($row['limit']) && $limit !== $row['limit']) {
                throw new RuntimeException('The correction limit is already locked.');
            }
            $row['limit'] = $limit;
        }
        unset($row['reason']);
        $row['state'] = 'running';
        $row['steps'][] = ['step' => $ticket['nonce'], 'id' => $ticket['id'], 'kind' => $kind, 'started' => time(), 'state' => 'running'];
        $store->save($row);
    }

    public static function finish(AssignmentStore $store, array &$row, array $ticket, array &$result, bool $stopped): void
    {
        $i = array_key_last($row['steps']);
        $kind = $row['steps'][$i]['kind'];
        $row['steps'][$i]['ended'] = time();
        if (isset($result['usage'])) {
            $row['steps'][$i]['usage'] = $result['usage'];
        }
        $row['state'] = $stopped ? 'stopped' : ($result['text'] === null ? 'failed' : 'completed');
        $row['steps'][$i]['state'] = $row['state'];
        $key = null;
        if ($row['state'] === 'completed') {
            $row['next'] = null;
            unset($row['feedback'], $row['reason']);
            if ($kind === 'fix') {
                $row['round'] = $ticket['chain']['round'];
            }
            if ($kind === 'edit' || $kind === 'fix') {
                if (empty($result['review']['unchanged'])) {
                    unset($row['candidate'], $row['digest'], $row['check']);
                }
                if (isset($result['review']['ticket'])) {
                    $row['candidate'] = $ticket['nonce'];
                    $row['digest'] = hash('sha256', $result['review']['patch']);
                    $key = 'review';
                }
            } elseif ($kind === 'review') {
                $row['steps'][$i]['verdict'] = match (true) {
                    (bool) preg_match('/\AAPPROVE[ \t]*(?:\r?\n|\z)/', $result['text']) => 'approved',
                    isset($result['correction']) => 'changes',
                    default => 'reported',
                };
                if (isset($result['correction'])) {
                    // The display copy is clipped at 16,000 characters. Never persist a partial report.
                    $safeReport = strlen($result['text']) < 16000 && AssignmentStore::safe($result['text']);
                    $lines = $safeReport ? array_slice(preg_split('/\R/', trim($result['text'])), 1) : ['Inspect this finding locally.'];
                    foreach (array_slice(array_filter($lines, 'strlen'), 0, 32) as $line) {
                        $safe = AssignmentStore::safe($line) && strlen($line) < 1024;
                        $line = $safe ? $line : 'Inspect this finding locally.';
                        preg_match('~([\w./-]+):(\d+)~', $line, $match);
                        $findingId = substr(hash('sha256', $row['digest'].$line), 0, 20);
                        $row['findings'][$findingId] = ['file' => $match[1] ?? null, 'line' => $match[2] ?? null,
                            'revision' => $row['digest'], 'step' => $ticket['nonce'], 'text' => $line, 'status' => 'open'];
                    }
                }
                if (isset($result['correction']['ticket'])) {
                    if ($safeReport && AssignmentStore::safe($result['correction']['feedback'])) {
                        $row['feedback'] = $result['correction']['feedback'];
                        $key = 'correction';
                    } else {
                        $result['correction'] = ['reason' => 'Potentially sensitive findings. Inspect locally.'];
                    }
                }
            }
        }
        if ($key) {
            $offer = &$result[$key];
            $row['next'] = ['kind' => $key === 'review' ? 'review' : 'fix', 'id' => $offer['id'], 'profile' => $offer['profile']];
            if ($key === 'review') {
                $row['reviewer'] = $row['next'];
            }
        }
        if (self::capped($row)) {
            if ($key) {
                $result[$key] = ['reason' => $row['reason']];
            }
        } elseif ($key) {
            $row['state'] = 'waiting';
        }
        $row['reason'] = $row['reason'] ?? $result['review']['reason'] ?? $result['correction']['reason'] ?? null;
        $store->save($row);
        $result['assignment'] = AssignmentStore::summary($row);
    }

    public static function capped(array &$row): bool
    {
        if (! $row['next'] || count($row['steps']) < $row['calls']) {
            return false;
        }
        $row['reason'] = 'Provider call limit reached.';
        $row['next'] = null;

        return true;
    }
}
