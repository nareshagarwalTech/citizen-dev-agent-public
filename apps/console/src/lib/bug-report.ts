/** The bug form's fields, as the person typed them. */
export type BugReport = { what: string; expected: string; where: string };

/**
 * Turns the bug form into request text for the story agent. What went wrong is the first paragraph, because the board
 * shows a new request's first paragraph as its title. Empty fields are left out, so Claude asks about them instead.
 */
export function bugRequestText({ what, expected, where }: BugReport): string {
  const parts = [`Fix a bug: ${what.trim()}`];
  if (expected.trim()) parts.push(`What should happen instead: ${expected.trim()}`);
  if (where.trim()) parts.push(`Where it happens: ${where.trim()}`);
  return parts.join("\n\n");
}
