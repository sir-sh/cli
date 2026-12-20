<?php

namespace App\Services\Tasks\BuiltIn;

use App\Services\Context;
use App\Services\Tasks\TaskInterface;
use RuntimeException;
use Symfony\Component\Process\Process;
use Throwable;

/** An opt-in, single-purpose native connector. No credential lookup in PHP. */
class GitHubQuotaTask implements TaskInterface
{
    public function __construct(private bool $interactive = false) {}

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
        if (! $this->interactive) {
            throw new RuntimeException('Sir Vault requires a direct interactive terminal run.');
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
        $process = new Process([$program, 'quota'], getcwd(), $environment, null, 60);
        if ($process->run() !== 0) {
            throw new RuntimeException;
        }

        return $process->getOutput();
    }
}
