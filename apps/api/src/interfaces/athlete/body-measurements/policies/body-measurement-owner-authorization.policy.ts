import { Policy } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';

/** Identity only, projected from the authenticated owner on this ordinary
 * route. No role or capability grant and no administrative authority.
 * Resource ownership remains enforced by the existing service/repository. */
export type BodyMeasurementOwner = Readonly<{ id: string }>;

@Policy()
export class BodyMeasurementOwnerAuthorizationPolicy {
  accessOwnMeasurements(owner: BodyMeasurementOwner | null): boolean {
    return projectAuthenticatedOwner(owner?.id) !== null;
  }

  requireAccessOwnMeasurements(owner: BodyMeasurementOwner | null): boolean {
    if (!this.accessOwnMeasurements(owner)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}
