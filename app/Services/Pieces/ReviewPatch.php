<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use Fiber;
use RuntimeException;
use Symfony\Component\Process\Process;

/** Capture a bounded text snapshot without staging, copying or applying the agent's files. */
final class ReviewPatch
{
    private const LIMIT = 16384;

    public function __construct(private string $tree, private array $env, private bool $paired) {}

    /** Only for a newly created detached worktree at the approved base. */
    public function restore(string $head, string $patch): void
    {
        try {
            $this->git(['apply', '--whitespace=nowarn', '-'], 0, $patch);
            if ($this->capture($head) === $patch) {
                return;
            }
        } catch (\Throwable) {
            // An unsupported or incomplete restoration must never start the editor.
        }
        throw new RuntimeException('Could not reproduce the reviewed diff. No correction was sent. Check the local agent worktrees.');
    }

    public function capture(string $head): string
    {
        $diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames',
            '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '--unified=3'];
        $patch = $this->git([...$diff, '--ignore-submodules=none', '--submodule=short', $head, '--']);
        $others = $this->git(['ls-files', '--others', '--exclude-standard', '-z']);
        $files = $others === '' ? [] : explode("\0", rtrim($others, "\0"));
        if (count($files) + preg_match_all('/^new file mode /m', $patch) > 12) {
            throw new RuntimeException('Too many new files.');
        }
        foreach ($files as $name) {
            $file = $this->tree.'/'.$name;
            clearstatcache(true);
            // Git interprets a literal dash as stdin, even after the option separator.
            if ($name === '-' || ! is_file($file) || realpath($file) !== realpath($this->tree).'/'.$name
                || stat($file)['nlink'] !== 1 || filesize($file) > self::LIMIT
                || preg_match('/[\x00-\x1f\x7f]/', $name)) {
                throw new RuntimeException('Unsupported new file.');
            }
            $patch .= $this->git([...$diff, '--no-index', '--', '/dev/null', $name], 1);
            if (strlen($patch) > self::LIMIT) {
                throw new RuntimeException('Patch too large.');
            }
        }
        if ($patch === '' || ! mb_check_encoding($patch, 'UTF-8')
            || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|[\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', $patch)
            // An unchanged gitlink with local edits can omit the index and mode lines.
            || preg_match('/^[+-]Subproject commit [a-f0-9]{40,64}(?:-dirty)?$/m', $patch)
            || preg_match('/^(?:Binary files |GIT binary patch|(?:new|deleted) file mode (?:120|160)|(?:new|old) mode (?:120|160)|index .* (?:120000|160000)$)/m', $patch)) {
            throw new RuntimeException('No supported text diff.');
        }

        // Applying a staged addition leaves it untracked. Keep the order
        // independent of index state without changing any file's diff.
        $sections = preg_split('/^(?=diff --git )/m', $patch, -1, PREG_SPLIT_NO_EMPTY);
        sort($sections, SORT_STRING);

        return implode('', $sections);
    }

    private function git(array $args, int $expected = 0, ?string $input = null): string
    {
        $process = new Process(['git', '-c', 'core.hooksPath=/dev/null', ...$args], $this->tree, $this->env, $input, 5);
        $process->start();
        try {
            while ($process->isRunning()) {
                $process->checkTimeout();
                if (strlen($process->getOutput()) + strlen($process->getErrorOutput()) > self::LIMIT) {
                    throw new RuntimeException('Patch too large.');
                }
                if ($this->paired) {
                    if (Fiber::suspend() === false) {
                        throw new RuntimeException('Stopped.');
                    }
                } else {
                    usleep(10000);
                }
            }
            $output = $process->getOutput();
            if ($process->getExitCode() !== $expected || $process->getErrorOutput() !== '' || strlen($output) > self::LIMIT) {
                throw new RuntimeException('Cannot capture the complete patch.');
            }

            return $output;
        } finally {
            if ($process->isRunning()) {
                $process->stop(0);
            }
        }
    }
}
