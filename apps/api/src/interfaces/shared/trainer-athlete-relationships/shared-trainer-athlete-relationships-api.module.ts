import { InvitationActorAuthorizationPolicy } from './policies/invitation-actor-authorization.policy.js';
import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { RelationshipParticipantAuthorizationPolicy } from './policies/relationship-participant-authorization.policy.js';
import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';
import { TrainerAthletesController } from './controllers/trainer-athletes.controller.js';

@Module({
  imports: [TrainerAthleteRelationshipsModule, ApiAuthorizationModule],
  providers: [RelationshipParticipantAuthorizationPolicy, InvitationActorAuthorizationPolicy],
  controllers: [TrainerAthletesController],
})
export class SharedTrainerAthleteRelationshipsApiModule {}
