<?php

declare(strict_types=1);

/**
 * Shared bootstrap for every StringTab server entry point (02 Q5: plain
 * PHP + PDO, no framework, no Composer autoloader — this file is the whole
 * "dependency injection" story until a real need arises).
 *
 * Responsibilities:
 *   - define REPO_ROOT (the repo root; src/server sits one level below it)
 *   - register a tiny PSR-4-ish autoloader for the StringTab\Server namespace
 *
 * Entry points require this file and nothing else; each CLI tool / router
 * script then builds its own Config + PDO from it.
 */

if (!defined('REPO_ROOT')) {
    define('REPO_ROOT', dirname(__DIR__, 2));
}

spl_autoload_register(static function (string $class): void {
    $prefix = 'StringTab\\Server\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = substr($class, strlen($prefix));
    $file = __DIR__ . '/' . str_replace('\\', '/', $relative) . '.php';
    if (is_file($file)) {
        require_once $file;
    }
});