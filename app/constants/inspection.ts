import { DefectSeverity, InspectionStatus, ProcessingStatus, Priority, VehicleType, DistanceUnit } from '@prisma/client';

export const INSPECTION_STATUSES = Object.values(InspectionStatus);
export const DEFECT_SEVERITIES = Object.values(DefectSeverity);
export const PROCESSING_STATUSES = Object.values(ProcessingStatus);
export const INSPECTION_PRIORITIES = Object.values(Priority);
export const VEHICLE_TYPES = Object.values(VehicleType);
export const DISTANCE_UNITS = Object.values(DistanceUnit);

export const MAX_REPORT_SIZE_BYTES = 10 * 1024 * 1024;
export const DUE_SOON_DAYS = 7;
export const DEFAULT_INSPECTION_INTERVAL_DAYS = 42;
export const KM_PER_MILE = 1.609344;
