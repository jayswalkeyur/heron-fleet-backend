
import {
  PrismaClient,
  InspectionStatus,
  DefectSeverity,
  DistanceUnit,
  Priority,
} from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const target = 200_000;

  const org = await prisma.organisation.findFirst({
    include: {
      vehicles: { take: 100 },
      users: { where: { role: "INSPECTOR" }, take: 10 },
    },
  });

  if (!org || !org.vehicles.length) {
    throw new Error(
      "Run npm run db:seed first; an organisation and vehicle are required.",
    );
  }

  const statuses = Object.values(InspectionStatus);
  const severities = Object.values(DefectSeverity);

  let created = 0;
  const start = Date.now();

  while (created < target) {
    const count = Math.min(1000, target - created);

    const data = Array.from({ length: count }, (_, i) => {
      const n = created + i;

      const vehicle = org.vehicles[n % org.vehicles.length];

      if (!vehicle) {
        throw new Error(
          "Vehicle selection failed while generating dataset.",
        );
      }

      const inspector = org.users.length
        ? org.users[n % org.users.length] ?? null
        : null;

      const status =
        statuses[n % statuses.length] ?? InspectionStatus.SCHEDULED;

      const severity =
        severities[n % severities.length] ?? DefectSeverity.NONE;

      const date = new Date(
        Date.UTC(2024 + (n % 3), n % 12, 1 + (n % 27)),
      );

      return {
        organisationId: org.id,
        vehicleId: vehicle.id,
        depotId: vehicle.depotId,
        assignedInspectorId: inspector?.id ?? null,
        submittedById:
          status === InspectionStatus.SCHEDULED
            ? null
            : (inspector?.id ?? null),
        status,
        inspectionDate:
          status === InspectionStatus.SCHEDULED ? null : date,
        inspectorName: inspector
          ? `${inspector.firstName} ${inspector.lastName}`
          : "Seed Inspector",
        odometerValue: String(10000 + (n % 180000)),
        odometerUnit: org.distanceUnit ?? DistanceUnit.KM,
        defectCount: n % 4,
        highestSeverity: severity,
        priority: Priority.NORMAL,
      };
    });

    await prisma.inspection.createMany({ data });

    created += count;

    if (created % 20000 === 0) {
      console.log(`Inserted ${created}/${target}`);
    }
  }

  console.log(
    `Created ${target} inspections in ${((Date.now() - start) / 1000).toFixed(1)} seconds.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
