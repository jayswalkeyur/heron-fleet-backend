import { prisma } from '../config/database.config';
import { convertDistance } from '../utils/distance.utils';
import { AppError } from '../errors/app-error';
import {
  DistanceUnit,
  RuleField,
  RuleOperator,
  SignOffGroup,
  UserRole,
  InspectionStatus,
  Prisma,
} from '@prisma/client';

const severityRank: Record<string, number> = {
  NONE: 0,
  MINOR: 1,
  MAJOR: 2,
  CRITICAL: 3,
};

function conditionMatches(
  field: RuleField,
  operator: RuleOperator,
  expected: any,
  inspection: any,
  organisationUnit: DistanceUnit,
): boolean {
  let actual: any;

  switch (field) {
    case RuleField.HIGHEST_SEVERITY:
      actual = inspection.highestSeverity ?? 'NONE';
      break;

    case RuleField.VEHICLE_TYPE:
      actual = inspection.vehicle.type;
      break;

    case RuleField.DEPOT:
      actual = inspection.depotId;
      break;

    case RuleField.ODOMETER:
      actual =
        inspection.odometerValue == null
          ? 0
          : convertDistance(
              inspection.odometerValue,
              inspection.odometerUnit || organisationUnit,
              organisationUnit,
            ).toNumber();
      break;

    default:
      return false;
  }

  if (operator === RuleOperator.EQUALS) {
    return String(actual) === String(expected);
  }

  if (operator === RuleOperator.NOT_EQUALS) {
    return String(actual) !== String(expected);
  }

  if (operator === RuleOperator.IS_ONE_OF) {
    return (
      Array.isArray(expected) &&
      expected.map(String).includes(String(actual))
    );
  }

  if (field === RuleField.HIGHEST_SEVERITY) {
    const actualRank = severityRank[String(actual)];
    const expectedRank = severityRank[String(expected)];

    if (actualRank === undefined || expectedRank === undefined) {
      return false;
    }

    if (operator === RuleOperator.GREATER_THAN) {
      return actualRank > expectedRank;
    }

    if (operator === RuleOperator.LESS_THAN) {
      return actualRank < expectedRank;
    }

    return false;
  }

  if (operator === RuleOperator.GREATER_THAN) {
    return Number(actual) > Number(expected);
  }

  if (operator === RuleOperator.LESS_THAN) {
    return Number(actual) < Number(expected);
  }

  return false;
}

export async function applyInspectionRules(
  inspectionId: string,
  organisationId: string,
) {
  const inspection = await prisma.inspection.findFirst({
    where: {
      id: inspectionId,
      organisationId,
    },
    include: {
      vehicle: true,
      depot: true,
    },
  });

  if (!inspection) {
    throw new AppError(
      'Inspection not found',
      404,
      'INSPECTION_NOT_FOUND',
    );
  }

  const organisation = await prisma.organisation.findUniqueOrThrow({
    where: { id: organisationId },
  });

  const rules = await prisma.inspectionRule.findMany({
    where: {
      organisationId,
      isEnabled: true,
    },
    include: {
      conditions: {
        orderBy: {
          sortOrder: 'asc',
        },
      },
    },
    orderBy: {
      priorityOrder: 'asc',
    },
  });

  const matched = rules.find((rule: any) => {
    if (!rule.conditions.length) return false;

    const results = rule.conditions.map((condition: any) =>
      conditionMatches(
        condition.field,
        condition.operator,
        condition.value,
        inspection,
        organisation.distanceUnit,
      ),
    );

    return rule.logicOperator === 'AND'
      ? results.every(Boolean)
      : results.some(Boolean);
  });

  if (!matched) {
    return {
      outcome: 'REQUIRE_SIGN_OFF' as const,
      rule: null,
      signOffCount: 1,
      signOffGroup: 'ALL_FLEET_MANAGERS' as const,
      priority: 'NORMAL' as const,
    };
  }

  return {
    outcome: matched.outcome,
    rule: matched,
    signOffCount: matched.signOffCount ?? 1,
    signOffGroup:
      matched.signOffGroup ?? SignOffGroup.ALL_FLEET_MANAGERS,
    priority: matched.priority,
  };
}

export async function assignSignOffs(
  inspectionId: string,
  organisationId: string,
  submitterId: string,
  count: number,
  group: SignOffGroup,
  namedIds: string[] = [],
  tx?: Prisma.TransactionClient,
) {
  const db = tx ?? prisma;

  let users: any[] = [];

  const baseWhere = {
    organisationId,
    isActive: true,
    id: { not: submitterId },
  };

  if (group === SignOffGroup.ALL_ADMINS) {
    users = await db.user.findMany({
      where: {
        ...baseWhere,
        role: UserRole.ADMIN,
      },
      orderBy: { createdAt: 'asc' },
      take: count,
    });
  } else if (group === SignOffGroup.ALL_FLEET_MANAGERS) {
    users = await db.user.findMany({
      where: {
        ...baseWhere,
        role: UserRole.FLEET_MANAGER,
      },
      orderBy: { createdAt: 'asc' },
      take: count,
    });
  } else {
    users = await db.user.findMany({
      where: {
        organisationId,
        isActive: true,
        id: {
          in: namedIds,
          not: submitterId,
        },
      },
      orderBy: { createdAt: 'asc' },
      take: count,
    });
  }

  if (users.length < count) {
    throw new AppError(
      `Rule requires ${count} eligible sign-off user(s), but only ${users.length} are available`,
      409,
      'INSUFFICIENT_SIGN_OFF_USERS',
    );
  }

  await db.signOff.createMany({
    data: users.map((user) => ({
      inspectionId,
      assignedToId: user.id,
    })),
  });

  return users.map((user) => user.id);
}

export async function calculateNextDueDate(
  date: Date,
  intervalDays: number,
  timezone: string,
): Promise<Date> {
  const next = calendarDateInTimezone(date, timezone);

  next.setUTCDate(next.getUTCDate() + intervalDays);

  if (next.getUTCDay() === 0) {
    next.setUTCDate(next.getUTCDate() - 1);
  }

  return next;
}

export async function recordHistory(
  inspectionId: string,
  actorId: string,
  action: string,
  fromStatus?: InspectionStatus,
  toStatus?: InspectionStatus,
  changes?: any,
  reason?: string,
) {
  await prisma.inspectionHistory.create({
    data: {
      inspectionId,
      actorId,
      action,
      ...(fromStatus ? { fromStatus } : {}),
      ...(toStatus ? { toStatus } : {}),
      ...(changes ? { changes } : {}),
      ...(reason ? { reason } : {}),
    },
  });
}

export function calendarDateInTimezone(
  date: Date,
  timezone: string,
): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);

  return new Date(
    Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
    ),
  );
}