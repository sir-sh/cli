<?php

use App\Commands\RunWorkflowCommand;
use App\Services\Context;
use App\Services\Tasks\BuiltIn\GitHubQuotaTask;
use App\Services\Tasks\TaskRegistry;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Console\Input\ArgvInput;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Process\Process;
use Tests\TestCase;

uses(TestCase::class);

it('registers only a fixed argument-free quota operation', function () {
    $task = app(TaskRegistry::class)->get('vault.github-quota');
    expect($task)->toBeInstanceOf(GitHubQuotaTask::class)
        ->and($task->getMetadata()['effects'])->toBe(['network' => true, 'interactive' => true]);
    $fake = Mockery::mock(GitHubQuotaTask::class, [null])->makePartial()->shouldAllowMockingProtectedMethods();
    $fake->shouldNotReceive('query');
    expect(fn () => $fake->execute([], new Context))->toThrow(RuntimeException::class, 'Sir Vault requires a direct interactive terminal run.');
    expect(fn () => $fake->execute(['destination' => 'other'], new Context))->toThrow(RuntimeException::class);
});

it('passes only the two approved counters into the workflow', function () {
    $task = Mockery::mock(GitHubQuotaTask::class, [['file' => 'quota.yml', 'revision' => str_repeat('a', 64)]])->makePartial()->shouldAllowMockingProtectedMethods();
    $task->shouldReceive('query')->once()->andReturn('{"remaining":3,"limit":5,"extra":"private"}');
    expect($task->execute([], new Context))->toBe(['remaining' => 3, 'limit' => 5]);
});

it('returns a fixed failure without helper diagnostics', function (string $reply) {
    $task = Mockery::mock(GitHubQuotaTask::class, [['file' => 'quota.yml', 'revision' => str_repeat('a', 64)]])->makePartial()->shouldAllowMockingProtectedMethods();
    $stub = $task->shouldReceive('query')->once();
    if ($reply === '') {
        $stub->andThrow(new RuntimeException('private diagnostic'));
    } else {
        $stub->andReturn($reply);
    }
    expect(fn () => $task->execute([], new Context))->toThrow(RuntimeException::class, 'Quota unavailable. Check the local helper, Keychain and approval.');
})->with(['', '{"limit":3,"remaining":5}', '{"remaining":"private","limit":5}', 'private diagnostic']);

it('requires an interactive direct terminal even when automation inherits a tty', function () {
    $gate = new ReflectionMethod(RunWorkflowCommand::class, 'mayPromptForVault');
    $definition = (new RunWorkflowCommand)->getDefinition();
    $input = new ArgvInput(['sir', 'quota'], $definition);
    expect($gate->invoke(null, $input, true))->toBeTrue()
        ->and($gate->invoke(null, $input, false))->toBeFalse()
        ->and($gate->invoke(null, new ArrayInput(['workflow' => 'quota'], $definition), true))->toBeFalse();
    $input->setInteractive(false);
    expect($gate->invoke(null, $input, true))->toBeFalse();
    foreach (['--yes', '--non-interactive', '--dry-run'] as $flag) {
        $automated = new ArgvInput(['sir', 'quota', $flag], $definition);
        expect($gate->invoke(null, $automated, true))->toBeFalse();
    }
});

it('reports network and interaction, permits preview and refuses unattended runs', function () {
    $root = sys_get_temp_dir().'/sir-quota-'.bin2hex(random_bytes(6));
    mkdir($root.'/.sir/workflows', 0700, true);
    try {
        file_put_contents($root.'/.sir/workflows/quota.yml', "steps:\n  - task: vault.github-quota\n");
        $invoke = static function (...$args) use ($root) {
            $run = new Process([PHP_BINARY, dirname(__DIR__, 3).'/application', ...$args], $root, ['HOME' => $root, 'USERPROFILE' => $root]);
            $run->run();

            return $run;
        };
        $plan = $invoke('plan', 'quota');
        expect($plan->getOutput())->toContain('Interactive', 'Network access')
            ->and($invoke('run', 'quota', '--non-interactive', '--dry-run')->getExitCode())->toBe(0);
        $nested = new Process([PHP_BINARY, dirname(__DIR__, 3).'/application', 'agent', 'run', 'quota'], $root, ['HOME' => $root, 'USERPROFILE' => $root]);
        $nested->setInput("yes\n");
        $nested->run();
        expect($nested->getExitCode())->toBe(1);
        expect($nested->getOutput().$nested->getErrorOutput())->toContain('Sir Vault requires a direct interactive terminal run.');
        $yes = $invoke('run', 'quota', '--yes');
        expect($yes->getExitCode())->toBe(1)
            ->and($yes->getOutput().$yes->getErrorOutput())->toContain('Sir Vault requires a direct interactive terminal run.');
        $run = $invoke('run', 'quota', '--non-interactive');
        expect($run->getExitCode())->toBe(1)
            ->and($run->getOutput().$run->getErrorOutput())->toContain('Sir Vault requires a direct interactive terminal run.');
    } finally {
        (new Filesystem)->deleteDirectory($root);
    }
});

it('binds only a matching local definition on macOS and refuses other platforms', function () {
    $old = getcwd();
    $root = sys_get_temp_dir().'/sir-binding-'.bin2hex(random_bytes(6));
    mkdir($root.'/.sir/workflows', 0700, true);
    try {
        chdir($root);
        $source = getcwd().'/.sir/workflows/quota.yml';
        $yaml = "steps:\n  - task: vault.github-quota\n";
        file_put_contents($source, $yaml);
        $plan = ['steps' => [['task' => 'vault.github-quota']], '_meta' => ['path' => $source]];
        $binding = new ReflectionProperty(GitHubQuotaTask::class, 'binding');
        $task = GitHubQuotaTask::forWorkflow($plan);
        if (PHP_OS_FAMILY !== 'Darwin') {
            expect($binding->getValue($task))->toBeNull();
            expect(fn () => $task->execute([], new Context))->toThrow(RuntimeException::class, 'Only macOS is supported.');

            return;
        }
        expect($binding->getValue($task))->toBe(['file' => 'quota.yml', 'revision' => hash('sha256', $yaml)]);
        $differentProject = $plan;
        $differentProject['_meta']['path'] = dirname($root).'/elsewhere/.sir/workflows/quota.yml';
        expect($binding->getValue(GitHubQuotaTask::forWorkflow($differentProject)))->toBeNull();
        file_put_contents($source, "steps: []\n");
        expect($binding->getValue(GitHubQuotaTask::forWorkflow($plan)))->toBeNull();
        unlink($source);
        file_put_contents($root.'/other.yml', $yaml);
        symlink($root.'/other.yml', $source);
        clearstatcache(true);
        expect($binding->getValue(GitHubQuotaTask::forWorkflow($plan)))->toBeNull();
    } finally {
        chdir($old);
        (new Filesystem)->deleteDirectory($root);
    }
});
