<?php

use App\Services\Context;
use App\Services\Tasks\BuiltIn\GitHubQuotaTask;
use App\Services\Tasks\TaskRegistry;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Process\Process;
use Tests\TestCase;

uses(TestCase::class);

it('registers only a fixed argument-free quota operation', function () {
    $task = app(TaskRegistry::class)->get('vault.github-quota');
    expect($task)->toBeInstanceOf(GitHubQuotaTask::class)
        ->and($task->getMetadata()['effects'])->toBe(['network' => true, 'interactive' => true]);
    $fake = Mockery::mock(GitHubQuotaTask::class, [false])->makePartial()->shouldAllowMockingProtectedMethods();
    $fake->shouldNotReceive('query');
    expect(fn () => $fake->execute([], new Context))->toThrow(RuntimeException::class, 'Sir Vault requires a direct interactive terminal run.');
    expect(fn () => $fake->execute(['destination' => 'other'], new Context))->toThrow(RuntimeException::class);
});

it('passes only the two approved counters into the workflow', function () {
    $task = Mockery::mock(GitHubQuotaTask::class, [true])->makePartial()->shouldAllowMockingProtectedMethods();
    $task->shouldReceive('query')->once()->andReturn('{"remaining":3,"limit":5,"extra":"private"}');
    expect($task->execute([], new Context))->toBe(['remaining' => 3, 'limit' => 5]);
});

it('returns a fixed failure without helper diagnostics', function (string $reply) {
    $task = Mockery::mock(GitHubQuotaTask::class, [true])->makePartial()->shouldAllowMockingProtectedMethods();
    $stub = $task->shouldReceive('query')->once();
    if ($reply === '') {
        $stub->andThrow(new RuntimeException('private diagnostic'));
    } else {
        $stub->andReturn($reply);
    }
    expect(fn () => $task->execute([], new Context))->toThrow(RuntimeException::class, 'Quota unavailable. Check the local helper, Keychain and approval.');
})->with(['', '{"limit":3,"remaining":5}', '{"remaining":"private","limit":5}', 'private diagnostic']);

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
        expect($nested->getOutput().$nested->getErrorOutput())->toContain('Sir Vault requires a direct interactive terminal run.');
        $run = $invoke('run', 'quota', '--non-interactive');
        expect($run->getExitCode())->toBe(1)
            ->and($run->getOutput().$run->getErrorOutput())->toContain('Sir Vault requires a direct interactive terminal run.');
    } finally {
        (new Filesystem)->deleteDirectory($root);
    }
});
