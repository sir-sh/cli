<?php

use App\Services\Home\RegistryIndex;

it('matches only relevant bundled registry metadata offline', function () {
    expect(RegistryIndex::matches('release notes'))->toHaveKey('release-notes')
        ->and(RegistryIndex::matches('not-an-available-workflow'))->toBe([]);
});

it('compares check sequences without uploading them', function () {
    $yaml = 'steps: [{task: project.manifests}, {task: project.lockfiles}, {task: project.capacity}]';
    expect(RegistryIndex::compare($yaml))->toContain('Same checks as project-briefing')
        ->and(RegistryIndex::compare('steps: [{task: project.capacity}]'))->toContain('Compare changes with project-briefing');
});
