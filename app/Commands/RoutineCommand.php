<?php

namespace App\Commands;

use App\Services\Home\RegistryIndex;
use App\Services\Home\Routines;
use App\Services\Workflows\WorkflowSummary;
use LaravelZero\Framework\Commands\Command;
use Throwable;

class RoutineCommand extends Command
{
    protected $signature = 'routine {action=list : list, add, pause, resume, remove, preview or tick} {name?} {--every=60 : Interval in minutes} {--json}';

    protected $description = 'Manage recurring, input-free local project checks (requires PDO SQLite)';

    public function handle(Routines $routines): int
    {
        $action = $this->argument('action');
        $name = $this->argument('name');
        $failed = 0;
        try {
            if (in_array($action, ['list', 'tick'], true) && $name !== null) {
                throw new \InvalidArgumentException;
            }
            if ($action === 'preview') {
                $yaml = $routines->contribution($name);
                WorkflowSummary::write($this->output, ['preview' => $yaml, 'next' => RegistryIndex::compare($yaml)]);

                return self::SUCCESS;
            }
            match ($action) {
                'list' => null,
                'add' => $routines->add($name, filter_var($this->option('every'), FILTER_VALIDATE_INT) ?: 0),
                'pause','resume','remove' => $routines->change($name, $action),
                'tick' => $failed = $routines->tick(time()),
                default => throw new \InvalidArgumentException,
            };
            $rows = $routines->listing();
        } catch (Throwable) {
            $message = 'Check the action, workflow name, interval, PDO SQLite and private profile. Add accepts only new, input-free project checks.';
            if ($this->option('json')) {
                WorkflowSummary::write($this->output, ['error' => 'routine_unavailable']);
            } else {
                $this->error($message);
            }

            return self::FAILURE;
        }
        if ($this->option('json')) {
            WorkflowSummary::write($this->output, ['routines' => $rows, 'failedThisTick' => $failed]);
        } else {
            $this->table(['Workflow', 'Minutes', 'Due (UTC)', 'Status', 'Runs', 'Failures', 'Attention'], array_map(fn ($r) => [
                $r['name'], $r['minutes'], $r['due'] ? gmdate('Y-m-d H:i', $r['due']) : 'Next tick', $r['paused'] ? 'Paused' : $r['state'], $r['attempts'], $r['failures'], $r['problem'],
            ], $rows));
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
