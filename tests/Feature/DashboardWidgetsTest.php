<?php

declare(strict_types=1);

use App\Services\Dashboard\DashboardWidgets;
use App\Services\Dashboard\Home;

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
