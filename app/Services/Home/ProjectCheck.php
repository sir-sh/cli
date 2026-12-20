<?php

namespace App\Services\Home;

use App\Services\Context;
use App\Services\Tasks\TaskInterface;
use RuntimeException;

/** Closed set of local checks. No shell, model, input interpolation or network. */
final class ProjectCheck implements TaskInterface
{
    public const CHECKS = [
        'project.manifests' => 'Validate root package.json and composer.json when present',
        'project.capacity' => 'Check for at least 1 GiB free on the project volume',
        'project.lockfiles' => 'Check for a matching lockfile for each recognized root manifest',
    ];

    public function __construct(private string $name) {}

    public function getMetadata(): array
    {
        return ['name' => $this->name, 'description' => self::CHECKS[$this->name], 'args' => [], 'effects' => []];
    }

    public function execute(array $args, Context $context): array
    {
        if ($args !== []) {
            throw new RuntimeException('Project checks take no arguments.');
        }
        if ($this->name === 'project.capacity') {
            if (@disk_free_space('.') < 1073741824) {
                throw new RuntimeException('Unable to verify 1 GiB free on the project volume.');
            }

            return ['success' => true];
        }

        $count = 0;
        foreach (['composer.json' => ['composer.lock'], 'package.json' => ['package-lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'bun.lockb', 'yarn.lock', 'pnpm-lock.yaml']] as $file => $locks) {
            clearstatcache(true, $file);
            if (is_link($file)) {
                throw new RuntimeException("Cannot check a linked $file.");
            }
            if (! file_exists($file)) {
                continue;
            }
            $count++;
            if (! is_file($file)) {
                throw new RuntimeException("Expected a regular $file.");
            }
            if ($this->name === 'project.lockfiles') {
                if (! array_filter($locks, static fn ($path) => ! is_link($path) && is_file($path))) {
                    throw new RuntimeException("Missing root lockfile for $file.");
                }

                continue;
            }
            $raw = @file_get_contents($file, false, null, 0, 1048577);
            if ($raw === false || strlen($raw) > 1048576 || ! is_object(json_decode($raw))) {
                throw new RuntimeException("Expected a readable JSON object of at most 1 MiB in $file.");
            }
        }

        if ($count === 0) {
            throw new RuntimeException('No supported root manifest found.');
        }

        return ['success' => true, 'checked' => $count];
    }
}
