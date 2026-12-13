import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsIn, IsString, IsUrl } from 'class-validator';

export const WEBHOOK_EVENTS = [
  'approval.requested',
  'approval.approved',
  'approval.rejected',
  'payment.settled',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export class CreateWebhookDto {
  @ApiProperty({ example: 'https://api.example.com/webhooks/aegora' })
  @IsString()
  @IsUrl({
    require_tld: false,
    protocols: ['http', 'https'],
    require_protocol: true,
  })
  url!: string;

  @ApiProperty({
    type: [String],
    enum: WEBHOOK_EVENTS,
    example: ['approval.approved', 'payment.settled'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(WEBHOOK_EVENTS, { each: true })
  events!: WebhookEventType[];
}

export class WebhookSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ type: [String] })
  events!: string[];

  @ApiProperty()
  secretPrefix!: string;

  @ApiProperty()
  active!: boolean;

  @ApiProperty()
  createdAt!: string;
}

export class CreatedWebhookDto extends WebhookSummaryDto {
  @ApiProperty({
    description: 'HMAC-SHA256 signing secret. Shown once at creation.',
  })
  signingSecret!: string;
}

export class WebhookDeliveryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  event!: string;

  @ApiProperty({ enum: ['PENDING', 'DELIVERED', 'FAILED'] })
  status!: string;

  @ApiProperty()
  attempts!: number;

  @ApiProperty({ type: Number, nullable: true })
  lastStatusCode!: number | null;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, nullable: true })
  nextAttemptAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  deliveredAt!: string | null;
}
