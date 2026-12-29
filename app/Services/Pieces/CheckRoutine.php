<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use RuntimeException;

/** Export a closed template, never the assignment, local commands, parameters or configuration. */
class CheckRoutine extends Publisher
{
    private const NAME = 'verify-staged-revision';

    private const SOURCE = 'repos/sir-sh/workflows';

    private const FILE = 'workflows/verify-staged-revision/verify-staged-revision.yml';

    public const YAML = <<<'YAML'
description: Check staged whitespace and PHP and JavaScript syntax in a clean candidate checkout
inputs:
  base:
    type: string
    required: true
steps:
  - name: Verify the staged revision
    shell: |
      set -eu
      root=$(git rev-parse --show-toplevel)
      cd "$root"
      base=$(git rev-parse --verify --end-of-options {{shellQuote(base)}}'^{commit}')
      git diff --quiet --no-ext-diff
      git diff --cached --no-ext-diff --check "$base" --
      files=$(mktemp)
      trap 'rm -f -- "$files"' EXIT
      git diff --cached --no-renames --name-only --diff-filter=AMT -z "$base" -- > "$files"
      xargs -0 sh -ec '
        for file do
          test ! -L "./$file" || exit 1
          case "$file" in
            *.[pP][hH][pP]) php -n -l "./$file" ;;
            *.[jJ][sS]|*.[mMcC][jJ][sS]) node --check "./$file" ;;
          esac
        done
      ' check < "$files"
YAML;

    private function registry(string $content): string
    {
        $sha = $this->api('GET', self::SOURCE.'/git/ref/heads/main')['object']['sha'] ?? '';
        if (! preg_match('/\A[0-9a-f]{40}\z/', $sha)) {
            throw new RuntimeException('Cannot confirm registry revision.');
        }
        $tree = $this->api('GET', self::SOURCE.'/git/trees/'.$sha.'?recursive=1');

        $blob = sha1('blob '.strlen($content)."\0".$content);
        if (($tree['truncated'] ?? true) || ! is_array($tree['tree'] ?? null)) {
            throw new RuntimeException('Cannot verify registry duplicates.');
        }
        foreach ($tree['tree'] as $entry) {
            if ($entry['path'] === self::FILE || $entry['sha'] === $blob) {
                throw new RuntimeException('Already registered. Compare with '.$entry['path'].' before proposing an improvement.');
            }
        }
        $open = $this->api('GET', self::SOURCE.'/pulls?state=open&head=sir-sh:workflow/'.self::NAME);
        if ($open) {
            throw new RuntimeException('An open contribution already exists.');
        }

        return $sha;
    }

    public function handle(AssignmentStore $store, array $row, array $input): array
    {
        $key = getenv('SIR_DASHBOARD_KEY');
        if (! $key || ($row['passes'] ?? 0) < 2 || isset($row['submission'])) {
            throw new RuntimeException('Require two successful checks and no prior submission.');
        }
        $content = self::YAML."\n";
        if (($input['quota'] ?? null) === 'yes') {
            $content .= "  - name: Check GitHub quota with local consent on macOS\n    task: vault.github-quota\n";
        }
        if ($input['action'] === 'routine') {
            return ['content' => $content];
        }
        $sha = $this->registry($content);
        $branch = 'workflow/'.self::NAME;
        $title = 'Add staged revision checks';
        $pr = ['title' => $title, 'body' => 'Review the parameterized Git, PHP and JavaScript checks.', 'head' => $branch, 'base' => 'main', 'draft' => true];
        $data = ['repository' => 'sir-sh/workflows', 'revision' => $sha, 'path' => self::FILE, 'content' => $content, 'pr' => $pr];
        $signature = hash_hmac('sha256', 'workflow:'.$row['id'].':'.$row['version'].json_encode($data, JSON_THROW_ON_ERROR), $key);
        if ($input['action'] === 'export') {
            return $data + ['approval' => $signature];
        }
        if (! hash_equals($signature, $input['approval'] ?? '')) {
            throw new RuntimeException('Review the current workflow before publishing.');
        }
        if (($this->api('GET', self::SOURCE)['permissions']['push'] ?? false) !== true) {
            throw new RuntimeException('No upstream write access. Save the preview as '.self::FILE.' in your fork and propose a pull request from there. No files were uploaded.');
        }
        $row['submission'] = 'Check GitHub for the proposed workflow. No automatic retry.';
        $store->save($row);
        $this->api('POST', self::SOURCE.'/git/refs', ['ref' => 'refs/heads/'.$branch, 'sha' => $sha]);
        $this->api('PUT', self::SOURCE.'/contents/'.self::FILE, ['branch' => $branch, 'content' => base64_encode($data['content']), 'message' => $title]);
        $number = $this->api('POST', self::SOURCE.'/pulls', $pr)['number'] ?? null;
        if (! is_int($number)) {
            throw new RuntimeException('Check GitHub before continuing.');
        }
        $row['submission'] = 'https://github.com/sir-sh/workflows/pull/'.$number;
        $store->save($row);

        return ['assignment' => AssignmentStore::summary($row)];
    }
}
