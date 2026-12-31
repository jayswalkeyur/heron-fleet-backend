
import {
  DefectSeverity
} from '@prisma/client';

import {
  prisma,
  connectDatabase,
  disconnectDatabase
} from '../app/config/database.config';

async function main(): Promise<void> {
  await connectDatabase();

  const demoDefects = [
    {
      inspectionId: 'northstar-insp-inspected',
      itemName: 'Brake system',
      severity: DefectSeverity.MINOR,
      description: 'Minor brake wear detected during inspection.'
    },
    {
      inspectionId: 'northstar-insp-defects',
      itemName: 'Brake system',
      severity: DefectSeverity.MAJOR,
      description: 'Major brake defect detected. Repair required.'
    },
    {
      inspectionId: 'westbridge-insp-inspected',
      itemName: 'Brake system',
      severity: DefectSeverity.MINOR,
      description: 'Minor brake wear detected during inspection.'
    },
    {
      inspectionId: 'westbridge-insp-defects',
      itemName: 'Brake system',
      severity: DefectSeverity.MAJOR,
      description: 'Major brake defect detected. Repair required.'
    }
  ];

  for (const item of demoDefects) {
    const inspection = await prisma.inspection.findUnique({
      where: { id: item.inspectionId }
    });

    if (!inspection) {
      console.log(`Inspection not found: ${item.inspectionId}`);
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const existingItem = await tx.inspectionItem.findFirst({
        where: {
          inspectionId: item.inspectionId,
          itemName: item.itemName
        }
      });

      if (!existingItem) {
        await tx.inspectionItem.create({
          data: {
            inspectionId: item.inspectionId,
            itemName: item.itemName,
            result: 'FAIL',
            severity: item.severity,
            description: item.description
          }
        });
      }

      const existingDefect = await tx.defect.findFirst({
        where: {
          inspectionId: item.inspectionId,
          itemName: item.itemName
        }
      });

      if (!existingDefect) {
        await tx.defect.create({
          data: {
            inspectionId: item.inspectionId,
            itemName: item.itemName,
            severity: item.severity,
            description: item.description
          }
        });
      }
    });

    console.log(`Backfilled: ${item.inspectionId}`);
  }

  console.log('Demo defect backfill completed.');
}

main()
  .catch((error) => {
    console.error('Backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
