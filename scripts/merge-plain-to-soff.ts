/**
 * FACE 없는 F-304/F-316 → SOFF twin 병합.
 * Usage (repo root):
 *   npx tsx scripts/merge-plain-to-soff.ts --dry-run
 *   npx tsx scripts/merge-plain-to-soff.ts --apply
 */
import { PrismaClient } from '@prisma/client';
import {
  listPlainToSoffPairs,
  mergePlainFinishedIntoSoff,
} from '../lib/wms/plain-to-soff';

async function main() {
  const apply = process.argv.includes('--apply');
  const dryRun = !apply;
  const prisma = new PrismaClient();
  try {
    const listed = await listPlainToSoffPairs(prisma);
    console.log(
      JSON.stringify(
        {
          phase: 'list',
          pairs: listed.pairs.length,
          pairs304: listed.pairs.filter((p) => p.plainCode.includes('-304-')).length,
          pairs316: listed.pairs.filter((p) => p.plainCode.includes('-316-')).length,
          skippedNoTwin: listed.skippedNoTwin.length,
          qtyOnHand: listed.pairs.reduce((s, p) => s + p.plainOnHand, 0),
          qtyPending: listed.pairs.reduce((s, p) => s + p.plainPending, 0),
          moves: listed.pairs.reduce((s, p) => s + p.plainMoves, 0),
          sample: listed.pairs
            .filter((p) => p.plainOnHand > 0 || p.plainPending > 0)
            .slice(0, 12),
          skippedSample: listed.skippedNoTwin.slice(0, 10),
        },
        null,
        2,
      ),
    );

    const result = await mergePlainFinishedIntoSoff(prisma, { dryRun });
    console.log(JSON.stringify({ phase: dryRun ? 'dry-run' : 'applied', ...result }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
