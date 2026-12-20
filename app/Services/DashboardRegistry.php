<?php

namespace App\Services;

use App\Services\Dashboard\ProjectWorkflowFiles;
use App\Services\Pieces\Piece;
use RuntimeException;

class DashboardRegistry
{
    private const CATALOG = 'https://www.sir.sh/api/workflows';

    private const SOURCE = 'https://github.com/sir-sh/workflows';

    private const RAW = 'https://raw.githubusercontent.com/sir-sh/workflows/';

    private const CATALOG_LIMIT = 2_097_152;

    private const WORKFLOW_LIMIT = 131_072;

    public function render(string $csrf): string
    {
        $catalog = $this->catalog();
        $revision = $catalog['revision'];
        $html = '<h1>Sir registry</h1><p>Browse workflows from <a href="'.self::SOURCE.'">sir-sh/workflows</a>. Review the YAML before approving a project install. Installation does not run the workflow.</p>';
        $html .= '<p>Registry revision <code>'.$revision.'</code></p>';

        if ($catalog['pieces']) {
            $html .= '<h2>Integrations and widget presets</h2><p>Installation adds a project manifest. Agent requests require a separate confirmation.</p>';
            foreach ($catalog['pieces'] as $key => $json) {
                $piece = Piece::parse($key, $json);
                $html .= '<article><h3>'.$this->escape($piece['title']).' · v'.$piece['version'].'</h3>'
                    .'<code>'.$key.'</code><details><summary>Preview manifest</summary><pre>'.$this->escape($json).'</pre></details>'
                    .'<form method="post" action="registry/install"><input type="hidden" name="_csrf" value="'.$this->escape($csrf).'">'
                    .'<input type="hidden" name="revision" value="'.$revision.'"><input type="hidden" name="piece" value="'.$key.'">'
                    .'<input type="hidden" name="digest" value="'.hash('sha256', $json).'"><button type="submit">Install '.$key.'</button></form></article>';
            }
            $html .= '<h2>Workflows</h2>';
        }

        foreach ($catalog['workflows'] as $item) {
            $path = $item['path'];
            $filename = $this->escape(basename($path));
            $html .= '<article><h2>'.$this->escape($item['title']).'</h2><p>'.$this->escape($item['description']).'</p>';
            $html .= '<p><a href="'.self::SOURCE.'/blob/'.$revision.'/'.$path.'">View pinned source</a></p>';
            $html .= '<details><summary>Preview YAML</summary><pre>'.$this->escape($item['yaml']).'</pre></details>';
            $html .= '<form method="post" action="registry/install">'
                .'<input type="hidden" name="_csrf" value="'.$this->escape($csrf).'">'
                .'<input type="hidden" name="revision" value="'.$revision.'">'
                .'<input type="hidden" name="path" value="'.$path.'">'
                .'<input type="hidden" name="digest" value="'.hash('sha256', $item['yaml']).'">'
                .'<p>Install into <code>.sir/workflows/'.$filename.'</code> in the dashboard project.</p>'
                .'<button type="submit">Approve install of '.$filename.'</button></form></article>';
        }

        if ($catalog['workflows'] === []) {
            $html .= '<p>The registry has no published workflows.</p>';
        }

        return $html;
    }

    public function downloadPiece(string $key, string $revision): string
    {
        if (! $this->matches('/\A[0-9a-f]{40}\z/', $revision)) {
            throw new RuntimeException('Specify the full reviewed registry commit.');
        }

        return $this->fetch(self::RAW.$revision.'/pieces/'.Piece::key($key).'.json', Piece::LIMIT);
    }

    public function install(array $input): void
    {
        if (array_key_exists('piece', $input)) {
            $key = is_string($input['piece']) ? Piece::key($input['piece']) : throw new RuntimeException('Invalid piece.');
            $catalog = $this->catalog();
            $json = $catalog['pieces'][$key] ?? null;
            if ($json === null || $catalog['revision'] !== ($input['revision'] ?? null)
                || hash('sha256', $json) !== ($input['digest'] ?? null)) {
                throw new RuntimeException('Piece changed. Reload the registry and review it again.');
            }
            $download = $this->downloadPiece($key, $catalog['revision']);
            if ($download !== $json) {
                throw new RuntimeException('Piece download did not match the reviewed manifest.');
            }
            Piece::install($key, $download);

            return;
        }
        $revision = $input['revision'] ?? null;
        $path = $input['path'] ?? null;
        $digest = $input['digest'] ?? null;

        if (! $this->matches('/\A[0-9a-f]{40}\z/', $revision) || ! $this->validPath($path)
            || ! $this->matches('/\A[0-9a-f]{64}\z/', $digest)) {
            throw new RuntimeException('Invalid workflow approval.');
        }

        $catalog = $this->catalog();
        if ($catalog['revision'] !== $revision || ! isset($catalog['workflows'][$path])
            || ! hash_equals(hash('sha256', $catalog['workflows'][$path]['yaml']), $digest)) {
            throw new RuntimeException('The registry entry changed. Reload the registry and review the new revision.');
        }

        $yaml = $this->fetch(self::RAW.$revision.'/'.$path, self::WORKFLOW_LIMIT);
        if (! hash_equals($digest, hash('sha256', $yaml))) {
            throw new RuntimeException('The pinned download did not match the reviewed YAML.');
        }

        $files = new ProjectWorkflowFiles;
        $filename = basename($path);
        $files->validate($filename, $yaml);
        $files->save($filename, $yaml);
    }

    public function catalog(): array
    {
        $catalog = json_decode($this->fetch(self::CATALOG, self::CATALOG_LIMIT), true, 32);
        if (! is_array($catalog) || ($catalog['source'] ?? null) !== self::SOURCE
            || ! $this->matches('/\A[0-9a-f]{40}\z/', $catalog['revision'] ?? null)
            || ! is_array($catalog['workflows'] ?? null) || ! array_is_list($catalog['workflows'])) {
            throw new RuntimeException('The workflow registry returned an invalid catalog.');
        }

        $items = [];
        foreach ($catalog['workflows'] as $item) {
            if (! is_array($item) || ! $this->validPath($item['path'] ?? null)
                || ! is_string($item['title'] ?? null) || ! is_string($item['description'] ?? null)
                || ! is_string($item['yaml'] ?? null) || strlen($item['yaml']) > self::WORKFLOW_LIMIT
                || isset($items[$item['path']])) {
                throw new RuntimeException('The workflow registry returned an invalid entry.');
            }

            $items[$item['path']] = $item;
        }

        $pieces = [];
        $entries = $catalog['pieces'] ?? [];
        // Optional additions must never make the existing workflow catalog unusable.
        $seen = [];
        foreach (is_array($entries) && array_is_list($entries) ? $entries : [] as $entry) {
            if (! is_array($entry) || ! $this->matches('~\Apieces/(integration|widget)/[a-z0-9-]+\.json\z~', $entry['path'] ?? null)) {
                continue;
            }
            $key = substr($entry['path'], 7, -5);
            if (isset($seen[$key])) {
                unset($pieces[$key]);

                continue;
            }
            $seen[$key] = true;
            if (! is_string($entry['manifest'] ?? null)) {
                continue;
            }
            try {
                Piece::parse($key, $entry['manifest']);
                $pieces[$key] = $entry['manifest'];
            } catch (RuntimeException) {
                // Older clients must skip unknown schemas and providers.
                continue;
            }
        }

        return ['revision' => $catalog['revision'], 'workflows' => $items, 'pieces' => $pieces];
    }

    private function validPath(mixed $path): bool
    {
        return is_string($path) && strlen($path) <= 250
            && $this->matches('~\Aworkflows/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.ya?ml\z~', $path);
    }

    private function matches(string $pattern, mixed $value): bool
    {
        return is_string($value) && preg_match($pattern, $value) === 1;
    }

    protected function fetch(string $url, int $limit): string
    {
        $context = stream_context_create(['http' => ['timeout' => 5, 'follow_location' => 0]]);
        $stream = @fopen($url, 'rb', false, $context);
        if ($stream === false) {
            throw new RuntimeException('Could not contact the workflow registry.');
        }

        try {
            $status = stream_get_meta_data($stream)['wrapper_data'][0] ?? '';
            $body = stream_get_contents($stream, $limit + 1);
            if (! preg_match('~^HTTP/\S+ 200(?: |$)~', $status)
                || $body === false || strlen($body) > $limit || ! feof($stream)) {
                throw new RuntimeException('The workflow registry returned an invalid response.');
            }

            return $body;
        } finally {
            fclose($stream);
        }
    }

    private function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
