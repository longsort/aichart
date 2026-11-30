#!/usr/bin/env node
/**
 * One-shot: 모피 PendingInbound → 공장 가공대기(OPEN LOT).
 * Usage:
 *   node scripts/migrate-mopi-pending-to-machining.mjs [--dry-run] [--since=2026-11-29T15:00:00.000Z]
 * Default since = Asia/Seoul 2026-11-30 00:00 (UTC 2026-11-29T15:00:00Z)
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const sinceArg = args.find((a) => a.startsWith('--since='));
const sinceInclusive = sinceArg
  ? new Date(sinceArg.slice('--since='.length))
  : new Date('2026-11-29T15:00:00.000Z'); // 2026-11-30 00:00 KST

async function loadMigrator() {
  // Prefer compiled/ts via tsx path; fallback inline duplicate for plain node on VPS.
  try {
    const modPath = path.join(process.cwd(), 'lib/wms/migrate-mopi-pending-to-machining.ts');
    const mod = await import(pathToFileURL(modPath).href);
    return mod.migrateMopiPendingInboundToMachining;
  } catch {
    return null;
  }
}

async function migrateInline(prisma, opts) {
  const where = {
    quantity: { gt: 0 },
    item: { isActive: true },
  };
  if (opts.sinceInclusive) where.updatedAt = { gte: opts.sinceInclusive };

  const rows = await prisma.pendingInbound.findMany({
    where,
    include: {
      item: {
        select: {
          id: true,
          itemCode: true,
          materialType: true,
          locationId: true,
        },
      },
    },
    orderBy: { updatedAt: 'asc' },
  });

  const candidates = rows.filter(
    (r) => r.item.materialType === 'SEMI_RAW' || r.item.itemCode.startsWith('M-'),
  );
  const migrated = [];
  const skipped = [];

  if (opts.dryRun) {
    for (const r of candidates) {
      migrated.push({
        itemId: r.itemId,
        itemCode: r.item.itemCode,
        quantity: r.quantity,
        memo: r.memo,
        pendingUpdatedAt: r.updatedAt,
      });
    }
    return {
      migrated,
      skipped,
      qtyTotal: migrated.reduce((s, l) => s + l.quantity, 0),
    };
  }

  for (const r of candidates) {
    const line = {
      itemId: r.itemId,
      itemCode: r.item.itemCode,
      quantity: r.quantity,
      memo: r.memo,
      pendingUpdatedAt: r.updatedAt,
    };
    if (!r.item.itemCode.startsWith('M-') || r.item.materialType !== 'SEMI_RAW') {
      skipped.push(line);
      continue;
    }

    await prisma.$transaction(async (tx) => {
      let locationId = r.item.locationId;
      if (!locationId) {
        const loc = await tx.location.findFirst({ orderBy: { name: 'asc' } });
        locationId = loc?.id ?? null;
      }
      const lots = await tx.inventoryLot.findMany({ where: { itemId: r.itemId } });
      const before = lots.reduce((s, l) => s + l.quantity, 0);
      const after = before + r.quantity;
      const lot = await tx.inventoryLot.upsert({
        where: {
          itemId_lotNo_heatNo: { itemId: r.itemId, lotNo: 'OPEN', heatNo: '' },
        },
        create: {
          itemId: r.itemId,
          lotNo: 'OPEN',
          heatNo: '',
          quantity: r.quantity,
          status: 'NORMAL',
          receivedDate: new Date(),
          locationId,
          memo: '공장모피가공대기 이관',
        },
        update: {
          quantity: { increment: r.quantity },
          locationId: locationId || undefined,
          status: 'NORMAL',
        },
      });
      await tx.stockMove.create({
        data: {
          itemId: r.itemId,
          lotId: lot.id,
          moveType: 'ADJUST',
          quantity: r.quantity,
          beforeQty: before,
          afterQty: after,
          toLocationId: locationId,
          reason: `공장모피가공대기 이관(입고대기 혼입) · 대기 ${r.quantity}`,
        },
      });
      await tx.pendingInbound.delete({ where: { itemId: r.itemId } });
    });
    migrated.push(line);
  }

  return {
    migrated,
    skipped,
    qtyTotal: migrated.reduce((s, l) => s + l.quantity, 0),
  };
}

const prisma = new PrismaClient();
try {
  console.log(
    JSON.stringify(
      {
        dryRun,
        sinceInclusive: sinceInclusive.toISOString(),
      },
      null,
      2,
    ),
  );
  const migrate = (await loadMigrator()) || migrateInline;
  const result = await migrate(prisma, { sinceInclusive, dryRun });
  console.log(
    JSON.stringify(
      {
        skuCount: result.migrated.length,
        qtyTotal: result.qtyTotal,
        skipped: result.skipped.length,
        items: result.migrated.map((l) => ({
          itemCode: l.itemCode,
          quantity: l.quantity,
          memo: l.memo,
          updatedAt: l.pendingUpdatedAt,
        })),
      },
      null,
      2,
    ),
  );
} finally {
  await prisma.$disconnect();
}
