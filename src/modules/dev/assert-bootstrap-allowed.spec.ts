import { ForbiddenException } from '@nestjs/common';
import { assertBootstrapAllowed } from './assert-bootstrap-allowed';

describe('assertBootstrapAllowed', () => {
  it('refuses production', () => {
    expect(() => assertBootstrapAllowed('production')).toThrow(
      ForbiddenException,
    );
  });

  it('allows development and undefined', () => {
    expect(() => assertBootstrapAllowed('development')).not.toThrow();
    expect(() => assertBootstrapAllowed(undefined)).not.toThrow();
  });
});
