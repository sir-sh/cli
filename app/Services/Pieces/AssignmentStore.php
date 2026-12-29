<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use RuntimeException;

/** Local, opt-in assignments. A per-assignment lease covers the entire provider invocation. */
final class AssignmentStore
{
    private string $directory;

    public function __construct()
    {
        $home = getenv('HOME');
        if (! $home || ! str_starts_with($home, '/') || ! is_dir($home)) {
            throw new RuntimeException('Local assignment storage requires a private home directory.');
        }
        foreach (['.sir', 'assignments'] as $name) {
            $home .= '/'.$name;
            if (is_link($home) || (! is_dir($home) && ! @mkdir($home, 0700) && ! is_dir($home))
                || (fileperms($home) & ($name === '.sir' ? 0022 : 0077)) !== 0
                || (function_exists('posix_geteuid') && fileowner($home) !== posix_geteuid())) {
                throw new RuntimeException('Cannot open private assignment storage.');
            }
        }
        $this->directory = $home;
    }

    public static function project(): string
    {
        $stat = stat('.');

        return hash('sha256', getcwd().':'.$stat['dev'].':'.$stat['ino']);
    }

    public static function safe(string $value): bool
    {
        // Conservative screening only. Never supply credential values in a free-text brief.
        if (! mb_check_encoding($value, 'UTF-8')) {
            return false;
        }
        foreach ([
            '~[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|-----BEGIN .*PRIVATE KEY|://[^/\s]+:[^/\s]+@~i',
            '~password|passwd|passphrase|api[ _-]?key|secret|access[ _-]?token|refresh[ _-]?token|private[ _-]?key|credentials?|bearer|authorization|cookie|session[ _-]?id|client[ _-]?key|(?:^|[\W_])(?:token|pwd|otp|passcode|pin)(?:$|[\W_])~i',
            // Treat dotenv-style assignments, quoted configuration keys and CLI options as private.
            '~\b(?:const|let|var|final|readonly)\h+\w+\h*=(?!=)(*SKIP)(*F)|\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\h*=(?![=>])~',
            '~(?:key|pass|pwd|token|auth|otp|jwt|dsn|session|signature|sid|pin|psk|pat|accesscode|connectionstring)[\x22\x27]?\h*(?::(?!:)|=(?![=>])|\bis\s)~i',
            '~(?:^|[\s\x22\x27])--?[\w-]*(?:key|token|auth|pass|pwd|jwt|dsn|session|signature|pin|psk|pat)(?:\s+|=)\S+~i',
            '~(?:gh[pousr]_|github_pat_|glpat-|npm_|pypi-|(?:sk|rk)_(?:live|test)_|whsec_|sk-|xox[baprs]-|AKIA|ASIA|AIza|ya29\.|SG\.|hf_|eyJ[\w-]+\.)[a-z0-9_-]{10,}~i',
        ] as $pattern) {
            if (preg_match($pattern, $value) !== 0) {
                return false;
            }
        }

        return true;
    }

    private function path(string $id): string
    {
        if (! preg_match('/\A[a-f0-9]{24}\z/', $id)) {
            throw new RuntimeException('Invalid assignment ID.');
        }

        return $this->directory.'/'.$id;
    }

    private function read(string $id): ?array
    {
        $file = $this->path($id).'.json';
        if (is_link($file) || ! is_file($file) || (fileperms($file) & 0077) || filesize($file) > 262144) {
            return null;
        }
        $record = json_decode((string) @file_get_contents($file), true);
        if (! is_array($record) || ($record['id'] ?? null) !== $id || ($record['schema'] ?? null) !== 1) {
            return null;
        }

        return $record;
    }

    public function save(array &$record): void
    {
        $record['version']++;
        $record['updated'] = time();
        $name = $this->path($record['id']).'.json';
        $temporary = tempnam($this->directory, '.stage-');
        if (! $temporary) {
            throw new RuntimeException('Could not stage assignment.');
        }
        try {
            $data = json_encode($record, JSON_THROW_ON_ERROR);
            if (strlen($data) > 262144 || realpath(dirname($temporary)) !== realpath($this->directory)
                || ! chmod($temporary, 0600) || file_put_contents($temporary, $data) !== strlen($data)
                || ! rename($temporary, $name)) {
                throw new RuntimeException('Cannot checkpoint this assignment. Inspect the worktree before retrying.');
            }
        } finally {
            if (is_file($temporary)) {
                unlink($temporary);
            }
        }
    }

    /** Version zero creates a new record. A stale browser cannot claim another tab's step. */
    public function locked(string $id, ?int $version, callable $action): mixed
    {
        $path = $this->path($id).'.lock';
        $file = is_link($path) ? false : @fopen($path, 'c+e');
        if (! $file || ! flock($file, LOCK_EX | LOCK_NB)) {
            throw new RuntimeException('Assignment busy. Refresh the inbox.');
        }
        try {
            clearstatcache();
            $record = $this->read($id);
            if ($record && $record['expires'] <= time()) {
                unlink($this->path($id).'.json');
                $record = null;
            }
            if ($version === 0 && ! $record && ! file_exists($this->path($id).'.json')) {
                return $action(null);
            }
            if (! $record || ($version !== null && $record['project'] !== self::project())
                || ($version !== null && $record['version'] !== $version)) {
                throw new RuntimeException('Assignment missing, changed or expired. Refresh the inbox in the original project.');
            }
            // Owning this lease proves the old worker is gone, not that its provider stopped.
            if ($record['state'] === 'running') {
                $record['state'] = 'unknown';
                $record['steps'][array_key_last($record['steps'])]['state'] = 'unknown';
                $this->save($record);
            }

            return $action($record);
        } finally {
            flock($file, LOCK_UN);
            fclose($file);
        }
    }

    public function inbox(): array
    {
        $items = [];
        foreach (glob($this->directory.'/*.json') ?: [] as $path) {
            $id = basename($path, '.json');
            if (! preg_match('/\A[a-f0-9]{24}\z/', $id) || ! ($record = $this->read($id))) {
                continue;
            }
            if ($record['state'] === 'running' || $record['expires'] <= time()) {
                try {
                    $record = $this->locked($id, null, static fn ($value) => $value);
                } catch (RuntimeException) {
                    $record = $this->read($id);
                }
            }
            if (! $record || $record['expires'] <= time()) {
                continue;
            }
            $items[] = self::summary($record);
        }
        usort($items, static fn ($a, $b) => $b['updated'] <=> $a['updated']);

        return $items;
    }

    public static function summary(array $record): array
    {
        $same = $record['project'] === self::project();
        $summary = array_intersect_key($record, array_flip(['id', 'version', 'name', 'updated', 'expires', 'state']));
        $summary['local'] = $same;
        if ($same) {
            $summary += array_intersect_key($record, array_flip(['brief', 'steps', 'calls', 'seconds', 'round', 'limit', 'head', 'reason', 'findings', 'digest', 'check', 'delivery', 'passes', 'submission', 'phone']));
            unset($summary['phone']['device']);
            $summary['nextOwner'] = $record['next']['id'] ?? null;
            $summary['next'] = $record['next']['kind'] ?? null;
        }

        return $summary;
    }

    public function forget(array $record): void
    {
        if (! unlink($this->path($record['id']).'.json')) {
            throw new RuntimeException('Could not delete the checkpoint.');
        }
    }
}
