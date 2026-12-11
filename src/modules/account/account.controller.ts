import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../app/errors/api-error-response.dto';
import { CurrentAuth, type CurrentAuthContext } from '../identity/current-auth';
import { CurrentUser, type CurrentUserClaims } from '../identity/current-user';
import { AccountService } from './account.service';
import { AccountStatusDto, toAccountStatusDto } from './dto/account-status.dto';

@ApiTags('account')
@ApiBearerAuth()
@Controller()
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('me')
  @ApiOperation({
    summary:
      "The signed-in person's latest account status: email verification and workspaces",
    description:
      'Reads email verification live from the IdP when the access token predates it, and binds pending invites once the email is verified. Poll it from a "please verify your email" screen.',
  })
  @ApiOkResponse({ type: AccountStatusDto })
  @ApiForbiddenResponse({
    type: ApiErrorResponseDto,
    description: 'FORBIDDEN: called with an API key instead of a user token',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorResponseDto,
    description:
      'IDENTITY_PROVIDER_UNAVAILABLE: the IdP could not confirm the account; retry. Never means "not verified".',
  })
  async me(
    @CurrentUser() user: CurrentUserClaims,
    @CurrentAuth() auth: CurrentAuthContext,
  ): Promise<AccountStatusDto> {
    return toAccountStatusDto(
      await this.account.status({ claims: user, auth }),
    );
  }
}
