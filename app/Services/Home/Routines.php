<?php

namespace App\Services\Home;

use App\Providers\AppServiceProvider;
use App\Services\Approvals\RunPlan;
use App\Services\LayerResolver;
use App\Services\Workflows\WorkflowRunner;
use PDO;
use RuntimeException;
use Symfony\Component\Yaml\Yaml;
use Throwable;

/**
 * Only the local CLI mutates this store. Project files cannot grant a schedule.
 * A committed claim precedes execution. Interrupted checks need explicit resume.
 */
final class Routines
{
    public function __construct(private LayerResolver $layers, private RunPlan $plans, private WorkflowRunner $runner) {}

    private function database(bool $create = false): ?PDO
    {
        $base = $this->layers->getGlobalSirPath();
        $home = $base === '/.sir' ? false : realpath(dirname($base));
        $project = getcwd();
        if ($home === false || $home === '/' || ! str_starts_with($base, '/') || ! is_dir($home)
            || ! is_readable($home) || ! is_executable($home) || $project === false || PHP_OS_FAMILY === 'Windows') {
            throw new RuntimeException('A private local profile on macOS or Linux is required.');
        }

        $dir = $home.'/.sir/routines';
        $id = stat($project);
        $file = $dir.'/'.hash('sha256', serialize([$project, $id['dev'], $id['ino']])).'.sqlite';
        foreach ([$home.'/.sir', $dir] as $path) {
            if (is_link($path) || (file_exists($path) && (! is_dir($path) || ! is_readable($path) || ! is_executable($path)))) {
                throw new RuntimeException('Use accessible local Sir directories.');
            }
        }
        if (! $create && ! file_exists($dir)) {
            return null;
        }
        if (! is_dir($dir) && ! @mkdir($dir, 0700, true) && ! is_dir($dir)) {
            throw new RuntimeException('Cannot create a private routine directory.');
        }
        if (realpath($dir) !== $dir || (fileperms($dir) & 0777) !== 0700
            || (function_exists('posix_geteuid') && fileowner($dir) !== posix_geteuid())
            || is_link($file) || (file_exists($file) && ! is_file($file))) {
            throw new RuntimeException('The local routine store must be private.');
        }
        if (! $create && ! file_exists($file)) {
            return null;
        }
        $old = umask(0077);
        try {
            $db = new PDO('sqlite:'.$file, options: [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
            $db->exec('PRAGMA busy_timeout = 3000');
            if ($create) {
                $db->exec('CREATE TABLE IF NOT EXISTS followups (
                    source TEXT NOT NULL, workflow TEXT NOT NULL, occurrences INTEGER NOT NULL,
                    PRIMARY KEY(source, workflow)
                )');
                $db->exec("CREATE TABLE IF NOT EXISTS routines (
                    name TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, minutes INTEGER NOT NULL,
                    due INTEGER NOT NULL, paused INTEGER DEFAULT 0, state TEXT DEFAULT 'ready',
                    attempts INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, last_run INTEGER,
                    problem TEXT, claim TEXT, incidents TEXT DEFAULT '{}'
                )");
            }

            return $db;
        } finally {
            umask($old);
        }
    }

    /** A skipped or empty run proves nothing about an earlier failure. */
    public static function outcome(array $steps, array $definitions = []): ?bool
    {
        $executed = false;
        foreach ($steps as $index => $step) {
            if ($step['skipped'] ?? false) {
                continue;
            }
            $output = $step['output'];
            if (! $step['success'] || WorkflowRunner::outputFailed($output)) {
                return false;
            }
            if (isset($definitions[$step['index'] ?? $index]['forEach']) && is_array($output['loopResults'] ?? null) && ($output['successCount'] ?? 0) === 0) {
                continue;
            }
            $executed = true;
        }

        return $executed ?: null;
    }

    /** Best-effort receipts must never alter a terminal command's exit status. */
    public function record(string $source, string $workflow, bool $success): void
    {
        if (! in_array($source, ['terminal', 'relay'], true) || ! preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}\z/', $workflow)) {
            return;
        }
        try {
            $db = $this->database(! $success);
            if ($success) {
                $db?->prepare('DELETE FROM followups WHERE source=? AND workflow=?')->execute([$source, $workflow]);
            } else {
                $db->prepare('INSERT INTO followups VALUES (?, ?, 1)
                    ON CONFLICT(source, workflow) DO UPDATE SET occurrences=occurrences+1')->execute([$source, $workflow]);
            }
        } catch (Throwable) {
            // Profile or SQLite unavailable. Never record the exception or workflow output.
        }
    }

    public function followups(): array
    {
        return $this->database()?->query('SELECT source, workflow, occurrences FROM followups ORDER BY source, workflow')->fetchAll(PDO::FETCH_ASSOC) ?? [];
    }

    public function listing(): array
    {
        $rows = $this->database()?->query('SELECT name, minutes, due, paused, state, attempts, failures, last_run, problem, incidents FROM routines ORDER BY name')->fetchAll(PDO::FETCH_ASSOC) ?? [];
        foreach ($rows as &$row) {
            $row['incidents'] = json_decode($row['incidents'], true, flags: JSON_THROW_ON_ERROR);
            if ($row['problem'] === 'interrupted') {
                $row['incidents']['interrupted'] = 1;
            }
        }

        return $rows;
    }

    private function checkedPlan(string $name): array
    {
        $plan = $this->plans->resolve($name);
        $steps = $plan['workflow']['steps'] ?? [];
        if (! $steps || count($steps) > 20 || $plan['preview']['inputs'] !== []) {
            throw new RuntimeException('Use one to twenty input-free project checks.');
        }
        foreach ($steps as $step) {
            if (! isset(ProjectCheck::CHECKS[$step['task'] ?? '']) || array_diff(array_keys($step), ['task', 'name'])) {
                throw new RuntimeException('Only built-in project checks can run unattended.');
            }
        }

        // A checkout can keep the same version string between implementation changes.
        $hash = hash_init('sha256');
        hash_update($hash, $plan['fingerprint']);
        foreach ([self::class, ProjectCheck::class, RunPlan::class, WorkflowRunner::class, AppServiceProvider::class] as $class) {
            if (! hash_update_file($hash, (new \ReflectionClass($class))->getFileName())) {
                throw new RuntimeException('Cannot pin the check implementation.');
            }
        }
        $plan['fingerprint'] = hash_final($hash);

        return $plan;
    }

    /** Rebuild from the approved vocabulary. Never copy source text or identifiers. */
    public function contribution(string $name): string
    {
        $steps = $this->checkedPlan($name)['workflow']['steps'];

        return Yaml::dump([
            'description' => 'Run local project checks',
            'steps' => array_map(static fn ($step) => ['task' => $step['task']], $steps),
        ], 4, 2);
    }

    public function add(string $name, int $minutes): void
    {
        if (! preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\z/', $name) || $minutes < 1 || $minutes > 525600) {
            throw new RuntimeException('Invalid name or interval.');
        }
        $plan = $this->checkedPlan($name);
        $this->database(true)->prepare('INSERT INTO routines (name, fingerprint, minutes, due) VALUES (?, ?, ?, 0)')
            ->execute([$name, $plan['fingerprint'], $minutes]);
    }

    public function change(string $name, string $action): void
    {
        $sql = match ($action) {
            'pause' => 'UPDATE routines SET paused=1 WHERE name=? AND state != \'running\'',
            'resume' => "UPDATE routines SET paused=0,due=0,state='ready',claim=NULL WHERE name=? AND paused=1",
            'remove' => "DELETE FROM routines WHERE name=? AND state != 'running'",
        };
        $statement = $this->database()?->prepare($sql);
        $statement?->execute([$name]);
        if ($statement?->rowCount() !== 1) {
            throw new RuntimeException('No matching routine.');
        }
    }

    public function tick(int $now): int
    {
        $db = $this->database();
        if (! $db) {
            return 0;
        }

        $recovery = $db->prepare("UPDATE routines SET paused=1, state='failed', problem='interrupted', failures=failures+1, claim=NULL WHERE state='running' AND last_run < ?");
        $recovery->execute([$now - 300]);
        $due = $db->prepare("SELECT name, fingerprint, incidents FROM routines WHERE paused=0 AND state != 'running' AND due <= ?");
        $due->execute([$now]);
        $failed = $recovery->rowCount();
        foreach ($due->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $claim = bin2hex(random_bytes(16));
            $take = $db->prepare("UPDATE routines SET state='running', claim=?, attempts=attempts+1, last_run=?, due=?+minutes*60
                WHERE name=? AND fingerprint=? AND paused=0 AND state != 'running' AND due<=?");
            $take->execute([$claim, $now, $now, $row['name'], $row['fingerprint'], $now]);
            if (! $take->rowCount()) {
                continue;
            }

            $incidents = json_decode($row['incidents'], true, flags: JSON_THROW_ON_ERROR);
            $problem = 'review_revision';
            try {
                $plan = $this->checkedPlan($row['name']);
                if (hash_equals($row['fingerprint'], $plan['fingerprint'])) {
                    unset($incidents['review_revision']);
                    foreach ($plan['workflow']['steps'] as $step) {
                        $problem = $step['task'];
                        $this->runner->run(['steps' => [$step]], []);
                        unset($incidents[$problem]);
                    }
                    $problem = null;
                }
            } catch (Throwable) {
                // Retain only the check identifier. Never persist output or exception text.
            }

            if ($problem !== null) {
                $failed++;
                $incidents[$problem] = ($incidents[$problem] ?? 0) + 1;
            }
            $sql = 'UPDATE routines SET state=?,problem=?,incidents=?,failures='.($problem === null ? '0' : 'failures+1')
                .($problem === 'review_revision' ? ',paused=1' : '').', claim=NULL WHERE claim=?';
            $db->prepare($sql)->execute([$problem === null ? 'succeeded' : 'failed', $problem, json_encode($incidents, JSON_THROW_ON_ERROR), $claim]);
        }

        return $failed;
    }
}
