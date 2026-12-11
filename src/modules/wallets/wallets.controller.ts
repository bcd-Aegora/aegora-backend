import { Body, Controller, Delete, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../app/errors/api-error-response.dto';
import { CurrentAuth, type CurrentAuthContext } from '../identity/current-auth';
import { CurrentUser, type CurrentUserClaims } from '../identity/current-user';
import { LinkWalletDto } from './dto/link-wallet.dto';
import {
  CreateWalletChallengeDto,
  WalletChallengeResponseDto,
} from './dto/wallet-challenge.dto';
import {
  LinkedWalletDto,
  UnlinkWalletResponseDto,
} from './dto/wallet-response.dto';
import { WalletsService } from './wallets.service';

@ApiTags('wallets')
@ApiBearerAuth()
@Controller('me/wallet')
export class WalletsController {
  constructor(private readonly wallets: WalletsService) {}

  @Post('challenge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Issue a one-time EIP-4361 message to prove wallet ownership',
  })
  @ApiOkResponse({ type: WalletChallengeResponseDto })
  @ApiForbiddenResponse({
    type: ApiErrorResponseDto,
    description: 'FORBIDDEN: called with an API key instead of a user token',
  })
  async createChallenge(
    @CurrentUser() user: CurrentUserClaims,
    @CurrentAuth() auth: CurrentAuthContext,
    @Body() body: CreateWalletChallengeDto,
  ): Promise<WalletChallengeResponseDto> {
    const result = await this.wallets.createChallenge({
      userSubject: user.subject,
      auth,
      address: body?.address,
    });
    return {
      nonce: result.nonce,
      message: result.message,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Verify a personal_sign signature over the challenge and link the wallet',
  })
  @ApiOkResponse({ type: LinkedWalletDto })
  @ApiBadRequestResponse({
    type: ApiErrorResponseDto,
    description:
      'WALLET_CHALLENGE_NOT_FOUND, WALLET_CHALLENGE_EXPIRED, WALLET_CHALLENGE_USED, or WALLET_SIGNATURE_INVALID',
  })
  @ApiConflictResponse({
    type: ApiErrorResponseDto,
    description:
      'WALLET_ADDRESS_ALREADY_LINKED: address belongs to another user',
  })
  @ApiForbiddenResponse({
    type: ApiErrorResponseDto,
    description: 'FORBIDDEN: called with an API key instead of a user token',
  })
  async linkWallet(
    @CurrentUser() user: CurrentUserClaims,
    @CurrentAuth() auth: CurrentAuthContext,
    @Body() body: LinkWalletDto,
  ): Promise<LinkedWalletDto> {
    return this.wallets.linkWallet({
      userSubject: user.subject,
      auth,
      signature: body.signature,
      nonce: body.nonce,
    });
  }

  @Delete()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Unlink the currently linked approval wallet',
  })
  @ApiOkResponse({ type: UnlinkWalletResponseDto })
  @ApiForbiddenResponse({
    type: ApiErrorResponseDto,
    description: 'FORBIDDEN: called with an API key instead of a user token',
  })
  async unlinkWallet(
    @CurrentUser() user: CurrentUserClaims,
    @CurrentAuth() auth: CurrentAuthContext,
  ): Promise<UnlinkWalletResponseDto> {
    return this.wallets.unlinkWallet({
      userSubject: user.subject,
      auth,
    });
  }
}
