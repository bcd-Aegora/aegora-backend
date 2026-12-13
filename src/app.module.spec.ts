import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from './app.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

describe('AppModule', () => {
  // Approvals and payments take the dispatcher as optional, so dropping this
  // import breaks no build: /v1/webhooks just 404s and no events are sent.
  it('registers the webhooks module', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AppModule,
    ) as unknown[];
    expect(imports).toContain(WebhooksModule);
  });
});
