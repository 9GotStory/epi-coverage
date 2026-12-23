/** The message a caught value carries, or `fallback` when it carries none. */
export function errorMessage(error: unknown, fallback: string): string {
  return (error as { message?: string } | null | undefined)?.message || fallback;
}
