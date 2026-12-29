<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use App\Services\Home\RegistryIndex;
use RuntimeException;
use Symfony\Component\Process\Process;

/** Local previews are version-bound. Only the two explicit publication commands can write to GitHub. */
class AssignmentDelivery extends Publisher
{
    private const CHECK = 'git diff --cached --check · php -n -l and node --check on changed PHP and JavaScript files';

    public function __construct(private array $env) {}

    private function git(array $args, ?string $cwd = null, ?string $input = null): string
    {
        $p = new Process(['git', '-c', 'core.hooksPath=/dev/null', ...$args], $cwd, $this->env, $input, 20);
        if ($p->run() !== 0) {
            throw new RuntimeException('Cannot prepare the isolated revision. Check the Git worktree and origin.');
        }

        return $p->getOutput();
    }

    private function repo(): string
    {
        $origin = trim($this->git(['remote', 'get-url', 'origin']));
        if (! AssignmentStore::safe($origin) || ! preg_match('~\A(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([a-zA-Z0-9-]+/[\w.-]+?)(?:\.git)?/?\z~', $origin, $matches)
            || in_array(basename($matches[1]), ['.', '..'], true)) {
            throw new RuntimeException('Use a GitHub origin for this assignment.');
        }

        return $matches[1];
    }

    public function issue(string $number): array
    {
        if (! preg_match('/\A[1-9]\d{0,9}\z/', $number)) {
            throw new RuntimeException('Choose an issue number from this project.');
        }
        $repo = $this->repo();
        $issue = $this->api('GET', "repos/$repo/issues/$number");
        if (isset($issue['pull_request']) || ($issue['number'] ?? null) !== (int) $number || ! isset($issue['title'])) {
            throw new RuntimeException('Expected an issue, not a pull request.');
        }
        $title = $issue['title'];
        $matches = [];
        foreach (array_unique(preg_split('/[^a-z0-9]+/', strtolower($title))) as $word) {
            if (strlen($word) >= 3 && ! in_array($word, ['the', 'for', 'and', 'with'], true)) {
                $matches += RegistryIndex::matches($word);
            }
        }

        return ['source' => $repo.'#'.$number, 'title' => $title, 'body' => mb_substr((string) ($issue['body'] ?? ''), 0, 4000),
            'workflows' => array_slice(array_keys($matches), 0, 5)];
    }

    private function sign(array $data): string
    {
        $key = getenv('SIR_DASHBOARD_KEY');
        if (! $key) {
            throw new RuntimeException('Start the dashboard to approve delivery.');
        }

        return hash_hmac('sha256', 'delivery:'.json_encode($data, JSON_THROW_ON_ERROR), $key);
    }

    private function isolated(array $row, string $patch, callable $run): mixed
    {
        $cwd = realpath(getenv('HOME')).'/.sir/agent-runs/check-'.bin2hex(random_bytes(12));
        $this->git(['worktree', 'add', '--detach', $cwd, $row['head']]);
        try {
            (new ReviewPatch($cwd, [...$this->env, 'LC_ALL' => 'C'], false))->restore($row['head'], $patch);
            $this->git(['apply', '--cached', '--whitespace=nowarn', '-'], $cwd, $patch);
            $tree = trim($this->git(['write-tree'], $cwd));

            return $run($cwd, $tree);
        } finally {
            $this->git(['worktree', 'remove', '--force', $cwd]);
        }
    }

    private function check(string $cwd, string $tree): array
    {
        $paths = explode("\0", rtrim($this->git(['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'], $cwd), "\0"));
        $checks = [['git', '-c', 'core.hooksPath=/dev/null', 'diff', '--no-ext-diff', '--cached', '--check']];
        foreach ($paths as $path) {
            $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
            if ($ext === 'php') {
                $checks[] = [PHP_BINARY, '-n', '-l', './'.$path];
            } elseif (in_array($ext, ['js', 'cjs', 'mjs'], true)) {
                $checks[] = ['node', '--check', './'.$path];
            }
        }
        $failed = [];
        foreach ($checks as $index => $cmd) {
            if ((new Process($cmd, $cwd, $this->env, null, 10))->run() !== 0) {
                // Persist a check label only. Local paths and diagnostic output can contain private text.
                $failed[] = match ($cmd[0]) {
                    'git' => 'git diff --check',
                    'node' => 'JavaScript syntax #'.$index,
                    default => 'PHP syntax #'.$index,
                };
            }
        }

        return ['tree' => $tree, 'failed' => $failed, 'count' => count($checks), 'at' => time(), 'modelCalls' => 0];
    }

    private function draft(array $row, array $input): array
    {
        $repo = in_array('origin', explode("\n", trim($this->git(['remote']))), true) ? $this->repo() : null;
        if ($repo === null && $input['action'] === 'publish') {
            throw new RuntimeException('Local preview only. Connect a GitHub origin and request a new preview.');
        }
        $target = $input['base'] ?? 'main';
        $title = trim($input['title'] ?? 'Review proposed changes');
        $body = trim($input['body'] ?? 'Please review the proposed changes.');
        if (! preg_match('~\A[A-Za-z0-9][A-Za-z0-9._/-]{0,99}\z~', $target) || str_contains($target, '..')
            || $title === '' || strlen($title) > 150 || strpbrk($title, "\r\n") !== false || strlen($body) > 6000
            || ! AssignmentStore::safe($target."\n".$title."\n".$body)) {
            throw new RuntimeException('Check your target, title and description. Keep credentials out of the PR.');
        }

        return ['repo' => $repo, 'base' => $target, 'head' => 'sir/assignment-'.$row['id'], 'title' => $title, 'body' => $body, 'draft' => true];
    }

    /** Push only the checked tree and its approved parent, with a create-only ref. */
    protected function publish(array $draft, array $row, string $cwd, string $tree, callable $claim): string
    {
        $repo = $draft['repo'];
        unset($draft['repo']);
        $ref = $this->api('GET', "repos/$repo/git/ref/heads/".$draft['base']);
        if (($ref['object']['sha'] ?? null) !== $row['head'] || $tree !== $row['check']['tree']) {
            throw new RuntimeException('Base or candidate changed. Inspect the remote before continuing.');
        }
        $commit = trim($this->git(['commit-tree', $tree, '-p', $row['head'], '-m', $draft['title']], $cwd));
        $branch = 'refs/heads/'.$draft['head'];
        $url = "https://github.com/$repo.git";
        if (trim($this->git(['ls-remote', '--get-url', $url], $cwd)) !== $url) {
            throw new RuntimeException('Unexpected Git URL mapping.');
        }
        $claim();
        $this->git(['push', '--no-follow-tags', '--force-with-lease='.$branch.':', $url, $commit.':'.$branch], $cwd);
        $pr = $this->api('POST', "repos/$repo/pulls", $draft);
        if (! is_int($pr['number'] ?? null)) {
            throw new RuntimeException('Check the branch on GitHub.');
        }

        return "https://github.com/$repo/pull/".$pr['number'];
    }

    public function handle(AssignmentStore $store, array $row, string $patch, array $input): array
    {
        $action = $input['action'];
        if (! in_array($row['state'], ['waiting', 'paused', 'completed', 'stopped', 'failed'], true) || isset($row['delivery'])) {
            throw new RuntimeException('Inspect this assignment locally before continuing.');
        }
        if ($action === 'resolve') {
            $key = $input['finding'] ?? '';
            if (! isset($row['findings'][$key])) {
                throw new RuntimeException('Choose a finding.');
            }
            $row['findings'][$key]['status'] = $row['findings'][$key]['status'] === 'open' ? 'resolved' : 'open';
            $store->save($row);

            return ['assignment' => AssignmentStore::summary($row)];
        }
        $draft = in_array($action, ['draft', 'publish'], true) ? $this->draft($row, $input) : null;
        $data = ['id' => $row['id'], 'version' => $row['version'], 'baseCommit' => $row['head'], 'digest' => $row['digest'],
            'patch' => $patch, 'commands' => self::CHECK, 'check' => $row['check'] ?? null, 'findings' => $row['findings'] ?? [], 'draft' => $draft];
        if (($row['next']['kind'] ?? null) === 'fix') {
            $data['correction'] = ['brief' => $row['brief'], 'feedback' => $row['feedback']];
        }
        if ($draft && (! isset($row['check']) || $row['check']['digest'] !== $row['digest'] || $row['check']['failed']
            || $row['state'] !== 'completed' || end($row['steps'])['verdict'] !== 'approved' || ! AssignmentStore::safe($patch))) {
            throw new RuntimeException('Require a clean check and an approved review on the current diff. Check for sensitive data.');
        }
        $signature = $this->sign($data);
        if (in_array($action, ['inspect', 'draft'], true)) {
            return $data + ['approval' => $signature];
        }
        if (! hash_equals($signature, $input['approval'] ?? '') || ! in_array($action, ['check', 'publish'], true)) {
            throw new RuntimeException('Review the exact revision and approve again.');
        }
        if ($action === 'check') {
            $row['check'] = $this->isolated($row, $patch, $this->check(...)) + ['digest' => $row['digest']];
            if (! $row['check']['failed']) {
                $row['passes'] = ($row['passes'] ?? 0) + 1;
            }
        } else {
            $claim = function () use (&$row, $store, $draft): void {
                $row['delivery'] = ['state' => 'unknown', 'branch' => $draft['head'], 'repo' => $draft['repo']];
                $store->save($row);
            };
            try {
                $url = $this->isolated($row, $patch, fn ($cwd, $tree) => $this->publish($draft, $row, $cwd, $tree, $claim));
            } catch (\Throwable $error) {
                if (! isset($row['delivery'])) {
                    throw $error;
                }
                throw new RuntimeException('Publication uncertain. Inspect the branch on GitHub. Sir will not retry.');
            }
            $row['delivery']['state'] = 'draft';
            $row['delivery']['url'] = $url;
        }
        $store->save($row);

        return ['assignment' => AssignmentStore::summary($row)];
    }
}
