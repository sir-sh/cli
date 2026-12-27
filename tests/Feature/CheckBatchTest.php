<?php

declare(strict_types=1);

use App\Services\Dashboard\CheckBatch;
use App\Services\Dashboard\Home;
use Illuminate\Filesystem\Filesystem;

beforeEach(function () {
    $this->dir = sys_get_temp_dir().'/sir-checks-'.bin2hex(random_bytes(6));
    mkdir($this->dir, 0700);
    $this->env = [];
    foreach (['HOME', 'SIR_GITHUB_BIN', 'SIR_GITHUB_REPO', 'SIR_APPLE_MAIL', 'SIR_DASHBOARD_EARNINGS_FILE'] as $name) {
        $this->env[$name] = getenv($name);
        putenv($name);
    }
    putenv('HOME='.$this->dir);
});

afterEach(function () {
    foreach ($this->env as $name => $old) {
        putenv($old === false ? $name : "$name=$old");
    }
    (new Filesystem)->deleteDirectory($this->dir);
});

it('loads the planner and rejects an invalid or repeated stage before any work', function () {
    expect(app(Home::class)->render('guard'))->toContain('plans.js', 'Launch plan', 'My checklists');
    foreach ([[], null, 'mail', ['project', 'project'], ['mail' => 'project'], [['mail']], ['project', 'issue-create']] as $bad) {
        expect(CheckBatch::valid($bad))->toBeFalse();
    }
    app(CheckBatch::class)->stream(['mail', 'draft'], fn () => throw new LogicException);
})->throws(InvalidArgumentException::class);

it('isolates unavailable sources from project, mail and local finance results', function () {
    $events = [];
    app(CheckBatch::class)->stream(['project', 'earnings', 'mail', 'builds'], function ($event) use (&$events) {
        $events[] = $event;

        return true;
    });
    $rows = array_column($events, null, 'id');
    expect($rows['project']['html'])->toContain('data-review=')
        ->and($rows['earnings']['earnings'])->toBeNull()
        ->and($rows['mail']['html'])->toContain('SIR_APPLE_MAIL')
        ->and($rows['builds']['html'])->toContain('SIR_GITHUB_BIN');
    $starts = [];
    app(CheckBatch::class)->stream(['project', 'mail'], function ($event) use (&$starts) {
        $starts[] = $event;

        return false;
    });
    expect($starts)->toBe([['started' => 'project']]);
});

it('runs isolated provider processes concurrently and stops outstanding reads on disconnect', function () {
    if (PHP_OS_FAMILY === 'Windows') {
        $this->markTestSkipped('POSIX provider stub');
    }
    // A sequential runner cannot finish the PR lookup before its deadline.
    $bin = $this->dir.'/provider';
    file_put_contents($bin, '#!'.PHP_BINARY."\n".<<<'PHP'
    <?php
    if (getenv('SIR_GITHUB_REPO') || getenv('SIR_DASHBOARD_KEY')) exit(2);
    if ($argv[1] === 'issue') {
        touch(__DIR__.'/ready');
        exit(3);
    }
    if ($argv[1] === 'pr') {
        for ($i = 0; $i < 200 && !is_file(__DIR__.'/ready'); $i++) usleep(10000);
        if (!is_file(__DIR__.'/ready')) exit(4);
        usleep(520000);
        echo '[{"title":"<private>","number":3}]';
    } else sleep(6);
    PHP);
    chmod($bin, 0700);
    putenv('SIR_GITHUB_BIN='.$bin);
    putenv('SIR_GITHUB_REPO=example/test');
    $events = [];
    $batch = app(CheckBatch::class);
    $batch->stream(['pulls', 'issues'], function ($event) use (&$events) {
        $events[] = $event;

        return true;
    });
    $rows = array_column($events, 'html', 'id');
    expect(array_keys($rows))->toBe(['issues', 'pulls'])
        ->and($rows['pulls'])->toContain('&lt;private&gt;')
        ->and($rows['issues'])->toContain('couldn’t reach')
        ->and(array_column($events, 'pulse'))->not->toBeEmpty();
    $batch->stream(['releases', 'mail'], fn ($event) => ! isset($event['id']));
    $batch->stream(['builds'], fn ($event) => ! isset($event['pulse']));
});
