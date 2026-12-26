<?php

declare(strict_types=1);

namespace App\Services\Pieces;

use RuntimeException;
use Symfony\Component\Process\Process;

/** Public contributions go through a new branch and a pull request, never straight to main. */
class Publisher
{
    private const SOURCE = 'repos/sir-sh/workflows';

    public function submit(string $key, string $json, ?string $fork): string
    {
        $manifest = Piece::parse($key, $json);
        $owner = $fork ?? 'sir-sh';
        if (! preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\z/', $owner)) {
            throw new RuntimeException('Invalid GitHub fork owner.');
        }
        $repo = 'repos/'.$owner.'/workflows';
        if ($fork !== null && ($this->api('GET', $repo)['source']['full_name'] ?? null) !== 'sir-sh/workflows') {
            throw new RuntimeException('Expected an existing fork of sir-sh/workflows.');
        }
        $sha = $this->api('GET', self::SOURCE.'/git/ref/heads/main')['object']['sha'] ?? '';
        if (! preg_match('/\A[0-9a-f]{40}\z/', $sha)) {
            throw new RuntimeException('Missing registry revision.');
        }
        $path = 'pieces/'.$key.'.json';
        $tree = $this->api('GET', self::SOURCE.'/git/trees/'.$sha.'?recursive=1');
        if (($tree['truncated'] ?? true) || ! is_array($tree['tree'] ?? null)) {
            throw new RuntimeException('Could not verify the current registry tree.');
        }
        $branch = 'piece/'.str_replace('/', '-', $key).'-'.bin2hex(random_bytes(5));
        $title = 'Publish '.$key.' v'.$manifest['version'];
        $payload = ['message' => $title, 'content' => base64_encode(Piece::encode($manifest)), 'branch' => $branch];
        foreach ($tree['tree'] as $entry) {
            if ($entry['path'] === $path) {
                $previous = $this->api('GET', self::SOURCE.'/git/blobs/'.$entry['sha']);
                $current = Piece::parse($key, (string) base64_decode($previous['content'] ?? '', true));
                if ($manifest['version'] <= $current['version']) {
                    throw new RuntimeException('Increment the published version before submitting an update.');
                }
                $payload['sha'] = $entry['sha'];
            }
        }
        $this->api('POST', $repo.'/git/refs', ['ref' => 'refs/heads/'.$branch, 'sha' => $sha]);
        try {
            $this->api('PUT', $repo.'/contents/'.$path, $payload);
            $result = $this->api('POST', self::SOURCE.'/pulls', [
                'title' => $title, 'base' => 'main', 'head' => ($fork ? $owner.':' : '').$branch,
                'body' => 'Please review the schema '.$manifest['schema'].' manifest in '.$path.'.',
            ]);
            if (! is_int($result['number'] ?? null)) {
                throw new RuntimeException('Missing PR number.');
            }

            return 'https://github.com/sir-sh/workflows/pull/'.$result['number'];
        } catch (RuntimeException) {
            throw new RuntimeException("Check $owner/workflows branch $branch before retrying. Could not confirm the PR.");
        }
    }

    protected function api(string $method, string $endpoint, ?array $payload = null): array
    {
        $command = ['gh', 'api', '--hostname', 'github.com', '--method', $method, $endpoint];
        if ($payload !== null) {
            array_push($command, '--input', '-');
        }
        $process = new Process($command, null, ['GH_PROMPT_DISABLED' => '1'], $payload ? json_encode($payload, JSON_THROW_ON_ERROR) : null, 30);
        try {
            if ($process->run() === 0 && is_array($response = json_decode($process->getOutput(), true))) {
                return $response;
            }
        } catch (\Throwable) {
        }
        throw new RuntimeException('GitHub request failed. Check gh authentication and write access or specify an existing --fork.');
    }
}
