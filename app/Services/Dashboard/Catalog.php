<?php

namespace App\Services\Dashboard;

use App\Services\Home\RegistryIndex;
use App\Services\Workflows\WorkflowInspection;

/** The catalog has no dependency on receipts, the routine store or voice. */
final class Catalog
{
    public function __construct(private WorkflowInspection $inspection) {}

    public function summary(): string
    {
        $count = count($this->inspection->listing()['workflows']);

        return '<p><b>Catalog</b> · <a href="workflows">'.$count.' installed workflows</a></p>';
    }

    public function spokenName(string $phrase): ?string
    {
        $normalize = static fn ($value) => strtolower(preg_replace('/[ _-]+/', ' ', $value));
        $matches = [];
        foreach ($this->inspection->listing()['workflows'] as $workflow) {
            if (in_array($workflow['type'], ['yaml', 'yml'], true)
                && $normalize($workflow['name']) === $normalize($phrase)) {
                $matches[] = $workflow['name'];
            }
        }

        return count($matches) === 1 ? $matches[0] : null;
    }

    public function hasMatch(string $query): bool
    {
        foreach ($this->inspection->listing()['workflows'] as $workflow) {
            if (stripos($workflow['name'], $query) !== false) {
                return true;
            }
        }

        return RegistryIndex::matches($query) !== [];
    }

    public function find(string $query, bool $draft = false): string
    {
        $matches = [];
        foreach ($this->inspection->listing()['workflows'] as $workflow) {
            if ($query === '' || stripos($workflow['name'], $query) !== false) {
                $matches[] = $this->workflowLink($workflow);
            }
        }

        if ($matches === []) {
            return $this->suggestions($query).'<p>No installed workflows matched. <a href="registry">Browse the registry</a>.</p>';
        }

        return '<p>Installed workflows</p><ul><li>'.implode('</li><li>', $matches).'</li></ul>'.($draft ? $this->suggestions($query) : '');
    }

    private function suggestions(string $query): string
    {
        $matches = RegistryIndex::matches($query);
        if (! $matches) {
            return '';
        }
        $body = '<h2>Consider reusing a workflow</h2><p>From the bundled index. Check current availability and review the YAML in the <a href="registry">registry</a>.</p><ul>';
        foreach (array_slice($matches, 0, 5, true) as $id => $description) {
            $body .= '<li><b>'.self::escape($id).'</b> · '.self::escape($description).'</li>';
        }

        return $body.'</ul>';
    }

    public function workflowLink(array $workflow): string
    {
        $label = '<code>'.self::escape($workflow['name']).'</code>';

        return in_array($workflow['type'], ['yaml', 'yml'], true)
            ? '<a href="preview?name='.rawurlencode($workflow['name']).'">'.$label.'</a>'
            : $label;
    }

    private static function escape(string $text): string
    {
        return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
