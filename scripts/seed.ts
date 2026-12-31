import argon2 from 'argon2';
import {
  Prisma,
  UserRole,
  VehicleType,
  DistanceUnit,
  InspectionStatus,
  DefectSeverity,
  RuleOutcome,
  SignOffGroup,
  Priority,
  RuleField,
  RuleOperator
} from '@prisma/client';

import {
  prisma,
  connectDatabase,
  disconnectDatabase
} from '../app/config/database.config';

import { encryptSecret } from '../app/services/crypto.service';

async function main(): Promise<void> {
  await connectDatabase();

  const passwordHash = await argon2.hash('HeronDemo!2026');
  const organisations = [
    { name: 'Northstar Logistics', slug: 'northstar-logistics', timezone: 'Europe/London', distanceUnit: DistanceUnit.MILES },
    { name: 'Westbridge Fleet Services', slug: 'westbridge-fleet', timezone: 'Asia/Kolkata', distanceUnit: DistanceUnit.KM }
  ];

  for (const orgInput of organisations) {
    const prefix = orgInput.slug === 'northstar-logistics' ? 'northstar' : 'westbridge';
    const org = await prisma.organisation.upsert({
      where: { slug: orgInput.slug },
      update: {},
      create: { ...orgInput, inspectionIntervalDays: 42 }
    });

    const depot = await prisma.depot.upsert({
      where: { organisationId_code: { organisationId: org.id, code: 'MAIN' } },
      update: {},
      create: { organisationId: org.id, name: 'Main Depot', code: 'MAIN', address: 'Demo depot' }
    });

    const users = {} as Record<'admin' | 'manager' | 'inspector', { id: string }>;
    const accounts = [
      { key: 'admin' as const, email: `admin@${org.slug}.demo`, firstName: 'Alex', lastName: 'Admin', role: UserRole.ADMIN },
      { key: 'manager' as const, email: `manager@${org.slug}.demo`, firstName: 'Morgan', lastName: 'Manager', role: UserRole.FLEET_MANAGER },
      { key: 'inspector' as const, email: `inspector@${org.slug}.demo`, firstName: 'Taylor', lastName: 'Inspector', role: UserRole.INSPECTOR }
    ];

    for (const account of accounts) {
      const user = await prisma.user.upsert({
        where: { organisationId_email: { organisationId: org.id, email: account.email } },
        update: { passwordHash, isActive: true },
        create: {
          organisationId: org.id,
          depotId: depot.id,
          email: account.email,
          passwordHash,
          firstName: account.firstName,
          lastName: account.lastName,
          role: account.role,
          timezone: org.timezone
        }
      });
      users[account.key] = user;
    }

    const driver = await prisma.driver.upsert({
      where: { id: `${prefix}-driver-01` },
      update: {},
      create: {
        id: `${prefix}-driver-01`,
        organisationId: org.id,
        name: 'Jamie Driver',
        // Demo-only value encrypted with the local development key.
        licenceNumberEncrypted: encryptSecret('DEMO-LICENCE-0000'),
        licenceNumberLast4: '0000'
      }
    });

    const registration = org.slug === 'northstar-logistics' ? 'HF71 KXR' : 'MV20 HGT';
    const vehicle = await prisma.vehicle.upsert({
      where: { organisationId_registration: { organisationId: org.id, registration } },
      update: {},
      create: {
        organisationId: org.id,
        depotId: depot.id,
        driverId: driver.id,
        registration,
        type: VehicleType.VAN,
        currentOdometer: new Prisma.Decimal(org.distanceUnit === DistanceUnit.MILES ? '61200' : '84212'),
        odometerUnit: org.distanceUnit
      }
    });

    const rule = await prisma.inspectionRule.upsert({
      where: { id: `${prefix}-rule-01` },
      update: {},
      create: {
        id: `${prefix}-rule-01`,
        organisationId: org.id,
        createdById: users.admin.id,
        name: 'Default manager review',
        description: 'Demo rule: route submitted inspections to one Fleet Manager.',
        priorityOrder: 1,
        logicOperator: 'AND',
        outcome: RuleOutcome.REQUIRE_SIGN_OFF,
        signOffCount: 1,
        signOffGroup: SignOffGroup.ALL_FLEET_MANAGERS,
        priority: Priority.NORMAL,
        conditions: { create: [{ field: RuleField.HIGHEST_SEVERITY, operator: RuleOperator.NOT_EQUALS, value: 'CRITICAL' }] }
      }
    });

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 14);
    const schedule = await prisma.inspectionSchedule.upsert({
      where: { id: `${prefix}-schedule-01` },
      update: {},
      create: {
        id: `${prefix}-schedule-01`,
        organisationId: org.id,
        vehicleId: vehicle.id,
        assignedInspectorId: users.inspector.id,
        createdById: users.admin.id,
        dueDate
      }
    });

    await prisma.inspection.createMany({
      data: [
        {
          id: `${prefix}-insp-sched`,
          organisationId: org.id, vehicleId: vehicle.id, depotId: depot.id,
          assignedInspectorId: users.inspector.id, status: InspectionStatus.SCHEDULED,
          scheduleId: schedule.id
        },
        {
          id: `${prefix}-insp-inspected`,
          organisationId: org.id, vehicleId: vehicle.id, depotId: depot.id,
          assignedInspectorId: users.inspector.id, submittedById: users.inspector.id,
          status: InspectionStatus.INSPECTED, inspectionDate: new Date('2026-11-22'),
          inspectorName: 'Taylor Inspector', odometerValue: new Prisma.Decimal('84212'),
          odometerUnit: org.distanceUnit, defectCount: 1, highestSeverity: DefectSeverity.MINOR
        },
        {
          id: `${prefix}-insp-defects`,
          organisationId: org.id, vehicleId: vehicle.id, depotId: depot.id,
          assignedInspectorId: users.inspector.id, submittedById: users.inspector.id,
          status: InspectionStatus.DEFECTS_FOUND, inspectionDate: new Date('2026-11-26'),
          inspectorName: 'Taylor Inspector', odometerValue: new Prisma.Decimal('85000'),
          odometerUnit: org.distanceUnit, defectCount: 1, highestSeverity: DefectSeverity.MAJOR
        },
        {
          id: `${prefix}-insp-cleared`,
          organisationId: org.id, vehicleId: vehicle.id, depotId: depot.id,
          assignedInspectorId: users.inspector.id, submittedById: users.inspector.id,
          status: InspectionStatus.CLEARED, inspectionDate: new Date('2026-11-29'),
          inspectorName: 'Taylor Inspector', odometerValue: new Prisma.Decimal('86000'),
          odometerUnit: org.distanceUnit, defectCount: 0, highestSeverity: DefectSeverity.NONE,
          clearedAt: new Date('2026-11-29')
        }
      ],
      skipDuplicates: true
    });


    // Create actual inspection items and defect records
    // for the two demo inspections.

    const demoDefects = [
      {
        inspectionId: `${prefix}-insp-inspected`,
        itemName: 'Brake system',
        severity: DefectSeverity.MINOR,
        description: 'Minor brake wear detected during inspection.'
      },
      {
        inspectionId: `${prefix}-insp-defects`,
        itemName: 'Brake system',
        severity: DefectSeverity.MAJOR,
        description: 'Major brake defect detected. Repair required.'
      }
    ];

    for (const defectData of demoDefects) {
      const existingDefect = await prisma.defect.findFirst({
        where: {
          inspectionId: defectData.inspectionId,
          itemName: defectData.itemName
        }
      });

      if (!existingDefect) {
        await prisma.$transaction(async (tx) => {
          await tx.inspectionItem.create({
            data: {
              inspectionId: defectData.inspectionId,
              itemName: defectData.itemName,
              result: 'FAIL',
              severity: defectData.severity,
              description: defectData.description
            }
          });

          await tx.defect.create({
            data: {
              inspectionId: defectData.inspectionId,
              itemName: defectData.itemName,
              severity: defectData.severity,
              description: defectData.description
            }
          });
        });
      }
    }


    console.log(`Seeded ${org.name}: ${Object.values(users).length} users, 1 vehicle, 1 rule.`);
  }

  console.log('\nDemo password for all accounts: HeronDemo!2026');
  console.log('Use the email addresses printed in README.md.');
  console.log('IMPORTANT: replace demo credentials and driver encryption placeholder before production.');
}

main()
  .catch((error: unknown) => {
    console.error('Database seeding failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
