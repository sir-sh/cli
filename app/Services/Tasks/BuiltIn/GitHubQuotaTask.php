<?php

namespace App\Services\Tasks\BuiltIn;

use App\Services\Context;
use App\Services\Tasks\TaskInterface;
use RuntimeException;
use Symfony\Component\Process\Process;
use Symfony\Component\Yaml\Yaml;
use Throwable;

/** An opt-in, single-purpose native connector. No credential lookup in PHP. */
class GitHubQuotaTask implements TaskInterface
{
    public function __construct(private ?array $binding = null) {}

    public static function forWorkflow(array $workflow): self
    {
        // Only the macOS broker can approve a binding. Other platforms must
        // never read a definition on the broker's behalf.
        if (PHP_OS_FAMILY !== 'Darwin') {
            return new self;
        }
        $path = $workflow['_meta']['path'] ?? '';
        if (! is_string($path) || ! preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}\.ya?ml\z/', basename($path))) {
            return new self;
        }
        $expected = getcwd().'/.sir/workflows/'.basename($path);
        if ($path !== $expected || realpath($path) !== $expected || is_link($path) || ! is_file($path)) {
            return new self;
        }
        try {
            $bytes = @file_get_contents($path, false, null, 0, 1048577);
            if ($bytes === false || strlen($bytes) > 1048576) {
                return new self;
            }
            $definition = Yaml::parse($bytes);
            $definition['_meta'] = $workflow['_meta'];
            if ($definition === $workflow) {
                return new self(['file' => basename($path), 'revision' => hash('sha256', $bytes)]);
            }
        } catch (Throwable) {
            // A changed definition is never eligible for a capability.
        }

        return new self;
    }

    public function getMetadata(): array
    {
        return [
            'name' => 'vault.github-quota',
            'description' => 'Ask locally to read GitHub REST quota for this project on macOS',
            'args' => [],
            'effects' => ['network' => true, 'interactive' => true],
        ];
    }

    public function execute(array $args, Context $context): array
    {
        if ($args !== []) {
            throw new RuntimeException('The quota capability does not accept arguments.');
        }
        if (! $this->binding) {
            throw new RuntimeException('Sir Vault requires a direct interactive terminal run. Only macOS is supported.');
        }
        try {
            $result = json_decode($this->query(), true, 3, JSON_THROW_ON_ERROR);
            $remaining = $result['remaining'] ?? null;
            $limit = $result['limit'] ?? null;
            if (is_int($remaining) && is_int($limit) && $remaining >= 0 && $remaining <= $limit && $limit <= 100000000) {
                return ['remaining' => $remaining, 'limit' => $limit];
            }
        } catch (Throwable) {
            // Never propagate provider errors, child diagnostics or process metadata.
        }
        throw new RuntimeException('Quota unavailable. Check the local helper, Keychain and approval.');
    }

    protected function query(): string
    {
        $program = dirname(__DIR__, 4).'/vault/.build/release/SirVault';
        if (PHP_OS_FAMILY !== 'Darwin' || ! is_file($program) || ! is_executable($program)) {
            throw new RuntimeException;
        }

        // Do not forward workflow variables or provider configuration to the helper.
        $environment = array_fill_keys(array_keys(getenv() + $_ENV + $_SERVER), false);
        $environment['PATH'] = '/usr/bin:/bin';
        $process = new Process([$program, 'quota'], getcwd(), $environment, json_encode($this->binding, JSON_THROW_ON_ERROR), 60);
        if ($process->run() !== 0) {
            throw new RuntimeException;
        }

        return $process->getOutput();
    }
}
