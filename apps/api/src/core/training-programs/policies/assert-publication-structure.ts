import { programStructureIssues } from '@ovranto/domain';
import {
  ProgramPublicationError,
  type ValidatePublicationStructure,
} from '../domain/publication.policy.js';

/** Shared pure rules, mapped onto the stable feature-local error contract. */
export const assertPublishableVersion: ValidatePublicationStructure = (version) => {
  const [issue] = programStructureIssues(version);
  if (issue) throw new ProgramPublicationError(issue.code);
};
