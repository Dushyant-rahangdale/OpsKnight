import 'server-only';
import prisma from '@/lib/prisma';

/** How many names to show before "and others". */
const SHOWN = 3;

/**
 * Who can turn Intelligence on, for the "ask ..." line people without access see. Only active administrators
 * hold the manage capability. Names only, a handful, alphabetical.
 */
export async function listIntelligenceAdminNames(): Promise<{ names: string[]; more: boolean }> {
  const rows = await prisma.user.findMany({
    where: { role: 'ADMIN', status: 'ACTIVE' },
    orderBy: { name: 'asc' },
    take: SHOWN + 1,
    select: { name: true },
  });
  return { names: rows.slice(0, SHOWN).map(row => row.name), more: rows.length > SHOWN };
}

/** "Ask Ada, Grace or Linus", "Ask Ada, Grace, Linus or another administrator". */
export function askAdminsText(admins: { names: string[]; more: boolean }): string {
  const { names, more } = admins;
  if (names.length === 0) return 'Ask an administrator if you would like it turned on.';
  const list =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} or ${names.at(-1)!}`;
  return more
    ? `Ask ${names.join(', ')} or another administrator if you would like it turned on.`
    : `Ask ${list} if you would like it turned on.`;
}
