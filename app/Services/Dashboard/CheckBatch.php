<?php

declare(strict_types=1);

namespace App\Services\Dashboard;

use Closure;
use Fiber;
use Symfony\Component\Process\Process;

/** One authenticated stream, even on the single-worker dashboard server. */
final class CheckBatch extends LocalAssistant
{
    private const QUERIES = [
        'pulls' => 'Check GitHub pull requests',
        'issues' => 'Check GitHub issues',
        'builds' => 'Check GitHub Actions',
        'releases' => 'Check GitHub releases',
        'calendar' => 'Check my calendar today',
        'tomorrow' => 'Check my calendar tomorrow',
        'mail' => 'Check my inbox',
        'reminders' => 'Check my reminders',
    ];

    public function __construct(private Operations $operations) {}

    /** Validate the entire stage before opening even the first account. */
    public static function valid(mixed $ids): bool
    {
        return is_array($ids) && array_is_list($ids) && count($ids) >= 1 && count($ids) <= 10
            && ! array_filter($ids, static fn ($id) => ! is_string($id) ||
                (! isset(self::QUERIES[$id]) && ! in_array($id, ['project', 'earnings'], true)))
            && count(array_unique($ids)) === count($ids);
    }

    protected function execute(Process $process): bool
    {
        $process->start();

        return Fiber::suspend($process);
    }

    private function read(string $id): array
    {
        if ($id === 'project') {
            return ['html' => $this->operations->report('team')[0]];
        }
        if ($id === 'earnings') {
            return ['earnings' => DashboardWidgets::earnings(getenv('SIR_DASHBOARD_EARNINGS_FILE'))];
        }

        return ['html' => (new Connections($this))->lookup(self::QUERIES[$id])];
    }

    /** Yield only at the subprocess boundary. Reuse normal provider validation and escaping. */
    public function stream(array $ids, Closure $emit): void
    {
        if (! self::valid($ids)) {
            throw new \InvalidArgumentException('Choose distinct, supported checks.');
        }
        $pending = [];
        try {
            foreach ($ids as $id) {
                $task = new Fiber(fn () => $this->read($id));
                if (! $emit(['started' => $id])) {
                    return;
                }
                try {
                    $process = $task->start();
                } catch (\Throwable) {
                    $process = null;
                }
                $pending[$id] = [$task, $process];
            }

            $pulse = microtime(true);
            while ($pending) {
                foreach ($pending as $id => [$task, $process]) {
                    try {
                        if ($process) {
                            $process->checkTimeout();
                            if ($process->isRunning()) {
                                continue;
                            }
                            $task->resume($process->isSuccessful());
                        }
                        $result = $task->getReturn();
                    } catch (\Throwable) {
                        $result = ['error' => true];
                        $process?->stop(0);
                    }
                    unset($pending[$id]);
                    if (! $emit(['id' => $id] + $result)) {
                        return;
                    }
                }
                if (microtime(true) - $pulse >= 0.4) {
                    if (! $emit(['pulse' => true])) {
                        return;
                    }
                    $pulse = microtime(true);
                }
                if ($pending) {
                    usleep(20000);
                }
            }
        } finally {
            foreach ($pending as [, $process]) {
                $process?->stop(0);
            }
        }
    }
}
