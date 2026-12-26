<?php

declare(strict_types=1);

use App\Services\Dashboard\DashboardWidgets;
use App\Services\Dashboard\Home;
use App\Services\Home\Routines;
use Illuminate\Filesystem\Filesystem;

it('loads the adaptive workspace alongside the existing accessible conversation', function () {
    expect(app(Home::class)->render('guard'))->toContain('presence.js', 'workspace.js', 'id="thread"', 'id="sir-message"', 'value="guard"', 'data-workspace');
});

it('limits earnings input to two seven day series, independent of other file contents', function () {
    $file = tempnam(sys_get_temp_dir(), 'sir-widget');
    $days = [1, 2, 3, 4, 5, 6, 7];
    try {
        expect(DashboardWidgets::earnings(false))->toBeNull();
        file_put_contents($file, json_encode(['week' => $days, 'previous' => $days, 'extra' => 'private']));
        expect(DashboardWidgets::earnings($file))->toBe(['week' => $days, 'previous' => $days, 'sample' => false]);
        foreach (['{', '[]', str_repeat(' ', 5000), '{"week":"secret"}', '{"week":[1,2,3,4,5,6,7],"previous":[0,0,0,0,0,0,"0"]}'] as $bad) {
            file_put_contents($file, $bad);
            expect(DashboardWidgets::earnings($file))->toBeNull();
        }
    } finally {
        unlink($file);
    }
});

it('counts only actionable routines without sharing names with the proactive card', function () {
    $before = getenv('HOME');
    $dir = sys_get_temp_dir().'/sir-brief-'.bin2hex(random_bytes(6));
    $cwd = getcwd();
    try {
        if (PHP_OS_FAMILY === 'Windows' || ! extension_loaded('pdo_sqlite')) {
            $this->markTestSkipped('Routines require a POSIX profile and SQLite');
        }
        mkdir($dir.'/.sir/workflows', 0700, true);
        chdir($dir);
        putenv('HOME='.$dir);
        file_put_contents('.sir/workflows/check.yml', "steps:\n  - task: project.manifests\n");
        $routines = app(Routines::class);
        $routines->add('check', 5);
        $widgets = app(DashboardWidgets::class);
        expect($widgets->snapshot()['due'])->toBe(1);
        $routines->change('check', 'pause');
        expect($widgets->snapshot()['due'])->toBe(0);
        putenv('HOME='.$dir.'/missing');
        expect($widgets->snapshot()['due'])->toBeNull();
    } finally {
        chdir($cwd);
        putenv($before === false ? 'HOME' : 'HOME='.$before);
        (new Filesystem)->deleteDirectory($dir);
    }
});
