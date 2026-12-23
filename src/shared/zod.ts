import { z } from 'zod';

// Zod compiles object parsers with `eval`, which the Content Security Policy refuses (public/_headers).
// Schemas in the browser take `z` from here: the bundler may run them before the app's first import, but
// never before their own.
z.config({ jitless: true });

export { z };
