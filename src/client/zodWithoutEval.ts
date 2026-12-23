import { z } from 'zod';

// Zod compiles object parsers with `eval`, which the Content Security Policy refuses (public/_headers).
// Import this before any schema.
z.config({ jitless: true });
