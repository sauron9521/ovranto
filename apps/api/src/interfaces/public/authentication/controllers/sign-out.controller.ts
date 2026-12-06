import { Public, SignInService } from '@nestjs/authentication';
import {
  Controller,
  HttpCode,
  Post,
  UnauthorizedException,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';

@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth')
export class SignOutController {
  constructor(private readonly signInService: SignInService) {}

  // Public so that a pending-MFA session can also be signed out.
  @Public()
  @StableHttpOperation('SessionsController', 'signOut', 'Sessions')
  @Post('sign-out')
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(204)
  async signOut(): Promise<void> {
    if (!(await this.signInService.signOut())) {
      throw new UnauthorizedException();
    }
  }
}
