<?php

declare(strict_types=1);

namespace StringTab\Server;

use RuntimeException;

/**
 * Raised when configuration is missing, malformed, or out of range.
 *
 * The loader fails loudly (02 §Backend "missing-var-fails-loudly"
 * convention from docs/development-setup.md) — a half-configured backend
 * is worse than a broken one. Message text must never contain secret
 * values: only variable names are ever quoted here.
 */
final class ConfigException extends RuntimeException
{
}