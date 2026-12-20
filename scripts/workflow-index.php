<?php

// Run from the CLI checkout with a clean copy of sir-sh/workflows at the intended revision.
use App\Services\Home\ProjectCheck;
use Symfony\Component\Process\Process;
use Symfony\Component\Yaml\Yaml;

require __DIR__.'/../vendor/autoload.php';

$root = realpath($argv[1] ?? '');
$git = static fn (...$args) => trim((new Process(['git', ...$args], $root))->mustRun()->getOutput());
if (! $root || ! is_dir($root.'/workflows') || $git('status', '--porcelain') !== '') {
    throw new RuntimeException('Supply a clean registry checkout.');
}
$entries = [];
$checks = [];
foreach (glob($root.'/workflows/*/*.y{a,}ml', GLOB_BRACE) as $path) {
    $id = pathinfo($path, PATHINFO_FILENAME);
    if (! preg_match('/^[a-zA-Z0-9_-]+$/D', $id) || isset($entries[$id])) {
        throw new RuntimeException('Invalid or duplicate name.');
    }
    $definition = Yaml::parseFile($path);
    $entries[$id] = $definition['description'];
    $tasks = [];
    foreach ($definition['steps'] ?? [] as $step) {
        if (! isset(ProjectCheck::CHECKS[$step['task'] ?? '']) || array_diff(array_keys($step), ['task', 'name'])) {
            continue 2;
        }
        $tasks[] = $step['task'];
    }
    if ($tasks && empty($definition['inputs'])) {
        $checks[$id] = $tasks;
    }
}
ksort($entries);
if (! $entries) {
    throw new RuntimeException('No workflow metadata.');
}
file_put_contents(__DIR__.'/../resources/workflow-index.json', json_encode(['revision' => $git('rev-parse', 'HEAD'), 'entries' => $entries, 'checks' => $checks], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
