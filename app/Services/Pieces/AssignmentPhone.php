<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use App\Services\Relay\RelayClient;
use App\Services\Relay\RelayState;
use RuntimeException;

/** An opt-in, short-lived decision channel. Never transmit a ticket, brief, file name or patch. */
final class AssignmentPhone
{
    public function __construct(private RelayClient $client, private RelayState $state) {}

    private function paired(): array
    {
        $device = $this->state->load();
        if (! $device || $device['project'] !== getcwd()) {
            throw new RuntimeException('Pair this project with the paid gateway first.');
        }

        return $device;
    }

    private function exchange(array &$phone, string $operation, ?array $summary = null): string
    {
        $device = $this->paired();
        if (! hash_equals($phone['device'], hash('sha256', $device['url'].$device['token']))) {
            throw new RuntimeException('Pairing changed. Cancel and review locally.');
        }
        $payload = ['id' => $phone['id'], 'operation' => $operation];
        if ($summary) {
            $payload['summary'] = $summary;
        }
        $answer = $this->client->post($device['url'], 'assignments', $payload, $device['token']);
        if ($operation === 'offer' && preg_match('/\A[a-f0-9]{64}\z/', $answer['id'] ?? '')) {
            $phone['id'] = $answer['id'];
        }
        if (($answer['id'] ?? null) !== $phone['id'] || ! in_array($answer['result'] ?? null, ['pending', 'approve', 'decline', 'cancelled'], true)) {
            throw new RuntimeException('Unexpected decision. Review locally.');
        }

        return $answer['result'];
    }

    public function offer(AssignmentStore $store, array $row, string $patch, string $approval): array
    {
        if (isset($row['phone']) || ! in_array($row['state'], ['waiting', 'paused'], true)
            || ! in_array($row['next']['kind'] ?? null, ['review', 'fix'], true)
            || ! in_array($row['next']['id'], Piece::PROVIDERS, true)) {
            throw new RuntimeException('Choose a pending review or correction with a standard provider.');
        }
        $preview = (new AssignmentDelivery([]))->handle($store, $row, $patch, ['action' => 'inspect']);
        if (! hash_equals($preview['approval'], $approval)) {
            throw new RuntimeException('Inspect this revision before sharing a decision.');
        }
        $device = $this->paired();
        $summary = ['provider' => $row['next']['id'], 'kind' => $row['next']['kind'], 'revision' => $row['digest'],
            'files' => preg_match_all('/^diff --git /m', $patch), 'added' => preg_match_all('/^\+(?!\+\+ )/m', $patch),
            'removed' => preg_match_all('/^-(?!-- )/m', $patch), 'calls' => $row['calls'] - count($row['steps']),
            'seconds' => $row['seconds'], 'round' => $row['round'], 'limit' => $row['limit'] ?? 2];
        $phone = ['id' => bin2hex(random_bytes(32)), 'device' => hash('sha256', $device['url'].$device['token']),
            'expires' => min(time() + 300, $row['expires']), 'summary' => $summary];
        if ($this->exchange($phone, 'offer', $summary) !== 'pending') {
            throw new RuntimeException('Cannot offer this step.');
        }
        $row['phone'] = $phone;
        $store->save($row);

        return ['assignment' => AssignmentStore::summary($row)];
    }

    // Keep an unpair from racing the durable claim. Never hold the relay lock across I/O to a provider.
    public function claim(array $approval, callable $begin): void
    {
        $this->state->locked(function () use ($approval, $begin) {
            $device = $this->paired();
            if ($approval['expires'] <= time() || ! hash_equals($approval['device'], hash('sha256', $device['url'].$device['token']))) {
                throw new RuntimeException('Phone approval expired or pairing changed. Review locally.');
            }
            $begin();
        });
    }

    public function collect(AssignmentStore $store, array $row, bool $cancel): array
    {
        $phone = $row['phone'] ?? null;
        if (! $phone) {
            throw new RuntimeException('Refresh the inbox. This decision is no longer available.');
        }
        if ($cancel || $phone['expires'] <= time()) {
            $result = 'cancelled';
            try {
                $this->exchange($phone, 'cancel');
            } catch (\Throwable) {
                // Invalidate locally even when offline or unpaired.
            }
        } else {
            $result = $this->exchange($phone, 'poll');
            if ($result === 'pending') {
                return ['pending' => true];
            }
            if ($phone['expires'] <= time() || $row['digest'] !== $phone['summary']['revision']) {
                $result = 'cancelled';
            }
        }
        unset($row['phone']);
        $row['state'] = 'paused';
        $row['reason'] = match ($result) {
            'decline' => 'Declined on phone. No call started.',
            'approve' => 'Phone decision collected. Check the latest step before retrying.',
            default => 'Phone decision cancelled or expired.',
        };
        $store->save($row);

        return ['assignment' => AssignmentStore::summary($row), 'authorized' => $result === 'approve' ? ['device' => $phone['device'], 'expires' => $phone['expires']] : null, 'limit' => (string) $phone['summary']['limit']];
    }
}
