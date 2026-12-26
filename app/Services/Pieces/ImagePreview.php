<?php

declare(strict_types=1);

namespace App\Services\Pieces;

/** One named output in a fresh edit worktree. Never resolve paths from an agent report. */
final class ImagePreview
{
    private const LIMIT = 5242880;

    public static function requested(string $task): bool
    {
        // Require an art object directly after the verb. A coding task can
        // mention images later without asking the agent to create one.
        $art = '\b(images?|artwork|drawings?|paintings?|pictures?|photos?|photographs?|illustrations?|wallpapers?|posters?|portraits?|logos?|banners?|thumbnails?|icons?|png)';
        $command = preg_replace('/('.$art.')\s*(?:,|—|–| - ).*$/is', '$1', $task);
        $command = preg_split('/\n|:(?![0-9])/', $command, 2)[0];
        $text = trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower($command)));
        $text = preg_replace('/^(?:please )?(?:(?:can|could|would|will) you )?(?:please )?/', '', $text);
        if (preg_match('/^(draw(?! (attention|comparisons?|conclusions?|from|on|up)\b)|paint|illustrate(?! (how|why|what)\b)|sketch(?! (out|a plan)\b))\b/', $text)) {
            return true;
        }

        if (! preg_match('/^(?:create|generate|regenerate|render|design|make) (.+)$/', $text, $match)) {
            return false;
        }
        if (preg_match('/\b(?:from|using|with) (?:\w+ )*(?:dockerfile|containerfile|docker|podman)\b/', $text)) {
            return false;
        }
        if (preg_match('/^(?:the )?(?:unit |integration )?(?:tests?|readme|documentation|docs?) (?:on|covering)\b/', $match[1])) {
            return false;
        }
        // Split at the subject or instructions, leaving arbitrary style adjectives intact.
        $object = preg_split('/ (?:of|for|with|in|to|from|like|showing|featuring|that|using|please|as|at|based|about|depicting|saying|reading|titled|named|sized|where|which|called|containing|including|inspired|displaying)\b/', $match[1], 2)[0];
        if (preg_match('/\b(docker|dockerfile|container|oci|ami|vm|disk|machine|podman|sure|workflow|release notes|script|function|component|check|validate|validating)\b/', $object)) {
            return false;
        }

        return (bool) preg_match('/'.$art.'(?:$| and\b| [0-9])/', $object);
    }

    public static function read(string $tree, string $name): ?string
    {
        if (! preg_match('/\Asir-preview-[a-f0-9]{16}\.png\z/', $name)) {
            return null;
        }
        $path = $tree.'/'.$name;
        clearstatcache(true, $path);
        $stat = @lstat($path);
        if (! $stat || is_link($tree) || ($stat['mode'] & 0170000) !== 0100000
            || $stat['nlink'] !== 1 || $stat['size'] < 1 || $stat['size'] > self::LIMIT) {
            return null;
        }
        $file = @fopen($path, 'rb');
        if (! $file) {
            return null;
        }
        try {
            $opened = fstat($file);
            if (! $opened || $opened['dev'] !== $stat['dev'] || $opened['ino'] !== $stat['ino']) {
                return null;
            }
            $bytes = stream_get_contents($file, self::LIMIT + 1);
        } finally {
            fclose($file);
        }
        if (! $bytes || strlen($bytes) !== $stat['size']) {
            return null;
        }
        $info = @getimagesizefromstring($bytes);
        if (! $info || $info[2] !== IMAGETYPE_PNG || min($info[0], $info[1]) < 1
            || max($info[0], $info[1]) > 2048) {
            return null;
        }

        return base64_encode($bytes);
    }
}
