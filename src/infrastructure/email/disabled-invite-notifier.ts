import { Injectable } from '@nestjs/common';
import type {
  InviteEmailOutcome,
  InviteNotifier,
} from '../../modules/memberships/ports/invite-notifier.port';

/** Default adapter: no email leaves the system. */
@Injectable()
export class DisabledInviteNotifier implements InviteNotifier {
  send(): Promise<InviteEmailOutcome> {
    return Promise.resolve('skipped');
  }
}
