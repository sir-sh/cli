<?php

use App\Commands\RelayCommand;
use App\Services\Approvals\PendingRuns;
use App\Services\Approvals\RunPlan;
use App\Services\Dashboard\Dashboard;
use App\Services\Dashboard\DashboardWidgets;
use App\Services\Dashboard\Home;
use App\Services\Home\Briefing;
use App\Services\Home\Routines;
use App\Services\Methods\MethodExecutor;
use App\Services\Tasks\TaskRegistry;
use Illuminate\Filesystem\Filesystem;
use Symfony\Component\Console\Output\NullOutput;
use Symfony\Component\Process\Process;

beforeEach(function () {
    if (PHP_OS_FAMILY === 'Windows' || ! extension_loaded('pdo_sqlite')) {
        test()->markTestSkipped('Routines require a private POSIX profile and PDO SQLite.');
    }
    $this->root = sys_get_temp_dir().'/sir-routines-'.bin2hex(random_bytes(6));
    $this->homeEnv = getenv('HOME');
    $this->old = getcwd();
    mkdir($this->root.'/project/.sir/workflows', 0700, true);
    mkdir($this->root.'/home', 0700, true);
    putenv('HOME='.$this->root.'/home');
    chdir($this->root.'/project');
    file_put_contents('package.json', '{}');
    file_put_contents('yarn.lock', '');
    $this->path = '.sir/workflows/morning.yml';
    file_put_contents($this->path, "description: private-data\nsteps:\n  - name: private-label\n    task: project.manifests\n  - task: project.lockfiles\n");
    $this->queue = app(Routines::class);
});

afterEach(function () {
    if (isset($this->root)) {
        chdir($this->old);
        putenv($this->homeEnv === false ? 'HOME' : 'HOME='.$this->homeEnv);
        (new Filesystem)->deleteDirectory($this->root);
    }
});

it('runs 100 due intervals without a model, coalesces failures and clears them after a verified success', function () {
    $q = $this->queue;
    $q->add('morning', 1);
    $this->assertCount(1, $q->listing());
    for ($i = 1; $i <= 100; $i++) {
        expect($q->tick($i * 60))->toBe(0);
        $q->tick($i * 60 + 1);
    }
    expect($q->listing()[0])->toMatchArray(['attempts' => 100, 'state' => 'succeeded', 'failures' => 0]);
    unlink('yarn.lock');
    expect($q->tick(6060))->toBe(1)->and($q->tick(6120))->toBe(1);
    $snapshot = app(Briefing::class)->snapshot();
    expect($snapshot['attention'])->toBe([['kind' => 'routine', 'id' => 'morning', 'tag' => 'project.lockfiles', 'count' => 2]]);
    $view = app(Dashboard::class)->render('POST', '/ask', [], ['message' => 'Morning briefing'], 'csrf', '/test');
    expect($view)->toContain('project.lockfiles', 'morning', '× 2', 'Needs attention · 1', 'latest 50 project receipts')->not->toContain('private-label', 'private-data');

    file_put_contents('package-lock.json', '{}');
    expect($q->tick(6180))->toBe(0)->and(app(Briefing::class)->snapshot()['attention'])->toBe([]);
    $q->change('morning', 'pause');
    $q->tick(6240);
    expect($q->listing()[0]['attempts'])->toBe(103);
    $q->change('morning', 'resume');
    file_put_contents($this->path, "steps:\n  - shell: touch never\n");
    expect($q->tick(6300))->toBe(1)->and(file_exists('never'))->toBeFalse()
        ->and($q->listing()[0])->toMatchArray(['problem' => 'review_revision', 'paused' => 1]);
    $q->change('morning', 'remove');
    expect($q->listing())->toBe([]);
});

it('does not arm arbitrary code, inputs or nested options', function (string $yaml) {
    file_put_contents($this->path, $yaml);
    expect(fn () => $this->queue->add('morning', 60))->toThrow(RuntimeException::class)
        ->and(fn () => $this->queue->contribution('morning'))->toThrow(RuntimeException::class)
        ->and(file_exists('never'))->toBeFalse();
})->with(['steps: [{shell: "touch never"}]', 'steps: [{task: project.capacity, with: {path: secret}}]', 'inputs: {secret: {required: true}, }'."\n".'steps: [{task: project.capacity}]', 'steps: []']);

it('isolates work by project and drops all user strings from a contribution', function () {
    $q = $this->queue;
    $q->add('morning', 2);
    expect($q->contribution('morning'))->toContain('project.manifests', 'project.lockfiles')->not->toContain('private-data', 'private-label', 'morning');
    chdir('..');
    expect($q->listing())->toBe([]);
});

it('persists CLI schedules across restarts without duplicating a due run', function () {
    $cli = static function (...$args) {
        $p = new Process([PHP_BINARY, dirname(__DIR__, 2).'/application', 'routine', ...$args, '--json'], getcwd(), ['HOME' => getenv('HOME')]);
        $p->mustRun();

        return json_decode($p->getOutput(), true, flags: JSON_THROW_ON_ERROR);
    };
    expect($cli('add', 'morning')['routines'][0]['state'])->toBe('ready');
    expect($cli('tick')['routines'][0]['state'])->toBe('succeeded');
    expect($cli('tick')['routines'][0]['attempts'])->toBe(1);
    expect($cli('preview', 'morning')['preview'])->not->toContain('private-data');
});

it('holds interrupted work and never replays automatically', function () {
    $q = $this->queue;
    $q->add('morning', 1);
    $file = glob(getenv('HOME').'/.sir/routines/*.sqlite')[0];
    $db = new PDO('sqlite:'.$file);
    $db->exec("UPDATE routines SET state='running', claim='test', last_run=12");
    expect(fn () => $q->change('morning', 'remove'))->toThrow(RuntimeException::class);
    expect($q->tick(400))->toBe(1)->and($q->tick(401))->toBe(0);
    expect($q->listing()[0])->toMatchArray(['paused' => 1, 'attempts' => 0, 'problem' => 'interrupted']);
    $q->change('morning', 'remove');
    expect($q->listing())->toBe([]);
});

it('keeps an unresolved check visible when an earlier check fails', function () {
    $q = $this->queue;
    $q->add('morning', 1);
    unlink('yarn.lock');
    $q->tick(100);
    file_put_contents('package.json', '{');
    $q->tick(160);
    expect($q->listing()[0]['incidents'])->toBe(['project.lockfiles' => 1, 'project.manifests' => 1]);
    file_put_contents('package.json', '{}');
    $q->tick(220);
    expect($q->listing()[0]['incidents'])->toBe(['project.lockfiles' => 2]);
});

it('limits direct requests to their assigned handler and rejects named ticks', function () {
    $this->queue->add('morning', 1);
    $this->artisan('routine tick morning')->assertExitCode(1);
    expect($this->queue->listing()[0]['attempts'])->toBe(0);
    $home = app(Home::class);
    expect($home->render('csrf', '@catalog history'))->toContain('Try @catalog')
        ->and($home->render('csrf', 'draft morning'))->toContain('Installed workflows');
});

it('distinguishes an empty schedule from an unavailable profile', function () {
    expect($this->queue->tick(1))->toBe(0);
    expect(app(DashboardWidgets::class)->snapshot()['routines'])->toBe(0);
    putenv('HOME='.$this->root.'/missing');
    $snapshot = app(DashboardWidgets::class)->snapshot();
    expect($snapshot['routines'])->toBeNull()->and($snapshot['paused'])->toBeNull();
    expect(fn () => $this->queue->tick(2))->toThrow(RuntimeException::class)
        ->and(app(Briefing::class)->snapshot()['attention'][0]['tag'])->toBe('storage_unavailable');
});

it('routes direct catalog queries without reading operations or receipt data', function () {
    $pending = Mockery::mock(PendingRuns::class);
    $pending->shouldNotReceive('history', 'status');
    app()->instance(PendingRuns::class, $pending);
    $home = app(Home::class);
    expect($home->render('csrf', '@catalog find morning'))->toContain('preview?name=morning');
});

it('tracks terminal and relay incidents separately and clears only a successful source', function () {
    unlink('yarn.lock');
    $cli = static function (...$args) {
        $p = new Process([PHP_BINARY, dirname(__DIR__, 2).'/application', 'run', 'morning', '--non-interactive', ...$args], getcwd(), ['HOME' => getenv('HOME')]);

        return $p->run();
    };
    expect($cli())->toBe(1)->and($cli('--dry-run'))->toBe(0);
    $original = file_get_contents($this->path);
    file_put_contents($this->path, "steps:\n  - task: project.manifests\n    if: \"'main' == 'develop'\"\n");
    expect($cli())->toBe(0);
    file_put_contents($this->path, $original);
    $this->queue->record('relay', 'morning', false);
    $briefing = app(Briefing::class);
    expect(array_column($briefing->snapshot()['attention'], 'tag'))->toBe(['relay_failed', 'terminal_failed']);
    file_put_contents('yarn.lock', '');
    expect($cli())->toBe(0)->and(array_column($briefing->snapshot()['attention'], 'tag'))->toBe(['relay_failed']);
    $this->queue->record('relay', 'morning', true);
    expect($briefing->snapshot()['attention'])->toBeEmpty();
});

it('does not resolve failed incidents from empty or skipped loops', function () {
    $empty = ['success' => true, 'output' => ['loopResults' => [], 'successCount' => 0, 'failureCount' => 0]];
    $skipped = ['success' => true, 'output' => ['loopResults' => [['skipped' => true]], 'successCount' => 0, 'failureCount' => 0]];
    expect(Routines::outcome([]))->toBeNull()
        ->and(Routines::outcome([$empty, $skipped, ['skipped' => true]], [['forEach' => []], ['forEach' => [1]]]))->toBeNull()
        ->and(Routines::outcome([['index' => 1] + $empty], [1 => ['forEach' => []]]))->toBeNull()
        ->and(Routines::outcome([$empty], [['method' => 'ordinary']]))->toBeTrue()
        ->and(Routines::outcome([$empty, ['success' => true, 'output' => null]]))->toBeTrue()
        ->and(Routines::outcome([['success' => true, 'output' => ['failureCount' => 1]]]))->toBeFalse();
});

it('leaves no incident for a missing required argument', function () {
    file_put_contents($this->path, "inputs:\n  name: {required: true}\nsteps:\n  - task: project.manifests\n");
    $process = new Process([PHP_BINARY, dirname(__DIR__, 2).'/application', 'run', 'morning', '--non-interactive'], getcwd(), ['HOME' => getenv('HOME')]);
    expect($process->run())->toBe(1)->and($this->queue->followups())->toBe([]);
});

it('records runtime errors without storing exception text', function () {
    file_put_contents($this->path, "steps:\n  - task: files.write\n    with: {path: [invalid]}\n");
    $process = new Process([PHP_BINARY, dirname(__DIR__, 2).'/application', 'run', 'morning', '--non-interactive'], getcwd(), ['HOME' => getenv('HOME')]);
    expect($process->run())->not->toBe(0);
    expect($this->queue->followups())->toBe([['source' => 'terminal', 'workflow' => 'morning', 'occurrences' => 1]]);
});

it('records the outcome of an approved relay check and leaves skipped retries unresolved', function () {
    $command = Mockery::mock(RelayCommand::class)->makePartial();
    $command->shouldReceive('ask')->times(3)->andReturn('approve');
    (new ReflectionProperty($command, 'output'))->setValue($command, new NullOutput);
    $approval = new ReflectionMethod(RelayCommand::class, 'approve');
    $plans = app(RunPlan::class);
    $run = static function () use ($approval, $command, $plans) {
        $request = ['workflow_id' => 'morning', 'revision' => $plans->resolve('morning')['fingerprint'], 'expires' => time() + 60];

        return $approval->invoke($command, $request, $plans, app(MethodExecutor::class), app(TaskRegistry::class), fn () => true, function () {});
    };
    unlink('yarn.lock');
    expect($run())->toBe('failed')->and($this->queue->followups()[0]['source'])->toBe('relay');
    $original = file_get_contents($this->path);
    file_put_contents($this->path, "steps:\n  - task: project.manifests\n    if: \"'main' == 'develop'\"\n");
    expect($run())->toBe('succeeded')->and($this->queue->followups())->toHaveCount(1);
    file_put_contents($this->path, $original);
    file_put_contents('yarn.lock', '');
    expect($run())->toBe('succeeded')->and($this->queue->followups())->toBe([]);
});

it('projects only typed check categories and state flags into the worker plan', function () {
    $this->queue->add('morning', 5);
    unlink('yarn.lock');
    $this->queue->tick(time());
    $home = app(Home::class);
    $team = $home->render('csrf', 'Brief me');
    preg_match('/data-review="([^"]+)"/', $team, $plan);
    $teamInput = json_decode(html_entity_decode($plan[1]), true, flags: JSON_THROW_ON_ERROR);
    expect($teamInput['queue'])->toBe(['pending' => 0, 'active' => 0]);
    expect($home->render('csrf', 'Request summary'))
        ->toContain('0 pending approvals and 0 active requests', 'href="runs"')
        ->not->toContain('<h2>Routines</h2>')
        ->not->toContain('<h2>Needs attention</h2>')
        ->not->toContain('data-review=')
        ->not->toContain('private-label')
        ->not->toContain('private-data');
    expect($home->render('csrf', 'List routines'))
        ->toContain('<h2>Routines</h2>', '<b>morning</b>', 'every 5 min')
        ->not->toContain('<h2>Needs attention</h2>')
        ->not->toContain('<b>Operations</b>');
    expect($home->render('csrf', 'What needs attention?'))
        ->toContain('<h2>Needs attention</h2>', 'project.lockfiles × 1', '<strong>morning</strong>')
        ->not->toContain('<h2>Routines</h2>')
        ->not->toContain('<b>Operations</b>');
    $page = app(Home::class)->render('csrf', 'Review my project');
    expect($page)->toContain('data-review=', 'team.js')->not->toContain('private-label', 'private-data');
    preg_match('/data-review="([^"]+)"/', $page, $match);
    $input = json_decode(html_entity_decode($match[1]), true, flags: JSON_THROW_ON_ERROR);
    expect($input)->toBe([
        'issues' => [['tag' => 'project.lockfiles', 'count' => 1]],
        'schedules' => [['paused' => false, 'running' => false, 'due' => false]],
    ]);
    expect(app(Home::class)->render('csrf', '@operations review my project'))->not->toContain('data-review=');
});
