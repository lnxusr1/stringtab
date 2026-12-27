<?php

declare(strict_types=1);

namespace StringTab\Server;

use RuntimeException;

/** Raised by Mailer implementations when delivery failed (02 §Backend). */
final class MailDeliveryException extends RuntimeException
{
}