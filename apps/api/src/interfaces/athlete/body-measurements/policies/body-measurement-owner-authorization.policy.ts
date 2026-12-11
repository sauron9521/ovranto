import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';

/** Identity only, projected from the authenticated owner on this ordinary
 * route. No role or capability grant and no administrative authority.
 * Resource ownership remains enforced by the existing service/repository. */
export type BodyMeasurementOwner = Readonly<{ id: string }>;

const ownerIdSchema = z.uuid();

@Policy()
export class BodyMeasurementOwnerAuthorizationPolicy {
  accessOwnMeasurements(owner: BodyMeasurementOwner | null): boolean {
    return ownerIdSchema.safeParse(owner?.id).success;
  }

  requireAccessOwnMeasurements(owner: BodyMeasurementOwner | null): boolean {
    if (!this.accessOwnMeasurements(owner)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}
