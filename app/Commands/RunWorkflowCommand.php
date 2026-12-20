<?php

namespace App\Commands;

use App\Services\ConfigLoader;
use App\Services\Home\Routines;
use App\Services\LayerResolver;
use App\Services\Methods\MethodExecutor;
use App\Services\Methods\MethodRegistry;
use App\Services\Remote\RemoteExecutionException;
use App\Services\Remote\RemoteExecutorFactory;
use App\Services\Tasks\BuiltIn\GitHubQuotaTask;
use App\Services\Tasks\TaskRegistry;
use App\Services\Workflows\WorkflowInputs;
use App\Services\Workflows\WorkflowInspection;
use App\Services\Workflows\WorkflowLoader;
use App\Services\Workflows\WorkflowRunner;
use App\Services\Workflows\WorkflowSummary;
use LaravelZero\Framework\Commands\Command;
use Symfony\Component\Console\Input\ArgvInput;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Yaml\Yaml;

class RunWorkflowCommand extends Command
{
    protected $signature = 'run {workflow} {values?* : Workflow input values in declaration order}
                            {--input=* : Named workflow input as name=value}
                            {--dry-run : Show what would be executed}
                            {--json : Emit a local dry run as JSON}
                            {--yes : Skip confirmations}
                            {--non-interactive : Run without prompts}
                            {--remote= : Remote target URI (e.g., ssh://user@host, docker://image)}
                            {--remote-config= : Path to remote configuration YAML file}
                            {--follow : Stream remote output in real-time}
                            {--timeout= : Maximum execution time in seconds}';

    protected $description = 'Execute a workflow';

    public function handle(
        LayerResolver $layerResolver,
        ConfigLoader $configLoader,
        WorkflowLoader $workflowLoader,
        MethodRegistry $methodRegistry,
        TaskRegistry $taskRegistry,
        MethodExecutor $methodExecutor
    ): int {
        $workflowName = $this->argument('workflow');
        $dryRun = $this->option('dry-run');
        $remoteUri = $this->option('remote');
        $remoteConfigPath = $this->option('remote-config');
        $follow = $this->option('follow');

        if ($this->option('json')) {
            $data = match (true) {
                ! $dryRun => ['error' => 'dry_run_required'],
                $remoteUri !== null || $remoteConfigPath !== null || $follow => ['error' => 'remote_preview_unsupported'],
                default => (new WorkflowInspection($workflowLoader))->describe($workflowName, fn (array $workflow) => WorkflowInputs::resolve($workflow, $this->argument('values'), $this->option('input'))),
            };
            WorkflowSummary::write($this->output, $data);

            return isset($data['error']) ? self::FAILURE : self::SUCCESS;
        }

        // Handle remote execution if specified
        if ($remoteUri || $remoteConfigPath) {
            if ($dryRun) {
                $this->error('Dry run is available for local workflows only.');

                return self::FAILURE;
            }

            return $this->handleRemoteExecution(
                $workflowName,
                $workflowLoader,
                $remoteUri,
                $remoteConfigPath,
                $follow
            );
        }

        // Discover methods from packs
        $methodRegistry->discoverMethods();

        // Load workflow
        $workflow = $workflowLoader->load($workflowName);

        if (! $workflow) {
            $this->error("Workflow not found: {$workflowName}");

            return self::FAILURE;
        }

        // Grant access to the native confirmation dialog only for this direct CLI run.
        if (is_array($workflow['steps'] ?? null) && in_array('vault.github-quota', array_column($workflow['steps'], 'task'), true)
            && self::mayPromptForVault($this->input, defined('STDIN') && function_exists('stream_isatty') && stream_isatty(STDIN))) {
            $taskRegistry = clone $taskRegistry;
            $taskRegistry->register('vault.github-quota', GitHubQuotaTask::forWorkflow($workflow));
        }

        // Create workflow runner with output
        $workflowRunner = new WorkflowRunner(
            $methodRegistry,
            $methodExecutor,
            $taskRegistry,
            $this->output
        );

        $this->info("Running workflow: {$workflowName}");

        if (isset($workflow['_meta'])) {
            $this->line("  Location: {$workflow['_meta']['path']}");
        }

        if ($dryRun) {
            $this->warn("\n[DRY RUN MODE]");
        }

        $started = false;
        try {
            $inputs = $this->gatherInputs($workflow);
            $started = ! $dryRun;
            $report = $workflowRunner->run($workflow, $inputs, $dryRun);
            $outcome = $dryRun ? null : Routines::outcome($report['steps'], $workflow['steps'] ?? []);
            if ($outcome !== null) {
                app(Routines::class)->record('terminal', $workflowName, $outcome);
            }

            $this->newLine();
            if ($outcome === false) {
                $this->warn('Workflow finished with a reported step failure. Review the results.');
            } else {
                $this->info('✓ Workflow completed successfully');
            }

            return self::SUCCESS;
        } catch (\Throwable $e) {
            if ($started) {
                app(Routines::class)->record('terminal', $workflowName, false);
            }
            if (! ($e instanceof \Exception)) {
                throw $e;
            }
            $this->newLine();
            $this->error('✗ Workflow failed: '.$e->getMessage());
            $this->line('Resolve the error, then rerun the original command from the same directory.');

            return self::FAILURE;
        }
    }

    private static function mayPromptForVault(InputInterface $input, bool $terminal): bool
    {
        return $terminal && $input instanceof ArgvInput && $input->isInteractive()
            && ! $input->getOption('dry-run') && ! $input->getOption('yes') && ! $input->getOption('non-interactive');
    }

    private function gatherInputs(array $workflow): array
    {
        return WorkflowInputs::resolve($workflow, $this->argument('values'), $this->option('input'), function ($name, $def) {
            if ($name !== 'input' && $this->hasOption($name) && $this->option($name)) {
                return $this->option($name);
            }

            if (($def['required'] ?? false) && $this->input->isInteractive() && ! $this->option('non-interactive')) {
                return $this->ask($def['description'] ?? $name, $def['default'] ?? null);
            }

            return $def['default'] ?? null;
        });
    }

    private function handleRemoteExecution(
        string $workflowName,
        WorkflowLoader $workflowLoader,
        ?string $remoteUri,
        ?string $remoteConfigPath,
        bool $follow
    ): int {
        $this->info("Running workflow remotely: {$workflowName}");

        // Load workflow
        $workflow = $workflowLoader->load($workflowName);

        if (! $workflow) {
            $this->error("Workflow not found: {$workflowName}");

            return self::FAILURE;
        }

        try {
            $inputs = $this->gatherInputs($workflow);
            // Create executor factory
            $factory = new RemoteExecutorFactory;

            // Resolve executor from URI or config file
            if ($remoteConfigPath && file_exists($remoteConfigPath)) {
                $config = $this->loadRemoteConfig($remoteConfigPath);
                $remoteName = $remoteUri ?? 'default';
                if (! isset($config['remotes'][$remoteName])) {
                    $this->error("Remote '{$remoteName}' not found in config");

                    return self::FAILURE;
                }
                $executor = $factory->fromConfig($remoteName, $config['remotes'][$remoteName]);
            } elseif ($remoteUri) {
                $executor = $factory->fromUri($remoteUri);
            } else {
                $this->error('Either --remote or --remote-config must be specified');

                return self::FAILURE;
            }

            // Check availability
            if (! $executor->isAvailable()) {
                $this->error("Remote executor is not available: {$executor->getType()}");

                return self::FAILURE;
            }

            $this->info("Using remote: {$executor->getType()}");

            // Execute remotely
            $result = $executor->execute($workflow, $inputs);

            // Display results
            if ($result['success'] ?? false) {
                $this->newLine();
                $this->info('✓ Remote workflow completed successfully');

                return self::SUCCESS;
            } else {
                $this->newLine();
                $this->error('✗ Remote workflow failed: '.($result['output'] ?? 'Unknown error'));

                return self::FAILURE;
            }
        } catch (RemoteExecutionException $e) {
            $this->error('Remote execution failed: '.$e->getMessage());

            return self::FAILURE;
        } catch (\Exception $e) {
            $this->error('Failed to execute remotely: '.$e->getMessage());

            return self::FAILURE;
        }
    }

    private function loadRemoteConfig(string $path): array
    {
        $content = file_get_contents($path);
        $parsed = Yaml::parse($content);

        return is_array($parsed) ? $parsed : [];
    }
}
